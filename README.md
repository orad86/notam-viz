# NOTAM Visualizer

An interactive map of Israeli NOTAMs. Every active notice is drawn where it applies, decoded into plain language, and filterable by route, altitude and time.

**Live:** https://notam-viz.vercel.app

[![CI](https://github.com/orad86/notam-viz/actions/workflows/ci.yml/badge.svg)](https://github.com/orad86/notam-viz/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Next.js 14](https://img.shields.io/badge/Next.js-14-black)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178c6)

![Every NOTAM on the map, with the filterable list beside it](docs/images/desktop-map.jpg)

> **Not for flight planning.** This is an unofficial tool for situational awareness. It is not a certified aeronautical product, it is not affiliated with the Israel Airports Authority (IAA), and data can be incomplete, delayed or wrongly parsed. Always use the official source: https://aeroinfo.iaa.gov.il/Notams.

## What it does

NOTAMs are terse ICAO telex messages. NOTAM Visualizer parses them, places them on a map, and decodes the Q-code and contractions so you can read them.

| Decoded detail | Route filter |
|---|---|
| ![A runway NOTAM selected, with its area on the map and the decoded fields](docs/images/desktop-detail.jpg) | ![A two-point route with only the NOTAMs that affect it listed](docs/images/desktop-route.jpg) |
| Select a NOTAM to see its area, validity, schedule, altitude band and a decoded Q-code, with the raw text one click away. | Enter waypoints, an altitude and a time window. Only NOTAMs that affect that flight stay on the map. |

On a phone the same UI becomes a map with a bottom sheet:

<p align="center"><img src="docs/images/mobile-detail.jpg" alt="The mobile layout: map above, NOTAM detail sheet below" width="320"></p>

### Features

- **Map and list in sync.** Search, category chips and a time window (now, 2 h, 24 h, 7 d, custom) filter both at once.
- **Route planner.** Waypoint, airport and navaid codes autocomplete from bundled KML data. The app draws the route with a 1 km corridor and shows only NOTAMs that intersect it at your altitude.
- **Overlapping NOTAMs stay reachable.** A click on a stack of shapes offers all of them, not only the top one.
- **Reference layers.** Airports, navaids, VFR waypoints and IFR intersections with Jeppesen-style symbols.
- **Export** the filtered view, or a hand-picked selection, to PDF, GPX or KML.
- **My position.** An optional aircraft marker from your device's location. The fix never leaves the device.
- **Installable.** A PWA with an offline shell, plus native iOS and Android apps built from the same code with Capacitor.
- **Private by design.** No accounts, no third-party analytics. Launch counts are anonymous daily totals ([PRIVACY.md](PRIVACY.md)).

## How it works

```
aeroinfo.iaa.gov.il  -->  capture (your browser)  -->  import script  -->  Upstash Redis
                                                                               |
                         browser / iOS / Android  <--  /api/notams  <----------+
```

1. The IAA publishes NOTAMs on https://aeroinfo.iaa.gov.il/Notams.
2. That site is behind bot protection, so the snapshot is captured in a person's own browser by a bookmarklet that expands every entry and saves the page text. The project does not try to get automated clients past that protection.
3. `npm run import:manual` validates the capture (nothing collapsed, count matches the page total, every block parses), turns it into structured NOTAMs and stores one JSON snapshot in Upstash Redis.
4. `GET /api/notams` serves the snapshot, CDN-cached for an hour and rate limited per IP. The UI is a Next.js app with a Leaflet map.

The step-by-step procedure is in [docs/OPERATIONS.md](docs/OPERATIONS.md#manual-notam-import-emergency). The old automated scraper is kept for reference in [docs/SCRAPING.md](docs/SCRAPING.md).

## Getting started

You need Node 22 (see `.nvmrc`), npm, and a free [Upstash Redis](https://upstash.com) database. There is no demo mode: the app reads its NOTAMs from Redis.

```bash
git clone https://github.com/orad86/notam-viz.git
cd notam-viz
npm install
cp .env.local.example .env.local
```

Put your database's REST URL and token in `.env.local`:

```
KV_REST_API_URL=https://<your-db>.upstash.io
KV_REST_API_TOKEN=<read-write token>
```

Seed it with the six sample NOTAMs from the test fixtures, then start the app:

```bash
npm run import:manual -- tests/fixtures/iaa/aeroinfo-copy.txt
npm run dev
# http://localhost:3000
```

To load real data, follow the capture procedure in [docs/OPERATIONS.md](docs/OPERATIONS.md#manual-notam-import-emergency). Use a store of your own for local work; do not point a local run at someone else's production database.

Run the checks CI runs:

```bash
npm run lint && npm run typecheck && npm run test
```

## Tech stack

Next.js 14 (App Router) and React 18, TypeScript in strict mode, Tailwind CSS v4, Leaflet with react-leaflet, Upstash Redis, Vitest, and Capacitor 8 for the native shells. Deployed on Vercel.

## Documentation

| Doc | What is in it |
|---|---|
| [docs/STRUCTURE.md](docs/STRUCTURE.md) | Repository layout and where new files belong |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Modules and data flow |
| [docs/REFERENCE.md](docs/REFERENCE.md) | The `ParsedNotam` shape, geometry types, Q-code tables and the `/api/notams` contract |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Environment variables, importing a snapshot, logging, rate limiting, usage stats, deployment |
| [docs/TESTING.md](docs/TESTING.md) | Test setup, fixtures, conventions and gaps |
| [docs/SCRAPING.md](docs/SCRAPING.md) | Historical notes on the old automated scraper |
| [docs/IOS.md](docs/IOS.md), [docs/ANDROID.md](docs/ANDROID.md) | Building and releasing the native apps |
| [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) | The latest security review and its open items |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Release notes and known technical debt |
| [CLAUDE.md](CLAUDE.md) | Conventions for AI coding agents, which people will find useful too |

<details>
<summary>npm scripts</summary>

| Script | Purpose |
|---|---|
| `npm run dev` | Dev server on port 3000 |
| `npm run build` / `npm run start` | Production build and server. Verify map changes here, not in dev |
| `npm run lint` / `npm run typecheck` / `npm run test` | The three CI checks |
| `npm run test:watch` | Vitest in watch mode |
| `npm run import:manual` | Validate a capture and publish it to Redis (`-- --dry-run` to preview) |
| `npm run bookmarklet` | Print the capture bookmarklet as a `javascript:` URL |
| `npm run scrape` | The old automated scraper. Disabled, see [docs/SCRAPING.md](docs/SCRAPING.md) |
| `npm run icons` | Rasterise the icon SVG into the PWA, iOS and Android sets (needs `sharp`) |
| `npm run native:build` / `ios:build` / `android:build` | Static export plus `cap sync` for the native shells |
| `npm run ios:open` / `android:open` | Open the project in Xcode or Android Studio |
| `npm run android:aab` | Signed Play bundle (needs `android/key.properties` and JDK 17 to 21) |
| `npm run play:assets` | Build the Play listing assets |

</details>

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; it is short. Found a wrong or missing NOTAM? Open a [NOTAM data issue](https://github.com/orad86/notam-viz/issues/new?template=data_issue.yml). Found a vulnerability? See [SECURITY.md](SECURITY.md) and report it privately.

## Acknowledgements

- NOTAM data is published by the Israel Airports Authority. This project is independent and unofficial.
- Map tiles are from [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, rendered with [Leaflet](https://leafletjs.com).
- Icons are from [Lucide](https://lucide.dev).

## License

[MIT](LICENSE) © Orad Eldar. See also the [Terms of Use](TERMS.md) and [Privacy Notice](PRIVACY.md) of the hosted service.
