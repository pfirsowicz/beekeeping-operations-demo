# Browser acceptance — 24 October 2026

Historical results for the then-published GitHub Pages demo. That version had eight disabled premium links; they were removed by the 30 October change (PR #19).

## Run

- Local static demo: `npm run test:browser`.
- Published Pages: `node scripts/browser-acceptance.js --live` (**only after deployment**). Do not use `npm run test:browser -- --live`: the flag reaches only the second script, so everything runs locally.
- Requires Node.js 22.13+ and local Chrome (or `CHROME_EXECUTABLE`).

## Results on 24 October

- **PASS locally and on GitHub Pages:** Chrome at 1440, 768, 390 and 320 px.
- Checked inspection create/edit, follow-up completion, colony relocation, reload, reset, theme persistence, no horizontal overflow or page errors.
- Verified disabled menu items did not activate in that historical release.
- Windows Node 22.12.0 was below the required version; its failed run is **not** counted as a pass.

## Navigation change — 30 October (merged, PR #19)

- Replaced the disabled-item test with checks of the five implemented views and keyboard navigation.
- PR CI passed on Node 22/24 (including local browser checks), before the 7 November trigger change.
- For later deployment and live verification, see [release status](https://github.com/pfirsowicz/beekeeping-operations-demo/blob/master/RELEASE_STATUS.md).

## Recovery checks

`npm run test:browser` also runs `scripts/browser-regressions.js`: modal errors, revision conflicts, retry after a lost response, unreadable or blocked storage, small-screen reset and the attention list, against browser storage and the local SQLite API.

## Limits

- The width checks above use synthetic browser storage; only the recovery checks exercise the local SQLite API.
- Not a full accessibility, security or production-deployment audit.
