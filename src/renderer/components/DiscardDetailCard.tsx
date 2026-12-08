import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { formatTileZh } from '../../core/tiles';
import type { DiscardAnalysis, SafetyLevel } from '../../shared/types';
import { TileBadge } from './TileBadge';

const SAFETY_TEXT: Record<SafetyLevel, string> = {
  safe: '安全',
  low: '低危',
  medium: '中危',
  high: '高危',
};

interface DiscardDetailCardProps {
  item: DiscardAnalysis;
  rank: number;
  bestEV: number;
  mortalWeight?: number;
  isActualDiscard?: boolean;
  compact?: boolean;
  defaultExpanded?: boolean;
  onAskCoach?: (item: DiscardAnalysis) => void;
}

export const DiscardDetailCard: React.FC<DiscardDetailCardProps> = ({
  item,
  rank,
  bestEV,
  mortalWeight = 70,
  isActualDiscard = false,
  compact = false,
  defaultExpanded = false,
  onAskCoach,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const evDiff = item.netEV - bestEV;
  const barRatio =
    item.blendedScore !== undefined
      ? Math.max(8, Math.min(100, item.blendedScore))
      : bestEV > 0
        ? Math.max(8, Math.min(100, Math.round((item.netEV / bestEV) * 100)))
        : rank === 1
          ? 100
          : 40;
  const shantenLabel =
    item.shanten <= -1 ? '和牌' : item.shanten === 0 ? '听牌' : `${item.shanten}向听`;

  return (
    <div
      className={`discard-card ${rank === 1 ? 'is-top' : ''} ${isActualDiscard ? 'is-actual' : ''}`}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: compact ? 8 : 12,
          cursor: 'pointer',
        }}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <div
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            background: rank === 1 ? '#10b981' : 'rgba(148,163,184,0.15)',
            color: rank === 1 ? '#042f2e' : '#cbd5e1',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 12,
            fontWeight: 800,
            flexShrink: 0,
          }}
        >
          {rank}
        </div>

        <TileBadge
          tile={item.discard}
          size={compact ? 'sm' : 'md'}
          safetyLevel={item.safety.level}
          title={`切 ${formatTileZh(item.discard)}`}
        />

        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700, fontSize: compact ? 13 : 14 }}>
                切 {formatTileZh(item.discard)}
              </span>
              {item.shanten === 0 &&
                (item.riichiDecision?.recommended === 'riichi' ||
                  (item.mortalRiichiProb ?? 0) >= 20) && (
                  <span
                    className="pill"
                    style={{
                      background: 'rgba(245,158,11,0.22)',
                      borderColor: 'rgba(245,158,11,0.65)',
                      color: '#fde68a',
                      fontWeight: 800,
                    }}
                  >
                    立直切
                    {item.mortalRiichiProb !== undefined && item.mortalRiichiProb > 0
                      ? ` ${item.mortalRiichiProb}%`
                      : ''}
                  </span>
                )}
              <span className="pill">{shantenLabel}</span>
              <span className="pill">进张 {item.ukeireCount} 枚</span>
              <span className={`pill pill-${item.safety.level}`}>
                {SAFETY_TEXT[item.safety.level]} {(item.safety.dealInRate * 100).toFixed(1)}%
              </span>
              {item.mortalScore !== undefined && (
                <span
                  className="pill"
                  style={{
                    background: 'rgba(168,85,247,0.2)',
                    borderColor: 'rgba(168,85,247,0.55)',
                    color: '#d8b4fe',
                  }}
                >
                  Mortal {item.mortalScore}%
                </span>
              )}
              {item.blendedScore !== undefined && (
                <span
                  className="pill"
                  style={{
                    background: 'rgba(16,185,129,0.16)',
                    borderColor: 'rgba(16,185,129,0.5)',
                    color: '#6ee7b7',
                  }}
                  title={`综合权重 = Mortal ${mortalWeight}% + 数学EV ${100 - mortalWeight}%`}
                >
                  综合 {item.blendedScore}
                </span>
              )}
              {isActualDiscard && (
                <span
                  className="pill"
                  style={{
                    background: 'rgba(245,158,11,0.18)',
                    borderColor: 'rgba(245,158,11,0.5)',
                    color: '#fbbf24',
                  }}
                >
                  实战选择
                </span>
              )}
            </div>

            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div
                style={{
                  fontWeight: 800,
                  fontSize: compact ? 13 : 15,
                  color: item.netEV >= 0 ? '#34d399' : '#fda4af',
                }}
              >
                EV {item.netEV >= 0 ? `+${item.netEV}` : item.netEV}
              </div>
              {rank > 1 && (
                <div style={{ fontSize: 11, color: evDiff >= 0 ? '#7dd3fc' : '#94a3b8' }}>
                  较首选 EV {evDiff >= 0 ? `+${evDiff}` : evDiff}
                </div>
              )}
            </div>
          </div>

          <div
            style={{
              marginTop: 6,
              height: 4,
              borderRadius: 999,
              background: 'rgba(148,163,184,0.16)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${barRatio}%`,
                height: '100%',
                background:
                  rank === 1
                    ? 'linear-gradient(90deg, #10b981, #38bdf8)'
                    : 'rgba(148,163,184,0.55)',
              }}
            />
          </div>

          {item.riichiDecision && (
            <div
              style={{
                marginTop: 6,
                padding: '4px 8px',
                borderRadius: 6,
                background:
                  item.riichiDecision.recommended === 'riichi'
                    ? 'rgba(245,158,11,0.12)'
                    : 'rgba(56,189,248,0.12)',
                border:
                  item.riichiDecision.recommended === 'riichi'
                    ? '1px solid rgba(245,158,11,0.35)'
                    : '1px solid rgba(56,189,248,0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                flexWrap: 'wrap',
                fontSize: compact ? 11 : 12,
              }}
            >
              <span style={{ color: '#e2e8f0' }}>
                立直 EV{' '}
                <strong style={{ color: '#fbbf24' }}>
                  {item.riichiDecision.riichiEV >= 0
                    ? `+${item.riichiDecision.riichiEV}`
                    : item.riichiDecision.riichiEV}
                </strong>{' '}
                vs 默听 EV{' '}
                <strong style={{ color: '#7dd3fc' }}>
                  {item.riichiDecision.damaEV >= 0
                    ? `+${item.riichiDecision.damaEV}`
                    : item.riichiDecision.damaEV}
                </strong>
                {!item.riichiDecision.damaHasYaku && (
                  <span style={{ color: '#94a3b8', marginLeft: 4 }}>(无役仅自摸)</span>
                )}
              </span>
              <span
                className="pill"
                style={{
                  fontSize: 10.5,
                  background:
                    item.riichiDecision.recommended === 'riichi'
                      ? 'rgba(245,158,11,0.22)'
                      : 'rgba(56,189,248,0.22)',
                  borderColor:
                    item.riichiDecision.recommended === 'riichi'
                      ? 'rgba(245,158,11,0.55)'
                      : 'rgba(56,189,248,0.55)',
                  color:
                    item.riichiDecision.recommended === 'riichi' ? '#fde68a' : '#bae6fd',
                }}
              >
                {item.riichiDecision.recommended === 'riichi'
                  ? `推荐立直 (+${item.riichiDecision.evDiff})`
                  : `建议默听 (+${item.riichiDecision.evDiff})`}
              </span>
            </div>
          )}

          <div
            style={{
              marginTop: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {item.reasons.map((r, idx) => (
                <span key={idx} style={{ fontSize: 11, color: '#94a3b8' }}>
                  · {r}
                </span>
              ))}
            </div>
            <span style={{ color: '#64748b', display: 'inline-flex', alignItems: 'center' }}>
              {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </span>
          </div>
        </div>
      </div>

      {expanded && (
        <div
          style={{
            marginTop: 10,
            paddingTop: 10,
            borderTop: '1px solid rgba(148,163,184,0.14)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            fontSize: 12,
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: 6,
              background: 'rgba(11,17,22,0.55)',
              padding: 8,
              borderRadius: 8,
            }}
          >
            <div>
              <div style={{ color: '#64748b', fontSize: 11 }}>和牌率</div>
              <div style={{ fontWeight: 700 }}>{(item.winProb * 100).toFixed(1)}%</div>
            </div>
            <div>
              <div style={{ color: '#64748b', fontSize: 11 }}>期望打点</div>
              <div style={{ fontWeight: 700 }}>{item.expectedWinScore}</div>
            </div>
            <div>
              <div style={{ color: '#64748b', fontSize: 11 }}>二阶均进 / 好形</div>
              <div style={{ fontWeight: 700 }}>
                {item.secondOrderAvg} / {(item.goodWaitRate * 100).toFixed(0)}%
              </div>
            </div>
            <div>
              <div style={{ color: '#64748b', fontSize: 11 }}>期望放铳损失</div>
              <div style={{ fontWeight: 700, color: '#fda4af' }}>
                -{item.safety.expectedDealInLoss}
              </div>
            </div>
          </div>

          <div>
            {item.riichiDecision && (
              <div style={{ color: '#fde68a', marginBottom: 4 }}>
                立直/默听判定：{item.riichiDecision.reason}（立直和率{' '}
                {(item.riichiDecision.riichiWinProb * 100).toFixed(1)}% / {item.riichiDecision.riichiScore}点 vs 默听和率{' '}
                {(item.riichiDecision.damaWinProb * 100).toFixed(1)}% / {item.riichiDecision.damaScore}点）
              </div>
            )}
            <div style={{ color: '#94a3b8', marginBottom: 4 }}>
              安全依据：{item.safety.tags.join(' / ')}
            </div>
            <div style={{ color: '#94a3b8', marginBottom: 4 }}>
              有效进张明细（共 {item.ukeireCount} 枚）：
            </div>
            {item.ukeireTiles.length === 0 ? (
              <div style={{ color: '#64748b' }}>暂无有效进张</div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {item.ukeireTiles.map((u) => (
                  <div
                    key={u.tileId}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      background: 'rgba(15,23,42,0.7)',
                      padding: '3px 6px',
                      borderRadius: 6,
                      border: '1px solid rgba(148,163,184,0.16)',
                    }}
                  >
                    <TileBadge tile={u.tileId} size="sm" />
                    <span style={{ fontWeight: 700, fontSize: 11 }}>×{u.remaining}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {onAskCoach && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                className="btn btn-amber"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={(e) => {
                  e.stopPropagation();
                  onAskCoach(item);
                }}
              >
                <Sparkles size={13} />
                AI 教练讲解这一手
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
