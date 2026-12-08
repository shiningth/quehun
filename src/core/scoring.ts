import type { Meld, SeatWind, TileId, TileInstance } from '../shared/types';
import { calculateChiitoiShanten, calculateKokushiShanten, calculateStandardShanten } from './shanten';
import { doraIndicatorToDora, isSimple, isTerminal, isTerminalOrHonor } from './tiles';

export interface ScoreEstimate {
  expectedScore: number;
  estimatedHan: number;
  estimatedFu: number;
  hasYaku: boolean;
  hasNonRiichiYaku?: boolean;
  yakuTags: string[];
}

function getSuitMask(counts: readonly number[], melds: readonly Meld[]): {
  suitsUsed: number;
  hasHonors: boolean;
  suitCounts: [number, number, number];
} {
  const suitCounts: [number, number, number] = [0, 0, 0];
  let hasHonors = false;
  for (let i = 0; i < 27; i++) {
    suitCounts[Math.floor(i / 9)] += counts[i];
  }
  for (let i = 27; i < 34; i++) {
    if (counts[i] > 0) hasHonors = true;
  }
  for (const m of melds) {
    for (const t of m.tiles) {
      if (t.id < 27) {
        suitCounts[Math.floor(t.id / 9)]++;
      } else {
        hasHonors = true;
      }
    }
  }
  const suitsUsed =
    (suitCounts[0] > 0 ? 1 : 0) + (suitCounts[1] > 0 ? 1 : 0) + (suitCounts[2] > 0 ? 1 : 0);
  return { suitsUsed, hasHonors, suitCounts };
}

function isYakuhai(id: TileId, roundWind: SeatWind, seatWind: SeatWind): boolean {
  if (id >= 31 && id <= 33) return true; // P, F, C
  if (id === 27 + roundWind) return true;
  if (id === 27 + seatWind) return true;
  return false;
}

function yakuhaiHan(id: TileId, roundWind: SeatWind, seatWind: SeatWind): number {
  if (id >= 31 && id <= 33) return 1;
  let han = 0;
  if (id === 27 + roundWind) han++;
  if (id === 27 + seatWind) han++;
  return han;
}

/**
 * Compute base Ron/Tsumo score from Han & Fu in 4-player Riichi Mahjong.
 */
export function hanFuToScore(han: number, fu: number, isDealer: boolean): number {
  if (han <= 0) return 0;
  if (han >= 13) return isDealer ? 48000 : 32000;
  if (han >= 11) return isDealer ? 36000 : 24000;
  if (han >= 8) return isDealer ? 24000 : 16000;
  if (han >= 6) return isDealer ? 18000 : 12000;
  if (han === 5) return isDealer ? 12000 : 8000;

  const base = fu * Math.pow(2, han + 2);
  if (base >= 2000) {
    return isDealer ? 12000 : 8000;
  }
  const raw = isDealer ? base * 6 : base * 4;
  return Math.ceil(raw / 100) * 100;
}

/**
 * Estimate expected winning score and likely yaku for a 13-tile hand (plus melds).
 */
export function estimateHandScore(params: {
  counts: readonly number[];
  handTiles: readonly TileInstance[];
  melds: readonly Meld[];
  doraIndicators: readonly TileInstance[];
  roundWind: SeatWind;
  seatWind: SeatWind;
  isClosed?: boolean;
  assumeRiichi?: boolean;
  ukeireCount?: number;
}): ScoreEstimate {
  const {
    counts,
    handTiles,
    melds,
    doraIndicators,
    roundWind,
    seatWind,
    assumeRiichi = true,
    ukeireCount = 4,
  } = params;

  const isClosed = params.isClosed ?? melds.every((m) => m.type === 'ankan');
  const isDealer = seatWind === 0;
  const meldCount = melds.length;

  // Count dora & aka-dora
  const doraIds = doraIndicators.map((d) => doraIndicatorToDora(d.id));
  let doraCount = 0;
  let redCount = 0;
  for (const t of handTiles) {
    if (t.isRed) redCount++;
    for (const dId of doraIds) {
      if (t.id === dId) doraCount++;
    }
  }
  for (const m of melds) {
    for (const t of m.tiles) {
      if (t.isRed) redCount++;
      for (const dId of doraIds) {
        if (t.id === dId) doraCount++;
      }
    }
  }

  const totalDora = doraCount + redCount;
  const yakuTags: string[] = [];
  let yakuHan = 0;
  let fu = 30;

  const kokushiShanten = calculateKokushiShanten(counts, meldCount);
  const chiitoiShanten = calculateChiitoiShanten(counts, meldCount);
  const standardShanten = calculateStandardShanten(counts, meldCount);

  if (isClosed && kokushiShanten <= 1 && kokushiShanten <= standardShanten) {
    return {
      expectedScore: isDealer ? 48000 : 32000,
      estimatedHan: 13,
      estimatedFu: 30,
      hasYaku: true,
      hasNonRiichiYaku: true,
      yakuTags: ['国士无双'],
    };
  }

  // Check Chiitoitsu path
  if (isClosed && chiitoiShanten <= 1 && chiitoiShanten < standardShanten) {
    yakuHan += 2;
    yakuTags.push('七对子');
    fu = 25;
  }

  // Check Tanyao
  let allSimples = true;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0 && !isSimple(i)) {
      allSimples = false;
      break;
    }
  }
  if (allSimples) {
    for (const m of melds) {
      if (m.tiles.some((t) => !isSimple(t.id))) {
        allSimples = false;
        break;
      }
    }
  }
  if (allSimples) {
    yakuHan += 1;
    yakuTags.push('断幺九');
  }

  // Check Yakuhai (from existing melds or triplets/pairs in hand)
  for (const m of melds) {
    if ((m.type === 'pon' || m.type === 'daiminkan' || m.type === 'ankan' || m.type === 'kakan') && m.tiles.length > 0) {
      const h = yakuhaiHan(m.tiles[0].id, roundWind, seatWind);
      if (h > 0) {
        yakuHan += h;
        yakuTags.push('役牌');
      }
    }
  }
  for (let id = 27; id < 34; id++) {
    if (counts[id] >= 3) {
      const h = yakuhaiHan(id, roundWind, seatWind);
      if (h > 0) {
        yakuHan += h;
        yakuTags.push('役牌');
      }
    } else if (counts[id] === 2 && !isClosed && isYakuhai(id, roundWind, seatWind)) {
      // Open hand with yakuhai pair has high chance to pon or finish yaku
      yakuHan += yakuhaiHan(id, roundWind, seatWind) * 0.65;
      yakuTags.push('役牌候补');
    }
  }

  // Check Honroutou / Shousangen / Toitoi
  let allTerminalsOrHonors = true;
  let pairOrTripletCount = 0;
  let meldTripletCount = 0;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0 && !isTerminalOrHonor(i)) {
      allTerminalsOrHonors = false;
    }
    if (counts[i] >= 3) pairOrTripletCount += 1.2;
    else if (counts[i] === 2) pairOrTripletCount += 0.7;
  }
  for (const m of melds) {
    if (m.tiles.some((t) => !isTerminalOrHonor(t.id))) {
      allTerminalsOrHonors = false;
    }
    if (m.type !== 'chi') meldTripletCount++;
  }
  if (allTerminalsOrHonors && !allSimples) {
    yakuHan += 2;
    yakuTags.push('混老头');
  } else if (meldTripletCount + pairOrTripletCount >= 3.4 && chiitoiShanten > standardShanten) {
    yakuHan += 2;
    yakuTags.push('对对和');
    fu = 40;
  }

  // Check Chinitsu / Honitsu
  const { suitsUsed, hasHonors } = getSuitMask(counts, melds);
  if (suitsUsed === 1 && !hasHonors) {
    yakuHan += isClosed ? 6 : 5;
    yakuTags.push('清一色');
  } else if (suitsUsed === 1 && hasHonors) {
    yakuHan += isClosed ? 3 : 2;
    yakuTags.push('混一色');
  }

  // Check Pinfu likelihood (closed, no honor triplets, no dragon/wind value pair, good wait)
  if (isClosed && chiitoiShanten >= standardShanten && ukeireCount >= 5) {
    let hasBadHonor = false;
    for (let id = 27; id < 34; id++) {
      if (counts[id] >= 3 || (counts[id] === 2 && isYakuhai(id, roundWind, seatWind))) {
        hasBadHonor = true;
      }
    }
    const tripletHeavy = melds.length === 0 && pairOrTripletCount >= 3;
    if (!hasBadHonor && !tripletHeavy) {
      yakuHan += 0.8;
      yakuTags.push('平和倾向');
      fu = 25;
    }
  }

  // Check Sanshoku Doujun (heuristic)
  for (let n = 0; n <= 6; n++) {
    const mPresent = counts[n] > 0 && counts[n + 1] > 0 && counts[n + 2] > 0;
    const pPresent = counts[9 + n] > 0 && counts[9 + n + 1] > 0 && counts[9 + n + 2] > 0;
    const sPresent = counts[18 + n] > 0 && counts[18 + n + 1] > 0 && counts[18 + n + 2] > 0;
    if (mPresent && pPresent && sPresent) {
      yakuHan += isClosed ? 2 : 1;
      yakuTags.push('三色同顺');
      break;
    }
  }

  // Check Ittsu (heuristic)
  for (let s = 0; s < 3; s++) {
    const base = s * 9;
    let present = 0;
    for (let k = 0; k < 9; k++) {
      if (counts[base + k] > 0) present++;
    }
    if (present >= 8) {
      yakuHan += isClosed ? 1.5 : 0.8;
      yakuTags.push('一气通贯');
      break;
    }
  }

  // Check Chanta / Junchan (heuristic)
  let nonTerminalMentsuSuspect = 0;
  for (let s = 0; s < 3; s++) {
    const base = s * 9;
    if (counts[base + 3] > 0 || counts[base + 4] > 0 || counts[base + 5] > 0) {
      nonTerminalMentsuSuspect++;
    }
  }
  if (!allTerminalsOrHonors && nonTerminalMentsuSuspect === 0) {
    let anyTerm = false;
    for (let i = 0; i < 27; i++) {
      if (isTerminal(i) && counts[i] > 0) anyTerm = true;
    }
    if (anyTerm) {
      yakuHan += hasHonors ? (isClosed ? 1.5 : 0.8) : isClosed ? 2.5 : 1.5;
      yakuTags.push(hasHonors ? '混全带' : '纯全带');
    }
  }

  // Closed hand can declare Riichi (+1.45 avg for Riichi + Tsumo/Ippatsu/Ura)
  const hasNonRiichiYaku = yakuHan >= 0.6;
  if (isClosed && assumeRiichi) {
    yakuHan += 1.45;
    yakuTags.unshift('立直');
  } else if (isClosed && !assumeRiichi && !hasNonRiichiYaku) {
    // Closed Dama without non-riichi yaku can only win via Menzen Tsumo (+1 han)
    yakuHan += 1;
    yakuTags.push('仅自摸有役');
  }

  const hasYaku = isClosed || yakuHan >= 0.6;
  if (!hasYaku) {
    return {
      expectedScore: 0,
      estimatedHan: 0,
      estimatedFu: 30,
      hasYaku: false,
      hasNonRiichiYaku: false,
      yakuTags: ['无役风险'],
    };
  }

  if (doraCount > 0) yakuTags.push(`宝牌x${doraCount}`);
  if (redCount > 0) yakuTags.push(`赤宝x${redCount}`);

  const totalHan = Math.max(1, yakuHan + totalDora);
  const roundedHan = Math.floor(totalHan);
  const frac = totalHan - roundedHan;

  const lowScore = hanFuToScore(Math.max(1, roundedHan), fu, isDealer);
  const highScore = hanFuToScore(Math.max(1, roundedHan + 1), fu, isDealer);
  const expectedScore = Math.round(lowScore * (1 - frac) + highScore * frac);

  return {
    expectedScore,
    estimatedHan: Number(totalHan.toFixed(1)),
    estimatedFu: fu,
    hasYaku: true,
    hasNonRiichiYaku,
    yakuTags,
  };
}
