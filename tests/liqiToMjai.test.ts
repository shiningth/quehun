import { describe, expect, it } from 'vitest';
import { analyzeTurn, mergeMortalScores } from '../src/core/ev';
import {
  createSampleLiqiActionStream,
  detectRoomCategory,
  isAllowedBySafetyPolicy,
  LiqiToMjaiConverter,
  liqiTileToMjai,
} from '../src/core/liqiToMjai';
import { evaluateTileSafety } from '../src/core/safety';
import { parseMpsz } from '../src/core/tiles';
import { buildRemainingWall } from '../src/core/ukeire';
import type { RoomSafetyPolicy } from '../src/shared/types';

describe('Liqi to mjai converter and safety policy', () => {
  it('converts Majsoul tile strings including red fives and honors', () => {
    expect(liqiTileToMjai('0m')).toBe('5mr');
    expect(liqiTileToMjai('0p')).toBe('5pr');
    expect(liqiTileToMjai('0s')).toBe('5sr');
    expect(liqiTileToMjai('1z')).toBe('E');
    expect(liqiTileToMjai('5z')).toBe('P');
    expect(liqiTileToMjai('7z')).toBe('C');
    expect(liqiTileToMjai('9s')).toBe('9s');
  });

  it('enforces room safety policy for ranked vs AI/friend/replay', () => {
    const defaultPolicy: RoomSafetyPolicy = {
      enableInReplay: true,
      enableInAiMatch: true,
      enableInFriendMatch: true,
      enableInRankedMatch: false,
    };

    expect(detectRoomCategory({ category: 2 })).toBe('ranked');
    expect(detectRoomCategory({ category: 1 })).toBe('friend');
    expect(detectRoomCategory({ mode: { ai: true } })).toBe('ai');
    expect(detectRoomCategory(undefined, true)).toBe('replay');

    expect(isAllowedBySafetyPolicy('ranked', defaultPolicy)).toBe(false);
    expect(isAllowedBySafetyPolicy('unknown', defaultPolicy)).toBe(false);
    expect(
      isAllowedBySafetyPolicy('unknown', { ...defaultPolicy, enableInRankedMatch: true })
    ).toBe(true);
    expect(isAllowedBySafetyPolicy('ai', defaultPolicy)).toBe(true);
    expect(isAllowedBySafetyPolicy('friend', defaultPolicy)).toBe(true);
    expect(isAllowedBySafetyPolicy('replay', defaultPolicy)).toBe(true);
  });

  it('converts live action stream into mjai history and live TableState snapshot', () => {
    const conv = new LiqiToMjaiConverter();
    conv.ingestDecodedMessage({
      kind: 'response',
      methodName: '.lq.FastTest.authGame',
      payload: {
        players: [
          { account_id: 1, nickname: 'Hero' },
          { account_id: 2, nickname: 'Bot1' },
          { account_id: 3, nickname: 'Bot2' },
          { account_id: 4, nickname: 'Bot3' },
        ],
        seat_list: [1, 2, 3, 4],
        game_config: { category: 4, mode: { ai: true } },
      },
    });

    for (const act of createSampleLiqiActionStream()) {
      conv.applyAction(act);
    }

    const snap = conv.getSnapshot({
      enableInReplay: true,
      enableInAiMatch: true,
      enableInFriendMatch: true,
      enableInRankedMatch: false,
    });

    expect(snap.active).toBe(true);
    expect(snap.roomCategory).toBe('ai');
    expect(snap.blockedBySafetyPolicy).toBe(false);
    expect(snap.state).not.toBeNull();
    expect(snap.state!.heroHand).toHaveLength(14);
    expect(snap.analysis).not.toBeNull();
    expect(snap.analysis!.discards.length).toBeGreaterThan(0);
    expect(conv.getMjaiHistory().some((e) => e.type === 'start_kyoku')).toBe(true);
  });

  it('merges Mortal scores into TurnAnalysisResult cleanly', () => {
    const conv = new LiqiToMjaiConverter();
    for (const act of createSampleLiqiActionStream()) {
      conv.applyAction(act);
    }
    const state = conv.getCurrentTableState()!;
    const base = analyzeTurn(state);
    const id9s = parseMpsz('9s')[0].id;
    const merged = mergeMortalScores(base, { [String(id9s)]: 96 });
    expect(merged.engineSource).toBe('mortal+math-ev');
    const card9s = merged.discards.find((d) => d.discard.id === id9s);
    expect(card9s?.mortalScore).toBe(96);
  });

  it('auto-detects non-zero heroSeat on visible ActionDealTile and avoids 13-tile discard analysis', () => {
    const conv = new LiqiToMjaiConverter();
    // Live ActionNewRound without prior ReqAuthGame where hero is actually seat 2 (non-dealer, 13 tiles)
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '3p',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '2m', '3m', '4p', '0p', '6p', '7s', '8s', '9s', '1z', '1z', '5z', '5z'],
      },
    });

    // 13-tile waiting state: discards must be empty, waitingUkeire populated
    const waitSnap = conv.getSnapshot({
      enableInReplay: true,
      enableInAiMatch: true,
      enableInFriendMatch: true,
      enableInRankedMatch: true,
    });
    expect(waitSnap.analysis).not.toBeNull();
    expect(waitSnap.analysis!.discards).toHaveLength(0);
    expect(waitSnap.analysis!.waitingUkeire).toBeDefined();
    expect(waitSnap.analysis!.waitingUkeire!.totalCount).toBeGreaterThan(0);

    // Seat 0, 1 draw hidden tiles, then Seat 2 (actual hero!) draws visible '2z'
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 0, tile: '9p', moqie: true } });
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 1, tile: '', left_tile_count: 69 } });
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 1, tile: '8p', moqie: true } });
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 2, tile: '2z', left_tile_count: 68 } });

    expect(conv.getHeroSeat()).toBe(2);
    const turnSnap = conv.getSnapshot({
      enableInReplay: true,
      enableInAiMatch: true,
      enableInFriendMatch: true,
      enableInRankedMatch: true,
    });
    expect(turnSnap.state!.heroHand).toHaveLength(14);
    expect(turnSnap.analysis!.discards.length).toBeGreaterThan(0);
    expect(turnSnap.analysis!.computeTimeMs).toBeLessThan(100);
  });

  it('upgrades pon meld to kakan (4 tiles) on ActionAnGangAddGang and handles empty dora fallback safely', () => {
    const conv = new LiqiToMjaiConverter();
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '?',
        doras: ['invalid'],
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '5z', '5z', '5z', '1z', '2z'],
      },
    });
    const initState = conv.getCurrentTableState()!;
    expect(initState.doraIndicators).toHaveLength(1);

    // Opponent 1 discards 5z, hero pon, then hero draws 5z and kakan
    conv.applyAction({
      name: 'ActionChiPengGang',
      data: { seat: 0, type: 1, tiles: ['5z', '5z', '5z'], froms: [0, 0, 1] },
    });
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 0, tile: '5z', left_tile_count: 69 } });
    conv.applyAction({
      name: 'ActionAnGangAddGang',
      data: { seat: 0, type: 2, tiles: '5z', doras: ['invalid', '4p'] },
    });

    const afterState = conv.getCurrentTableState()!;
    expect(afterState.heroMelds).toHaveLength(1);
    expect(afterState.heroMelds[0].type).toBe('kakan');
    expect(afterState.heroMelds[0].tiles).toHaveLength(4);
  });

  it('does not delete non-dealer hero hand tile when dealer discards matching tile before seat identification', () => {
    const conv = new LiqiToMjaiConverter();
    // Dealer is seat 0, hero is actually non-dealer (13 tiles) and holds 9p
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '3p',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '1z', '9p', '5z'],
      },
    });
    // Dealer (seat 0) immediately discards 9p on turn 1
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 0, tile: '9p', moqie: false } });
    // Now non-dealer hero (seat 1) draws 5z
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 1, tile: '5z', left_tile_count: 69 } });

    expect(conv.getHeroSeat()).toBe(1);
    const snap = conv.getSnapshot({
      enableInReplay: true,
      enableInAiMatch: true,
      enableInFriendMatch: true,
      enableInRankedMatch: true,
    });
    // Hero hand must have full 14 tiles (including preserved 9p)
    expect(snap.state!.heroHand).toHaveLength(14);
    expect(snap.state!.heroHand.some((t) => t.id === parseMpsz('9p')[0].id)).toBe(true);
  });

  it('marks called discards with calledBy so wall count avoids double-deduction while keeping genbutsu', () => {
    const conv = new LiqiToMjaiConverter();
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '1z',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2z', '2z', '3z', '4z', '6z'],
      },
    });
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 0, tile: '6z', moqie: false } });
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 1, tile: '', left_tile_count: 69 } });
    // Seat 1 discards 7z and reaches; Seat 2 pons 7z
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 1, tile: '7z', moqie: false, is_liqi: true } });
    conv.applyAction({
      name: 'ActionChiPengGang',
      data: { seat: 2, type: 1, tiles: ['7z', '7z', '7z'], froms: [2, 2, 1] },
    });

    const state = conv.getCurrentTableState()!;
    const id7z = parseMpsz('7z')[0].id;
    expect(state.players[1].discards[0].calledBy).toBe(2);

    const wall = buildRemainingWall(state);
    // 3 tiles in Seat 2's pon meld only (not 4) -> 1 remaining
    expect(wall[id7z]).toBe(1);

    // Still genbutsu against Seat 1
    const safety = evaluateTileSafety(id7z, state, wall);
    expect(safety.dealInRate).toBe(0);
    expect(safety.tags.some((t) => t.includes('现物'))).toBe(true);
  });

  it('preserves red five in ankan and kakan melds and mjai events', () => {
    const conv = new LiqiToMjaiConverter();
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '1z',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['5m', '5m', '5m', '0m', '5p', '0p', '2s', '3s', '4s', '6s', '7s', '8s', '1z', '2z'],
      },
    });

    const ankanRes = conv.applyAction({
      name: 'ActionAnGangAddGang',
      data: { seat: 0, type: 3, tiles: '5m' },
    });
    const ankanEv = ankanRes.emitted.find((e) => e.type === 'ankan');
    expect(ankanEv).toBeDefined();
    if (ankanEv && ankanEv.type === 'ankan') {
      expect(ankanEv.consumed).toContain('5mr');
    }

    // Seat 1 discards 5p, hero pons with 5p + 0p, then draws 5p and kakans
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 1, tile: '5p', moqie: false } });
    conv.applyAction({
      name: 'ActionChiPengGang',
      data: { seat: 0, type: 1, tiles: ['5p', '0p', '5p'], froms: [0, 0, 1] },
    });
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 0, tile: '5p', left_tile_count: 68 } });
    const kakanRes = conv.applyAction({
      name: 'ActionAnGangAddGang',
      data: { seat: 0, type: 2, tiles: '5p' },
    });
    const kakanEv = kakanRes.emitted.find((e) => e.type === 'kakan');
    expect(kakanEv).toBeDefined();
    if (kakanEv && kakanEv.type === 'kakan') {
      expect(kakanEv.consumed).toContain('5pr');
    }

    const state = conv.getCurrentTableState()!;
    expect(state.heroMelds[0].tiles.some((t) => Boolean(t.isRed))).toBe(true);
    expect(state.heroMelds[1].tiles.some((t) => Boolean(t.isRed))).toBe(true);
  });

  it('clears prior session hands, melds, and heroAccountId on reset()', () => {
    const conv = new LiqiToMjaiConverter();
    conv.ingestDecodedMessage({
      kind: 'request',
      methodName: '.lq.FastTest.authGame',
      payload: { account_id: 99999 },
    });
    conv.ingestDecodedMessage({
      kind: 'response',
      methodName: '.lq.FastTest.authGame',
      payload: {
        players: [
          { account_id: 10, nickname: 'A' },
          { account_id: 20, nickname: 'B' },
          { account_id: 99999, nickname: 'Hero' },
          { account_id: 40, nickname: 'D' },
        ],
        seat_list: [10, 20, 99999, 40],
        game_config: { category: 4, mode: { ai: true } },
      },
    });
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '3p',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '1z', '2z', '2z'],
      },
    });
    expect(conv.getHeroSeat()).toBe(2);
    expect(conv.getCurrentTableState()).not.toBeNull();

    conv.reset('none');
    expect(conv.getHeroSeat()).toBe(0);
    expect(conv.getCurrentTableState()).toBeNull();

    // Subsequent authGame without ReqAuthGame must not reuse stale heroAccountId=99999
    conv.ingestDecodedMessage({
      kind: 'response',
      methodName: '.lq.FastTest.authGame',
      payload: {
        players: [
          { account_id: 10, nickname: 'A' },
          { account_id: 20, nickname: 'B' },
          { account_id: 99999, nickname: 'OldHero' },
          { account_id: 40, nickname: 'D' },
        ],
        seat_list: [10, 20, 99999, 40],
        game_config: { category: 4, mode: { ai: true } },
      },
    });
    expect(conv.getHeroSeat()).toBe(0);
  });

  it('ignores empty protobuf-defaulted operation ({ seat: 0, operation_list: [] }) when hero is non-zero seat', () => {
    const conv = new LiqiToMjaiConverter();
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '3p',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '5z', '5z', '1z', '2z'],
      },
    });

    // Identify heroSeat=2 via visible draw
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 0, tile: '9p', moqie: false, operation: { seat: 0, operation_list: [] } } });
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 1, tile: '', left_tile_count: 69, operation: { seat: 0, operation_list: [] } } });
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 1, tile: '8p', moqie: true, operation: { seat: 0, operation_list: [] } } });
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 2, tile: '6z', left_tile_count: 68 } });
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 2, tile: '6z', moqie: true } });

    expect(conv.getHeroSeat()).toBe(2);

    // Next opponent draw/discard arrives with empty protobuf operation: { seat: 0, operation_list: [] }
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 3, tile: '', left_tile_count: 67, operation: { seat: 0, operation_list: [] } } });
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 3, tile: '4s', moqie: true, operation: { seat: 0, operation_list: [] } } });

    expect(conv.getHeroSeat()).toBe(2);
    const state = conv.getCurrentTableState();
    expect(state).not.toBeNull();
    expect(state!.heroHand).toHaveLength(13);
  });

  it('recovers cleanly after passing Pon then passing Chi and produces 14-tile discard analysis', () => {
    const policy: RoomSafetyPolicy = {
      enableInReplay: true,
      enableInAiMatch: true,
      enableInFriendMatch: true,
      enableInRankedMatch: false,
    };
    const conv = new LiqiToMjaiConverter();
    conv.ingestDecodedMessage({
      kind: 'request',
      methodName: '.lq.FastTest.authGame',
      payload: { account_id: 202 },
    });
    conv.ingestDecodedMessage({
      kind: 'response',
      methodName: '.lq.FastTest.authGame',
      payload: {
        players: [
          { account_id: 101, nickname: 'Bot0' },
          { account_id: 202, nickname: 'Hero' },
          { account_id: 303, nickname: 'Bot2' },
          { account_id: 404, nickname: 'Bot3' },
        ],
        seat_list: [101, 202, 303, 404],
        game_config: { category: 4, mode: { ai: true } },
      },
    });
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '3p',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '5z', '5z', '1z', '2z'],
      },
    });

    // Seat 0 (kamicha) discards 2m -> Hero (seat 1) can Chi
    conv.applyAction({
      name: 'ActionDiscardTile',
      data: {
        seat: 0,
        tile: '2m',
        moqie: false,
        operation: { seat: 1, operation_list: [{ type: 2 }] },
      },
    });
    expect(conv.getSnapshot(policy).state?.pendingCall?.canChi).toBe(true);

    // Hero passes Chi
    const passChi = conv.ingestDecodedMessage({
      kind: 'request',
      methodName: '.lq.FastTest.inputChiPengGang',
      payload: { type: 0, index: 0, cancel_operation: true },
    });
    expect(passChi.heroDecisionNeeded).toBe(true);
    expect(conv.getSnapshot(policy).state?.pendingCall).toBeUndefined();

    // Hero draws & discards
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 1, tile: '6z', left_tile_count: 69 } });
    conv.applyAction({ name: 'ActionDiscardTile', data: { seat: 1, tile: '6z', moqie: true } });

    // Seat 2 (shimocha) draws & discards 5z -> Hero (seat 1) can Pon
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 2, tile: '', left_tile_count: 68, operation: { seat: 0, operation_list: [] } } });
    conv.applyAction({
      name: 'ActionDiscardTile',
      data: {
        seat: 2,
        tile: '5z',
        moqie: false,
        operation: { seat: 1, operation_list: [{ type: 3 }] },
      },
    });
    expect(conv.getSnapshot(policy).state?.pendingCall?.canPon).toBe(true);

    // Hero passes Pon
    conv.ingestDecodedMessage({
      kind: 'request',
      methodName: '.lq.FastTest.inputChiPengGang',
      payload: { type: 0, index: 0, cancel_operation: true },
    });
    expect(conv.getSnapshot(policy).state?.pendingCall).toBeUndefined();

    // Seat 3 (kamicha) draws & discards 2m with empty/stale op check, offering Chi again
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 3, tile: '', left_tile_count: 67, operation: { seat: 0, operation_list: [] } } });
    conv.applyAction({
      name: 'ActionDiscardTile',
      data: {
        seat: 0,
        tile: '2m',
        moqie: false,
        operation: { seat: 1, operation_list: [{ type: 2 }] },
      },
    });
    // Pass Chi again, even if inputChiPengGang were NOT sent, next ActionDealTile clears pendingCall
    conv.applyAction({ name: 'ActionDealTile', data: { seat: 1, tile: '7p', left_tile_count: 66, operation: { seat: 0, operation_list: [] } } });

    const snap = conv.getSnapshot(policy);
    expect(conv.getHeroSeat()).toBe(1);
    expect(snap.state).not.toBeNull();
    expect(snap.state!.pendingCall).toBeUndefined();
    expect(snap.state!.heroHand).toHaveLength(14);
    expect(snap.analysis!.discards.length).toBeGreaterThan(0);
  });

  it('clears stale pendingCall when next ActionDiscardTile arrives without inputChiPengGang', () => {
    const conv = new LiqiToMjaiConverter();
    conv.applyAction({
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '3p',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
        tiles: ['1m', '3m', '4m', '4p', '5p', '6p', '7s', '8s', '9s', '5z', '5z', '1z', '2z'],
      },
    });
    conv.applyAction({
      name: 'ActionDiscardTile',
      data: {
        seat: 2,
        tile: '5z',
        moqie: false,
        operation: { seat: 1, operation_list: [{ type: 3 }] },
      },
    });
    expect(conv.getCurrentTableState()!.pendingCall).toBeDefined();

    conv.applyAction({
      name: 'ActionDiscardTile',
      data: { seat: 3, tile: '9s', moqie: false, operation: { seat: 0, operation_list: [] } },
    });
    expect(conv.getCurrentTableState()!.pendingCall).toBeUndefined();
  });
});
