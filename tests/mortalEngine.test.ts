import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MortalMjaiEngine, parseMortalResponseScores } from '../electron/mortalEngine';

describe('Mortal mjai Engine Bridge', () => {
  it('parses q_values and dahai recommendations into normalized tile scores', () => {
    const scores = parseMortalResponseScores({
      type: 'dahai',
      actor: 0,
      pai: '5mr',
      meta: {
        q_values: {
          '5mr': 0.85,
          '9s': -0.15,
          E: 0.35,
        },
      },
    });
    expect(scores).not.toBeNull();
    expect(scores!['4r']).toBe(100);
    expect(scores!['26']).toBe(0);
    expect(scores!['27']).toBe(50);
  });

  it('spawns a mock mjai bot script, evaluates turn, and terminates cleanly', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quehun-mortal-test-'));
    const mockScript = path.join(tmpDir, 'mock_mortal.js');
    await fs.writeFile(
      mockScript,
      `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const ev = JSON.parse(line);
  if (ev.type === 'tsumo' && ev.actor === 0) {
    process.stdout.write(JSON.stringify({
      type: 'dahai',
      actor: 0,
      pai: '9s',
      tsumogiri: false,
      meta: { q_values: { '9s': 1.2, '7s': 0.2 } }
    }) + '\\n');
  }
});
`,
      'utf-8'
    );

    try {
      const engine = new MortalMjaiEngine();
      const res = await engine.testEngine({
        enabled: true,
        executablePath: mockScript,
        modelPath: '',
        useGpu: false,
      });
      expect(res.ok).toBe(true);
      expect(res.sampleScores).toBeDefined();
      expect(res.sampleScores!['26']).toBe(100);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('ignores non-decision "none" acks, keeps new child ready across rapid restarts, and avoids EPIPE after exit', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quehun-mortal-race-'));
    const slowExitScript = path.join(tmpDir, 'slow_exit.js');
    const ackBotScript = path.join(tmpDir, 'ack_bot.js');

    await fs.writeFile(
      slowExitScript,
      `setInterval(() => {}, 1000);`,
      'utf-8'
    );
    await fs.writeFile(
      ackBotScript,
      `
const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const ev = JSON.parse(line);
  if (ev.type === 'start_game' || ev.type === 'start_kyoku') {
    process.stdout.write(JSON.stringify({ type: 'none' }) + '\\n');
  } else if (ev.type === 'tsumo') {
    process.stdout.write(JSON.stringify({
      type: 'dahai',
      actor: 0,
      pai: '4m',
      tsumogiri: false,
      meta: { q_values: { '4m': 1.0, '9s': 0.1 } }
    }) + '\\n');
  } else if (ev.type === 'quit') {
    process.exit(0);
  }
});
`,
      'utf-8'
    );

    const engine = new MortalMjaiEngine();
    try {
      await engine.configureAndStart({
        enabled: true,
        executablePath: slowExitScript,
        modelPath: '',
        useGpu: false,
      });
      const started = await engine.configureAndStart({
        enabled: true,
        executablePath: ackBotScript,
        modelPath: '',
        useGpu: false,
      });
      expect(started).toBe(true);

      // Give any old child exit events time to fire
      await new Promise((r) => setTimeout(r, 80));
      expect(engine.isReady()).toBe(true);

      engine.sendEvent({ type: 'start_game', names: ['P0', 'P1', 'P2', 'P3'] });
      engine.sendEvent({
        type: 'start_kyoku',
        bakaze: 'E',
        dora_marker: '3p',
        kyoku: 1,
        honba: 0,
        kyotaku: 0,
        oya: 0,
        scores: [25000, 25000, 25000, 25000],
        tehais: [
          ['2m', '3m', '5m', '4p', '5pr', '6p', '7p', '3s', '4s', '7s', '9s', 'E', 'N'],
          new Array<string>(13).fill('?'),
          new Array<string>(13).fill('?'),
          new Array<string>(13).fill('?'),
        ],
      });
      const scores = await engine.evaluateTurnEvent({ type: 'tsumo', actor: 0, pai: '4m' }, 2000);
      expect(scores).not.toBeNull();
      expect(scores!['3']).toBe(100);

      // Trigger exit and confirm writing afterwards does not throw EPIPE
      engine.sendEvent({ type: 'end_game' });
      engine.stop();
      expect(() => engine.sendEvent({ type: 'end_game' })).not.toThrow();
    } finally {
      engine.stop();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
