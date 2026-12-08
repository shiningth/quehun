import type {
  CallAnalysis,
  DiscardAnalysis,
  Meld,
  MortalSummary,
  PlayStylePreset,
  RankTierPreset,
  RiichiDecision,
  StrategyConfig,
  TableState,
  TileInstance,
  TurnAnalysisResult,
} from '../shared/types';
import type { MortalActionScores } from './mortalObs';
import { evaluateTileSafety } from './safety';
import { estimateHandScore } from './scoring';
import { calculateShanten } from './shanten';
import { formatTileZh, NUM_TILE_TYPES, tileKey, tilesToCounts } from './tiles';
import { buildRemainingWall, calculateSecondOrderUkeire, calculateUkeire } from './ukeire';

export const RANK_DEFAULT_MORTAL_WEIGHT: Record<RankTierPreset, number> = {
  bronze_silver: 55,
  gold: 70,
  jade_throne: 85,
};

export const DEFAULT_STRATEGY_CONFIG: StrategyConfig = {
  rankTier: 'gold',
  playStyle: 'balanced',
  mortalWeight: 70,
};

const RANK_DEFENSE_SCALE: Record<RankTierPreset, number> = {
  bronze_silver: 0.82,
  gold: 1.0,
  jade_throne: 1.15,
};

const STYLE_DEFENSE_SCALE: Record<PlayStylePreset, number> = {
  balanced: 1.0,
  avoid4th: 1.35,
  bigHand: 0.78,
  speed: 0.92,
};

const RANK_SCORE_SCALE: Record<RankTierPreset, number> = {
  bronze_silver: 1.08,
  gold: 1.0,
  jade_throne: 0.98,
};

const STYLE_SCORE_SCALE: Record<PlayStylePreset, number> = {
  balanced: 1.0,
  avoid4th: 0.95,
  bigHand: 1.25,
  speed: 0.9,
};

const STYLE_SPEED_SCALE: Record<PlayStylePreset, number> = {
  balanced: 1.0,
  avoid4th: 1.04,
  bigHand: 0.92,
  speed: 1.18,
};

export function getStrategyMultipliers(strategy?: Partial<StrategyConfig>): {
  rankTier: RankTierPreset;
  playStyle: PlayStylePreset;
  defenseScale: number;
  scoreScale: number;
  speedScale: number;
  callBonus: number;
  mortalWeightRatio: number;
} {
  const rankTier = strategy?.rankTier ?? DEFAULT_STRATEGY_CONFIG.rankTier;
  const playStyle = strategy?.playStyle ?? DEFAULT_STRATEGY_CONFIG.playStyle;
  const mortalWeight = strategy?.mortalWeight ?? DEFAULT_STRATEGY_CONFIG.mortalWeight;
  return {
    rankTier,
    playStyle,
    defenseScale: RANK_DEFENSE_SCALE[rankTier] * STYLE_DEFENSE_SCALE[playStyle],
    scoreScale: RANK_SCORE_SCALE[rankTier] * STYLE_SCORE_SCALE[playStyle],
    speedScale: STYLE_SPEED_SCALE[playStyle],
    callBonus: playStyle === 'speed' ? 280 : playStyle === 'bigHand' ? -180 : 0,
    mortalWeightRatio: Math.max(0, Math.min(1, mortalWeight / 100)),
  };
}

function estimateWinProbability(params: {
  shanten: number;
  ukeireCount: number;
  secondOrderAvg: number;
  goodWaitRate: number;
  remainingWallCount: number;
  isClosed: boolean;
  opponentThreatCount: number;
}): number {
  const {
    shanten,
    ukeireCount,
    secondOrderAvg,
    goodWaitRate,
    remainingWallCount,
    isClosed,
    opponentThreatCount,
  } = params;

  if (ukeireCount <= 0 && shanten >= 0) return 0.005;

  const remTurns = Math.max(1, Math.min(18, Math.floor(remainingWallCount / 4)));
  const unseenPool = Math.max(20, remainingWallCount + 14);
  const effectiveDraws = remTurns * 1.15;

  // Opponent pressure discounts our effective win completion rate slightly
  const pressureDiscount = Math.max(0.55, 1 - opponentThreatCount * 0.14);

  if (shanten <= -1) return 0.99;

  if (shanten === 0) {
    // Tenpai: combine tsumo + ron probability
    const singleDrawHit = Math.min(0.4, ukeireCount / unseenPool);
    const tsumoProb = 1 - Math.pow(1 - singleDrawHit, remTurns);
    const ronBonus = isClosed ? 0.22 : 0.28;
    const rawWin = 1 - (1 - tsumoProb) * (1 - Math.min(0.75, ukeireCount * ronBonus / 8));
    return Number(Math.min(0.88, Math.max(0.05, rawWin * pressureDiscount)).toFixed(4));
  }

  if (shanten === 1) {
    const singleHit1 = Math.min(0.38, ukeireCount / unseenPool);
    const drawsToTenpai = Math.max(0.8, (remTurns - 1) * 0.65);
    const step1Rate = 1 - Math.pow(1 - singleHit1, drawsToTenpai);
    const remAfterTenpai = Math.max(0.4, remTurns * 0.32);
    const nextTenpaiWait = Math.min(8, Math.max(2, secondOrderAvg || 4));
    const singleHitAfter = Math.min(0.32, nextTenpaiWait / unseenPool);
    const tsumoAfter = 1 - Math.pow(1 - singleHitAfter, remAfterTenpai);
    const ronAfter = Math.min(
      0.45,
      (nextTenpaiWait * (isClosed ? 0.14 : 0.18) + goodWaitRate * 0.1) / 4
    );
    const tenpaiWinRate = 1 - (1 - tsumoAfter) * (1 - ronAfter);
    // Account for overlap/bad-wait risk & losing first-riichi initiative while unready
    const unreadyDiscount = 0.72;
    return Number(
      Math.min(0.42, Math.max(0.02, step1Rate * tenpaiWinRate * unreadyDiscount * pressureDiscount)).toFixed(4)
    );
  }

  if (shanten === 2) {
    const step1Rate = 1 - Math.pow(1 - Math.min(0.6, ukeireCount / unseenPool), effectiveDraws * 0.55);
    const step2Rate = Math.min(0.55, 0.12 + (secondOrderAvg || ukeireCount * 0.45) * 0.012);
    return Number(Math.min(0.36, Math.max(0.01, step1Rate * step2Rate * 0.55 * pressureDiscount)).toFixed(4));
  }

  // 3+ shanten
  const rough = Math.max(0.005, (ukeireCount / 140) * (remTurns / 18) * Math.pow(0.42, shanten - 2));
  return Number(Math.min(0.18, rough * pressureDiscount).toFixed(4));
}

function getUniqueDiscardCandidates(hand: readonly TileInstance[]): TileInstance[] {
  const map = new Map<string, TileInstance>();
  // Sort so normal 5 appears before red 5 when deduplicating, or keep both distinct keys
  for (const t of hand) {
    const key = tileKey(t);
    if (!map.has(key)) {
      map.set(key, t);
    }
  }
  return Array.from(map.values());
}

function evaluateCandidateDiscard(params: {
  discard: TileInstance;
  remainingHand: readonly TileInstance[];
  counts13: readonly number[];
  melds: readonly Meld[];
  baseShanten: number;
  state: TableState;
  remainingWall: readonly number[];
  computeSecondOrder: boolean;
  strategy?: StrategyConfig;
}): Omit<DiscardAnalysis, 'reasons'> & { rawReasons: string[]; yakuTags: string[]; hasYaku: boolean } {
  const {
    discard,
    remainingHand,
    counts13,
    melds,
    baseShanten,
    state,
    remainingWall,
    computeSecondOrder,
    strategy,
  } = params;
  const mult = getStrategyMultipliers(strategy);

  const meldCount = melds.length;
  const ukeire = calculateUkeire(counts13, meldCount, remainingWall);
  const shantenDelta = ukeire.shanten - baseShanten;

  let secondOrderAvg =
    ukeire.shanten === 1
      ? Math.min(6, Math.max(2, Number((ukeire.totalCount * 0.35).toFixed(1))))
      : ukeire.totalCount;
  let goodWaitRate = ukeire.shanten === 0 && ukeire.totalCount >= 5 ? 1 : 0;
  let ukeireTiles = ukeire.tiles;

  if (computeSecondOrder && ukeire.shanten <= 1) {
    const second = calculateSecondOrderUkeire(counts13, meldCount, remainingWall);
    secondOrderAvg = Number(second.secondOrderAvg.toFixed(1));
    goodWaitRate = Number(second.goodWaitRate.toFixed(3));
    ukeireTiles = second.enrichedTiles;
  }

  const isClosed = melds.every((m) => m.type === 'ankan');
  const scoreEst = estimateHandScore({
    counts: counts13,
    handTiles: remainingHand,
    melds,
    doraIndicators: state.doraIndicators,
    roundWind: state.roundWind,
    seatWind: state.heroWind,
    isClosed,
    assumeRiichi: isClosed && !state.heroIsRiichi ? true : state.heroIsRiichi,
    ukeireCount: ukeire.totalCount,
  });

  const opponentThreatCount = state.players.filter(
    (p) => p.seat !== state.heroSeat && (p.isRiichi || p.melds.length >= 2)
  ).length;

  const winProb = scoreEst.hasYaku
    ? estimateWinProbability({
        shanten: ukeire.shanten,
        ukeireCount: ukeire.totalCount,
        secondOrderAvg,
        goodWaitRate,
        remainingWallCount: state.remainingWallCount,
        isClosed,
        opponentThreatCount,
      })
    : 0;

  const rawSafety = evaluateTileSafety(discard.id, state, remainingWall);
  const scaledDealInLoss = Math.round(rawSafety.expectedDealInLoss * mult.defenseScale);
  const safety =
    mult.defenseScale === 1
      ? rawSafety
      : { ...rawSafety, expectedDealInLoss: scaledDealInLoss };

  // Tenpai ryukyoku bonus/penalty near end of wall
  const notenAdjust =
    ukeire.shanten === 0 && state.remainingWallCount <= 20
      ? 350
      : 0;

  let finalWinProb = scoreEst.hasYaku
    ? mult.speedScale === 1
      ? winProb
      : Number(Math.min(0.95, winProb * mult.speedScale).toFixed(4))
    : 0;
  let finalExpectedScore =
    mult.scoreScale === 1
      ? scoreEst.expectedScore
      : Math.round(scoreEst.expectedScore * mult.scoreScale);
  const expectedRiichiStickReserve =
    ukeire.shanten >= 1 && isClosed && !state.heroIsRiichi && scoreEst.hasYaku
      ? Math.round(finalWinProb * 450)
      : 0;
  let netEV = Math.round(
    finalWinProb * finalExpectedScore -
      scaledDealInLoss -
      expectedRiichiStickReserve +
      notenAdjust
  );
  let riichiDecision: RiichiDecision | undefined;

  if (
    ukeire.shanten === 0 &&
    isClosed &&
    !state.heroIsRiichi &&
    state.heroScore >= 1000 &&
    state.remainingWallCount >= 4 &&
    ukeire.totalCount > 0
  ) {
    const riichiWinProb = Number(
      Math.min(0.88, Math.max(0.05, winProb * 0.9 * mult.speedScale)).toFixed(4)
    );
    const riichiStickCost = Math.round(1000 * (1 - riichiWinProb));
    const lockInRisk = Math.round(
      (opponentThreatCount > 0 ? opponentThreatCount * 280 : 140) * mult.defenseScale
    );
    const riichiScaledScore = Math.round(scoreEst.expectedScore * mult.scoreScale);
    const riichiEV = Math.round(
      riichiWinProb * riichiScaledScore -
        scaledDealInLoss -
        riichiStickCost -
        lockInRisk +
        notenAdjust
    );

    const damaScoreEst = estimateHandScore({
      counts: counts13,
      handTiles: remainingHand,
      melds,
      doraIndicators: state.doraIndicators,
      roundWind: state.roundWind,
      seatWind: state.heroWind,
      isClosed,
      assumeRiichi: false,
      ukeireCount: ukeire.totalCount,
    });
    const damaHasYaku = Boolean(damaScoreEst.hasNonRiichiYaku);
    const damaWinProb = damaHasYaku
      ? Number(Math.min(0.92, winProb * 1.12 * mult.speedScale).toFixed(4))
      : Number(Math.min(0.45, Math.max(0.02, riichiWinProb * 0.42)).toFixed(4));
    const damaScaledScore = Math.round(damaScoreEst.expectedScore * mult.scoreScale);
    const damaEV = Math.round(
      damaWinProb * damaScaledScore - scaledDealInLoss + notenAdjust
    );

    const recommended: 'riichi' | 'dama' = riichiEV >= damaEV ? 'riichi' : 'dama';
    const evDiff = Math.abs(riichiEV - damaEV);
    const reason = !damaHasYaku
      ? '默听无荣和役，强烈建议立直'
      : recommended === 'riichi'
        ? '立直打点与里宝收益高于默听'
        : '默听已有高打点且和率更高，可先默听';

    riichiDecision = {
      riichiEV,
      damaEV,
      recommended,
      evDiff,
      damaHasYaku,
      riichiWinProb,
      damaWinProb,
      riichiScore: riichiScaledScore,
      damaScore: damaScaledScore,
      reason,
    };

    netEV = Math.max(riichiEV, damaEV);
    finalWinProb = recommended === 'riichi' ? riichiWinProb : damaWinProb;
    finalExpectedScore =
      recommended === 'riichi' ? riichiScaledScore : damaScaledScore;
  }

  return {
    discard,
    shanten: ukeire.shanten,
    shantenDelta,
    ukeireCount: ukeire.totalCount,
    ukeireTiles,
    secondOrderAvg,
    goodWaitRate,
    winProb: finalWinProb,
    expectedWinScore: finalExpectedScore,
    safety,
    netEV,
    riichiDecision,
    rawReasons: [],
    yakuTags: scoreEst.yakuTags,
    hasYaku: scoreEst.hasYaku,
  };
}

/**
 * Analyze all legal discards for hero's current 14-tile (or 3n+2) hand.
 */
export function analyzeDiscards(
  state: TableState,
  strategy?: StrategyConfig
): DiscardAnalysis[] {
  const hand = state.heroHand;
  if (hand.length === 0 || hand.length % 3 !== 2) return [];

  const melds = state.heroMelds;
  const meldCount = melds.length;
  const fullCounts = tilesToCounts(hand);
  const baseShanten = calculateShanten(fullCounts, meldCount).shanten;
  const remainingWall = buildRemainingWall(state);
  const candidates = getUniqueDiscardCandidates(hand);

  // First pass: quick 1st-order evaluation to find optimal shanten and top safety candidates
  const quickList: {
    discard: TileInstance;
    remainingHand: TileInstance[];
    counts13: number[];
    shanten: number;
    ukeireCount: number;
  }[] = [];

  let minAfterShanten = 99;
  for (const discard of candidates) {
    const idx = hand.findIndex(
      (t) => t.id === discard.id && Boolean(t.isRed) === Boolean(discard.isRed)
    );
    if (idx === -1) continue;
    const remainingHand = hand.filter((_, i) => i !== idx);
    const counts13 = tilesToCounts(remainingHand);
    const shanten = calculateShanten(counts13, meldCount).shanten;
    const ukeireCount = calculateUkeire(counts13, meldCount, remainingWall).totalCount;
    if (shanten < minAfterShanten) minAfterShanten = shanten;
    quickList.push({ discard, remainingHand, counts13, shanten, ukeireCount });
  }

  // Decide which candidates get full 2nd-order calculation (keep runtime < 30ms)
  const sortedByUkeire = [...quickList]
    .filter((q) => q.shanten === minAfterShanten)
    .sort((a, b) => b.ukeireCount - a.ukeireCount);
  const secondOrderKeys = new Set(
    sortedByUkeire.slice(0, 6).map((q) => tileKey(q.discard))
  );

  const evaluated = quickList.map((q) =>
    evaluateCandidateDiscard({
      discard: q.discard,
      remainingHand: q.remainingHand,
      counts13: q.counts13,
      melds,
      baseShanten,
      state,
      remainingWall,
      computeSecondOrder: secondOrderKeys.has(tileKey(q.discard)),
      strategy,
    })
  );

  const maxUkeire = Math.max(0, ...evaluated.map((e) => e.ukeireCount));
  const maxScore = Math.max(0, ...evaluated.map((e) => e.expectedWinScore));

  const results: DiscardAnalysis[] = evaluated.map((item) => {
    const reasons: string[] = [];
    if (item.shanten === 0) {
      reasons.push(item.ukeireCount >= 5 ? '良形听牌' : '听牌');
      if (item.riichiDecision) {
        reasons.push(item.riichiDecision.recommended === 'riichi' ? '推荐立直' : '可默听');
      }
    } else if (item.shantenDelta > 0) {
      reasons.push('退向听防守');
    }
    if (item.ukeireCount === maxUkeire && maxUkeire > 0 && item.shanten === minAfterShanten) {
      reasons.push('最大进张');
    }
    if (item.goodWaitRate >= 0.5 && item.shanten === 1) {
      reasons.push('高好形率');
    }
    if (item.safety.level === 'safe') {
      reasons.push(item.safety.tags[0] === '现物' ? '现物避铳' : '绝对安全');
    } else if (item.safety.level === 'high') {
      reasons.push('高危放铳风险');
    }
    if (item.expectedWinScore === maxScore && item.expectedWinScore >= 7700 && item.hasYaku) {
      reasons.push('高打点保留');
    }
    if (!item.hasYaku) {
      reasons.push('注意无役');
    }
    if (reasons.length === 0 && item.yakuTags.length > 0) {
      reasons.push(item.yakuTags[0]);
    }

    return {
      discard: item.discard,
      shanten: item.shanten,
      shantenDelta: item.shantenDelta,
      ukeireCount: item.ukeireCount,
      ukeireTiles: item.ukeireTiles,
      secondOrderAvg: item.secondOrderAvg,
      goodWaitRate: item.goodWaitRate,
      winProb: item.winProb,
      expectedWinScore: item.expectedWinScore,
      safety: item.safety,
      netEV: item.netEV,
      riichiDecision: item.riichiDecision,
      reasons: reasons.slice(0, 3),
    };
  });

  results.sort((a, b) => {
    if (b.netEV !== a.netEV) return b.netEV - a.netEV;
    if (a.shanten !== b.shanten) return a.shanten - b.shanten;
    return b.ukeireCount - a.ukeireCount;
  });

  return results;
}

function findChiCombinations(
  hand: readonly TileInstance[],
  calledTile: TileInstance
): [TileInstance, TileInstance][] {
  if (calledTile.id >= 27) return [];
  const suitBase = Math.floor(calledTile.id / 9) * 9;
  const num = (calledTile.id % 9) + 1;
  const patterns: [number, number][] = [];
  if (num >= 3) patterns.push([num - 2, num - 1]);
  if (num >= 2 && num <= 8) patterns.push([num - 1, num + 1]);
  if (num <= 7) patterns.push([num + 1, num + 2]);

  const combos: [TileInstance, TileInstance][] = [];
  const seenPairs = new Set<string>();

  const uniqueVariantsForId = (id: number): TileInstance[] => {
    const matches = hand.filter((t) => t.id === id);
    const out: TileInstance[] = [];
    const nonRed = matches.find((t) => !t.isRed);
    const red = matches.find((t) => Boolean(t.isRed));
    if (nonRed) out.push(nonRed);
    if (red) out.push(red);
    return out;
  };

  for (const [n1, n2] of patterns) {
    const id1 = suitBase + (n1 - 1);
    const id2 = suitBase + (n2 - 1);
    const v1 = uniqueVariantsForId(id1);
    const v2 = uniqueVariantsForId(id2);
    for (const t1 of v1) {
      for (const t2 of v2) {
        if (t1 === t2) continue;
        const pairKey = `${tileKey(t1)}+${tileKey(t2)}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          combos.push([t1, t2]);
        }
      }
    }
  }
  return combos;
}

function removeTilesFromHand(
  hand: readonly TileInstance[],
  toRemove: readonly TileInstance[]
): TileInstance[] {
  const result = [...hand];
  for (const rem of toRemove) {
    const idx = result.findIndex(
      (t) => t.id === rem.id && Boolean(t.isRed) === Boolean(rem.isRed)
    );
    if (idx !== -1) {
      result.splice(idx, 1);
    } else {
      const fallbackIdx = result.findIndex((t) => t.id === rem.id);
      if (fallbackIdx !== -1) result.splice(fallbackIdx, 1);
    }
  }
  return result;
}

/**
 * Analyze call options (pass vs chi / pon / daiminkan) when `state.pendingCall` is present.
 */
export function analyzeCalls(
  state: TableState,
  strategy?: StrategyConfig
): CallAnalysis[] {
  const pending = state.pendingCall;
  if (!pending) return [];

  const mult = getStrategyMultipliers(strategy);
  const remainingWall = buildRemainingWall(state);
  const counts13 = tilesToCounts(state.heroHand);
  const meldCount = state.heroMelds.length;
  const passUkeire = calculateUkeire(counts13, meldCount, remainingWall);
  const passSecond = calculateSecondOrderUkeire(counts13, meldCount, remainingWall);
  const isClosed = state.heroMelds.every((m) => m.type === 'ankan');

  const passScore = estimateHandScore({
    counts: counts13,
    handTiles: state.heroHand,
    melds: state.heroMelds,
    doraIndicators: state.doraIndicators,
    roundWind: state.roundWind,
    seatWind: state.heroWind,
    isClosed,
    assumeRiichi: isClosed,
    ukeireCount: passUkeire.totalCount,
  });

  const opponentThreatCount = state.players.filter(
    (p) => p.seat !== state.heroSeat && (p.isRiichi || p.melds.length >= 2)
  ).length;

  const passWinProb = passScore.hasYaku
    ? estimateWinProbability({
        shanten: passUkeire.shanten,
        ukeireCount: passUkeire.totalCount,
        secondOrderAvg: passSecond.secondOrderAvg,
        goodWaitRate: passSecond.goodWaitRate,
        remainingWallCount: state.remainingWallCount,
        isClosed,
        opponentThreatCount,
      })
    : 0;

  const passEffectiveScore = Math.round(passScore.expectedScore * mult.scoreScale);
  const passEffectiveProb = passScore.hasYaku
    ? Number(Math.min(0.95, passWinProb * mult.speedScale).toFixed(4))
    : 0;
  const passEV = Math.round(passEffectiveProb * passEffectiveScore);
  const results: CallAnalysis[] = [
    {
      action: 'pass',
      calledTile: pending.tile,
      shanten: passUkeire.shanten,
      ukeireCount: passUkeire.totalCount,
      winProb: passEffectiveProb,
      expectedWinScore: passEffectiveScore,
      netEV: passEV,
      evDiffVsPass: 0,
      reasons: isClosed ? ['门清保留立直权'] : ['跳过鸣牌'],
    },
  ];

  // Evaluate Pon
  if (pending.canPon) {
    const matching = state.heroHand.filter((t) => t.id === pending.tile.id);
    if (matching.length >= 2) {
      const consume = matching.slice(0, 2);
      const nextHand = removeTilesFromHand(state.heroHand, consume);
      const newMeld: Meld = {
        type: 'pon',
        tiles: [...consume, pending.tile],
        calledTile: pending.tile,
        fromSeat: pending.fromSeat,
      };
      const subState: TableState = {
        ...state,
        heroHand: nextHand,
        heroMelds: [...state.heroMelds, newMeld],
        pendingCall: undefined,
      };
      const subDiscards = analyzeDiscards(subState, strategy);
      if (subDiscards.length > 0) {
        const best = subDiscards[0];
        const callEv = best.netEV + mult.callBonus;
        results.push({
          action: 'pon',
          calledTile: pending.tile,
          consumeTiles: consume,
          bestDiscard: best.discard,
          shanten: best.shanten,
          ukeireCount: best.ukeireCount,
          winProb: best.winProb,
          expectedWinScore: best.expectedWinScore,
          netEV: callEv,
          evDiffVsPass: callEv - passEV,
          reasons: [
            `碰${formatTileZh(pending.tile)}切${formatTileZh(best.discard)}`,
            best.shanten < passUkeire.shanten ? '推进向听' : '加速副露',
          ],
        });
      }
    }
  }

  // Evaluate Chi
  if (pending.canChi) {
    const combos = findChiCombinations(state.heroHand, pending.tile);
    for (const consume of combos) {
      const nextHand = removeTilesFromHand(state.heroHand, consume);
      const newMeld: Meld = {
        type: 'chi',
        tiles: [...consume, pending.tile],
        calledTile: pending.tile,
        fromSeat: pending.fromSeat,
      };
      const subState: TableState = {
        ...state,
        heroHand: nextHand,
        heroMelds: [...state.heroMelds, newMeld],
        pendingCall: undefined,
      };
      const subDiscards = analyzeDiscards(subState, strategy);
      if (subDiscards.length > 0) {
        const best = subDiscards[0];
        const callEv = best.netEV + mult.callBonus;
        results.push({
          action: 'chi',
          calledTile: pending.tile,
          consumeTiles: consume,
          bestDiscard: best.discard,
          shanten: best.shanten,
          ukeireCount: best.ukeireCount,
          winProb: best.winProb,
          expectedWinScore: best.expectedWinScore,
          netEV: callEv,
          evDiffVsPass: callEv - passEV,
          reasons: [
            `用${formatTileZh(consume[0])}${formatTileZh(consume[1])}吃${formatTileZh(pending.tile)} · 切${formatTileZh(best.discard)}`,
            best.shanten < passUkeire.shanten ? '推进向听' : '调整手牌',
          ],
        });
      }
    }
  }

  // Evaluate Daiminkan
  if (pending.canKan) {
    const matching = state.heroHand.filter((t) => t.id === pending.tile.id);
    if (matching.length >= 3) {
      const consume = matching.slice(0, 3);
      const nextHand = removeTilesFromHand(state.heroHand, consume);
      const newMeld: Meld = {
        type: 'daiminkan',
        tiles: [...consume, pending.tile],
        calledTile: pending.tile,
        fromSeat: pending.fromSeat,
      };
      const nextCounts = tilesToCounts(nextHand);
      const nextUk = calculateUkeire(nextCounts, meldCount + 1, remainingWall);
      const scoreEst = estimateHandScore({
        counts: nextCounts,
        handTiles: nextHand,
        melds: [...state.heroMelds, newMeld],
        doraIndicators: state.doraIndicators,
        roundWind: state.roundWind,
        seatWind: state.heroWind,
        isClosed: false,
        assumeRiichi: false,
        ukeireCount: nextUk.totalCount,
      });
      const kanWinProb = scoreEst.hasYaku
        ? estimateWinProbability({
            shanten: nextUk.shanten,
            ukeireCount: nextUk.totalCount,
            secondOrderAvg: nextUk.totalCount,
            goodWaitRate: 0,
            remainingWallCount: state.remainingWallCount,
            isClosed: false,
            opponentThreatCount,
          })
        : 0;
      const kanEv = Math.round(kanWinProb * scoreEst.expectedScore * mult.scoreScale - 200);
      results.push({
        action: 'daiminkan',
        calledTile: pending.tile,
        consumeTiles: consume,
        shanten: nextUk.shanten,
        ukeireCount: nextUk.totalCount,
        winProb: kanWinProb,
        expectedWinScore: Math.round(scoreEst.expectedScore * mult.scoreScale),
        netEV: kanEv,
        evDiffVsPass: kanEv - passEV,
        reasons: [`大明杠${formatTileZh(pending.tile)}`, '增加新宝牌(注意他家收益)'],
      });
    }
  }

  // Verify no tile types unused
  void NUM_TILE_TYPES;
  results.sort((a, b) => b.netEV - a.netEV);
  return results;
}

/**
 * Unified turn analyzer returning discard & call recommendations with timing.
 */
export function analyzeTurn(
  state: TableState,
  strategy?: StrategyConfig
): TurnAnalysisResult {
  const start = performance.now();
  const counts = tilesToCounts(state.heroHand);
  const meldCount = state.heroMelds.length;
  const currentShanten = calculateShanten(counts, meldCount).shanten;
  const isDiscardTurn = !state.pendingCall && state.heroHand.length % 3 === 2;
  const discards = isDiscardTurn ? analyzeDiscards(state, strategy) : [];
  const calls = state.pendingCall ? analyzeCalls(state, strategy) : [];
  const waitingUkeire =
    !isDiscardTurn && !state.pendingCall && state.heroHand.length > 0
      ? (() => {
          const uk = calculateUkeire(counts, meldCount, buildRemainingWall(state));
          return { totalCount: uk.totalCount, tiles: uk.tiles };
        })()
      : undefined;
  const computeTimeMs = Number((performance.now() - start).toFixed(2));

  return {
    currentShanten,
    discards,
    calls,
    waitingUkeire,
    computeTimeMs,
    engineSource: 'math-ev',
  };
}

function resolveCallMortalScore(
  call: CallAnalysis,
  actionScores?: MortalActionScores
): number | undefined {
  if (!actionScores) return undefined;
  if (call.action === 'pass') return actionScores.pass;
  if (call.action === 'pon') return actionScores.pon;
  if (call.action === 'daiminkan') return actionScores.kan;
  if (call.action === 'chi' && call.consumeTiles && call.consumeTiles.length >= 2 && call.calledTile) {
    const cid = call.calledTile.id;
    const minC = Math.min(call.consumeTiles[0].id, call.consumeTiles[1].id);
    const maxC = Math.max(call.consumeTiles[0].id, call.consumeTiles[1].id);
    if (cid < minC) return actionScores.chiLow;
    if (cid > minC && cid < maxC) return actionScores.chiMid;
    if (cid > maxC) return actionScores.chiHigh;
  }
  return undefined;
}

/**
 * Merge external/ONNX Mortal policy scores & summary into a math-EV TurnAnalysisResult,
 * ranking candidates by configurable weighted score: Mortal% * mortalWeight + normalized Math EV * (1 - mortalWeight).
 */
export function mergeMortalScores(
  result: TurnAnalysisResult,
  scores: Record<string, number> | null,
  mortalSummary?: MortalSummary,
  callActionScores?: MortalActionScores,
  strategy?: StrategyConfig
): TurnAnalysisResult {
  if ((!scores || Object.keys(scores).length === 0) && !mortalSummary && !callActionScores) {
    return result;
  }

  const mult = getStrategyMultipliers(strategy);
  const mW = mult.mortalWeightRatio;
  const eW = 1 - mW;

  let updatedDiscards = result.discards;
  if (scores && result.discards.length > 0) {
    const evValues = result.discards.map((d) => d.netEV);
    const minEV = Math.min(...evValues);
    const maxEV = Math.max(...evValues);
    const evSpan = maxEV - minEV;

    updatedDiscards = result.discards.map((d) => {
      const redKey = `${d.discard.id}${d.discard.isRed ? 'r' : ''}`;
      const score = scores[redKey] ?? scores[String(d.discard.id)];
      if (score === undefined) return d;
      const evNorm = evSpan > 0 ? ((d.netEV - minEV) / evSpan) * 100 : 100;
      const blendedScore = Math.round(score * mW + evNorm * eW);
      const mortalRiichiProb =
        mortalSummary?.riichiDiscardProbs?.[redKey] ??
        mortalSummary?.riichiDiscardProbs?.[String(d.discard.id)];
      return {
        ...d,
        mortalScore: score,
        blendedScore,
        ...(mortalRiichiProb !== undefined ? { mortalRiichiProb } : {}),
      };
    });

    const hasAnyBlended = updatedDiscards.some((d) => d.blendedScore !== undefined);
    if (hasAnyBlended) {
      updatedDiscards = [...updatedDiscards].sort((a, b) => {
        const diff = (b.blendedScore ?? -1) - (a.blendedScore ?? -1);
        if (diff !== 0) return diff;
        const mDiff = (b.mortalScore ?? -1) - (a.mortalScore ?? -1);
        if (mDiff !== 0) return mDiff;
        return b.netEV - a.netEV;
      });
    }
  }

  let updatedCalls = result.calls;
  if (callActionScores && result.calls.length > 0) {
    const callEvs = result.calls.map((c) => c.netEV);
    const minCEV = Math.min(...callEvs);
    const maxCEV = Math.max(...callEvs);
    const cSpan = maxCEV - minCEV;

    updatedCalls = result.calls.map((c) => {
      const mScore = resolveCallMortalScore(c, callActionScores);
      if (mScore === undefined) return c;
      const evNorm = cSpan > 0 ? ((c.netEV - minCEV) / cSpan) * 100 : 100;
      const blendedScore = Math.round(mScore * mW + evNorm * eW);
      return { ...c, mortalScore: mScore, blendedScore };
    });

    if (updatedCalls.some((c) => c.blendedScore !== undefined)) {
      updatedCalls = [...updatedCalls].sort((a, b) => {
        const diff = (b.blendedScore ?? -1) - (a.blendedScore ?? -1);
        if (diff !== 0) return diff;
        const mDiff = (b.mortalScore ?? -1) - (a.mortalScore ?? -1);
        if (mDiff !== 0) return mDiff;
        return b.netEV - a.netEV;
      });
    }
  }

  return {
    ...result,
    engineSource: 'mortal+math-ev',
    mortalSummary: mortalSummary ?? result.mortalSummary,
    discards: updatedDiscards,
    calls: updatedCalls,
  };
}

