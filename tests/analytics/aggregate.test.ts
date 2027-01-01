import { describe, it, expect } from 'vitest';
import { summarize } from '@/lib/analytics/aggregate';
import type { DayCounts } from '@/lib/analytics/store';

const day = (date: string, fields: Record<string, number>): DayCounts => ({ date, fields });

describe('summarize', () => {
  // 2026-11-01 is a Sunday, 2026-11-02 a Monday.
  const current = [
    day('2026-11-01', { 'h:9:ios': 3, 'h:9:web': 1, 'h:3:bot': 7, 'city:Haifa': 4 }),
    day('2026-11-02', {
      'h:14:android': 2,
      'h:14:ios': 1,
      'city:Tel Aviv-Yafo': 2,
      'city:Haifa': 1,
    }),
  ];
  const previous = [day('2026-10-30', { 'h:8:web': 4 }), day('2026-10-31', {})];

  const s = summarize(current, previous, 10);

  it('totals human launches and keeps bots separate', () => {
    expect(s.total).toBe(7);
    expect(s.platforms).toEqual({ ios: 4, android: 2, web: 1, bot: 7 });
  });

  it('compares against the previous period', () => {
    expect(s.prevTotal).toBe(4);
    expect(s.changePct).toBeCloseTo(75);
  });

  it('reports the last day of the range as today', () => {
    expect(s.today).toBe(3);
  });

  it('builds a stacked daily series without bots', () => {
    expect(s.daily).toEqual([
      { date: '2026-11-01', ios: 3, android: 0, web: 1, unknown: 0, total: 4 },
      { date: '2026-11-02', ios: 1, android: 2, web: 0, unknown: 0, total: 3 },
    ]);
  });

  it('fills the weekday x hour heatmap from human launches only', () => {
    expect(s.heat[0][9]).toBe(4);
    expect(s.heat[0][3]).toBe(0);
    expect(s.heat[1][14]).toBe(3);
    expect(s.heatMax).toBe(4);
  });

  it('ranks cities and folds the tail into Other', () => {
    expect(summarize(current, [], 1)).toMatchObject({
      cities: [{ name: 'Haifa', count: 5 }],
      otherCities: 2,
    });
  });

  it('keeps colons inside city names', () => {
    const t = summarize([day('2026-11-01', { 'h:1:web': 1, 'city:A:B': 1 })], [], 10);
    expect(t.cities).toEqual([{ name: 'A:B', count: 1 }]);
  });

  it('ignores malformed fields', () => {
    const t = summarize(
      [day('2026-11-01', { 'h:25:ios': 9, 'h:x:ios': 9, 'h:3:tablet': 9, junk: 9, 'h:3:ios': 1 })],
      [],
      10,
    );
    expect(t.total).toBe(1);
  });

  it('returns a null change and zeros when there is no data', () => {
    const empty = summarize([day('2026-11-01', {})], [day('2026-10-31', {})], 10);
    expect(empty).toMatchObject({ total: 0, today: 0, changePct: null, heatMax: 0, otherCities: 0 });
    expect(empty.cities).toEqual([]);
  });

  it('counts launches stored without a platform', () => {
    const t = summarize([day('2026-11-01', { 'h:16': 3, 'h:16:web': 1, 'h:99': 5 })], [], 10);
    expect(t).toMatchObject({ total: 4, unknownPlatform: 3, today: 4 });
    expect(t.heat[0][16]).toBe(4);
    expect(t.daily[0]).toMatchObject({ web: 1, unknown: 3, total: 4 });
  });

  it('ranks what changed by size, in both directions', () => {
    const t = summarize(
      [day('2026-11-02', { 'h:1:web': 9, 'city:Haifa': 9 })],
      [day('2026-11-01', { 'h:1:web': 2, 'h:1:ios': 5, 'city:Eilat': 7 })],
      10,
    );
    expect(t.movers).toEqual([
      { kind: 'city', name: 'Haifa', before: 0, now: 9 },
      { kind: 'city', name: 'Eilat', before: 7, now: 0 },
      { kind: 'platform', name: 'web', before: 2, now: 9 },
      { kind: 'platform', name: 'ios', before: 5, now: 0 },
    ]);
  });

  it('describes the busiest days and skips empty ones', () => {
    const t = summarize([...current, day('2026-11-03', { 'h:4:bot': 50 })], [], 10);
    expect(t.peaks).toEqual([
      { date: '2026-11-01', total: 4, hour: 9, hourCount: 4, city: { name: 'Haifa', count: 4 } },
      { date: '2026-11-02', total: 3, hour: 14, hourCount: 3, city: { name: 'Tel Aviv-Yafo', count: 2 } },
    ]);
    expect(t.typicalDay).toBe(3);
  });

  it('sums the request-source counters across days', () => {
    const t = summarize(
      [
        day('2026-11-01', { 'src:direct': 2, 'src:bogus': 9, 'client:direct:Chrome': 2 }),
        day('2026-11-02', { 'src:direct': 1, 'src:site': 4, 'host:a.example': 5, 'site:b.example': 1 }),
      ],
      [],
      10,
    );
    expect(t.sources).toEqual({ site: 4, embed: 0, direct: 3 });
    expect(t.clients).toEqual([{ name: 'direct:Chrome', count: 2 }]);
    expect(t.hosts).toEqual([{ name: 'a.example', count: 5 }]);
    expect(t.embedders).toEqual([{ name: 'b.example', count: 1 }]);
    expect(t.total).toBe(0);
  });

  it('summarises people per day, leaving other callers out', () => {
    const { users } = summarize(
      [
        day('2026-11-01', { 'h:1:web': 9 }),
        day('2026-11-02', { 'u:ios': 2, 'u:site': 4, 'u:direct': 50, 'opens:people': 9, 'uref:direct': 3 }),
        day('2026-11-03', {}),
        day('2026-11-04', { 'u:android': 3, 'opens:people': 9, 'ucountry:IL': 3, 'uref:link:x': 1 }),
      ],
      [],
      10,
    );
    // Averaged from the first counted day, quiet days included: 9 / 3.
    expect(users).toMatchObject({ today: 3, perDay: 3, opensPerUser: 2 });
    expect(users.kinds).toEqual({ ios: 2, android: 3, site: 4, embed: 0, direct: 50 });
    expect(users.daily.map((d) => d.total)).toEqual([0, 6, 0, 3]);
    expect(users.countries).toEqual([{ name: 'IL', count: 3 }]);
    expect(users.referrers).toEqual([{ name: 'direct', count: 3 }, { name: 'link:x', count: 1 }]);
  });

  it('has no averages before visitor counting starts', () => {
    expect(summarize(current, [], 10).users).toMatchObject({ perDay: null, opensPerUser: null });
  });
});
