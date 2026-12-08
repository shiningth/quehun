export interface ShantenBreakdown {
  shanten: number;
  standard: number;
  chiitoi: number;
  kokushi: number;
}

const INF = 99;

function dfsSuit(
  arr: number[],
  idx: number,
  mentsu: number,
  taatsu: number,
  bestTaatsuByMentsu: number[]
): void {
  while (idx < 9 && arr[idx] === 0) {
    idx++;
  }
  if (idx >= 9) {
    if (taatsu > bestTaatsuByMentsu[mentsu]) {
      bestTaatsuByMentsu[mentsu] = taatsu;
    }
    return;
  }

  // 1. Koutsu (triplet)
  if (arr[idx] >= 3) {
    arr[idx] -= 3;
    dfsSuit(arr, idx, mentsu + 1, taatsu, bestTaatsuByMentsu);
    arr[idx] += 3;
  }

  // 2. Shuntsu (sequence)
  if (idx <= 6 && arr[idx] >= 1 && arr[idx + 1] >= 1 && arr[idx + 2] >= 1) {
    arr[idx]--;
    arr[idx + 1]--;
    arr[idx + 2]--;
    dfsSuit(arr, idx, mentsu + 1, taatsu, bestTaatsuByMentsu);
    arr[idx]++;
    arr[idx + 1]++;
    arr[idx + 2]++;
  }

  // 3. Pair as taatsu
  if (arr[idx] >= 2) {
    arr[idx] -= 2;
    dfsSuit(arr, idx, mentsu, taatsu + 1, bestTaatsuByMentsu);
    arr[idx] += 2;
  }

  // 4. Ryanmen / Penchan taatsu
  if (idx <= 7 && arr[idx] >= 1 && arr[idx + 1] >= 1) {
    arr[idx]--;
    arr[idx + 1]--;
    dfsSuit(arr, idx, mentsu, taatsu + 1, bestTaatsuByMentsu);
    arr[idx]++;
    arr[idx + 1]++;
  }

  // 5. Kanchan taatsu
  if (idx <= 6 && arr[idx] >= 1 && arr[idx + 2] >= 1) {
    arr[idx]--;
    arr[idx + 2]--;
    dfsSuit(arr, idx, mentsu, taatsu + 1, bestTaatsuByMentsu);
    arr[idx]++;
    arr[idx + 2]++;
  }

  // 6. Skip all remaining copies at idx as isolated tiles
  const saved = arr[idx];
  arr[idx] = 0;
  dfsSuit(arr, idx + 1, mentsu, taatsu, bestTaatsuByMentsu);
  arr[idx] = saved;
}

function analyzeSuit(counts: readonly number[], offset: number): {
  noHead: number[];
  withHead: number[];
} {
  const arr = new Array<number>(9);
  for (let i = 0; i < 9; i++) {
    arr[i] = counts[offset + i];
  }

  const noHead = [-INF, -INF, -INF, -INF, -INF];
  dfsSuit(arr, 0, 0, 0, noHead);

  const withHead = [-INF, -INF, -INF, -INF, -INF];
  for (let i = 0; i < 9; i++) {
    if (arr[i] >= 2) {
      arr[i] -= 2;
      dfsSuit(arr, 0, 0, 0, withHead);
      arr[i] += 2;
    }
  }

  return { noHead, withHead };
}

/**
 * Standard 4-mentsu + 1-pair shanten calculation.
 * Returns -1 for complete hand (14 tiles), 0 for tenpai (13 or 14 tiles), etc.
 */
export function calculateStandardShanten(counts: readonly number[], meldCount = 0): number {
  const maxBlocks = 4 - meldCount;
  if (maxBlocks < 0) return INF;

  let honorMentsu = 0;
  let honorPairs = 0;
  for (let i = 27; i < 34; i++) {
    const c = counts[i];
    if (c >= 3) {
      honorMentsu++;
    } else if (c === 2) {
      honorPairs++;
    }
  }

  const s0 = analyzeSuit(counts, 0);
  const s1 = analyzeSuit(counts, 9);
  const s2 = analyzeSuit(counts, 18);

  let bestScore = -INF;

  // Try 5 possibilities for where the head (pair) comes from:
  // 0: no head, 1: suit0, 2: suit1, 3: suit2, 4: honors
  const headVariants = [0, 1, 2, 3, 4] as const;

  for (const hv of headVariants) {
    if (hv === 4 && honorPairs === 0) continue;

    const hasHead = hv === 0 ? 0 : 1;
    const honorTaatsu = hv === 4 ? honorPairs - 1 : honorPairs;

    const arr0 = hv === 1 ? s0.withHead : s0.noHead;
    const arr1 = hv === 2 ? s1.withHead : s1.noHead;
    const arr2 = hv === 3 ? s2.withHead : s2.noHead;

    for (let m0 = 0; m0 <= 4; m0++) {
      const t0 = arr0[m0];
      if (t0 < 0) continue;
      for (let m1 = 0; m1 <= 4 - m0; m1++) {
        const t1 = arr1[m1];
        if (t1 < 0) continue;
        for (let m2 = 0; m2 <= 4 - m0 - m1; m2++) {
          const t2 = arr2[m2];
          if (t2 < 0) continue;

          const totalMentsu = meldCount + honorMentsu + m0 + m1 + m2;
          if (totalMentsu > 4) continue;
          const rawTaatsu = honorTaatsu + t0 + t1 + t2;
          const usedTaatsu = Math.min(rawTaatsu, 4 - totalMentsu);
          const score = 2 * totalMentsu + usedTaatsu + hasHead;
          if (score > bestScore) {
            bestScore = score;
          }
        }
      }
    }
  }

  return 8 - bestScore;
}

/**
 * Chiitoitsu (Seven Pairs) shanten.
 * Not achievable when meldCount > 0 (returns Infinity).
 */
export function calculateChiitoiShanten(counts: readonly number[], meldCount = 0): number {
  if (meldCount > 0) return Infinity;
  let pairs = 0;
  let kinds = 0;
  for (let i = 0; i < 34; i++) {
    const c = counts[i];
    if (c >= 1) kinds++;
    if (c >= 2) pairs++;
  }
  const missingKindsPenalty = Math.max(0, 7 - kinds);
  return 6 - pairs + missingKindsPenalty;
}

const KOKUSHI_IDS = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33] as const;

/**
 * Kokushi Musou (Thirteen Orphans) shanten.
 * Not achievable when meldCount > 0 (returns Infinity).
 */
export function calculateKokushiShanten(counts: readonly number[], meldCount = 0): number {
  if (meldCount > 0) return Infinity;
  let uniqueTerminals = 0;
  let hasPair = 0;
  for (const id of KOKUSHI_IDS) {
    if (counts[id] >= 1) {
      uniqueTerminals++;
      if (counts[id] >= 2) {
        hasPair = 1;
      }
    }
  }
  return 13 - uniqueTerminals - hasPair;
}

export function calculateShanten(counts: readonly number[], meldCount = 0): ShantenBreakdown {
  const standard = calculateStandardShanten(counts, meldCount);
  const chiitoi = calculateChiitoiShanten(counts, meldCount);
  const kokushi = calculateKokushiShanten(counts, meldCount);
  return {
    shanten: Math.min(standard, chiitoi, kokushi),
    standard,
    chiitoi,
    kokushi,
  };
}
