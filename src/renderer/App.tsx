import React, { useEffect, useMemo, useRef, useState } from 'react';
import { analyzeTurn } from '../core/ev';
import { parseMjaiReplay } from '../core/mjaiParser';
import { SAMPLE_MJAI_REPLAY } from '../core/sampleReplays';
import type {
  AppSettings,
  LiveSessionSnapshot,
  MortalStatus,
  ParsedReplay,
  ProxyStatus,
  TableState,
  WindowMode,
} from '../shared/types';
import { createInitialSandboxState, FullWorkspace } from './components/FullWorkspace';
import { MiniOverlay } from './components/MiniOverlay';

const FALLBACK_SETTINGS: AppSettings = {
  windowMode: 'full',
  safetyPolicy: {
    enableInReplay: true,
    enableInAiMatch: true,
    enableInFriendMatch: true,
    enableInRankedMatch: false,
  },
  mortal: {
    enabled: false,
    executablePath: '',
    modelPath: '',
    useGpu: false,
  },
  strategy: {
    rankTier: 'gold',
    playStyle: 'balanced',
    mortalWeight: 70,
  },
  activeLlmProfileId: 'ds-flash-41',
  llmProfiles: [
    {
      id: 'ds-flash-41',
      name: 'DS Flash 4.1 (在线 OpenAI 兼容)',
      kind: 'online',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'ds-flash-4.1',
      temperature: 0.3,
    },
    {
      id: 'ollama-local',
      name: '本地 Ollama (离线)',
      kind: 'local',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'ollama',
      model: 'qwen2.5:7b',
      temperature: 0.3,
    },
  ],
  blunderThresholdEV: 450,
};

export const App: React.FC = () => {
  const [windowMode, setWindowMode] = useState<WindowMode>('full');
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [rawReplayText, setRawReplayText] = useState<string>(SAMPLE_MJAI_REPLAY);
  const [replayHeroSeat, setReplayHeroSeat] = useState<number>(0);
  const [replaySourceName, setReplaySourceName] = useState('内置示例牌谱（2局）');
  const [capturedReplaySeq, setCapturedReplaySeq] = useState(0);
  const [capturedReplayError, setCapturedReplayError] = useState<string | null>(null);
  const [selectedRoundIdx, setSelectedRoundIdx] = useState(0);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [sandboxState, setSandboxState] = useState<TableState>(() =>
    createInitialSandboxState()
  );
  const [proxyStatus, setProxyStatus] = useState<ProxyStatus>({
    running: false,
    mode: 'explicit',
    proxyPort: 23410,
    pacPort: 23411,
    systemProxyEnabled: false,
    packetsCaptured: 0,
    wsFramesCaptured: 0,
    decodedEvents: 0,
    recentLogs: [],
  });
  const [mortalStatus, setMortalStatus] = useState<MortalStatus>({
    configured: false,
    running: false,
    ready: false,
  });
  const [liveSnapshot, setLiveSnapshot] = useState<LiveSessionSnapshot>({
    active: false,
    roomCategory: 'unknown',
    blockedBySafetyPolicy: false,
    roundLabel: '等待开局',
    state: null,
    analysis: null,
    recentEventsCount: 0,
    recordedMjaiEvents: 0,
    source: 'none',
  });

  const settingsRef = useRef<AppSettings>(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    if (!window.quehunAPI) return;
    void (async () => {
      const [loadedSettings, mode, pStatus, mStatus, snap] = await Promise.all([
        window.quehunAPI!.getSettings(),
        window.quehunAPI!.getWindowMode(),
        window.quehunAPI!.getProxyStatus(),
        window.quehunAPI!.getMortalStatus(),
        window.quehunAPI!.getLiveSnapshot(),
      ]);
      setSettings(loadedSettings);
      setWindowMode(mode);
      if (pStatus) setProxyStatus(pStatus);
      if (mStatus) setMortalStatus(mStatus);
      if (snap) setLiveSnapshot(snap);
    })();

    const unsubSnap = window.quehunAPI.onLiveSnapshot((snap) => {
      setLiveSnapshot(snap);
    });
    const unsubProxy = window.quehunAPI.onProxyStatus((st) => {
      setProxyStatus(st);
    });
    const unsubReplay = window.quehunAPI.onCapturedReplay((ev) => {
      if (ev.error) {
        setCapturedReplayError(ev.error);
        setCapturedReplaySeq((n) => n + 1);
        return;
      }
      try {
        const cur = settingsRef.current;
        let chosenSeat = -1;
        for (let seat = 0; seat < 4; seat++) {
          const parsed = parseMjaiReplay(
            ev.mjaiJsonl,
            seat,
            cur.blunderThresholdEV,
            cur.strategy
          );
          if (parsed.totalDecisions > 0) {
            chosenSeat = seat;
            break;
          }
        }
        if (chosenSeat !== -1) {
          setCapturedReplayError(null);
          setRawReplayText(ev.mjaiJsonl);
          setReplayHeroSeat(chosenSeat);
          setReplaySourceName(ev.label);
          setSelectedRoundIdx(0);
          setSelectedFrameIdx(0);
          setCapturedReplaySeq((n) => n + 1);
        }
      } catch (err) {
        setCapturedReplayError(
          err instanceof Error ? err.message : '自动解析雀魂牌谱失败'
        );
        setCapturedReplaySeq((n) => n + 1);
      }
    });

    return () => {
      unsubSnap();
      unsubProxy();
      unsubReplay();
    };
  }, []);

  const replay: ParsedReplay = useMemo(
    () =>
      parseMjaiReplay(
        rawReplayText,
        replayHeroSeat,
        settings.blunderThresholdEV,
        settings.strategy
      ),
    [rawReplayText, replayHeroSeat, settings.blunderThresholdEV, settings.strategy]
  );

  const currentRound = replay.rounds[selectedRoundIdx] ?? replay.rounds[0];
  const currentFrame =
    currentRound?.frames[selectedFrameIdx] ?? currentRound?.frames[0] ?? null;

  const fallbackAnalysis = useMemo(
    () => analyzeTurn(sandboxState, settings.strategy),
    [sandboxState, settings.strategy]
  );

  const handleLoadReplayText = (rawText: string, label = '自定义牌谱') => {
    // Validate first so invalid input throws cleanly before updating state
    parseMjaiReplay(rawText, 0, settings.blunderThresholdEV, settings.strategy);
    setRawReplayText(rawText);
    setReplayHeroSeat(0);
    setReplaySourceName(label);
    setSelectedRoundIdx(0);
    setSelectedFrameIdx(0);
  };

  const handleResetSampleReplay = () => {
    setRawReplayText(SAMPLE_MJAI_REPLAY);
    setReplayHeroSeat(0);
    setReplaySourceName('内置示例牌谱（2局）');
    setSelectedRoundIdx(0);
    setSelectedFrameIdx(0);
  };

  const handleChangeReplayHeroSeat = (seat: number) => {
    setReplayHeroSeat(seat);
    setSelectedRoundIdx(0);
    setSelectedFrameIdx(0);
  };

  const handleSaveSettings = async (next: AppSettings) => {
    if (window.quehunAPI) {
      const saved = await window.quehunAPI.saveSettings(next);
      setSettings(saved);
      const ms = await window.quehunAPI.getMortalStatus();
      if (ms) setMortalStatus(ms);
    } else {
      setSettings(next);
    }
  };

  const handleSelectActiveLlmProfile = (profileId: string) => {
    void handleSaveSettings({
      ...settings,
      activeLlmProfileId: profileId,
    });
  };

  const handleSwitchMode = async (mode: WindowMode) => {
    if (window.quehunAPI) {
      const applied = await window.quehunAPI.setWindowMode(mode);
      setWindowMode(applied);
    } else {
      setWindowMode(mode);
    }
  };

  if (windowMode === 'mini') {
    return (
      <MiniOverlay
        frame={currentFrame}
        liveSnapshot={liveSnapshot}
        mortalStatus={mortalStatus}
        fallbackState={sandboxState}
        fallbackAnalysis={fallbackAnalysis}
        settings={settings}
        onSelectActiveLlmProfile={handleSelectActiveLlmProfile}
        canPrev={Boolean(currentRound && selectedFrameIdx > 0)}
        canNext={Boolean(
          currentRound && selectedFrameIdx < currentRound.frames.length - 1
        )}
        onPrev={() => setSelectedFrameIdx((i) => Math.max(0, i - 1))}
        onNext={() =>
          setSelectedFrameIdx((i) =>
            Math.min((currentRound?.frames.length ?? 1) - 1, i + 1)
          )
        }
        onExpandFull={() => void handleSwitchMode('full')}
      />
    );
  }

  return (
    <FullWorkspace
      replay={replay}
      selectedRoundIdx={selectedRoundIdx}
      selectedFrameIdx={selectedFrameIdx}
      onSelectRound={setSelectedRoundIdx}
      onSelectFrame={setSelectedFrameIdx}
      onLoadReplayText={handleLoadReplayText}
      onResetSampleReplay={handleResetSampleReplay}
      replaySourceName={replaySourceName}
      replayHeroSeat={replayHeroSeat}
      onChangeReplayHeroSeat={handleChangeReplayHeroSeat}
      capturedReplaySeq={capturedReplaySeq}
      capturedReplayError={capturedReplayError}
      sandboxState={sandboxState}
      onChangeSandboxState={setSandboxState}
      settings={settings}
      onSaveSettings={handleSaveSettings}
      onSyncSettings={setSettings}
      onSelectActiveLlmProfile={handleSelectActiveLlmProfile}
      onSwitchToMini={() => void handleSwitchMode('mini')}
      proxyStatus={proxyStatus}
      onChangeProxyStatus={setProxyStatus}
      mortalStatus={mortalStatus}
      onChangeMortalStatus={setMortalStatus}
      liveSnapshot={liveSnapshot}
      onChangeLiveSnapshot={setLiveSnapshot}
    />
  );
};
