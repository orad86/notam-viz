import { isPlatform, type Platform } from './classify';
import { isWebSource, type WebSource } from './source';
import type { DayCounts } from './store';
import { weekdayOf } from './time';
import type { VisitorKind } from './visitors';

// Turns raw daily counter hashes into what the /admin dashboard draws. Pure.
// "Launches" everywhere means human launches: bots appear only in `platforms`.

export interface DailyPoint {
  date: string;
  ios: number;
  android: number;
  web: number;
  /** Launches whose stored field carries no platform. */
  unknown: number;
  total: number;
}

export interface CountRow {
  name: string;
  count: number;
}

/** One platform or city, this period against the previous one. */
export interface Mover {
  kind: 'platform' | 'city';
  name: string;
  before: number;
  now: number;
}

export interface PeakDay {
  date: string;
  total: number;
  hour: number;
  hourCount: number;
  city: CountRow | null;
}

// Visitors are unique within a day only, so sums over several days are
// "user-days", never a number of distinct people.
export interface UserSummary {
  today: number;
  /** Average per day, over the days that have visitor counts. */
  perDay: number | null;
  opensPerUser: number | null;
  /** `web` is our own website; other callers are not people. */
  daily: DailyPoint[];
  kinds: Record<VisitorKind, number>;
  countries: CountRow[];
  referrers: CountRow[];
}

export interface UsageSummary {
  total: number;
  prevTotal: number;
  /** Percent change against the previous period; null when it had no launches. */
  changePct: number | null;
  /** Launches on the last day of the range, i.e. today. */
  today: number;
  daily: DailyPoint[];
  /** heat[weekday 0=Sun][hour 0-23] */
  heat: number[][];
  heatMax: number;
  platforms: Record<Platform, number>;
  unknownPlatform: number;
  cities: CountRow[];
  otherCities: number;
  /** Largest changes against the previous period, biggest first. */
  movers: Mover[];
  /** Busiest days in the range, biggest first. */
  peaks: PeakDay[];
  /** Median launches per day, quiet days included. */
  typicalDay: number;
  sources: Record<WebSource, number>;
  hosts: CountRow[];
  /** Client families, named `{source}:{family}`. */
  clients: CountRow[];
  /** Other websites whose pages load the feed. */
  embedders: CountRow[];
  users: UserSummary;
}

interface DayTally {
  byPlatform: Record<Platform, number>;
  unknown: number;
  byHour: number[];
  /** Every `{dimension}:{name}` counter except the hourly ones. */
  named: Record<Dimension, Map<string, number>>;
}

const DIMENSIONS = [
  'city',
  'src',
  'client',
  'host',
  'site',
  'u',
  'ucountry',
  'uref',
  'opens',
] as const;
type Dimension = (typeof DIMENSIONS)[number];

function emptyNamed(): Record<Dimension, Map<string, number>> {
  return Object.fromEntries(DIMENSIONS.map((d) => [d, new Map()])) as Record<
    Dimension,
    Map<string, number>
  >;
}

function add(map: Map<string, number>, name: string, n: number): void {
  map.set(name, (map.get(name) ?? 0) + n);
}

function ranked(map: Map<string, number>): CountRow[] {
  return Array.from(map.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

const TOP_MOVERS = 8;
const TOP_PEAKS = 5;

function tallyDay(fields: Record<string, number>): DayTally {
  const byPlatform: Record<Platform, number> = { ios: 0, android: 0, web: 0, bot: 0 };
  const byHour = new Array<number>(24).fill(0);
  const named = emptyNamed();
  let unknown = 0;
  for (const [field, count] of Object.entries(fields)) {
    if (field.startsWith('h:')) {
      const [, hourStr, platform] = field.split(':');
      const hour = Number(hourStr);
      if (!hourStr || !Number.isInteger(hour) || hour < 0 || hour > 23) continue;
      // Production holds some `h:16` fields with no platform. Their counts match
      // that day's city totals, so they are launches; dropping them undercounts.
      if (platform === undefined) {
        unknown += count;
        byHour[hour] += count;
        continue;
      }
      if (!isPlatform(platform)) continue;
      byPlatform[platform] += count;
      if (platform !== 'bot') byHour[hour] += count;
    } else {
      // Names may contain ':', so only the prefix is split off.
      const dim = DIMENSIONS.find((d) => field.startsWith(`${d}:`));
      if (dim) add(named[dim], field.slice(dim.length + 1), count);
    }
  }
  return { byPlatform, unknown, byHour, named };
}

function humans(t: Pick<DayTally, 'byPlatform' | 'unknown'>): number {
  return t.byPlatform.ios + t.byPlatform.android + t.byPlatform.web + t.unknown;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function peakOf(date: string, t: DayTally): PeakDay {
  const hourCount = Math.max(...t.byHour);
  return {
    date,
    total: humans(t),
    hour: t.byHour.indexOf(hourCount),
    hourCount,
    city: ranked(t.named.city)[0] ?? null,
  };
}

type PeriodTally = Pick<DayTally, 'byPlatform' | 'unknown' | 'named'>;

function sumDays(tallies: DayTally[]): PeriodTally {
  const byPlatform: Record<Platform, number> = { ios: 0, android: 0, web: 0, bot: 0 };
  const named = emptyNamed();
  let unknown = 0;
  for (const t of tallies) {
    for (const p of Object.keys(byPlatform) as Platform[]) byPlatform[p] += t.byPlatform[p];
    for (const d of DIMENSIONS) t.named[d].forEach((n, name) => add(named[d], name, n));
    unknown += t.unknown;
  }
  return { byPlatform, unknown, named };
}

// Only platform and city: the newer dimensions have no earlier period to
// compare with yet, so everything in them would look like growth.
function findMovers(now: PeriodTally, before: PeriodTally): Mover[] {
  const platforms = (['ios', 'android', 'web', 'bot'] as const).map((p) => ({
    kind: 'platform' as const,
    name: p as string,
    before: before.byPlatform[p],
    now: now.byPlatform[p],
  }));
  const cityNames = new Set([
    ...Array.from(now.named.city.keys()),
    ...Array.from(before.named.city.keys()),
  ]);
  const cities = Array.from(cityNames).map((name) => ({
    kind: 'city' as const,
    name,
    before: before.named.city.get(name) ?? 0,
    now: now.named.city.get(name) ?? 0,
  }));
  return [...platforms, ...cities]
    .filter((m) => m.now !== m.before)
    .sort(
      (a, b) =>
        Math.abs(b.now - b.before) - Math.abs(a.now - a.before) || a.name.localeCompare(b.name),
    )
    .slice(0, TOP_MOVERS);
}

function summarizeUsers(
  days: DayCounts[],
  tallies: DayTally[],
  sum: Pick<DayTally, 'named'>,
): UserSummary {
  const daily: DailyPoint[] = days.map((d, i) => {
    const u = tallies[i].named.u;
    const [ios, android, web] = [u.get('ios') ?? 0, u.get('android') ?? 0, u.get('site') ?? 0];
    return { date: d.date, ios, android, web, unknown: 0, total: ios + android + web };
  });
  const userDays = daily.reduce((n, d) => n + d.total, 0);
  // Days before visitor counting began must not pull the average down, but
  // quiet days after it must.
  const first = tallies.findIndex((t) => t.named.u.size > 0);
  const kind = (k: VisitorKind) => sum.named.u.get(k) ?? 0;
  return {
    today: daily.at(-1)?.total ?? 0,
    perDay: first < 0 ? null : userDays / (days.length - first),
    opensPerUser: userDays > 0 ? (sum.named.opens.get('people') ?? 0) / userDays : null,
    daily,
    kinds: {
      ios: kind('ios'),
      android: kind('android'),
      site: kind('site'),
      embed: kind('embed'),
      direct: kind('direct'),
    },
    countries: ranked(sum.named.ucountry),
    referrers: ranked(sum.named.uref),
  };
}

export function summarize(
  current: DayCounts[],
  previous: DayCounts[],
  topCities: number,
): UsageSummary {
  const tallies = current.map((d) => tallyDay(d.fields));
  const now = sumDays(tallies);
  const before = sumDays(previous.map((d) => tallyDay(d.fields)));

  const heat = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const daily: DailyPoint[] = current.map((day, i) => {
    const t = tallies[i];
    const wd = weekdayOf(day.date);
    t.byHour.forEach((n, h) => {
      heat[wd][h] += n;
    });
    const { ios, android, web } = t.byPlatform;
    return { date: day.date, ios, android, web, unknown: t.unknown, total: humans(t) };
  });

  const total = humans(now);
  const prevTotal = humans(before);
  const cities = ranked(now.named.city);
  const sources: Record<WebSource, number> = { site: 0, embed: 0, direct: 0 };
  now.named.src.forEach((n, name) => {
    if (isWebSource(name)) sources[name] += n;
  });

  return {
    total,
    prevTotal,
    changePct: prevTotal > 0 ? ((total - prevTotal) / prevTotal) * 100 : null,
    today: daily.at(-1)?.total ?? 0,
    daily,
    heat,
    heatMax: Math.max(0, ...heat.flat()),
    platforms: now.byPlatform,
    unknownPlatform: now.unknown,
    cities: cities.slice(0, topCities),
    otherCities: cities.slice(topCities).reduce((s, c) => s + c.count, 0),
    movers: findMovers(now, before),
    peaks: current
      .map((d, i) => peakOf(d.date, tallies[i]))
      .filter((p) => p.total > 0)
      .sort((a, b) => b.total - a.total || b.date.localeCompare(a.date))
      .slice(0, TOP_PEAKS),
    typicalDay: median(daily.map((d) => d.total)),
    sources,
    hosts: ranked(now.named.host),
    clients: ranked(now.named.client),
    embedders: ranked(now.named.site),
    users: summarizeUsers(current, tallies, now),
  };
}
