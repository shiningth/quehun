import React, { useEffect, useRef, useState } from 'react';
import { PanelBottom, PanelRight, RefreshCw, Send, Sparkles, Square, X, Zap } from 'lucide-react';
import type { ChatMessage, LlmProfile } from '../../shared/types';

export interface CoachSessionTarget {
  id: string;
  title: string;
  subtitle?: string;
  cacheKeyPrefix: string;
  baseMessages: ChatMessage[];
  kind: 'turn' | 'summary';
}

interface CoachPanelProps {
  target: CoachSessionTarget;
  profiles: LlmProfile[];
  activeProfileId: string;
  onChangeActiveProfile: (profileId: string) => void;
  onClose?: () => void;
  compact?: boolean;
  dockMode?: 'bottom' | 'right';
  onToggleDockMode?: () => void;
}

interface DisplayTurn {
  role: 'user' | 'assistant';
  content: string;
  cached?: boolean;
}

const TURN_FOLLOWUPS = [
  '如果这巡不立直选择默听会怎样？',
  '为什么次选切牌不如首选？',
  '对手立直时这里怎么平衡攻守？',
];

const SUMMARY_FOLLOWUPS = [
  '给我制定一套针对弱项的练习清单',
  '这局我在防守弃和上有哪些可以提前注意的信号？',
];

export const CoachPanel: React.FC<CoachPanelProps> = ({
  target,
  profiles,
  activeProfileId,
  onChangeActiveProfile,
  onClose,
  compact = false,
  dockMode,
  onToggleDockMode,
}) => {
  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];

  const [turns, setTurns] = useState<DisplayTurn[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [followUpInput, setFollowUpInput] = useState('');

  const activeReqIdRef = useRef<string | null>(null);
  const fullHistoryRef = useRef<ChatMessage[]>(target.baseMessages);
  const streamingBufferRef = useRef('');
  const bodyEndRef = useRef<HTMLDivElement | null>(null);

  const startRequest = (
    messages: ChatMessage[],
    cacheKey: string | undefined,
    bypassCache: boolean
  ) => {
    if (!activeProfile) {
      setErrorMsg('未找到可用的 LLM 配置档案');
      return;
    }
    if (!window.quehunAPI) {
      setErrorMsg('当前处于浏览器预览模式，请在 Electron 桌面端内使用 AI 教练功能。');
      return;
    }

    if (activeReqIdRef.current) {
      void window.quehunAPI.abortLlmStream(activeReqIdRef.current);
    }

    const reqId = `coach-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeReqIdRef.current = reqId;
    streamingBufferRef.current = '';
    setStreamingText('');
    setErrorMsg(null);
    setIsStreaming(true);

    void window.quehunAPI.startLlmStream({
      requestId: reqId,
      profile: activeProfile,
      messages,
      cacheKey,
      bypassCache,
    });
  };

  // Subscribe to Electron IPC stream events
  useEffect(() => {
    if (!window.quehunAPI) return;

    const unsubChunk = window.quehunAPI.onLlmChunk((ev) => {
      if (ev.requestId !== activeReqIdRef.current) return;
      streamingBufferRef.current += ev.delta;
      setStreamingText(streamingBufferRef.current);
    });

    const unsubDone = window.quehunAPI.onLlmDone((ev) => {
      if (ev.requestId !== activeReqIdRef.current) return;
      activeReqIdRef.current = null;
      const finalText = ev.fullText || streamingBufferRef.current;
      streamingBufferRef.current = '';
      setStreamingText('');
      setIsStreaming(false);

      if (finalText.trim()) {
        fullHistoryRef.current = [
          ...fullHistoryRef.current,
          { role: 'assistant', content: finalText },
        ];
        setTurns((prev) => [
          ...prev,
          { role: 'assistant', content: finalText, cached: ev.cached },
        ]);
      }
    });

    const unsubErr = window.quehunAPI.onLlmError((ev) => {
      if (ev.requestId !== activeReqIdRef.current) return;
      activeReqIdRef.current = null;
      streamingBufferRef.current = '';
      setStreamingText('');
      setIsStreaming(false);
      setErrorMsg(ev.error);
    });

    return () => {
      unsubChunk();
      unsubDone();
      unsubErr();
      if (activeReqIdRef.current && window.quehunAPI) {
        void window.quehunAPI.abortLlmStream(activeReqIdRef.current);
      }
    };
  }, []);

  // Auto-trigger initial explanation whenever target or active model changes
  useEffect(() => {
    fullHistoryRef.current = [...target.baseMessages];
    setTurns([]);
    setErrorMsg(null);
    const cacheKey = `${target.cacheKeyPrefix}:${activeProfile?.id ?? 'none'}:${activeProfile?.model ?? ''}`;
    startRequest(target.baseMessages, cacheKey, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.id, activeProfileId]);

  useEffect(() => {
    bodyEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, streamingText, errorMsg]);

  const handleRegenerate = () => {
    fullHistoryRef.current = [...target.baseMessages];
    setTurns([]);
    const cacheKey = `${target.cacheKeyPrefix}:${activeProfile?.id ?? 'none'}:${activeProfile?.model ?? ''}`;
    startRequest(target.baseMessages, cacheKey, true);
  };

  const handleStop = () => {
    if (activeReqIdRef.current && window.quehunAPI) {
      void window.quehunAPI.abortLlmStream(activeReqIdRef.current);
      activeReqIdRef.current = null;
      if (streamingBufferRef.current.trim()) {
        const partial = streamingBufferRef.current;
        fullHistoryRef.current = [
          ...fullHistoryRef.current,
          { role: 'assistant', content: partial },
        ];
        setTurns((prev) => [...prev, { role: 'assistant', content: partial }]);
      }
      streamingBufferRef.current = '';
      setStreamingText('');
      setIsStreaming(false);
    }
  };

  const sendFollowUp = (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || isStreaming) return;
    const nextHistory: ChatMessage[] = [
      ...fullHistoryRef.current,
      { role: 'user', content: trimmed },
    ];
    fullHistoryRef.current = nextHistory;
    setTurns((prev) => [...prev, { role: 'user', content: trimmed }]);
    setFollowUpInput('');
    startRequest(nextHistory, undefined, true);
  };

  const quickChips = target.kind === 'turn' ? TURN_FOLLOWUPS : SUMMARY_FOLLOWUPS;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: '#0f1720',
        border: '1px solid rgba(56,189,248,0.28)',
        borderRadius: 12,
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: compact ? '8px 10px' : '10px 14px',
          background: '#131f2b',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontWeight: 800,
              fontSize: compact ? 13 : 14,
              color: '#fde68a',
            }}
          >
            <Sparkles size={14} />
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {target.title}
            </span>
          </div>
          {target.subtitle && (
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
              {target.subtitle}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {onToggleDockMode && (
            <button
              className="btn"
              style={{ padding: '4px 8px', fontSize: 12 }}
              onClick={onToggleDockMode}
              title="切换 AI 讲解面板停靠位置（避免遮挡界面）"
            >
              {dockMode === 'bottom' ? <PanelRight size={12} /> : <PanelBottom size={12} />}
              {dockMode === 'bottom' ? '停靠右侧' : '停靠底部'}
            </button>
          )}
          {isStreaming ? (
            <button className="btn btn-danger" style={{ padding: '4px 8px', fontSize: 12 }} onClick={handleStop}>
              <Square size={12} />
              停止
            </button>
          ) : (
            <button className="btn" style={{ padding: '4px 8px', fontSize: 12 }} onClick={handleRegenerate} title="忽略缓存重新生成">
              <RefreshCw size={12} />
              重讲
            </button>
          )}
          {onClose && (
            <button className="btn" style={{ padding: '4px 6px' }} onClick={onClose} title="关闭教练面板">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Model Switcher Bar */}
      <div
        style={{
          padding: compact ? '6px 10px' : '8px 14px',
          background: '#0c131a',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 12,
          flexShrink: 0,
        }}
      >
        <span style={{ color: '#94a3b8', flexShrink: 0 }}>模型：</span>
        <select
          className="input-dark"
          style={{ padding: '4px 8px', fontSize: 12 }}
          value={activeProfile?.id ?? ''}
          onChange={(e) => onChangeActiveProfile(e.target.value)}
        >
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              [{p.kind === 'local' ? '本地' : '在线'}] {p.name} ({p.model})
            </option>
          ))}
        </select>
      </div>

      {/* Messages Body */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: compact ? 10 : 14,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          fontSize: compact ? 12.5 : 13.5,
          lineHeight: 1.65,
        }}
      >
        {turns.map((turn, idx) => (
          <div
            key={idx}
            style={{
              background:
                turn.role === 'user'
                  ? 'rgba(56,189,248,0.14)'
                  : 'rgba(24,35,45,0.9)',
              border:
                turn.role === 'user'
                  ? '1px solid rgba(56,189,248,0.35)'
                  : '1px solid var(--border-subtle)',
              borderRadius: 10,
              padding: compact ? '8px 10px' : '10px 12px',
              alignSelf: turn.role === 'user' ? 'flex-end' : 'stretch',
              maxWidth: turn.role === 'user' ? '88%' : '100%',
              whiteSpace: 'pre-wrap',
            }}
          >
            {turn.role === 'assistant' && turn.cached && (
              <div style={{ marginBottom: 6 }}>
                <span className="pill pill-safe" style={{ fontSize: 10 }}>
                  <Zap size={10} />
                  命中本地缓存（0 Token）
                </span>
              </div>
            )}
            {turn.content}
          </div>
        ))}

        {isStreaming && (
          <div
            style={{
              background: 'rgba(24,35,45,0.9)',
              border: '1px solid rgba(245,158,11,0.4)',
              borderRadius: 10,
              padding: compact ? '8px 10px' : '10px 12px',
              whiteSpace: 'pre-wrap',
            }}
          >
            {streamingText || '正在连接 AI 教练思考中...'}
            <span style={{ color: '#fbbf24', marginLeft: 4 }}>▌</span>
          </div>
        )}

        {errorMsg && (
          <div
            className="pill pill-high"
            style={{ padding: '8px 10px', borderRadius: 8, whiteSpace: 'pre-wrap' }}
          >
            请求失败：{errorMsg}
          </div>
        )}
        <div ref={bodyEndRef} />
      </div>

      {/* Follow-up Input */}
      <div
        style={{
          padding: compact ? 8 : 10,
          borderTop: '1px solid var(--border-subtle)',
          background: '#0c131a',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          flexShrink: 0,
        }}
      >
        {!compact && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {quickChips.map((q) => (
              <button
                key={q}
                className="btn"
                style={{ padding: '3px 8px', fontSize: 11, color: '#cbd5e1' }}
                onClick={() => sendFollowUp(q)}
                disabled={isStreaming}
              >
                {q}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="input-dark"
            value={followUpInput}
            onChange={(e) => setFollowUpInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendFollowUp(followUpInput);
              }
            }}
            placeholder="继续追问这一手（例如：如果切 5p 留听牌怎样？）"
            disabled={isStreaming}
          />
          <button
            className="btn btn-primary"
            style={{ padding: '6px 12px', flexShrink: 0 }}
            onClick={() => sendFollowUp(followUpInput)}
            disabled={isStreaming || !followUpInput.trim()}
          >
            <Send size={13} />
          </button>
        </div>
      </div>
    </div>
  );
};
