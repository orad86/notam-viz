import type { Redis } from '@upstash/redis';
import {
  STATS_SALT_PREFIX,
  STATS_VISITOR_TTL_SECONDS,
  STATS_VISITORS_PREFIX,
} from '@/lib/server/config';
import type { Platform } from './classify';
import type { WebSource } from './source';
import { increment, statsKey } from './store';
import { localTime } from './time';

// Approximate unique visitors per day, without keeping who they were.
//
// IP + user agent are turned into a one-way code, keyed with a random salt that
// exists for about a day. The code goes into a HyperLogLog, which keeps an
// estimate rather than a list, and only plain totals outlive the day. With the
// salt gone, nobody (us included) can recompute a code or link two days.
//
// So: one person on two networks counts twice, and two people behind one
// address with identical browsers count once. HyperLogLog also misses a few
// percent once a day passes roughly a thousand visitors.

/** People use the apps or our site; `embed` and `direct` are other callers. */
export type VisitorKind = 'ios' | 'android' | WebSource;
export const PEOPLE: readonly VisitorKind[] = ['ios', 'android', 'site'];

export function visitorKind(platform: Platform, source: WebSource): VisitorKind | null {
  if (platform === 'bot') return null;
  return platform === 'web' ? source : platform;
}

// Counters to bump at most once per visitor per day.
export function visitorFields(kind: VisitorKind, country: string | null | undefined): string[] {
  const fields = [`u:${kind}`];
  const cc = country?.toUpperCase();
  if (PEOPLE.includes(kind) && cc && /^[A-Z]{2}$/.test(cc)) fields.push(`ucountry:${cc}`);
  return fields;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export async function visitorCode(salt: string, ip: string, userAgent: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${ip}\n${userAgent}`))));
}

let cached: { date: string; salt: string } | null = null;

async function dailySalt(redis: Redis, date: string): Promise<string | null> {
  if (cached?.date === date) return cached.salt;
  const key = `${STATS_SALT_PREFIX}${date}`;
  // The "s" keeps the client from parsing an all-digit salt as a number.
  const fresh = `s${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
  await redis.set(key, fresh, { nx: true, ex: STATS_VISITOR_TTL_SECONDS });
  // Read back: another instance may have set it first.
  const salt = await redis.get<string>(key);
  if (salt) cached = { date, salt };
  return salt;
}

export async function recordVisitor(
  redis: Redis,
  ip: string | null,
  userAgent: string | null,
  fields: string[],
  now: Date = new Date(),
): Promise<void> {
  if (!ip || !userAgent || fields.length === 0) return;
  const { date } = localTime(now);
  const salt = await dailySalt(redis, date);
  if (!salt) return;
  const code = await visitorCode(salt, ip, userAgent);
  const key = `${STATS_VISITORS_PREFIX}${date}`;
  const p = redis.pipeline();
  for (const f of fields) p.pfadd(key, `${code}|${f}`);
  p.expire(key, STATS_VISITOR_TTL_SECONDS);
  // PFADD answers 1 when the element was new, i.e. the first time today.
  const added = await p.exec<number[]>();
  const firstToday = fields.filter((_, i) => added[i] === 1);
  if (firstToday.length > 0) await increment(redis, statsKey(date), firstToday);
}
