import { instanceToMjaiTile, mjaiTileToInstance, type MjaiEvent } from '../shared/mjai';
import type {
  LiveSessionSnapshot,
  Meld,
  MortalSummary,
  OpponentState,
  RoomCategory,
  RoomSafetyPolicy,
  SeatWind,
  StrategyConfig,
  TableState,
  TileInstance,
  TurnAnalysisResult,
} from '../shared/types';
import { analyzeTurn, mergeMortalScores } from './ev';
import type { DecodedAction, DecodedLiqiMessage } from './liqiDecoder';
import type { MortalActionScores } from './mortalObs';
import { sortTiles, tilesEqual } from './tiles';

const WIND_LABEL = ['东', '南', '西', '北'] as const;
const WIND_MJAI = ['E', 'S', 'W', 'N'] as const;
const HONOR_MJAI = ['E', 'S', 'W', 'N', 'P', 'F', 'C'] as const;

/**
 * Convert Majsoul tile string (e.g. '0m', '5p', '1z') to standard mjai string ('5mr', '5p', 'E').
 */
export function liqiTileToMjai(tile: string): string {
  const t = tile.trim();
  if (!t || t.length < 2) return '?';
  const num = Number(t[0]);
  const suit = t[1];
  if (suit === 'z') {
    if (num >= 1 && num <= 7) return HONOR_MJAI[num - 1];
    return '?';
  }
  if (suit === 'm' || suit === 'p' || suit === 's') {
    if (num === 0) return `5${suit}r`;
    if (num >= 1 && num <= 9) return `${num}${suit}`;
  }
  return '?';
}

export function detectRoomCategory(
  config?: { category?: number; mode?: { mode?: number; ai?: boolean }; meta?: { contest_uid?: number } },
  isReplay = false
): RoomCategory {
  if (isReplay) return 'replay';
  if (!config) return 'unknown';
  if (config.mode?.ai) return 'ai';
  if (config.category === 2) return 'ranked';
  if (config.category === 1 || config.category === 3 || (config.meta?.contest_uid ?? 0) > 0) {
    return 'friend';
  }
  if (config.category === 4) return 'ai';
  return 'unknown';
}

export function isAllowedBySafetyPolicy(
  category: RoomCategory,
  policy: RoomSafetyPolicy
): boolean {
  switch (category) {
    case 'replay':
      return policy.enableInReplay;
    case 'ai':
      return policy.enableInAiMatch;
    case 'friend':
      return policy.enableInFriendMatch;
    case 'ranked':
      return policy.enableInRankedMatch;
    case 'unknown':
    default:
      // Fail-closed when ranked assistance is disabled so unidentified/mid-game rooms cannot bypass the ranked block
      return policy.enableInRankedMatch;
  }
}

function removeOneTile(hand: TileInstance[], target: TileInstance): void {
  let idx = hand.findIndex((t) => tilesEqual(t, target));
  if (idx === -1) idx = hand.findIndex((t) => t.id === target.id);
  if (idx !== -1) hand.splice(idx, 1);
}

function safeMjaiTileToInstance(pai: string): TileInstance | null {
  if (!pai || pai === '?') return null;
  try {
    return mjaiTileToInstance(pai);
  } catch {
    return null;
  }
}

/**
 * Stateful converter from decoded Majsoul messages/actions to standard mjai events & live TableState.
 */
export class LiqiToMjaiConverter {
  private roomCategory: RoomCategory = 'unknown';
  private heroSeat = 0;
  private heroSeatConfirmed = false;
  private heroAccountId = 0;
  private playerNames = ['玩家1', '玩家2', '玩家3', '玩家4'];
  private mjaiHistory: MjaiEvent[] = [];
  private eventsProcessed = 0;
  private source: 'live-proxy' | 'simulated' | 'none' = 'none';

  // Current round state
  private isLiveMode = false;
  private roundActive = false;
  private roundWind: SeatWind = 0;
  private kyoku = 1;
  private honba = 0;
  private kyotaku = 0;
  private oya = 0;
  private roundLabel = '等待开局';
  private scores = [25000, 25000, 25000, 25000];
  private doraIndicators: TileInstance[] = [];
  private hands: TileInstance[][] = [[], [], [], []];
  private melds: Meld[][] = [[], [], [], []];
  private discards: OpponentState['discards'][] = [[], [], [], []];
  private riichiFlags = [false, false, false, false];
  private riichiTurns: (number | undefined)[] = [undefined, undefined, undefined, undefined];
  private remainingWallCount = 70;
  private heroTurn = 0;
  private awaitingHeroDiscard = false;
  private pendingCall: TableState['pendingCall'] = undefined;
  private lastAnalysis: TurnAnalysisResult | null = null;
  private lastMortalScores: Record<string, number> | null = null;
  private lastMortalSummary: MortalSummary | undefined = undefined;
  private lastMortalCallScores: MortalActionScores | undefined = undefined;
  private lastStrategySignature = '';

  public reset(source: 'live-proxy' | 'simulated' | 'none' = 'none'): void {
    this.roomCategory = 'unknown';
    this.heroSeat = 0;
    this.heroSeatConfirmed = false;
    this.heroAccountId = 0;
    this.playerNames = ['玩家1', '玩家2', '玩家3', '玩家4'];
    this.mjaiHistory = [];
    this.eventsProcessed = 0;
    this.source = source;
    this.isLiveMode = false;
    this.roundActive = false;
    this.roundWind = 0;
    this.kyoku = 1;
    this.honba = 0;
    this.kyotaku = 0;
    this.oya = 0;
    this.roundLabel = '等待开局';
    this.scores = [25000, 25000, 25000, 25000];
    this.doraIndicators = [];
    this.hands = [[], [], [], []];
    this.melds = [[], [], [], []];
    this.discards = [[], [], [], []];
    this.riichiFlags = [false, false, false, false];
    this.riichiTurns = [undefined, undefined, undefined, undefined];
    this.remainingWallCount = 70;
    this.heroTurn = 0;
    this.lastAnalysis = null;
    this.lastMortalScores = null;
    this.lastMortalSummary = undefined;
    this.lastMortalCallScores = undefined;
    this.lastStrategySignature = '';
    this.pendingCall = undefined;
    this.awaitingHeroDiscard = false;
  }

  private clearTurnMortalCache(): void {
    this.lastMortalScores = null;
    this.lastMortalSummary = undefined;
    this.lastMortalCallScores = undefined;
  }

  private reassignHeroSeat(newSeat: number): void {
    if (newSeat < 0 || newSeat > 3 || newSeat === this.heroSeat) return;
    const prevSeat = this.heroSeat;
    if (this.hands[newSeat].length === 0 && this.hands[prevSeat].length >= 10) {
      this.hands[newSeat] = this.hands[prevSeat];
      this.hands[prevSeat] = [];
      for (const hEv of this.mjaiHistory) {
        if (hEv.type === 'start_kyoku') {
          const oldHand = hEv.tehais[prevSeat];
          hEv.tehais[prevSeat] = hEv.tehais[newSeat];
          hEv.tehais[newSeat] = oldHand;
        }
      }
    }
    this.heroSeat = newSeat;
  }

  public getDebugSummary(): string {
    return `seat=${this.heroSeat}(${this.heroSeatConfirmed ? 'ok' : '?'}) hand=${this.hands[this.heroSeat]?.length ?? 0} call=${this.pendingCall ? '1' : '0'} waitCut=${this.awaitingHeroDiscard ? '1' : '0'}`;
  }

  public setMortalScores(
    scores: Record<string, number> | null,
    summary?: MortalSummary,
    callScores?: MortalActionScores
  ): void {
    this.lastMortalScores = scores;
    this.lastMortalSummary = summary;
    this.lastMortalCallScores = callScores;
  }

  public getMjaiHistory(): MjaiEvent[] {
    return [...this.mjaiHistory];
  }

  public getMjaiJsonl(): string {
    return this.mjaiHistory.map((e) => JSON.stringify(e)).join('\n');
  }

  public getRoomCategory(): RoomCategory {
    return this.roomCategory;
  }

  public getHeroSeat(): number {
    return this.heroSeat;
  }

  public ingestDecodedMessage(
    msg: DecodedLiqiMessage,
    source: 'live-proxy' | 'simulated' = 'live-proxy'
  ): {
    newMjaiEvents: MjaiEvent[];
    heroDecisionNeeded: boolean;
    replayEvents?: MjaiEvent[];
    rejectedReason?: string;
  } {
    this.source = source;
    this.eventsProcessed++;
    const newMjaiEvents: MjaiEvent[] = [];
    let heroDecisionNeeded = false;

    if (msg.methodName.endsWith('authGame') && msg.kind === 'request') {
      const acc = Number(msg.payload.account_id ?? 0);
      if (acc > 0) this.heroAccountId = acc;
      return { newMjaiEvents, heroDecisionNeeded };
    }

    if (msg.methodName.endsWith('inputChiPengGang') && msg.kind === 'request') {
      if (Boolean(msg.payload.cancel_operation) && this.pendingCall) {
        this.pendingCall = undefined;
      this.clearTurnMortalCache();
        this.clearTurnMortalCache();
        heroDecisionNeeded = true;
      }
      return { newMjaiEvents, heroDecisionNeeded };
    }

    if (msg.methodName.endsWith('authGame') && msg.kind === 'response') {
      const cfg = msg.payload.game_config as
        | { category?: number; mode?: { mode?: number; ai?: boolean }; meta?: { contest_uid?: number } }
        | undefined;
      this.roomCategory = detectRoomCategory(cfg, false);

      const players = (msg.payload.players as { account_id?: number; nickname?: string }[]) ?? [];
      const seatList = (msg.payload.seat_list as number[]) ?? [];
      if (seatList.length === 4) {
        this.playerNames = seatList.map((accId, seat) => {
          const found = players.find((p) => p.account_id === accId);
          return found?.nickname || `玩家${seat + 1}`;
        });
        if (this.heroAccountId > 0) {
          const seatIdx = seatList.indexOf(this.heroAccountId);
          if (seatIdx !== -1) {
            this.heroSeat = seatIdx;
            this.heroSeatConfirmed = true;
          }
        }
      } else if (players.length === 4) {
        this.playerNames = players.map((p, i) => p.nickname || `玩家${i + 1}`);
      }

      const startEv: MjaiEvent = { type: 'start_game', names: this.playerNames };
      this.mjaiHistory.push(startEv);
      newMjaiEvents.push(startEv);
      return { newMjaiEvents, heroDecisionNeeded };
    }

    if (msg.methodName.endsWith('fetchGameRecord') && msg.actions && msg.actions.length > 0) {
      // Convert replay actions cleanly in an isolated converter so live session isn't polluted
      const head = msg.payload.head as {
        accounts?: { account_id?: number; seat?: number; nickname?: string }[];
      } | undefined;
      const firstRoundAct = msg.actions.find(
        (a) => a.name.endsWith('NewRound')
      );
      const firstRoundScores = firstRoundAct?.data?.scores as number[] | undefined;
      const tiles3 = firstRoundAct?.data?.tiles3 as string[] | undefined;
      const tiles0 = firstRoundAct?.data?.tiles0 as string[] | undefined;
      const isSanmaRecord =
        (head?.accounts && head.accounts.length === 3) ||
        (Array.isArray(firstRoundScores) && firstRoundScores.length === 3) ||
        (Array.isArray(tiles0) && tiles0.length >= 13 && (!Array.isArray(tiles3) || tiles3.length === 0));

      if (isSanmaRecord) {
        return {
          newMjaiEvents,
          heroDecisionNeeded: false,
          rejectedReason: '检测到三麻牌谱：本工具仅支持四人麻将（四麻）牌谱复盘',
        };
      }

      const names = ['玩家1', '玩家2', '玩家3', '玩家4'];
      for (const acc of head?.accounts ?? []) {
        if (typeof acc.seat === 'number' && acc.seat >= 0 && acc.seat < 4) {
          names[acc.seat] = acc.nickname || names[acc.seat];
        }
      }
      const replayEvents: MjaiEvent[] = [{ type: 'start_game', names }];
      const tmp = new LiqiToMjaiConverter();
      tmp.playerNames = names;
      tmp.mjaiHistory = [{ type: 'start_game', names }];
      for (const act of msg.actions) {
        try {
          const res = tmp.applyAction(act);
          replayEvents.push(...res.emitted);
        } catch {
          // Skip unrecognized/partial record action cleanly
        }
      }
      return { newMjaiEvents, heroDecisionNeeded: false, replayEvents };
    }

    if (msg.actions && msg.actions.length > 0) {
      for (const act of msg.actions) {
        const res = this.applyAction(act);
        newMjaiEvents.push(...res.emitted);
        if (res.heroDecisionNeeded) {
          heroDecisionNeeded = true;
        }
      }
    }

    return { newMjaiEvents, heroDecisionNeeded };
  }

  public applyAction(action: DecodedAction): {
    emitted: MjaiEvent[];
    heroDecisionNeeded: boolean;
  } {
    const emitted: MjaiEvent[] = [];
    let heroDecisionNeeded = false;
    const rawName = action.name.startsWith('.lq.') ? action.name.slice(4) : action.name;
    const name = rawName.startsWith('Record') ? `Action${rawName.slice(6)}` : rawName;
    const d = action.data;

    if (name === 'ActionNewRound') {
      const chang = (Number(d.chang ?? 0) % 4) as SeatWind;
      const ju = Number(d.ju ?? 0); // 0..3
      const ben = Number(d.ben ?? 0);
      const liqibang = Number(d.liqibang ?? 0);
      const doraList = (d.doras as string[])?.length
        ? (d.doras as string[])
        : d.dora
          ? [String(d.dora)]
          : ['1z'];
      const scoresRaw = (d.scores as number[]) ?? [25000, 25000, 25000, 25000];

      const liveTiles = Array.isArray(d.tiles) ? (d.tiles as string[]) : [];
      this.isLiveMode = liveTiles.length >= 13;

      const initOp = d.operation as
        | { seat?: number; operation_list?: { type?: number }[] }
        | undefined;
      if (
        initOp &&
        typeof initOp.seat === 'number' &&
        (initOp.operation_list?.length ?? 0) > 0
      ) {
        this.heroSeat = initOp.seat;
        this.heroSeatConfirmed = true;
      } else if (liveTiles.length === 14) {
        // Only the dealer (oya = ju) starts with 14 tiles
        this.heroSeat = ju;
        this.heroSeatConfirmed = true;
      } else if (
        this.isLiveMode &&
        liveTiles.length === 13 &&
        !this.heroSeatConfirmed &&
        this.heroSeat === ju
      ) {
        // Hero holds 13 starting tiles, so hero cannot be the dealer (`ju`);
        // shift tentative heroSeat away from `ju` until visible deal/op identifies exact seat.
        this.heroSeat = (ju + 1) % 4;
      }

      let rawHands: string[][];
      if (this.isLiveMode) {
        // Live ActionNewRound only exposes hero's starting hand in `d.tiles`
        rawHands = [0, 1, 2, 3].map((s) => (s === this.heroSeat ? [...liveTiles] : []));
      } else {
        rawHands = [
          (d.tiles0 as string[]) ?? [],
          (d.tiles1 as string[]) ?? [],
          (d.tiles2 as string[]) ?? [],
          (d.tiles3 as string[]) ?? [],
        ];
        // Auto-detect heroSeat from whichever seat has visible tiles
        for (let s = 0; s < 4; s++) {
          if (rawHands[s].length >= 13 && rawHands[s].every((t) => t !== '')) {
            this.heroSeat = s;
            break;
          }
        }
      }

      const tehais = rawHands.map((arr) => {
        if (arr.length === 0) return new Array<string>(13).fill('?');
        return arr.map((t) => (t ? liqiTileToMjai(t) : '?'));
      }) as [string[], string[], string[], string[]];

      // If dealer starts with 14 tiles in tiles[oya], emit start_kyoku with 13 + tsumo with 14th
      let initialDealerTsumo: string | null = null;
      if (tehais[ju] && tehais[ju].length === 14) {
        initialDealerTsumo = tehais[ju].pop() ?? null;
      }

      this.roundActive = true;
      this.roundWind = chang;
      this.kyoku = ju + 1;
      this.honba = ben;
      this.kyotaku = liqibang;
      this.oya = ju;
      this.roundLabel = `${WIND_LABEL[chang]}${ju + 1}局${ben > 0 ? ` ${ben}本场` : ''}`;
      this.scores = [...scoresRaw];
      this.doraIndicators = doraList
        .map((t) => safeMjaiTileToInstance(liqiTileToMjai(t)))
        .filter((t): t is TileInstance => t !== null);
      if (this.doraIndicators.length === 0) {
        this.doraIndicators = [mjaiTileToInstance('E')];
      }
      this.hands = tehais.map((arr) =>
        arr
          .map((s) => safeMjaiTileToInstance(s))
          .filter((t): t is TileInstance => t !== null)
      );
      this.melds = [[], [], [], []];
      this.discards = [[], [], [], []];
      this.riichiFlags = [false, false, false, false];
      this.riichiTurns = [undefined, undefined, undefined, undefined];
      this.remainingWallCount = Number(d.left_tile_count ?? 70);
      this.heroTurn = 0;
      this.pendingCall = undefined;
      this.clearTurnMortalCache();
      this.awaitingHeroDiscard = false;
      this.lastAnalysis = null;
      this.lastMortalScores = null;
      this.lastMortalSummary = undefined;
      this.lastMortalCallScores = undefined;

      if (this.mjaiHistory.length === 0) {
        const sg: MjaiEvent = { type: 'start_game', names: this.playerNames };
        this.mjaiHistory.push(sg);
        emitted.push(sg);
      }

      const sk: MjaiEvent = {
        type: 'start_kyoku',
        bakaze: WIND_MJAI[chang],
        dora_marker: liqiTileToMjai(doraList[0]),
        kyoku: ju + 1,
        honba: ben,
        kyotaku: liqibang,
        oya: ju,
        scores: [
          this.scores[0] ?? 25000,
          this.scores[1] ?? 25000,
          this.scores[2] ?? 25000,
          this.scores[3] ?? 25000,
        ],
        tehais,
      };
      this.mjaiHistory.push(sk);
      emitted.push(sk);

      if (initialDealerTsumo) {
        const tsumoEv: MjaiEvent = { type: 'tsumo', actor: ju, pai: initialDealerTsumo };
        const inst = safeMjaiTileToInstance(initialDealerTsumo);
        if (inst) {
          this.hands[ju].push(inst);
        }
        this.mjaiHistory.push(tsumoEv);
        emitted.push(tsumoEv);
        if (ju === this.heroSeat) {
          this.heroTurn = 1;
          this.awaitingHeroDiscard = true;
          heroDecisionNeeded = true;
        }
      }
      return { emitted, heroDecisionNeeded };
    }

    if (name === 'ActionDealTile') {
      const seat = Number(d.seat ?? 0);
      const rawTile = String(d.tile ?? '');
      const pai = rawTile ? liqiTileToMjai(rawTile) : '?';
      this.remainingWallCount = Number(d.left_tile_count ?? Math.max(0, this.remainingWallCount - 1));
      this.pendingCall = undefined;
      this.clearTurnMortalCache();
      this.clearTurnMortalCache();

      // In live games, ONLY hero's ActionDealTile includes a non-empty tile string (or non-empty operation_list).
      // IMPORTANT: Never reassign heroSeat from an empty protobuf-defaulted `operation: { seat: 0, operation_list: [] }`!
      const dealOp = d.operation as
        | { seat?: number; operation_list?: { type?: number }[] }
        | undefined;
      if (this.isLiveMode && rawTile !== '') {
        if (seat !== this.heroSeat) {
          this.reassignHeroSeat(seat);
        }
        this.heroSeatConfirmed = true;
      } else if (
        this.isLiveMode &&
        !this.heroSeatConfirmed &&
        dealOp &&
        (dealOp.operation_list?.length ?? 0) > 0 &&
        typeof dealOp.seat === 'number'
      ) {
        if (dealOp.seat !== this.heroSeat) {
          this.reassignHeroSeat(dealOp.seat);
        }
        this.heroSeatConfirmed = true;
      }

      const doras = (d.doras as string[]) ?? [];
      if (doras.length > this.doraIndicators.length) {
        for (let i = this.doraIndicators.length; i < doras.length; i++) {
          const dm = liqiTileToMjai(doras[i]);
          const inst = safeMjaiTileToInstance(dm);
          if (!inst) continue;
          this.doraIndicators.push(inst);
          const doraEv: MjaiEvent = { type: 'dora', dora_marker: dm };
          this.mjaiHistory.push(doraEv);
          emitted.push(doraEv);
        }
      }

      const dealtInst = safeMjaiTileToInstance(pai);
      if (dealtInst) {
        this.hands[seat].push(dealtInst);
      }
      const ev: MjaiEvent = { type: 'tsumo', actor: seat, pai };
      this.mjaiHistory.push(ev);
      emitted.push(ev);

      if (seat === this.heroSeat && !this.riichiFlags[seat]) {
        this.heroTurn++;
        this.awaitingHeroDiscard = true;
        heroDecisionNeeded = true;
      }
      return { emitted, heroDecisionNeeded };
    }

    if (name === 'ActionDiscardTile') {
      // Clear any previous call offer and stale Mortal scores as game advances
      this.pendingCall = undefined;
      this.clearTurnMortalCache();
      this.clearTurnMortalCache();

      const seat = Number(d.seat ?? 0);
      const rawTile = String(d.tile ?? '');
      const pai = liqiTileToMjai(rawTile);
      const tileInst = safeMjaiTileToInstance(pai);
      if (!tileInst) {
        return { emitted, heroDecisionNeeded };
      }
      const isLiqi = Boolean(d.is_liqi || d.is_wliqi);
      const moqie = Boolean(d.moqie);

      const discardDoras = (d.doras as string[]) ?? [];
      if (discardDoras.length > this.doraIndicators.length) {
        for (let i = this.doraIndicators.length; i < discardDoras.length; i++) {
          const dm = liqiTileToMjai(discardDoras[i]);
          const inst = safeMjaiTileToInstance(dm);
          if (!inst) continue;
          this.doraIndicators.push(inst);
          const doraEv: MjaiEvent = { type: 'dora', dora_marker: dm };
          this.mjaiHistory.push(doraEv);
          emitted.push(doraEv);
        }
      }

      if (isLiqi) {
        const reachEv: MjaiEvent = { type: 'reach', actor: seat };
        this.mjaiHistory.push(reachEv);
        emitted.push(reachEv);
      }

      if (this.hands[seat].length > 0) {
        removeOneTile(this.hands[seat], tileInst);
      }
      this.discards[seat].push({
        tile: tileInst,
        isTsumogiri: moqie,
        isRiichiDeclare: isLiqi,
      });

      const dahaiEv: MjaiEvent = {
        type: 'dahai',
        actor: seat,
        pai,
        tsumogiri: moqie,
      };
      this.mjaiHistory.push(dahaiEv);
      emitted.push(dahaiEv);

      if (isLiqi) {
        this.riichiFlags[seat] = true;
        this.riichiTurns[seat] = Math.max(1, this.discards[seat].length);
        this.scores[seat] -= 1000;
        this.kyotaku += 1;
        const accEv: MjaiEvent = { type: 'reach_accepted', actor: seat };
        this.mjaiHistory.push(accEv);
        emitted.push(accEv);
      }

      if (seat === this.heroSeat) {
        this.awaitingHeroDiscard = false;
      }

      // Check if hero has call operation offered on this discard.
      // Only trust `op.seat` when `op.operation_list` is non-empty (protobuf defaults seat=0 when absent).
      const op = d.operation as
        | { seat?: number; operation_list?: { type?: number }[] }
        | undefined;
      const opListLen = op?.operation_list?.length ?? 0;
      if (op && opListLen > 0 && typeof op.seat === 'number' && this.isLiveMode) {
        if (!this.heroSeatConfirmed && op.seat !== this.heroSeat) {
          this.reassignHeroSeat(op.seat);
        }
        if (op.seat === this.heroSeat) {
          this.heroSeatConfirmed = true;
        }
      }
      if (op && op.seat === this.heroSeat && opListLen > 0) {
        const types = new Set((op.operation_list ?? []).map((o) => Number(o.type ?? 0)));
        const canChi = types.has(2);
        const canPon = types.has(3);
        const canKan = types.has(5);
        if (canChi || canPon || canKan) {
          this.pendingCall = {
            tile: tileInst,
            fromSeat: seat,
            canChi,
            canPon,
            canKan,
          };
          heroDecisionNeeded = true;
        }
      }

      return { emitted, heroDecisionNeeded };
    }

    if (name === 'ActionChiPengGang') {
      const seat = Number(d.seat ?? 0);
      const mType = Number(d.type ?? 0); // 0=chi, 1=pon, 2=daiminkan
      const rawTiles = (d.tiles as string[]) ?? [];
      const froms = (d.froms as number[]) ?? [];
      const mjaiTiles = rawTiles.map(liqiTileToMjai);
      const calledIdx = froms.findIndex((f) => f !== seat);
      const targetSeat = calledIdx >= 0 ? froms[calledIdx] : (seat + 3) % 4;
      const calledStr = mjaiTiles[calledIdx >= 0 ? calledIdx : mjaiTiles.length - 1];
      const consumedStrs = mjaiTiles.filter((_, idx) =>
        calledIdx >= 0 ? idx !== calledIdx : idx < mjaiTiles.length - 1
      );

      for (const cs of consumedStrs) {
        const inst = safeMjaiTileToInstance(cs);
        if (inst && this.hands[seat].length > 0) {
          removeOneTile(this.hands[seat], inst);
        }
      }

      const calledInst = safeMjaiTileToInstance(calledStr);
      if (!calledInst) {
        return { emitted, heroDecisionNeeded };
      }
      const targetDiscards = this.discards[targetSeat];
      if (targetDiscards && targetDiscards.length > 0) {
        const lastDiscard = targetDiscards[targetDiscards.length - 1];
        if (lastDiscard.tile.id === calledInst.id && lastDiscard.calledBy === undefined) {
          lastDiscard.calledBy = seat;
        }
      }
      const meldType = mType === 0 ? 'chi' : mType === 1 ? 'pon' : 'daiminkan';
      this.melds[seat].push({
        type: meldType,
        tiles: mjaiTiles
          .map(safeMjaiTileToInstance)
          .filter((t): t is TileInstance => t !== null),
        calledTile: calledInst,
        fromSeat: targetSeat,
      });
      this.pendingCall = undefined;
      this.clearTurnMortalCache();

      if (meldType === 'chi' && consumedStrs.length >= 2) {
        const ev: MjaiEvent = {
          type: 'chi',
          actor: seat,
          target: targetSeat,
          pai: calledStr,
          consumed: [consumedStrs[0], consumedStrs[1]],
        };
        this.mjaiHistory.push(ev);
        emitted.push(ev);
      } else if (meldType === 'pon' && consumedStrs.length >= 2) {
        const ev: MjaiEvent = {
          type: 'pon',
          actor: seat,
          target: targetSeat,
          pai: calledStr,
          consumed: [consumedStrs[0], consumedStrs[1]],
        };
        this.mjaiHistory.push(ev);
        emitted.push(ev);
      } else if (meldType === 'daiminkan' && consumedStrs.length >= 3) {
        const ev: MjaiEvent = {
          type: 'daiminkan',
          actor: seat,
          target: targetSeat,
          pai: calledStr,
          consumed: [consumedStrs[0], consumedStrs[1], consumedStrs[2]],
        };
        this.mjaiHistory.push(ev);
        emitted.push(ev);
      }

      if (seat === this.heroSeat && meldType !== 'daiminkan') {
        this.heroTurn++;
        this.awaitingHeroDiscard = true;
        heroDecisionNeeded = true;
      }
      return { emitted, heroDecisionNeeded };
    }

    if (name === 'ActionAnGangAddGang') {
      this.pendingCall = undefined;
      this.clearTurnMortalCache();
      const seat = Number(d.seat ?? 0);
      const mType = Number(d.type ?? 3); // 2=kakan, 3=ankan
      const rawTile = String(d.tiles ?? '');
      const pai = liqiTileToMjai(rawTile);
      const basePai = pai.endsWith('r') ? pai.slice(0, 2) : pai;
      const baseInst = safeMjaiTileToInstance(basePai);
      if (!baseInst) {
        return { emitted, heroDecisionNeeded };
      }
      const isRedFiveBase = (p: string) => p === '5m' || p === '5p' || p === '5s';
      const kanDoras = (d.doras as string[]) ?? [];
      if (kanDoras.length > this.doraIndicators.length) {
        for (let i = this.doraIndicators.length; i < kanDoras.length; i++) {
          const dm = liqiTileToMjai(kanDoras[i]);
          const inst = safeMjaiTileToInstance(dm);
          if (!inst) continue;
          this.doraIndicators.push(inst);
          const doraEv: MjaiEvent = { type: 'dora', dora_marker: dm };
          this.mjaiHistory.push(doraEv);
          emitted.push(doraEv);
        }
      }
      if (mType === 3) {
        const ankanTiles: TileInstance[] = [];
        if (this.hands[seat].length > 0) {
          for (let k = 0; k < 4; k++) {
            const idx = this.hands[seat].findIndex((t) => t.id === baseInst.id);
            if (idx === -1) break;
            const [removed] = this.hands[seat].splice(idx, 1);
            ankanTiles.push(removed);
          }
          while (ankanTiles.length < 4) {
            const needRed =
              isRedFiveBase(basePai) && !ankanTiles.some((t) => Boolean(t.isRed));
            ankanTiles.push(
              needRed ? { id: baseInst.id, isRed: true } : { id: baseInst.id }
            );
          }
        } else if (isRedFiveBase(basePai) || pai.endsWith('r')) {
          ankanTiles.push(
            { id: baseInst.id, isRed: true },
            { id: baseInst.id },
            { id: baseInst.id },
            { id: baseInst.id }
          );
        } else {
          ankanTiles.push(
            { id: baseInst.id },
            { id: baseInst.id },
            { id: baseInst.id },
            { id: baseInst.id }
          );
        }

        const consumed = ankanTiles.map(instanceToMjaiTile) as [
          string,
          string,
          string,
          string,
        ];
        this.melds[seat].push({ type: 'ankan', tiles: ankanTiles });
        const ev: MjaiEvent = { type: 'ankan', actor: seat, consumed };
        this.mjaiHistory.push(ev);
        emitted.push(ev);
      } else {
        const inst = safeMjaiTileToInstance(pai);
        if (inst && this.hands[seat].length > 0) removeOneTile(this.hands[seat], inst);
        const targetMeld = this.melds[seat].find(
          (m) => m.type === 'pon' && m.tiles.some((t) => t.id === baseInst.id)
        );
        const consumed: [string, string, string] =
          targetMeld && targetMeld.tiles.length >= 3
            ? (targetMeld.tiles.slice(0, 3).map(instanceToMjaiTile) as [
                string,
                string,
                string,
              ])
            : isRedFiveBase(basePai) && !pai.endsWith('r')
              ? [`${basePai}r`, basePai, basePai]
              : [basePai, basePai, basePai];
        if (targetMeld) {
          targetMeld.type = 'kakan';
          targetMeld.tiles.push(inst ?? baseInst);
        }
        const ev: MjaiEvent = {
          type: 'kakan',
          actor: seat,
          pai,
          consumed,
        };
        this.mjaiHistory.push(ev);
        emitted.push(ev);
      }
      return { emitted, heroDecisionNeeded };
    }

    if (name === 'ActionHule' || name === 'ActionNoTile' || name === 'ActionLiuJu') {
      const endEv: MjaiEvent = { type: 'end_kyoku' };
      this.mjaiHistory.push(endEv);
      emitted.push(endEv);
      this.awaitingHeroDiscard = false;
      this.pendingCall = undefined;
      this.clearTurnMortalCache();
      return { emitted, heroDecisionNeeded };
    }

    return { emitted, heroDecisionNeeded };
  }

  public getCurrentTableState(): TableState | null {
    if (!this.roundActive || this.hands[this.heroSeat].length === 0) {
      return null;
    }

    const players: OpponentState[] = [0, 1, 2, 3].map((seat) => ({
      seat,
      name: this.playerNames[seat] ?? `玩家${seat + 1}`,
      wind: ((seat - this.oya + 4) % 4) as SeatWind,
      score: this.scores[seat] ?? 25000,
      discards: this.discards[seat].map((d) => ({ ...d, tile: { ...d.tile } })),
      melds: this.melds[seat].map((m) => ({ ...m, tiles: m.tiles.map((t) => ({ ...t })) })),
      isRiichi: this.riichiFlags[seat],
      riichiTurn: this.riichiTurns[seat],
    }));

    return {
      roundWind: this.roundWind,
      kyoku: this.kyoku,
      honba: this.honba,
      kyotaku: this.kyotaku,
      doraIndicators: this.doraIndicators.map((t) => ({ ...t })),
      remainingWallCount: this.remainingWallCount,
      turn: Math.max(1, this.heroTurn),
      heroSeat: this.heroSeat,
      heroWind: ((this.heroSeat - this.oya + 4) % 4) as SeatWind,
      heroScore: this.scores[this.heroSeat] ?? 25000,
      heroHand: sortTiles(this.hands[this.heroSeat]),
      heroMelds: this.melds[this.heroSeat].map((m) => ({
        ...m,
        tiles: m.tiles.map((t) => ({ ...t })),
      })),
      heroIsRiichi: this.riichiFlags[this.heroSeat],
      players,
      pendingCall: this.pendingCall,
    };
  }

  public computeAnalysisIfNeeded(strategy?: StrategyConfig): TurnAnalysisResult | null {
    const state = this.getCurrentTableState();
    if (!state) return null;
    const sig = strategy ? `${strategy.rankTier}:${strategy.playStyle}:${strategy.mortalWeight}` : '';
    if (
      this.awaitingHeroDiscard ||
      this.pendingCall ||
      state.heroHand.length % 3 === 1 ||
      !this.lastAnalysis ||
      this.lastStrategySignature !== sig
    ) {
      this.lastAnalysis = analyzeTurn(state, strategy);
      this.lastStrategySignature = sig;
    }
    return this.lastAnalysis;
  }

  public getSnapshot(policy: RoomSafetyPolicy, strategy?: StrategyConfig): LiveSessionSnapshot {
    const blocked = !isAllowedBySafetyPolicy(this.roomCategory, policy);
    const state = blocked ? null : this.getCurrentTableState();
    let analysis = blocked ? null : this.computeAnalysisIfNeeded(strategy);

    if (analysis && (this.lastMortalScores || this.lastMortalSummary || this.lastMortalCallScores)) {
      analysis = mergeMortalScores(
        analysis,
        this.lastMortalScores,
        this.lastMortalSummary,
        this.lastMortalCallScores,
        strategy
      );
    }

    return {
      active: this.roundActive,
      roomCategory: this.roomCategory,
      blockedBySafetyPolicy: blocked && this.roundActive,
      roundLabel: this.roundLabel,
      state,
      analysis,
      recentEventsCount: this.eventsProcessed,
      recordedMjaiEvents: this.mjaiHistory.length,
      source: this.source,
    };
  }
}

/**
 * Generate a realistic sequence of decoded Majsoul actions (simulated AI match) for offline live-capture testing.
 */
export function createSampleLiqiActionStream(): DecodedAction[] {
  return [
    {
      name: 'ActionNewRound',
      data: {
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '3p',
        liqibang: 0,
        left_tile_count: 70,
        scores: [25000, 25000, 25000, 25000],
        tiles: ['2m', '3m', '5m', '4p', '0p', '6p', '7p', '3s', '4s', '7s', '9s', '1z', '4z', '4m'],
      },
    },
    { name: 'ActionDiscardTile', data: { seat: 0, tile: '4z', moqie: false, is_liqi: false } },
    { name: 'ActionDealTile', data: { seat: 1, tile: '', left_tile_count: 69 } },
    { name: 'ActionDiscardTile', data: { seat: 1, tile: '9p', moqie: true, is_liqi: false } },
    { name: 'ActionDealTile', data: { seat: 2, tile: '', left_tile_count: 68 } },
    { name: 'ActionDiscardTile', data: { seat: 2, tile: '7z', moqie: false, is_liqi: false } },
    { name: 'ActionDealTile', data: { seat: 3, tile: '', left_tile_count: 67 } },
    { name: 'ActionDiscardTile', data: { seat: 3, tile: '1p', moqie: false, is_liqi: false } },
    { name: 'ActionDealTile', data: { seat: 0, tile: '6p', left_tile_count: 66 } },
  ];
}
