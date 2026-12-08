import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  LiveSessionSnapshot,
  LlmProfile,
  LlmStreamChunkEvent,
  LlmStreamDoneEvent,
  LlmStreamErrorEvent,
  LlmStreamRequest,
  LlmTestResult,
  MortalConfig,
  MortalDownloadProgress,
  MortalDownloadRequest,
  MortalLocalScanResult,
  MortalStatus,
  OllamaPullProgress,
  OllamaStatus,
  ProxyStatus,
  StrategyConfig,
  TableState,
  TurnAnalysisResult,
  WindowMode,
} from '../src/shared/types';

export interface OpenedReplayFile {
  fileName: string;
  filePath: string;
  content: string;
}

export interface MortalTestResult {
  ok: boolean;
  latencyMs: number;
  error?: string;
  sampleScores?: Record<string, number> | null;
  bestActionLabel?: string;
}

export interface MortalMountResult {
  ok?: boolean;
  savedPath?: string;
  error?: string;
  settings: AppSettings;
  mortalStatus: MortalStatus;
  scanResult: MortalLocalScanResult;
}

export interface OllamaConfigResult {
  ok?: boolean;
  error?: string;
  settings: AppSettings;
  ollamaStatus: OllamaStatus;
}

export interface QuehunAPI {
  getWindowMode: () => Promise<WindowMode>;
  setWindowMode: (mode: WindowMode) => Promise<WindowMode>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (settings: AppSettings) => Promise<AppSettings>;
  openReplayFile: () => Promise<OpenedReplayFile | null>;
  importMajsoulReplayUrl: (
    rawInput: string
  ) => Promise<{ ok: boolean; url?: string; paipuId?: string; error?: string }>;
  testLlmProfile: (profile: LlmProfile) => Promise<LlmTestResult>;
  clearCoachCache: () => Promise<boolean>;
  startLlmStream: (req: LlmStreamRequest) => Promise<{ started: boolean }>;
  abortLlmStream: (requestId: string) => Promise<void>;
  onLlmChunk: (cb: (ev: LlmStreamChunkEvent) => void) => () => void;
  onLlmDone: (cb: (ev: LlmStreamDoneEvent) => void) => () => void;
  onLlmError: (cb: (ev: LlmStreamErrorEvent) => void) => () => void;
  // Live Capture, Embedded Window & Mortal
  getProxyStatus: () => Promise<ProxyStatus>;
  openEmbeddedGame: (server: 'cn' | 'jp' | 'en') => Promise<boolean>;
  simulateLiveDemo: (roomType?: 'ai' | 'ranked') => Promise<LiveSessionSnapshot>;
  getLiveSnapshot: () => Promise<LiveSessionSnapshot>;
  exportLiveMjai: () => Promise<string>;
  openLiveLogsDir: () => Promise<string>;
  getMortalStatus: () => Promise<MortalStatus>;
  testMortalEngine: (cfg: MortalConfig) => Promise<MortalTestResult>;
  evaluateTurnWithMortal: (
    state: TableState,
    analysis: TurnAnalysisResult,
    strategy?: StrategyConfig
  ) => Promise<TurnAnalysisResult>;
  browseMortalFile: (kind: 'exe' | 'model' | 'liqi') => Promise<string | null>;
  onLiveSnapshot: (cb: (snapshot: LiveSessionSnapshot) => void) => () => void;
  onProxyStatus: (cb: (status: ProxyStatus) => void) => () => void;
  onCapturedReplay: (
    cb: (ev: { mjaiJsonl: string; label: string; error?: string }) => void
  ) => () => void;
  // Mortal & Ollama Auto-Config
  scanLocalMortalModels: () => Promise<MortalLocalScanResult>;
  openMortalModelsDir: () => Promise<string>;
  autoMountLocalMortal: () => Promise<MortalMountResult>;
  downloadMortalAsset: (req: MortalDownloadRequest) => Promise<MortalMountResult>;
  cancelMortalDownload: () => Promise<boolean>;
  onMortalDownloadProgress: (cb: (progress: MortalDownloadProgress) => void) => () => void;
  detectOllama: () => Promise<OllamaStatus>;
  startOllamaService: () => Promise<OllamaStatus>;
  openOllamaDownloadPage: () => Promise<boolean>;
  autoConfigureOllama: (modelName: string, activate: boolean) => Promise<OllamaConfigResult>;
  pullOllamaModel: (modelName: string, activate: boolean) => Promise<OllamaConfigResult>;
  cancelOllamaPull: () => Promise<boolean>;
  onOllamaPullProgress: (cb: (progress: OllamaPullProgress) => void) => () => void;
}

const api: QuehunAPI = {
  getWindowMode: () => ipcRenderer.invoke('window:getMode'),
  setWindowMode: (mode: WindowMode) => ipcRenderer.invoke('window:setMode', mode),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings),
  openReplayFile: () => ipcRenderer.invoke('replay:openFile'),
  importMajsoulReplayUrl: (rawInput: string) =>
    ipcRenderer.invoke('replay:importMajsoulUrl', rawInput),
  testLlmProfile: (profile: LlmProfile) => ipcRenderer.invoke('llm:testProfile', profile),
  clearCoachCache: () => ipcRenderer.invoke('llm:clearCache'),
  startLlmStream: (req: LlmStreamRequest) => ipcRenderer.invoke('llm:streamStart', req),
  abortLlmStream: (requestId: string) => ipcRenderer.invoke('llm:streamAbort', requestId),
  onLlmChunk: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: LlmStreamChunkEvent) => cb(data);
    ipcRenderer.on('llm:chunk', listener);
    return () => ipcRenderer.removeListener('llm:chunk', listener);
  },
  onLlmDone: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: LlmStreamDoneEvent) => cb(data);
    ipcRenderer.on('llm:done', listener);
    return () => ipcRenderer.removeListener('llm:done', listener);
  },
  onLlmError: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: LlmStreamErrorEvent) => cb(data);
    ipcRenderer.on('llm:error', listener);
    return () => ipcRenderer.removeListener('llm:error', listener);
  },
  getProxyStatus: () => ipcRenderer.invoke('proxy:getStatus'),
  openEmbeddedGame: (server: 'cn' | 'jp' | 'en') => ipcRenderer.invoke('game:openWindow', server),
  simulateLiveDemo: (roomType = 'ai') => ipcRenderer.invoke('proxy:simulateDemo', roomType),
  getLiveSnapshot: () => ipcRenderer.invoke('live:getSnapshot'),
  exportLiveMjai: () => ipcRenderer.invoke('live:exportMjai'),
  openLiveLogsDir: () => ipcRenderer.invoke('proxy:openLogsDir'),
  getMortalStatus: () => ipcRenderer.invoke('mortal:getStatus'),
  testMortalEngine: (cfg: MortalConfig) => ipcRenderer.invoke('mortal:test', cfg),
  evaluateTurnWithMortal: (state: TableState, analysis: TurnAnalysisResult, strategy?: StrategyConfig) =>
    ipcRenderer.invoke('mortal:evaluateTurn', { state, analysis, strategy }),
  browseMortalFile: (kind) => ipcRenderer.invoke('mortal:browseFile', kind),
  onLiveSnapshot: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: LiveSessionSnapshot) => cb(data);
    ipcRenderer.on('live:snapshot', listener);
    return () => ipcRenderer.removeListener('live:snapshot', listener);
  },
  onProxyStatus: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: ProxyStatus) => cb(data);
    ipcRenderer.on('proxy:status', listener);
    return () => ipcRenderer.removeListener('proxy:status', listener);
  },
  onCapturedReplay: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      data: { mjaiJsonl: string; label: string; error?: string }
    ) => cb(data);
    ipcRenderer.on('live:capturedReplay', listener);
    return () => ipcRenderer.removeListener('live:capturedReplay', listener);
  },
  scanLocalMortalModels: () => ipcRenderer.invoke('mortal:scanLocalModels'),
  openMortalModelsDir: () => ipcRenderer.invoke('mortal:openModelsDir'),
  autoMountLocalMortal: () => ipcRenderer.invoke('mortal:autoMountLocal'),
  downloadMortalAsset: (req) => ipcRenderer.invoke('mortal:download', req),
  cancelMortalDownload: () => ipcRenderer.invoke('mortal:cancelDownload'),
  onMortalDownloadProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: MortalDownloadProgress) => cb(data);
    ipcRenderer.on('mortal:downloadProgress', listener);
    return () => ipcRenderer.removeListener('mortal:downloadProgress', listener);
  },
  detectOllama: () => ipcRenderer.invoke('ollama:detect'),
  startOllamaService: () => ipcRenderer.invoke('ollama:startService'),
  openOllamaDownloadPage: () => ipcRenderer.invoke('ollama:openDownloadPage'),
  autoConfigureOllama: (modelName, activate) =>
    ipcRenderer.invoke('ollama:autoConfigure', { modelName, activate }),
  pullOllamaModel: (modelName, activate) =>
    ipcRenderer.invoke('ollama:pullModel', { modelName, activate }),
  cancelOllamaPull: () => ipcRenderer.invoke('ollama:cancelPull'),
  onOllamaPullProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, data: OllamaPullProgress) => cb(data);
    ipcRenderer.on('ollama:pullProgress', listener);
    return () => ipcRenderer.removeListener('ollama:pullProgress', listener);
  },
};

contextBridge.exposeInMainWorld('quehunAPI', api);
