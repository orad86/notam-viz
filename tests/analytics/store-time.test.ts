import type { Redis } from '@upstash/redis';
import { describe, it, expect } from 'vitest';
import { STATS_MAX_FIELDS } from '@/lib/server/config';
import { launchFields, recordLaunch, recordPageOpen } from '@/lib/analytics/store';
import { addDays, lastNDates, localTime, weekdayOf } from '@/lib/analytics/time';

describe('localTime (Israel)', () => {
  it('applies IST (UTC+2) in winter', () => {
    expect(localTime(new Date('2026-11-03T12:30:00Z'))).toEqual({
      date: '2026-11-03',
      hour: 14,
      minute: 30,
    });
  });

  it('applies IDT (UTC+3) in summer and rolls the date over', () => {
    expect(localTime(new Date('2026-07-01T22:30:00Z'))).toEqual({
      date: '2026-07-02',
      hour: 1,
      minute: 30,
    });
  });

  it('reports midnight as hour 0', () => {
    expect(localTime(new Date('2026-11-02T22:00:00Z')).hour).toBe(0);
  });
});

describe('date arithmetic', () => {
  it('crosses month and leap boundaries', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('lists the last n dates oldest first, ending at the given day', () => {
    expect(lastNDates('2026-03-02', 3)).toEqual(['2026-02-28', '2026-03-01', '2026-03-02']);
  });

  it('computes the weekday of a calendar date (0 = Sunday)', () => {
    expect(weekdayOf('2026-11-01')).toBe(0);
    expect(weekdayOf('2026-11-03')).toBe(2);
  });
});

describe('launchFields', () => {
  const at = new Date('2026-11-03T12:30:00Z');

  it('increments the hour x platform counter and the city, keyed by Israel date', () => {
    expect(launchFields('ios', 'Haifa', at)).toEqual({
      key: 'stats:2026-11-03',
      fields: ['h:14:ios', 'city:Haifa'],
    });
  });

  it('does not attribute bots to a city', () => {
    expect(launchFields('bot', 'Ashburn', at).fields).toEqual(['h:14:bot']);
  });
});

describe('recording', () => {
  const at = new Date('2026-11-03T12:30:00Z');

  function fakeRedis(size: number) {
    const written: string[] = [];
    const p = {
      hincrby: (_key: string, field: string) => written.push(field),
      expire: () => undefined,
      exec: async () => [],
    };
    return { written, redis: { pipeline: () => p, hlen: async () => size } as unknown as Redis };
  }

  it('writes the launch and its source fields', async () => {
    const { redis, written } = fakeRedis(10);
    await recordLaunch(redis, 'web', 'Haifa', ['src:embed', 'site:a.example'], at);
    expect(written).toEqual(['h:14:web', 'city:Haifa', 'src:embed', 'site:a.example']);
  });

  it('stops adding caller-supplied names once the day is full', async () => {
    const { redis, written } = fakeRedis(STATS_MAX_FIELDS);
    await recordLaunch(redis, 'web', 'Haifa', ['src:embed', 'site:a.example'], at);
    await recordPageOpen(redis, ['ref:b.example'], at);
    await recordPageOpen(redis, ['ref:direct'], at);
    expect(written).toEqual(['h:14:web', 'city:Haifa', 'src:embed', 'site:other', 'ref:other', 'ref:direct']);
  });
});
