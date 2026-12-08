import type {
  TableState,
  TileInstance,
  TurnAnalysisResult,
} from '../shared/types';
import { analyzeDiscards } from './ev';
import { calculateShanten } from './shanten';
import { doraIndicatorToDora, formatTileZh, tilesToCounts } from './tiles';
import { buildRemainingWall, calculateUkeire } from './ukeire';

export const MORTAL_OBS_CHANNELS = 1012;
export const MORTAL_OBS_TILES = 34;
export const MORTAL_ACTION_SPACE = 46;

const SELF_KAWA_ITEM_CHANNELS = 4;
const KAWA_ITEM_CHANNELS = 8;
const MAX_NUM_TURNS = 17;

export interface MortalActionScores {
  riichi?: number;
  chiLow?: number;
  chiMid?: number;
  chiHigh?: number;
  pon?: number;
  kan?: number;
  agari?: number;
  pass?: number;
}

export interface DecodedMortalOutput {
  tileScores: Record<string, number>;
  actionScores: MortalActionScores;
  bestActionLabel: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function tileToMortalActionIdx(t: TileInstance): number {
  if (t.isRed) {
    if (t.id === 4) return 34; // 5mr
    if (t.id === 13) return 35; // 5pr
    if (t.id === 22) return 36; // 5sr
  }
  return clamp(t.id, 0, 33);
}

function computeDoraFactor(doraIndicators: readonly TileInstance[]): number[] {
  const factor = new Array<number>(34).fill(0);
  for (const ind of doraIndicators) {
    const dId = doraIndicatorToDora(ind.id);
    if (dId >= 0 && dId < 34) {
      factor[dId] += 1;
    }
  }
  return factor;
}

function isTileDora(tile: TileInstance, doraFactor: readonly number[]): boolean {
  return Boolean(tile.isRed) || (doraFactor[tile.id] ?? 0) > 0;
}

export interface EncodeMortalObsOptions {
  /**
   * Step 2 of Mortal v4 Riichi flow: query which tenpai discard to pair with Riichi declaration.
   */
  riichiDiscardOnly?: boolean;
}

/**
 * Encode TableState into Mortal v4 observation tensor `[1012, 34]` + legal mask `[46]`.
 * Faithfully matches Equim-chan/Mortal `libriichi/src/state/obs_repr.rs` (version 4).
 */
export function encodeMortalV4Obs(
  state: TableState,
  analysis?: TurnAnalysisResult,
  options?: EncodeMortalObsOptions
): { obs: Float32Array; mask: boolean[] } {
  const obs = new Float32Array(MORTAL_OBS_CHANNELS * MORTAL_OBS_TILES);
  const mask = new Array<boolean>(MORTAL_ACTION_SPACE).fill(false);

  const assign = (row: number, col: number, val: number) => {
    if (row >= 0 && row < MORTAL_OBS_CHANNELS && col >= 0 && col < MORTAL_OBS_TILES) {
      obs[row * MORTAL_OBS_TILES + col] = val;
    }
  };

  const get = (row: number, col: number): number => {
    if (row >= 0 && row < MORTAL_OBS_CHANNELS && col >= 0 && col < MORTAL_OBS_TILES) {
      return obs[row * MORTAL_OBS_TILES + col];
    }
    return 0;
  };

  const fillRow = (row: number, val: number) => {
    if (row < 0 || row >= MORTAL_OBS_CHANNELS) return;
    const base = row * MORTAL_OBS_TILES;
    for (let c = 0; c < MORTAL_OBS_TILES; c++) {
      obs[base + c] = val;
    }
  };

  let idx = 0;

  const encodeTileSet = (tiles: readonly TileInstance[]) => {
    const counts = new Array<number>(34).fill(0);
    for (const tile of tiles) {
      const tid = clamp(tile.id, 0, 33);
      const count = counts[tid];
      if (count < 4) {
        assign(idx + count, tid, 1);
        counts[tid] = count + 1;
      }
      if (tile.isRed) {
        const akaOffset = tile.id === 4 ? 0 : tile.id === 13 ? 1 : tile.id === 22 ? 2 : -1;
        if (akaOffset >= 0) {
          fillRow(idx + 4 + akaOffset, 1);
        }
      }
    }
    idx += 7;
  };

  const relPlayers = [0, 1, 2, 3].map((rel) => {
    const absSeat = (state.heroSeat + rel) % 4;
    return (
      state.players[absSeat] ?? {
        seat: absSeat,
        wind: ((absSeat + 4) % 4) as 0 | 1 | 2 | 3,
        score: 25000,
        discards: [],
        melds: [],
        isRiichi: false,
      }
    );
  });

  const doraFactor = computeDoraFactor(state.doraIndicators);
  const handCounts = tilesToCounts(state.heroHand);
  const remainingWall = buildRemainingWall(state);

  // 1. Self tehai (4 ch)
  for (let tid = 0; tid < 34; tid++) {
    const count = clamp(handCounts[tid], 0, 4);
    for (let k = 0; k < count; k++) {
      assign(idx + k, tid, 1);
    }
  }
  idx += 4;

  // 2. Akas in hand (3 ch)
  if (state.heroHand.some((t) => t.id === 4 && t.isRed)) fillRow(idx, 1);
  if (state.heroHand.some((t) => t.id === 13 && t.isRed)) fillRow(idx + 1, 1);
  if (state.heroHand.some((t) => t.id === 22 && t.isRed)) fillRow(idx + 2, 1);
  idx += 3;

  // 3. Scores[0..3] (v4: 2 ch per player = 8 ch)
  for (const p of relPlayers) {
    fillRow(idx, clamp(p.score, 0, 100_000) / 100_000);
    fillRow(idx + 1, clamp(p.score, 0, 30_000) / 30_000);
    idx += 2;
  }

  // 4. Hero rank (4 ch)
  const heroScore = relPlayers[0].score;
  let rank = 0;
  for (let i = 1; i < 4; i++) {
    if (
      relPlayers[i].score > heroScore ||
      (relPlayers[i].score === heroScore && relPlayers[i].seat < relPlayers[0].seat)
    ) {
      rank++;
    }
  }
  fillRow(idx + clamp(rank, 0, 3), 1);
  idx += 4;

  // 5. Kyoku one-hot (4 ch, 0..3)
  const kyokuZeroBased = clamp((state.kyoku || 1) - 1, 0, 3);
  fillRow(idx + kyokuZeroBased, 1);
  idx += 4;

  // 6. Honba & Kyotaku (v4 rescale only: 1 + 1 = 2 ch)
  fillRow(idx, clamp(state.honba, 0, 10) / 10);
  idx += 1;
  fillRow(idx, clamp(state.kyotaku, 0, 10) / 10);
  idx += 1;

  // 7. Bakaze & Jikaze (2 ch)
  assign(idx, 27 + clamp(state.roundWind, 0, 3), 1);
  assign(idx + 1, 27 + clamp(state.heroWind, 0, 3), 1);
  idx += 2;

  // 8. Round progress (1 ch)
  const progress = clamp(Math.min(state.roundWind, 1) * 4 + kyokuZeroBased, 0, 7);
  fillRow(idx, progress / 7);
  idx += 1;

  // 9. Dora indicators (7 ch)
  encodeTileSet(state.doraIndicators);

  // 10. Kawa[0] self (97 ch)
  const selfDiscards = relPlayers[0].discards;
  const maxKawaLen = Math.max(0, ...relPlayers.map((p) => p.discards.length));

  for (let i = 0; i < 6; i++) {
    const item = selfDiscards[i];
    if (item) {
      const tid = clamp(item.tile.id, 0, 33);
      assign(idx + 1, tid, 1);
      if (item.tile.isRed) fillRow(idx + 2, 1);
      if (isTileDora(item.tile, doraFactor)) fillRow(idx + 3, 1);
    }
    idx += SELF_KAWA_ITEM_CHANNELS;
  }
  for (let i = 0; i < 18; i++) {
    const revIdx = selfDiscards.length - 1 - i;
    const item = revIdx >= 0 ? selfDiscards[revIdx] : undefined;
    if (item) {
      const tid = clamp(item.tile.id, 0, 33);
      assign(idx + 1, tid, 1);
      if (item.tile.isRed) fillRow(idx + 2, 1);
      if (isTileDora(item.tile, doraFactor)) fillRow(idx + 3, 1);
    }
    idx += SELF_KAWA_ITEM_CHANNELS;
  }
  if (maxKawaLen > 0) {
    for (let turn = 0; turn < selfDiscards.length; turn++) {
      const tid = clamp(selfDiscards[turn].tile.id, 0, 33);
      const v = Math.exp(-0.2 * (maxKawaLen - 1 - turn));
      assign(idx, tid, v);
    }
  }
  idx += 1;

  // 11. Kawa[1..3] opponents (3 * 195 = 585 ch)
  for (let pIdx = 1; pIdx <= 3; pIdx++) {
    const oppDiscards = relPlayers[pIdx].discards;
    for (let i = 0; i < 6; i++) {
      const item = oppDiscards[i];
      if (item) {
        const tid = clamp(item.tile.id, 0, 33);
        assign(idx + 3, tid, 1);
        if (item.tile.isRed) fillRow(idx + 4, 1);
        if (isTileDora(item.tile, doraFactor)) fillRow(idx + 5, 1);
        if (!item.isTsumogiri) fillRow(idx + 6, 1);
        if (item.isRiichiDeclare) fillRow(idx + 7, 1);
      }
      idx += KAWA_ITEM_CHANNELS;
    }
    for (let i = 0; i < 18; i++) {
      const revIdx = oppDiscards.length - 1 - i;
      const item = revIdx >= 0 ? oppDiscards[revIdx] : undefined;
      if (item) {
        const tid = clamp(item.tile.id, 0, 33);
        assign(idx + 3, tid, 1);
        if (item.tile.isRed) fillRow(idx + 4, 1);
        if (isTileDora(item.tile, doraFactor)) fillRow(idx + 5, 1);
        if (!item.isTsumogiri) fillRow(idx + 6, 1);
        if (item.isRiichiDeclare) fillRow(idx + 7, 1);
      }
      idx += KAWA_ITEM_CHANNELS;
    }
    if (maxKawaLen > 0) {
      for (let turn = 0; turn < oppDiscards.length; turn++) {
        const item = oppDiscards[turn];
        const tid = clamp(item.tile.id, 0, 33);
        const v = Math.exp(-0.2 * (maxKawaLen - 1 - turn));
        assign(idx, tid, v);
        if (!item.isTsumogiri) assign(idx + 1, tid, v);
        if (item.isRiichiDeclare) assign(idx + 2, tid, v);
      }
    }
    idx += 3;
  }

  // 12. Tiles left (1 ch)
  fillRow(idx, clamp(state.remainingWallCount, 0, 69) / 69);
  idx += 1;

  // 13. Doras owned per player (4 ch) + Doras unseen (1 ch)
  let totalDorasSeen = 0;
  for (const ind of state.doraIndicators) {
    totalDorasSeen += (doraFactor[ind.id] ?? 0) + (ind.isRed ? 1 : 0);
  }
  const dorasOwned = [0, 0, 0, 0];
  for (let pIdx = 0; pIdx < 4; pIdx++) {
    const p = relPlayers[pIdx];
    let owned = 0;
    if (pIdx === 0) {
      for (const t of state.heroHand) {
        owned += (doraFactor[t.id] ?? 0) + (t.isRed ? 1 : 0);
      }
    }
    for (const m of p.melds) {
      for (const t of m.tiles) {
        owned += (doraFactor[t.id] ?? 0) + (t.isRed ? 1 : 0);
      }
    }
    dorasOwned[pIdx] = owned;
    totalDorasSeen += owned;
    for (const d of p.discards) {
      if (d.calledBy !== undefined) continue;
      totalDorasSeen += (doraFactor[d.tile.id] ?? 0) + (d.tile.isRed ? 1 : 0);
    }
  }
  for (let pIdx = 0; pIdx < 4; pIdx++) {
    fillRow(idx, clamp(dorasOwned[pIdx], 0, 12) / 12);
    idx += 1;
  }
  const maxDorasPossible = state.doraIndicators.length * 4 + 3;
  const dorasUnseen = clamp(maxDorasPossible - totalDorasSeen, 0, 23);
  fillRow(idx, dorasUnseen / 23);
  idx += 1;

  // 14. Kawa overview[0..3] (28 ch)
  for (const p of relPlayers) {
    encodeTileSet(p.discards.map((d) => d.tile));
  }

  // 15. Fuuro overview[0..3] (80 ch = 4 players * 4 melds * 5 ch)
  for (const p of relPlayers) {
    const fuuros = p.melds.filter((m) => m.type !== 'ankan').slice(0, 4);
    for (const f of fuuros) {
      for (const tile of f.tiles) {
        const tid = clamp(tile.id, 0, 33);
        let slot = 0;
        while (slot < 4 && get(idx + slot, tid) !== 0) {
          slot++;
        }
        if (slot < 4) {
          assign(idx + slot, tid, 1);
        }
        if (tile.isRed) {
          fillRow(idx + 4, 1);
        }
      }
      idx += 5;
    }
    idx += (4 - fuuros.length) * 5;
  }

  // 16. Ankan overview[0..3] (4 ch)
  for (const p of relPlayers) {
    for (const m of p.melds) {
      if (m.type === 'ankan' && m.tiles.length > 0) {
        assign(idx, clamp(m.tiles[0].id, 0, 33), 1);
      }
    }
    idx += 1;
  }

  // 17. Tiles seen[0..33] (1 ch)
  for (let tid = 0; tid < 34; tid++) {
    const seen = clamp(4 - (remainingWall[tid] ?? 0), 0, 4);
    assign(idx, tid, seen / 4);
  }
  idx += 1;

  // 18. Last tedashis[1..3] (9 ch)
  for (let pIdx = 1; pIdx <= 3; pIdx++) {
    const dList = relPlayers[pIdx].discards;
    const lastTedashi = [...dList].reverse().find((d) => !d.isTsumogiri);
    if (lastTedashi) {
      assign(idx, clamp(lastTedashi.tile.id, 0, 33), 1);
      if (lastTedashi.tile.isRed) fillRow(idx + 1, 1);
      if (isTileDora(lastTedashi.tile, doraFactor)) fillRow(idx + 2, 1);
    }
    idx += 3;
  }

  // 19. Riichi sutehais[1..3] (9 ch)
  for (let pIdx = 1; pIdx <= 3; pIdx++) {
    const riichiTile = relPlayers[pIdx].discards.find((d) => d.isRiichiDeclare);
    if (riichiTile) {
      assign(idx, clamp(riichiTile.tile.id, 0, 33), 1);
      if (riichiTile.tile.isRed) fillRow(idx + 1, 1);
      if (isTileDora(riichiTile.tile, doraFactor)) fillRow(idx + 2, 1);
    }
    idx += 3;
  }

  // 20. Riichi declared & accepted[1..3] (3 + 3 = 6 ch)
  for (let pIdx = 1; pIdx <= 3; pIdx++) {
    if (relPlayers[pIdx].isRiichi) fillRow(idx + (pIdx - 1), 1);
  }
  idx += 3;
  for (let pIdx = 1; pIdx <= 3; pIdx++) {
    if (relPlayers[pIdx].isRiichi) fillRow(idx + (pIdx - 1), 1);
  }
  idx += 3;

  const isDiscardTurn = !state.pendingCall && state.heroHand.length % 3 === 2;
  const computedShanten =
    analysis?.currentShanten ?? calculateShanten(handCounts, state.heroMelds.length).shanten;
  const discards =
    analysis?.discards ?? (isDiscardTurn ? analyzeDiscards(state) : []);

  // 21. Waits & Furiten (2 ch)
  // Mortal v4 obs_repr leaves waits/furiten empty during self discard turns (14 tiles)
  // and populates them only during non-discard waiting / call-decision states.
  const waitTileIds = new Set<number>();
  if (!isDiscardTurn && computedShanten === 0) {
    if (analysis?.waitingUkeire) {
      for (const u of analysis.waitingUkeire.tiles) waitTileIds.add(u.tileId);
    } else if (state.heroHand.length > 0) {
      const uk = calculateUkeire(handCounts, state.heroMelds.length, remainingWall);
      for (const u of uk.tiles) waitTileIds.add(u.tileId);
    }
  }
  for (const wid of waitTileIds) {
    assign(idx, wid, 1);
  }
  idx += 1;

  const atFuriten = selfDiscards.some((d) => waitTileIds.has(d.tile.id));
  if (atFuriten) fillRow(idx, 1);
  idx += 1;

  // 22. Shanten one-hot (7 ch)
  const clampedShanten = clamp(computedShanten, 0, 6);
  fillRow(idx + clampedShanten, 1);
  idx += 7;

  // 23. Hero riichi accepted & at_kan_select (2 ch)
  if (state.heroIsRiichi) fillRow(idx, 1);
  idx += 1;
  idx += 1; // at_kan_select = false

  // 24. Can pass / incoming call tile (3 ch)
  const pending = state.pendingCall;
  if (pending) {
    const pid = clamp(pending.tile.id, 0, 33);
    assign(idx, pid, 1);
    if (pending.tile.isRed) fillRow(idx + 1, 1);
    if (isTileDora(pending.tile, doraFactor)) fillRow(idx + 2, 1);
    mask[45] = true; // pass
  }
  idx += 3;

  // 25. Can discard (5 ch)
  const riichiDiscardOnly = Boolean(options?.riichiDiscardOnly);
  const tenpaiDiscardKeys = riichiDiscardOnly
    ? new Set(
        discards
          .filter((d) => d.shanten === 0)
          .map((d) => `${d.discard.id}${d.discard.isRed ? 'r' : ''}`)
      )
    : null;

  if (isDiscardTurn) {
    for (const t of state.heroHand) {
      assign(idx, clamp(t.id, 0, 33), 1);
      if (riichiDiscardOnly && tenpaiDiscardKeys) {
        const key = `${t.id}${t.isRed ? 'r' : ''}`;
        if (tenpaiDiscardKeys.has(key)) {
          mask[tileToMortalActionIdx(t)] = true;
        }
      } else {
        mask[tileToMortalActionIdx(t)] = true;
      }
    }
    for (const d of discards) {
      const tid = clamp(d.discard.id, 0, 33);
      if (d.shantenDelta === 0) assign(idx + 1, tid, 1);
      if (d.shantenDelta > 0) assign(idx + 2, tid, 1);
      if (d.shanten === 0) assign(idx + 3, tid, 1);
    }
    if (state.heroIsRiichi || riichiDiscardOnly) {
      fillRow(idx + 4, 1);
    }
  }
  idx += 5;

  // 26. Can riichi (1 ch)
  const isClosed = state.heroMelds.every((m) => m.type === 'ankan');
  const canRiichi =
    !riichiDiscardOnly &&
    isDiscardTurn &&
    isClosed &&
    !state.heroIsRiichi &&
    state.heroScore >= 1000 &&
    state.remainingWallCount >= 4 &&
    discards.some((d) => d.shanten === 0);
  if (canRiichi) {
    fillRow(idx, 1);
    mask[37] = true;
  }
  idx += 1;

  // 27. Can chi low/mid/high (3 ch)
  if (pending?.canChi && pending.tile.id < 27) {
    const suitBase = Math.floor(pending.tile.id / 9) * 9;
    const num = (pending.tile.id % 9) + 1;
    const hasId = (id: number) => handCounts[id] > 0;
    const canChiLow = num <= 7 && hasId(suitBase + num) && hasId(suitBase + num + 1);
    const canChiMid = num >= 2 && num <= 8 && hasId(suitBase + num - 2) && hasId(suitBase + num);
    const canChiHigh = num >= 3 && hasId(suitBase + num - 3) && hasId(suitBase + num - 2);
    if (canChiLow) {
      fillRow(idx, 1);
      mask[38] = true;
    }
    if (canChiMid) {
      fillRow(idx + 1, 1);
      mask[39] = true;
    }
    if (canChiHigh) {
      fillRow(idx + 2, 1);
      mask[40] = true;
    }
  }
  idx += 3;

  // 28. Can pon (1 ch)
  if (pending?.canPon && handCounts[pending.tile.id] >= 2) {
    fillRow(idx, 1);
    mask[41] = true;
  }
  idx += 1;

  // 29. Can daiminkan (1 ch)
  if (pending?.canKan && handCounts[pending.tile.id] >= 3) {
    fillRow(idx, 1);
    mask[42] = true;
  }
  idx += 1;

  // 30. Can ankan (1 ch)
  if (isDiscardTurn) {
    let anyAnkan = false;
    for (let tid = 0; tid < 34; tid++) {
      if (handCounts[tid] === 4) {
        assign(idx, tid, 1);
        anyAnkan = true;
      }
    }
    if (anyAnkan && !riichiDiscardOnly) mask[42] = true;
  }
  idx += 1;

  // 31. Can kakan (1 ch)
  if (isDiscardTurn) {
    let anyKakan = false;
    for (const m of state.heroMelds) {
      if (m.type === 'pon' && m.tiles.length > 0 && handCounts[m.tiles[0].id] > 0) {
        assign(idx, clamp(m.tiles[0].id, 0, 33), 1);
        anyKakan = true;
      }
    }
    if (anyKakan && !riichiDiscardOnly) mask[42] = true;
  }
  idx += 1;

  // 32. Can agari (1 ch)
  if (computedShanten <= -1) {
    fillRow(idx, 1);
    mask[43] = true;
  }
  idx += 1;

  // 33. Can ryukyoku (1 ch)
  idx += 1;

  // 34. Version 4 Single-Player EV tables (123 ch)
  const maxEv = Math.max(0, ...discards.map((d) => Math.max(0, d.netEV)));
  // encode_ev (2 ch)
  fillRow(idx, clamp(maxEv, 0, 100_000) / 100_000);
  fillRow(idx + 1, clamp(maxEv, 0, 30_000) / 30_000);
  idx += 2;

  // Required tiles (68 ch + 2 ch)
  if (isDiscardTurn && discards.length > 0) {
    for (const d of discards) {
      const discardTid = clamp(d.discard.id, 0, 33);
      for (const u of d.ukeireTiles) {
        const reqTid = clamp(u.tileId, 0, 33);
        if (d.shantenDelta > 0) {
          assign(idx + 34 + discardTid, reqTid, 1);
        } else {
          assign(idx + discardTid, reqTid, 1);
        }
      }
    }
    idx += 68;
    const bestByUkeire = [...discards].sort((a, b) => b.ukeireCount - a.ukeireCount)[0];
    if (bestByUkeire) {
      assign(idx, clamp(bestByUkeire.discard.id, 0, 33), 1);
    }
    idx += 2;
  } else {
    idx += 69;
    for (const wid of waitTileIds) {
      assign(idx, wid, 1);
    }
    idx += 1;
  }

  // encode_sp_table (3 * 17 = 51 ch)
  const evScale = maxEv < 1 ? 0 : 1 / maxEv;
  const remTurns = clamp(Math.floor(state.remainingWallCount / 4), 1, MAX_NUM_TURNS);
  if (isDiscardTurn && discards.length > 0 && computedShanten <= 3) {
    for (const d of discards) {
      const tid = clamp(d.discard.id, 0, 33);
      const tenpaiTarget = d.shanten === 0 ? 1 : clamp(d.ukeireCount / 16, 0.05, 0.9);
      const scaledEv = clamp(Math.max(0, d.netEV) * evScale, 0, 1);
      for (let t = 0; t < remTurns; t++) {
        const progressRatio = (t + 1) / remTurns;
        const tProb = d.shanten === 0 ? 1 : clamp(tenpaiTarget * progressRatio, 0, 1);
        const wProb = clamp(d.winProb * progressRatio, 0, 1);
        assign(idx + t, tid, tProb);
        assign(idx + MAX_NUM_TURNS + t, tid, wProb);
        assign(idx + 2 * MAX_NUM_TURNS + t, tid, scaledEv);
      }
    }
  } else if (!isDiscardTurn && analysis?.waitingUkeire && computedShanten <= 3) {
    for (let t = 0; t < remTurns; t++) {
      const progressRatio = (t + 1) / remTurns;
      const tProb = computedShanten === 0 ? 1 : clamp(progressRatio * 0.65, 0, 1);
      const wProb = clamp(progressRatio * 0.45, 0, 1);
      fillRow(idx + t, tProb);
      fillRow(idx + MAX_NUM_TURNS + t, wProb);
    }
  }
  idx += 3 * MAX_NUM_TURNS;

  if (idx !== MORTAL_OBS_CHANNELS) {
    throw new Error(`Mortal v4 observation channel mismatch: expected 1012, got ${idx}`);
  }

  // Clamp defensively to [0, 1]
  for (let i = 0; i < obs.length; i++) {
    if (!Number.isFinite(obs[i]) || obs[i] < 0) obs[i] = 0;
    else if (obs[i] > 1) obs[i] = 1;
  }

  return { obs, mask };
}

function formatActionIndexLabel(actionIdx: number, pct: number): string {
  if (actionIdx >= 0 && actionIdx <= 33) {
    return `切 ${formatTileZh(actionIdx)} (${pct}%)`;
  }
  if (actionIdx === 34) return `切 ${formatTileZh({ id: 4, isRed: true })} (${pct}%)`;
  if (actionIdx === 35) return `切 ${formatTileZh({ id: 13, isRed: true })} (${pct}%)`;
  if (actionIdx === 36) return `切 ${formatTileZh({ id: 22, isRed: true })} (${pct}%)`;
  if (actionIdx === 37) return `宣告立直 (${pct}%)`;
  if (actionIdx >= 38 && actionIdx <= 40) return `吃牌 (${pct}%)`;
  if (actionIdx === 41) return `碰牌 (${pct}%)`;
  if (actionIdx === 42) return `开杠 (${pct}%)`;
  if (actionIdx === 43) return `和牌 (${pct}%)`;
  if (actionIdx === 44) return `流局 (${pct}%)`;
  return `过（不鸣）(${pct}%)`;
}

/**
 * Convert Mortal v4 raw Q-values `[46]` + legal action mask `[46]` into softmax percentages.
 */
export function decodeMortalQValues(
  qValues: ArrayLike<number>,
  mask: readonly boolean[]
): DecodedMortalOutput {
  const legalEntries: { idx: number; q: number }[] = [];
  for (let i = 0; i < MORTAL_ACTION_SPACE; i++) {
    const q = Number(qValues[i]);
    if (mask[i] && Number.isFinite(q)) {
      legalEntries.push({ idx: i, q });
    }
  }

  if (legalEntries.length === 0) {
    return {
      tileScores: {},
      actionScores: {},
      bestActionLabel: '无可评估动作',
    };
  }

  const maxQ = Math.max(...legalEntries.map((e) => e.q));
  const exps = legalEntries.map((e) => Math.exp(clamp(e.q - maxQ, -40, 0)));
  const sumExp = exps.reduce((a, b) => a + b, 0) || 1;

  const probs = new Array<number>(MORTAL_ACTION_SPACE).fill(0);
  let bestEntry = legalEntries[0];
  for (let i = 0; i < legalEntries.length; i++) {
    const p = exps[i] / sumExp;
    probs[legalEntries[i].idx] = p;
    if (legalEntries[i].q > bestEntry.q) {
      bestEntry = legalEntries[i];
    }
  }

  const tileScores: Record<string, number> = {};
  for (let i = 0; i <= 33; i++) {
    if (mask[i]) tileScores[String(i)] = Math.round(probs[i] * 100);
  }
  if (mask[34]) tileScores['4r'] = Math.round(probs[34] * 100);
  if (mask[35]) tileScores['13r'] = Math.round(probs[35] * 100);
  if (mask[36]) tileScores['22r'] = Math.round(probs[36] * 100);

  const actionScores: MortalActionScores = {
    ...(mask[37] ? { riichi: Math.round(probs[37] * 100) } : {}),
    ...(mask[38] ? { chiLow: Math.round(probs[38] * 100) } : {}),
    ...(mask[39] ? { chiMid: Math.round(probs[39] * 100) } : {}),
    ...(mask[40] ? { chiHigh: Math.round(probs[40] * 100) } : {}),
    ...(mask[41] ? { pon: Math.round(probs[41] * 100) } : {}),
    ...(mask[42] ? { kan: Math.round(probs[42] * 100) } : {}),
    ...(mask[43] ? { agari: Math.round(probs[43] * 100) } : {}),
    ...(mask[45] ? { pass: Math.round(probs[45] * 100) } : {}),
  };

  const bestPct = Math.round(probs[bestEntry.idx] * 100);
  return {
    tileScores,
    actionScores,
    bestActionLabel: formatActionIndexLabel(bestEntry.idx, bestPct),
  };
}
