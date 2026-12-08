import type { Suit, TileId, TileInstance } from '../shared/types';

export const NUM_TILE_TYPES = 34;

const SUIT_NAMES = ['万', '筒', '索'] as const;
const HONOR_ZH = ['东', '南', '西', '北', '白', '发', '中'] as const;

export function getSuit(id: TileId): Suit {
  if (id < 9) return 'm';
  if (id < 18) return 'p';
  if (id < 27) return 's';
  return 'z';
}

export function getTileNumber(id: TileId): number {
  if (id >= 27) return (id - 27) + 1;
  return (id % 9) + 1;
}

export function isHonor(id: TileId): boolean {
  return id >= 27;
}

export function isTerminal(id: TileId): boolean {
  if (id >= 27) return false;
  const n = id % 9;
  return n === 0 || n === 8;
}

export function isTerminalOrHonor(id: TileId): boolean {
  return isHonor(id) || isTerminal(id);
}

export function isSimple(id: TileId): boolean {
  return !isTerminalOrHonor(id);
}

export function doraIndicatorToDora(indicatorId: TileId): TileId {
  if (indicatorId >= 27 && indicatorId <= 30) {
    // E(27)->S(28)->W(29)->N(30)->E(27)
    return 27 + ((indicatorId - 27 + 1) % 4);
  }
  if (indicatorId >= 31 && indicatorId <= 33) {
    // P(31)->F(32)->C(33)->P(31)
    return 31 + ((indicatorId - 31 + 1) % 3);
  }
  const suitBase = Math.floor(indicatorId / 9) * 9;
  return suitBase + ((indicatorId % 9 + 1) % 9);
}

export function tilesToCounts(tiles: readonly TileInstance[]): number[] {
  const counts = new Array<number>(NUM_TILE_TYPES).fill(0);
  for (const t of tiles) {
    if (t.id >= 0 && t.id < NUM_TILE_TYPES) {
      counts[t.id]++;
    }
  }
  return counts;
}

export function sortTiles(tiles: readonly TileInstance[]): TileInstance[] {
  return [...tiles].sort((a, b) => {
    if (a.id !== b.id) return a.id - b.id;
    return (b.isRed ? 1 : 0) - (a.isRed ? 1 : 0);
  });
}

export function tileKey(tile: TileInstance): string {
  return `${tile.id}${tile.isRed ? 'r' : ''}`;
}

export function tilesEqual(a: TileInstance, b: TileInstance): boolean {
  return a.id === b.id && Boolean(a.isRed) === Boolean(b.isRed);
}

/**
 * Parse MPSZ notation such as "123m450p789s1177z".
 * '0m', '0p', '0s' represent red five (5mr/5pr/5sr).
 */
export function parseMpsz(input: string): TileInstance[] {
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned) return [];
  const result: TileInstance[] = [];
  let digits: string[] = [];

  for (const ch of cleaned) {
    if (ch >= '0' && ch <= '9') {
      digits.push(ch);
    } else if (ch === 'm' || ch === 'p' || ch === 's' || ch === 'z') {
      if (digits.length === 0) {
        throw new Error(`Unexpected suit "${ch}" without digits in "${input}"`);
      }
      const base = ch === 'm' ? 0 : ch === 'p' ? 9 : ch === 's' ? 18 : 27;
      for (const d of digits) {
        const rawNum = Number(d);
        if (ch === 'z') {
          if (rawNum < 1 || rawNum > 7) {
            throw new Error(`Invalid honor tile "${d}z"`);
          }
          result.push({ id: base + rawNum - 1 });
        } else {
          const isRed = rawNum === 0;
          const num = isRed ? 5 : rawNum;
          result.push({
            id: base + num - 1,
            ...(isRed ? { isRed: true } : {}),
          });
        }
      }
      digits = [];
    } else {
      throw new Error(`Invalid character "${ch}" in MPSZ string "${input}"`);
    }
  }

  if (digits.length > 0) {
    throw new Error(`Trailing digits without suit in "${input}"`);
  }

  return result;
}

export function formatMpsz(tiles: readonly TileInstance[]): string {
  const sorted = sortTiles(tiles);
  let out = '';
  let currentSuit: Suit | null = null;

  for (const t of sorted) {
    const suit = getSuit(t.id);
    if (currentSuit !== null && suit !== currentSuit) {
      out += currentSuit;
    }
    currentSuit = suit;
    const num = getTileNumber(t.id);
    out += t.isRed && num === 5 ? '0' : String(num);
  }
  if (currentSuit !== null) {
    out += currentSuit;
  }
  return out;
}

export function formatTileShort(tile: TileInstance | TileId): string {
  const id = typeof tile === 'number' ? tile : tile.id;
  const isRed = typeof tile === 'number' ? false : Boolean(tile.isRed);
  if (id >= 27) {
    return HONOR_ZH[id - 27];
  }
  const suit = getSuit(id);
  const num = getTileNumber(id);
  return `${isRed && num === 5 ? 0 : num}${suit}`;
}

export function formatTileZh(tile: TileInstance | TileId): string {
  const id = typeof tile === 'number' ? tile : tile.id;
  const isRed = typeof tile === 'number' ? false : Boolean(tile.isRed);
  if (id >= 27) {
    return HONOR_ZH[id - 27];
  }
  const suitIdx = Math.floor(id / 9);
  const num = (id % 9) + 1;
  return `${num}${SUIT_NAMES[suitIdx]}${isRed && num === 5 ? '(赤)' : ''}`;
}
