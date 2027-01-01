import type { Redis } from '@upstash/redis';
import { describe, it, expect } from 'vitest';
import { recordVisitor, visitorCode, visitorFields, visitorKind } from '@/lib/analytics/visitors';

const IP = '203.0.113.7';
const UA = 'Some Browser/1.0';

// Just enough Redis: SET NX, GET, PFADD (exact here), HINCRBY, EXPIRE.
function fakeRedis() {
  const strings = new Map<string, string>();
  const seen = new Set<string>();
  const counts: Record<string, number> = {};
  const ttl: Record<string, number> = {};
  const redis = {
    set: async (k: string, v: string, o: { ex: number }) => {
      if (!strings.has(k)) strings.set(k, v);
      ttl[k] = o.ex;
    },
    get: async (k: string) => strings.get(k) ?? null,
    hlen: async () => 0,
    pipeline: () => {
      const out: number[] = [];
      return {
        pfadd: (k: string, e: string) => {
          out.push(seen.has(`${k} ${e}`) ? 0 : 1);
          seen.add(`${k} ${e}`);
        },
        hincrby: (k: string, f: string) => {
          counts[`${k} ${f}`] = (counts[`${k} ${f}`] ?? 0) + 1;
          out.push(1);
        },
        expire: (k: string, s: number) => {
          ttl[k] = s;
          out.push(1);
        },
        exec: async () => out,
      };
    },
  } as unknown as Redis;
  return { redis, strings, seen, counts, ttl };
}

describe('visitorKind / visitorFields', () => {
  it('splits web callers and ignores bots', () => {
    expect(visitorKind('ios', 'embed')).toBe('ios');
    expect(visitorKind('web', 'direct')).toBe('direct');
    expect(visitorKind('bot', 'site')).toBeNull();
  });

  it('gives a country to people only, and only a well-formed one', () => {
    expect(visitorFields('site', 'il')).toEqual(['u:site', 'ucountry:IL']);
    expect(visitorFields('direct', 'IL')).toEqual(['u:direct']);
    expect(visitorFields('ios', 'x:y')).toEqual(['u:ios']);
  });
});

describe('visitorCode', () => {
  it('depends on the salt, the address and the browser', async () => {
    const codes = await Promise.all([
      visitorCode('a', IP, UA),
      visitorCode('b', IP, UA),
      visitorCode('a', '203.0.113.8', UA),
      visitorCode('a', IP, 'Other/1'),
    ]);
    expect(new Set(codes).size).toBe(4);
    expect(await visitorCode('a', IP, UA)).toBe(codes[0]);
  });
});

describe('recordVisitor', () => {
  it('counts a visitor once a day, again the next day, and stores no IP or browser', async () => {
    const f = fakeRedis();
    const d1 = new Date('2026-11-03T12:00:00Z');
    const d2 = new Date('2026-11-04T12:00:00Z');
    await recordVisitor(f.redis, IP, UA, ['u:site'], d1);
    await recordVisitor(f.redis, IP, UA, ['u:site', 'uref:a.example'], d1);
    await recordVisitor(f.redis, '203.0.113.8', UA, ['u:site'], d1);
    await recordVisitor(f.redis, IP, UA, ['u:site'], d2);
    expect(f.counts).toEqual({
      'stats:2026-11-03 u:site': 2,
      'stats:2026-11-03 uref:a.example': 1,
      'stats:2026-11-04 u:site': 1,
    });
    const salts = Array.from(f.strings.values());
    expect(new Set(salts).size).toBe(2);
    const stored = JSON.stringify([...salts, ...Array.from(f.seen), f.counts]);
    expect(stored).not.toContain('203.0.113');
    expect(stored).not.toContain('Some Browser');
    for (const k of ['stats-salt:2026-11-03', 'stats-visitors:2026-11-03']) {
      expect(f.ttl[k]).toBeLessThanOrEqual(26 * 3600);
    }
  });

  it('does nothing without an address', async () => {
    const f = fakeRedis();
    await recordVisitor(f.redis, null, UA, ['u:site']);
    expect(f.counts).toEqual({});
  });
});
