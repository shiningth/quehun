import { describe, expect, it } from 'vitest';
import {
  buildMatchSummaryMessages,
  buildTurnCoachMessages,
  makeMatchSummaryCacheKey,
  makeTurnCacheKey,
} from '../src/core/coachPrompt';
import { parseMjaiReplay } from '../src/core/mjaiParser';
import { SAMPLE_MJAI_REPLAY } from '../src/core/sampleReplays';

describe('LLM Coach Prompt Builder', () => {
  it('builds structured turn prompt containing exact EV, shanten, ukeire, and safety details', () => {
    const replay = parseMjaiReplay(SAMPLE_MJAI_REPLAY, 0, 450);
    const riichiFrame = replay.rounds[1].frames[1];

    const msgs = buildTurnCoachMessages({
      state: riichiFrame.state,
      analysis: riichiFrame.analysis,
      roundLabel: riichiFrame.roundLabel,
      actualAction: riichiFrame.actualAction,
      focusDiscard: riichiFrame.analysis.discards[0],
    });

    expect(msgs).toHaveLength(2);
    expect(msgs[0].role).toBe('system');
    expect(msgs[1].role).toBe('user');
    expect(msgs[1].content).toContain('【已立直】');
    expect(msgs[1].content).toContain('NetEV=');
    expect(msgs[1].content).toContain('一阶进张=');
    expect(msgs[1].content).toContain('放铳率=');
    expect(msgs[1].content).toContain('东2局');
  });

  it('builds match summary prompt with mistake breakdown', () => {
    const replay = parseMjaiReplay(SAMPLE_MJAI_REPLAY, 0, 450);
    const msgs = buildMatchSummaryMessages(replay);

    expect(msgs).toHaveLength(2);
    expect(msgs[1].content).toContain('总评估决策巡数');
    expect(msgs[1].content).toContain('首选一致率');
    expect(msgs[1].content).toContain('Top');
  });

  it('produces deterministic cache keys sensitive to model and focus discard', () => {
    const replay = parseMjaiReplay(SAMPLE_MJAI_REPLAY, 0, 450);
    const frame = replay.rounds[0].frames[0];

    const k1 = makeTurnCacheKey({
      state: frame.state,
      roundLabel: frame.roundLabel,
      focusDiscard: frame.analysis.discards[0],
      actualAction: frame.actualAction,
      model: 'workbuddy/deepseek-v4.1-flash',
    });
    const k2 = makeTurnCacheKey({
      state: frame.state,
      roundLabel: frame.roundLabel,
      focusDiscard: frame.analysis.discards[0],
      actualAction: frame.actualAction,
      model: 'workbuddy/deepseek-v4.1-flash',
    });
    const k3 = makeTurnCacheKey({
      state: frame.state,
      roundLabel: frame.roundLabel,
      focusDiscard: frame.analysis.discards[1],
      actualAction: frame.actualAction,
      model: 'workbuddy/deepseek-v4.1-flash',
    });
    const k4 = makeTurnCacheKey({
      state: frame.state,
      roundLabel: frame.roundLabel,
      focusDiscard: frame.analysis.discards[0],
      actualAction: frame.actualAction,
      model: 'workbuddy/deepseek-v4.1-flash',
      strategy: { rankTier: 'jade_throne', playStyle: 'avoid4th', mortalWeight: 85 },
      engineSource: 'mortal+math-ev',
    });
    const ks = makeMatchSummaryCacheKey(replay, 'qwen2.5:7b');

    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).not.toBe(k4);
    expect(ks).toContain('summary:qwen2.5:7b');

    const dynamicMsgs = buildTurnCoachMessages({
      state: frame.state,
      analysis: frame.analysis,
      roundLabel: frame.roundLabel,
      strategy: { rankTier: 'jade_throne', playStyle: 'avoid4th', mortalWeight: 85 },
    });
    expect(dynamicMsgs[0].content).toContain('Mortal (85%) + 数学 EV (15%)');
  });
});
