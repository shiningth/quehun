import * as protobuf from 'protobufjs';

const ACTION_XOR_KEYS = [0x84, 0x5e, 0x4e, 0x42, 0x39, 0xa2, 0x1f, 0x60, 0x1c] as const;

/**
 * Built-in subset of Majsoul (lq) Protobuf schema covering live matches and replay records.
 * Can be hot-replaced at runtime with a full community `liqi.json` via `loadCustomLiqiJson`.
 */
export const DEFAULT_LIQI_SCHEMA_JSON: protobuf.INamespace = {
  nested: {
    lq: {
      nested: {
        Wrapper: {
          fields: {
            name: { type: 'string', id: 1 },
            data: { type: 'bytes', id: 2 },
          },
        },
        ActionPrototype: {
          fields: {
            step: { type: 'uint32', id: 1 },
            name: { type: 'string', id: 2 },
            data: { type: 'bytes', id: 3 },
          },
        },
        NotifyGameBroadcast: {
          fields: {
            room_id: { type: 'uint32', id: 1 },
            data: { type: 'bytes', id: 2 },
          },
        },
        GameMode: {
          fields: {
            mode: { type: 'uint32', id: 1 },
            ai: { type: 'bool', id: 4 },
          },
        },
        GameMetaData: {
          fields: {
            room_id: { type: 'uint32', id: 1 },
            mode_id: { type: 'uint32', id: 2 },
            contest_uid: { type: 'uint32', id: 3 },
          },
        },
        GameConfig: {
          fields: {
            category: { type: 'uint32', id: 1 },
            mode: { type: 'GameMode', id: 2 },
            meta: { type: 'GameMetaData', id: 3 },
          },
        },
        PlayerGameView: {
          fields: {
            account_id: { type: 'uint32', id: 1 },
            avatar_id: { type: 'uint32', id: 2 },
            title: { type: 'uint32', id: 3 },
            nickname: { type: 'string', id: 4 },
          },
        },
        ResAuthGame: {
          fields: {
            players: { rule: 'repeated', type: 'PlayerGameView', id: 1 },
            seat_list: { rule: 'repeated', type: 'uint32', id: 2 },
            is_game_started: { type: 'bool', id: 3 },
            game_config: { type: 'GameConfig', id: 5 },
          },
        },
        PlayerSnapshot: {
          fields: {
            score: { type: 'int32', id: 1 },
            liqipai: { type: 'int32', id: 2 },
            tilenum: { type: 'uint32', id: 3 },
            qipais: { rule: 'repeated', type: 'string', id: 4 },
            mings: { rule: 'repeated', type: 'string', id: 5 },
          },
        },
        GameSnapshot: {
          fields: {
            chang: { type: 'uint32', id: 1 },
            ju: { type: 'uint32', id: 2 },
            ben: { type: 'uint32', id: 3 },
            index_player: { type: 'uint32', id: 4 },
            left_tile_count: { type: 'uint32', id: 5 },
            hands: { rule: 'repeated', type: 'string', id: 6 },
            dorasis: { rule: 'repeated', type: 'string', id: 7 },
            players: { rule: 'repeated', type: 'PlayerSnapshot', id: 8 },
          },
        },
        GameRestore: {
          fields: {
            snapshot: { type: 'GameSnapshot', id: 1 },
            actions: { rule: 'repeated', type: 'ActionPrototype', id: 2 },
          },
        },
        ResSyncGame: {
          fields: {
            game_restore: { type: 'GameRestore', id: 2 },
          },
        },
        AccountInfo: {
          fields: {
            account_id: { type: 'uint32', id: 1 },
            seat: { type: 'uint32', id: 2 },
            nickname: { type: 'string', id: 3 },
          },
        },
        RecordGame: {
          fields: {
            uuid: { type: 'string', id: 1 },
            start_time: { type: 'uint32', id: 2 },
            end_time: { type: 'uint32', id: 3 },
            config: { type: 'GameConfig', id: 5 },
            accounts: { rule: 'repeated', type: 'AccountInfo', id: 11 },
          },
        },
        ResFetchGameRecord: {
          fields: {
            head: { type: 'RecordGame', id: 3 },
            data: { type: 'bytes', id: 4 },
            data_url: { type: 'string', id: 5 },
          },
        },
        GameAction: {
          fields: {
            passed: { type: 'uint32', id: 1 },
            type: { type: 'uint32', id: 2 },
            result: { type: 'bytes', id: 3 },
          },
        },
        GameDetailRecords: {
          fields: {
            records: { rule: 'repeated', type: 'bytes', id: 1 },
            version: { type: 'uint32', id: 2 },
            actions: { rule: 'repeated', type: 'GameAction', id: 3 },
          },
        },
        OptionalOperation: {
          fields: {
            type: { type: 'uint32', id: 1 },
            combination: { rule: 'repeated', type: 'string', id: 2 },
          },
        },
        OptionalOperationList: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            operation_list: { rule: 'repeated', type: 'OptionalOperation', id: 2 },
          },
        },
        // Live match ActionNewRound
        ActionNewRound: {
          fields: {
            chang: { type: 'uint32', id: 1 },
            ju: { type: 'uint32', id: 2 },
            ben: { type: 'uint32', id: 3 },
            tiles: { rule: 'repeated', type: 'string', id: 4 },
            dora: { type: 'string', id: 5 },
            scores: { rule: 'repeated', type: 'int32', id: 6 },
            operation: { type: 'OptionalOperationList', id: 7 },
            liqibang: { type: 'uint32', id: 8 },
            left_tile_count: { type: 'uint32', id: 13 },
            doras: { rule: 'repeated', type: 'string', id: 14 },
          },
        },
        // Replay RecordNewRound
        RecordNewRound: {
          fields: {
            chang: { type: 'uint32', id: 1 },
            ju: { type: 'uint32', id: 2 },
            ben: { type: 'uint32', id: 3 },
            dora: { type: 'string', id: 4 },
            scores: { rule: 'repeated', type: 'int32', id: 5 },
            liqibang: { type: 'uint32', id: 6 },
            tiles0: { rule: 'repeated', type: 'string', id: 7 },
            tiles1: { rule: 'repeated', type: 'string', id: 8 },
            tiles2: { rule: 'repeated', type: 'string', id: 9 },
            tiles3: { rule: 'repeated', type: 'string', id: 10 },
            operation: { type: 'OptionalOperationList', id: 12 },
            md5: { type: 'string', id: 13 },
            paishan: { type: 'string', id: 14 },
            left_tile_count: { type: 'uint32', id: 15 },
            doras: { rule: 'repeated', type: 'string', id: 16 },
          },
        },
        ActionDealTile: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            tile: { type: 'string', id: 2 },
            left_tile_count: { type: 'uint32', id: 3 },
            operation: { type: 'OptionalOperationList', id: 4 },
            doras: { rule: 'repeated', type: 'string', id: 6 },
            zhenting: { type: 'bool', id: 7 },
          },
        },
        RecordDealTile: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            tile: { type: 'string', id: 2 },
            left_tile_count: { type: 'uint32', id: 3 },
            doras: { rule: 'repeated', type: 'string', id: 6 },
            zhenting: { rule: 'repeated', type: 'bool', id: 7 },
          },
        },
        ActionDiscardTile: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            tile: { type: 'string', id: 2 },
            is_liqi: { type: 'bool', id: 3 },
            operation: { type: 'OptionalOperationList', id: 4 },
            moqie: { type: 'bool', id: 5 },
            zhenting: { type: 'bool', id: 6 },
            doras: { rule: 'repeated', type: 'string', id: 8 },
            is_wliqi: { type: 'bool', id: 9 },
          },
        },
        RecordDiscardTile: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            tile: { type: 'string', id: 2 },
            is_liqi: { type: 'bool', id: 3 },
            moqie: { type: 'bool', id: 5 },
            zhenting: { rule: 'repeated', type: 'bool', id: 6 },
            doras: { rule: 'repeated', type: 'string', id: 8 },
            is_wliqi: { type: 'bool', id: 9 },
          },
        },
        ActionChiPengGang: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            type: { type: 'uint32', id: 2 },
            tiles: { rule: 'repeated', type: 'string', id: 3 },
            froms: { rule: 'repeated', type: 'uint32', id: 4 },
            operation: { type: 'OptionalOperationList', id: 6 },
            zhenting: { type: 'bool', id: 7 },
          },
        },
        RecordChiPengGang: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            type: { type: 'uint32', id: 2 },
            tiles: { rule: 'repeated', type: 'string', id: 3 },
            froms: { rule: 'repeated', type: 'uint32', id: 4 },
            zhenting: { rule: 'repeated', type: 'bool', id: 7 },
          },
        },
        ActionAnGangAddGang: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            type: { type: 'uint32', id: 2 },
            tiles: { type: 'string', id: 3 },
            operation: { type: 'OptionalOperationList', id: 4 },
            doras: { rule: 'repeated', type: 'string', id: 6 },
          },
        },
        RecordAnGangAddGang: {
          fields: {
            seat: { type: 'uint32', id: 1 },
            type: { type: 'uint32', id: 2 },
            tiles: { type: 'string', id: 3 },
            doras: { rule: 'repeated', type: 'string', id: 6 },
          },
        },
        ActionHule: {
          fields: {
            old_scores: { rule: 'repeated', type: 'int32', id: 2 },
            delta_scores: { rule: 'repeated', type: 'int32', id: 3 },
            scores: { rule: 'repeated', type: 'int32', id: 5 },
          },
        },
        RecordHule: {
          fields: {
            old_scores: { rule: 'repeated', type: 'int32', id: 2 },
            delta_scores: { rule: 'repeated', type: 'int32', id: 3 },
            scores: { rule: 'repeated', type: 'int32', id: 5 },
          },
        },
        ActionNoTile: {
          fields: {
            liujumanguan: { type: 'bool', id: 1 },
          },
        },
        RecordNoTile: {
          fields: {
            liujumanguan: { type: 'bool', id: 1 },
          },
        },
        ActionLiuJu: {
          fields: {
            type: { type: 'uint32', id: 1 },
          },
        },
        RecordLiuJu: {
          fields: {
            type: { type: 'uint32', id: 1 },
          },
        },
        NotifyRoomGameStart: {
          fields: {
            game_url: { type: 'string', id: 1 },
            connect_token: { type: 'string', id: 2 },
            game_uuid: { type: 'string', id: 3 },
          },
        },
        ReqAuthGame: {
          fields: {
            account_id: { type: 'uint32', id: 1 },
            token: { type: 'string', id: 2 },
            game_uuid: { type: 'string', id: 3 },
          },
        },
        ReqChiPengGang: {
          fields: {
            type: { type: 'uint32', id: 1 },
            index: { type: 'uint32', id: 2 },
            cancel_operation: { type: 'bool', id: 3 },
          },
        },
      },
    },
  },
};

export interface DecodedAction {
  name: string;
  step?: number;
  data: Record<string, unknown>;
}

export interface DecodedLiqiMessage {
  kind: 'notify' | 'request' | 'response';
  msgId?: number;
  methodName: string;
  payload: Record<string, unknown>;
  actions?: DecodedAction[];
}

export interface ParsedMajsoulPaipuUrl {
  url: string;
  paipuId: string;
  uuid: string;
}

/**
 * Parse a Majsoul paipu link (e.g. "雀魂牌谱:https://game.maj-soul.com/1/?paipu=260821-..._a123")
 * or bare paipu ID into a normalized playback URL.
 */
export function parseMajsoulPaipuUrl(rawInput: string): ParsedMajsoulPaipuUrl | null {
  const cleaned = rawInput
    .trim()
    .replace(/^(?:雀魂牌谱\s*[:：]\s*)/i, '')
    .trim();
  if (!cleaned) return null;

  const urlMatch = cleaned.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    try {
      const parsed = new URL(urlMatch[0]);
      const paipuId = parsed.searchParams.get('paipu')?.trim();
      if (paipuId) {
        return {
          url: parsed.toString(),
          paipuId,
          uuid: paipuId.split('_')[0],
        };
      }
    } catch {
      return null;
    }
  }

  const bareMatch = cleaned.match(/^(\d{6}-[0-9a-f-]{36}(?:_a\d+(?:_\d+)?)?)$/i);
  if (bareMatch) {
    const paipuId = bareMatch[1];
    return {
      url: `https://game.maj-soul.com/1/?paipu=${paipuId}`,
      paipuId,
      uuid: paipuId.split('_')[0],
    };
  }

  return null;
}

/**
 * XOR-decode (or encode, since XOR is symmetric) Majsoul live ActionPrototype payload bytes.
 */
export function xorActionPayload(raw: Uint8Array): Uint8Array {
  const len = raw.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    const u = (23 ^ len) + 5 * i + ACTION_XOR_KEYS[i % ACTION_XOR_KEYS.length];
    out[i] = raw[i] ^ (u & 0xff);
  }
  return out;
}

const VALID_TILE_REGEX = /^[0-9][mpsz]$/;

function looksReasonableAction(name: string, obj: Record<string, unknown>): boolean {
  if (name === 'ActionNewRound') {
    const hasTiles =
      Array.isArray(obj.tiles) &&
      obj.tiles.length >= 13 &&
      obj.tiles.every((t) => typeof t === 'string' && VALID_TILE_REGEX.test(t));
    const hasDora = typeof obj.dora === 'string' && VALID_TILE_REGEX.test(obj.dora);
    const hasDoras =
      Array.isArray(obj.doras) &&
      obj.doras.some((t) => typeof t === 'string' && VALID_TILE_REGEX.test(t));
    return hasTiles || hasDora || hasDoras;
  }
  if (name === 'RecordNewRound') {
    const hasDora = typeof obj.dora === 'string' && VALID_TILE_REGEX.test(obj.dora);
    const hasDoras =
      Array.isArray(obj.doras) &&
      obj.doras.some((t) => typeof t === 'string' && VALID_TILE_REGEX.test(t));
    const hasTiles0 =
      Array.isArray(obj.tiles0) && obj.tiles0.length >= 13;
    return hasDora || hasDoras || hasTiles0;
  }
  if (
    name === 'ActionDealTile' ||
    name === 'RecordDealTile' ||
    name === 'ActionDiscardTile' ||
    name === 'RecordDiscardTile'
  ) {
    return typeof obj.tile === 'string' && (obj.tile === '' || VALID_TILE_REGEX.test(obj.tile));
  }
  if (name === 'ActionChiPengGang' || name === 'RecordChiPengGang') {
    return Array.isArray(obj.tiles) && obj.tiles.length > 0;
  }
  if (name === 'ActionAnGangAddGang' || name === 'RecordAnGangAddGang') {
    return typeof obj.tiles === 'string' && VALID_TILE_REGEX.test(obj.tiles);
  }
  return true;
}

export class LiqiPacketDecoder {
  private root: protobuf.Root;
  private pendingRequests = new Map<number, string>();

  constructor(customJson?: protobuf.INamespace) {
    this.root = protobuf.Root.fromJSON(customJson ?? DEFAULT_LIQI_SCHEMA_JSON);
  }

  public loadCustomLiqiJson(jsonObj: protobuf.INamespace): void {
    this.root = protobuf.Root.fromJSON(jsonObj);
  }

  public lookupType(typeName: string): protobuf.Type | null {
    const clean = typeName.startsWith('.') ? typeName.slice(1) : typeName;
    try {
      return this.root.lookupType(clean);
    } catch {
      return null;
    }
  }

  public encodeWrapper(name: string, payloadBytes: Uint8Array): Uint8Array {
    const Wrapper = this.lookupType('lq.Wrapper');
    if (!Wrapper) throw new Error('lq.Wrapper not found in schema');
    return Wrapper.encode(Wrapper.create({ name, data: payloadBytes })).finish();
  }

  public decodeMessageObject(typeName: string, bytes: Uint8Array): Record<string, unknown> {
    const T = this.lookupType(typeName);
    if (!T) return {};
    const msg = T.decode(bytes);
    return T.toObject(msg, { longs: Number, enums: Number, defaults: true }) as Record<
      string,
      unknown
    >;
  }

  private decodeActionByName(
    name: string,
    rawBytes: Uint8Array,
    tryXorFirst: boolean
  ): Record<string, unknown> {
    const shortName = name.startsWith('.lq.')
      ? name.slice(4)
      : name.startsWith('lq.')
        ? name.slice(3)
        : name;
    const typePath = `lq.${shortName}`;

    const attempt = (bytes: Uint8Array): Record<string, unknown> | null => {
      try {
        const obj = this.decodeMessageObject(typePath, bytes);
        if (looksReasonableAction(shortName, obj)) {
          return obj;
        }
        return null;
      } catch {
        return null;
      }
    };

    if (tryXorFirst) {
      const xorBytes = xorActionPayload(rawBytes);
      return attempt(xorBytes) ?? attempt(rawBytes) ?? {};
    }
    return attempt(rawBytes) ?? attempt(xorActionPayload(rawBytes)) ?? {};
  }

  /**
   * Decode a raw Majsoul WebSocket binary frame (0x01 Notify, 0x02 Request, 0x03 Response).
   */
  public decodeFrame(rawFrame: Uint8Array): DecodedLiqiMessage | null {
    if (!rawFrame || rawFrame.length < 2) return null;
    const frameType = rawFrame[0];
    const Wrapper = this.lookupType('lq.Wrapper');
    if (!Wrapper) return null;

    if (frameType === 0x01) {
      // Server Notify: [0x01] + Wrapper
      const wrapperObj = this.decodeMessageObject('lq.Wrapper', rawFrame.subarray(1));
      const methodName = String(wrapperObj.name ?? '');
      const innerBytes = (wrapperObj.data as Uint8Array) ?? new Uint8Array(0);
      return this.buildDecodedMessage('notify', undefined, methodName, innerBytes);
    }

    if (frameType === 0x02 && rawFrame.length >= 4) {
      // Client Request: [0x02] + [msgId LE uint16] + Wrapper
      const msgId = rawFrame[1] | (rawFrame[2] << 8);
      const wrapperObj = this.decodeMessageObject('lq.Wrapper', rawFrame.subarray(3));
      const methodName = String(wrapperObj.name ?? '');
      this.pendingRequests.set(msgId, methodName);
      const innerBytes = (wrapperObj.data as Uint8Array) ?? new Uint8Array(0);
      const reqType = this.resolveRequestTypeName(methodName);
      const payload = reqType ? this.decodeMessageObject(reqType, innerBytes) : {};
      return {
        kind: 'request',
        msgId,
        methodName,
        payload,
      };
    }

    if (frameType === 0x03 && rawFrame.length >= 4) {
      // Server Response: [0x03] + [msgId LE uint16] + Wrapper
      const msgId = rawFrame[1] | (rawFrame[2] << 8);
      const wrapperObj = this.decodeMessageObject('lq.Wrapper', rawFrame.subarray(3));
      const reqName = this.pendingRequests.get(msgId) ?? String(wrapperObj.name ?? '');
      if (this.pendingRequests.has(msgId)) {
        this.pendingRequests.delete(msgId);
      }
      const innerBytes = (wrapperObj.data as Uint8Array) ?? new Uint8Array(0);
      return this.buildDecodedMessage('response', msgId, reqName, innerBytes);
    }

    return null;
  }

  private resolveRequestTypeName(methodName: string): string | null {
    if (methodName.endsWith('authGame')) return 'lq.ReqAuthGame';
    if (methodName.endsWith('inputChiPengGang')) return 'lq.ReqChiPengGang';
    return null;
  }

  private resolveResponseTypeName(methodName: string): string | null {
    if (methodName.endsWith('authGame')) return 'lq.ResAuthGame';
    if (methodName.endsWith('syncGame')) return 'lq.ResSyncGame';
    if (methodName.endsWith('fetchGameRecord')) return 'lq.ResFetchGameRecord';
    return null;
  }

  private buildDecodedMessage(
    kind: 'notify' | 'response',
    msgId: number | undefined,
    methodName: string,
    innerBytes: Uint8Array
  ): DecodedLiqiMessage {
    if (kind === 'notify') {
      if (methodName.endsWith('ActionPrototype')) {
        const proto = this.decodeMessageObject('lq.ActionPrototype', innerBytes);
        const actName = String(proto.name ?? '');
        const actBytes = (proto.data as Uint8Array) ?? new Uint8Array(0);
        const decodedAct = this.decodeActionByName(actName, actBytes, true);
        return {
          kind,
          msgId,
          methodName,
          payload: proto,
          actions: [
            {
              name: actName,
              step: typeof proto.step === 'number' ? proto.step : undefined,
              data: decodedAct,
            },
          ],
        };
      }

      if (methodName.endsWith('NotifyGameBroadcast')) {
        const bcast = this.decodeMessageObject('lq.NotifyGameBroadcast', innerBytes);
        const inner = (bcast.data as Uint8Array) ?? new Uint8Array(0);
        const proto = this.decodeMessageObject('lq.ActionPrototype', inner);
        const actName = String(proto.name ?? '');
        const actBytes = (proto.data as Uint8Array) ?? new Uint8Array(0);
        const decodedAct = this.decodeActionByName(actName, actBytes, true);
        return {
          kind,
          msgId,
          methodName,
          payload: bcast,
          actions: [
            {
              name: actName,
              step: typeof proto.step === 'number' ? proto.step : undefined,
              data: decodedAct,
            },
          ],
        };
      }

      if (methodName.endsWith('NotifyRoomGameStart')) {
        return {
          kind,
          msgId,
          methodName,
          payload: this.decodeMessageObject('lq.NotifyRoomGameStart', innerBytes),
        };
      }

      const short = methodName.startsWith('.lq.') ? methodName.slice(4) : methodName;
      if (short.startsWith('Action') || short.startsWith('Record')) {
        const decoded = this.decodeActionByName(short, innerBytes, false);
        return {
          kind,
          msgId,
          methodName,
          payload: decoded,
          actions: [{ name: short, data: decoded }],
        };
      }

      return { kind, msgId, methodName, payload: {} };
    }

    // Response decoding
    const resType = this.resolveResponseTypeName(methodName);
    const payload = resType ? this.decodeMessageObject(resType, innerBytes) : {};

    if (methodName.endsWith('syncGame')) {
      const restore = payload.game_restore as
        | { actions?: { step?: number; name?: string; data?: Uint8Array }[] }
        | undefined;
      const actions: DecodedAction[] = (restore?.actions ?? []).map((a) => ({
        name: String(a.name ?? ''),
        step: a.step,
        data: this.decodeActionByName(String(a.name ?? ''), a.data ?? new Uint8Array(0), true),
      }));
      return { kind, msgId, methodName, payload, actions };
    }

    if (methodName.endsWith('fetchGameRecord')) {
      const dataBytes = payload.data as Uint8Array | undefined;
      const actions =
        dataBytes && dataBytes.length > 0 ? this.decodeGameDetailRecordsBytes(dataBytes) : [];
      return { kind, msgId, methodName, payload, actions };
    }

    return { kind, msgId, methodName, payload };
  }

  /**
   * Decode raw `GameDetailRecords` bytes (from `ResFetchGameRecord.data` or downloaded `data_url`).
   * Supports both legacy `records[]` and modern `version 210715` `actions[]` formats.
   */
  public decodeGameDetailRecordsBytes(dataBytes: Uint8Array): DecodedAction[] {
    const actions: DecodedAction[] = [];
    if (!dataBytes || dataBytes.length === 0) return actions;

    try {
      let detailBytes = dataBytes;
      try {
        const outer = this.decodeMessageObject('lq.Wrapper', dataBytes);
        const unwrapped = outer.data as Uint8Array | undefined;
        if (unwrapped && unwrapped.length > 0 && String(outer.name ?? '').includes('GameDetailRecords')) {
          detailBytes = unwrapped;
        }
      } catch {
        // dataBytes may already be raw GameDetailRecords (without outer lq.Wrapper)
      }

      const details = this.decodeMessageObject('lq.GameDetailRecords', detailBytes);
      const records = (details.records as Uint8Array[]) ?? [];
      if (records.length > 0) {
        for (let i = 0; i < records.length; i++) {
          const recWrapper = this.decodeMessageObject('lq.Wrapper', records[i]);
          const recName = String(recWrapper.name ?? '');
          const recData = (recWrapper.data as Uint8Array) ?? new Uint8Array(0);
          const shortName = recName.startsWith('.lq.') ? recName.slice(4) : recName;
          actions.push({
            name: shortName,
            step: i,
            data: this.decodeActionByName(shortName, recData, false),
          });
        }
        return actions;
      }

      const rawActions =
        (details.actions as { passed?: number; type?: number; result?: Uint8Array }[]) ?? [];
      for (let i = 0; i < rawActions.length; i++) {
        const item = rawActions[i];
        if (!item?.result || item.result.length === 0) continue;
        if (item.type !== undefined && item.type !== 1) continue;
        const recWrapper = this.decodeMessageObject('lq.Wrapper', item.result);
        const recName = String(recWrapper.name ?? '');
        const recData = (recWrapper.data as Uint8Array) ?? new Uint8Array(0);
        const shortName = recName.startsWith('.lq.') ? recName.slice(4) : recName;
        if (!shortName) continue;
        actions.push({
          name: shortName,
          step: i,
          data: this.decodeActionByName(shortName, recData, false),
        });
      }
    } catch {
      // Malformed or encrypted record payload
    }
    return actions;
  }
}
