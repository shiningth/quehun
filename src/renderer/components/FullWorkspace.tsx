import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  FileUp,
  FlaskConical,
  FolderOpen,
  History,
  Link2,
  Minimize2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  buildMatchSummaryMessages,
  buildTurnCoachMessages,
  makeMatchSummaryCacheKey,
  makeTurnCacheKey,
} from '../../core/coachPrompt';
import { analyzeTurn, RANK_DEFAULT_MORTAL_WEIGHT } from '../../core/ev';
import { parseMajsoulPaipuUrl } from '../../core/liqiDecoder';
import { formatTileZh, parseMpsz, sortTiles, tilesEqual } from '../../core/tiles';
import type {
  ActualAction,
  AppSettings,
  DecisionFrame,
  DiscardAnalysis,
  LiveSessionSnapshot,
  LlmProfile,
  LlmTestResult,
  MortalDownloadProgress,
  MortalLocalScanResult,
  MortalPresetId,
  MortalStatus,
  OllamaPullProgress,
  OllamaStatus,
  ParsedReplay,
  PlayStylePreset,
  ProxyStatus,
  RankTierPreset,
  SeatWind,
  StrategyConfig,
  TableState,
  TileInstance,
  TurnAnalysisResult,
} from '../../shared/types';
import { CallDecisionCard } from './CallDecisionCard';
import { CoachPanel, type CoachSessionTarget } from './CoachPanel';
import { DiscardDetailCard } from './DiscardDetailCard';
import { LiveCapturePanel } from './LiveCapturePanel';
import { TileBadge } from './TileBadge';

type NavTab = 'live' | 'replay' | 'sandbox' | 'settings';

const MELD_LABEL: Record<string, string> = {
  chi: '吃',
  pon: '碰',
  daiminkan: '明杠',
  ankan: '暗杠',
  kakan: '加杠',
};

interface FullWorkspaceProps {
  replay: ParsedReplay;
  selectedRoundIdx: number;
  selectedFrameIdx: number;
  onSelectRound: (roundIdx: number) => void;
  onSelectFrame: (frameIdx: number) => void;
  onLoadReplayText: (rawText: string, label?: string) => void;
  onResetSampleReplay: () => void;
  replaySourceName: string;
  replayHeroSeat: number;
  onChangeReplayHeroSeat: (seat: number) => void;
  capturedReplaySeq: number;
  capturedReplayError?: string | null;
  sandboxState: TableState;
  onChangeSandboxState: (next: TableState) => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onSyncSettings: (next: AppSettings) => void;
  onSelectActiveLlmProfile: (profileId: string) => void;
  onSwitchToMini: () => void;
  proxyStatus: ProxyStatus;
  onChangeProxyStatus: (st: ProxyStatus) => void;
  mortalStatus: MortalStatus;
  onChangeMortalStatus: (st: MortalStatus) => void;
  liveSnapshot: LiveSessionSnapshot;
  onChangeLiveSnapshot: (snap: LiveSessionSnapshot) => void;
}

const SANDBOX_PRESETS: {
  label: string;
  hand: string;
  dora: string;
  turn: number;
  remainingWall: number;
  opponentRiichi: boolean;
  opponentRiver: string;
  pendingCall?: string;
}[] = [
  {
    label: '一向听良形抉择',
    hand: '2345m450p67p3479s6s',
    dora: '3p',
    turn: 5,
    remainingWall: 50,
    opponentRiichi: false,
    opponentRiver: '1z2z9p',
  },
  {
    label: '对家立直攻防抉择',
    hand: '1458m269p1379s1z3z3p',
    dora: '4s',
    turn: 9,
    remainingWall: 34,
    opponentRiichi: true,
    opponentRiver: '9p8s4m2z',
  },
  {
    label: '副露鸣牌判断（役牌/断幺）',
    hand: '234m450p567s34s77z',
    dora: '4p',
    turn: 6,
    remainingWall: 46,
    opponentRiichi: false,
    opponentRiver: '1m9s',
    pendingCall: '7z',
  },
  {
    label: '吃牌组合对比（1,3万 vs 3,4万）',
    hand: '134m450p567s56s77z',
    dora: '4p',
    turn: 6,
    remainingWall: 46,
    opponentRiichi: false,
    opponentRiver: '1m9s',
    pendingCall: '2m',
  },
];

export const FullWorkspace: React.FC<FullWorkspaceProps> = ({
  replay,
  selectedRoundIdx,
  selectedFrameIdx,
  onSelectRound,
  onSelectFrame,
  onLoadReplayText,
  onResetSampleReplay,
  replaySourceName,
  replayHeroSeat,
  onChangeReplayHeroSeat,
  capturedReplaySeq,
  capturedReplayError,
  sandboxState,
  onChangeSandboxState,
  settings,
  onSaveSettings,
  onSyncSettings,
  onSelectActiveLlmProfile,
  onSwitchToMini,
  proxyStatus,
  onChangeProxyStatus,
  mortalStatus,
  onChangeMortalStatus,
  liveSnapshot,
  onChangeLiveSnapshot,
}) => {
  const [activeTab, setActiveTab] = useState<NavTab>('replay');
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteBuffer, setPasteBuffer] = useState('');
  const [paipuModalOpen, setPaipuModalOpen] = useState(false);
  const [paipuUrlInput, setPaipuUrlInput] = useState('');
  const [paipuWaitingMsg, setPaipuWaitingMsg] = useState<string | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [coachTarget, setCoachTarget] = useState<CoachSessionTarget | null>(null);
  const [coachDock, setCoachDock] = useState<'bottom' | 'right'>('bottom');
  const [profileTestResults, setProfileTestResults] = useState<
    Record<string, LlmTestResult | 'testing'>
  >({});
  const [cacheClearedMsg, setCacheClearedMsg] = useState<string | null>(null);
  const [liveBusy, setLiveBusy] = useState<string | null>(null);
  const [mortalTestMsg, setMortalTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Mortal auto-download & mount states
  const [mortalScan, setMortalScan] = useState<MortalLocalScanResult | null>(null);
  const [mortalCustomUrl, setMortalCustomUrl] = useState('');
  const [mortalProgress, setMortalProgress] = useState<MortalDownloadProgress | null>(null);
  const [mortalBusy, setMortalBusy] = useState(false);

  // Ollama offline LLM auto-config states
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [ollamaTargetModel, setOllamaTargetModel] = useState('qwen2.5:7b');
  const [ollamaActivateAfterConfig, setOllamaActivateAfterConfig] = useState(false);
  const [ollamaPullProgress, setOllamaPullProgress] = useState<OllamaPullProgress | null>(null);
  const [ollamaBusy, setOllamaBusy] = useState(false);
  const [ollamaMsg, setOllamaMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Sandbox local inputs
  const [handInput, setHandInput] = useState('2345m450p67p3479s6s');
  const [doraInput, setDoraInput] = useState('3p');
  const [oppRiverInput, setOppRiverInput] = useState('1z2z9p');
  const [pendingCallInput, setPendingCallInput] = useState('');
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  // Settings draft
  const [draftSettings, setDraftSettings] = useState<AppSettings>(settings);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);
  const prevSettingsRef = useRef<AppSettings>(settings);
  const draftSettingsRef = useRef<AppSettings>(draftSettings);
  draftSettingsRef.current = draftSettings;

  const hasUnsavedSettings = useMemo(
    () => JSON.stringify(draftSettings) !== JSON.stringify(settings),
    [draftSettings, settings]
  );

  useEffect(() => {
    const wasClean =
      JSON.stringify(draftSettingsRef.current) === JSON.stringify(prevSettingsRef.current);
    prevSettingsRef.current = settings;
    if (wasClean) {
      setDraftSettings(settings);
    }
  }, [settings]);

  // Auto-switch to Replay tab and clear waiting banner when a paipu/match replay is captured
  useEffect(() => {
    if (capturedReplaySeq > 0) {
      setPaipuWaitingMsg(null);
      setReplayError(capturedReplayError ?? null);
      setActiveTab('replay');
    }
  }, [capturedReplaySeq, capturedReplayError]);

  // Subscribe to Mortal download & Ollama pull progress events
  useEffect(() => {
    if (!window.quehunAPI) return;
    const unsubMortal = window.quehunAPI.onMortalDownloadProgress((p) => {
      setMortalProgress(p);
    });
    const unsubOllama = window.quehunAPI.onOllamaPullProgress((p) => {
      setOllamaPullProgress(p);
    });
    return () => {
      unsubMortal();
      unsubOllama();
    };
  }, []);

  // Refresh local Ollama & Mortal scans when opening Settings tab
  useEffect(() => {
    if (activeTab !== 'settings' || !window.quehunAPI) return;
    void (async () => {
      const [oStatus, mScan] = await Promise.all([
        window.quehunAPI!.detectOllama(),
        window.quehunAPI!.scanLocalMortalModels(),
      ]);
      setOllamaStatus(oStatus);
      setMortalScan(mScan);
    })();
  }, [activeTab]);

  const currentRound = replay.rounds[selectedRoundIdx] ?? replay.rounds[0];
  const currentFrame: DecisionFrame | null =
    currentRound?.frames[selectedFrameIdx] ?? currentRound?.frames[0] ?? null;

  const [mortalReplayAnalysis, setMortalReplayAnalysis] = useState<TurnAnalysisResult | null>(null);
  const [mortalSandboxAnalysis, setMortalSandboxAnalysis] = useState<TurnAnalysisResult | null>(
    null
  );

  // Keyboard navigation in Replay tab
  useEffect(() => {
    if (activeTab !== 'replay' || !currentRound) return;
    const handler = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' && selectedFrameIdx > 0) {
        onSelectFrame(selectedFrameIdx - 1);
      } else if (
        e.key === 'ArrowRight' &&
        selectedFrameIdx < currentRound.frames.length - 1
      ) {
        onSelectFrame(selectedFrameIdx + 1);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [activeTab, currentRound, selectedFrameIdx, onSelectFrame]);

  const sandboxAnalysis = useMemo(
    () => analyzeTurn(sandboxState, settings.strategy),
    [sandboxState, settings.strategy]
  );

  // Run built-in Mortal ONNX evaluation for the active Replay frame when ready
  useEffect(() => {
    if (!currentFrame || !mortalStatus.ready || !window.quehunAPI) {
      setMortalReplayAnalysis(null);
      return;
    }
    let cancelled = false;
    void window.quehunAPI
      .evaluateTurnWithMortal(currentFrame.state, currentFrame.analysis, settings.strategy)
      .then((res) => {
        if (!cancelled) setMortalReplayAnalysis(res);
      })
      .catch(() => {
        if (!cancelled) setMortalReplayAnalysis(null);
      });
    return () => {
      cancelled = true;
    };
  }, [currentFrame, mortalStatus.ready, settings.strategy]);

  // Run built-in Mortal ONNX evaluation for Sandbox when ready
  useEffect(() => {
    if (!mortalStatus.ready || !window.quehunAPI) {
      setMortalSandboxAnalysis(null);
      return;
    }
    let cancelled = false;
    void window.quehunAPI
      .evaluateTurnWithMortal(sandboxState, sandboxAnalysis, settings.strategy)
      .then((res) => {
        if (!cancelled) setMortalSandboxAnalysis(res);
      })
      .catch(() => {
        if (!cancelled) setMortalSandboxAnalysis(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sandboxState, sandboxAnalysis, mortalStatus.ready, settings.strategy]);

  const displayedFrameAnalysis = mortalReplayAnalysis ?? currentFrame?.analysis ?? null;
  const displayedSandboxAnalysis = mortalSandboxAnalysis ?? sandboxAnalysis;

  const handleOpenLocalFile = async () => {
    setReplayError(null);
    if (!window.quehunAPI) {
      setPasteModalOpen(true);
      return;
    }
    const opened = await window.quehunAPI.openReplayFile();
    if (!opened) return;
    try {
      onLoadReplayText(opened.content, opened.fileName);
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : '牌谱解析失败');
    }
  };

  const handleImportMajsoulUrl = async (rawInput: string) => {
    setReplayError(null);
    const parsed = parseMajsoulPaipuUrl(rawInput);
    if (!parsed) {
      setReplayError('未识别到有效的雀魂牌谱链接（示例：https://game.maj-soul.com/1/?paipu=260821-...）');
      return;
    }
    if (!window.quehunAPI) {
      setReplayError('请在 Electron 桌面端内使用雀魂牌谱链接自动抓包导入。');
      return;
    }
    const res = await window.quehunAPI.importMajsoulReplayUrl(rawInput);
    if (!res.ok) {
      setReplayError(res.error || '打开雀魂牌谱失败');
      return;
    }
    setPaipuModalOpen(false);
    setPasteModalOpen(false);
    setPaipuUrlInput('');
    setPasteBuffer('');
    setPaipuWaitingMsg(
      `已通过内置雀魂窗口打开牌谱 (${res.paipuId ?? parsed.paipuId})。请在弹出的窗口登录并进入回放播放界面，助手将自动解密并导入复盘（若需完整二进制解析，也可切换「实机监听」查看日志）。`
    );
  };

  const handleImportPaste = async () => {
    setReplayError(null);
    if (parseMajsoulPaipuUrl(pasteBuffer)) {
      await handleImportMajsoulUrl(pasteBuffer);
      return;
    }
    try {
      onLoadReplayText(pasteBuffer, '粘贴导入牌谱');
      setPasteModalOpen(false);
      setPasteBuffer('');
      setPaipuWaitingMsg(null);
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : '牌谱格式有误');
    }
  };

  const jumpToNextBlunder = () => {
    if (!currentRound) return;
    const afterIdx = currentRound.frames.findIndex(
      (f, idx) => idx > selectedFrameIdx && f.isBlunder
    );
    if (afterIdx !== -1) {
      onSelectFrame(afterIdx);
      return;
    }
    const wrapIdx = currentRound.frames.findIndex((f) => f.isBlunder);
    if (wrapIdx !== -1) {
      onSelectFrame(wrapIdx);
    }
  };

  const applySandboxUpdate = (overrides?: Partial<{
    handStr: string;
    doraStr: string;
    riverStr: string;
    callStr: string;
    turn: number;
    remainingWallCount: number;
    oppRiichi: boolean;
  }>) => {
    try {
      setSandboxError(null);
      const handStr = overrides?.handStr ?? handInput;
      const doraStr = overrides?.doraStr ?? doraInput;
      const riverStr = overrides?.riverStr ?? oppRiverInput;
      const callStr = overrides?.callStr ?? pendingCallInput;

      const parsedHand = sortTiles(parseMpsz(handStr));
      if (parsedHand.length < 2) {
        throw new Error('手牌数量过少，请输入合法 MPSZ 表达式');
      }
      const parsedDora = doraStr.trim() ? parseMpsz(doraStr) : [];
      const parsedRiver = riverStr.trim() ? parseMpsz(riverStr) : [];
      const parsedCall = callStr.trim() ? parseMpsz(callStr)[0] : undefined;

      const nextTurn = overrides?.turn ?? sandboxState.turn;
      const nextWall = overrides?.remainingWallCount ?? sandboxState.remainingWallCount;
      const oppRiichi = overrides?.oppRiichi ?? sandboxState.players[1].isRiichi;

      const updatedPlayers = sandboxState.players.map((p) =>
        p.seat === 1
          ? {
              ...p,
              isRiichi: oppRiichi,
              discards: parsedRiver.map((t) => ({ tile: t })),
            }
          : p
      );

      onChangeSandboxState({
        ...sandboxState,
        turn: nextTurn,
        remainingWallCount: nextWall,
        doraIndicators: parsedDora,
        heroHand: parsedHand,
        players: updatedPlayers,
        pendingCall: parsedCall
          ? {
              tile: parsedCall,
              fromSeat: 3,
              canChi: parsedCall.id < 27,
              canPon: parsedHand.filter((t) => t.id === parsedCall.id).length >= 2,
              canKan: parsedHand.filter((t) => t.id === parsedCall.id).length >= 3,
            }
          : undefined,
      });
    } catch (err) {
      setSandboxError(err instanceof Error ? err.message : '输入格式有误');
    }
  };

  const applyPreset = (preset: (typeof SANDBOX_PRESETS)[number]) => {
    setHandInput(preset.hand);
    setDoraInput(preset.dora);
    setOppRiverInput(preset.opponentRiver);
    setPendingCallInput(preset.pendingCall ?? '');
    applySandboxUpdate({
      handStr: preset.hand,
      doraStr: preset.dora,
      riverStr: preset.opponentRiver,
      callStr: preset.pendingCall ?? '',
      turn: preset.turn,
      remainingWallCount: preset.remainingWall,
      oppRiichi: preset.opponentRiichi,
    });
  };

  const handleSaveSettingsClick = async () => {
    await onSaveSettings(draftSettings);
    setSettingsSavedMsg('配置已保存至本地');
    setTimeout(() => setSettingsSavedMsg(null), 2500);
  };

  const updateLlmProfile = (id: string, patch: Partial<LlmProfile>) => {
    setDraftSettings((prev) => ({
      ...prev,
      llmProfiles: prev.llmProfiles.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const addLlmProfile = () => {
    const newId = `custom-${Date.now()}`;
    const nextProfile: LlmProfile = {
      id: newId,
      name: '自定义 OpenAI 兼容配置',
      kind: 'online',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini',
      temperature: 0.3,
    };
    setDraftSettings((prev) => ({
      ...prev,
      activeLlmProfileId: newId,
      llmProfiles: [...prev.llmProfiles, nextProfile],
    }));
  };

  const removeLlmProfile = (id: string) => {
    setDraftSettings((prev) => {
      if (prev.llmProfiles.length <= 1) return prev;
      const filtered = prev.llmProfiles.filter((p) => p.id !== id);
      return {
        ...prev,
        activeLlmProfileId:
          prev.activeLlmProfileId === id ? filtered[0].id : prev.activeLlmProfileId,
        llmProfiles: filtered,
      };
    });
  };

  const openTurnCoach = (params: {
    state: TableState;
    analysis: TurnAnalysisResult;
    roundLabel?: string;
    actualAction?: ActualAction;
    focusDiscard?: DiscardAnalysis;
  }) => {
    const cacheKeyPrefix = makeTurnCacheKey({
      state: params.state,
      roundLabel: params.roundLabel,
      focusDiscard: params.focusDiscard,
      actualAction: params.actualAction,
      model: 'v1',
      strategy: settings.strategy,
      engineSource: params.analysis.engineSource,
    });
    const focusSuffix = params.focusDiscard
      ? ` · 重点对比切 ${formatTileZh(params.focusDiscard.discard)}`
      : '';
    setCoachTarget({
      id: `${cacheKeyPrefix}-${Date.now()}`,
      title: `AI 单巡精讲${focusSuffix}`,
      subtitle: `${params.roundLabel ?? '牌效沙盒'} · 第 ${params.state.turn} 巡`,
      cacheKeyPrefix,
      baseMessages: buildTurnCoachMessages({ ...params, strategy: settings.strategy }),
      kind: 'turn',
    });
  };

  const openMatchSummaryCoach = () => {
    const cacheKeyPrefix = makeMatchSummaryCacheKey(replay, 'v1', settings.strategy);
    setCoachTarget({
      id: `${cacheKeyPrefix}-${Date.now()}`,
      title: 'AI 整局复盘总结',
      subtitle: `${replaySourceName} · 共 ${replay.totalDecisions} 巡 / ${replay.blunderCount} 恶手`,
      cacheKeyPrefix,
      baseMessages: buildMatchSummaryMessages(replay, settings.strategy),
      kind: 'summary',
    });
  };

  const handleTestProfile = async (profile: LlmProfile) => {
    if (!window.quehunAPI) {
      setProfileTestResults((prev) => ({
        ...prev,
        [profile.id]: { ok: false, latencyMs: 0, error: '需在 Electron 桌面端内测试' },
      }));
      return;
    }
    setProfileTestResults((prev) => ({ ...prev, [profile.id]: 'testing' }));
    const result = await window.quehunAPI.testLlmProfile(profile);
    setProfileTestResults((prev) => ({ ...prev, [profile.id]: result }));
  };

  const handleClearCoachCache = async () => {
    if (!window.quehunAPI) return;
    await window.quehunAPI.clearCoachCache();
    setCacheClearedMsg('已清空本地讲解缓存');
    setTimeout(() => setCacheClearedMsg(null), 2500);
  };

  const handleOpenEmbeddedGame = async (server: 'cn' | 'jp' | 'en') => {
    if (!window.quehunAPI) return;
    setLiveBusy('game');
    try {
      await window.quehunAPI.openEmbeddedGame(server);
      const st = await window.quehunAPI.getProxyStatus();
      if (st) onChangeProxyStatus(st);
    } finally {
      setLiveBusy(null);
    }
  };

  const handleSimulateDemo = async (roomType: 'ai' | 'ranked') => {
    if (!window.quehunAPI) return;
    setLiveBusy('demo');
    try {
      const snap = await window.quehunAPI.simulateLiveDemo(roomType);
      onChangeLiveSnapshot(snap);
    } finally {
      setLiveBusy(null);
    }
  };

  const handleExportLiveToReplay = async () => {
    if (!window.quehunAPI) return;
    const jsonl = await window.quehunAPI.exportLiveMjai();
    if (!jsonl.trim()) return;
    onLoadReplayText(jsonl, `实机录制 (${new Date().toLocaleTimeString()})`);
    setActiveTab('replay');
  };

  const handleBrowseMortalFile = async (kind: 'exe' | 'model' | 'liqi') => {
    if (!window.quehunAPI) return;
    const chosen = await window.quehunAPI.browseMortalFile(kind);
    if (!chosen) return;
    setDraftSettings((prev) => ({
      ...prev,
      mortal: {
        ...prev.mortal,
        ...(kind === 'exe' ? { executablePath: chosen, enabled: true } : {}),
        ...(kind === 'model' ? { modelPath: chosen } : {}),
        ...(kind === 'liqi' ? { customLiqiJsonPath: chosen } : {}),
      },
    }));
  };

  const handleTestMortal = async () => {
    if (!window.quehunAPI) return;
    setMortalTestMsg({ ok: true, text: '正在测试 Mortal 进程与 mjai 协议...' });
    const res = await window.quehunAPI.testMortalEngine(draftSettings.mortal);
    if (res.ok) {
      setMortalTestMsg({
        ok: true,
        text: `Mortal 推理测试成功 (${res.latencyMs}ms)${res.bestActionLabel ? ` · 首选推荐：${res.bestActionLabel}` : ''}（共 ${Object.keys(res.sampleScores ?? {}).length} 项评分）`,
      });
    } else {
      setMortalTestMsg({
        ok: false,
        text: `测试失败 (${res.latencyMs}ms)：${res.error}`,
      });
    }
    const ms = await window.quehunAPI.getMortalStatus();
    onChangeMortalStatus(ms);
  };

  const handleDownloadMortal = async (presetId: MortalPresetId) => {
    if (!window.quehunAPI) return;
    setMortalBusy(true);
    setMortalTestMsg(null);
    try {
      const res = await window.quehunAPI.downloadMortalAsset({
        presetId,
        customUrl: presetId === 'custom' ? mortalCustomUrl : undefined,
      });
      setMortalScan(res.scanResult);
      setDraftSettings((prev) => ({ ...prev, mortal: res.settings.mortal }));
      onSyncSettings(res.settings);
      onChangeMortalStatus(res.mortalStatus);
      if (res.ok) {
        const hasOnnx = res.settings.mortal.modelPath.trim().toLowerCase().endsWith('.onnx');
        const hasExe = Boolean(res.settings.mortal.executablePath.trim());
        setMortalTestMsg({
          ok: true,
          text: hasOnnx
            ? `已自动下载并挂载 Mortal-S42 ONNX 模型（${res.settings.mortal.modelPath}），内置推理引擎已就绪！`
            : hasExe
              ? `已自动下载并挂载 Mortal 运行器与权重 (${res.savedPath ?? ''})`
              : `权重已保存 (${res.settings.mortal.modelPath})。推荐改用上方「一键下载 Mortal-S42 ONNX」即可免运行器直接推理。`,
        });
      } else {
        setMortalTestMsg({ ok: false, text: `下载未完成：${res.error ?? '未知错误'}` });
      }
    } finally {
      setMortalBusy(false);
    }
  };

  const handleAutoMountMortal = async () => {
    if (!window.quehunAPI) return;
    const res = await window.quehunAPI.autoMountLocalMortal();
    setMortalScan(res.scanResult);
    setDraftSettings((prev) => ({ ...prev, mortal: res.settings.mortal }));
    onSyncSettings(res.settings);
    onChangeMortalStatus(res.mortalStatus);
    setMortalTestMsg({
      ok: true,
      text: `扫描完成：发现 ${res.scanResult.executables.length} 个运行器、${res.scanResult.models.length} 个权重文件，已自动匹配挂载。`,
    });
  };

  const handleDetectOllama = async () => {
    if (!window.quehunAPI) return;
    setOllamaBusy(true);
    setOllamaMsg(null);
    try {
      const st = await window.quehunAPI.detectOllama();
      setOllamaStatus(st);
    } finally {
      setOllamaBusy(false);
    }
  };

  const handleStartOllamaService = async () => {
    if (!window.quehunAPI) return;
    setOllamaBusy(true);
    setOllamaMsg(null);
    try {
      const st = await window.quehunAPI.startOllamaService();
      setOllamaStatus(st);
      setOllamaMsg(
        st.running
          ? { ok: true, text: 'Ollama 本地服务已启动，可以一键挂载或拉取模型' }
          : { ok: false, text: st.error || '启动服务失败' }
      );
    } finally {
      setOllamaBusy(false);
    }
  };

  const handleAutoConfigureOllama = async (modelName: string, activate: boolean) => {
    if (!window.quehunAPI) return;
    const res = await window.quehunAPI.autoConfigureOllama(modelName, activate);
    setDraftSettings((prev) => ({
      ...prev,
      activeLlmProfileId: res.settings.activeLlmProfileId,
      llmProfiles: res.settings.llmProfiles,
    }));
    onSyncSettings(res.settings);
    setOllamaStatus(res.ollamaStatus);
    setOllamaMsg({
      ok: true,
      text: activate
        ? `已将离线模型 ${modelName} 写入本地配置并设为当前 AI 教练模型`
        : `已将离线模型 ${modelName} 自动写入「本地 Ollama」配置栏位（当前激活模型保持不变）`,
    });
  };

  const handlePullOllamaModel = async () => {
    if (!window.quehunAPI) return;
    const target = ollamaTargetModel.trim();
    if (!target) return;
    setOllamaBusy(true);
    setOllamaMsg(null);
    try {
      const res = await window.quehunAPI.pullOllamaModel(target, ollamaActivateAfterConfig);
      if (res.ok) {
        setDraftSettings((prev) => ({
          ...prev,
          activeLlmProfileId: res.settings.activeLlmProfileId,
          llmProfiles: res.settings.llmProfiles,
        }));
      }
      onSyncSettings(res.settings);
      setOllamaStatus(res.ollamaStatus);
      if (res.ok) {
        setOllamaMsg({
          ok: true,
          text: `离线模型 ${target} 拉取并自动配置成功！`,
        });
      } else {
        setOllamaMsg({ ok: false, text: `拉取失败：${res.error ?? '未知错误'}` });
      }
    } finally {
      setOllamaBusy(false);
    }
  };

  const activeLlm = draftSettings.llmProfiles.find(
    (p) => p.id === draftSettings.activeLlmProfileId
  );

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: 'linear-gradient(135deg, #10b981, #0ea5e9)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 900,
              color: '#042f2e',
            }}
          >
            雀
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>雀魂四麻牌效与 AI 复盘助手</div>
            <div style={{ fontSize: 11, color: '#94a3b8' }}>
              内置只读监听 · Mortal v4 + 数学 EV · 段位场默认隔离
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="pill pill-safe">
            <Cpu size={12} />
            四麻攻防 EV 就绪
          </span>
          <span className="pill">
            <ShieldCheck size={12} />
            {settings.safetyPolicy.enableInRankedMatch ? '段位场提示已开启' : '段位场已隔离'}
          </span>
          <span className={`pill ${proxyStatus.running ? 'pill-safe' : ''}`}>
            <Radio size={12} />
            {proxyStatus.running ? '内置监听中' : '内置监听待机'}
          </span>
          <span className={`pill ${mortalStatus.ready ? 'pill-safe' : ''}`}>
            <Bot size={12} />
            {mortalStatus.ready ? 'Mortal 已就绪' : 'Mortal 未挂载'}
          </span>
          <button className="btn btn-primary" onClick={onSwitchToMini}>
            <Minimize2 size={14} />
            迷你置顶模式
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* Left Navigation */}
        <aside
          style={{
            width: 210,
            background: '#0e161d',
            borderRight: '1px solid var(--border-subtle)',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            flexShrink: 0,
          }}
        >
          <button
            className={`btn ${activeTab === 'live' ? 'btn-primary' : ''}`}
            style={{ justifyContent: 'flex-start', padding: '10px 12px' }}
            onClick={() => setActiveTab('live')}
          >
            <Radio size={16} />
            实机监听
          </button>
          <button
            className={`btn ${activeTab === 'replay' ? 'btn-primary' : ''}`}
            style={{ justifyContent: 'flex-start', padding: '10px 12px' }}
            onClick={() => setActiveTab('replay')}
          >
            <History size={16} />
            牌谱复盘
          </button>
          <button
            className={`btn ${activeTab === 'sandbox' ? 'btn-primary' : ''}`}
            style={{ justifyContent: 'flex-start', padding: '10px 12px' }}
            onClick={() => setActiveTab('sandbox')}
          >
            <FlaskConical size={16} />
            牌效攻防沙盒
          </button>
          <button
            className={`btn ${activeTab === 'settings' ? 'btn-primary' : ''}`}
            style={{ justifyContent: 'flex-start', padding: '10px 12px' }}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={16} />
            引擎与设置
          </button>

          <div
            style={{
              marginTop: 'auto',
              padding: 10,
              borderRadius: 10,
              background: 'rgba(15,23,42,0.55)',
              border: '1px solid var(--border-subtle)',
              fontSize: 12,
              color: '#94a3b8',
              lineHeight: 1.5,
            }}
          >
            <div style={{ fontWeight: 700, color: '#e2e8f0', marginBottom: 4 }}>
              当前 LLM 配置
            </div>
            <div>{activeLlm?.name ?? '未选择'}</div>
            <div style={{ fontSize: 11, color: '#64748b' }}>
              模式：{activeLlm?.kind === 'local' ? '本地离线' : '在线 API'}
            </div>
          </div>
        </aside>

        {/* Workspace Area + Bottom Coach Dock Container */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
        <main style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: 'auto', padding: 16 }}>
          {activeTab === 'live' && (
            <LiveCapturePanel
              proxyStatus={proxyStatus}
              mortalStatus={mortalStatus}
              strategy={settings.strategy}
              snapshot={liveSnapshot}
              busyAction={liveBusy}
              onUpdateStrategy={async (nextStrategy: StrategyConfig) => {
                await onSaveSettings({ ...settings, strategy: nextStrategy });
              }}
              onOpenEmbeddedGame={handleOpenEmbeddedGame}
              onSimulateDemo={handleSimulateDemo}
              onExportToReplay={handleExportLiveToReplay}
              onAskCoach={(chosen) =>
                liveSnapshot.state &&
                liveSnapshot.analysis &&
                openTurnCoach({
                  state: liveSnapshot.state,
                  analysis: liveSnapshot.analysis,
                  roundLabel: liveSnapshot.roundLabel,
                  focusDiscard: chosen,
                })
              }
              onOpenSettings={() => setActiveTab('settings')}
              narrowLayout={Boolean(coachTarget && coachDock === 'right')}
            />
          )}

          {activeTab === 'replay' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Replay Toolbar */}
              <div
                className="card-panel"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" onClick={handleOpenLocalFile}>
                    <FileUp size={14} />
                    导入本地牌谱 (.mjai/.json)
                  </button>
                  <button className="btn btn-amber" onClick={() => setPaipuModalOpen(true)}>
                    <Link2 size={14} />
                    导入雀魂牌谱链接
                  </button>
                  <button className="btn" onClick={() => setPasteModalOpen(true)}>
                    粘贴牌谱文本
                  </button>
                  <button className="btn" onClick={onResetSampleReplay}>
                    加载内置示例牌谱
                  </button>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#94a3b8' }}>
                    复盘视角:
                    <select
                      className="input-dark"
                      style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                      value={replayHeroSeat}
                      onChange={(e) => onChangeReplayHeroSeat(Number(e.target.value))}
                    >
                      {replay.playerNames.map((name, idx) => (
                        <option key={idx} value={idx}>
                          座{idx + 1}: {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span style={{ fontSize: 12, color: '#94a3b8' }}>
                    当前：{replaySourceName}（共 {replay.totalDecisions} 巡，疑似恶手{' '}
                    <strong style={{ color: '#fda4af' }}>{replay.blunderCount}</strong> 处）
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    className="btn btn-amber"
                    onClick={() =>
                      currentFrame &&
                      openTurnCoach({
                        state: currentFrame.state,
                        analysis: displayedFrameAnalysis ?? currentFrame.analysis,
                        roundLabel: currentFrame.roundLabel,
                        actualAction: currentFrame.actualAction,
                      })
                    }
                    disabled={!currentFrame}
                  >
                    <Sparkles size={14} />
                    AI 精讲当前巡
                  </button>
                  <button className="btn btn-amber" onClick={openMatchSummaryCoach}>
                    <Sparkles size={14} />
                    整局复盘总结
                  </button>
                  <button
                    className="btn btn-danger"
                    onClick={jumpToNextBlunder}
                    disabled={replay.blunderCount === 0}
                  >
                    <AlertTriangle size={14} />
                    跳到下一恶手
                  </button>
                  <button
                    className="btn"
                    onClick={() => onSelectFrame(Math.max(0, selectedFrameIdx - 1))}
                    disabled={!currentRound || selectedFrameIdx <= 0}
                  >
                    <ChevronLeft size={14} />
                    上一巡
                  </button>
                  <button
                    className="btn"
                    onClick={() =>
                      onSelectFrame(
                        Math.min((currentRound?.frames.length ?? 1) - 1, selectedFrameIdx + 1)
                      )
                    }
                    disabled={
                      !currentRound || selectedFrameIdx >= currentRound.frames.length - 1
                    }
                  >
                    下一巡
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              {paipuWaitingMsg && (
                <div
                  className="pill pill-safe"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    fontSize: 12.5,
                    justifyContent: 'space-between',
                    whiteSpace: 'normal',
                  }}
                >
                  <span>{paipuWaitingMsg}</span>
                  <button
                    className="btn"
                    style={{ padding: '2px 8px', fontSize: 11, flexShrink: 0 }}
                    onClick={() => setPaipuWaitingMsg(null)}
                  >
                    收起
                  </button>
                </div>
              )}

              {replayError && (
                <div
                  className="pill pill-high"
                  style={{ padding: '8px 12px', borderRadius: 8, fontSize: 13 }}
                >
                  {replayError}
                </div>
              )}

              {/* Round Tabs + Timeline */}
              <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {replay.rounds.map((r, idx) => (
                    <button
                      key={r.roundIndex}
                      className={`btn ${idx === selectedRoundIdx ? 'btn-primary' : ''}`}
                      onClick={() => {
                        onSelectRound(idx);
                        onSelectFrame(0);
                      }}
                    >
                      {r.roundLabel}（{r.frames.length} 巡）
                    </button>
                  ))}
                </div>

                {currentRound && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {currentRound.frames.map((f, idx) => {
                      const active = idx === selectedFrameIdx;
                      return (
                        <button
                          key={f.id}
                          className="btn"
                          onClick={() => onSelectFrame(idx)}
                          style={{
                            padding: '5px 10px',
                            fontSize: 12,
                            borderColor: active
                              ? '#38bdf8'
                              : f.isBlunder
                                ? 'rgba(244,63,94,0.6)'
                                : undefined,
                            background: active
                              ? 'rgba(56,189,248,0.18)'
                              : f.isBlunder
                                ? 'rgba(244,63,94,0.14)'
                                : undefined,
                            color: f.isBlunder ? '#fda4af' : undefined,
                          }}
                        >
                          第{f.turn}巡
                          {f.isBlunder && ` (-${f.evLoss})`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Current Frame Table + Analysis */}
              {currentFrame && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      coachTarget && coachDock === 'right'
                        ? '1fr'
                        : 'repeat(auto-fit, minmax(380px, 1fr))',
                    gap: 14,
                    alignItems: 'start',
                  }}
                >
                  {/* Left: Table Overview */}
                  <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <div style={{ fontWeight: 800, fontSize: 15 }}>
                        {currentFrame.roundLabel} · 第 {currentFrame.turn} 巡
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 12, color: '#94a3b8' }}>宝牌指示牌:</span>
                        {currentFrame.state.doraIndicators.map((d, idx) => (
                          <TileBadge key={idx} tile={d} size="sm" />
                        ))}
                        <span className="pill">余山 {currentFrame.state.remainingWallCount}</span>
                      </div>
                    </div>

                    {/* 4 Players Grid */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: 8,
                      }}
                    >
                      {currentFrame.state.players.map((p) => (
                        <div
                          key={p.seat}
                          style={{
                            background: '#0e161d',
                            border: p.isRiichi
                              ? '1px solid rgba(244,63,94,0.55)'
                              : '1px solid var(--border-subtle)',
                            borderRadius: 8,
                            padding: 8,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              fontSize: 12,
                              marginBottom: 6,
                            }}
                          >
                            <strong>
                              {p.name ?? `玩家${p.seat + 1}`}
                              {p.seat === currentFrame.state.heroSeat ? ' (自家)' : ''}
                            </strong>
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                              {p.isRiichi && <span className="pill pill-high">立直</span>}
                              <span style={{ color: '#94a3b8' }}>{p.score}</span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: 6, columnGap: 4, minHeight: 38 }}>
                            {p.discards.length === 0 ? (
                              <span style={{ fontSize: 11, color: '#64748b' }}>暂无舍牌</span>
                            ) : (
                              p.discards.map((d, di) => (
                                <TileBadge
                                  key={di}
                                  tile={d.tile}
                                  size="sm"
                                  highlight={d.isRiichiDeclare ? 'actual' : 'none'}
                                />
                              ))
                            )}
                          </div>
                          {p.melds.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6, paddingTop: 5, borderTop: '1px dashed rgba(148,163,184,0.16)' }}>
                              {p.melds.map((m, mi) => (
                                <div key={mi} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                                  <span style={{ fontSize: 10, color: '#fbbf24', fontWeight: 700, marginRight: 2 }}>
                                    {MELD_LABEL[m.type] ?? m.type}
                                  </span>
                                  {m.tiles.map((mt, ti) => (
                                    <TileBadge key={ti} tile={mt} size="sm" />
                                  ))}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Hero Hand */}
                    <div
                      style={{
                        background: '#0e161d',
                        borderRadius: 10,
                        padding: 12,
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 8,
                        }}
                      >
                        <span style={{ fontWeight: 700, fontSize: 13 }}>
                          自家手牌（
                          {currentFrame.analysis.currentShanten <= 0
                            ? '听牌'
                            : `${currentFrame.analysis.currentShanten}向听`}
                          ）
                        </span>
                        <span style={{ fontSize: 12, color: '#94a3b8' }}>
                          实战选择：
                          <strong style={{ color: '#fbbf24' }}>
                            {currentFrame.actualAction.type === 'dahai' ||
                            currentFrame.actualAction.type === 'reach'
                              ? `${currentFrame.actualAction.type === 'reach' ? '立直切 ' : '切 '}${formatTileZh(currentFrame.actualAction.tile)}`
                              : currentFrame.actualAction.type}
                          </strong>
                          {currentFrame.evLoss > 0 && (
                            <span style={{ color: '#fda4af', marginLeft: 8 }}>
                              (EV 损失 -{currentFrame.evLoss})
                            </span>
                          )}
                        </span>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: 8, columnGap: 6 }}>
                        {currentFrame.state.heroHand.map((tile, idx) => {
                          const best = (displayedFrameAnalysis ?? currentFrame.analysis).discards[0]?.discard;
                          const actual =
                            currentFrame.actualAction.type === 'dahai' ||
                            currentFrame.actualAction.type === 'reach'
                              ? currentFrame.actualAction.tile
                              : undefined;
                          const isBest = best && tilesEqual(tile, best);
                          const isActual = actual && tilesEqual(tile, actual);
                          return (
                            <TileBadge
                              key={`${tile.id}-${tile.isRed ? 'r' : 'n'}-${idx}`}
                              tile={tile}
                              size="md"
                              highlight={
                                isBest
                                  ? 'best'
                                  : isActual
                                    ? currentFrame.isBlunder
                                      ? 'blunder'
                                      : 'actual'
                                    : 'none'
                              }
                            />
                          );
                        })}
                      </div>
                      {currentFrame.state.heroMelds.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8, paddingTop: 8, borderTop: '1px dashed rgba(148,163,184,0.18)' }}>
                          <span style={{ fontSize: 11.5, color: '#94a3b8' }}>自家副露：</span>
                          {currentFrame.state.heroMelds.map((m, mi) => (
                            <div key={mi} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <span style={{ fontSize: 11, color: '#fbbf24', fontWeight: 700 }}>
                                {MELD_LABEL[m.type] ?? m.type}
                              </span>
                              {m.tiles.map((mt, ti) => (
                                <TileBadge key={ti} tile={mt} size="sm" />
                              ))}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: EV Analysis List */}
                  <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <span style={{ fontWeight: 800, fontSize: 15 }}>
                        攻防 EV 切牌排序（{displayedFrameAnalysis?.engineSource === 'mortal+math-ev' ? 'Mortal + 数学EV' : '数学EV'}）
                      </span>
                      <span style={{ fontSize: 12, color: '#94a3b8' }}>
                        耗时 {displayedFrameAnalysis?.computeTimeMs ?? currentFrame.analysis.computeTimeMs} ms
                      </span>
                    </div>

                    {displayedFrameAnalysis?.mortalSummary && (
                      <div
                        style={{
                          padding: '7px 10px',
                          borderRadius: 8,
                          background: 'rgba(168,85,247,0.14)',
                          border: '1px solid rgba(168,85,247,0.45)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 12,
                        }}
                      >
                        <span style={{ color: '#e9d5ff' }}>
                          <strong>Mortal-S42 建议：</strong>
                          <strong style={{ color: '#d8b4fe' }}>
                            {displayedFrameAnalysis.mortalSummary.bestActionLabel}
                          </strong>
                          {displayedFrameAnalysis.mortalSummary.riichiProb !== undefined && (
                            <span style={{ marginLeft: 8, color: '#fde68a' }}>
                              立直倾向 {displayedFrameAnalysis.mortalSummary.riichiProb}%
                            </span>
                          )}
                        </span>
                        <span style={{ fontSize: 11, color: '#cbd5e1' }}>
                          {displayedFrameAnalysis.mortalSummary.inferenceMs} ms
                        </span>
                      </div>
                    )}

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {(displayedFrameAnalysis?.discards ?? currentFrame.analysis.discards).map((item, idx) => {
                        const actual =
                          currentFrame.actualAction.type === 'dahai' ||
                          currentFrame.actualAction.type === 'reach'
                            ? currentFrame.actualAction.tile
                            : undefined;
                        return (
                          <DiscardDetailCard
                            key={`${item.discard.id}-${item.discard.isRed ? 'r' : 'n'}`}
                            item={item}
                            rank={idx + 1}
                            bestEV={(displayedFrameAnalysis?.discards ?? currentFrame.analysis.discards)[0]?.netEV ?? 0}
                            mortalWeight={settings.strategy.mortalWeight}
                            defaultExpanded={idx === 0}
                            isActualDiscard={Boolean(actual && tilesEqual(item.discard, actual))}
                            onAskCoach={(chosen) =>
                              openTurnCoach({
                                state: currentFrame.state,
                                analysis: displayedFrameAnalysis ?? currentFrame.analysis,
                                roundLabel: currentFrame.roundLabel,
                                actualAction: currentFrame.actualAction,
                                focusDiscard: chosen,
                              })
                            }
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'sandbox' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>四麻牌效与攻防沙盒</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {SANDBOX_PRESETS.map((p) => (
                      <button key={p.label} className="btn" onClick={() => applyPreset(p)}>
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                    gap: 10,
                  }}
                >
                  <div>
                    <label style={{ fontSize: 12, color: '#94a3b8', display: 'block', marginBottom: 4 }}>
                      手牌 (MPSZ，0=赤5)
                    </label>
                    <input
                      className="input-dark"
                      value={handInput}
                      onChange={(e) => setHandInput(e.target.value)}
                      placeholder="例如 2345m450p67p3479s6s"
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, color: '#94a3b8', display: 'block', marginBottom: 4 }}>
                      宝牌指示牌
                    </label>
                    <input
                      className="input-dark"
                      value={doraInput}
                      onChange={(e) => setDoraInput(e.target.value)}
                      placeholder="例如 3p"
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, color: '#94a3b8', display: 'block', marginBottom: 4 }}>
                      他家牌河（现物参考）
                    </label>
                    <input
                      className="input-dark"
                      value={oppRiverInput}
                      onChange={(e) => setOppRiverInput(e.target.value)}
                      placeholder="例如 9p8s4m"
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 12, color: '#94a3b8', display: 'block', marginBottom: 4 }}>
                      可选鸣牌来张（留空=摸打）
                    </label>
                    <input
                      className="input-dark"
                      value={pendingCallInput}
                      onChange={(e) => setPendingCallInput(e.target.value)}
                      placeholder="例如 7z 或留空"
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                  <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                    巡目:
                    <input
                      type="number"
                      min={1}
                      max={18}
                      value={sandboxState.turn}
                      onChange={(e) =>
                        applySandboxUpdate({ turn: Math.max(1, Number(e.target.value) || 1) })
                      }
                      className="input-dark"
                      style={{ width: 64 }}
                    />
                  </label>
                  <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                    剩余山牌:
                    <input
                      type="number"
                      min={1}
                      max={70}
                      value={sandboxState.remainingWallCount}
                      onChange={(e) =>
                        applySandboxUpdate({
                          remainingWallCount: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="input-dark"
                      style={{ width: 70 }}
                    />
                  </label>
                  <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={sandboxState.players[1].isRiichi}
                      onChange={(e) => applySandboxUpdate({ oppRiichi: e.target.checked })}
                    />
                    下家已立直
                  </label>
                  <button className="btn btn-primary" onClick={() => applySandboxUpdate()}>
                    立即计算攻防 EV
                  </button>
                  <button
                    className="btn btn-amber"
                    onClick={() =>
                      openTurnCoach({
                        state: sandboxState,
                        analysis: displayedSandboxAnalysis,
                        roundLabel: '牌效攻防沙盒',
                      })
                    }
                  >
                    <Sparkles size={14} />
                    AI 精讲当前沙盒局面
                  </button>
                </div>

                {sandboxError && (
                  <div className="pill pill-high" style={{ padding: '6px 10px', borderRadius: 8 }}>
                    {sandboxError}
                  </div>
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: 8, columnGap: 6, paddingTop: 4 }}>
                  {sandboxState.heroHand.map((t, i) => (
                    <TileBadge
                      key={`${t.id}-${t.isRed ? 'r' : 'n'}-${i}`}
                      tile={t}
                      size="md"
                      highlight={
                        displayedSandboxAnalysis.discards[0] &&
                        tilesEqual(t, displayedSandboxAnalysis.discards[0].discard)
                          ? 'best'
                          : 'none'
                      }
                    />
                  ))}
                </div>
              </div>

              {displayedSandboxAnalysis.calls.length > 0 && (
                <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontWeight: 900, fontSize: 16, color: '#fbbf24' }}>
                    鸣牌决策对比（来张：{sandboxState.pendingCall ? formatTileZh(sandboxState.pendingCall.tile) : ''}）
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 10 }}>
                    {displayedSandboxAnalysis.calls.map((c, idx) => (
                      <CallDecisionCard key={idx} item={c} rank={idx + 1} />
                    ))}
                  </div>
                </div>
              )}

              {displayedSandboxAnalysis.discards.length > 0 && (
                <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 800, fontSize: 15 }}>
                      切牌 EV 排序（当前 {displayedSandboxAnalysis.currentShanten <= 0 ? '听牌' : `${displayedSandboxAnalysis.currentShanten}向听`}{displayedSandboxAnalysis.engineSource === 'mortal+math-ev' ? ' · Mortal + 数学EV' : ''}）
                    </span>
                    <span style={{ fontSize: 12, color: '#94a3b8' }}>
                      计算耗时 {displayedSandboxAnalysis.computeTimeMs} ms
                    </span>
                  </div>
                  {displayedSandboxAnalysis.mortalSummary && (
                    <div
                      style={{
                        padding: '7px 10px',
                        borderRadius: 8,
                        background: 'rgba(168,85,247,0.14)',
                        border: '1px solid rgba(168,85,247,0.45)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: 12,
                      }}
                    >
                      <span style={{ color: '#e9d5ff' }}>
                        <strong>Mortal-S42 建议：</strong>
                        <strong style={{ color: '#d8b4fe' }}>
                          {displayedSandboxAnalysis.mortalSummary.bestActionLabel}
                        </strong>
                        {displayedSandboxAnalysis.mortalSummary.riichiProb !== undefined && (
                          <span style={{ marginLeft: 8, color: '#fde68a' }}>
                            立直倾向 {displayedSandboxAnalysis.mortalSummary.riichiProb}%
                          </span>
                        )}
                      </span>
                      <span style={{ fontSize: 11, color: '#cbd5e1' }}>
                        {displayedSandboxAnalysis.mortalSummary.inferenceMs} ms
                      </span>
                    </div>
                  )}
                  {displayedSandboxAnalysis.discards.map((item, idx) => (
                    <DiscardDetailCard
                      key={`${item.discard.id}-${item.discard.isRed ? 'r' : 'n'}`}
                      item={item}
                      rank={idx + 1}
                      bestEV={displayedSandboxAnalysis.discards[0]?.netEV ?? 0}
                      mortalWeight={settings.strategy.mortalWeight}
                      defaultExpanded={idx === 0}
                      onAskCoach={(chosen) =>
                        openTurnCoach({
                          state: sandboxState,
                          analysis: displayedSandboxAnalysis,
                          roundLabel: '牌效攻防沙盒',
                          focusDiscard: chosen,
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'settings' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 920 }}>
              {hasUnsavedSettings && (
                <div
                  className="card-panel"
                  style={{
                    padding: '10px 14px',
                    borderColor: 'rgba(245,158,11,0.6)',
                    background: 'rgba(245,158,11,0.12)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#fde68a' }}>
                    检测到未保存的设置更改，请点击保存以使其全局生效（包括实时对局、复盘和沙盒）。
                  </span>
                  <button className="btn btn-primary" onClick={handleSaveSettingsClick}>
                    <Save size={14} />
                    立即保存全部设置
                  </button>
                </div>
              )}
              {/* Safety Policy */}
              <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>
                  安全合规与场次启用策略
                </div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  本工具坚持纯只读模式（不改包、不注入、不自动打牌）。推荐在段位场保持隐藏实时提示，仅用于练习与复盘。
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
                  {(
                    [
                      ['enableInReplay', '牌谱复盘模式开启分析'],
                      ['enableInAiMatch', '人机练习场开启实时牌效'],
                      ['enableInFriendMatch', '友人场开启实时牌效'],
                      ['enableInRankedMatch', '段位场开启实时牌效（默认关闭，不建议）'],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        background: '#0e161d',
                        padding: '10px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--border-subtle)',
                        cursor: 'pointer',
                        fontSize: 13,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={draftSettings.safetyPolicy[key]}
                        onChange={(e) =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            safetyPolicy: {
                              ...prev.safetyPolicy,
                              [key]: e.target.checked,
                            },
                          }))
                        }
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>

              {/* Rank & PlayStyle Strategy Weights */}
              <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>
                  段位场次与攻防策略权重调节（Mortal + 数学 EV 融合权重）
                </div>
                <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.55 }}>
                  Mortal-S42 模型内部已是高段位实战训练权重，会自带部分避四/兜牌意识，但<strong>本身不会读取你在雀魂的具体场次</strong>。在这里设置当前段位与打法倾向后，引擎会同时调节 Mortal/EV 融合比例及「防铳/打点/速攻」系数。
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 4 }}>
                      当前所处段位场次
                    </div>
                    <select
                      className="input-dark"
                      value={draftSettings.strategy.rankTier}
                      onChange={(e) => {
                        const rankTier = e.target.value as RankTierPreset;
                        setDraftSettings((prev) => ({
                          ...prev,
                          strategy: {
                            ...prev.strategy,
                            rankTier,
                            mortalWeight: RANK_DEFAULT_MORTAL_WEIGHT[rankTier],
                          },
                        }));
                      }}
                    >
                      <option value="bronze_silver">铜/银之间（偏进攻做牌 · 防铳×0.82 · 默认 Mortal 55%）</option>
                      <option value="gold">金之间（攻守均衡 · 标准倍率 · 默认 Mortal 70%）</option>
                      <option value="jade_throne">玉/王座之间（高段严防放铳 · 防铳×1.15 · 默认 Mortal 85%）</option>
                    </select>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 4 }}>
                      本局打法倾向（避四 / 大牌 / 速攻）
                    </div>
                    <select
                      className="input-dark"
                      value={draftSettings.strategy.playStyle}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          strategy: {
                            ...prev.strategy,
                            playStyle: e.target.value as PlayStylePreset,
                          },
                        }))
                      }
                    >
                      <option value="balanced">均衡打法（标准攻防）</option>
                      <option value="avoid4th">避四保位（放铳惩罚×1.35，更倾向弃和与保听）</option>
                      <option value="bigHand">追分做大牌（打点收益×1.25，减少低打点拆搭副露）</option>
                      <option value="speed">速攻鸣牌流（和率权重×1.18，副露加速+280）</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontSize: 12.5, color: '#cbd5e1', flexShrink: 0 }}>
                    Mortal 模型权重：
                    <strong style={{ color: '#d8b4fe', marginLeft: 4 }}>
                      {draftSettings.strategy.mortalWeight}%
                    </strong>
                    <span style={{ color: '#64748b', margin: '0 6px' }}>vs</span>
                    数学 EV 权重：
                    <strong style={{ color: '#34d399' }}>
                      {100 - draftSettings.strategy.mortalWeight}%
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={draftSettings.strategy.mortalWeight}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        strategy: {
                          ...prev.strategy,
                          mortalWeight: Number(e.target.value),
                        },
                      }))
                    }
                    style={{ flex: 1 }}
                  />
                </div>
              </div>

              {/* LLM Profiles */}
              <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 15 }}>
                      LLM 教练模型配置（支持在线 API 与本地模型一键切换）
                    </div>
                    <div style={{ fontSize: 12, color: '#94a3b8' }}>
                      采用标准 OpenAI 兼容协议，支持 DS v4.1 Flash 等在线接口及本地 Ollama 一键切换与流式讲解。
                    </div>
                  </div>
                  <button className="btn" onClick={addLlmProfile}>
                    <Plus size={14} />
                    新增配置
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {draftSettings.llmProfiles.map((profile) => {
                    const isActive = profile.id === draftSettings.activeLlmProfileId;
                    return (
                      <div
                        key={profile.id}
                        style={{
                          background: '#0e161d',
                          border: isActive
                            ? '1px solid rgba(16,185,129,0.6)'
                            : '1px solid var(--border-subtle)',
                          borderRadius: 10,
                          padding: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 700 }}>
                            <input
                              type="radio"
                              name="active-llm"
                              checked={isActive}
                              onChange={() =>
                                setDraftSettings((prev) => ({
                                  ...prev,
                                  activeLlmProfileId: profile.id,
                                }))
                              }
                            />
                            {profile.name}
                            <span className={`pill ${profile.kind === 'local' ? 'pill-low' : 'pill-safe'}`}>
                              {profile.kind === 'local' ? '本地模型' : '在线 API'}
                            </span>
                          </label>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <button
                              className="btn"
                              style={{ padding: '4px 8px', fontSize: 12 }}
                              onClick={() => void handleTestProfile(profile)}
                              disabled={profileTestResults[profile.id] === 'testing'}
                            >
                              <Wifi size={12} />
                              {profileTestResults[profile.id] === 'testing' ? '测试中...' : '测试连接'}
                            </button>
                            <button
                              className="btn btn-danger"
                              style={{ padding: '4px 8px', fontSize: 12 }}
                              onClick={() => removeLlmProfile(profile.id)}
                              disabled={draftSettings.llmProfiles.length <= 1}
                            >
                              <Trash2 size={12} />
                              删除
                            </button>
                          </div>
                        </div>

                        {profileTestResults[profile.id] &&
                          profileTestResults[profile.id] !== 'testing' && (() => {
                            const res = profileTestResults[profile.id] as LlmTestResult;
                            return (
                              <div
                                className={`pill ${res.ok ? 'pill-safe' : 'pill-high'}`}
                                style={{ borderRadius: 6, padding: '4px 8px', justifyContent: 'space-between' }}
                              >
                                <span>
                                  {res.ok
                                    ? `连接成功 (${res.latencyMs}ms)：${res.reply}`
                                    : `连接失败 (${res.latencyMs}ms)：${res.error}`}
                                </span>
                              </div>
                            );
                          })()}

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 8 }}>
                          <div>
                            <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>配置名称</div>
                            <input
                              className="input-dark"
                              value={profile.name}
                              onChange={(e) => updateLlmProfile(profile.id, { name: e.target.value })}
                            />
                          </div>
                          <div>
                            <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>类型</div>
                            <select
                              className="input-dark"
                              value={profile.kind}
                              onChange={(e) =>
                                updateLlmProfile(profile.id, {
                                  kind: e.target.value as 'online' | 'local',
                                })
                              }
                            >
                              <option value="online">在线 API</option>
                              <option value="local">本地模型 (Ollama / vLLM)</option>
                            </select>
                          </div>
                          <div>
                            <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>模型名称 (Model)</div>
                            <input
                              className="input-dark"
                              value={profile.model}
                              onChange={(e) => updateLlmProfile(profile.id, { model: e.target.value })}
                            />
                          </div>
                          <div>
                            <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>API Base URL</div>
                            <input
                              className="input-dark"
                              value={profile.baseUrl}
                              onChange={(e) => updateLlmProfile(profile.id, { baseUrl: e.target.value })}
                            />
                          </div>
                          <div>
                            <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>API Key</div>
                            <input
                              type="password"
                              className="input-dark"
                              value={profile.apiKey}
                              onChange={(e) => updateLlmProfile(profile.id, { apiKey: e.target.value })}
                              placeholder={profile.kind === 'local' ? '本地可填 ollama' : '输入 API Key'}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Offline LLM (Ollama) Auto-Config Panel */}
                <div
                  style={{
                    background: 'rgba(14,22,29,0.9)',
                    border: '1px solid rgba(56,189,248,0.28)',
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: '#bae6fd' }}>
                        离线模型 (Ollama) 一键检测、拉取与自动配置（安装包不内置权重）
                      </div>
                      <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                        自动检测本机 Ollama 服务并配置本地 OpenAI 兼容端点，零 Token 离线使用。
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span
                        className={`pill ${
                          ollamaStatus?.running ? 'pill-safe' : ollamaStatus?.installed ? 'pill-medium' : 'pill-high'
                        }`}
                      >
                        {ollamaStatus?.running
                          ? `运行中${ollamaStatus.version ? ` v${ollamaStatus.version}` : ''} · ${ollamaStatus.models.length} 个模型`
                          : ollamaStatus?.installed
                            ? '已安装未启动'
                            : '未检测到 Ollama'}
                      </span>
                      <button
                        className="btn"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                        onClick={() => void handleDetectOllama()}
                        disabled={ollamaBusy}
                      >
                        <RefreshCw size={12} />
                        重新检测
                      </button>
                      {ollamaStatus?.installed && !ollamaStatus.running && (
                        <button
                          className="btn btn-primary"
                          style={{ padding: '4px 8px', fontSize: 12 }}
                          onClick={() => void handleStartOllamaService()}
                          disabled={ollamaBusy}
                        >
                          <Play size={12} />
                          一键启动服务
                        </button>
                      )}
                      {!ollamaStatus?.installed && (
                        <button
                          className="btn btn-amber"
                          style={{ padding: '4px 8px', fontSize: 12 }}
                          onClick={() => void window.quehunAPI?.openOllamaDownloadPage()}
                        >
                          <ExternalLink size={12} />
                          下载 Ollama (Windows)
                        </button>
                      )}
                    </div>
                  </div>

                  {ollamaStatus?.models && ollamaStatus.models.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 12, color: '#94a3b8' }}>
                        已检测到本机已下载模型（点击直接自动挂载到「本地 Ollama」配置）：
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {ollamaStatus.models.map((m) => (
                          <div
                            key={m.name}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '4px 8px',
                              borderRadius: 8,
                              background: 'rgba(15,23,42,0.75)',
                              border: '1px solid var(--border-subtle)',
                              fontSize: 12,
                            }}
                          >
                            <strong>{m.name}</strong>
                            {m.sizeBytes > 0 && (
                              <span style={{ color: '#64748b', fontSize: 11 }}>
                                ({(m.sizeBytes / 1024 / 1024 / 1024).toFixed(1)} GB)
                              </span>
                            )}
                            <button
                              className="btn"
                              style={{ padding: '2px 6px', fontSize: 11 }}
                              onClick={() => void handleAutoConfigureOllama(m.name, false)}
                            >
                              写入配置
                            </button>
                            <button
                              className="btn btn-primary"
                              style={{ padding: '2px 6px', fontSize: 11 }}
                              onClick={() => void handleAutoConfigureOllama(m.name, true)}
                            >
                              配置并切换
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <select
                      className="input-dark"
                      style={{ width: 250 }}
                      value={['qwen2.5:7b', 'qwen2.5:3b', 'deepseek-r1:7b'].includes(ollamaTargetModel) ? ollamaTargetModel : 'custom'}
                      onChange={(e) => {
                        if (e.target.value !== 'custom') setOllamaTargetModel(e.target.value);
                      }}
                    >
                      <option value="qwen2.5:7b">qwen2.5:7b (推荐 · RTX 2080 流畅 · 约4.7GB)</option>
                      <option value="qwen2.5:3b">qwen2.5:3b (轻量快速 · 约1.9GB)</option>
                      <option value="deepseek-r1:7b">deepseek-r1:7b (深度推理 · 约4.7GB)</option>
                      <option value="custom">自定义模型名称...</option>
                    </select>
                    <input
                      className="input-dark"
                      style={{ width: 180 }}
                      value={ollamaTargetModel}
                      onChange={(e) => setOllamaTargetModel(e.target.value)}
                      placeholder="输入 Ollama 模型名"
                    />
                    <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={ollamaActivateAfterConfig}
                        onChange={(e) => setOllamaActivateAfterConfig(e.target.checked)}
                      />
                      完成后切换为当前模型
                    </label>
                    <button
                      className="btn btn-primary"
                      onClick={() => void handlePullOllamaModel()}
                      disabled={ollamaBusy || !ollamaTargetModel.trim()}
                    >
                      <Download size={13} />
                      {ollamaBusy ? '拉取中...' : '一键拉取并自动配置'}
                    </button>
                    {ollamaBusy && (
                      <button
                        className="btn btn-danger"
                        onClick={() => void window.quehunAPI?.cancelOllamaPull()}
                      >
                        取消
                      </button>
                    )}
                  </div>

                  {ollamaPullProgress &&
                    (ollamaPullProgress.status === 'starting' ||
                      ollamaPullProgress.status === 'pulling') && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#7dd3fc' }}>
                          <span>
                            正在拉取 {ollamaPullProgress.modelName}：{ollamaPullProgress.stage}
                          </span>
                          <span>
                            {ollamaPullProgress.percent}%
                            {ollamaPullProgress.totalBytes > 0
                              ? ` (${(ollamaPullProgress.completedBytes / 1024 / 1024).toFixed(0)}/${(ollamaPullProgress.totalBytes / 1024 / 1024).toFixed(0)} MB)`
                              : ''}
                          </span>
                        </div>
                        <div style={{ height: 6, borderRadius: 999, background: 'rgba(148,163,184,0.2)', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${ollamaPullProgress.percent}%`,
                              height: '100%',
                              background: 'linear-gradient(90deg, #38bdf8, #10b981)',
                            }}
                          />
                        </div>
                      </div>
                    )}

                  {ollamaMsg && (
                    <div
                      className={`pill ${ollamaMsg.ok ? 'pill-safe' : 'pill-high'}`}
                      style={{ borderRadius: 6, padding: '6px 10px', whiteSpace: 'normal' }}
                    >
                      {ollamaMsg.text}
                    </div>
                  )}
                </div>
              </div>

              {/* Mortal Engine & Custom liqi.json */}
              <div className="card-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ fontWeight: 800, fontSize: 15 }}>
                      Mortal 四麻深度强化学习引擎（内置 ONNX 免运行器）
                    </div>
                    <span className={`pill ${mortalStatus.ready ? 'pill-safe' : 'pill-medium'}`}>
                      {mortalStatus.ready
                        ? mortalStatus.backend === 'onnx'
                          ? `Mortal-S42 ONNX 已就绪`
                          : '外部 Mortal 已就绪'
                        : '未挂载模型'}
                    </span>
                  </div>
                  <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={draftSettings.mortal.enabled}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          mortal: { ...prev.mortal, enabled: e.target.checked },
                        }))
                      }
                    />
                    启用 Mortal 模型
                  </label>
                </div>

                {/* Primary Mortal ONNX One-Click Auto-Download & Mount Box */}
                <div
                  style={{
                    background: 'rgba(14,22,29,0.9)',
                    border: '1px solid rgba(168,85,247,0.38)',
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: '#e9d5ff' }}>
                        一键自动下载并挂载 Mortal-S42 v4 ONNX（约 42MB · 无需外部运行器 · 不打包进安装包）
                      </div>
                      <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                        保存路径：
                        <code style={{ marginLeft: 4 }}>
                          {mortalScan?.modelsDir ?? '%APPDATA%\\quehun-assistant\\models\\mortal'}
                        </code>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        className="btn"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                        onClick={() => void window.quehunAPI?.openMortalModelsDir()}
                      >
                        <FolderOpen size={12} />
                        打开模型目录
                      </button>
                      <button
                        className="btn btn-primary"
                        style={{ padding: '4px 8px', fontSize: 12 }}
                        onClick={() => void handleAutoMountMortal()}
                        disabled={mortalBusy}
                      >
                        <RefreshCw size={12} />
                        扫描本地一键挂载
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-primary"
                      onClick={() => void handleDownloadMortal('mortal-s42-onnx-mirror')}
                      disabled={mortalBusy}
                    >
                      <Download size={13} />
                      一键下载并启用 Mortal-S42 ONNX（国内镜像）
                    </button>
                    <button
                      className="btn"
                      onClick={() => void handleDownloadMortal('mortal-s42-onnx-hf')}
                      disabled={mortalBusy}
                    >
                      <Download size={13} />
                      HF 官方源下载 ONNX
                    </button>
                    <button
                      className="btn btn-amber"
                      onClick={() => void handleTestMortal()}
                      disabled={
                        !draftSettings.mortal.modelPath.trim().toLowerCase().endsWith('.onnx') &&
                        !draftSettings.mortal.executablePath.trim()
                      }
                    >
                      <Bot size={14} />
                      测试 Mortal 推理
                    </button>
                    {mortalBusy && (
                      <button
                        className="btn btn-danger"
                        onClick={() => void window.quehunAPI?.cancelMortalDownload()}
                      >
                        取消下载
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 8, alignItems: 'center' }}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="input-dark"
                        value={draftSettings.mortal.modelPath}
                        onChange={(e) =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            mortal: { ...prev.mortal, modelPath: e.target.value },
                          }))
                        }
                        placeholder="当前挂载模型 (.onnx 即开即用，例如 ...\mortal-s42-v4.onnx)"
                      />
                      <button className="btn" onClick={() => void handleBrowseMortalFile('model')} title="浏览本地 .onnx 模型">
                        <FolderOpen size={14} />
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input-dark"
                      value={mortalCustomUrl}
                      onChange={(e) => setMortalCustomUrl(e.target.value)}
                      placeholder="也可粘贴其他 ONNX 模型 / 运行器 .zip 直链，下载后自动挂载"
                    />
                    <button
                      className="btn"
                      style={{ flexShrink: 0 }}
                      onClick={() => void handleDownloadMortal('custom')}
                      disabled={mortalBusy || !mortalCustomUrl.trim()}
                    >
                      <Download size={13} />
                      下载并挂载
                    </button>
                  </div>

                  {mortalProgress &&
                    (mortalProgress.status === 'downloading' ||
                      mortalProgress.status === 'extracting') && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#d8b4fe' }}>
                          <span>
                            {mortalProgress.status === 'extracting'
                              ? mortalProgress.message || '正在自动解压...'
                              : `正在下载 ${mortalProgress.fileName}`}
                          </span>
                          <span>
                            {mortalProgress.percent}%
                            {mortalProgress.totalBytes > 0
                              ? ` (${(mortalProgress.downloadedBytes / 1024 / 1024).toFixed(1)}/${(mortalProgress.totalBytes / 1024 / 1024).toFixed(1)} MB)`
                              : ''}
                            {mortalProgress.speedBps > 0
                              ? ` · ${(mortalProgress.speedBps / 1024 / 1024).toFixed(2)} MB/s`
                              : ''}
                          </span>
                        </div>
                        <div style={{ height: 6, borderRadius: 999, background: 'rgba(148,163,184,0.2)', overflow: 'hidden' }}>
                          <div
                            style={{
                              width: `${mortalProgress.percent}%`,
                              height: '100%',
                              background: 'linear-gradient(90deg, #a855f7, #38bdf8)',
                            }}
                          />
                        </div>
                      </div>
                    )}
                </div>

                {mortalTestMsg && (
                  <div
                    className={`pill ${mortalTestMsg.ok ? 'pill-safe' : 'pill-high'}`}
                    style={{ borderRadius: 6, padding: '6px 10px', whiteSpace: 'normal' }}
                  >
                    {mortalTestMsg.text}
                  </div>
                )}

                <details style={{ fontSize: 12, color: '#94a3b8' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#cbd5e1', padding: '4px 0' }}>
                    高级选项：外部运行器 (.exe/.py) 与自定义 liqi.json 协议热更新（内置 ONNX 模式下无需填写，留空即可）
                  </summary>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, marginTop: 8 }}>
                    <div>
                      <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 4 }}>
                        Mortal 外部可执行文件 / 运行器路径（可选）
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input-dark"
                          value={draftSettings.mortal.executablePath}
                          onChange={(e) =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              mortal: { ...prev.mortal, executablePath: e.target.value },
                            }))
                          }
                          placeholder="使用内置 ONNX 时请留空"
                        />
                        <button className="btn" onClick={() => void handleBrowseMortalFile('exe')}>
                          <FolderOpen size={14} />
                        </button>
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 4 }}>
                        自定义 liqi.json 协议文件（可选，雀魂大版本更新时替换）
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input-dark"
                          value={draftSettings.mortal.customLiqiJsonPath ?? ''}
                          onChange={(e) =>
                            setDraftSettings((prev) => ({
                              ...prev,
                              mortal: { ...prev.mortal, customLiqiJsonPath: e.target.value },
                            }))
                          }
                          placeholder="留空则使用内置核心 Protobuf 定义"
                        />
                        <button className="btn" onClick={() => void handleBrowseMortalFile('liqi')}>
                          <FolderOpen size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                </details>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <button className="btn btn-primary" onClick={handleSaveSettingsClick}>
                  <Save size={14} />
                  保存全部设置
                </button>
                <button className="btn" onClick={() => void handleClearCoachCache()}>
                  清空讲解缓存
                </button>
                {settingsSavedMsg && (
                  <span style={{ fontSize: 13, color: '#34d399' }}>{settingsSavedMsg}</span>
                )}
                {cacheClearedMsg && (
                  <span style={{ fontSize: 13, color: '#7dd3fc' }}>{cacheClearedMsg}</span>
                )}
              </div>
            </div>
          )}
        </main>

        {coachTarget && coachDock === 'bottom' && (
          <div
            style={{
              height: 300,
              minHeight: 220,
              flexShrink: 0,
              padding: '0 16px 12px 16px',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <CoachPanel
              target={coachTarget}
              profiles={settings.llmProfiles}
              activeProfileId={settings.activeLlmProfileId}
              onChangeActiveProfile={onSelectActiveLlmProfile}
              onClose={() => setCoachTarget(null)}
              dockMode={coachDock}
              onToggleDockMode={() => setCoachDock('right')}
            />
          </div>
        )}
        </div>

        {coachTarget && coachDock === 'right' && (
          <aside
            style={{
              width: 370,
              flexShrink: 0,
              padding: '12px 12px 12px 0',
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
            }}
          >
            <CoachPanel
              target={coachTarget}
              profiles={settings.llmProfiles}
              activeProfileId={settings.activeLlmProfileId}
              onChangeActiveProfile={onSelectActiveLlmProfile}
              onClose={() => setCoachTarget(null)}
              dockMode={coachDock}
              onToggleDockMode={() => setCoachDock('bottom')}
            />
          </aside>
        )}
      </div>

      {/* Majsoul Paipu URL Modal */}
      {paipuModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 60,
          }}
        >
          <div
            className="card-panel"
            style={{ width: 620, maxWidth: '92vw', display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ fontWeight: 800, fontSize: 15 }}>导入雀魂牌谱分享链接</div>
            <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.5 }}>
              支持直接粘贴完整分享文本（例如 <code>雀魂牌谱:https://game.maj-soul.com/1/?paipu=260821-...</code>）或牌谱 ID。点击导入后会通过内置雀魂监听窗口自动拉取并解码回放为四麻复盘。
            </div>
            <input
              className="input-dark"
              value={paipuUrlInput}
              onChange={(e) => setPaipuUrlInput(e.target.value)}
              placeholder="粘贴 雀魂牌谱:https://game.maj-soul.com/1/?paipu=... 或牌谱ID"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void handleImportMajsoulUrl(paipuUrlInput);
                }
              }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" onClick={() => setPaipuModalOpen(false)}>
                取消
              </button>
              <button
                className="btn btn-primary"
                onClick={() => void handleImportMajsoulUrl(paipuUrlInput)}
                disabled={!paipuUrlInput.trim()}
              >
                打开并自动抓取牌谱
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paste Replay Modal */}
      {pasteModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 60,
          }}
        >
          <div
            className="card-panel"
            style={{ width: 620, maxWidth: '92vw', display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ fontWeight: 800, fontSize: 15 }}>粘贴牌谱文本或雀魂牌谱链接</div>
            <textarea
              className="input-dark"
              rows={10}
              value={pasteBuffer}
              onChange={(e) => setPasteBuffer(e.target.value)}
              placeholder='粘贴每行一个 JSON 事件的 mjai 文本、JSON 数组，或直接粘贴 雀魂牌谱:https://game.maj-soul.com/1/?paipu=... 链接'
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" onClick={() => setPasteModalOpen(false)}>
                取消
              </button>
              <button className="btn btn-primary" onClick={() => void handleImportPaste()}>
                解析并加载
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export function createInitialSandboxState(): TableState {
  const mkPlayer = (seat: number, wind: SeatWind, name: string, discards: TileInstance[] = []) => ({
    seat,
    wind,
    name,
    score: 25000,
    discards: discards.map((t) => ({ tile: t })),
    melds: [],
    isRiichi: false,
  });

  return {
    roundWind: 0,
    kyoku: 1,
    honba: 0,
    kyotaku: 0,
    doraIndicators: parseMpsz('3p'),
    remainingWallCount: 50,
    turn: 5,
    heroSeat: 0,
    heroWind: 0,
    heroScore: 25000,
    heroHand: sortTiles(parseMpsz('2345m450p67p3479s6s')),
    heroMelds: [],
    heroIsRiichi: false,
    players: [
      mkPlayer(0, 0, '自家'),
      mkPlayer(1, 1, '下家', parseMpsz('1z2z9p')),
      mkPlayer(2, 2, '对家'),
      mkPlayer(3, 3, '上家'),
    ],
  };
}
