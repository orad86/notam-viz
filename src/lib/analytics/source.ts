import type { Platform } from './classify';

// Works out how a request reached us, from headers the server already receives.
// Pure. Everything returned is a coarse bucket: the user agent is reduced to a
// name from a fixed list and a referrer to its host name, never the full value.
//
// All of these headers can be forged by a non-browser client, so read the
// result as "what it looks like", not as proof.

// site   - our own web page fetched the feed (a real visit)
// embed  - another website's page fetched it
// direct - no web page involved: a script, a server, or someone else's app
export type WebSource = 'site' | 'embed' | 'direct';
export const WEB_SOURCES: readonly WebSource[] = ['site', 'embed', 'direct'];

export const WEB_SOURCE_LABELS: Record<WebSource, string> = {
  site: 'Our website',
  embed: 'Another website',
  direct: 'Direct API call',
};

export function isWebSource(value: string): value is WebSource {
  return (WEB_SOURCES as readonly string[]).includes(value);
}

export interface RequestTraits {
  host: string | null;
  origin: string | null;
  referer: string | null;
  secFetchSite: string | null;
  userAgent: string | null;
  /** `utm_source` of the page that was opened, if the link carried one. */
  campaign?: string | null;
}

// Host name only, bounded, because it becomes part of a Redis hash field name.
// Requires a dot, which also keeps it distinct from literals such as "direct".
export function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return h.length <= 60 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null;
  } catch {
    return null;
  }
}

function ownHost(host: string | null): string | null {
  return host ? hostOf(`https://${host}`) : null;
}

export function classifyWebSource(t: RequestTraits): { source: WebSource; site: string | null } {
  const own = ownHost(t.host);
  // Browsers omit Origin on a same-origin GET, so one that is present and not
  // ours is another site. "null" is a sandboxed frame or a local HTML file.
  if (t.origin) {
    const from = hostOf(t.origin);
    return from !== null && from === own
      ? { source: 'site', site: null }
      : { source: 'embed', site: from };
  }
  if (t.secFetchSite === 'same-origin') return { source: 'site', site: null };
  // Safari before 16.4 sends no Sec-Fetch-*; the Referer still tells.
  const ref = hostOf(t.referer);
  if (ref !== null) {
    return ref === own ? { source: 'site', site: null } : { source: 'embed', site: ref };
  }
  return { source: t.secFetchSite === 'cross-site' ? 'embed' : 'direct', site: null };
}

// First match wins, so the specific names come before the engines they imitate.
const CLIENTS: readonly [RegExp, string][] = [
  [/okhttp/i, 'okhttp (Android code)'],
  [/cfnetwork/i, 'CFNetwork (Apple code)'],
  [/dart/i, 'Dart / Flutter'],
  [/postman|insomnia/i, 'API tester'],
  [/electron/i, 'Electron app'],
  [/edg(e|a|ios)?\//i, 'Edge'],
  [/samsungbrowser/i, 'Samsung Internet'],
  [/opr\/|opera/i, 'Opera'],
  [/firefox|fxios/i, 'Firefox'],
  [/; wv\)/i, 'Android in-app browser'],
  [/chrome|crios/i, 'Chrome'],
  [/version\/.*safari/i, 'Safari'],
  [/(iphone|ipad).*applewebkit/i, 'iOS in-app browser'],
];

export function clientFamily(userAgent: string | null): string {
  return CLIENTS.find(([re]) => re.test(userAgent ?? ''))?.[1] ?? 'Other';
}

// Extra hash fields for one web launch.
export function sourceFields(platform: Platform, t: RequestTraits): string[] {
  // The apps are already identified by platform; this is about the web.
  if (platform !== 'web') return [];
  const { source, site } = classifyWebSource(t);
  const fields = [`src:${source}`, `client:${source}:${clientFamily(t.userAgent)}`];
  const own = ownHost(t.host);
  if (own) fields.push(`host:${own}`);
  if (site) fields.push(`site:${site}`);
  return fields;
}

// Where one opening of the home page came from. A `utm_source` tag wins over the
// referrer, because chat apps hide the referrer: sharing `/?utm_source=whatsapp`
// is the only way to see those visits. "direct" means neither was present.
export function pageOpenFields(t: RequestTraits): string[] {
  const tag = t.campaign?.toLowerCase();
  if (tag && /^[a-z0-9_-]{1,30}$/.test(tag)) return [`uref:link:${tag}`];
  const ref = hostOf(t.referer);
  if (ref !== null && ref === ownHost(t.host)) return [];
  return [`uref:${ref ?? 'direct'}`];
}
