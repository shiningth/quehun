import { describe, expect, it } from 'vitest';
import {
  calculateChiitoiShanten,
  calculateKokushiShanten,
  calculateShanten,
  calculateStandardShanten,
} from '../src/core/shanten';
import { parseMpsz, tilesToCounts } from '../src/core/tiles';

function shantenOf(mpsz: string, meldCount = 0) {
  return calculateShanten(tilesToCounts(parseMpsz(mpsz)), meldCount);
}

describe('Shanten calculation', () => {
  it('computes standard shanten for 13/14-tile closed hands', () => {
    // Complete hand (14 tiles -> -1)
    expect(calculateStandardShanten(tilesToCounts(parseMpsz('123m456p789s111z22z')))).toBe(-1);
    // Tenpai (13 tiles -> 0)
    expect(calculateStandardShanten(tilesToCounts(parseMpsz('123m456p789s23p11z')))).toBe(0);
    // 1-shanten
    expect(calculateStandardShanten(tilesToCounts(parseMpsz('123m456p78s24p117z')))).toBe(1);
    // 2-shanten
    expect(calculateStandardShanten(tilesToCounts(parseMpsz('12m456p79s24p1167z')))).toBe(2);
    // Maximum standard shanten (13 completely disconnected tiles -> 8)
    expect(calculateStandardShanten(tilesToCounts(parseMpsz('159m159p159s1234z')))).toBe(8);
  });

  it('handles melds and enforces standard-only when meldCount > 0', () => {
    // 2 melds (7 tiles left -> tenpai)
    const twoMelds = shantenOf('456p78s11z', 2);
    expect(twoMelds.standard).toBe(0);
    expect(twoMelds.chiitoi).toBe(Infinity);
    expect(twoMelds.kokushi).toBe(Infinity);
    expect(twoMelds.shanten).toBe(0);

    // 4 melds (1 tile tanki tenpai -> 0)
    expect(shantenOf('5z', 4).shanten).toBe(0);
    // 4 melds + pair (2 tiles complete -> -1)
    expect(shantenOf('55z', 4).shanten).toBe(-1);
  });

  it('computes chiitoitsu shanten accurately including 4-of-a-kind penalty', () => {
    // 6 pairs + 1 floating = tenpai (0)
    expect(calculateChiitoiShanten(tilesToCounts(parseMpsz('1133m5577p2244s9s')))).toBe(0);
    // 4 copies of 1m only counts as 1 pair and reduces distinct kinds (6 kinds -> +1 penalty)
    // 1111m 22m 33p 44p 55s 6z -> 5 pairs, 6 kinds -> 6 - 5 + (7 - 6) = 2
    expect(calculateChiitoiShanten(tilesToCounts(parseMpsz('111122m3344p55s6z')))).toBe(2);
    // Melded hand cannot be chiitoitsu
    expect(calculateChiitoiShanten(tilesToCounts(parseMpsz('1133m5577p22s')), 1)).toBe(Infinity);
  });

  it('computes kokushi musou shanten accurately', () => {
    // 13-way wait (0 shanten)
    expect(calculateKokushiShanten(tilesToCounts(parseMpsz('19m19p19s1234567z')))).toBe(0);
    // 12 terminals/honors with a pair -> 0 shanten
    expect(calculateKokushiShanten(tilesToCounts(parseMpsz('119m19p19s123456z')))).toBe(0);
    // Missing 2 terminals
    expect(calculateKokushiShanten(tilesToCounts(parseMpsz('19m19p1s123456z23m')))).toBe(2);
    // Melded hand cannot be kokushi
    expect(calculateKokushiShanten(tilesToCounts(parseMpsz('19m19p19s1234z')), 1)).toBe(Infinity);
  });
});
