import type { OpponentState, SafetyInfo, SafetyLevel, TableState, TileId } from '../shared/types';
import { doraIndicatorToDora, getTileNumber, isHonor, isTerminal } from './tiles';

function hasGenbutsu(opp: OpponentState, id: TileId): boolean {
  return opp.discards.some((d) => d.tile.id === id);
}

function getSujiStatus(id: TileId, opp: OpponentState): 'double' | 'terminal' | 'half' | 'none' {
  if (isHonor(id)) return 'none';
  const base = Math.floor(id / 9) * 9;
  const num = getTileNumber(id); // 1..9

  const hasNum = (n: number) => hasGenbutsu(opp, base + (n - 1));

  if (num === 1) return hasNum(4) ? 'terminal' : 'none';
  if (num === 2) return hasNum(5) ? 'terminal' : 'none';
  if (num === 3) return hasNum(6) ? 'terminal' : 'none';
  if (num === 7) return hasNum(4) ? 'terminal' : 'none';
  if (num === 8) return hasNum(5) ? 'terminal' : 'none';
  if (num === 9) return hasNum(6) ? 'terminal' : 'none';

  // 4, 5, 6
  const low = num - 3;
  const high = num + 3;
  const hasLow = hasNum(low);
  const hasHigh = hasNum(high);
  if (hasLow && hasHigh) return 'double';
  if (hasLow || hasHigh) return 'half';
  return 'none';
}

function getKabeFactor(
  id: TileId,
  visibleCounts: readonly number[]
): { factor: number; tag: string | null } {
  if (isHonor(id)) return { factor: 1, tag: null };
  const base = Math.floor(id / 9) * 9;
  const num = getTileNumber(id);
  const vis = (n: number) => (n >= 1 && n <= 9 ? visibleCounts[base + (n - 1)] : 4);

  // No-Chance (4 visible wall tiles block all ryanmen/sequence waits on this tile)
  if (num === 1 && (vis(2) >= 4 || vis(3) >= 4)) return { factor: 0.28, tag: '壁(No-Chance)' };
  if (num === 9 && (vis(8) >= 4 || vis(7) >= 4)) return { factor: 0.28, tag: '壁(No-Chance)' };
  if (num === 2 && vis(3) >= 4) return { factor: 0.32, tag: '壁(No-Chance)' };
  if (num === 8 && vis(7) >= 4) return { factor: 0.32, tag: '壁(No-Chance)' };
  if (num === 3 && vis(4) >= 4 && (vis(2) >= 4 || vis(1) >= 4)) {
    return { factor: 0.35, tag: '壁(No-Chance)' };
  }
  if (num === 7 && vis(6) >= 4 && (vis(8) >= 4 || vis(9) >= 4)) {
    return { factor: 0.35, tag: '壁(No-Chance)' };
  }

  // One-Chance (3 visible)
  if (num === 1 && (vis(2) === 3 || vis(3) === 3)) return { factor: 0.65, tag: 'One-Chance' };
  if (num === 9 && (vis(8) === 3 || vis(7) === 3)) return { factor: 0.65, tag: 'One-Chance' };
  if (num === 2 && vis(3) === 3) return { factor: 0.68, tag: 'One-Chance' };
  if (num === 8 && vis(7) === 3) return { factor: 0.68, tag: 'One-Chance' };
  if ((num === 3 && vis(4) >= 4) || (num === 7 && vis(6) >= 4)) {
    return { factor: 0.6, tag: '半壁' };
  }

  return { factor: 1, tag: null };
}

function estimateOpponentThreat(opp: OpponentState, state: TableState): {
  tenpaiProb: number;
  avgWinScore: number;
} {
  const isDealer = opp.wind === 0;
  const doraIds = state.doraIndicators.map((d) => doraIndicatorToDora(d.id));
  let visibleDora = 0;
  for (const m of opp.melds) {
    for (const t of m.tiles) {
      if (t.isRed || doraIds.includes(t.id)) visibleDora++;
    }
  }

  if (opp.isRiichi) {
    return {
      tenpaiProb: 1.0,
      avgWinScore: (isDealer ? 11600 : 7700) + visibleDora * 1800,
    };
  }

  const meldCount = opp.melds.length;
  if (meldCount >= 3) {
    return {
      tenpaiProb: Math.min(0.92, 0.55 + state.turn * 0.025),
      avgWinScore: (isDealer ? 7800 : 5200) + visibleDora * 1500,
    };
  }
  if (meldCount === 2) {
    return {
      tenpaiProb: Math.min(0.8, 0.3 + state.turn * 0.03),
      avgWinScore: (isDealer ? 6800 : 4500) + visibleDora * 1400,
    };
  }
  if (meldCount === 1 && state.turn >= 7) {
    return {
      tenpaiProb: Math.min(0.45, 0.1 + (state.turn - 6) * 0.03),
      avgWinScore: (isDealer ? 5800 : 3900) + visibleDora * 1200,
    };
  }
  if (state.turn >= 10) {
    return {
      tenpaiProb: Math.min(0.22, 0.05 + (state.turn - 9) * 0.02),
      avgWinScore: isDealer ? 7200 : 4800,
    };
  }
  return { tenpaiProb: 0, avgWinScore: isDealer ? 5800 : 3900 };
}

/**
 * Evaluate deal-in safety of discarding `tileId` given current TableState and remainingWall.
 */
export function evaluateTileSafety(
  tileId: TileId,
  state: TableState,
  remainingWall: readonly number[]
): SafetyInfo {
  const visibleCounts = remainingWall.map((rem) => Math.max(0, 4 - rem));
  const vis = visibleCounts[tileId] ?? 0;
  const doraIds = state.doraIndicators.map((d) => doraIndicatorToDora(d.id));
  const isDora = doraIds.includes(tileId);
  const turnFactor = 0.85 + Math.min(18, state.turn) * 0.025; // later turns = higher deal-in per tenpai

  let survivalProb = 1.0;
  let expectedDealInLoss = 0;

  let anyThreatActive = false;
  let allThreatsGenbutsu = true;
  let hasSujiAgainstMainThreat = false;
  let kabeTag: string | null = null;
  let mainThreatIsMiddleMusuji = false;

  const kabe = getKabeFactor(tileId, visibleCounts);
  if (kabe.tag) kabeTag = kabe.tag;

  for (const opp of state.players) {
    if (opp.seat === state.heroSeat) continue;

    const threat = estimateOpponentThreat(opp, state);
    const isMajorThreat = opp.isRiichi || opp.melds.length >= 2;
    if (isMajorThreat) anyThreatActive = true;

    if (hasGenbutsu(opp, tileId)) {
      // Genbutsu against this opponent: 0% deal-in to this player
      continue;
    }

    if (isMajorThreat) {
      allThreatsGenbutsu = false;
    }

    let baseRate: number;
    if (isHonor(tileId)) {
      if (vis >= 3) baseRate = 0.012;
      else if (vis === 2) baseRate = 0.032;
      else baseRate = 0.068;
    } else {
      const num = getTileNumber(tileId);
      const suji = getSujiStatus(tileId, opp);

      if (suji === 'double') {
        baseRate = 0.025;
        if (isMajorThreat) hasSujiAgainstMainThreat = true;
      } else if (suji === 'terminal') {
        baseRate = 0.042;
        if (isMajorThreat) hasSujiAgainstMainThreat = true;
      } else if (suji === 'half') {
        baseRate = 0.082;
        if (isMajorThreat) hasSujiAgainstMainThreat = true;
      } else {
        // Musuji
        if (num === 1 || num === 9) baseRate = 0.062;
        else if (num === 2 || num === 8) baseRate = 0.105;
        else if (num === 3 || num === 7) baseRate = 0.132;
        else baseRate = 0.155; // 4, 5, 6

        if (isMajorThreat && num >= 3 && num <= 7) {
          mainThreatIsMiddleMusuji = true;
        }
      }
      baseRate *= kabe.factor;
    }

    if (isDora) {
      baseRate = Math.min(0.28, baseRate * 1.25);
    }

    const oppDealInRate = Math.min(0.32, baseRate * threat.tenpaiProb * turnFactor);
    const doraMultiplier = isDora ? 1.2 : 1.0;

    survivalProb *= 1 - oppDealInRate;
    expectedDealInLoss += oppDealInRate * threat.avgWinScore * doraMultiplier;
  }

  const dealInRate = Number((1 - survivalProb).toFixed(4));
  const roundedLoss = Math.round(expectedDealInLoss);

  const tags: string[] = [];
  if (anyThreatActive && allThreatsGenbutsu) {
    tags.push('现物');
  } else if (state.players.some((p) => p.seat !== state.heroSeat && p.isRiichi && hasGenbutsu(p, tileId))) {
    tags.push('立直现物');
  }

  if (hasSujiAgainstMainThreat) {
    tags.push('筋牌');
  }
  if (kabeTag) {
    tags.push(kabeTag);
  }
  if (isHonor(tileId)) {
    if (vis >= 3) tags.push('字牌熟张');
    else if (vis === 1 && anyThreatActive) tags.push('生张字牌');
  } else if (isTerminal(tileId) && !tags.includes('现物')) {
    tags.push('老头牌');
  }
  if (mainThreatIsMiddleMusuji && !kabeTag) {
    tags.push('无筋中张');
  }
  if (isDora) {
    tags.push('宝牌');
  }
  if (tags.length === 0) {
    tags.push(dealInRate < 0.03 ? '相对安全' : '普通牌');
  }

  let level: SafetyLevel;
  if (dealInRate <= 0.01 || (anyThreatActive && allThreatsGenbutsu)) {
    level = 'safe';
  } else if (dealInRate <= 0.055) {
    level = 'low';
  } else if (dealInRate <= 0.115) {
    level = 'medium';
  } else {
    level = 'high';
  }

  return {
    level,
    dealInRate,
    expectedDealInLoss: roundedLoss,
    tags,
  };
}
