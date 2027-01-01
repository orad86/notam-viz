import { describe, it, expect } from 'vitest';
import {
  classifyWebSource,
  clientFamily,
  hostOf,
  pageOpenFields,
  sourceFields,
  type RequestTraits,
} from '@/lib/analytics/source';

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const req = (over: Partial<RequestTraits> = {}): RequestTraits => ({
  host: 'app.example.org',
  origin: null,
  referer: null,
  secFetchSite: null,
  userAgent: CHROME,
  ...over,
});

describe('classifyWebSource', () => {
  it.each([
    ['a same-origin browser fetch', { secFetchSite: 'same-origin' }],
    ['old Safari, which only sends a Referer', { referer: 'https://app.example.org/' }],
    ['an explicit own Origin', { origin: 'https://app.example.org' }],
    ['a host with a port', { host: 'app.example.org:443', origin: 'https://app.example.org' }],
  ])('treats %s as our website', (_n, over) => {
    expect(classifyWebSource(req(over))).toEqual({ source: 'site', site: null });
  });

  it.each([
    ['Origin', { origin: 'https://other.example.com', secFetchSite: 'cross-site' }, 'other.example.com'],
    ['Referer', { referer: 'https://www.other.example.com/x?y=1' }, 'other.example.com'],
    ['an opaque Origin', { origin: 'null' }, null],
    ['Sec-Fetch-Site alone', { secFetchSite: 'cross-site' }, null],
  ])('recognises another website by %s', (_n, over, site) => {
    expect(classifyWebSource(req(over))).toEqual({ source: 'embed', site });
  });

  it.each([
    ['no browser headers at all', {}],
    ['the feed opened in the address bar', { secFetchSite: 'none' }],
  ])('treats %s as a direct call', (_n, over) => {
    expect(classifyWebSource(req(over))).toEqual({ source: 'direct', site: null });
  });
});

describe('hostOf', () => {
  it('keeps the host only', () => {
    expect(hostOf('https://WWW.Example.com:8443/path?q=secret')).toBe('example.com');
    expect(hostOf('android-app://com.google.android.gm/')).toBe('com.google.android.gm');
  });

  it.each([null, '', 'junk', 'https://direct/', `https://${'a'.repeat(70)}.com`])('rejects %s', (v) => {
    expect(hostOf(v)).toBeNull();
  });
});

describe('clientFamily', () => {
  it.each([
    [CHROME, 'Chrome'],
    [`${CHROME} Edg/130.0.0.0`, 'Edge'],
    ['okhttp/4.12.0', 'okhttp (Android code)'],
    ['MyApp/1 CFNetwork/1568.200.51 Darwin/24.1.0', 'CFNetwork (Apple code)'],
    ['Dart/3.5 (dart:io)', 'Dart / Flutter'],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
      'Safari',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      'iOS in-app browser',
    ],
    ['SomethingPrivate/1.0', 'Other'],
  ])('reduces %s to a fixed name', (ua, family) => {
    expect(clientFamily(ua)).toBe(family);
  });
});

describe('sourceFields', () => {
  it('describes a direct web call', () => {
    expect(sourceFields('web', req())).toEqual([
      'src:direct',
      'client:direct:Chrome',
      'host:app.example.org',
    ]);
  });

  it('adds nothing for the apps and bots', () => {
    expect(sourceFields('ios', req({ origin: 'capacitor://localhost' }))).toEqual([]);
    expect(sourceFields('bot', req())).toEqual([]);
  });
});

describe('pageOpenFields', () => {
  it('records the linking site, or direct, and ignores our own pages', () => {
    expect(pageOpenFields(req({ referer: 'https://www.facebook.com/groups/1' }))).toEqual(['uref:facebook.com']);
    expect(pageOpenFields(req())).toEqual(['uref:direct']);
    expect(pageOpenFields(req({ referer: 'https://app.example.org/privacy' }))).toEqual([]);
  });

  it('prefers a valid link tag over the referrer', () => {
    const referer = 'https://t.me/';
    expect(pageOpenFields(req({ referer, campaign: 'WhatsApp' }))).toEqual(['uref:link:whatsapp']);
    expect(pageOpenFields(req({ referer, campaign: 'a b:c' }))).toEqual(['uref:t.me']);
  });
});
