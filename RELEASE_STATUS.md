# Release status — 15 December 2026

- **Latest versioned release:** [v1.1.0](https://github.com/pfirsowicz/beekeeping-operations-demo/releases/tag/v1.1.0); All Rights Reserved for original source.
- **Source branch:** `master`. Release/tag was verified on 24 October 2026.
- **On `master` since v1.1.0, not in a versioned release:** navigation cleanup (#19), CI trigger and Node 24 baseline (#20), local theme assets (#21), data-integrity and recovery fixes (#22). `package.json` still says 1.1.0, and the v1.1.0 tag is intentionally retained.
- **Live demo:** [GitHub Pages](https://pfirsowicz.github.io/beekeeping-operations-demo/) — synthetic browser-only data; local Node/SQLite API is not hosted.
- **Last recorded Pages deployment:** `32911a991b9809a7fda28483d81f2e3b11c13238`, 12 December 2026, which is ahead of v1.1.0. [CI run](https://github.com/pfirsowicz/beekeeping-operations-demo/actions/runs/48930983661) and [Pages deployment](https://github.com/pfirsowicz/beekeeping-operations-demo/actions/runs/48930982546) succeeded. The project owner records a successful independent live verification the same day. Later merges redeploy Pages; check the deployment runs for the current revision.

## Evidence

- [Initial public demo — PR #1](https://github.com/pfirsowicz/beekeeping-operations-demo/pull/1), commit `7d55870de00fdb27b1238e46a347816be413cb31`.
- [Harvest/Studio themes — PR #2](https://github.com/pfirsowicz/beekeeping-operations-demo/pull/2), commit `fe45c7c7fa26a9d0a4221f965547591816e4ebd8`.
- [PR CI](https://github.com/pfirsowicz/beekeeping-operations-demo/actions/runs/39941053293) and [post-merge CI](https://github.com/pfirsowicz/beekeeping-operations-demo/actions/runs/40020136403) passed on Node 22/24.
- GitHub Pages assets returned HTTP 200; live Chrome displayed the dashboard and theme selector.
- [Browser acceptance](docs/browser-acceptance.md) records separate local and hosted checks.
- [Design/asset separation](docs/DESIGN.md) documents original styling; no private source or records were published.

## Outstanding technical findings

- **Follow-up retry across midnight.** A retry reuses the operation ID but takes the current date (`docs/app.js`, `complete-task`). If the first attempt was applied but its response was lost, a retry on a later day is rejected with `CONFLICT` instead of being replayed. _Evidence:_ the page behaviour is from reading the code and has not been reproduced in a browser; the SQLite store's rejection of a reused ID with a different date was reproduced.
- **`--live` through npm.** `npm run test:browser -- --live` passes the flag to the second script only, so the checks run locally. _Evidence:_ reproduced.
- **No CI on pull requests.** CI runs on pushes to `master` only. _Evidence:_ `.github/workflows/ci.yml`.
- **Syntax check coverage.** `npm run check` does not include `docs/theme.js`. _Evidence:_ `package.json`.

## Release checks

- Pull requests do not trigger CI: run the [local checks](AGENTS.md#verify-a-change) on the candidate first.
- **After merge:** confirm CI on `master` and the Pages assets, then run `node scripts/browser-acceptance.js --live`.
- A green CI run is not proof of deployment.
- Keep releases/tags for meaningful version changes, with explicit review.
