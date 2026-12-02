# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use GitHub's private reporting: on the repository page open **Security**, then **Report a vulnerability**. If that button is not available, open an issue titled "Security contact request" with no details, and a maintainer will arrange a private channel.

Include what you found, how to reproduce it, and what you think the impact is. You will get an acknowledgement within 7 days. Fixes for confirmed issues are prioritised over feature work, and you will be credited in the release notes unless you prefer otherwise.

## Supported versions

Only the latest release on `main` (see `version` in [package.json](package.json)) is supported. The web deployment at https://notam-viz.vercel.app always runs it.

## Scope

In scope:
- The web app and its API (`/api/notams`, `/admin`).
- The iOS and Android shells in `ios/` and `android/`.
- The import and scrape scripts, the build tooling and the CI workflows in this repository.

Out of scope:
- The Israel Airports Authority website and its bot protection. Findings there go to the IAA.
- OpenStreetMap tile servers and other third-party services.
- Denial of service by sheer volume, and missing hardening that has no demonstrated impact.

## What this project does to stay safe

- No user accounts and no per-user data. Launch counts are anonymous daily totals (see [PRIVACY.md](PRIVACY.md)).
- The `/admin` dashboard is configured only through environment variables and answers 404 when they are missing. There are no default credentials anywhere in the repository.
- `/api/notams` is rate limited per client IP.
- Signing keys, keystores and `.env.local` are gitignored.

The most recent review and its open items are in [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md).

## If you find a secret in the repository

Report it privately as above, even if it looks expired. Do not use it.
