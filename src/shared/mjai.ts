import type { TileId, TileInstance } from './types';

export type MjaiEvent =
  | {
      type: 'start_game';
      names?: [string, string, string, string] | string[];
      id?: number;
    }
  | {
      type: 'start_kyoku';
      bakaze: string; // 'E' | 'S' | 'W' | 'N'
      dora_marker: string;
      kyoku: number; // 1..4
      honba: number;
      kyotaku: number;
      oya: number; // 0..3
      scores: [number, number, number, number];
      tehais: [string[], string[], string[], string[]];
    }
  | {
      type: 'tsumo';
      actor: number;
      pai: string;
    }
  | {
      type: 'dahai';
      actor: number;
      pai: string;
      tsumogiri: boolean;
    }
  | {
      type: 'chi';
      actor: number;
      target: number;
      pai: string;
      consumed: [string, string];
    }
  | {
      type: 'pon';
      actor: number;
      target: number;
      pai: string;
      consumed: [string, string];
    }
  | {
      type: 'daiminkan';
      actor: number;
      target: number;
      pai: string;
      consumed: [string, string, string];
    }
  | {
      type: 'ankan';
      actor: number;
      consumed: [string, string, string, string];
    }
  | {
      type: 'kakan';
      actor: number;
      pai: string;
      consumed: [string, string, string];
    }
  | {
      type: 'reach';
      actor: number;
    }
  | {
      type: 'reach_accepted';
      actor: number;
    }
  | {
      type: 'dora';
      dora_marker: string;
    }
  | {
      type: 'hora';
      actor: number;
      target: number;
      deltas?: number[];
      ura_markers?: string[];
    }
  | {
      type: 'ryukyoku';
      deltas?: number[];
    }
  | {
      type: 'end_kyoku';
    }
  | {
      type: 'end_game';
    };

const HONOR_MAP: Record<string, TileId> = {
  E: 27,
  S: 28,
  W: 29,
  N: 30,
  P: 31,
  F: 32,
  C: 33,
};

const HONOR_REVERSE = ['E', 'S', 'W', 'N', 'P', 'F', 'C'] as const;

/**
 * Convert a standard mjai tile string (e.g. '1m', '5pr', 'E', 'C', '?') to TileInstance.
 */
export function mjaiTileToInstance(tileStr: string): TileInstance {
  const trimmed = tileStr.trim();
  if (trimmed in HONOR_MAP) {
    return { id: HONOR_MAP[trimmed] };
  }
  const match = /^([1-9])([mps])(r?)$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid mjai tile string: "${tileStr}"`);
  }
  const num = Number(match[1]);
  const suit = match[2];
  const isRed = match[3] === 'r' && num === 5;
  const base = suit === 'm' ? 0 : suit === 'p' ? 9 : 18;
  return {
    id: base + (num - 1),
    ...(isRed ? { isRed: true } : {}),
  };
}

/**
 * Convert TileInstance to standard mjai tile string (e.g. '5mr', 'E').
 */
export function instanceToMjaiTile(tile: TileInstance): string {
  const { id, isRed } = tile;
  if (id >= 27 && id <= 33) {
    return HONOR_REVERSE[id - 27];
  }
  if (id < 0 || id > 33) {
    throw new Error(`Invalid TileId: ${id}`);
  }
  const suitIdx = Math.floor(id / 9);
  const num = (id % 9) + 1;
  const suit = suitIdx === 0 ? 'm' : suitIdx === 1 ? 'p' : 's';
  return `${num}${suit}${isRed && num === 5 ? 'r' : ''}`;
}
