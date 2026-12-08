import type { TableState, TileId, UkeireTile } from '../shared/types';
import { calculateShanten } from './shanten';
import { NUM_TILE_TYPES } from './tiles';

/**
 * Compute remaining unseen tile counts (0..33) from TableState.
 * Deducts hero hand, all discards, all melds, and dora indicators.
 */
export function buildRemainingWall(state: TableState): number[] {
  const wall = new Array<number>(NUM_TILE_TYPES).fill(4);

  const deduct = (id: TileId) => {
    if (id >= 0 && id < NUM_TILE_TYPES && wall[id] > 0) {
      wall[id]--;
    }
  };

  for (const t of state.heroHand) {
    deduct(t.id);
  }
  for (const m of state.heroMelds) {
    for (const t of m.tiles) {
      deduct(t.id);
    }
  }
  for (const p of state.players) {
    for (const d of p.discards) {
      if (d.calledBy !== undefined) continue;
      deduct(d.tile.id);
    }
    if (p.seat !== state.heroSeat) {
      for (const m of p.melds) {
        for (const t of m.tiles) {
          deduct(t.id);
        }
      }
    }
  }
  for (const doraInd of state.doraIndicators) {
    deduct(doraInd.id);
  }

  return wall;
}

export interface UkeireResult {
  shanten: number;
  totalCount: number;
  tiles: UkeireTile[];
}

/**
 * Compute 1st-order ukeire for a 13 - 3*meldCount hand.
 */
export function calculateUkeire(
  counts13: readonly number[],
  meldCount: number,
  remainingWall: readonly number[]
): UkeireResult {
  const baseShanten = calculateShanten(counts13, meldCount).shanten;
  const work = [...counts13];
  const tiles: UkeireTile[] = [];
  let totalCount = 0;

  for (let id = 0; id < NUM_TILE_TYPES; id++) {
    if (work[id] >= 4) continue;
    work[id]++;
    const nextShanten = calculateShanten(work, meldCount).shanten;
    work[id]--;

    if (nextShanten < baseShanten) {
      const rem = Math.max(0, remainingWall[id] ?? 0);
      if (rem > 0) {
        tiles.push({ tileId: id, remaining: rem });
        totalCount += rem;
      }
    }
  }

  tiles.sort((a, b) => b.remaining - a.remaining || a.tileId - b.tileId);

  return {
    shanten: baseShanten,
    totalCount,
    tiles,
  };
}

export interface SecondOrderResult {
  secondOrderAvg: number;
  goodWaitRate: number;
  enrichedTiles: UkeireTile[];
}

/**
 * Compute 2nd-order ukeire and good-wait rate (for tenpai or 1-shanten hands).
 * For tenpai (shanten === 0), goodWaitRate is 1 if totalCount >= 5 (e.g. ryanmen/nobetan/sanmen), else 0.
 * For 1-shanten (shanten === 1), simulates drawing each ukeire tile, picking the best discard,
 * and measuring the resulting tenpai wait count.
 */
export function calculateSecondOrderUkeire(
  counts13: readonly number[],
  meldCount: number,
  remainingWall: readonly number[]
): SecondOrderResult {
  const ukeire = calculateUkeire(counts13, meldCount, remainingWall);

  if (ukeire.shanten <= 0) {
    const isGood = ukeire.totalCount >= 5;
    return {
      secondOrderAvg: ukeire.totalCount,
      goodWaitRate: ukeire.totalCount > 0 && isGood ? 1 : 0,
      enrichedTiles: ukeire.tiles.map((t) => ({
        ...t,
        nextUkeire: ukeire.totalCount,
        isGoodWait: isGood,
      })),
    };
  }

  if (ukeire.shanten > 2 || ukeire.totalCount === 0) {
    return {
      secondOrderAvg: ukeire.totalCount,
      goodWaitRate: 0,
      enrichedTiles: ukeire.tiles,
    };
  }

  const work = [...counts13];
  const wallWork = [...remainingWall];
  let weightedSum = 0;
  let goodWeight = 0;
  const enrichedTiles: UkeireTile[] = [];

  for (const tile of ukeire.tiles) {
    work[tile.tileId]++;
    if (wallWork[tile.tileId] > 0) wallWork[tile.tileId]--;

    let bestNextCount = 0;
    for (let discardId = 0; discardId < NUM_TILE_TYPES; discardId++) {
      if (work[discardId] === 0) continue;
      work[discardId]--;
      const afterShanten = calculateShanten(work, meldCount).shanten;
      if (afterShanten < ukeire.shanten) {
        const nextUk = calculateUkeire(work, meldCount, wallWork);
        if (nextUk.totalCount > bestNextCount) {
          bestNextCount = nextUk.totalCount;
        }
      }
      work[discardId]++;
    }

    work[tile.tileId]--;
    if (remainingWall[tile.tileId] > 0) wallWork[tile.tileId]++;

    const isGoodWait = ukeire.shanten === 1 ? bestNextCount >= 5 : bestNextCount >= 16;
    weightedSum += tile.remaining * bestNextCount;
    if (isGoodWait) {
      goodWeight += tile.remaining;
    }

    enrichedTiles.push({
      ...tile,
      nextUkeire: bestNextCount,
      isGoodWait,
    });
  }

  return {
    secondOrderAvg: ukeire.totalCount > 0 ? weightedSum / ukeire.totalCount : 0,
    goodWaitRate: ukeire.totalCount > 0 ? goodWeight / ukeire.totalCount : 0,
    enrichedTiles,
  };
}
