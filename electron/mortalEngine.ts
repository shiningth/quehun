import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as path from 'node:path';
import * as readline from 'node:readline';
import { mjaiTileToInstance, type MjaiEvent } from '../src/shared/mjai';
import type { MortalConfig, MortalStatus } from '../src/shared/types';

interface MortalOutputLine {
  type?: string;
  actor?: number;
  pai?: string;
  meta?: {
    q_values?: number[] | Record<string, number>;
    probs?: Record<string, number>;
  };
  q_values?: Record<string, number>;
}

const MJAI_34_ORDER = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'P', 'F', 'C',
] as const;

export function parseMortalResponseScores(line: MortalOutputLine): Record<string, number> | null {
  const scores: Record<string, number> = {};

  const mapRecord = (rec: Record<string, number>) => {
    const vals = Object.values(rec).filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) return;
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min;
    for (const [pai, val] of Object.entries(rec)) {
      if (typeof val !== 'number' || !Number.isFinite(val)) continue;
      try {
        const inst = mjaiTileToInstance(pai);
        const key = `${inst.id}${inst.isRed ? 'r' : ''}`;
        const norm = span > 0 ? Math.round(((val - min) / span) * 100) : 100;
        scores[key] = norm;
      } catch {
        // ignore non-tile keys (e.g. 'reach', 'pass')
      }
    }
  };

  if (line.meta?.probs && typeof line.meta.probs === 'object') {
    for (const [pai, prob] of Object.entries(line.meta.probs)) {
      try {
        const inst = mjaiTileToInstance(pai);
        const key = `${inst.id}${inst.isRed ? 'r' : ''}`;
        scores[key] = Math.round(prob * 100);
      } catch {
        // ignore
      }
    }
  } else if (Array.isArray(line.meta?.q_values)) {
    const arr = line.meta!.q_values;
    const rec: Record<string, number> = {};
    for (let i = 0; i < Math.min(arr.length, MJAI_34_ORDER.length); i++) {
      rec[MJAI_34_ORDER[i]] = arr[i];
    }
    mapRecord(rec);
  } else if (line.meta?.q_values && typeof line.meta.q_values === 'object') {
    mapRecord(line.meta.q_values);
  } else if (line.q_values && typeof line.q_values === 'object') {
    mapRecord(line.q_values);
  }

  if (line.type === 'dahai' && line.pai) {
    try {
      const inst = mjaiTileToInstance(line.pai);
      const key = `${inst.id}${inst.isRed ? 'r' : ''}`;
      if (scores[key] === undefined) {
        scores[key] = 100;
      }
    } catch {
      // ignore
    }
  }

  return Object.keys(scores).length > 0 ? scores : null;
}

export class MortalMjaiEngine {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private config: MortalConfig = {
    enabled: false,
    executablePath: '',
    modelPath: '',
    useGpu: false,
  };
  private ready = false;
  private lastError: string | undefined;
  private pendingWaiters: ((line: MortalOutputLine | null) => void)[] = [];

  private flushWaitersWithNull(): void {
    const waiters = this.pendingWaiters.splice(0, this.pendingWaiters.length);
    for (const waiter of waiters) {
      waiter(null);
    }
  }

  public getStatus(): MortalStatus {
    const configured = Boolean(this.config.executablePath.trim());
    return {
      configured,
      running: Boolean(this.proc && !this.proc.killed),
      ready: this.ready,
      lastError: this.lastError,
      modelName: this.config.modelPath ? path.basename(this.config.modelPath) : undefined,
    };
  }

  public isReady(): boolean {
    return this.config.enabled && this.ready && Boolean(this.proc && !this.proc.killed);
  }

  public async configureAndStart(config: MortalConfig): Promise<boolean> {
    const sameConfig =
      this.config.executablePath === config.executablePath &&
      this.config.modelPath === config.modelPath &&
      this.config.useGpu === config.useGpu &&
      this.config.enabled === config.enabled;

    if (sameConfig && this.proc && !this.proc.killed) {
      return false;
    }

    this.stop();
    this.config = { ...config };
    this.lastError = undefined;

    if (!config.enabled || !config.executablePath.trim()) {
      return false;
    }

    const exe = config.executablePath.trim();
    const isScript = exe.toLowerCase().endsWith('.py') || exe.toLowerCase().endsWith('.js');
    const cmd = exe.toLowerCase().endsWith('.py')
      ? 'python'
      : exe.toLowerCase().endsWith('.js')
        ? process.execPath
        : exe;
    const args: string[] = isScript ? [exe] : [];
    if (config.modelPath.trim()) {
      args.push('--model', config.modelPath.trim());
    }
    if (config.useGpu) {
      args.push('--gpu');
    }

    const env = {
      ...process.env,
      ...(config.modelPath.trim() ? { MORTAL_MODEL_PATH: config.modelPath.trim() } : {}),
      MORTAL_USE_GPU: config.useGpu ? '1' : '0',
    };

    try {
      const child = spawn(cmd, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env,
      });

      this.proc = child;
      this.ready = false;

      child.stdin.on('error', (err) => {
        if (this.proc === child) {
          this.lastError = err.message;
          this.ready = false;
        }
      });

      const rl = readline.createInterface({ input: child.stdout });
      this.rl = rl;
      rl.on('line', (raw) => {
        if (this.proc !== child) return;
        const trimmed = raw.trim();
        if (!trimmed) return;
        try {
          const parsed = JSON.parse(trimmed) as MortalOutputLine;
          if (
            parsed.type === 'none' &&
            !parsed.meta?.q_values &&
            !parsed.meta?.probs &&
            !parsed.q_values
          ) {
            return;
          }
          const waiter = this.pendingWaiters.shift();
          if (waiter) waiter(parsed);
        } catch {
          // Ignore non-JSON log lines on stdout
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        if (this.proc !== child) return;
        const msg = chunk.toString('utf-8').trim();
        if (msg) {
          this.lastError = msg.slice(0, 240);
        }
      });

      return await new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (ok: boolean) => {
          if (!settled) {
            settled = true;
            resolve(ok);
          }
        };

        child.once('spawn', () => {
          if (this.proc !== child) {
            try {
              child.kill();
            } catch {
              // ignore
            }
            finish(false);
            return;
          }
          this.ready = true;
          finish(true);
        });

        child.on('exit', (code) => {
          if (this.proc === child) {
            this.ready = false;
            this.proc = null;
            if (code && code !== 0 && !this.lastError) {
              this.lastError = `进程退出 (code=${code})`;
            }
            this.flushWaitersWithNull();
          }
          finish(false);
        });

        child.on('error', (err) => {
          if (this.proc === child) {
            this.ready = false;
            this.proc = null;
            this.lastError = err.message;
            this.flushWaitersWithNull();
          }
          finish(false);
        });
      });
    } catch (err) {
      this.ready = false;
      this.proc = null;
      this.lastError = err instanceof Error ? err.message : '启动 Mortal 失败';
      return false;
    }
  }

  public stop(): void {
    this.flushWaitersWithNull();
    if (this.rl) {
      try {
        this.rl.close();
      } catch {
        // ignore
      }
      this.rl = null;
    }
    this.ready = false;
    if (this.proc) {
      const prev = this.proc;
      this.proc = null;
      try {
        prev.kill();
      } catch {
        // ignore
      }
    }
  }

  public sendEvent(ev: MjaiEvent): void {
    if (!this.proc || this.proc.killed || this.proc.stdin.destroyed || !this.proc.stdin.writable) {
      return;
    }
    try {
      this.proc.stdin.write(`${JSON.stringify(ev)}\n`);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : '写入 Mortal stdin 失败';
      this.ready = false;
    }
  }

  public async evaluateTurnEvent(
    ev: MjaiEvent,
    timeoutMs = 1500
  ): Promise<Record<string, number> | null> {
    if (!this.proc || this.proc.killed || this.proc.stdin.destroyed || !this.proc.stdin.writable) {
      return null;
    }

    return new Promise((resolve) => {
      let settled = false;
      const waiter = (line: MortalOutputLine | null) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(line ? parseMortalResponseScores(line) : null);
        }
      };

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          const idx = this.pendingWaiters.indexOf(waiter);
          if (idx !== -1) {
            this.pendingWaiters.splice(idx, 1);
          }
          resolve(null);
        }
      }, timeoutMs);

      this.pendingWaiters.push(waiter);
      this.sendEvent(ev);
    });
  }

  public async testEngine(config: MortalConfig): Promise<{
    ok: boolean;
    latencyMs: number;
    error?: string;
    sampleScores?: Record<string, number> | null;
  }> {
    const t0 = performance.now();
    const tester = new MortalMjaiEngine();
    await tester.configureAndStart({ ...config, enabled: true });

    if (!tester.isReady()) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        error: tester.getStatus().lastError || '无法启动 Mortal 进程',
      };
    }

    try {
      tester.sendEvent({ type: 'start_game', names: ['P0', 'P1', 'P2', 'P3'] });
      tester.sendEvent({
        type: 'start_kyoku',
        bakaze: 'E',
        dora_marker: '3p',
        kyoku: 1,
        honba: 0,
        kyotaku: 0,
        oya: 0,
        scores: [25000, 25000, 25000, 25000],
        tehais: [
          ['2m', '3m', '5m', '4p', '5pr', '6p', '7p', '3s', '4s', '7s', '9s', 'E', 'N'],
          new Array<string>(13).fill('?'),
          new Array<string>(13).fill('?'),
          new Array<string>(13).fill('?'),
        ],
      });
      const sampleScores = await tester.evaluateTurnEvent(
        { type: 'tsumo', actor: 0, pai: '4m' },
        4000
      );
      const latencyMs = Math.round(performance.now() - t0);
      if (!sampleScores) {
        return {
          ok: false,
          latencyMs,
          error: tester.getStatus().lastError || '引擎未在 4 秒内返回标准 mjai 决策行',
        };
      }
      return { ok: true, latencyMs, sampleScores };
    } finally {
      tester.stop();
    }
  }
}
