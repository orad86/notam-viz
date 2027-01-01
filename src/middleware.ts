import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { classifyPlatform, normalizeCity } from '@/lib/analytics/classify';
import {
  classifyWebSource,
  pageOpenFields,
  sourceFields,
  type RequestTraits,
} from '@/lib/analytics/source';
import { recordLaunch } from '@/lib/analytics/store';
import { PEOPLE, recordVisitor, visitorFields, visitorKind } from '@/lib/analytics/visitors';
import { ADMIN_COOKIE, adminConfig, verifySession } from '@/lib/admin/session';
import { getRedis } from '@/lib/server/redis';
import { log } from '@/lib/server/log';

// Three jobs, all of which have to run here rather than in a route:
//
// 1. Count launches. On Vercel, middleware runs BEFORE the CDN cache, and
//    /api/notams is served from that cache (s-maxage=3600) for most requests,
//    so the route handler never sees them. Counting happens in waitUntil, after
//    the response has been handed back, and can never fail the request.
//
// 2. Count unique visitors per day and which site sent them. Same rules as
//    above; the IP is used in memory only, see src/lib/analytics/visitors.ts.
//
// 3. Gate /admin. The page re-checks the session itself; this is the outer
//    door, and the 404 when the admin env vars are not set.
//
// The native static export cannot contain middleware: scripts/native-build.mjs
// moves this file aside for that build.

export const config = {
  matcher: ['/', '/api/notams', '/admin/:path*'],
};

const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow' };

// Production only, so preview deployments and local runs do not pollute the
// counters. STATS_RECORD=1 opts a local `next start` in for verification.
function recordingEnabled(): boolean {
  return process.env.VERCEL_ENV === 'production' || process.env.STATS_RECORD === '1';
}

let lastFailureLogAt = 0;

function traitsOf(req: NextRequest): RequestTraits {
  return {
    host: req.headers.get('host'),
    origin: req.headers.get('origin'),
    referer: req.headers.get('referer'),
    secFetchSite: req.headers.get('sec-fetch-site'),
    userAgent: req.headers.get('user-agent'),
    campaign: req.nextUrl.searchParams.get('utm_source'),
  };
}

async function count(req: NextRequest): Promise<void> {
  try {
    const redis = getRedis();
    if (!redis) return;
    const t = traitsOf(req);
    const platform = classifyPlatform(t.origin, t.userAgent);
    const ip = req.ip ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
    if (req.nextUrl.pathname === '/') {
      if (platform !== 'bot') await recordVisitor(redis, ip, t.userAgent, pageOpenFields(t));
      return;
    }
    const kind = visitorKind(platform, classifyWebSource(t).source);
    const extra = sourceFields(platform, t);
    if (kind && PEOPLE.includes(kind)) extra.push('opens:people');
    await recordLaunch(redis, platform, normalizeCity(req.geo?.city), extra);
    if (kind) await recordVisitor(redis, ip, t.userAgent, visitorFields(kind, req.geo?.country));
  } catch (err) {
    const now = Date.now();
    if (now - lastFailureLogAt >= 60_000) {
      lastFailureLogAt = now;
      log('warn', 'analytics.record.failed', {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

async function gateAdmin(req: NextRequest): Promise<NextResponse> {
  const cfg = adminConfig();
  if (!cfg) return new NextResponse('Not Found', { status: 404, headers: NOINDEX });

  if (req.nextUrl.pathname !== '/admin/login') {
    const ok = await verifySession(req.cookies.get(ADMIN_COOKIE)?.value, cfg.secret);
    if (!ok) {
      const res = NextResponse.redirect(new URL('/admin/login', req.url));
      res.headers.set('X-Robots-Tag', NOINDEX['X-Robots-Tag']);
      return res;
    }
  }
  const res = NextResponse.next();
  res.headers.set('X-Robots-Tag', NOINDEX['X-Robots-Tag']);
  return res;
}

export async function middleware(req: NextRequest, ev: NextFetchEvent) {
  const { pathname } = req.nextUrl;
  if (pathname === '/api/notams' || pathname === '/') {
    // next/link prefetches and the service worker's precache also GET `/`; only
    // a real navigation asks for HTML.
    const counts =
      pathname !== '/' || (req.headers.get('accept') ?? '').includes('text/html');
    if (req.method === 'GET' && counts && recordingEnabled()) ev.waitUntil(count(req));
    return NextResponse.next();
  }
  return gateAdmin(req);
}
