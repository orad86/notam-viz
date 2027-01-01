// Single source of truth for upstream URLs, KV keys, and cache windows.
// Import from here; do not duplicate these literals across route handlers,
// scripts, or the scraper.

export const IAA_BASE = 'https://brin.iaa.gov.il/MobileAeroinfo';
export const IAA_LIST_URL = `${IAA_BASE}/maiNotam.aspx`;
export const IAA_WELCOME_URL = `${IAA_BASE}/maiwelcome.aspx`;

// The IAA's current NOTAM page. Behind Radware bot protection, so it is
// imported by hand (scripts/import-manual.ts) rather than scraped.
export const IAA_NOTAMS_URL = 'https://aeroinfo.iaa.gov.il/Notams';

export function iaaDetailUrl(rowID: string): string {
  return `${IAA_BASE}/maiDetails.aspx?rowID=${encodeURIComponent(rowID)}&scrpos=0&mode=notam`;
}

// Key used for the single NOTAM snapshot written daily by the scraper.
export const KV_LATEST_KEY = 'notams:latest';

// CDN caching window for /api/notams. Aligns with the daily scrape cadence:
// one hour hot cache, 24 hours stale-while-revalidate as a graceful-degradation
// cushion if the scrape is late or KV is briefly unreachable.
export const CACHE_MAX_AGE_SECONDS = 3600;
export const CACHE_STALE_SECONDS = 86400;

// Anonymous usage counters written by src/middleware.ts and read by /admin.
// One hash per Israel-local calendar day: `stats:2026-11-03`. Fields are
// listed in src/lib/analytics/store.ts; nothing per-launch, no IP. See
// docs/OPERATIONS.md §Usage stats.
export const STATS_KEY_PREFIX = 'stats:';
export const STATS_TTL_SECONDS = 400 * 86400;
// Unique-visitor working data, deleted after about a day (26 h covers the 25 h
// day when clocks change). See src/lib/analytics/visitors.ts.
export const STATS_SALT_PREFIX = 'stats-salt:';
export const STATS_VISITORS_PREFIX = 'stats-visitors:';
export const STATS_VISITOR_TTL_SECONDS = 26 * 3600;
export const STATS_TZ = 'Asia/Jerusalem';
export const STATS_TOP_CITIES = 10;
// Past this many fields in one day, caller-supplied host names are lumped as "other".
export const STATS_MAX_FIELDS = 1000;
