import React from 'react';
import { formatTileZh } from '../../core/tiles';
import type { CallAnalysis } from '../../shared/types';
import { TileBadge } from './TileBadge';

interface CallDecisionCardProps {
  item: CallAnalysis;
  rank: number;
  compact?: boolean;
}

const ACTION_META: Record<
  CallAnalysis['action'],
  { label: string; color: string; bg: string; border: string }
> = {
  pass: {
    label: '过牌（不鸣牌）',
    color: '#7dd3fc',
    bg: 'rgba(56,189,248,0.14)',
    border: 'rgba(56,189,248,0.42)',
  },
  chi: {
    label: '吃牌',
    color: '#34d399',
    bg: 'rgba(16,185,129,0.16)',
    border: 'rgba(16,185,129,0.5)',
  },
  pon: {
    label: '碰牌',
    color: '#fbbf24',
    bg: 'rgba(245,158,11,0.16)',
    border: 'rgba(245,158,11,0.5)',
  },
  daiminkan: {
    label: '大明杠',
    color: '#d8b4fe',
    bg: 'rgba(168,85,247,0.16)',
    border: 'rgba(168,85,247,0.5)',
  },
};

export const CallDecisionCard: React.FC<CallDecisionCardProps> = ({
  item,
  rank,
  compact = false,
}) => {
  const meta = ACTION_META[item.action];
  const tileSize = compact ? 'sm' : 'md';
  const shantenText =
    item.shanten <= -1 ? '和牌' : item.shanten === 0 ? '听牌' : `${item.shanten}向听`;

  return (
    <div
      className={`discard-card ${rank === 1 ? 'is-top' : ''}`}
      style={{
        padding: compact ? '10px 10px' : '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        borderColor: rank === 1 ? meta.border : undefined,
      }}
    >
      {/* Prominent Action Title + EV + Mortal */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              background: rank === 1 ? '#10b981' : 'rgba(148,163,184,0.18)',
              color: rank === 1 ? '#042f2e' : '#e2e8f0',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              fontWeight: 900,
              flexShrink: 0,
            }}
          >
            {rank}
          </span>
          <span
            style={{
              fontSize: compact ? 16 : 19,
              fontWeight: 900,
              color: meta.color,
              letterSpacing: 0.3,
            }}
          >
            {meta.label}
          </span>
          {rank === 1 && (
            <span className="pill pill-safe" style={{ fontSize: 11, fontWeight: 800 }}>
              首选推荐
            </span>
          )}
          {item.mortalScore !== undefined && (
            <span
              className="pill"
              style={{
                background: 'rgba(168,85,247,0.2)',
                borderColor: 'rgba(168,85,247,0.55)',
                color: '#d8b4fe',
                fontSize: 11.5,
                fontWeight: 700,
              }}
            >
              Mortal {item.mortalScore}%
            </span>
          )}
          {item.blendedScore !== undefined && (
            <span
              className="pill"
              style={{
                background: 'rgba(16,185,129,0.18)',
                borderColor: 'rgba(16,185,129,0.5)',
                color: '#6ee7b7',
                fontSize: 11.5,
                fontWeight: 700,
              }}
            >
              综合 {item.blendedScore}
            </span>
          )}
        </div>

        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div
            style={{
              fontWeight: 900,
              fontSize: compact ? 14 : 16,
              color: item.netEV >= 0 ? '#34d399' : '#fda4af',
            }}
          >
            EV {item.netEV >= 0 ? `+${item.netEV}` : item.netEV}
          </div>
          {item.action !== 'pass' && (
            <div style={{ fontSize: 11.5, color: item.evDiffVsPass >= 0 ? '#6ee7b7' : '#fda4af' }}>
              较过牌 {item.evDiffVsPass >= 0 ? `+${item.evDiffVsPass}` : item.evDiffVsPass}
            </div>
          )}
        </div>
      </div>

      {/* Big Visual Tile Combination Strip */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 6,
          padding: compact ? '6px 8px' : '8px 10px',
          borderRadius: 8,
          background: meta.bg,
          border: `1px solid ${meta.border}`,
          fontSize: compact ? 13 : 14,
          fontWeight: 700,
        }}
      >
        {item.action === 'pass' ? (
          <>
            <span style={{ color: '#bae6fd' }}>跳过</span>
            {item.calledTile && <TileBadge tile={item.calledTile} size={tileSize} />}
            <span style={{ color: '#cbd5e1', fontSize: compact ? 12 : 13 }}>
              保留当前手牌与门清权利
            </span>
          </>
        ) : (
          <>
            <span style={{ color: '#e2e8f0' }}>用手牌</span>
            {(item.consumeTiles ?? []).map((t, idx) => (
              <React.Fragment key={`${t.id}-${t.isRed ? 'r' : 'n'}-${idx}`}>
                {idx > 0 && <span style={{ color: '#94a3b8' }}>+</span>}
                <TileBadge tile={t} size={tileSize} />
              </React.Fragment>
            ))}
            <span style={{ color: meta.color, fontWeight: 900, margin: '0 2px' }}>
              {item.action === 'chi' ? '吃' : item.action === 'pon' ? '碰' : '杠'}
            </span>
            {item.calledTile && (
              <TileBadge
                tile={item.calledTile}
                size={tileSize}
                highlight="actual"
                title={`来张 ${formatTileZh(item.calledTile)}`}
              />
            )}
            {item.bestDiscard && (
              <>
                <span style={{ color: '#94a3b8', marginLeft: 4 }}>→ 推荐切</span>
                <TileBadge
                  tile={item.bestDiscard}
                  size={tileSize}
                  highlight="best"
                  title={`切 ${formatTileZh(item.bestDiscard)}`}
                />
              </>
            )}
          </>
        )}
      </div>

      {/* Shanten & Details */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          fontSize: compact ? 11.5 : 12.5,
          color: '#94a3b8',
        }}
      >
        <span>
          <strong style={{ color: '#e2e8f0' }}>{shantenText}</strong> · 进张 {item.ukeireCount} 枚 · 期望打点{' '}
          {item.expectedWinScore}
        </span>
        <span>{item.reasons.join(' · ')}</span>
      </div>
    </div>
  );
};
