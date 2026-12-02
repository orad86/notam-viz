import { describe, it, expect, vi, afterEach } from 'vitest';

// next.config.mjs is untyped JS whose shape depends on the build flavour.
interface LoadedConfig {
  output?: string;
  images?: { unoptimized?: boolean };
  headers?: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]>;
}

async function loadConfig(): Promise<LoadedConfig> {
  vi.resetModules();
  return (await import('../../next.config.mjs')).default as LoadedConfig;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('next.config security headers', () => {
  it('sends the baseline headers on every web route', async () => {
    vi.stubEnv('NATIVE_BUILD', '');
    vi.stubEnv('IOS_BUILD', '');
    const config = await loadConfig();
    const rules = (await config.headers?.()) ?? [];
    expect(rules).toHaveLength(1);
    expect(rules[0].source).toBe('/:path*');
    const byKey = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
    expect(byKey['X-Content-Type-Options']).toBe('nosniff');
    expect(byKey['X-Frame-Options']).toBe('DENY');
    expect(byKey['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    // The app's own "My position" button needs geolocation on the same origin.
    expect(byKey['Permissions-Policy']).toContain('geolocation=(self)');
    expect(byKey['Strict-Transport-Security']).toMatch(/^max-age=\d+$/);
  });

  it('keeps the unused /_next/image optimizer off', async () => {
    vi.stubEnv('NATIVE_BUILD', '');
    const config = await loadConfig();
    expect(config.images?.unoptimized).toBe(true);
  });

  it('leaves the native static export alone (it ignores headers())', async () => {
    vi.stubEnv('NATIVE_BUILD', '1');
    const config = await loadConfig();
    expect(config.output).toBe('export');
    expect(config.headers).toBeUndefined();
  });
});
