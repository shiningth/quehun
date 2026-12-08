import { app, BrowserWindow, dialog, ipcMain, screen, session, shell } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type {
  AppSettings,
  LlmProfile,
  LlmStreamRequest,
  MortalConfig,
  MortalDownloadRequest,
  MortalLocalScanResult,
  StrategyConfig,
  TableState,
  TurnAnalysisResult,
  WindowMode,
} from '../src/shared/types';
import { parseMajsoulPaipuUrl } from '../src/core/liqiDecoder';
import {
  abortLlmStream,
  clearCoachCache,
  streamLlmChat,
  testLlmProfile,
} from './llmCoach';
import {
  cancelMortalDownload,
  downloadMortalAsset,
  scanMortalDirectory,
} from './mortalDownloader';
import {
  cancelOllamaPull,
  detectOllamaStatus,
  pullOllamaModel,
  startOllamaService,
  upsertLocalOllamaProfile,
} from './ollamaManager';
import { MajsoulProxyManager } from './proxyManager';
import { SettingsStore } from './settingsStore';

// Subst/mapped drives (e.g. X:\) lack Windows AppContainer ACLs for Chromium sandboxes
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-gpu-sandbox');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

interface WindowBoundsStore {
  full: { width: number; height: number; x?: number; y?: number };
  mini: { width: number; height: number; x?: number; y?: number };
}

const DEFAULT_BOUNDS: WindowBoundsStore = {
  full: { width: 1320, height: 860 },
  mini: { width: 410, height: 640 },
};

let mainWindow: BrowserWindow | null = null;
let gameWindow: BrowserWindow | null = null;
let replayWindow: BrowserWindow | null = null;
let gameSessionCertHooked = false;
let currentMode: WindowMode = 'full';
let boundsStore: WindowBoundsStore = structuredClone(DEFAULT_BOUNDS);
let proxyManager: MajsoulProxyManager | null = null;

const GAME_URLS: Record<'cn' | 'jp' | 'en', string> = {
  cn: 'https://game.maj-soul.com/1/',
  jp: 'https://game.mahjongsoul.com/',
  en: 'https://mahjongsoul.game.yo-star.com/',
};

async function ensureGameSessionConfigured(): Promise<void> {
  const gameSession = session.fromPartition('persist:majsoul-game');
  const listenPort = proxyManager?.getStatus().proxyPort ?? 23410;
  await gameSession.setProxy({ proxyRules: `http://127.0.0.1:${listenPort}` });
  if (!gameSessionCertHooked) {
    gameSession.setCertificateVerifyProc((request, callback) => {
      const h = (request.hostname || '').toLowerCase();
      if (
        proxyManager?.isMitmHost(h) &&
        proxyManager.isCertIssuedByLocalCa(request.certificate.data)
      ) {
        callback(0);
      } else {
        callback(-3);
      }
    });
    gameSessionCertHooked = true;
  }
}

async function openEmbeddedGameUrl(
  targetUrl: string,
  options?: { isReplay?: boolean }
): Promise<boolean> {
  if (proxyManager && !proxyManager.getStatus().running) {
    // Start local MITM listener strictly for the embedded window
    const st = await proxyManager.startProxy();
    if (!st.running) {
      throw new Error(st.error || '本地抓包监听启动失败，无法打开内置客户端');
    }
  }

  await ensureGameSessionConfigured();

  const liveSnap = options?.isReplay ? await proxyManager?.getSnapshot().catch(() => null) : null;
  const preserveActiveLiveGame = Boolean(
    options?.isReplay &&
      gameWindow &&
      !gameWindow.isDestroyed() &&
      liveSnap?.active &&
      liveSnap.roomCategory !== 'replay'
  );

  if (preserveActiveLiveGame) {
    if (replayWindow && !replayWindow.isDestroyed()) {
      replayWindow.focus();
      await replayWindow.loadURL(targetUrl);
      return true;
    }

    replayWindow = new BrowserWindow({
      width: 1180,
      height: 740,
      minWidth: 900,
      minHeight: 560,
      title: '雀魂牌谱解析窗口（自动抓包导入）',
      backgroundColor: '#0b1116',
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:majsoul-game',
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    replayWindow.on('closed', () => {
      replayWindow = null;
    });
    await replayWindow.loadURL(targetUrl);
    return true;
  }

  if (gameWindow && !gameWindow.isDestroyed()) {
    gameWindow.focus();
    await gameWindow.loadURL(targetUrl);
    return true;
  }

  gameWindow = new BrowserWindow({
    width: 1280,
    height: 780,
    minWidth: 960,
    minHeight: 600,
    title: '雀魂内置客户端（自动牌效监听）',
    backgroundColor: '#0b1116',
    autoHideMenuBar: true,
    webPreferences: {
      partition: 'persist:majsoul-game',
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  gameWindow.on('closed', () => {
    gameWindow = null;
  });

  await gameWindow.loadURL(targetUrl);
  return true;
}

async function openEmbeddedGameWindow(server: 'cn' | 'jp' | 'en'): Promise<boolean> {
  const targetUrl = GAME_URLS[server] ?? GAME_URLS.cn;
  return openEmbeddedGameUrl(targetUrl);
}

function getMortalModelsDir(): string {
  return path.join(app.getPath('userData'), 'models', 'mortal');
}

async function autoMountMortalFromScan(
  scanResult: MortalLocalScanResult,
  preferredSavedPath?: string
): Promise<{
  settings: AppSettings;
  mortalStatus: ReturnType<MajsoulProxyManager['getMortalStatus']>;
  scanResult: MortalLocalScanResult;
}> {
  const ext = preferredSavedPath ? path.extname(preferredSavedPath).toLowerCase() : '';
  const isModelFile = ['.pth', '.pt', '.onnx', '.bin'].includes(ext);
  const preferOnnxFromScan = scanResult.models.find((m) => m.toLowerCase().endsWith('.onnx'));

  const updated = await updateSettings((settings) => {
    const nextModelPath =
      (isModelFile ? preferredSavedPath : undefined) ||
      (settings.mortal.modelPath.toLowerCase().endsWith('.onnx')
        ? settings.mortal.modelPath
        : preferOnnxFromScan) ||
      settings.mortal.modelPath ||
      scanResult.models[0] ||
      '';
    const isOnnxReady = nextModelPath.toLowerCase().endsWith('.onnx');
    return {
      ...settings,
      mortal: {
        ...settings.mortal,
        modelPath: nextModelPath,
        executablePath: settings.mortal.executablePath,
        enabled: isOnnxReady ? true : settings.mortal.enabled,
      },
    };
  });
  await proxyManager?.syncMortalFromSettings().catch(() => {});
  return {
    settings: updated,
    mortalStatus: proxyManager!.getMortalStatus(),
    scanResult,
  };
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

let settingsStore: SettingsStore | null = null;
function getSettingsStore(): SettingsStore {
  if (!settingsStore) {
    settingsStore = new SettingsStore(getSettingsPath());
  }
  return settingsStore;
}

async function loadSettings(): Promise<AppSettings> {
  return getSettingsStore().load();
}

async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  return getSettingsStore().save(settings);
}

async function updateSettings(
  updater: (current: AppSettings) => AppSettings
): Promise<AppSettings> {
  return getSettingsStore().update(updater);
}

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error('Untrusted IPC sender');
  }
}

function isBoundsVisibleOnDisplays(bounds: {
  x: number;
  y: number;
  width: number;
  height: number;
}): boolean {
  const displays = screen.getAllDisplays();
  return displays.some((d) => {
    const wa = d.workArea;
    const overlapX =
      Math.min(bounds.x + bounds.width, wa.x + wa.width) - Math.max(bounds.x, wa.x);
    const overlapY =
      Math.min(bounds.y + bounds.height, wa.y + wa.height) - Math.max(bounds.y, wa.y);
    return overlapX >= 100 && overlapY >= 80;
  });
}

function applyWindowMode(mode: WindowMode): WindowMode {
  if (!mainWindow) return mode;
  const currentBounds = mainWindow.getBounds();
  boundsStore[currentMode] = currentBounds;

  currentMode = mode;
  const target = boundsStore[mode];
  const display = screen.getPrimaryDisplay();

  const validPos =
    target.x !== undefined &&
    target.y !== undefined &&
    isBoundsVisibleOnDisplays({
      x: target.x,
      y: target.y,
      width: target.width,
      height: target.height,
    });

  if (mode === 'mini') {
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
    mainWindow.setMinimumSize(360, 480);
    const x = validPos
      ? target.x!
      : Math.max(0, display.workArea.x + display.workArea.width - target.width - 24);
    const y = validPos ? target.y! : display.workArea.y + 40;
    mainWindow.setBounds({
      x,
      y,
      width: target.width,
      height: target.height,
    });
  } else {
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setMinimumSize(960, 640);
    const x = validPos
      ? target.x!
      : Math.max(0, display.workArea.x + Math.round((display.workArea.width - target.width) / 2));
    const y = validPos
      ? target.y!
      : Math.max(0, display.workArea.y + Math.round((display.workArea.height - target.height) / 2));
    mainWindow.setBounds({
      x,
      y,
      width: target.width,
      height: target.height,
    });
  }

  return currentMode;
}

async function createWindow(): Promise<void> {
  const settings = await loadSettings();
  currentMode = settings.windowMode ?? 'full';
  const initialBounds = boundsStore[currentMode];

  mainWindow = new BrowserWindow({
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: currentMode === 'mini' ? 360 : 960,
    minHeight: currentMode === 'mini' ? 480 : 640,
    alwaysOnTop: currentMode === 'mini',
    backgroundColor: '#0b1116',
    title: '雀魂牌效与 AI 复盘助手',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (currentMode === 'mini') {
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }

  try {
    if (process.env.NODE_ENV === 'development') {
      await mainWindow.loadURL('http://localhost:5173');
    } else {
      // dist-electron/electron/main.js -> ../../dist/index.html
      await mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
    }
  } catch (err) {
    console.error('Failed to load renderer view:', err);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('window:getMode', () => currentMode);

  ipcMain.handle('window:setMode', async (event, mode: WindowMode) => {
    assertTrustedSender(event);
    const applied = applyWindowMode(mode);
    await updateSettings((s) => ({ ...s, windowMode: applied }));
    return applied;
  });

  ipcMain.handle('settings:get', async () => {
    return loadSettings();
  });

  ipcMain.handle('settings:save', async (event, nextSettings: AppSettings) => {
    assertTrustedSender(event);
    const saved = await saveSettings(nextSettings);
    await proxyManager?.syncMortalFromSettings().catch(() => {});
    await proxyManager?.refreshLiveSnapshot().catch(() => {});
    return saved;
  });

  ipcMain.handle('replay:openFile', async (event) => {
    assertTrustedSender(event);
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 mjai / 天凤牌谱文件',
      filters: [
        { name: '牌谱文件', extensions: ['mjai', 'jsonl', 'json', 'txt'] },
        { name: '所有文件', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    const filePath = result.filePaths[0];
    const content = await fs.readFile(filePath, 'utf-8');
    return {
      fileName: path.basename(filePath),
      filePath,
      content,
    };
  });

  ipcMain.handle('llm:testProfile', async (event, profile: LlmProfile) => {
    assertTrustedSender(event);
    return testLlmProfile(profile);
  });

  ipcMain.handle('llm:clearCache', async (event) => {
    assertTrustedSender(event);
    await clearCoachCache();
    return true;
  });

  ipcMain.handle('llm:streamAbort', (event, requestId: string) => {
    assertTrustedSender(event);
    abortLlmStream(requestId);
  });

  ipcMain.handle('llm:streamStart', (event, req: LlmStreamRequest) => {
    assertTrustedSender(event);
    const sender = event.sender;
    void streamLlmChat(req, {
      onChunk: (delta) => {
        if (!sender.isDestroyed()) {
          sender.send('llm:chunk', { requestId: req.requestId, delta });
        }
      },
      onDone: (fullText, cached) => {
        if (!sender.isDestroyed()) {
          sender.send('llm:done', { requestId: req.requestId, fullText, cached });
        }
      },
      onError: (error) => {
        if (!sender.isDestroyed()) {
          sender.send('llm:error', { requestId: req.requestId, error });
        }
      },
    });
    return { started: true };
  });

  // ===== Embedded Window, Replay Import, Live Capture & Mortal =====
  ipcMain.handle('proxy:getStatus', () => proxyManager?.getStatus());
  ipcMain.handle('proxy:simulateDemo', async (event, roomType: 'ai' | 'ranked' = 'ai') => {
    assertTrustedSender(event);
    return proxyManager!.simulateDemoStream(roomType);
  });
  ipcMain.handle('game:openWindow', async (event, server: 'cn' | 'jp' | 'en' = 'cn') => {
    assertTrustedSender(event);
    try {
      return await openEmbeddedGameWindow(server);
    } catch (err) {
      console.error('openEmbeddedGameWindow error:', err);
      return false;
    }
  });

  ipcMain.handle('replay:importMajsoulUrl', async (event, rawInput: string) => {
    assertTrustedSender(event);
    const parsed = parseMajsoulPaipuUrl(rawInput);
    if (!parsed) {
      return {
        ok: false,
        error: '未识别到有效的雀魂牌谱链接（需包含 ?paipu=... 参数）',
      };
    }
    try {
      await openEmbeddedGameUrl(parsed.url, { isReplay: true });
      return {
        ok: true,
        url: parsed.url,
        paipuId: parsed.paipuId,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : '打开内置牌谱窗口失败',
      };
    }
  });

  ipcMain.handle('live:getSnapshot', async () => proxyManager!.getSnapshot());
  ipcMain.handle('live:exportMjai', () => proxyManager!.getRecordedMjaiJsonl());
  ipcMain.handle('proxy:openLogsDir', async (event) => {
    assertTrustedSender(event);
    const dir = proxyManager!.getLogsDir();
    await fs.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
    return dir;
  });

  ipcMain.handle('mortal:getStatus', () => proxyManager!.getMortalStatus());
  ipcMain.handle('mortal:test', async (event, cfg: MortalConfig) => {
    assertTrustedSender(event);
    return proxyManager!.testMortalConfig(cfg);
  });
  ipcMain.handle(
    'mortal:evaluateTurn',
    async (
      _event,
      payload: { state: TableState; analysis: TurnAnalysisResult; strategy?: StrategyConfig }
    ) => proxyManager!.evaluateTurnWithMortal(payload.state, payload.analysis, payload.strategy)
  );
  ipcMain.handle('mortal:browseFile', async (event, kind: 'exe' | 'model' | 'liqi') => {
    assertTrustedSender(event);
    if (!mainWindow) return null;
    const filters =
      kind === 'exe'
        ? [{ name: '可执行文件或脚本', extensions: ['exe', 'bat', 'cmd', 'py', 'js'] }]
        : kind === 'model'
          ? [{ name: '模型权重', extensions: ['pth', 'pt', 'onnx', 'bin', '*'] }]
          : [{ name: 'liqi.json 协议定义', extensions: ['json'] }];
    const result = await dialog.showOpenDialog(mainWindow, {
      title:
        kind === 'exe'
          ? '选择 Mortal 运行器程序'
          : kind === 'model'
            ? '选择 Mortal 权重文件'
            : '选择自定义 liqi.json',
      filters,
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const chosen = result.filePaths[0];
    if (kind === 'liqi') {
      await proxyManager!.loadCustomLiqiJsonFile(chosen);
    }
    return chosen;
  });

  ipcMain.handle('liqi:loadCustomJson', async (event, filePath: string) => {
    assertTrustedSender(event);
    await proxyManager!.loadCustomLiqiJsonFile(filePath);
    return true;
  });

  // ===== Mortal Auto-Download & Mount =====
  ipcMain.handle('mortal:scanLocalModels', async (event) => {
    assertTrustedSender(event);
    return scanMortalDirectory(getMortalModelsDir());
  });

  ipcMain.handle('mortal:openModelsDir', async (event) => {
    assertTrustedSender(event);
    const dir = getMortalModelsDir();
    await fs.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
    return dir;
  });

  ipcMain.handle('mortal:autoMountLocal', async (event) => {
    assertTrustedSender(event);
    const scanResult = await scanMortalDirectory(getMortalModelsDir());
    return autoMountMortalFromScan(scanResult);
  });

  ipcMain.handle('mortal:download', async (event, req: MortalDownloadRequest) => {
    assertTrustedSender(event);
    const sender = event.sender;
    const res = await downloadMortalAsset(getMortalModelsDir(), req, (progress) => {
      if (!sender.isDestroyed()) {
        sender.send('mortal:downloadProgress', progress);
      }
    });
    if (res.ok) {
      const mounted = await autoMountMortalFromScan(res.scanResult, res.savedPath);
      return {
        ok: true,
        savedPath: res.savedPath,
        ...mounted,
      };
    }
    return {
      ok: false,
      error: res.error,
      scanResult: res.scanResult,
      settings: await loadSettings(),
      mortalStatus: proxyManager!.getMortalStatus(),
    };
  });

  ipcMain.handle('mortal:cancelDownload', (event) => {
    assertTrustedSender(event);
    cancelMortalDownload();
    return true;
  });

  // ===== Offline LLM (Ollama) Auto-Config =====
  ipcMain.handle('ollama:detect', async (event) => {
    assertTrustedSender(event);
    return detectOllamaStatus();
  });

  ipcMain.handle('ollama:startService', async (event) => {
    assertTrustedSender(event);
    return startOllamaService();
  });

  ipcMain.handle('ollama:openDownloadPage', async (event) => {
    assertTrustedSender(event);
    await shell.openExternal('https://ollama.com/download/windows');
    return true;
  });

  ipcMain.handle(
    'ollama:autoConfigure',
    async (event, payload: { modelName: string; activate: boolean }) => {
      assertTrustedSender(event);
      const updated = await updateSettings((current) =>
        upsertLocalOllamaProfile(current, payload.modelName, payload.activate)
      );
      const ollamaStatus = await detectOllamaStatus();
      return { settings: updated, ollamaStatus };
    }
  );

  ipcMain.handle(
    'ollama:pullModel',
    async (event, payload: { modelName: string; activate: boolean }) => {
      assertTrustedSender(event);
      const sender = event.sender;
      const pullRes = await pullOllamaModel(payload.modelName, (progress) => {
        if (!sender.isDestroyed()) {
          sender.send('ollama:pullProgress', progress);
        }
      });
      const ollamaStatus = await detectOllamaStatus();
      if (pullRes.ok) {
        const updated = await updateSettings((current) =>
          upsertLocalOllamaProfile(current, payload.modelName, payload.activate)
        );
        return { ok: true, settings: updated, ollamaStatus };
      }
      return {
        ok: false,
        error: pullRes.error,
        settings: await loadSettings(),
        ollamaStatus,
      };
    }
  );

  ipcMain.handle('ollama:cancelPull', (event) => {
    assertTrustedSender(event);
    cancelOllamaPull();
    return true;
  });
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else {
      void createWindow();
    }
  });

  app.whenReady().then(async () => {
    proxyManager = new MajsoulProxyManager(loadSettings, {
      onSnapshot: (snapshot) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('live:snapshot', snapshot);
        }
      },
      onProxyStatus: (status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('proxy:status', status);
        }
      },
      onCapturedReplay: (mjaiJsonl, label, error) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('live:capturedReplay', { mjaiJsonl, label, error });
        }
      },
    });

    await proxyManager.recoverStaleSystemProxy();
    const initialSettings = await loadSettings();
    const startupScan = await scanMortalDirectory(getMortalModelsDir());
    if (
      !initialSettings.mortal.modelPath.trim() &&
      startupScan.models.some((m) => m.toLowerCase().endsWith('.onnx'))
    ) {
      await autoMountMortalFromScan(startupScan).catch(() => {});
    } else {
      await proxyManager.syncMortalFromSettings().catch(() => {});
    }
    registerIpcHandlers();
    await createWindow();

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createWindow();
      }
    });
  });
}

let isCleaningUp = false;
app.on('before-quit', (e) => {
  if (!isCleaningUp && proxyManager) {
    e.preventDefault();
    isCleaningUp = true;
    void Promise.race([
      proxyManager.shutdown(),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]).finally(() => {
      app.quit();
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
