import type { MjaiEvent } from '../shared/mjai';

/**
 * Built-in 4-player Riichi Mahjong replay sample (2 rounds):
 * - Round 1 (东1局): Tile efficiency, 1-shanten good-wait selection, and Riichi.
 * - Round 2 (东2局): Opponent Riichi defense vs pushing, demonstrating Genbutsu folding.
 */
const SAMPLE_EVENTS: MjaiEvent[] = [
  { type: 'start_game', names: ['雀士(自家)', '东海林', '花城', '西园寺'] },

  // ===== Round 1: East 1 =====
  {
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
      ['1m', '4m', '7m', '2p', '8p', '1s', '5s', '8s', 'S', 'W', 'P', 'F', 'C'],
      ['1m', '9m', '2p', '3p', '9p', '2s', '6s', '8s', '9s', 'E', 'S', 'P', 'C'],
      ['4m', '6m', '8m', '1p', '5p', '8p', '2s', '5sr', '6s', '7s', 'W', 'N', 'F'],
    ],
  },
  // Turn 1
  { type: 'tsumo', actor: 0, pai: '4m' },
  { type: 'dahai', actor: 0, pai: 'N', tsumogiri: false },
  { type: 'tsumo', actor: 1, pai: '9m' },
  { type: 'dahai', actor: 1, pai: 'C', tsumogiri: false },
  { type: 'tsumo', actor: 2, pai: '7p' },
  { type: 'dahai', actor: 2, pai: '9p', tsumogiri: false },
  { type: 'tsumo', actor: 3, pai: '3m' },
  { type: 'dahai', actor: 3, pai: '1p', tsumogiri: false },

  // Turn 2
  { type: 'tsumo', actor: 0, pai: '5s' },
  { type: 'dahai', actor: 0, pai: 'E', tsumogiri: false },
  { type: 'tsumo', actor: 1, pai: '6p' },
  { type: 'dahai', actor: 1, pai: 'S', tsumogiri: false },
  { type: 'tsumo', actor: 2, pai: '4s' },
  { type: 'dahai', actor: 2, pai: '1m', tsumogiri: false },
  { type: 'tsumo', actor: 3, pai: '1s' },
  { type: 'dahai', actor: 3, pai: 'W', tsumogiri: false },

  // Turn 3 (Hero draws 6p -> classic shape choice: cut 9s vs 7p vs 5m)
  { type: 'tsumo', actor: 0, pai: '6p' },
  { type: 'dahai', actor: 0, pai: '9s', tsumogiri: false },
  { type: 'tsumo', actor: 1, pai: '3p' },
  { type: 'dahai', actor: 1, pai: 'W', tsumogiri: false },
  { type: 'tsumo', actor: 2, pai: '8m' },
  { type: 'dahai', actor: 2, pai: '9m', tsumogiri: false },
  { type: 'tsumo', actor: 3, pai: '2p' },
  { type: 'dahai', actor: 3, pai: 'N', tsumogiri: false },

  // Turn 4 (Hero draws 7s -> 1-shanten, intentional slight blunder cutting 5m instead of 7s/4p? No, let's make Turn 4 draw 6s for tenpai!)
  { type: 'tsumo', actor: 0, pai: '6s' },
  { type: 'dahai', actor: 0, pai: '7s', tsumogiri: false },
  { type: 'tsumo', actor: 1, pai: '2s' },
  { type: 'dahai', actor: 1, pai: 'P', tsumogiri: false },
  { type: 'tsumo', actor: 2, pai: '1p' },
  { type: 'dahai', actor: 2, pai: '1p', tsumogiri: true },
  { type: 'tsumo', actor: 3, pai: '4p' },
  { type: 'dahai', actor: 3, pai: 'F', tsumogiri: false },

  // Turn 5 (Hero draws 5p -> tenpai & riichi)
  { type: 'tsumo', actor: 0, pai: '5p' },
  { type: 'reach', actor: 0 },
  { type: 'dahai', actor: 0, pai: '5m', tsumogiri: false },
  { type: 'reach_accepted', actor: 0 },
  { type: 'hora', actor: 0, target: 0, deltas: [12000, -4000, -4000, -4000] },
  { type: 'end_kyoku' },

  // ===== Round 2: East 2 (Opponent Riichi Attack/Defense) =====
  {
    type: 'start_kyoku',
    bakaze: 'E',
    dora_marker: '4s',
    kyoku: 2,
    honba: 0,
    kyotaku: 0,
    oya: 1,
    scores: [37000, 21000, 21000, 21000],
    tehais: [
      ['1m', '4m', '8m', '2p', '6p', '9p', '1s', '3s', '7s', '9s', 'E', 'W', 'C'],
      ['2m', '3m', '4m', '4p', '5pr', '6p', '2s', '3s', '4s', '5s', '6s', '7s', '7s'],
      ['5m', '6m', '7m', '1p', '3p', '7p', '8p', '2s', '6s', '8s', 'S', 'N', 'P'],
      ['2m', '7m', '9m', '1p', '5p', '8p', '9p', '4s', '5sr', '8s', 'E', 'F', 'C'],
    ],
  },
  // Turn 1: Player 1 discards 9p (becomes Genbutsu for Hero)
  { type: 'tsumo', actor: 1, pai: '9p' },
  { type: 'dahai', actor: 1, pai: '9p', tsumogiri: true },
  { type: 'tsumo', actor: 2, pai: '4p' },
  { type: 'dahai', actor: 2, pai: 'S', tsumogiri: false },
  { type: 'tsumo', actor: 3, pai: '3p' },
  { type: 'dahai', actor: 3, pai: 'E', tsumogiri: false },
  { type: 'tsumo', actor: 0, pai: '5m' },
  { type: 'dahai', actor: 0, pai: 'C', tsumogiri: false },

  // Turn 2: Player 1 (dealer) declares fast Riichi! Discards 2m.
  { type: 'tsumo', actor: 1, pai: '8s' },
  { type: 'reach', actor: 1 },
  { type: 'dahai', actor: 1, pai: '8s', tsumogiri: true },
  { type: 'reach_accepted', actor: 1 },
  { type: 'tsumo', actor: 2, pai: '5p' },
  { type: 'dahai', actor: 2, pai: '8s', tsumogiri: false },
  { type: 'tsumo', actor: 3, pai: '6p' },
  { type: 'dahai', actor: 3, pai: '8s', tsumogiri: false },
  // Hero draws 5p (dangerous musuji!) while having 8s? No, hero has 1m,4m,5m,8m,2p,6p,9p,1s,3s,7s,9s,E,W + 5p.
  //Wait: player 1's discards so far are 8s! Let's also have player 1 discard 9p on turn 1 so Hero holds Genbutsu 9p!
  { type: 'tsumo', actor: 0, pai: '3p' },
  { type: 'dahai', actor: 0, pai: '5m', tsumogiri: false }, // Intentional blunder pushing 5m instead of folding!

  // Turn 3
  { type: 'tsumo', actor: 1, pai: '1p' },
  { type: 'dahai', actor: 1, pai: '1p', tsumogiri: true },
  { type: 'tsumo', actor: 2, pai: '9s' },
  { type: 'dahai', actor: 2, pai: 'P', tsumogiri: false },
  { type: 'tsumo', actor: 3, pai: '2s' },
  { type: 'dahai', actor: 3, pai: 'F', tsumogiri: false },
  { type: 'tsumo', actor: 0, pai: '1p' },
  { type: 'dahai', actor: 0, pai: '1p', tsumogiri: true }, // Safe Genbutsu fold!
  { type: 'end_kyoku' },
  { type: 'end_game' },
];

export const SAMPLE_MJAI_REPLAY = SAMPLE_EVENTS.map((ev) => JSON.stringify(ev)).join('\n');
