# Contributing

Thanks for helping. This is a small, deliberately simple app, and changes that keep it that way are the easiest to merge.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Contributions are licensed under the repository's [MIT license](LICENSE). Security problems go through [SECURITY.md](SECURITY.md), not a public issue.

## Before you start

- **Small fix or docs change:** open a pull request directly.
- **Anything larger:** open an issue first so we can agree on the approach before you spend time on it.
- **Wrong or missing NOTAM:** use the "NOTAM data issue" template and paste the raw ICAO text. That text becomes a test fixture.

## Set up

Requires Node 22 (see `.nvmrc`) and npm.

```bash
git clone https://github.com/orad86/notam-viz.git
cd notam-viz
npm install
npm run test
```

The test suite needs no credentials. To run the app you need a free [Upstash Redis](https://upstash.com) database; the README quickstart explains how to seed it with the sample NOTAMs in `tests/fixtures/`.

## Making a change

1. Branch off `main`: `feat/...`, `fix/...`, `docs/...`.
2. Make the change, with tests where there is logic to test.
3. Run all three checks CI runs:

   ```bash
   npm run lint
   npm run typecheck
   npm run test
   ```

4. Open a pull request using the template. Link the issue with `Closes #N`.

Keep each pull request to one concern. Update the docs a change touches, and bump the patch version in `package.json` if the change is user-visible.

## Rules that matter here

These are easy to break and each has a reason behind it:

- **Parsers are the highest-risk code.** Any change to `src/lib/notam/parser.ts`, `coord-parser.ts` or `qcodes.ts` needs a fixture-backed test in the matching `*.test.ts` first.
- **Map changes: test against `next build && next start`**, not `next dev`. Dev mode's double-invoked effects hide Leaflet layer bugs.
- **Design system.** Use the token utilities (`bg-paper-raised`, `text-ink-2`), never raw hex. `src/app/theme/tokens.css` and `tailwind-bridge.css` are copied from an upstream repo and are not edited here. Light theme only. Icons come from `lucide-react`; no emoji in source or docs.
- **Strict TypeScript and ESLint.** `any` needs a comment explaining why.
- **No new dependencies without a specific reason.** The runtime UI dependencies are `lucide-react`, `clsx` and `tailwind-merge`.
- **Anonymous stats only.** Never store an IP, user agent or per-launch record. Unique visitors are an estimate made with a salt that is deleted after about a day (`src/lib/analytics/visitors.ts`); do not lengthen its life or link one day to the next.
- **No secrets in the repository,** not even sample values for the `/admin` credentials. `/admin` is never linked from the UI or listed in `robots.txt`.
- **One source for URLs, KV keys and cache windows:** `src/lib/server/config.ts`. Do not inline them elsewhere.
- **Log with `log(level, event, fields)`** from `src/lib/server/log.ts`, using dotted event names such as `api.notams.served`.
- **Map internals.** Every NOTAM path is `interactive: false` and clicks are resolved in `hit-test.ts`. `pane`, `interactive` and `className` are top-level props on the react-leaflet component, never inside `pathOptions`. Focus and selection state is a class on the `notams` pane, not a style prop. There are no Leaflet popups.
- **Layout.** Anything anchored below the header offsets by `--app-header-h`, not a literal `3rem`, because iOS adds a safe-area inset. Use `md:` variants rather than an `isDesktop &&` class switch, which causes a hydration jump.
- **No `target="_blank"` on an internal route.** The native shells hand it to the OS, where the route cannot resolve. Use `next/link`.
- **Native shells.** Never commit `src/app/_api_native_disabled`, `android/key.properties`, a `.jks` or `.keystore`. `ios-templates/` and `android-templates/` are the source of truth for hand edits to the generated projects. New server-only paths go in the `SERVER_ONLY` list in `scripts/native-build.mjs` and in `tests/server/route-layout.test.ts`.
- **Do not re-enable the image optimizer** (`images.unoptimized` in `next.config.mjs`) or add `remotePatterns` without reading [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md).

## About the data source

The NOTAMs come from https://aeroinfo.iaa.gov.il/Notams, which sits behind bot protection. The project publishes its snapshot from a capture made in a person's own browser (see [docs/OPERATIONS.md](docs/OPERATIONS.md)). Pull requests that add ways around that protection, such as stealth browsers, proxies or challenge solvers, will not be accepted.

## Where things live

[docs/STRUCTURE.md](docs/STRUCTURE.md) is the map of the repository, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the pieces fit together.
