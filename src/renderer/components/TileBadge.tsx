import React from 'react';
import { formatTileZh } from '../../core/tiles';
import type { SafetyLevel, TileId, TileInstance } from '../../shared/types';

import Man1 from '../assets/tiles/Man1.svg';
import Man2 from '../assets/tiles/Man2.svg';
import Man3 from '../assets/tiles/Man3.svg';
import Man4 from '../assets/tiles/Man4.svg';
import Man5 from '../assets/tiles/Man5.svg';
import Man5Dora from '../assets/tiles/Man5-Dora.svg';
import Man6 from '../assets/tiles/Man6.svg';
import Man7 from '../assets/tiles/Man7.svg';
import Man8 from '../assets/tiles/Man8.svg';
import Man9 from '../assets/tiles/Man9.svg';

import Pin1 from '../assets/tiles/Pin1.svg';
import Pin2 from '../assets/tiles/Pin2.svg';
import Pin3 from '../assets/tiles/Pin3.svg';
import Pin4 from '../assets/tiles/Pin4.svg';
import Pin5 from '../assets/tiles/Pin5.svg';
import Pin5Dora from '../assets/tiles/Pin5-Dora.svg';
import Pin6 from '../assets/tiles/Pin6.svg';
import Pin7 from '../assets/tiles/Pin7.svg';
import Pin8 from '../assets/tiles/Pin8.svg';
import Pin9 from '../assets/tiles/Pin9.svg';

import Sou1 from '../assets/tiles/Sou1.svg';
import Sou2 from '../assets/tiles/Sou2.svg';
import Sou3 from '../assets/tiles/Sou3.svg';
import Sou4 from '../assets/tiles/Sou4.svg';
import Sou5 from '../assets/tiles/Sou5.svg';
import Sou5Dora from '../assets/tiles/Sou5-Dora.svg';
import Sou6 from '../assets/tiles/Sou6.svg';
import Sou7 from '../assets/tiles/Sou7.svg';
import Sou8 from '../assets/tiles/Sou8.svg';
import Sou9 from '../assets/tiles/Sou9.svg';

import Ton from '../assets/tiles/Ton.svg';
import Nan from '../assets/tiles/Nan.svg';
import Shaa from '../assets/tiles/Shaa.svg';
import Pei from '../assets/tiles/Pei.svg';
import Haku from '../assets/tiles/Haku.svg';
import Hatsu from '../assets/tiles/Hatsu.svg';
import Chun from '../assets/tiles/Chun.svg';

const TILE_SVG_BY_ID: readonly string[] = [
  Man1, Man2, Man3, Man4, Man5, Man6, Man7, Man8, Man9,
  Pin1, Pin2, Pin3, Pin4, Pin5, Pin6, Pin7, Pin8, Pin9,
  Sou1, Sou2, Sou3, Sou4, Sou5, Sou6, Sou7, Sou8, Sou9,
  Ton, Nan, Shaa, Pei, Haku, Hatsu, Chun,
];

function resolveTileSvg(id: TileId, isRed: boolean): string {
  if (isRed) {
    if (id === 4) return Man5Dora;
    if (id === 13) return Pin5Dora;
    if (id === 22) return Sou5Dora;
  }
  return TILE_SVG_BY_ID[id] ?? Haku;
}

const SAFETY_DOT_COLOR: Record<SafetyLevel, string> = {
  safe: '#10b981',
  low: '#38bdf8',
  medium: '#fb923c',
  high: '#f43f5e',
};

const SIZE_MAP = {
  sm: { width: 30, height: 42 },
  md: { width: 40, height: 56 },
  lg: { width: 48, height: 67 },
} as const;

interface TileBadgeProps {
  tile: TileInstance | TileId;
  size?: 'sm' | 'md' | 'lg';
  highlight?: 'best' | 'actual' | 'blunder' | 'none';
  safetyLevel?: SafetyLevel;
  onClick?: () => void;
  title?: string;
}

export const TileBadge: React.FC<TileBadgeProps> = ({
  tile,
  size = 'md',
  highlight = 'none',
  safetyLevel,
  onClick,
  title,
}) => {
  const id = typeof tile === 'number' ? tile : tile.id;
  const isRed = typeof tile === 'number' ? false : Boolean(tile.isRed);
  const dims = SIZE_MAP[size];
  const src = resolveTileSvg(id, isRed);
  const label = title ?? formatTileZh(tile);

  const highlightClass =
    highlight === 'best'
      ? 'highlight-best'
      : highlight === 'actual'
        ? 'highlight-actual'
        : highlight === 'blunder'
          ? 'highlight-blunder'
          : '';

  return (
    <span
      className={`tile-badge ${highlightClass}`}
      onClick={onClick}
      title={label}
      style={{
        width: dims.width,
        height: dims.height,
        cursor: onClick ? 'pointer' : undefined,
        background: 'linear-gradient(180deg, #fffdf7 0%, #f3ecdd 86%, #c99241 86%, #a67123 100%)',
        border: isRed ? '1px solid #f43f5e' : '1px solid #d5cab6',
        borderRadius: 6,
        padding: size === 'sm' ? '2px 2px 5px 2px' : '3px 3px 6px 3px',
      }}
    >
      <img
        src={src}
        alt={label}
        draggable={false}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          display: 'block',
          pointerEvents: 'none',
        }}
      />
      {safetyLevel && (
        <span
          className="tile-safety-dot"
          style={{ background: SAFETY_DOT_COLOR[safetyLevel] }}
        />
      )}
    </span>
  );
};
