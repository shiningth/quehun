import React, { useEffect, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Maximize2, Pin } from 'lucide-react';
import { buildTurnCoachMessages, makeTurnCacheKey } from '../../core/coachPrompt';
import { formatTileZh, tilesEqual } from '../../core/tiles';
import type {
  AppSettings,
  DecisionFrame,
  DiscardAnalysis,
  LiveSessionSnapshot,
  MortalStatus,
  TableState,
  TurnAnalysisResult,
} from '../../shared/types';
import { CoachPanel, type CoachSessionTarget } from './CoachPanel';
import { CallDecisionCard } from './CallDecisionCard';
import { DiscardDetailCard } from './DiscardDetailCard';
import { TileBadge } from './TileBadge';

const MELD_LABEL: Record<string, string> = {
  chi: '吃',
  pon: '碰',
  daiminkan: '明杠',
  ankan: '暗杠',
  kakan: '加杠',
};

interface MiniOverlayProps {
  frame: DecisionFrame | null;
  liveSnapshot?: LiveSessionSnapshot;
  mortalStatus?: MortalStatus;
  fallbackState: TableState;
  fallbackAnalysis: TurnAnalysisResult;
  settings: AppSettings;
  onSelectActiveLlmProfile: (profileId: string) => void;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onExpandFull: () => void;
}

export const MiniOverlay: React.FC<MiniOverlayProps> = ({
  frame,
  liveSnapshot,
  mortalStatus,
  fallbackState,
  fallbackAnalysis,
  settings,
  onSelectActiveLlmProfile,
  canPrev,
  canNext,
  onPrev,
  onNext,
  onExpandFull,
}) => {
  const [coachTarget, setCoachTarget] = useState<CoachSessionTarget | null>(null);
  const [mortalFrameAnalysis, setMortalFrameAnalysis] = useState<TurnAnalysisResult | null>(null);
  const usingLive = Boolean(liveSnapshot?.active);
  const blockedLive = Boolean(liveSnapshot?.active && liveSnapshot.blockedBySafetyPolicy);

  useEffect(() => {
    if (usingLive || !frame || !mortalStatus?.ready || !window.quehunAPI) {
      setMortalFrameAnalysis(null);
      return;
    }
    let cancelled = false;
    void window.quehunAPI
      .evaluateTurnWithMortal(frame.state, frame.analysis, settings.strategy)
      .then((res) => {
        if (!cancelled) setMortalFrameAnalysis(res);
      })
      .catch(() => {
        if (!cancelled) setMortalFrameAnalysis(null);
      });
    return () => {
      cancelled = true;
    };
  }, [usingLive, frame, mortalStatus?.ready, settings.strategy]);

  const state =
    usingLive && !blockedLive && liveSnapshot?.state
      ? liveSnapshot.state
      : frame?.state ?? fallbackState;
  const analysis =
    usingLive && !blockedLive && liveSnapshot?.analysis
      ? liveSnapshot.analysis
      : (!usingLive && mortalFrameAnalysis ? mortalFrameAnalysis : frame?.analysis) ??
        fallbackAnalysis;
  const top3 = analysis.discards.slice(0, 3);
  const bestEV = analysis.discards[0]?.netEV ?? 0;

  const openCoach = (focusDiscard?: DiscardAnalysis) => {
    const roundLabel = usingLive ? liveSnapshot?.roundLabel ?? '实时对局' : frame?.roundLabel ?? '沙盒实时';
    const focusText = focusDiscard ? ` · 切 ${formatTileZh(focusDiscard.discard)}` : '';
    const cacheKeyPrefix = makeTurnCacheKey({
      state,
      roundLabel,
      focusDiscard,
      actualAction: usingLive ? undefined : frame?.actualAction,
      model: 'v1',
      strategy: settings.strategy,
      engineSource: analysis.engineSource,
    });
    setCoachTarget({
      id: `${cacheKeyPrefix}-${Date.now()}`,
      title: `AI 教练精讲${focusText}`,
      subtitle: `${roundLabel} 第${state.turn}巡`,
      cacheKeyPrefix,
      baseMessages: buildTurnCoachMessages({
        state,
        analysis,
        roundLabel,
        actualAction: usingLive ? undefined : frame?.actualAction,
        focusDiscard,
        strategy: settings.strategy,
      }),
      kind: 'turn',
    });
  };

  const actualTile =
    !usingLive &&
    (frame?.actualAction.type === 'dahai' || frame?.actualAction.type === 'reach')
      ? frame.actualAction.tile
      : undefined;

  const riichiOpponents = state.players.filter(
    (p) => p.seat !== state.heroSeat && p.isRiichi
  );

  const shantenText =
    analysis.currentShanten <= -1
      ? '和牌'
      : analysis.currentShanten === 0
        ? '听牌'
        : `${analysis.currentShanten}向听`;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        background: '#0b1116',
      }}
    >
      {/* Compact Top Bar */}
      <div
        style={{
          padding: '8px 10px',
          background: '#0e161d',
          borderBottom: '1px solid rgba(148,163,184,0.18)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            className="pill"
            style={{
              background: 'rgba(16,185,129,0.16)',
              borderColor: 'rgba(16,185,129,0.45)',
              color: '#34d399',
            }}
          >
            <Pin size={11} />
            置顶
          </span>
          <span style={{ fontSize: 12, fontWeight: 700 }}>
            {usingLive
              ? `${liveSnapshot?.roundLabel} (实时)`
              : frame
                ? frame.roundLabel
                : '沙盒实时'}{' '}
            · 第{state.turn}巡
          </span>
          <span style={{ fontSize: 11, color: '#94a3b8' }}>
            余{state.remainingWallCount}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {!usingLive && frame && (
            <>
              <button
                className="btn"
                style={{ padding: '4px 6px' }}
                onClick={onPrev}
                disabled={!canPrev}
                title="上一巡"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                className="btn"
                style={{ padding: '4px 6px' }}
                onClick={onNext}
                disabled={!canNext}
                title="下一巡"
              >
                <ChevronRight size={14} />
              </button>
            </>
          )}
          <button
            className="btn btn-primary"
            style={{ padding: '4px 8px', fontSize: 12 }}
            onClick={onExpandFull}
            title="切回完整模式"
          >
            <Maximize2 size={13} />
            完整
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {blockedLive ? (
          <div
            className="card-panel"
            style={{
              padding: 18,
              textAlign: 'center',
              borderColor: 'rgba(244,63,94,0.5)',
              background: 'rgba(244,63,94,0.08)',
              fontSize: 12,
              lineHeight: 1.6,
              color: '#fda4af',
            }}
          >
            <strong>安全策略已开启保护</strong>
            <div style={{ marginTop: 6, color: '#cbd5e1' }}>
              当前为段位场，根据设置自动隐藏实时牌效。对局结束后可在完整模式导入复盘。
            </div>
          </div>
        ) : (
          <>
        {/* Status + Threat Banner */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#121a22',
            padding: '7px 10px',
            borderRadius: 8,
            border: '1px solid rgba(148,163,184,0.16)',
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 700, color: '#38bdf8' }}>{shantenText}</span>
            <span style={{ color: '#64748b' }}>|</span>
            <span style={{ color: '#94a3b8' }}>计算 {analysis.computeTimeMs} ms</span>
          </div>

          {riichiOpponents.length > 0 ? (
            <span
              className="pill pill-high"
              style={{ fontSize: 11 }}
            >
              <AlertTriangle size={11} />
              {riichiOpponents.map((o) => o.name ?? `座${o.seat + 1}`).join('/')} 立直中
            </span>
          ) : (
            <span className="pill pill-safe" style={{ fontSize: 11 }}>
              无立直威胁
            </span>
          )}
        </div>

        {/* Compact Hand Strip */}
        <div
          style={{
            background: '#121a22',
            padding: '8px',
            borderRadius: 8,
            border: '1px solid rgba(148,163,184,0.14)',
          }}
        >
          <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
            当前手牌（绿框=推荐，黄框=实战）
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: 8, columnGap: 5 }}>
            {state.heroHand.map((tile, idx) => {
              const isBest = top3[0] && tilesEqual(tile, top3[0].discard);
              const isActual = actualTile && tilesEqual(tile, actualTile);
              return (
                <TileBadge
                  key={`${tile.id}-${tile.isRed ? 'r' : 'n'}-${idx}`}
                  tile={tile}
                  size="sm"
                  highlight={isBest ? 'best' : isActual ? 'actual' : 'none'}
                />
              );
            })}
          </div>
          {state.heroMelds.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 6, paddingTop: 5, borderTop: '1px dashed rgba(148,163,184,0.16)' }}>
              <span style={{ fontSize: 10.5, color: '#94a3b8' }}>副露：</span>
              {state.heroMelds.map((m, mi) => (
                <div key={mi} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  <span style={{ fontSize: 10, color: '#fbbf24', fontWeight: 700 }}>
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

        {/* Mortal Banner (shown for both Call & Discard turns) */}
        {analysis.mortalSummary && (
          <div
            style={{
              padding: '5px 8px',
              borderRadius: 7,
              background: 'rgba(168,85,247,0.14)',
              border: '1px solid rgba(168,85,247,0.45)',
              fontSize: 11.5,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span style={{ color: '#e9d5ff', display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <strong>Mortal：</strong>
              <span>{analysis.mortalSummary.bestActionLabel}</span>
              {analysis.mortalSummary.riichiBestDiscard && (
                <TileBadge
                  tile={analysis.mortalSummary.riichiBestDiscard}
                  size="sm"
                  highlight="best"
                  title={`立直推荐切 ${formatTileZh(analysis.mortalSummary.riichiBestDiscard)}`}
                />
              )}
            </span>
            <span style={{ color: '#cbd5e1', fontSize: 10.5 }}>
              {analysis.mortalSummary.inferenceMs}ms
            </span>
          </div>
        )}

        {/* Call Recommendations (if any) */}
        {analysis.calls.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 900, color: '#fbbf24' }}>
              鸣牌决策建议（过 / 吃 / 碰 / 杠）
            </div>
            {analysis.calls.map((c, idx) => (
              <CallDecisionCard key={idx} item={c} rank={idx + 1} compact />
            ))}
          </div>
        )}

        {/* Top 3 Discard Cards or Waiting State */}
        {top3.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1' }}>
              Top 3 推荐切牌（点击卡片展开明细）
            </div>
            {top3[0]?.riichiDecision && (
              <div
                style={{
                  padding: '6px 8px',
                  borderRadius: 7,
                  background:
                    top3[0].riichiDecision.recommended === 'riichi'
                      ? 'rgba(245,158,11,0.14)'
                      : 'rgba(56,189,248,0.14)',
                  border:
                    top3[0].riichiDecision.recommended === 'riichi'
                      ? '1px solid rgba(245,158,11,0.45)'
                      : '1px solid rgba(56,189,248,0.45)',
                  fontSize: 11.5,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span>
                  立直{' '}
                  <strong style={{ color: '#fbbf24' }}>
                    {top3[0].riichiDecision.riichiEV >= 0
                      ? `+${top3[0].riichiDecision.riichiEV}`
                      : top3[0].riichiDecision.riichiEV}
                  </strong>{' '}
                  / 默听{' '}
                  <strong style={{ color: '#7dd3fc' }}>
                    {top3[0].riichiDecision.damaEV >= 0
                      ? `+${top3[0].riichiDecision.damaEV}`
                      : top3[0].riichiDecision.damaEV}
                  </strong>
                </span>
                <strong
                  style={{
                    color:
                      top3[0].riichiDecision.recommended === 'riichi' ? '#fde68a' : '#bae6fd',
                  }}
                >
                  {top3[0].riichiDecision.recommended === 'riichi' ? '推荐立直' : '建议默听'}
                </strong>
              </div>
            )}
            {top3.map((item, idx) => (
              <DiscardDetailCard
                key={`${item.discard.id}-${item.discard.isRed ? 'r' : 'n'}`}
                item={item}
                rank={idx + 1}
                bestEV={bestEV}
                mortalWeight={settings.strategy.mortalWeight}
                compact
                isActualDiscard={Boolean(actualTile && tilesEqual(item.discard, actualTile))}
                onAskCoach={(chosen) => openCoach(chosen)}
              />
            ))}
          </div>
        ) : (
          analysis.calls.length === 0 && (
            <div
              style={{
                background: '#121a22',
                borderRadius: 8,
                padding: 10,
                border: '1px solid rgba(148,163,184,0.16)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: '#7dd3fc' }}>
                等待摸牌（{shantenText} · 有效进张 {analysis.waitingUkeire?.totalCount ?? 0} 枚）
              </div>
              {analysis.waitingUkeire && analysis.waitingUkeire.tiles.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: 8, columnGap: 5 }}>
                  {analysis.waitingUkeire.tiles.slice(0, 10).map((u) => (
                    <div
                      key={u.tileId}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 2,
                        background: 'rgba(15,23,42,0.7)',
                        padding: '2px 5px',
                        borderRadius: 5,
                      }}
                    >
                      <TileBadge tile={u.tileId} size="sm" />
                      <span style={{ fontSize: 10, fontWeight: 700 }}>×{u.remaining}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        )}

        {coachTarget && (
          <div style={{ height: 290, flexShrink: 0 }}>
            <CoachPanel
              target={coachTarget}
              profiles={settings.llmProfiles}
              activeProfileId={settings.activeLlmProfileId}
              onChangeActiveProfile={onSelectActiveLlmProfile}
              onClose={() => setCoachTarget(null)}
              compact
            />
          </div>
        )}
          </>
        )}
      </div>
    </div>
  );
};
