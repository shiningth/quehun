import { describe, expect, it } from 'vitest';
import {
  LiqiPacketDecoder,
  parseMajsoulPaipuUrl,
  xorActionPayload,
} from '../src/core/liqiDecoder';

function buildFrame(type: number, msgId: number | null, wrapperBytes: Uint8Array): Uint8Array {
  if (type === 0x01) {
    const out = new Uint8Array(1 + wrapperBytes.length);
    out[0] = 0x01;
    out.set(wrapperBytes, 1);
    return out;
  }
  const out = new Uint8Array(3 + wrapperBytes.length);
  out[0] = type;
  out[1] = (msgId ?? 0) & 0xff;
  out[2] = ((msgId ?? 0) >> 8) & 0xff;
  out.set(wrapperBytes, 3);
  return out;
}

describe('Liqi Protobuf Packet Decoder', () => {
  it('decodes XOR-encrypted live ActionPrototype Notify frames with real ActionNewRound fields', () => {
    const decoder = new LiqiPacketDecoder();
    const ActionNewRound = decoder.lookupType('lq.ActionNewRound')!;
    const ActionPrototype = decoder.lookupType('lq.ActionPrototype')!;

    const rawNewRound = ActionNewRound.encode(
      ActionNewRound.create({
        chang: 0,
        ju: 0,
        ben: 0,
        tiles: ['1m', '2m', '3m', '4p', '0p', '6p', '7s', '8s', '9s', '1z', '1z', '5z', '5z'],
        dora: '3p',
        scores: [25000, 25000, 25000, 25000],
        left_tile_count: 70,
      })
    ).finish();

    const encrypted = xorActionPayload(rawNewRound);
    const protoBytes = ActionPrototype.encode(
      ActionPrototype.create({
        step: 1,
        name: 'ActionNewRound',
        data: encrypted,
      })
    ).finish();

    const wrapperBytes = decoder.encodeWrapper('.lq.ActionPrototype', protoBytes);
    const frame = buildFrame(0x01, null, wrapperBytes);

    const decoded = decoder.decodeFrame(frame);
    expect(decoded).not.toBeNull();
    expect(decoded!.kind).toBe('notify');
    expect(decoded!.actions).toHaveLength(1);
    expect(decoded!.actions![0].name).toBe('ActionNewRound');
    expect(decoded!.actions![0].data.dora).toBe('3p');
    expect(decoded!.actions![0].data.tiles).toHaveLength(13);
  });

  it('tracks 0x02 Request msgId and decodes matching 0x03 authGame & RecordNewRound/RecordDealTile Responses', () => {
    const decoder = new LiqiPacketDecoder();
    const ReqAuthGame = decoder.lookupType('lq.ReqAuthGame')!;
    const ResAuthGame = decoder.lookupType('lq.ResAuthGame')!;
    const ResFetchGameRecord = decoder.lookupType('lq.ResFetchGameRecord')!;
    const GameDetailRecords = decoder.lookupType('lq.GameDetailRecords')!;
    const RecordNewRound = decoder.lookupType('lq.RecordNewRound')!;
    const RecordDealTile = decoder.lookupType('lq.RecordDealTile')!;

    // 1. Send 0x02 Request for authGame (msgId = 42)
    const reqBytes = ReqAuthGame.encode(
      ReqAuthGame.create({ account_id: 8888, token: 'tok', game_uuid: 'uuid-1' })
    ).finish();
    const reqFrame = buildFrame(0x02, 42, decoder.encodeWrapper('.lq.FastTest.authGame', reqBytes));
    const reqDecoded = decoder.decodeFrame(reqFrame);
    expect(reqDecoded!.kind).toBe('request');
    expect(reqDecoded!.payload.account_id).toBe(8888);

    // 2. Receive 0x03 Response for msgId = 42
    const resAuthBytes = ResAuthGame.encode(
      ResAuthGame.create({
        seat_list: [100, 8888, 200, 300],
        players: [
          { account_id: 100, nickname: 'A' },
          { account_id: 8888, nickname: 'Hero' },
          { account_id: 200, nickname: 'C' },
          { account_id: 300, nickname: 'D' },
        ],
        game_config: { category: 2 },
      })
    ).finish();
    const resFrame = buildFrame(0x03, 42, decoder.encodeWrapper('', resAuthBytes));
    const resDecoded = decoder.decodeFrame(resFrame);
    expect(resDecoded!.kind).toBe('response');
    expect(resDecoded!.methodName).toBe('.lq.FastTest.authGame');
    expect(resDecoded!.payload.seat_list).toEqual([100, 8888, 200, 300]);

    // 3. fetchGameRecord with plaintext RecordNewRound & RecordDealTile
    const newRoundBytes = RecordNewRound.encode(
      RecordNewRound.create({
        chang: 0,
        ju: 0,
        ben: 0,
        dora: '4p',
        scores: [25000, 25000, 25000, 25000],
        tiles0: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '1z', '5z', '5z'],
        tiles1: ['1p', '2p', '3p', '4m', '5m', '6m', '1s', '2s', '3s', '2z', '2z', '6z', '6z'],
      })
    ).finish();
    const dealBytes = RecordDealTile.encode(
      RecordDealTile.create({ seat: 1, tile: '5s', left_tile_count: 68 })
    ).finish();

    const detailsBytes = GameDetailRecords.encode(
      GameDetailRecords.create({
        records: [
          decoder.encodeWrapper('.lq.RecordNewRound', newRoundBytes),
          decoder.encodeWrapper('.lq.RecordDealTile', dealBytes),
        ],
      })
    ).finish();
    const outerDetailsWrapper = decoder.encodeWrapper('.lq.GameDetailRecords', detailsBytes);
    const fetchResBytes = ResFetchGameRecord.encode(
      ResFetchGameRecord.create({
        head: { uuid: 'rec-1' },
        data: outerDetailsWrapper,
      })
    ).finish();

    const reqRecFrame = buildFrame(
      0x02,
      99,
      decoder.encodeWrapper('.lq.Lobby.fetchGameRecord', new Uint8Array(0))
    );
    decoder.decodeFrame(reqRecFrame);
    const resRecFrame = buildFrame(0x03, 99, decoder.encodeWrapper('', fetchResBytes));
    const recDecoded = decoder.decodeFrame(resRecFrame);
    expect(recDecoded!.actions).toHaveLength(2);
    expect(recDecoded!.actions![0].name).toBe('RecordNewRound');
    expect(recDecoded!.actions![0].data.tiles0).toHaveLength(13);
    expect(recDecoded!.actions![1].name).toBe('RecordDealTile');
    expect(recDecoded!.actions![1].data.tile).toBe('5s');
  });

  it('parses Majsoul paipu URLs, bare IDs, and shared Chinese prefixes', () => {
    const fromShare = parseMajsoulPaipuUrl(
      '雀魂牌谱:https://game.maj-soul.com/1/?paipu=260821-808509a0-1524-412d-a16d-dd576659b166_a6167396'
    );
    expect(fromShare).toEqual({
      url: 'https://game.maj-soul.com/1/?paipu=260821-808509a0-1524-412d-a16d-dd576659b166_a6167396',
      paipuId: '260821-808509a0-1524-412d-a16d-dd576659b166_a6167396',
      uuid: '260821-808509a0-1524-412d-a16d-dd576659b166',
    });

    const fromBare = parseMajsoulPaipuUrl(
      '260821-808509a0-1524-412d-a16d-dd576659b166_a6167396'
    );
    expect(fromBare?.url).toBe(
      'https://game.maj-soul.com/1/?paipu=260821-808509a0-1524-412d-a16d-dd576659b166_a6167396'
    );

    expect(parseMajsoulPaipuUrl('not a valid link')).toBeNull();
  });

  it('decodes modern version 210715 GameDetailRecords.actions[] with doras field', () => {
    const decoder = new LiqiPacketDecoder();
    const GameDetailRecords = decoder.lookupType('lq.GameDetailRecords')!;
    const RecordNewRound = decoder.lookupType('lq.RecordNewRound')!;
    const RecordDealTile = decoder.lookupType('lq.RecordDealTile')!;

    const newRoundBytes = RecordNewRound.encode(
      RecordNewRound.create({
        chang: 0,
        ju: 1,
        ben: 0,
        doras: ['2m'],
        scores: [25000, 25000, 25000, 25000],
        tiles0: ['1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '1z', '1z', '5z', '5z'],
        tiles1: ['1p', '2p', '3p', '4m', '5m', '6m', '1s', '2s', '3s', '2z', '2z', '6z', '6z', '3z'],
      })
    ).finish();

    const dealBytes = RecordDealTile.encode(
      RecordDealTile.create({ seat: 2, tile: '7p', left_tile_count: 69 })
    ).finish();

    const detailsBytes = GameDetailRecords.encode(
      GameDetailRecords.create({
        version: 210715,
        actions: [
          { type: 1, result: decoder.encodeWrapper('.lq.RecordNewRound', newRoundBytes) },
          { type: 2, passed: 10 },
          { type: 1, result: decoder.encodeWrapper('.lq.RecordDealTile', dealBytes) },
        ],
      })
    ).finish();

    const wrapped = decoder.encodeWrapper('.lq.GameDetailRecords', detailsBytes);
    const decoded = decoder.decodeGameDetailRecordsBytes(wrapped);
    expect(decoded).toHaveLength(2);
    expect(decoded[0].name).toBe('RecordNewRound');
    expect(decoded[0].data.doras).toEqual(['2m']);
    expect(decoded[1].name).toBe('RecordDealTile');
    expect(decoded[1].data.tile).toBe('7p');
  });

  it('decodes RecordDealTile doras & zhenting array and RecordDiscardTile zhenting array with official field IDs', () => {
    const decoder = new LiqiPacketDecoder();
    const GameDetailRecords = decoder.lookupType('lq.GameDetailRecords')!;
    const RecordDealTile = decoder.lookupType('lq.RecordDealTile')!;
    const RecordDiscardTile = decoder.lookupType('lq.RecordDiscardTile')!;
    const ResFetchGameRecord = decoder.lookupType('lq.ResFetchGameRecord')!;

    const dealBytes = RecordDealTile.encode(
      RecordDealTile.create({
        seat: 0,
        tile: '3p',
        left_tile_count: 55,
        doras: ['3p', '9s'],
        zhenting: [false, true, false, false],
      })
    ).finish();
    const discardBytes = RecordDiscardTile.encode(
      RecordDiscardTile.create({
        seat: 0,
        tile: '1z',
        moqie: true,
        zhenting: [false, true, false, false],
      })
    ).finish();

    const detailsBytes = GameDetailRecords.encode(
      GameDetailRecords.create({
        version: 210715,
        actions: [
          { type: 1, result: decoder.encodeWrapper('.lq.RecordDealTile', dealBytes) },
          { type: 1, result: decoder.encodeWrapper('.lq.RecordDiscardTile', discardBytes) },
        ],
      })
    ).finish();

    const fetchResBytes = ResFetchGameRecord.encode(
      ResFetchGameRecord.create({
        head: { uuid: '260821-official-uuid' },
        data: decoder.encodeWrapper('.lq.GameDetailRecords', detailsBytes),
        data_url: 'https://mj-record.example/rec.bin',
      })
    ).finish();

    const reqFrame = buildFrame(
      0x02,
      105,
      decoder.encodeWrapper('.lq.Lobby.fetchGameRecord', new Uint8Array(0))
    );
    decoder.decodeFrame(reqFrame);
    const resFrame = buildFrame(0x03, 105, decoder.encodeWrapper('', fetchResBytes));
    const decoded = decoder.decodeFrame(resFrame);

    expect((decoded!.payload.head as { uuid?: string }).uuid).toBe('260821-official-uuid');
    expect(decoded!.payload.data_url).toBe('https://mj-record.example/rec.bin');
    expect(decoded!.actions).toHaveLength(2);
    expect(decoded!.actions![0].data.doras).toEqual(['3p', '9s']);
    expect(decoded!.actions![0].data.zhenting).toEqual([false, true, false, false]);
    expect(decoded!.actions![1].data.zhenting).toEqual([false, true, false, false]);
  });

  it('decodes client ReqChiPengGang pass request (cancel_operation: true)', () => {
    const decoder = new LiqiPacketDecoder();
    const ReqChiPengGang = decoder.lookupType('lq.ReqChiPengGang')!;
    const payload = ReqChiPengGang.encode(
      ReqChiPengGang.create({ type: 0, index: 0, cancel_operation: true })
    ).finish();

    const frame = buildFrame(
      0x02,
      208,
      decoder.encodeWrapper('.lq.FastTest.inputChiPengGang', payload)
    );
    const decoded = decoder.decodeFrame(frame);
    expect(decoded).not.toBeNull();
    expect(decoded!.kind).toBe('request');
    expect(decoded!.methodName).toBe('.lq.FastTest.inputChiPengGang');
    expect(decoded!.payload.cancel_operation).toBe(true);
  });
});
