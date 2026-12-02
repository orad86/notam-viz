/** @type {import('next').NextConfig} */
// IOS_BUILD is the pre-v0.7.4 name, kept as an alias for one release so a
// shell profile that still exports it keeps working. Remove it after v0.7.4.
const isNativeBuild =
  process.env.NATIVE_BUILD === '1' || process.env.IOS_BUILD === '1';

// Response headers for the web deployment. Not applied to the static export
// the native shells bundle (Next ignores `headers()` there), and none of them
// can be a CSP yet: Next's inline bootstrap scripts need per-request nonces.
// Tracked in docs/SECURITY_AUDIT.md.
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=()' },
  // No includeSubDomains: that would pin every sibling subdomain to HTTPS too.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
];

const nextConfig = {
  reactStrictMode: true,
  // The app never uses next/image, so turn the optimizer endpoint
  // (/_next/image) off rather than leave an unused attack surface. Several
  // Next 14 advisories are in that endpoint. See docs/SECURITY_AUDIT.md.
  images: { unoptimized: true },
  experimental: {
    serverComponentsExternalPackages: ['playwright'],
  },
  // The native builds (iOS and Android) ship a static bundle inside the
  // Capacitor shell and call /api/notams on the production Vercel deployment
  // over HTTPS. The route handler itself is moved aside by
  // scripts/native-build.mjs before `next build` since `output: 'export'`
  // does not emit route handlers.
  ...(isNativeBuild
    ? { output: 'export', images: { unoptimized: true }, trailingSlash: true }
    : {
        async headers() {
          return [{ source: '/:path*', headers: SECURITY_HEADERS }];
        },
      }),
};

export default nextConfig;
