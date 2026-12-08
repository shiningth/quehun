import { app } from 'electron';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as net from 'node:net';
import * as path from 'node:path';
import { Proxy as MitmProxy, type IWebSocketContext } from 'http-mitm-proxy';
import { mergeMortalScores } from '../src/core/ev';
import { LiqiPacketDecoder, type DecodedLiqiMessage } from '../src/core/liqiDecoder';
import {
  createSampleLiqiActionStream,
  LiqiToMjaiConverter,
} from '../src/core/liqiToMjai';
import type {
  AppSettings,
  LiveSessionSnapshot,
  MortalConfig,
  MortalStatus,
  ProxyStatus,
  StrategyConfig,
  TableState,
  TurnAnalysisResult,
} from '../src/shared/types';
import { isMajsoulHost, parseConnectTarget } from './hostMatch';
import { MortalMjaiEngine } from './mortalEngine';
import { MortalOnnxEngine } from './mortalOnnxEngine';
import { restoreSystemProxy } from './windowsProxy';

export { isMajsoulHost };

// eslint-disable-next-line @typescript-eslint/no-require-imports
const MitmCA = require('http-mitm-proxy/dist/lib/ca').default as {
  create: (caFolder: string, cb: (err: Error | null) => void) => void;
};

const PROXY_PORT = 23410;
const PAC_PORT = 23411;

const BENIGN_ERROR_TOKENS = [
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNREFUSED',
  'ERR_STREAM_PREMATURE_CLOSE',
  'socket hang up',
  'msftncsi',
  'windowsupdate',
  'connectivitycheck',
] as const;

async function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, '127.0.0.1');
  });
}

async function findAvailablePort(startPort = PROXY_PORT, maxAttempts = 16): Promise<number> {
  for (let offset = 0; offset < maxAttempts; offset++) {
    const candidate = startPort + offset;
    if (await isPortFree(candidate)) {
      return candidate;
    }
  }
  return startPort;
}

function extractContextHost(ctx: unknown): string {
  if (!ctx || typeof ctx !== 'object') return '';
  const c = ctx as {
    clientToProxyRequest?: { headers?: { host?: string }; url?: string };
    proxyToServerRequestOptions?: { host?: string; headers?: { host?: string } };
  };
  return (
    c.clientToProxyRequest?.headers?.host ??
    c.proxyToServerRequestOptions?.host ??
    c.proxyToServerRequestOptions?.headers?.host ??
    c.clientToProxyRequest?.url ??
    ''
  );
}

function isBenignProxyError(err: Error, host?: string): boolean {
  const code = (err as NodeJS.ErrnoException).code ?? '';
  const combined = `${code} ${err.message || ''}`.toLowerCase();
  if (BENIGN_ERROR_TOKENS.some((tok) => combined.includes(tok.toLowerCase()))) {
    return true;
  }
  const cleanHost = (host ?? '').trim();
  if (cleanHost && !isMajsoulHost(cleanHost)) {
    return true;
  }
  return false;
}

function getWsHost(ctx: IWebSocketContext): string {
  const clientWs = ctx.clientToProxyWebSocket as { upgradeReq?: http.IncomingMessage } | undefined;
  return (
    clientWs?.upgradeReq?.headers?.host ??
    ctx.connectRequest?.headers?.host ??
    ctx.connectRequest?.url ??
    ctx.proxyToServerWebSocketOptions?.url ??
    ''
  );
}

function toBinaryBuffer(raw: unknown): Buffer | null {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw) && raw.every((b) => Buffer.isBuffer(b))) {
    return Buffer.concat(raw as Buffer[]);
  }
  if (raw instanceof ArrayBuffer) {
    return Buffer.from(raw);
  }
  if (ArrayBuffer.isView(raw)) {
    return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return null;
}

export interface LiveCaptureListeners {
  onSnapshot: (snapshot: LiveSessionSnapshot) => void;
  onProxyStatus: (status: ProxyStatus) => void;
  onCapturedReplay: (mjaiJsonl: string, label: string, error?: string) => void;
}

export class MajsoulProxyManager {
  private mitm: MitmProxy | null = null;
  private decoder = new LiqiPacketDecoder();
  private converter = new LiqiToMjaiConverter();
  private mortalEngine = new MortalMjaiEngine();
  private mortalOnnx = new MortalOnnxEngine();

  private status: ProxyStatus = {
    running: false,
    mode: 'explicit',
    proxyPort: PROXY_PORT,
    pacPort: PAC_PORT,
    systemProxyEnabled: false,
    packetsCaptured: 0,
    wsFramesCaptured: 0,
    decodedEvents: 0,
    recentLogs: [],
  };

  private settingsGetter: () => Promise<AppSettings>;
  private listeners: LiveCaptureListeners;
  private mitmHosts = new Set<string>();
  private caCert: crypto.X509Certificate | null = null;
  private frameQueue: Promise<void> = Promise.resolve();
  private logWriteQueue: Promise<void> = Promise.resolve();
  private snapshotSeq = 0;
  private latestEmittedSeq = 0;
  private statusEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private mortalSentEventCount = 0;

  constructor(settingsGetter: () => Promise<AppSettings>, listeners: LiveCaptureListeners) {
    this.settingsGetter = settingsGetter;
    this.listeners = listeners;
  }

  public isMitmHost(hostname: string): boolean {
    const clean = hostname.trim().toLowerCase();
    if (!clean) return false;
    return isMajsoulHost(clean) || this.mitmHosts.has(clean);
  }

  public isCertIssuedByLocalCa(certPem: string): boolean {
    if (!this.caCert || !certPem) return false;
    try {
      const leaf = new crypto.X509Certificate(certPem);
      return leaf.checkIssued(this.caCert) && leaf.verify(this.caCert.publicKey);
    } catch {
      return false;
    }
  }

  public getLogsDir(): string {
    return path.join(app.getPath('userData'), 'logs');
  }

  private appendPersistentLog(entry: string): void {
    const logsDir = this.getLogsDir();
    const logPath = path.join(logsDir, 'live-capture.log');
    const prevLogPath = path.join(logsDir, 'live-capture.prev.log');
    this.logWriteQueue = this.logWriteQueue
      .then(async () => {
        await fs.mkdir(logsDir, { recursive: true });
        try {
          const st = await fs.stat(logPath);
          if (st.size >= 2 * 1024 * 1024) {
            await fs.rm(prevLogPath, { force: true }).catch(() => {});
            await fs.rename(logPath, prevLogPath).catch(() => {});
          }
        } catch {
          // log file does not exist yet
        }
        await fs.appendFile(logPath, `${entry}\n`, 'utf-8');
      })
      .catch(() => {});
  }

  private pushLog(msg: string): void {
    const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    const entry = `[${time}] ${msg}`;
    this.status.recentLogs = [entry, ...this.status.recentLogs].slice(0, 120);
    this.appendPersistentLog(entry);
  }

  private getSslCaDir(): string {
    return path.join(app.getPath('userData'), 'certs');
  }

  public getCaCertPath(): string {
    return path.join(this.getSslCaDir(), 'certs', 'ca.pem');
  }

  private getProxyBackupPath(): string {
    return path.join(app.getPath('userData'), 'proxy-backup.json');
  }

  public getMortalEngine(): MortalMjaiEngine {
    return this.mortalEngine;
  }

  public getMortalStatus(): MortalStatus {
    if (this.mortalOnnx.isReady()) {
      return this.mortalOnnx.getStatus();
    }
    const ext = this.mortalEngine.getStatus();
    const onnxErr = this.mortalOnnx.getStatus().lastError;
    return {
      ...ext,
      backend: ext.ready ? 'external' : 'none',
      lastError: ext.lastError ?? onnxErr,
    };
  }

  public async testMortalConfig(cfg: MortalConfig): Promise<{
    ok: boolean;
    latencyMs: number;
    error?: string;
    sampleScores?: Record<string, number> | null;
    bestActionLabel?: string;
  }> {
    if (cfg.modelPath.trim().toLowerCase().endsWith('.onnx')) {
      return this.mortalOnnx.testModel(cfg.modelPath.trim());
    }
    return this.mortalEngine.testEngine(cfg);
  }

  public async evaluateTurnWithMortal(
    state: TableState,
    analysis: TurnAnalysisResult,
    strategy?: StrategyConfig
  ): Promise<TurnAnalysisResult> {
    const effectiveStrategy = strategy ?? (await this.settingsGetter()).strategy;
    if (!this.mortalOnnx.isReady()) {
      return analysis;
    }
    const evalRes = await this.mortalOnnx.evaluateTurn(state, analysis);
    if (!evalRes) {
      return analysis;
    }
    return mergeMortalScores(
      analysis,
      evalRes.tileScores,
      evalRes.summary,
      evalRes.actionScores,
      effectiveStrategy
    );
  }

  public async refreshLiveSnapshot(): Promise<void> {
    await this.emitSnapshotWithMortal();
  }

  public getStatus(): ProxyStatus {
    return { ...this.status, recentLogs: [...this.status.recentLogs] };
  }

  public async recoverStaleSystemProxy(): Promise<void> {
    await restoreSystemProxy(this.getProxyBackupPath());
  }

  public async ensureCaGenerated(): Promise<string> {
    const certPath = this.getCaCertPath();
    let exists = false;
    try {
      await fs.access(certPath);
      exists = true;
    } catch {
      // Generate unique local CA certificate via http-mitm-proxy
    }
    if (!exists) {
      await new Promise<void>((resolve, reject) => {
        MitmCA.create(this.getSslCaDir(), (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }
    try {
      const pem = await fs.readFile(certPath, 'utf-8');
      this.caCert = new crypto.X509Certificate(pem);
    } catch {
      this.caCert = null;
    }
    return certPath;
  }

  public async loadCustomLiqiJsonFile(filePath: string): Promise<void> {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    this.decoder.loadCustomLiqiJson(parsed);
    this.pushLog(`已热加载自定义协议文件: ${path.basename(filePath)}`);
    this.emitStatus(true);
  }

  public async getSnapshot(): Promise<LiveSessionSnapshot> {
    const settings = await this.settingsGetter();
    return this.converter.getSnapshot(settings.safetyPolicy, settings.strategy);
  }

  public getRecordedMjaiJsonl(): string {
    return this.converter.getMjaiJsonl();
  }

  private emitStatus(immediate = false): void {
    if (immediate) {
      if (this.statusEmitTimer) {
        clearTimeout(this.statusEmitTimer);
        this.statusEmitTimer = null;
      }
      this.listeners.onProxyStatus(this.getStatus());
      return;
    }
    if (!this.statusEmitTimer) {
      this.statusEmitTimer = setTimeout(() => {
        this.statusEmitTimer = null;
        this.listeners.onProxyStatus(this.getStatus());
      }, 200);
    }
  }

  private async emitSnapshotWithMortal(): Promise<void> {
    const seq = ++this.snapshotSeq;
    const settings = await this.settingsGetter();
    const baseSnapshot = this.converter.getSnapshot(settings.safetyPolicy, settings.strategy);
    if (
      baseSnapshot.state &&
      baseSnapshot.analysis &&
      !baseSnapshot.blockedBySafetyPolicy
    ) {
      if (
        this.mortalOnnx.isReady() &&
        (baseSnapshot.analysis.discards.length > 0 || baseSnapshot.analysis.calls.length > 0)
      ) {
        const onnxRes = await this.mortalOnnx.evaluateTurn(
          baseSnapshot.state,
          baseSnapshot.analysis
        );
        if (onnxRes) {
          this.converter.setMortalScores(
            onnxRes.tileScores,
            onnxRes.summary,
            onnxRes.actionScores
          );
          baseSnapshot.analysis = mergeMortalScores(
            baseSnapshot.analysis,
            onnxRes.tileScores,
            onnxRes.summary,
            onnxRes.actionScores,
            settings.strategy
          );
        }
      } else if (this.mortalEngine.isReady()) {
        const history = this.converter.getMjaiHistory();
        if (this.mortalSentEventCount < history.length) {
          let decisionIdx = -1;
          for (let i = history.length - 1; i >= this.mortalSentEventCount; i--) {
            const t = history[i].type;
            if (t === 'tsumo' || t === 'dahai' || t === 'chi' || t === 'pon') {
              decisionIdx = i;
              break;
            }
          }
          if (decisionIdx !== -1) {
            for (let i = this.mortalSentEventCount; i < decisionIdx; i++) {
              this.mortalEngine.sendEvent(history[i]);
            }
            this.mortalSentEventCount = decisionIdx + 1;
            const mortalScores = await this.mortalEngine.evaluateTurnEvent(
              history[decisionIdx],
              1200
            );
            for (let i = decisionIdx + 1; i < history.length; i++) {
              this.mortalEngine.sendEvent(history[i]);
            }
            this.mortalSentEventCount = Math.max(this.mortalSentEventCount, history.length);
            if (mortalScores) {
              this.converter.setMortalScores(mortalScores);
              baseSnapshot.analysis = mergeMortalScores(
                baseSnapshot.analysis,
                mortalScores,
                undefined,
                undefined,
                settings.strategy
              );
            }
          } else {
            for (let i = this.mortalSentEventCount; i < history.length; i++) {
              this.mortalEngine.sendEvent(history[i]);
            }
            this.mortalSentEventCount = history.length;
          }
        }
      }
    }
    if (seq < this.latestEmittedSeq) {
      return;
    }
    this.latestEmittedSeq = seq;
    this.listeners.onSnapshot(baseSnapshot);
  }

  public async syncMortalFromSettings(): Promise<void> {
    const settings = await this.settingsGetter();
    const isOnnxModel =
      settings.mortal.enabled &&
      settings.mortal.modelPath.trim().toLowerCase().endsWith('.onnx');

    if (isOnnxModel) {
      this.mortalEngine.stop();
      const loaded = await this.mortalOnnx.loadModel(settings.mortal.modelPath);
      if (loaded) {
        this.pushLog(`已挂载 Mortal v4 ONNX 内置引擎: ${path.basename(settings.mortal.modelPath)}`);
      } else {
        this.pushLog(
          `Mortal ONNX 加载失败: ${this.mortalOnnx.getStatus().lastError ?? 'unknown'}`
        );
      }
    } else {
      this.mortalOnnx.unload();
      const restarted = await this.mortalEngine.configureAndStart(settings.mortal);
      if (restarted) {
        this.mortalSentEventCount = 0;
      }
    }

    if (settings.mortal.customLiqiJsonPath) {
      await this.loadCustomLiqiJsonFile(settings.mortal.customLiqiJsonPath).catch(() => {});
    }
    this.emitStatus(true);
  }

  public async startProxy(): Promise<ProxyStatus> {
    if (this.status.running) {
      return this.getStatus();
    }

    try {
      await this.ensureCaGenerated();
      await this.syncMortalFromSettings();
      this.converter.reset('live-proxy');
      this.mortalSentEventCount = 0;
      this.status.mode = 'explicit';
      this.status.error = undefined;

      // Start read-only local MITM listener strictly for the embedded Majsoul window
      const proxy = new MitmProxy();
      this.mitm = proxy;

      proxy.onError((ctx, err) => {
        if (!err) return;
        const host = extractContextHost(ctx);
        if (isBenignProxyError(err, host)) {
          return;
        }
        this.status.error = err.message;
        this.pushLog(`代理警告 (${host || 'unknown'}): ${err.message}`);
        this.emitStatus(true);
      });

      // Selective raw TCP tunnel for non-Majsoul hosts so unrelated apps/sites work untouched
      proxy.onConnect((req, socket, head, callback) => {
        const target = req.url ?? '';
        if (isMajsoulHost(target)) {
          const parsedHost = parseConnectTarget(target).host.toLowerCase();
          if (parsedHost) {
            this.mitmHosts.add(parsedHost);
          }
          this.pushLog(`MITM 放行雀魂网关: ${target}`);
          this.status.lastHost = target;
          this.emitStatus(true);
          return callback();
        }

        // Raw TCP passthrough for all non-Majsoul traffic
        const { host, port } = parseConnectTarget(target);
        if (!host) {
          socket.destroy();
          return;
        }

        const upstream = net.connect(port, host, () => {
          if (!socket.destroyed && socket.writable) {
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          }
          if (head && head.length > 0 && !upstream.destroyed && upstream.writable) {
            upstream.write(head);
          }
          upstream.pipe(socket);
          socket.pipe(upstream);
        });

        upstream.on('error', () => {
          if (!socket.destroyed) socket.destroy();
        });
        socket.on('error', () => {
          if (!upstream.destroyed) upstream.destroy();
        });
        upstream.on('close', () => {
          if (!socket.destroyed) socket.destroy();
        });
        socket.on('close', () => {
          if (!upstream.destroyed) upstream.destroy();
        });
      });

      proxy.onRequest((ctx, callback) => {
        const host = ctx.clientToProxyRequest.headers.host ?? '';
        if (isMajsoulHost(host)) {
          this.status.packetsCaptured++;
          this.status.lastHost = host;
        }
        callback();
      });

      proxy.onWebSocketConnection((ctx, callback) => {
        const host = getWsHost(ctx);
        this.pushLog(`已建立 WebSocket 连接: ${host || '(unknown)'}`);
        if (host) this.status.lastHost = host;
        this.emitStatus(true);
        callback();
      });

      proxy.onWebSocketFrame((ctx, type, fromServer, data, flags, callback) => {
        if (type === 'message') {
          const buf = toBinaryBuffer(data);
          const host = getWsHost(ctx);
          if (buf && buf.length >= 2 && (buf[0] === 0x01 || buf[0] === 0x02 || buf[0] === 0x03)) {
            this.status.wsFramesCaptured++;
            if (host) this.status.lastHost = host;
            // Strictly read-only clone, processed serially to preserve frame/snapshot ordering
            const copy = Buffer.from(buf);
            const dir: '←' | '→' = fromServer ? '←' : '→';
            this.frameQueue = this.frameQueue
              .then(() => this.processCapturedFrame(copy, dir))
              .catch(() => {});
          }
        }
        callback(null, data, flags);
      });

      const listenPort = await findAvailablePort(PROXY_PORT, 16);

      await new Promise<void>((resolve, reject) => {
        const onStartupErr = (_ctx: unknown, err?: Error | null) => {
          if (err && !this.status.running) {
            reject(err);
          }
        };
        proxy.onError(onStartupErr);
        proxy.listen(
          {
            port: listenPort,
            host: '127.0.0.1',
            sslCaDir: this.getSslCaDir(),
            keepAlive: true,
          },
          () => resolve()
        );
      });

      this.status = {
        ...this.status,
        running: true,
        mode: 'explicit',
        proxyPort: listenPort,
        systemProxyEnabled: false,
        error: undefined,
      };
      this.pushLog(`内置监听端口 ${listenPort} 已就绪（纯本地只读监听，不修改系统代理）`);

      this.emitStatus(true);
      await this.emitSnapshotWithMortal();
      return this.getStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '启动代理失败';
      await this.stopProxy().catch(() => {});
      this.status.error = msg;
      this.pushLog(`启动本地监听失败: ${msg}`);
      this.emitStatus(true);
      return this.getStatus();
    }
  }

  private async fetchAndEmitRemoteReplay(
    decoded: DecodedLiqiMessage,
    dataUrl: string
  ): Promise<void> {
    this.pushLog('正在拉取雀魂牌谱数据文件 (data_url)...');
    this.emitStatus(true);
    try {
      const resp = await fetch(dataUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        this.pushLog(`拉取牌谱数据失败: HTTP ${resp.status}`);
        return;
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      decoded.actions = this.decoder.decodeGameDetailRecordsBytes(bytes);
      this.pushLog(`牌谱二进制解析完成（${bytes.length}B -> ${decoded.actions.length} 条动作）`);

      const res = this.converter.ingestDecodedMessage(decoded, 'live-proxy');
      if (res.rejectedReason) {
        this.pushLog(res.rejectedReason);
        this.listeners.onCapturedReplay('', '牌谱导入失败', res.rejectedReason);
      } else if (res.replayEvents && res.replayEvents.length > 0) {
        const jsonl = res.replayEvents.map((e) => JSON.stringify(e)).join('\n');
        const headUuid = String(
          (decoded.payload.head as { uuid?: string } | undefined)?.uuid ?? ''
        ).trim();
        const label = headUuid
          ? `雀魂牌谱 ${headUuid.slice(0, 15)}`
          : `自动捕获牌谱 (${new Date().toLocaleTimeString()})`;
        this.pushLog(`已捕获完整牌谱回放（${res.replayEvents.length} 条事件）`);
        this.listeners.onCapturedReplay(jsonl, label);
      } else {
        this.pushLog('收到 fetchGameRecord 但未能生成有效牌谱事件（请检查牌谱是否为4麻或数据为空）');
      }
    } catch (err) {
      this.pushLog(
        `拉取牌谱数据异常: ${err instanceof Error ? err.message : 'unknown'}`
      );
    } finally {
      this.emitStatus(true);
    }
  }

  private async processCapturedFrame(buf: Buffer, dir: '←' | '→'): Promise<void> {
    try {
      const decoded = this.decoder.decodeFrame(buf);
      if (!decoded) return;
      this.status.decodedEvents++;

      if (decoded.methodName.endsWith('fetchGameRecord')) {
        const inlineDataLen =
          decoded.payload.data instanceof Uint8Array
            ? decoded.payload.data.length
            : (decoded.payload.data as { length?: number } | undefined)?.length ?? 0;
        const dataUrl = String(decoded.payload.data_url ?? '').trim();
        this.pushLog(
          `[牌谱响应] data=${inlineDataLen}B data_url=${dataUrl ? '有' : '无'} 初步动作=${decoded.actions?.length ?? 0}`
        );

        if (
          (!decoded.actions || decoded.actions.length === 0) &&
          (dataUrl.startsWith('http://') || dataUrl.startsWith('https://'))
        ) {
          void this.fetchAndEmitRemoteReplay(decoded, dataUrl);
          this.emitStatus(true);
          return;
        }
      }

      const res = this.converter.ingestDecodedMessage(decoded, 'live-proxy');

      const actionNames = decoded.actions?.map((a) => a.name).join(',') || '';
      const isChiPengGangReq = decoded.methodName.endsWith('inputChiPengGang');
      if (
        decoded.methodName.includes('authGame') ||
        decoded.methodName.includes('syncGame') ||
        decoded.methodName.includes('fetchGameRecord') ||
        isChiPengGangReq ||
        actionNames
      ) {
        const reqDetail = isChiPengGangReq
          ? ` cancel=${Boolean(decoded.payload.cancel_operation)}`
          : '';
        const stateDetail =
          isChiPengGangReq || actionNames ? ` | ${this.converter.getDebugSummary()}` : '';
        this.pushLog(
          `[WS${dir}] ${buf.length}B ${decoded.methodName}${actionNames ? ` [${actionNames}]` : ''}${reqDetail}${stateDetail}`
        );
      }

      if (!res.heroDecisionNeeded && this.mortalEngine.isReady()) {
        const history = this.converter.getMjaiHistory();
        if (this.mortalSentEventCount < history.length) {
          for (const ev of history.slice(this.mortalSentEventCount)) {
            this.mortalEngine.sendEvent(ev);
          }
          this.mortalSentEventCount = history.length;
        }
      }

      if (res.rejectedReason) {
        this.pushLog(res.rejectedReason);
        this.listeners.onCapturedReplay('', '牌谱导入失败', res.rejectedReason);
        this.emitStatus(true);
      } else if (res.replayEvents && res.replayEvents.length > 0) {
        const jsonl = res.replayEvents.map((e) => JSON.stringify(e)).join('\n');
        const headUuid = String(
          (decoded.payload.head as { uuid?: string } | undefined)?.uuid ?? ''
        ).trim();
        const label = headUuid
          ? `雀魂牌谱 ${headUuid.slice(0, 15)}`
          : `自动捕获牌谱 (${new Date().toLocaleTimeString()})`;
        this.pushLog(`已捕获完整牌谱回放（${res.replayEvents.length} 条事件）`);
        this.listeners.onCapturedReplay(jsonl, label);
        this.emitStatus(true);
      } else if (decoded.methodName.endsWith('fetchGameRecord')) {
        this.pushLog('收到 fetchGameRecord 但未能生成有效牌谱事件（请检查牌谱是否为4麻或数据为空）');
        this.emitStatus(true);
      }

      if (res.newMjaiEvents.length > 0 || res.heroDecisionNeeded) {
        await this.emitSnapshotWithMortal();
      }
      this.emitStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.pushLog(`帧解码警告: ${msg.slice(0, 100)}`);
      this.emitStatus();
    }
  }

  public async simulateDemoStream(roomType: 'ai' | 'ranked' = 'ai'): Promise<LiveSessionSnapshot> {
    await this.syncMortalFromSettings();
    this.converter.reset('simulated');
    this.mortalSentEventCount = 0;
    this.pushLog(`触发离线模拟流（${roomType === 'ranked' ? '段位场' : '人机场'}）`);

    this.converter.ingestDecodedMessage(
      {
        kind: 'response',
        methodName: '.lq.FastTest.authGame',
        payload: {
          players: [
            { account_id: 1001, nickname: '自家(模拟)' },
            { account_id: 1002, nickname: '电脑1' },
            { account_id: 1003, nickname: '电脑2' },
            { account_id: 1004, nickname: '电脑3' },
          ],
          seat_list: [1001, 1002, 1003, 1004],
          game_config: {
            category: roomType === 'ranked' ? 2 : 4,
            mode: { ai: roomType === 'ai' },
          },
        },
      },
      'simulated'
    );

    const actions = createSampleLiqiActionStream();
    for (const act of actions) {
      this.converter.applyAction(act);
      this.status.decodedEvents++;
    }

    this.emitStatus(true);
    await this.emitSnapshotWithMortal();
    return this.getSnapshot();
  }

  public async stopProxy(): Promise<ProxyStatus> {
    if (this.statusEmitTimer) {
      clearTimeout(this.statusEmitTimer);
      this.statusEmitTimer = null;
    }
    if (this.mitm) {
      try {
        this.mitm.close();
      } catch {
        // ignore
      }
      this.mitm = null;
    }

    this.status = {
      ...this.status,
      running: false,
      systemProxyEnabled: false,
    };
    this.pushLog('内置本地监听已停止');
    this.emitStatus(true);
    return this.getStatus();
  }

  public async shutdown(): Promise<void> {
    await this.stopProxy();
    this.mortalEngine.stop();
    this.mortalOnnx.unload();
  }
}
