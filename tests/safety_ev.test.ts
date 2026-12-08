import { describe, expect, it } from 'vitest';
import { analyzeCalls, analyzeDiscards } from '../src/core/ev';
import { evaluateTileSafety } from '../src/core/safety';
import { parseMpsz } from '../src/core/tiles';
import { buildRemainingWall } from '../src/core/ukeire';
import type { TableState } from '../src/shared/types';

function createTable(overrides: Partial<TableState> = {}): TableState {
  const players = [0, 1, 2, 3].map((seat) => ({
    seat,
    wind: seat as 0 | 1 | 2 | 3,
    score: 25000,
    discards: [] as { tile: ReturnType<typeof parseMpsz>[number] }[],
    melds: [],
    isRiichi: false,
  }));

  return {
    roundWind: 0,
    kyoku: 1,
    honba: 0,
    kyotaku: 0,
    doraIndicators: parseMpsz('3p'),
    remainingWallCount: 40,
    turn: 8,
    heroSeat: 0,
    heroWind: 0,
    heroScore: 25000,
    heroHand: parseMpsz('148m269p1379s13z5m3p'),
    heroMelds: [],
    heroIsRiichi: false,
    players,
    ...overrides,
  };
}

describe('Safety evaluation and Attack/Defense EV engine', () => {
  it('assigns 0 deal-in rate to Genbutsu and lower rate to Suji/Wall than musuji middle tiles', () => {
    const state = createTable();
    // Opponent 1 declares Riichi and has 4p, 9p, and 4x 3m visible (kabe for 2m)
    state.players[1].isRiichi = true;
    state.players[1].discards = parseMpsz('4p9p3m3m').map((tile) => ({ tile }));
    state.players[2].discards = parseMpsz('3m3m').map((tile) => ({ tile }));

    const wall = buildRemainingWall(state);
    const safeGenbutsu = evaluateTileSafety(parseMpsz('9p')[0].id, state, wall);
    const sujiTile = evaluateTileSafety(parseMpsz('1p')[0].id, state, wall); // 1-4p suji
    const kabeTile = evaluateTileSafety(parseMpsz('2m')[0].id, state, wall); // 4x 3m wall
    const musujiMiddle = evaluateTileSafety(parseMpsz('5s')[0].id, state, wall);

    expect(safeGenbutsu.dealInRate).toBe(0);
    expect(safeGenbutsu.level).toBe('safe');
    expect(safeGenbutsu.tags.some((t) => t.includes('现物'))).toBe(true);

    expect(sujiTile.dealInRate).toBeLessThan(musujiMiddle.dealInRate);
    expect(sujiTile.tags).toContain('筋牌');

    expect(kabeTile.dealInRate).toBeLessThan(musujiMiddle.dealInRate);
    expect(kabeTile.tags.some((t) => t.includes('壁'))).toBe(true);
  });

  it('folds with Genbutsu on low-value 2-shanten hand against Riichi', () => {
    const state = createTable({
      turn: 10,
      remainingWallCount: 30,
      heroHand: parseMpsz('148m269p1379s13z5m3p'),
      doraIndicators: parseMpsz('7z'),
    });
    state.players[1].isRiichi = true;
    state.players[1].discards = parseMpsz('9p8s').map((tile) => ({ tile }));

    const results = analyzeDiscards(state);
    expect(results.length).toBeGreaterThan(0);
    // Top recommendation should be Genbutsu 9p, well above dangerous musuji 5m
    const top = results[0];
    const push5m = results.find((r) => r.discard.id === parseMpsz('5m')[0].id);
    expect(top.discard.id).toBe(parseMpsz('9p')[0].id);
    expect(top.safety.dealInRate).toBeLessThan(0.01);
    expect(push5m).toBeDefined();
    expect(top.netEV).toBeGreaterThan(push5m!.netEV + 500);
  });

  it('pushes high-value ryanmen tenpai over folding', () => {
    const state = createTable({
      turn: 9,
      remainingWallCount: 36,
      heroHand: parseMpsz('234m340p678s34s55m9p'),
      doraIndicators: parseMpsz('3p'),
    });
    state.players[1].isRiichi = true;
    state.players[1].discards = parseMpsz('1z2z').map((tile) => ({ tile }));

    const results = analyzeDiscards(state);
    // Best discard keeps ryanmen 34s tenpai by cutting 9p (dangerous or not, 9p gives tenpai)
    expect(results[0].discard.id).toBe(parseMpsz('9p')[0].id);
    expect(results[0].shanten).toBe(0);
    expect(results[0].netEV).toBeGreaterThan(2000);
  });

  it('evaluates pon vs pass in analyzeCalls', () => {
    const state = createTable({
      heroHand: parseMpsz('234m450p567s34s77z'),
      doraIndicators: parseMpsz('4p'),
      pendingCall: {
        tile: parseMpsz('7z')[0],
        fromSeat: 3,
        canChi: false,
        canPon: true,
        canKan: false,
      },
    });
    const calls = analyzeCalls(state);
    expect(calls.some((c) => c.action === 'pass')).toBe(true);
    expect(calls.some((c) => c.action === 'pon')).toBe(true);
  });

  it('distinguishes multiple Chi combinations (1,3m vs 3,4m eating 2m) with calledTile', () => {
    const state = createTable({
      heroHand: parseMpsz('134m450p567s56s77z'),
      doraIndicators: parseMpsz('4p'),
      pendingCall: {
        tile: parseMpsz('2m')[0],
        fromSeat: 3,
        canChi: true,
        canPon: false,
        canKan: false,
      },
    });
    const calls = analyzeCalls(state);
    const chis = calls.filter((c) => c.action === 'chi');
    expect(chis).toHaveLength(2);
    expect(chis.every((c) => c.calledTile?.id === parseMpsz('2m')[0].id)).toBe(true);

    const has13m = chis.some(
      (c) =>
        c.consumeTiles?.[0].id === parseMpsz('1m')[0].id &&
        c.consumeTiles?.[1].id === parseMpsz('3m')[0].id
    );
    const has34m = chis.some(
      (c) =>
        c.consumeTiles?.[0].id === parseMpsz('3m')[0].id &&
        c.consumeTiles?.[1].id === parseMpsz('4m')[0].id
    );
    expect(has13m).toBe(true);
    expect(has34m).toBe(true);
  });

  it('adjusts EV decisions across rank tiers and playstyles (avoid4th vs bigHand)', () => {
    const state = createTable({
      turn: 10,
      remainingWallCount: 34,
      heroHand: parseMpsz('234m406p456s34s55s9m'),
      doraIndicators: parseMpsz('3p'),
    });
    state.players[1].isRiichi = true;
    state.players[1].discards = parseMpsz('1z2z').map((tile) => ({ tile }));

    const avoid4thRes = analyzeDiscards(state, {
      rankTier: 'jade_throne',
      playStyle: 'avoid4th',
      mortalWeight: 85,
    });
    const bigHandRes = analyzeDiscards(state, {
      rankTier: 'bronze_silver',
      playStyle: 'bigHand',
      mortalWeight: 55,
    });

    const cut9mAvoid = avoid4thRes.find((r) => r.discard.id === parseMpsz('9m')[0].id)!;
    const cut9mBig = bigHandRes.find((r) => r.discard.id === parseMpsz('9m')[0].id)!;
    expect(cut9mAvoid.safety.expectedDealInLoss).toBeGreaterThan(
      cut9mBig.safety.expectedDealInLoss
    );
    expect(cut9mBig.expectedWinScore).toBeGreaterThan(cut9mAvoid.expectedWinScore);
  });

  it('completes discard analysis within 100ms', () => {
    const state = createTable({
      heroHand: parseMpsz('2345m450p67p3479s6s'),
    });
    const t0 = performance.now();
    const res = analyzeDiscards(state);
    const elapsed = performance.now() - t0;
    expect(res.length).toBeGreaterThan(5);
    expect(elapsed).toBeLessThan(100);
  });

  it('computes Riichi vs Dama EV comparison and strongly recommends Riichi on yakunashi tenpai', () => {
    // Discard 9m leaves 123m 456p 789s 11p 46s -> closed kanchan 5s tenpai with no yaku
    const state = createTable({
      turn: 7,
      remainingWallCount: 44,
      heroScore: 25000,
      heroHand: parseMpsz('123m456p789s11p46s9m'),
      doraIndicators: parseMpsz('7z'),
    });
    const res = analyzeDiscards(state);
    const cut9m = res.find((r) => r.discard.id === parseMpsz('9m')[0].id);
    expect(cut9m).toBeDefined();
    expect(cut9m!.shanten).toBe(0);
    expect(cut9m!.riichiDecision).toBeDefined();
    expect(cut9m!.riichiDecision!.damaHasYaku).toBe(false);
    expect(cut9m!.riichiDecision!.recommended).toBe('riichi');
    expect(cut9m!.riichiDecision!.riichiEV).toBeGreaterThan(cut9m!.riichiDecision!.damaEV);
  });

  it('computes valid damaHasYaku Riichi vs Dama EV on high-value closed tanyao tenpai and omits below 1000 score', () => {
    // Closed tanyao + pinfu + akadora + 2 dora -> discard 9m leaves 234m 406p 456s 34s 55s (waiting 25s)
    const richState = createTable({
      turn: 8,
      remainingWallCount: 40,
      heroScore: 25000,
      heroHand: parseMpsz('234m406p456s34s55s9m'),
      doraIndicators: parseMpsz('3p'),
    });
    const richRes = analyzeDiscards(richState);
    const cut9m = richRes.find((r) => r.discard.id === parseMpsz('9m')[0].id);
    expect(cut9m).toBeDefined();
    expect(cut9m!.shanten).toBe(0);
    expect(cut9m!.riichiDecision).toBeDefined();
    expect(cut9m!.riichiDecision!.damaHasYaku).toBe(true);
    expect(Number.isFinite(cut9m!.riichiDecision!.riichiEV)).toBe(true);
    expect(Number.isFinite(cut9m!.riichiDecision!.damaEV)).toBe(true);

    // Hero score < 1000 cannot declare Riichi
    const lowScoreState = createTable({
      heroScore: 500,
      heroHand: parseMpsz('234m406p456s34s55s9m'),
      doraIndicators: parseMpsz('3p'),
    });
    const lowRes = analyzeDiscards(lowScoreState);
    const lowCut9m = lowRes.find((r) => r.discard.id === parseMpsz('9m')[0].id);
    expect(lowCut9m?.riichiDecision).toBeUndefined();
  });

  it('lists separate Chi options for normal 5 vs red 5 when both exist in hand', () => {
    // Holding 4m + normal 5m + red 0m, upper player discards 3m
    const state = createTable({
      heroHand: parseMpsz('450m234p678s11z77z'),
      doraIndicators: parseMpsz('9s'),
      pendingCall: {
        tile: parseMpsz('3m')[0],
        fromSeat: 3,
        canChi: true,
        canPon: false,
        canKan: false,
      },
    });
    const calls = analyzeCalls(state);
    const chis = calls.filter((c) => c.action === 'chi');
    expect(chis.length).toBe(2);
    const usesNormal5 = chis.some((c) =>
      c.consumeTiles?.some((t) => t.id === 4 && !t.isRed)
    );
    const usesRed5 = chis.some((c) =>
      c.consumeTiles?.some((t) => t.id === 4 && Boolean(t.isRed))
    );
    expect(usesNormal5).toBe(true);
    expect(usesRed5).toBe(true);
  });

  it('ranks genuine tenpai riichi cut (9m) ahead of 1-shanten dora-keeping cuts (7m/1m/3p) late game', () => {
    // Exact screenshot scenario: 12355679m 345p 406s, dora indicator 8m (dora=9m), wall=27, turn=12
    const state = createTable({
      turn: 12,
      remainingWallCount: 27,
      heroScore: 29000,
      heroHand: parseMpsz('12355679m345p406s'),
      doraIndicators: parseMpsz('8m'),
    });
    const res = analyzeDiscards(state, {
      rankTier: 'bronze_silver',
      playStyle: 'balanced',
      mortalWeight: 55,
    });
    const id9m = parseMpsz('9m')[0].id;
    const id7m = parseMpsz('7m')[0].id;
    const id1m = parseMpsz('1m')[0].id;
    const id3p = parseMpsz('3p')[0].id;

    const c9m = res.find((r) => r.discard.id === id9m)!;
    const c7m = res.find((r) => r.discard.id === id7m)!;
    const c1m = res.find((r) => r.discard.id === id1m)!;
    const c3p = res.find((r) => r.discard.id === id3p)!;

    expect(c9m.shanten).toBe(0);
    expect(res[0].discard.id).toBe(id9m);
    expect(c9m.netEV).toBeGreaterThan(c7m.netEV);
    expect(c9m.netEV).toBeGreaterThan(c1m.netEV);
    expect(c9m.netEV).toBeGreaterThan(c3p.netEV);
  });
});
