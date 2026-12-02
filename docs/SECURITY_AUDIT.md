# Security audit

Audit of version 0.7.9 and the changes up to 0.7.11, run on 2026-12-02. It was a manual review plus tooling, not a third-party penetration test. Reporting policy: [SECURITY.md](../SECURITY.md).

## Summary

| Area | Result |
|---|---|
| Secrets in the tree and in git history | Clean |
| Admin login and session | No issues found |
| `/api/notams` (rate limit, CORS, errors) | One low issue, fixed |
| Response security headers | Missing, baseline added; no CSP yet |
| Dependencies | `undici` and `source-map-js` fixed; **Next.js 14 has 26 open advisories**, partly mitigated |
| Native shells | No issues found |
| CI and GitHub settings | Token permissions fixed; several repository settings are off |

The one item that needs real work is the Next.js upgrade, tracked in [#75](https://github.com/orad86/notam-viz/issues/75).

## Method

- **Secrets.** Every path ever added to git was checked against key, keystore, cookie and env patterns (94 commits, all branches). File contents of all 94 commits were searched for AWS, GitHub, OpenAI and Slack token shapes, PEM private keys, Upstash URLs with credentials, Radware cookie values and Gradle store passwords. The only hit is the `...` placeholder in `.env.local.example`. Tracked key-like files are `android-templates/key.properties.example` and `.env.local.example`, both placeholders.
- **Dependencies.** `npm audit --omit=dev`, then a reachability check of each advisory against how the app is built and hosted.
- **Code review.** `src/middleware.ts`, `src/lib/admin/session.ts`, `src/app/admin/actions.ts`, `src/app/api/notams/route.ts`, `src/lib/server/rate-limit.ts`, `next.config.mjs`, the workflows, `capacitor.config.ts`, the Android manifest and templates, and every `dangerouslySetInnerHTML`, `eval` and `innerHTML` in `src/`.
- **Runtime.** Headers and endpoints checked against `next build && next start`.

## Findings

### Fixed in this change

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Low | `GET /api/notams` returned the raw backend error text (`errors: [message]`) on a 500, which can expose Redis or driver details to anonymous clients. | Generic message in the response; the detail stays in the `api.notams.error` log line. |
| 2 | Low | No security response headers. | `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` (geolocation for the app's own origin only) and `Strict-Transport-Security`, via `next.config.mjs`. Web build only: the native static export ignores `headers()`. Covered by `tests/server/next-config.test.ts`. |
| 3 | Medium | The `/_next/image` optimizer endpoint was enabled although the app never uses `next/image`. Several Next 14 advisories, including critical RCEs, are in that endpoint. | `images.unoptimized: true`. The endpoint now answers 404. |
| 4 | Medium | `undici` 7.24.4 (via `cheerio`, used only by the old scraper) and `source-map-js` 1.2.1 had known advisories. | Lockfile bumped to `undici` 7.30.3 and `source-map-js` 1.3.0. |
| 5 | Low | CI workflow had no `permissions:` block, so the token used the repository default. | `permissions: contents: read` in `ci.yml`. |

### Open

| # | Severity | Finding | Status |
|---|---|---|---|
| 6 | **High** | `next@14.2.35` has 26 advisories; the fix is in Next 16. After finding 3, those still plausibly reachable are the high-severity DoS in Server Components and in Server Actions (the admin login is a Server Action) low-severity middleware redirect cache poisoning, and a moderate disclosure of internal Server Function endpoints. Not applicable here: Pages Router i18n, rewrites, custom servers, WebSocket upgrades, Windows hosting, CSP nonces. The `postcss` advisory is nested inside Next and only concerns CSS processed at build time. | [#75](https://github.com/orad86/notam-viz/issues/75). Whether the hosting platform filters these requests was not verified. |
| 7 | Low | No Content-Security-Policy. Next's inline bootstrap scripts need per-request nonces, and the map loads tiles from `*.tile.openstreetmap.org`. The only `dangerouslySetInnerHTML` renders static SVG strings from `src/lib/aviation-icons.ts` keyed by a fixed enum, so there is no known injection path today. | Add a nonce-based CSP, ideally with the Next upgrade. |
| 8 | Low | GitHub Actions are pinned by tag (`@v4`), not by commit SHA. | Dependabot (`.github/dependabot.yml`) keeps them current; pin by SHA if the threat model grows. |
| 9 | Info | Repository settings on 2026-12-02: secret scanning, push protection and Dependabot security updates were off, and `main` had no branch protection. | Recommended settings are listed below. |
| 10 | Info | `PRIVACY.md` says the app sets no cookies. The operator-only `/admin` session cookie (`nv_admin`, httpOnly, secure, SameSite=Strict, path `/admin`) is the exception. | Consider a sentence in `PRIVACY.md`; not edited here because it is a legal document. |

### Reviewed, no issue found

- **Admin auth.** Credentials come only from environment variables, with a 32-character minimum on the session secret and 404 when unset. Username and password are compared as SHA-256 digests in constant time, and both comparisons always run. The session is an expiry plus HMAC-SHA256, checked in constant time, with a strict format check before the HMAC. The cookie is httpOnly, secure, SameSite=Strict and path-scoped. Login attempts are limited to 5 per minute per client and **fail closed** if the limiter backend is down. Failed attempts log only a masked network block, never what was typed.
- **API.** 30 requests per minute per client, failing open on purpose. `Access-Control-Allow-Origin: *` is intentional for the native shells and is safe for a cookieless read-only GET.
- **Rate-limit key.** Uses the platform-verified `request.ip`, then `x-forwarded-for`. That fallback is only trustworthy behind a proxy that sets it; this is documented in `rate-limit.ts` for self-hosters.
- **Privacy.** Launch counting is in middleware inside `waitUntil`, stores anonymous per-day totals only, and cannot fail a request.
- **Native shells.** Android: `allowBackup="false"`, mixed content off, WebView debugging off, only `INTERNET` and location permissions, signing material gitignored. Capacitor config holds no secrets.
- **Injection sinks.** No `eval` or `new Function`; no user-controlled `innerHTML`.

## Recommended repository settings

These change the GitHub repository rather than the code, so they were left for the owner:

1. Settings, Code security: enable **Private vulnerability reporting** (SECURITY.md relies on it), **Secret scanning** with **Push protection**, and **Dependabot alerts and security updates**.
2. Protect `main`: require a pull request and the `CI` check, and block force pushes.
3. Actions, General: set the default workflow token to read-only.
