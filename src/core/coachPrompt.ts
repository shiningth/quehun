import type {
  ActualAction,
  ChatMessage,
  DiscardAnalysis,
  ParsedReplay,
  StrategyConfig,
  TableState,
  TurnAnalysisResult,
} from '../shared/types';
import { formatMpsz, formatTileZh } from './tiles';

const RANK_NAME_ZH = {
  bronze_silver: '铜/银之间（偏进攻）',
  gold: '金之间（攻守均衡）',
  jade_throne: '玉/王座之间（高段防铳）',
} as const;

const STYLE_NAME_ZH = {
  balanced: '均衡',
  avoid4th: '避四保位',
  bigHand: '追分做大牌',
  speed: '速攻鸣牌',
} as const;

const WIND_ZH = ['东', '南', '西', '北'] as const;

function formatActionZh(action?: ActualAction): string {
  if (!action) return '未指定（沙盒实时局面）';
  switch (action.type) {
    case 'dahai':
      return `切 ${formatTileZh(action.tile)}${action.isTsumogiri ? '（摸切）' : ''}`;
    case 'reach':
      return `立直并切 ${formatTileZh(action.tile)}`;
    case 'chi':
      return `吃 ${formatTileZh(action.tile)}`;
    case 'pon':
      return `碰 ${formatTileZh(action.tile)}`;
    case 'daiminkan':
      return `大明杠 ${formatTileZh(action.tile)}`;
    case 'pass':
      return '过（不鸣牌）';
    case 'tsumo_hora':
      return '自摸和牌';
    case 'ankan':
      return '暗杠';
    case 'kakan':
      return `加杠 ${formatTileZh(action.tile)}`;
  }
}

function summarizeTableState(state: TableState): string {
  const doraStr =
    state.doraIndicators.length > 0
      ? state.doraIndicators.map((d) => formatTileZh(d)).join('、')
      : '无';

  const meldsStr =
    state.heroMelds.length > 0
      ? state.heroMelds
          .map((m) => `${m.type}(${m.tiles.map((t) => formatTileZh(t)).join('')})`)
          .join('，')
      : '门清无副露';

  const opponentsLines = state.players
    .filter((p) => p.seat !== state.heroSeat)
    .map((p) => {
      const river =
        p.discards.length > 0
          ? p.discards.map((d) => formatTileZh(d.tile)).join(' ')
          : '暂无';
      const oppMelds =
        p.melds.length > 0
          ? ` | 副露:${p.melds.map((m) => m.tiles.map((t) => formatTileZh(t)).join('')).join('/')}`
          : '';
      return `- ${p.name ?? `座${p.seat + 1}`}(${WIND_ZH[p.wind]}家, ${p.score}点)${p.isRiichi ? '【已立直】' : ''}${oppMelds} | 牌河: ${river}`;
    });

  return [
    `场况: ${WIND_ZH[state.roundWind]}${state.kyoku}局 ${state.honba}本场 | 第${state.turn}巡 | 余山${state.remainingWallCount}枚 | 自家${WIND_ZH[state.heroWind]}家(${state.heroScore}点)`,
    `宝牌指示牌: ${doraStr}`,
    `自家手牌: ${formatMpsz(state.heroHand)} (${state.heroHand.map((t) => formatTileZh(t)).join(' ')}) | ${meldsStr}`,
    `他家动态:\n${opponentsLines.join('\n')}`,
  ].join('\n');
}

function summarizeDiscards(discards: readonly DiscardAnalysis[], limit = 5): string {
  if (discards.length === 0) return '（无切牌候选）';
  return discards
    .slice(0, limit)
    .map((d, idx) => {
      const shantenStr = d.shanten <= -1 ? '和牌' : d.shanten === 0 ? '听牌' : `${d.shanten}向听`;
      const ukeireList = d.ukeireTiles
        .slice(0, 8)
        .map((u) => `${formatTileZh(u.tileId)}×${u.remaining}`)
        .join('、');
      const riichiNote = d.riichiDecision
        ? ` | 立直EV=${d.riichiDecision.riichiEV >= 0 ? `+${d.riichiDecision.riichiEV}` : d.riichiDecision.riichiEV} vs 默听EV=${d.riichiDecision.damaEV >= 0 ? `+${d.riichiDecision.damaEV}` : d.riichiDecision.damaEV}(${d.riichiDecision.recommended === 'riichi' ? '建议立直' : '建议默听'})`
        : '';
      const mortalNote =
        d.mortalScore !== undefined
          ? ` | Mortal=${d.mortalScore}%${d.blendedScore !== undefined ? ` | 综合加权=${d.blendedScore}` : ''}`
          : '';
      return [
        `${idx + 1}. 切 ${formatTileZh(d.discard)} | NetEV=${d.netEV >= 0 ? `+${d.netEV}` : d.netEV}${riichiNote}${mortalNote} | ${shantenStr} | 一阶进张=${d.ukeireCount}枚(${ukeireList || '无'})`,
        `   二阶均进=${d.secondOrderAvg} | 好形率=${(d.goodWaitRate * 100).toFixed(0)}% | 和率=${(d.winProb * 100).toFixed(1)}% | 期望打点=${d.expectedWinScore}`,
        `   安全=${d.safety.level}(放铳率=${(d.safety.dealInRate * 100).toFixed(1)}%, 期望失分=-${d.safety.expectedDealInLoss}, 依据:${d.safety.tags.join('/')}) | 理由:${d.reasons.join('、')}`,
      ].join('\n');
    })
    .join('\n');
}

export function makeTurnCacheKey(params: {
  state: TableState;
  roundLabel?: string;
  focusDiscard?: DiscardAnalysis;
  actualAction?: ActualAction;
  model: string;
  strategy?: StrategyConfig;
  engineSource?: TurnAnalysisResult['engineSource'];
}): string {
  const { state, roundLabel, focusDiscard, actualAction, model, strategy, engineSource } = params;
  const handKey = formatMpsz(state.heroHand);
  const doraKey = formatMpsz(state.doraIndicators);
  const riichiKey = state.players.map((p) => (p.isRiichi ? '1' : '0')).join('');
  const focusKey = focusDiscard ? formatTileZh(focusDiscard.discard) : 'all';
  const actualKey = actualAction ? formatActionZh(actualAction) : 'sandbox';
  const stratKey = strategy
    ? `${strategy.rankTier}-${strategy.playStyle}-${strategy.mortalWeight}`
    : 'default';
  const engKey = engineSource ?? 'math-ev';
  return `turn:${model}:${roundLabel ?? ''}:t${state.turn}:w${state.remainingWallCount}:${handKey}:d${doraKey}:r${riichiKey}:f${focusKey}:a${actualKey}:s${stratKey}:e${engKey}`;
}

export function makeMatchSummaryCacheKey(
  replay: ParsedReplay,
  model: string,
  strategy?: StrategyConfig
): string {
  const roundSig = replay.rounds.map((r) => `${r.roundLabel}(${r.frames.length})`).join('|');
  const stratKey = strategy
    ? `${strategy.rankTier}-${strategy.playStyle}-${strategy.mortalWeight}`
    : 'default';
  return `summary:${model}:${replay.totalDecisions}:${replay.blunderCount}:${roundSig}:s${stratKey}`;
}

export function buildSystemCoachPrompt(strategy?: StrategyConfig): string {
  const mortalWeight = strategy?.mortalWeight ?? 70;
  const evWeight = 100 - mortalWeight;
  return [
    '你是一名专业且表达简洁的日本四人立直麻将（雀魂规则）教练。',
    '你的职责是根据工具算出的精确牌效、向听数、进张明细、期望打点、放铳率与攻防净期望（Net EV），向玩家讲解最优决策。',
    '严格要求：',
    '1. 一切向听数、进张枚数、和率、打点、放铳率与 Net EV 数值必须严格以输入数据为准，严禁自行编造或重算冲突数字。',
    '2. 语言干练、直接、适合实战学习，避免空泛客套。',
    '3. 若存在他家立直或高危副露，重点说明攻防平衡（为何要弃和切现物，或为何高打点良形值得一搏）。',
    `4. 当 Mortal 模型概率与本地数学 EV 出现分歧时，综合排序以当前设置 Mortal (${mortalWeight}%) + 数学 EV (${evWeight}%) 为准，大局攻守与实战细腻直觉优先参考 Mortal，同时结合数学 EV 讲清进张/打点权衡。`,
  ].join('\n');
}

export function buildTurnCoachMessages(params: {
  state: TableState;
  analysis: TurnAnalysisResult;
  roundLabel?: string;
  actualAction?: ActualAction;
  focusDiscard?: DiscardAnalysis;
  strategy?: StrategyConfig;
}): ChatMessage[] {
  const { state, analysis, roundLabel, actualAction, focusDiscard, strategy } = params;
  const strategyLine = strategy
    ? `\n当前策略权重：${RANK_NAME_ZH[strategy.rankTier]} · ${STYLE_NAME_ZH[strategy.playStyle]} · Mortal权重=${strategy.mortalWeight}% / 数学EV=${100 - strategy.mortalWeight}%`
    : '';
  const shantenText =
    analysis.currentShanten <= -1
      ? '已和牌'
      : analysis.currentShanten === 0
        ? '听牌'
        : `${analysis.currentShanten}向听`;

  const callsBlock =
    analysis.calls.length > 0
      ? `\n鸣牌对比建议:\n${analysis.calls
          .map(
            (c, i) =>
              `${i + 1}. ${c.action} | NetEV=${c.netEV} (较过 ${c.evDiffVsPass >= 0 ? `+${c.evDiffVsPass}` : c.evDiffVsPass}) | ${c.reasons.join('、')}`
          )
          .join('\n')}`
      : '';

  const focusLine = focusDiscard
    ? `\n玩家当前重点想了解的候选切牌：切 ${formatTileZh(focusDiscard.discard)}（NetEV=${focusDiscard.netEV}，放铳率=${(focusDiscard.safety.dealInRate * 100).toFixed(1)}%）。请将它与第 1 推荐切牌做重点对比。`
    : '';

  const userContent = [
    `【${roundLabel ?? '当前局面'}】当前手牌状态：${shantenText}`,
    summarizeTableState(state),
    `玩家实战选择：${formatActionZh(actualAction)}${strategyLine}`,
    `\n本地攻防 EV 引擎 Top 5 切牌排序：\n${summarizeDiscards(analysis.discards, 5)}${callsBlock}${focusLine}`,
    '\n请按以下 4 个小节输出讲解（总字数控制在 280~450 字以内）：',
    '### 1. 核心结论',
    '### 2. 牌效与打点对比',
    '### 3. 攻防与安全度解析',
    '### 4. 实战记忆要点（1~2句口诀或规律）',
  ].join('\n');

  return [
    { role: 'system', content: buildSystemCoachPrompt(strategy) },
    { role: 'user', content: userContent },
  ];
}

export function buildMatchSummaryMessages(
  replay: ParsedReplay,
  strategy?: StrategyConfig
): ChatMessage[] {
  const allFrames = replay.rounds.flatMap((r) => r.frames);
  const totalEvLoss = allFrames.reduce((sum, f) => sum + f.evLoss, 0);
  const avgEvLoss = allFrames.length > 0 ? Math.round(totalEvLoss / allFrames.length) : 0;
  const exactMatchCount = allFrames.filter((f) => f.evLoss === 0).length;
  const matchRate =
    allFrames.length > 0 ? ((exactMatchCount / allFrames.length) * 100).toFixed(1) : '0.0';

  const topMistakes = [...allFrames]
    .filter((f) => f.evLoss > 0)
    .sort((a, b) => b.evLoss - a.evLoss)
    .slice(0, 5);

  const mistakesBlock =
    topMistakes.length === 0
      ? '本局未检测到明显 EV 损失恶手，整体打法与 EV 最优解高度一致。'
      : topMistakes
          .map((f, idx) => {
            const best = f.analysis.discards[0];
            const bestStr = best ? `切 ${formatTileZh(best.discard)}(EV=${best.netEV})` : '无';
            const oppRiichi = f.state.players.some(
              (p) => p.seat !== f.state.heroSeat && p.isRiichi
            );
            return [
              `${idx + 1}. [${f.roundLabel} 第${f.turn}巡] 实战：${formatActionZh(f.actualAction)} vs 最优：${bestStr} | EV损失=-${f.evLoss}${oppRiichi ? '（他家立直中）' : ''}`,
              `   手牌=${formatMpsz(f.state.heroHand)} | 推荐理由=${best?.reasons.join('、') ?? '-'}`,
            ].join('\n');
          })
          .join('\n');

  const userContent = [
    `请为以下雀魂四麻对局生成赛后复盘总结报告：`,
    `- 总评估决策巡数：${replay.totalDecisions} 巡`,
    `- 首选一致率：${matchRate}%（${exactMatchCount}/${replay.totalDecisions}）`,
    `- 疑似恶手数：${replay.blunderCount} 处 | 累计 EV 损失：${totalEvLoss} | 巡均 EV 损失：${avgEvLoss}`,
    `\n【Top ${topMistakes.length} 关键失误巡】\n${mistakesBlock}`,
    '\n请按以下结构输出简洁有力的中文总结（350~550 字）：',
    '### 1. 本局整体评价（牌效 vs 攻防倾向）',
    '### 2. 关键恶手复盘点评',
    '### 3. 接下来最值得优先改进的 3 条训练建议',
  ].join('\n');

  return [
    { role: 'system', content: buildSystemCoachPrompt(strategy) },
    { role: 'user', content: userContent },
  ];
}
