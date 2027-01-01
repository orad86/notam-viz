import { NextResponse, type NextFetchEvent, type NextRequest } from 'next/server';
import { classifyPlatform, normalizeCity } from '@/lib/analytics/classify';
import { pageOpenFields, sourceFields, type RequestTraits } from '@/lib/analytics/source';
import { recordLaunch, recordPageOpen } from '@/lib/analytics/store';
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
// 2. Count which site linked to the home page. Same rules as above.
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
    country: req.geo?.country,
  };
}

async function count(req: NextRequest): Promise<void> {
  try {
    const redis = getRedis();
    if (!redis) return;
    const t = traitsOf(req);
    const platform = classifyPlatform(t.origin, t.userAgent);
    if (req.nextUrl.pathname === '/') {
      if (platform !== 'bot') await recordPageOpen(redis, pageOpenFields(t));
      return;
    }
    await recordLaunch(redis, platform, normalizeCity(req.geo?.city), sourceFields(platform, t));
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
