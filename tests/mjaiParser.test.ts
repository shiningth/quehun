import { describe, expect, it } from 'vitest';
import { parseMjaiReplay } from '../src/core/mjaiParser';
import { SAMPLE_MJAI_REPLAY } from '../src/core/sampleReplays';

describe('mjai Replay Parser', () => {
  it('parses the built-in sample replay cleanly and produces EV analysis per turn', () => {
    const parsed = parseMjaiReplay(SAMPLE_MJAI_REPLAY, 0, 450);

    expect(parsed.playerNames).toHaveLength(4);
    expect(parsed.rounds).toHaveLength(2);
    expect(parsed.totalDecisions).toBeGreaterThanOrEqual(7);

    const round1 = parsed.rounds[0];
    expect(round1.roundLabel).toContain('东1局');
    expect(round1.frames.length).toBe(5);
    expect(round1.frames[0].state.doraIndicators).toHaveLength(1);
    expect(round1.frames[0].analysis.discards.length).toBeGreaterThan(0);

    const round2 = parsed.rounds[1];
    expect(round2.roundLabel).toContain('东2局');
    // Turn 2 in Round 2 has opponent 1 in Riichi
    const riichiFrame = round2.frames[1];
    expect(riichiFrame.state.players[1].isRiichi).toBe(true);
    // Hero holds Genbutsu 9p so folding should be among top safe discards
    expect(
      riichiFrame.analysis.discards.some((d) => d.safety.level === 'safe')
    ).toBe(true);
  });

  it('forwards strategy config to per-turn EV analysis', () => {
    const avoid4thParsed = parseMjaiReplay(SAMPLE_MJAI_REPLAY, 0, 450, {
      rankTier: 'jade_throne',
      playStyle: 'avoid4th',
      mortalWeight: 85,
    });
    const bigHandParsed = parseMjaiReplay(SAMPLE_MJAI_REPLAY, 0, 450, {
      rankTier: 'bronze_silver',
      playStyle: 'bigHand',
      mortalWeight: 55,
    });

    const fAvoid = avoid4thParsed.rounds[1].frames[1];
    const fBig = bigHandParsed.rounds[1].frames[1];
    expect(fAvoid.analysis.discards[0].expectedWinScore).toBeLessThan(
      fBig.analysis.discards[0].expectedWinScore
    );
  });

  it('rejects 3-player Sanma replays with a clear error message', () => {
    const sanmaJsonl = JSON.stringify({
      type: 'start_kyoku',
      bakaze: 'E',
      dora_marker: '3p',
      kyoku: 1,
      honba: 0,
      kyotaku: 0,
      oya: 0,
      scores: [35000, 35000, 35000],
      tehais: [
        ['1m', '9m', '2p', '3p', '4p', '5p', '6p', '7s', '8s', '9s', 'E', 'E', 'C'],
        ['?', '?', '?', '?', '?', '?', '?', '?', '?', '?', '?', '?', '?'],
        ['?', '?', '?', '?', '?', '?', '?', '?', '?', '?', '?', '?', '?'],
      ],
    });

    expect(() => parseMjaiReplay(sanmaJsonl, 0, 450)).toThrow(/三麻/);
  });
});
