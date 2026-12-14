# HiveLedger — Beekeeping Operations Demo

A small public demo of workflows from a separate app I use to manage my apiaries.

[Live demo](https://pfirsowicz.github.io/beekeeping-operations-demo/) · [CI](https://github.com/pfirsowicz/beekeeping-operations-demo/actions/workflows/ci.yml) · [Latest release](https://github.com/pfirsowicz/beekeeping-operations-demo/releases/tag/v1.1.0)

## Engineering decisions and evidence

- **Colony history:** Colonies keep their identity when moved; date checks prevent inconsistent history. [Rules](docs/domain.js) · [Tests](test/domain.test.js).
- **Safe writes:** The local SQLite API uses transactions, idempotent operation IDs and revision checks. [Code](src/sqlite-store.js) · [Tests](test/sqlite.test.js).
- **Operation IDs (both modes):** the first command under an ID reserves it, even if it changed nothing. The identical command again is a replay (current state returned, nothing changes); a different command is rejected with `CONFLICT`. Reservations end on reset. After a lost response, a form save retries the exact original operation. A follow-up completion reuses its ID but takes the current date, so a retry after midnight can be rejected as a conflict.
- **Generation:** every copy of the data has a generation that changes on reset. Mutations must send it (`expectedGeneration`, required over HTTP) and it is checked before replay and revision, so a session from before a reset can never write.
- **SQLite file version:** `PRAGMA user_version` is 1. Unversioned files from earlier builds are upgraded in place; a newer version is refused before anything is changed.
- **Follow-up chronology:** the earliest completion date of a follow-up is kept, so reopening and completing again cannot loosen the rule that an inspection cannot be dated after its follow-up was completed. Follow-ups completed before this was recorded, and inspections with legacy future dates, carry no such constraint.
- **Browser concurrency:** saves, reset and first-run seeding share one Web Lock (`hiveledger-write`); browsers without Web Locks keep best-effort protection (revision and generation checks only). The local API is unauthenticated and must stay loopback-only.
- **Audit trail:** Inspection edits record changed values; moves keep their source and destination. [Rules](docs/domain.js) · [Tests](test/api.test.js).
- **Local API boundary:** Cross-origin writes and foreign `Host` names are refused, though there is still no authentication. [Code](src/server.js) · [Tests](test/server-security.test.js).
- **Missing versus zero:** Unchecked observations are kept separate from measured values. [Rules](docs/domain.js).

## What it does

- Browse apiaries and colonies, and record inspections.
- Create and complete follow-up tasks.
- Move colonies and review their history.
- See which colonies need attention: overdue follow-up, low stores, queen and eggs not seen, or no inspection in 21 days. The 21-day interval (`INSPECTION_INTERVAL_DAYS`) is an arbitrary demonstration default, not a beekeeping recommendation; the list is a record-keeping prompt only.

## Run locally

Requires Node.js 22.13+.

```bash
npm ci
npm run check
npm test
npm run audit:public
npm start
```

Open `http://127.0.0.1:3000`. The local API uses SQLite (in memory by default). Run `npm run test:browser` for Chrome checks. See [browser test notes](docs/browser-acceptance.md) and, for maintenance, [AGENTS.md](AGENTS.md).

## Demo and source

- **GitHub Pages:** Static demo using synthetic sample records in each visitor's browser `localStorage`; no hosted API, login or production connection.
- **Local app:** A separate loopback-only Node/SQLite API, not deployed on GitHub Pages.
- The public implementation is **not** the private beekeeping application. No real apiary records or credentials are included.
- Original code and design: **All Rights Reserved**. See [LICENSE](LICENSE) and [design notes](docs/DESIGN.md).

## Screenshot

![HiveLedger dashboard](docs/screenshots/hiveledger-dashboard.png)
