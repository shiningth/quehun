import { describe, expect, it } from 'vitest';
import { estimateHandScore } from '../src/core/scoring';
import { doraIndicatorToDora, parseMpsz, tilesToCounts } from '../src/core/tiles';
import { buildRemainingWall, calculateSecondOrderUkeire, calculateUkeire } from '../src/core/ukeire';
import type { TableState } from '../src/shared/types';

function makeBaseState(handMpsz: string, doraMpsz = '1z'): TableState {
  return {
    roundWind: 0,
    kyoku: 1,
    honba: 0,
    kyotaku: 0,
    doraIndicators: parseMpsz(doraMpsz),
    remainingWallCount: 52,
    turn: 5,
    heroSeat: 0,
    heroWind: 0,
    heroScore: 25000,
    heroHand: parseMpsz(handMpsz),
    heroMelds: [],
    heroIsRiichi: false,
    players: [0, 1, 2, 3].map((seat) => ({
      seat,
      wind: seat as 0 | 1 | 2 | 3,
      score: 25000,
      discards: [],
      melds: [],
      isRiichi: false,
    })),
  };
}

describe('Ukeire and Scoring', () => {
  it('maps dora indicators correctly across suits and honors', () => {
    expect(doraIndicatorToDora(parseMpsz('8m')[0].id)).toBe(parseMpsz('9m')[0].id);
    expect(doraIndicatorToDora(parseMpsz('9m')[0].id)).toBe(parseMpsz('1m')[0].id);
    expect(doraIndicatorToDora(parseMpsz('4z')[0].id)).toBe(parseMpsz('1z')[0].id); // N -> E
    expect(doraIndicatorToDora(parseMpsz('7z')[0].id)).toBe(parseMpsz('5z')[0].id); // C -> P
  });

  it('deducts visible tiles from remaining wall and calculates ukeire', () => {
    const state = makeBaseState('23m456p789s11223z', '1m');
    state.players[1].discards = parseMpsz('1m4m').map((tile) => ({ tile }));

    const wall = buildRemainingWall(state);
    // 1m: 1 in dora indicator + 1 in river = 2 remaining
    expect(wall[parseMpsz('1m')[0].id]).toBe(2);
    // 4m: 1 in river = 3 remaining
    expect(wall[parseMpsz('4m')[0].id]).toBe(3);

    const uk = calculateUkeire(tilesToCounts(state.heroHand), 0, wall);
    expect(uk.shanten).toBe(1);
    const u1m = uk.tiles.find((t) => t.tileId === parseMpsz('1m')[0].id);
    const u4m = uk.tiles.find((t) => t.tileId === parseMpsz('4m')[0].id);
    expect(u1m?.remaining).toBe(2);
    expect(u4m?.remaining).toBe(3);
  });

  it('does not double-deduct called discards that appear in both river and caller meld', () => {
    const state = makeBaseState('23m456p789s11223z', '7z');
    const tile1m = parseMpsz('1m')[0];
    state.players[1].discards = [{ tile: tile1m, calledBy: 2 }];
    state.players[2].melds = [
      {
        type: 'chi',
        tiles: [...parseMpsz('23m'), tile1m],
        calledTile: tile1m,
        fromSeat: 1,
      },
    ];

    const wall = buildRemainingWall(state);
    // Only 1 copy of 1m exists in Seat 2's meld (river discard has calledBy: 2)
    expect(wall[tile1m.id]).toBe(3);
  });

  it('computes 2nd-order ukeire and good-wait rate for 1-shanten hand', () => {
    const state = makeBaseState('111m23m45p678s55s9p', '7z');
    const wall = buildRemainingWall(state);
    const second = calculateSecondOrderUkeire(tilesToCounts(state.heroHand), 0, wall);
    expect(second.secondOrderAvg).toBeGreaterThan(0);
    expect(second.goodWaitRate).toBeGreaterThan(0.5);
  });

  it('estimates tanyao + aka-dora + honitsu vs open yakunashi', () => {
    // Closed tanyao + red 5p + 2 dora (indicator 3p -> 4p)
    const closedHand = parseMpsz('234m450p678s23456s');
    const closedEst = estimateHandScore({
      counts: tilesToCounts(closedHand),
      handTiles: closedHand,
      melds: [],
      doraIndicators: parseMpsz('3p'),
      roundWind: 0,
      seatWind: 1,
      isClosed: true,
      assumeRiichi: true,
      ukeireCount: 8,
    });
    expect(closedEst.hasYaku).toBe(true);
    expect(closedEst.expectedScore).toBeGreaterThanOrEqual(7700);

    // Open hand without any yaku (123m456p789s1m + open 222s)
    const openNoYaku = parseMpsz('123m456p789s1m');
    const noYakuEst = estimateHandScore({
      counts: tilesToCounts(openNoYaku),
      handTiles: openNoYaku,
      melds: [{ type: 'pon', tiles: parseMpsz('222s') }],
      doraIndicators: parseMpsz('7z'),
      roundWind: 0,
      seatWind: 1,
      isClosed: false,
      assumeRiichi: false,
      ukeireCount: 3,
    });
    expect(noYakuEst.hasYaku).toBe(false);
    expect(noYakuEst.expectedScore).toBe(0);
  });
});
