# Operations

Configuration, runtime model, error handling, and operator procedures for notam-viz.

## Contents
- [Environment variables](#environment-variables)
- [Config files](#config-files)
- [Runtime model](#runtime-model)
- [Daily scrape workflow](#daily-scrape-workflow)
- [Manual NOTAM import (emergency)](#manual-notam-import-emergency)
- [Error handling and logging](#error-handling-and-logging)
- [Rate limiting](#rate-limiting)
- [Usage stats and admin dashboard](#usage-stats-and-admin-dashboard)
- [CI](#ci)
- [Cookie-jar refresh procedure](#cookie-jar-refresh-procedure)
- [Deployment notes](#deployment-notes)

## Environment variables

| Variable | Required by | Purpose |
|---|---|---|
| `KV_REST_API_URL` | Next.js app + scraper | Upstash Redis REST endpoint (e.g. `https://<store>.upstash.io`). The API route reads the latest snapshot from this store; the scraper writes to it. |
| `KV_REST_API_TOKEN` | Next.js app + scraper | Bearer token for the REST endpoint. Must be the **write** token: the app writes rate-limit buckets and the `stats:*` usage counters, and the scraper writes the snapshot. |
| `ADMIN_USERNAME` | Next.js app (production) | Login name for the hidden `/admin` dashboard. Set in Vercel as a *Sensitive* variable, Production only. Never committed: the repo is public. |
| `ADMIN_PASSWORD` | Next.js app (production) | Password for `/admin`. Same handling as above. |
| `ADMIN_SESSION_SECRET` | Next.js app (production) | At least 32 random characters (`openssl rand -hex 32`). Signs the admin session cookie. Rotating it logs out every session. |
| `STATS_RECORD` | Local only | `1` makes a local `next start` count launches. Without it, counting runs only when `VERCEL_ENV=production`, so previews and dev never touch the counters. |
| `IAA_COOKIE_JAR` | Scraper only | One-line `Cookie:` header from a logged-in Chrome session on `https://brin.iaa.gov.il/MobileAeroinfo/…`. Used as the default starting jar so the scraper can skip the Playwright mint on the fast path. When the WAF rejects these cookies, the scraper falls back to a fresh Playwright mint (see [docs/SCRAPING.md](SCRAPING.md) §Cookie-jar lifecycle). |

A Vercel KV integration auto-injects `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN`, `KV_URL`, `REDIS_URL`. Only the first two are read by this codebase.

`.env*.local` is gitignored — do not commit cookie jars, KV tokens or admin credentials.

If any of the three `ADMIN_*` variables is missing (or the secret is shorter than 32 characters), every `/admin` path answers 404. There is no default value anywhere in code.

## Config files

| File | Purpose |
|---|---|
| [.env.local](../.env.local) | Local runtime env. Created by operator; not tracked. |
| [.env.local.example](../.env.local.example) | Template for `.env.local`. Tracked. |
| [next.config.mjs](../next.config.mjs) | Sets `reactStrictMode: true`; `serverComponentsExternalPackages: ['playwright']` so Next.js doesn't try to bundle Chromium. |
| [tsconfig.json](../tsconfig.json) | Path alias `@/* -> src/*`. Standard Next.js 14 setup. |
| [postcss.config.mjs](../postcss.config.mjs) | PostCSS. Loads `@tailwindcss/postcss` (Tailwind v4). There is no `tailwind.config.ts` — v4 auto-detects sources and the theme lives in [src/app/theme/](../src/app/theme/). |
| [.github/workflows/scrape.yml](../.github/workflows/scrape.yml) | Daily cron + manual dispatch for `scripts/scrape.ts`. |

No feature-flag system. No per-environment YAML. All behaviour is in code.

## Runtime model

- **Process shape.** One Next.js server (Vercel function or self-hosted). The API route is `runtime = 'nodejs'`. Reading `req.headers` for rate-limiting makes the route dynamic — ISR/revalidate don't apply — so all CDN caching is driven by the response `Cache-Control` header (1 h fresh + 24 h stale-while-revalidate).
- **Data store.** Vercel KV (Upstash Redis) holds `notams:latest` (a single JSON blob of `NotamApiResponse`), the short-lived `ratelimit:*` buckets, and one `stats:YYYY-MM-DD` counter hash per day (see [Usage stats](#usage-stats-and-admin-dashboard)).
- **Middleware.** [src/middleware.ts](../src/middleware.ts) runs on the Edge for `/api/notams` and `/admin/*` only. On Vercel it runs *before* the CDN cache, which is why launch counting lives there and not in the route handler.
- **Response caching.** `GET /api/notams` responds with `Cache-Control: public, s-maxage=3600, stale-while-revalidate=86400` — the CDN edge serves most user hits without ever reaching the function.
- **Scheduling.** Daily GitHub Action. The Vercel function never scrapes.
- **In-process state.** None for the app. The scraper has a module-scoped `cachedJar` + `jarMintLock` for re-use across retries inside a single run.
- **Startup dependencies.**
  - Vercel / Node ≥ 20 for the web app. No Chromium required at deploy time.
  - GitHub Actions `ubuntu-24.04` runner for the scraper (with `npx playwright install chromium` if `IAA_COOKIE_JAR` is missing). Pinned, not `ubuntu-latest` — see [Daily scrape workflow](#daily-scrape-workflow).
- **Shutdown.** Standard. The Playwright browser in the scraper always goes through `finally { browser.close() }`.

## Daily scrape workflow

[.github/workflows/scrape.yml](../.github/workflows/scrape.yml) runs `scripts/scrape.ts` on a daily cron. The script:

1. Calls `scrapeMobileNotams()` → `{ rawBlocks, fetchedAt, listed, failed }`.
2. Runs each raw block through `parseNotamBlock` ([src/lib/notam/parser.ts](../src/lib/notam/parser.ts)).
3. If zero NOTAMs parsed but the list had entries, **aborts without writing** — preserves the previous KV snapshot.
4. Calls `setLatestNotams(payload)` → `POST /set/notams:latest` on Upstash.
5. Logs `Scraped N/M NOTAMs in <iso>. Errors: K.` and exits 0.

**Runner image is pinned to `ubuntu-24.04`.** `npx playwright install --with-deps` only knows the Ubuntu releases that existed when that Playwright version shipped, and fails outright on a newer one (`Playwright does not support chromium on ubuntu26.04-x64`). When GitHub moved `ubuntu-latest` to 26.04 on 2026-10-22, the job failed at the install step every day until it was pinned (#62). Before moving the runner forward, upgrade `playwright` to a release that lists the target image — 1.61.0 is the first with 26.04. Tracked as #64.

**Triggering a scrape manually:**

```bash
gh workflow run "Daily NOTAM scrape"       # from GitHub CLI
# or from the Actions tab → Daily NOTAM scrape → Run workflow

# Locally (overwrites production KV — use with care):
npx tsx scripts/scrape.ts
```

## Manual NOTAM import (emergency)

**Current state (since 2026-11-14): the daily scrape is disabled.** The IAA moved its NOTAM page from `brin.iaa.gov.il/MobileAeroinfo` to https://aeroinfo.iaa.gov.il/Notams, which sits behind Radware bot protection, and every scrape from 2026-11-10 failed with `WafChallengeError` (#70). The snapshot is published by hand from a capture in a person's browser. Re-enable the cron with `gh workflow enable scrape.yml` only if the IAA allowlists a fixed IP or publishes a feed and the scraper is rewritten for it.

**One-time setup:** run `npm run bookmarklet`, create a browser bookmark, and paste the printed `javascript:` URL as its address.

1. Open https://aeroinfo.iaa.gov.il/Notams in your normal browser and wait for the list to load.
2. Click the bookmark. It expands every entry (`▼`) and downloads the page text as `iaa-notams-YYYYMMDD-HHMM.txt`. If an entry will not expand, or the page is not the loaded list, it alerts and saves nothing. Source: [scripts/capture-bookmarklet.js](../scripts/capture-bookmarklet.js).
3. Dry run, then publish (reads `KV_REST_API_URL` / `KV_REST_API_TOKEN` from `.env.local`). With no file argument the script uses the newest `iaa-notams-*.txt` in `~/Downloads`:

```bash
npm run import:manual -- --dry-run
npm run import:manual
```

**Fallback without the bookmark:** expand every entry by hand (collapsed entries carry only a 3-line preview, not the ICAO text), select the page from "Aeronautical Information Services" down to "Total number of Notams: N", save it as a text file outside the repo, and pass its path: `npm run import:manual -- ~/notams.txt --dry-run`.

The capture runs in a person's browser on purpose. The site sits behind Radware Bot Manager, and unattended scraping of it is not pursued (see [SCRAPING.md](SCRAPING.md)).

The script ([scripts/import-manual.ts](../scripts/import-manual.ts)) extracts each `(A0897/26 NOTAMR … )` block, strips the outer parentheses the site adds, parses it with the same `parseNotamBlock` the scraper uses, and writes `notams:latest` in the same payload shape (`source` is the new page URL, `fetchedAt` is the import time). It refuses to write if any entry was copied without its ICAO text, if the block count disagrees with "Total number of Notams", or if any block fails to parse. The CDN caches `/api/notams` for up to an hour, so a new import can take that long to show up.

## Error handling and logging

### Layers

1. **Individual detail fetch.** Non-WAF transient failure retries once after 800 ms; WAF failure either throws (env jar) or re-mints the jar once per run and retries. Anything still failing lands in `ScrapeResult.failed[]` and is embedded in the stored snapshot's `errors[]`.
2. **`scrapeMobileNotams` top level.** On `WafChallengeError` from the list fetch, the jar is refreshed once and the list fetch retried. Any other throw propagates up.
3. **Scraper script.** Refuses to overwrite KV when the parser yields zero records from a non-empty list.
4. **API route.** Wraps `getLatestNotams()` in `try/catch`. On success → 200; on empty KV → 503 with `errors: ['No cached NOTAMs in KV yet — run the scrape workflow']`; on throw → 500 with the error message.

### Logging

Structured JSON lines via [src/lib/server/log.ts](../src/lib/server/log.ts). One record per event; `stdout` for info, `stderr` for warn/error. Vercel and GitHub Actions both surface these inline in their respective log views — no log aggregator required for basic operations.

| Event | Fields | Where | Meaning |
|---|---|---|---|
| `scrape.jar.mint` | `jarSize`, `durationMs` | Scraper (GitHub Actions) | Playwright minted a fresh cookie jar. Normal on cold start; recurring means `IAA_COOKIE_JAR` is missing or rejected. |
| `scrape.waf_challenge` | `url`, `jarSource`, `stage` | Scraper | Upstream returned a Radware challenge. `jarSource=env` means `IAA_COOKIE_JAR` is stale and needs refresh. |
| `scrape.list.fetched` | `count`, `jarSource` | Scraper | List page parsed; `count` is the number of rows discovered. |
| `scrape.run` | `listed`, `succeeded`, `failed`, `wafFailures`, `durationMs` | Scraper | End-of-run summary. `wafFailures > 0` is the early warning for a cookie jar going bad. |
| `parser.no_notam_id` | `sample` (first 120 chars) | Parser | A raw block had no NOTAM ID pattern. Usually means the list/detail parse emitted garbage. |
| `api.notams.served` | `count`, `durationMs` | API route | Happy path. |
| `api.notams.empty_kv` | `durationMs` | API route | KV held no snapshot. 503 returned. |
| `api.notams.rate_limited` | `key`, `retryAfterSec` | API route | 429 returned. `key` is the client network block (IPv4 /24 or IPv6 /64), masked before emission to keep logs below a raw-IP retention profile. Rate-limit bucketing inside Upstash still uses the full IP. |
| `api.notams.error` | `message`, `durationMs` | API route | 500 returned. |
| `ratelimit.unavailable` | `message`, `limiter?` | API route / admin login | Upstash limiter threw. NOTAM requests are allowed (fail-open); with `limiter: 'admin'` the login attempt is refused (fail-closed). |
| `analytics.record.failed` | `message` | Middleware | Writing a launch counter failed. The request itself was unaffected. Logged at most once a minute per instance. |
| `admin.login.succeeded` | `key` | Admin login | Successful sign-in. `key` is the masked network block. Credentials are never logged. |
| `admin.login.failed` | `key` | Admin login | Wrong username or password. |
| `admin.login.rate_limited` | `key` | Admin login | More than 5 attempts in a minute from this client. |
| `admin.stats.read_failed` | `message` | `/admin` | Reading the counters failed; the dashboard shows an "unavailable" banner. |

## Rate limiting

`GET /api/notams` is rate-limited via `@upstash/ratelimit` with the existing Upstash Redis credentials. Sliding window **30 requests/minute per client IP**. The key is derived from (in order) `request.ip` (verified TCP peer from Vercel), `x-forwarded-for[0]`, `x-real-ip`, and finally the sentinel `anon`. On self-hosted deployments behind a non-trusting proxy, `x-forwarded-for` is client-controllable — strip it before the app receives the request if that's your posture. Exceeded requests return:

```
HTTP/1.1 429 Too Many Requests
Retry-After: 42
X-RateLimit-Limit: 30
X-RateLimit-Remaining: 0
Cache-Control: no-store

{"notams":[],"count":0,"errors":["Rate limit exceeded. Retry in 42s."],…}
```

**Fail-open semantics.** If the Upstash backend is unreachable, the limiter throws, [src/lib/server/rate-limit.ts](../src/lib/server/rate-limit.ts) catches, logs `ratelimit.unavailable`, and allows the request. Rationale: a temporarily-unreachable limiter is a worse outcome than a permissive one for a public NOTAM feed.

Tuning the limit: edit `LIMIT` and `WINDOW` constants at the top of `src/lib/server/rate-limit.ts`. No env knob — changing these is a deliberate code change that should go through review.

## Usage stats and admin dashboard

A hidden, password-protected page at `/admin` shows who uses the app over a 7/30/90-day range: users today, users per day, opens per user, daily users by platform, what brought them to the website, their countries, and how many other callers use the feed. A collapsed section, *Launches, cities and trends*, holds the launch counts, platform split, biggest changes, busiest days, client families, web addresses, heatmap and top cities. Nothing links to the page, it is `noindex`, and it is web-only: it is not part of the iOS or Android bundles.

**Unique users.** [src/lib/analytics/visitors.ts](../src/lib/analytics/visitors.ts) hashes IP + user agent with a random per-day salt and adds the code to a Redis HyperLogLog; a visitor's first appearance each day bumps the `u:*` totals. The salt (`stats-salt:DATE`) and the HyperLogLog (`stats-visitors:DATE`) expire within 26 hours of last use. Consequences:

- Users are unique within a day only. Do not add days up into a number of people; new versus returning cannot be known.
- It is an estimate: one person on Wi-Fi and mobile data counts twice, and people behind one address with identical browsers count once.
- Counting starts with v0.7.14.

**Where they came from.** The referring site, when the browser sends one. Chat apps usually do not, so share tagged links instead: `https://notam-viz.vercel.app/?utm_source=whatsapp` shows up as "Tagged link: whatsapp" (letters, digits, `-` and `_`, up to 30). App installs are only visible in App Store Connect and Play Console.

**Not measured.** What people search for and how long they stay. Both happen on the device and never reach the server; measuring them needs client code.

**What is counted.** Every `GET /api/notams` is one launch: the apps and the website each fetch it once per start. [src/middleware.ts](../src/middleware.ts) classifies the request and increments counters after the response has been handed back (`waitUntil`), so it adds no latency and cannot fail the request.

| Platform | Rule |
|---|---|
| `bot` | Missing user agent, or one matching a crawler/tool pattern (`bot`, `curl`, `python`, …). |
| `ios` | `Origin: capacitor://localhost` (the iOS shell's scheme). |
| `android` | `Origin: https://localhost` (the Android shell's scheme). |
| `web` | Everything else. |

The apps are told apart by Origin only, never by user agent: in-app browsers (Instagram, Gmail) share the WebView user-agent traits and would otherwise be counted as the apps.

**What loads the feed.** A `web` launch is not always a visitor. [src/lib/analytics/source.ts](../src/lib/analytics/source.ts) splits them using request headers only, so neither the website nor the apps had to change:

| Source | Rule |
|---|---|
| `site` | Our own page fetched it (own `Origin`, `Sec-Fetch-Site: same-origin`, or own `Referer`). |
| `embed` | Another website's page fetched it. Its host name is counted under `site:`. |
| `direct` | No web page involved: a script, a server or someone else's app. |

These headers can be forged, so treat the split as an indication. Opening `/` also counts where the visitor came from (`uref:`); only requests that accept HTML count, which leaves out prefetches and the service worker's precache. These counters start with v0.7.13 and older days have none.

**Reading a spike.** Look at *Busiest days* first. Most of a day in one hour or one city suggests a single caller; then check *What loads the feed*. A launch is a fetch, not a person, so compare it with the daily users. For individual requests, use `vercel logs --environment production --since 1h --json`; the plan's retention limits how far back it goes.

**Launches without a platform.** Some stored fields are `h:16` rather than `h:16:web`. Their counts match the same day's city totals, so the dashboard includes them as "Platform not recorded". The cause is unknown.

**Storage.** One Redis hash per Israel-local day, expiring after 400 days:

```
stats:2026-11-03
  h:14:ios     -> 12     launches in the 14:00 hour from the iOS app
  city:Haifa   -> 31     launches located in Haifa (bots excluded)
  src:direct   -> 9      web launches by source
  client:direct:Chrome -> 9    the same, by client family from a fixed list
  host:example.org     -> 12   web launches by the address of ours that was used
  site:example.com     -> 2    other websites loading the feed
  u:ios                -> 7    unique visitors: ios | android | site | embed | direct
  ucountry:IL          -> 9    unique people by country
  uref:example.com     -> 5    unique website visitors by origin: host, link:{tag} or direct
  opens:people         -> 21   launches by people (apps and our website)
```

A web launch takes up to about fifteen small Redis commands, run after the response. `site:` and `uref:` names come from the caller, so once a day's hash has 1,000 fields new ones are counted as `other`. No IP address, full user agent, identifier or per-launch record is stored; the city comes from Vercel's IP geolocation; the IP is used in memory for the daily visitor code and never written. To wipe the history, delete the `stats*` keys — the snapshot and rate limiter are unaffected.

**Access.** `/admin/login` takes the username and password from the `ADMIN_*` environment variables (see [Environment variables](#environment-variables)) and sets an 8-hour, HttpOnly, Secure, SameSite=Strict cookie scoped to `/admin`, signed with `ADMIN_SESSION_SECRET`. Login attempts are limited to 5 per minute per client and that limiter fails closed. To change the credentials, update the variables in Vercel and redeploy; to force every session out, also rotate `ADMIN_SESSION_SECRET`.

**Local check.** `.env.local` holds the production Upstash token, so do not run with `STATS_RECORD=1` against it — the test launches would land in the real counters. Point `KV_REST_API_URL` at a scratch store instead.

## CI

[.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every pull request and every push to `main`:

```
npm ci
npm run lint        # next lint + custom rules (see .eslintrc.json)
npm run typecheck   # tsc --noEmit
npm run test        # vitest run
```

A green CI means: no ESLint errors, no TypeScript errors, and all Vitest tests pass. The scrape workflow (`scrape.yml`) is separate and continues to run on its daily cron.

Running the same gates locally:

```bash
npm run lint && npm run typecheck && npm run test
```

All three must pass before merging. The `test` gate also prevents regressions on the fixes from v0.4.0 (Q-code subject extraction, coord-parser Pattern 1c, WAF detection).

## Cookie-jar refresh procedure

Follow this when the scrape workflow fails with a `WafChallengeError` AND the fallback Playwright mint also failed (the env cookies are rejected and the headless-Chromium mint couldn't clear the challenge either). If only the env jar is stale, the scraper now auto-mints via Playwright and keeps running; a forced rotation is only needed when Playwright mints are being blocked from the runner's IP as well.

### 1. Open the IAA mobile site in your real Chrome

```
https://brin.iaa.gov.il/MobileAeroinfo/maiNotam.aspx
```

If you briefly see a page titled **Error 100**, wait ~5 s — `stormcaster.js` runs its challenge and redirects you to the real list.

### 2. Click into one detail page

Click any NOTAM row. The detail page should render with `Q) … A) … B) … C) … E) …` lines. That confirms your Chrome session is challenge-passed *for detail URLs* (the most restrictive path).

### 3. Copy the `Cookie:` header from DevTools

- Open DevTools, click **Network**, Cmd+R to refresh.
- Click the `maiDetails.aspx?rowID=…` row, scroll Request Headers, find `Cookie:`.
- Click the value → Cmd+A → Cmd+C. It's typically 500–2000 characters.

### 4. Check UA alignment

In the same Request Headers panel find `User-Agent:` — confirm it matches `USER_AGENT` in [src/lib/server/scraper-mobile.ts](../src/lib/server/scraper-mobile.ts). If Chrome has rolled forward, update `USER_AGENT` **and** the `sec-ch-ua` value in `BROWSER_HEADERS` before committing. Fingerprint mismatches can trigger re-challenge.

### 5. Paste into the right place

**For GitHub Actions:**

```bash
gh secret set IAA_COOKIE_JAR
# paste the one-line value, Enter, Ctrl+D
```

**For local use:**

```bash
cp .env.local.example .env.local      # first time only
# edit .env.local:
IAA_COOKIE_JAR=__uzma=…; __uzmb=…; TS…; ASP.NET_SessionId=…; uzmxj=…
```

No quotes, no line breaks inside the value.

### 6. Trigger a scrape and verify

```bash
gh workflow run "Daily Scrape"
# or:
npx tsx scripts/scrape.ts
```

Expect the logs to show `Scraped N/M NOTAMs …` with a reasonable `N` (100–120 typical) and `Errors: 0` or a handful.

### Failure hints

- **Still getting `WAF challenge with IAA_COOKIE_JAR`** — the cookies didn't carry. Re-copy the whole `Cookie:` value, confirm no line wraps.
- **`Radware WAF challenge` with `IAA_COOKIE_JAR` unset** — Playwright is running and failing. Paste cookies.
- **Zero NOTAMs parsed from a non-empty list** — the list-page DOM changed. Check the `tr[onclick^="rowClicked"]` / `td.DivRecordID` / `td.DivLocation` selectors in `parseList`. The scraper script refuses to overwrite KV in this case, so you'll see the error without losing data.

## Deployment notes

- **Vercel:** works on the default Node runtime. Attach a Vercel KV / Upstash Redis integration to the project — it auto-provisions `KV_REST_API_URL`, `KV_REST_API_TOKEN`, etc. The Vercel function never invokes Playwright, so Chromium download size is a non-issue for the web app. `serverComponentsExternalPackages: ['playwright']` keeps the bundler from trying to include it.
- **GitHub Actions runner:** the scraper lives here. Install Chromium inside the workflow (`npx playwright install chromium`) only if you expect the jar-mint fallback to run. With `IAA_COOKIE_JAR` set, Playwright is not launched at runtime but `playwright` is still imported — `playwright` needs to remain in `dependencies`.
- **Self-hosted:** any Node ≥ 20 host works. Provide `KV_REST_API_URL` and `KV_REST_API_TOKEN` and you're done.
- **Horizontal scaling.** Safe — KV is the only state. The CDN caches most hits.
- **TLS:** handled by Vercel / your host.
