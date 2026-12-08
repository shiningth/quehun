import { mjaiTileToInstance, type MjaiEvent } from '../shared/mjai';
import type {
  ActualAction,
  Meld,
  OpponentState,
  ParsedReplay,
  ParsedRound,
  SeatWind,
  StrategyConfig,
  TableState,
  TileInstance,
} from '../shared/types';
import { analyzeTurn } from './ev';
import { sortTiles, tilesEqual } from './tiles';

const WIND_LABEL = ['东', '南', '西', '北'] as const;

function parseEvents(rawText: string): MjaiEvent[] {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('牌谱内容为空');
  }
  if (trimmed.startsWith('[')) {
    const arr = JSON.parse(trimmed);
    if (!Array.isArray(arr)) throw new Error('JSON 牌谱必须是事件数组');
    return arr as MjaiEvent[];
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return lines.map((line, idx) => {
    try {
      return JSON.parse(line) as MjaiEvent;
    } catch {
      throw new Error(`第 ${idx + 1} 行 JSON 解析失败`);
    }
  });
}

function removeOneTile(hand: TileInstance[], target: TileInstance): void {
  let idx = hand.findIndex((t) => tilesEqual(t, target));
  if (idx === -1) {
    idx = hand.findIndex((t) => t.id === target.id);
  }
  if (idx !== -1) {
    hand.splice(idx, 1);
  }
}

function cloneTableState(
  roundWind: SeatWind,
  kyoku: number,
  honba: number,
  kyotaku: number,
  doraIndicators: TileInstance[],
  remainingWallCount: number,
  turn: number,
  heroSeat: number,
  oya: number,
  hands: TileInstance[][],
  melds: Meld[][],
  discards: OpponentState['discards'][],
  scores: number[],
  riichiFlags: boolean[],
  riichiTurns: (number | undefined)[],
  playerNames: string[]
): TableState {
  const players: OpponentState[] = [0, 1, 2, 3].map((seat) => ({
    seat,
    name: playerNames[seat] ?? `玩家${seat + 1}`,
    wind: ((seat - oya + 4) % 4) as SeatWind,
    score: scores[seat] ?? 25000,
    discards: discards[seat].map((d) => ({ ...d, tile: { ...d.tile } })),
    melds: melds[seat].map((m) => ({ ...m, tiles: m.tiles.map((t) => ({ ...t })) })),
    isRiichi: riichiFlags[seat],
    riichiTurn: riichiTurns[seat],
  }));

  return {
    roundWind,
    kyoku,
    honba,
    kyotaku,
    doraIndicators: doraIndicators.map((t) => ({ ...t })),
    remainingWallCount,
    turn,
    heroSeat,
    heroWind: ((heroSeat - oya + 4) % 4) as SeatWind,
    heroScore: scores[heroSeat] ?? 25000,
    heroHand: sortTiles(hands[heroSeat]),
    heroMelds: melds[heroSeat].map((m) => ({ ...m, tiles: m.tiles.map((t) => ({ ...t })) })),
    heroIsRiichi: riichiFlags[heroSeat],
    players,
  };
}

/**
 * Parse standard mjai JSONL or JSON array replay and evaluate hero's decisions.
 */
export function parseMjaiReplay(
  rawText: string,
  heroSeat = 0,
  blunderThresholdEV = 450,
  strategy?: StrategyConfig
): ParsedReplay {
  const events = parseEvents(rawText);
  let playerNames = ['自家(东)', '下家(南)', '对家(西)', '上家(北)'];

  const rounds: ParsedRound[] = [];
  let currentRound: ParsedRound | null = null;

  let roundWind: SeatWind = 0;
  let kyoku = 1;
  let honba = 0;
  let kyotaku = 0;
  let oya = 0;
  let scores = [25000, 25000, 25000, 25000];
  let doraIndicators: TileInstance[] = [];
  let hands: TileInstance[][] = [[], [], [], []];
  let melds: Meld[][] = [[], [], [], []];
  let discards: OpponentState['discards'][] = [[], [], [], []];
  let riichiFlags = [false, false, false, false];
  let riichiDeclaredPending = [false, false, false, false];
  let riichiTurns: (number | undefined)[] = [undefined, undefined, undefined, undefined];
  let remainingWallCount = 70;
  let heroTurn = 0;
  let pendingHeroState: TableState | null = null;
  let pendingIsReach = false;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    switch (ev.type) {
      case 'start_game': {
        if (ev.names && ev.names.length === 4) {
          playerNames = [...ev.names];
        }
        break;
      }
      case 'start_kyoku': {
        const scoresArr = ev.scores as readonly number[];
        const tehaisArr = ev.tehais as readonly string[][];
        if (
          scoresArr.length === 3 ||
          tehaisArr.length === 3 ||
          (tehaisArr[3]?.length ?? 0) === 0
        ) {
          throw new Error('检测到三麻牌谱：本工具仅支持四人麻将（四麻）牌谱复盘');
        }
        roundWind = ev.bakaze === 'S' ? 1 : ev.bakaze === 'W' ? 2 : ev.bakaze === 'N' ? 3 : 0;
        kyoku = ev.kyoku;
        honba = ev.honba ?? 0;
        kyotaku = ev.kyotaku ?? 0;
        oya = ev.oya ?? 0;
        scores = [...ev.scores];
        doraIndicators = [mjaiTileToInstance(ev.dora_marker)];
        hands = ev.tehais.map((arr) =>
          arr.filter((s) => s !== '?').map((s) => mjaiTileToInstance(s))
        );
        melds = [[], [], [], []];
        discards = [[], [], [], []];
        riichiFlags = [false, false, false, false];
        riichiDeclaredPending = [false, false, false, false];
        riichiTurns = [undefined, undefined, undefined, undefined];
        remainingWallCount = 70;
        heroTurn = 0;
        pendingHeroState = null;
        pendingIsReach = false;

        const roundLabel = `${WIND_LABEL[roundWind]}${kyoku}局${honba > 0 ? ` ${honba}本场` : ''}`;
        currentRound = {
          roundIndex: rounds.length,
          roundLabel,
          frames: [],
        };
        rounds.push(currentRound);
        break;
      }
      case 'tsumo': {
        remainingWallCount = Math.max(0, remainingWallCount - 1);
        if (ev.pai !== '?') {
          hands[ev.actor].push(mjaiTileToInstance(ev.pai));
        }
        if (ev.actor === heroSeat) {
          heroTurn++;
          if (!riichiFlags[heroSeat]) {
            pendingHeroState = cloneTableState(
              roundWind,
              kyoku,
              honba,
              kyotaku,
              doraIndicators,
              remainingWallCount,
              heroTurn,
              heroSeat,
              oya,
              hands,
              melds,
              discards,
              scores,
              riichiFlags,
              riichiTurns,
              playerNames
            );
            pendingIsReach = false;
          }
        }
        break;
      }
      case 'reach': {
        riichiDeclaredPending[ev.actor] = true;
        if (ev.actor === heroSeat) {
          pendingIsReach = true;
        }
        break;
      }
      case 'reach_accepted': {
        riichiFlags[ev.actor] = true;
        riichiTurns[ev.actor] = Math.max(1, discards[ev.actor].length);
        scores[ev.actor] -= 1000;
        kyotaku += 1;
        break;
      }
      case 'dahai': {
        const tile = mjaiTileToInstance(ev.pai);
        if (ev.actor === heroSeat && pendingHeroState && currentRound) {
          const analysis = analyzeTurn(pendingHeroState, strategy);
          const actualAction: ActualAction = pendingIsReach
            ? { type: 'reach', tile }
            : { type: 'dahai', tile, isTsumogiri: ev.tsumogiri };
          const bestEV = analysis.discards[0]?.netEV ?? 0;
          const actualMatch =
            analysis.discards.find((d) => tilesEqual(d.discard, tile)) ??
            analysis.discards.find((d) => d.discard.id === tile.id);
          const actualEV = actualMatch?.netEV ?? bestEV;
          const evLoss = Math.max(0, bestEV - actualEV);

          currentRound.frames.push({
            id: `r${currentRound.roundIndex}-t${pendingHeroState.turn}-${currentRound.frames.length}`,
            roundIndex: currentRound.roundIndex,
            roundLabel: currentRound.roundLabel,
            turn: pendingHeroState.turn,
            actorSeat: heroSeat,
            decisionKind: 'discard',
            state: pendingHeroState,
            actualAction,
            analysis,
            evLoss,
            isBlunder: evLoss >= blunderThresholdEV,
          });
          pendingHeroState = null;
          pendingIsReach = false;
        }

        if (hands[ev.actor].length > 0) {
          removeOneTile(hands[ev.actor], tile);
        }
        discards[ev.actor].push({
          tile,
          isTsumogiri: ev.tsumogiri,
          isRiichiDeclare: riichiDeclaredPending[ev.actor],
        });
        riichiDeclaredPending[ev.actor] = false;
        break;
      }
      case 'chi':
      case 'pon': {
        const called = mjaiTileToInstance(ev.pai);
        const targetDiscards = discards[ev.target];
        if (targetDiscards && targetDiscards.length > 0) {
          const lastDiscard = targetDiscards[targetDiscards.length - 1];
          if (lastDiscard.tile.id === called.id && lastDiscard.calledBy === undefined) {
            lastDiscard.calledBy = ev.actor;
          }
        }
        const consumed = ev.consumed.map((s) => mjaiTileToInstance(s));
        for (const c of consumed) {
          if (hands[ev.actor].length > 0) removeOneTile(hands[ev.actor], c);
        }
        melds[ev.actor].push({
          type: ev.type,
          tiles: [...consumed, called],
          calledTile: called,
          fromSeat: ev.target,
        });
        if (ev.actor === heroSeat) {
          heroTurn++;
          pendingHeroState = cloneTableState(
            roundWind,
            kyoku,
            honba,
            kyotaku,
            doraIndicators,
            remainingWallCount,
            heroTurn,
            heroSeat,
            oya,
            hands,
            melds,
            discards,
            scores,
            riichiFlags,
            riichiTurns,
            playerNames
          );
        }
        break;
      }
      case 'daiminkan': {
        const called = mjaiTileToInstance(ev.pai);
        const targetDiscards = discards[ev.target];
        if (targetDiscards && targetDiscards.length > 0) {
          const lastDiscard = targetDiscards[targetDiscards.length - 1];
          if (lastDiscard.tile.id === called.id && lastDiscard.calledBy === undefined) {
            lastDiscard.calledBy = ev.actor;
          }
        }
        const consumed = ev.consumed.map((s) => mjaiTileToInstance(s));
        for (const c of consumed) {
          if (hands[ev.actor].length > 0) removeOneTile(hands[ev.actor], c);
        }
        melds[ev.actor].push({
          type: 'daiminkan',
          tiles: [...consumed, called],
          calledTile: called,
          fromSeat: ev.target,
        });
        break;
      }
      case 'ankan': {
        const consumed = ev.consumed.map((s) => mjaiTileToInstance(s));
        for (const c of consumed) {
          if (hands[ev.actor].length > 0) removeOneTile(hands[ev.actor], c);
        }
        melds[ev.actor].push({
          type: 'ankan',
          tiles: consumed,
        });
        break;
      }
      case 'kakan': {
        const tile = mjaiTileToInstance(ev.pai);
        if (hands[ev.actor].length > 0) removeOneTile(hands[ev.actor], tile);
        const targetMeld = melds[ev.actor].find(
          (m) => m.type === 'pon' && m.tiles.some((t) => t.id === tile.id)
        );
        if (targetMeld) {
          targetMeld.type = 'kakan';
          targetMeld.tiles.push(tile);
        }
        break;
      }
      case 'dora': {
        doraIndicators.push(mjaiTileToInstance(ev.dora_marker));
        break;
      }
      default:
        break;
    }
  }

  let totalDecisions = 0;
  let blunderCount = 0;
  for (const r of rounds) {
    totalDecisions += r.frames.length;
    blunderCount += r.frames.filter((f) => f.isBlunder).length;
  }

  return {
    playerNames,
    heroSeat,
    rounds,
    totalDecisions,
    blunderCount,
  };
}
