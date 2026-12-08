export type Suit = 'm' | 'p' | 's' | 'z';

/**
 * 34-tile encoding:
 * 0..8   : 1m..9m
 * 9..17  : 1p..9p
 * 18..26 : 1s..9s
 * 27..33 : E, S, W, N, P(白), F(発), C(中)
 */
export type TileId = number;

export interface TileInstance {
  id: TileId;
  isRed?: boolean;
}

export type MeldType = 'chi' | 'pon' | 'daiminkan' | 'ankan' | 'kakan';

export interface Meld {
  type: MeldType;
  tiles: TileInstance[];
  calledTile?: TileInstance;
  fromSeat?: number; // relative or absolute seat index (0..3)
}

export type SeatWind = 0 | 1 | 2 | 3; // 0: E, 1: S, 2: W, 3: N

export interface DiscardEvent {
  tile: TileInstance;
  isTsumogiri?: boolean;
  isRiichiDeclare?: boolean;
  calledBy?: number;
}

export interface OpponentState {
  seat: number;
  name?: string;
  wind: SeatWind;
  score: number;
  discards: DiscardEvent[];
  melds: Meld[];
  isRiichi: boolean;
  riichiTurn?: number;
  riichiDeclareIndex?: number;
}

export interface PendingCallEvent {
  tile: TileInstance;
  fromSeat: number;
  canChi: boolean;
  canPon: boolean;
  canKan: boolean;
}

export interface TableState {
  roundWind: SeatWind; // 0: E, 1: S
  kyoku: number; // 1..4
  honba: number;
  kyotaku: number;
  doraIndicators: TileInstance[];
  remainingWallCount: number;
  turn: number; // current巡目 (1..18)
  heroSeat: number;
  heroWind: SeatWind;
  heroScore: number;
  heroHand: TileInstance[];
  heroMelds: Meld[];
  heroIsRiichi: boolean;
  players: OpponentState[]; // length 4, indexed by seat 0..3
  pendingCall?: PendingCallEvent;
}

export interface UkeireTile {
  tileId: TileId;
  remaining: number;
  nextUkeire?: number;
  isGoodWait?: boolean;
}

export type SafetyLevel = 'safe' | 'low' | 'medium' | 'high';

export interface SafetyInfo {
  level: SafetyLevel;
  dealInRate: number; // 0..1
  expectedDealInLoss: number;
  tags: string[];
}

export interface RiichiDecision {
  riichiEV: number;
  damaEV: number;
  recommended: 'riichi' | 'dama';
  evDiff: number;
  damaHasYaku: boolean;
  riichiWinProb: number;
  damaWinProb: number;
  riichiScore: number;
  damaScore: number;
  reason: string;
}

export interface DiscardAnalysis {
  discard: TileInstance;
  shanten: number;
  shantenDelta: number;
  ukeireCount: number;
  ukeireTiles: UkeireTile[];
  secondOrderAvg: number;
  goodWaitRate: number;
  winProb: number;
  expectedWinScore: number;
  safety: SafetyInfo;
  netEV: number;
  riichiDecision?: RiichiDecision;
  reasons: string[];
  mortalScore?: number;
  mortalRiichiProb?: number;
  blendedScore?: number;
}

export interface CallAnalysis {
  action: 'pass' | 'chi' | 'pon' | 'daiminkan';
  calledTile?: TileInstance;
  consumeTiles?: TileInstance[];
  bestDiscard?: TileInstance;
  shanten: number;
  ukeireCount: number;
  winProb: number;
  expectedWinScore: number;
  netEV: number;
  evDiffVsPass: number;
  mortalScore?: number;
  blendedScore?: number;
  reasons: string[];
}

export interface MortalSummary {
  bestActionLabel: string;
  riichiProb?: number;
  riichiBestDiscard?: TileInstance;
  riichiDiscardProbs?: Record<string, number>;
  passProb?: number;
  callBestProb?: number;
  inferenceMs: number;
}

export interface TurnAnalysisResult {
  currentShanten: number;
  discards: DiscardAnalysis[];
  calls: CallAnalysis[];
  waitingUkeire?: {
    totalCount: number;
    tiles: UkeireTile[];
  };
  mortalSummary?: MortalSummary;
  computeTimeMs: number;
  engineSource: 'math-ev' | 'mortal+math-ev';
}

export type ActualAction =
  | { type: 'dahai'; tile: TileInstance; isTsumogiri?: boolean }
  | { type: 'reach'; tile: TileInstance }
  | { type: 'chi'; consumeTiles: TileInstance[]; tile: TileInstance }
  | { type: 'pon'; consumeTiles: TileInstance[]; tile: TileInstance }
  | { type: 'daiminkan'; consumeTiles: TileInstance[]; tile: TileInstance }
  | { type: 'pass' }
  | { type: 'tsumo_hora' }
  | { type: 'ankan'; tiles: TileInstance[] }
  | { type: 'kakan'; tile: TileInstance };

export interface DecisionFrame {
  id: string;
  roundIndex: number;
  roundLabel: string;
  turn: number;
  actorSeat: number;
  decisionKind: 'discard' | 'call';
  state: TableState;
  actualAction: ActualAction;
  analysis: TurnAnalysisResult;
  evLoss: number; // bestEV - actualEV (>= 0)
  isBlunder: boolean;
}

export interface ParsedRound {
  roundIndex: number;
  roundLabel: string;
  frames: DecisionFrame[];
}

export interface ParsedReplay {
  playerNames: string[];
  heroSeat: number;
  rounds: ParsedRound[];
  totalDecisions: number;
  blunderCount: number;
}

export type WindowMode = 'full' | 'mini';

export interface LlmProfile {
  id: string;
  name: string;
  kind: 'online' | 'local';
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature: number;
}

export interface RoomSafetyPolicy {
  enableInReplay: boolean;
  enableInAiMatch: boolean;
  enableInFriendMatch: boolean;
  enableInRankedMatch: boolean;
}

export interface MortalConfig {
  enabled: boolean;
  executablePath: string;
  modelPath: string;
  useGpu: boolean;
  customLiqiJsonPath?: string;
}

export type RoomCategory = 'unknown' | 'replay' | 'ai' | 'friend' | 'ranked';

export interface CertStatus {
  generated: boolean;
  certPath: string;
  trusted: boolean;
}

export type ProxyMode = 'pac' | 'explicit';

export interface ProxyStatus {
  running: boolean;
  mode: ProxyMode;
  proxyPort: number;
  pacPort: number;
  systemProxyEnabled: boolean;
  packetsCaptured: number;
  wsFramesCaptured: number;
  decodedEvents: number;
  lastHost?: string;
  recentLogs: string[];
  error?: string;
}

export interface MortalStatus {
  configured: boolean;
  running: boolean;
  ready: boolean;
  backend?: 'onnx' | 'external' | 'none';
  lastError?: string;
  modelName?: string;
}

export type MortalPresetId =
  | 'mortal-s42-onnx-mirror'
  | 'mortal-s42-onnx-hf'
  | 'mortal-298k-mirror'
  | 'mortal-298k-hf'
  | 'custom';

export interface MortalDownloadRequest {
  presetId: MortalPresetId;
  customUrl?: string;
}

export interface MortalDownloadProgress {
  status: 'idle' | 'downloading' | 'extracting' | 'completed' | 'cancelled' | 'error';
  presetId: MortalPresetId;
  fileName: string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
  savedPath?: string;
  detectedExePath?: string;
  detectedModelPath?: string;
  message?: string;
  error?: string;
}

export interface MortalLocalScanResult {
  modelsDir: string;
  executables: string[];
  models: string[];
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes: number;
  modifiedAt?: string;
}

export interface OllamaStatus {
  installed: boolean;
  executablePath?: string;
  running: boolean;
  version?: string;
  baseUrl: string;
  models: OllamaModelInfo[];
  error?: string;
}

export interface OllamaPullProgress {
  status: 'idle' | 'starting' | 'pulling' | 'completed' | 'cancelled' | 'error';
  modelName: string;
  stage: string;
  completedBytes: number;
  totalBytes: number;
  percent: number;
  error?: string;
}

export interface LiveSessionSnapshot {
  active: boolean;
  roomCategory: RoomCategory;
  blockedBySafetyPolicy: boolean;
  roundLabel: string;
  state: TableState | null;
  analysis: TurnAnalysisResult | null;
  recentEventsCount: number;
  recordedMjaiEvents: number;
  source: 'live-proxy' | 'simulated' | 'none';
}

export type RankTierPreset = 'bronze_silver' | 'gold' | 'jade_throne';
export type PlayStylePreset = 'balanced' | 'avoid4th' | 'bigHand' | 'speed';

export interface StrategyConfig {
  rankTier: RankTierPreset;
  playStyle: PlayStylePreset;
  mortalWeight: number; // 0..100
}

export interface AppSettings {
  windowMode: WindowMode;
  safetyPolicy: RoomSafetyPolicy;
  mortal: MortalConfig;
  strategy: StrategyConfig;
  activeLlmProfileId: string;
  llmProfiles: LlmProfile[];
  blunderThresholdEV: number;
}

export interface MortalEngineAdapter {
  readonly name: string;
  isReady(): boolean;
  evaluateTurn(state: TableState): Promise<Record<string, number> | null>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmTestResult {
  ok: boolean;
  latencyMs: number;
  reply?: string;
  error?: string;
}

export interface LlmStreamRequest {
  requestId: string;
  profile: LlmProfile;
  messages: ChatMessage[];
  cacheKey?: string;
  bypassCache?: boolean;
}

export interface LlmStreamChunkEvent {
  requestId: string;
  delta: string;
}

export interface LlmStreamDoneEvent {
  requestId: string;
  fullText: string;
  cached: boolean;
}

export interface LlmStreamErrorEvent {
  requestId: string;
  error: string;
}

