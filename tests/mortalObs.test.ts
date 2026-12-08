import { describe, expect, it } from 'vitest';
import { analyzeTurn, mergeMortalScores } from '../src/core/ev';
import {
  decodeMortalQValues,
  encodeMortalV4Obs,
  MORTAL_ACTION_SPACE,
  MORTAL_OBS_CHANNELS,
  MORTAL_OBS_TILES,
} from '../src/core/mortalObs';
import { parseMpsz } from '../src/core/tiles';
import type { TableState } from '../src/shared/types';

function makeState(overrides: Partial<TableState> = {}): TableState {
  return {
    roundWind: 0,
    kyoku: 1,
    honba: 0,
    kyotaku: 0,
    doraIndicators: parseMpsz('3p'),
    remainingWallCount: 50,
    turn: 5,
    heroSeat: 0,
    heroWind: 0,
    heroScore: 25000,
    heroHand: parseMpsz('2345m450p67p3479s6s'),
    heroMelds: [],
    heroIsRiichi: false,
    players: [0, 1, 2, 3].map((seat) => ({
      seat,
      wind: seat as 0 | 1 | 2 | 3,
      score: 25000,
      discards: seat === 1 ? parseMpsz('1z2z9p').map((tile) => ({ tile })) : [],
      melds: [],
      isRiichi: false,
    })),
    ...overrides,
  };
}

describe('Mortal v4 Observation Encoder & Action Decoder', () => {
  it('encodes exact [1012, 34] bounded float tensor and legal discard/riichi masks', () => {
    // Closed tenpai hand: 234m 406p 456s 34s 55s + 9m (with red 5p & Riichi possible)
    const state = makeState({
      heroHand: parseMpsz('234m406p456s34s55s9m'),
    });
    const { obs, mask } = encodeMortalV4Obs(state);

    expect(obs.length).toBe(MORTAL_OBS_CHANNELS * MORTAL_OBS_TILES);
    expect(mask.length).toBe(MORTAL_ACTION_SPACE);
    for (let i = 0; i < obs.length; i++) {
      expect(Number.isFinite(obs[i])).toBe(true);
      expect(obs[i]).toBeGreaterThanOrEqual(0);
      expect(obs[i]).toBeLessThanOrEqual(1);
    }

    // 9m (id=8) and red 5p (idx=35) must be legal discards; riichi (idx=37) must be legal
    expect(mask[8]).toBe(true);
    expect(mask[35]).toBe(true);
    expect(mask[37]).toBe(true);
    // Pass (idx=45) must be false during discard turn
    expect(mask[45]).toBe(false);

    // Verify exact channel offset: waits = row 860, furiten = row 861, shanten_0 = row 862
    expect(obs[862 * MORTAL_OBS_TILES]).toBe(1);
    let waitsSum = 0;
    for (let c = 0; c < 34; c++) {
      waitsSum += obs[860 * MORTAL_OBS_TILES + c];
    }
    expect(waitsSum).toBe(0);
  });

  it('sets call masks (chi / pon / pass) properly when pendingCall is present', () => {
    const state = makeState({
      heroHand: parseMpsz('234m450p567s34s77z'),
      pendingCall: {
        tile: parseMpsz('7z')[0],
        fromSeat: 3,
        canChi: false,
        canPon: true,
        canKan: false,
      },
    });
    const { mask } = encodeMortalV4Obs(state);
    expect(mask[41]).toBe(true); // pon
    expect(mask[45]).toBe(true); // pass
    expect(mask[37]).toBe(false); // riichi not legal on call turn
  });

  it('decodes Mortal Q-values into normalized percentages including red fives', () => {
    const mask = new Array<boolean>(MORTAL_ACTION_SPACE).fill(false);
    mask[8] = true; // 9m
    mask[35] = true; // 5pr
    mask[37] = true; // riichi

    const q = new Float32Array(MORTAL_ACTION_SPACE).fill(Number.NEGATIVE_INFINITY);
    q[8] = 2.0;
    q[35] = 0.0;
    q[37] = 1.0;

    const decoded = decodeMortalQValues(q, mask);
    expect(decoded.tileScores['8']).toBeGreaterThan(decoded.tileScores['13r']);
    expect(decoded.tileScores['8'] + decoded.tileScores['13r'] + (decoded.actionScores.riichi ?? 0)).toBeGreaterThanOrEqual(99);
    expect(decoded.bestActionLabel).toContain('切 9万');
  });

  it('blends Mortal 70% + Math EV 30% and re-ranks candidates accordingly', () => {
    const state = makeState();
    const base = analyzeTurn(state);
    expect(base.discards.length).toBeGreaterThanOrEqual(2);

    const first = base.discards[0];
    const second = base.discards[1];
    // Give second candidate 95% Mortal score and top EV candidate 5% Mortal score
    const mortalScores: Record<string, number> = {
      [`${first.discard.id}${first.discard.isRed ? 'r' : ''}`]: 5,
      [`${second.discard.id}${second.discard.isRed ? 'r' : ''}`]: 95,
    };

    const merged = mergeMortalScores(base, mortalScores, {
      bestActionLabel: 'test',
      inferenceMs: 10,
    });
    expect(merged.engineSource).toBe('mortal+math-ev');
    expect(merged.discards[0].discard.id).toBe(second.discard.id);
    expect(merged.discards[0].blendedScore).toBeGreaterThan(
      merged.discards[1].blendedScore ?? 0
    );
  });

  it('maps Mortal chiLow/chiMid/pass scores cleanly to CallAnalysis cards with configurable weight', () => {
    const state = makeState({
      heroHand: parseMpsz('134m450p567s56s77z'),
      pendingCall: {
        tile: parseMpsz('2m')[0],
        fromSeat: 3,
        canChi: true,
        canPon: false,
        canKan: false,
      },
    });
    const base = analyzeTurn(state);
    const merged = mergeMortalScores(
      base,
      {},
      { bestActionLabel: '吃牌 (80%)', inferenceMs: 8 },
      { chiLow: 82, chiMid: 12, pass: 6 },
      { rankTier: 'jade_throne', playStyle: 'balanced', mortalWeight: 85 }
    );

    const chi34 = merged.calls.find(
      (c) => c.action === 'chi' && c.consumeTiles?.some((t) => t.id === parseMpsz('4m')[0].id)
    )!;
    const chi13 = merged.calls.find(
      (c) => c.action === 'chi' && c.consumeTiles?.some((t) => t.id === parseMpsz('1m')[0].id)
    )!;
    const passCall = merged.calls.find((c) => c.action === 'pass')!;

    expect(chi34.mortalScore).toBe(82);
    expect(chi13.mortalScore).toBe(12);
    expect(passCall.mortalScore).toBe(6);
    expect(merged.calls[0]).toBe(chi34);
  });

  it('restricts mask to tenpai discards and disables riichi/kan in riichiDiscardOnly mode, and merges riichi attribution', () => {
    const state = makeState({
      turn: 12,
      remainingWallCount: 27,
      heroHand: parseMpsz('12355679m345p406s'),
      doraIndicators: parseMpsz('8m'),
    });
    const base = analyzeTurn(state, {
      rankTier: 'bronze_silver',
      playStyle: 'balanced',
      mortalWeight: 55,
    });

    const { mask } = encodeMortalV4Obs(state, base, { riichiDiscardOnly: true });
    // Only 9m (id=8) produces tenpai
    expect(mask[8]).toBe(true);
    expect(mask[6]).toBe(false); // 7m is 1-shanten, masked out
    expect(mask[37]).toBe(false); // cannot re-declare riichi
    expect(mask[42]).toBe(false); // cannot kan

    const tile9m = parseMpsz('9m')[0];
    const merged = mergeMortalScores(
      base,
      { '8': 50, '6': 1, '0': 2, '11': 1 },
      {
        bestActionLabel: '立直切 9万 (立直 49%)',
        riichiProb: 49,
        riichiBestDiscard: tile9m,
        riichiDiscardProbs: { '8': 49 },
        inferenceMs: 12,
      },
      { riichi: 49 },
      { rankTier: 'bronze_silver', playStyle: 'balanced', mortalWeight: 55 }
    );
    expect(merged.discards[0].discard.id).toBe(8);
    expect(merged.discards[0].mortalScore).toBe(50);
    expect(merged.discards[0].mortalRiichiProb).toBe(49);
  });
});
