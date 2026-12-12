# Audit checkpoint — branch audit/hiveledger-reliability

Working file for handover; delete before merging.

Baseline `3bcb8f0`: check, 37/37 tests, audit:public and test:browser passed (Node 22.23.5).

## Completed and verified (62/62 tests in UTC and Pacific/Auckland, browser checks pass)
- Domain: follow-up reopening, future dates, brood coercion, same-day move order, long ids.
- Server: cross-origin writes, foreign Host, null body, oversize body.
- UI: modal errors, retry idempotency, conflict/storage recovery, mobile reset, colony preselect, focus.
- Feature: "Needs attention" list.

- Independent review: five findings (legacy future dates, stale follow-up replay, storage warning, non-string enums, timezone-blind test), all fixed.

## Second assignment (verified; 72 tests on Node 22 and Node 24.24, browser checks pass)
- Reset generation: stale sessions rejected in both modes (6f634db, UI follows).
- Ambiguous save: after a no-verdict failure the UI checks whether the operation landed; no duplicate (browser + SQLite).
- Browser cross-tab: read-check-write serialised with Web Locks where available, plus generation check.
- Follow-up completion date stored (SQLite `completions` table); inspections cannot be redated after it.
- Unchanged edits: no audit event, no revision.
- SQLite: busy_timeout 2s, BUSY -> HTTP 503, atomic reads, race-safe init, upgrade of older DB files.
- Differential browser/SQLite test over random command sequences.

## Unfinished
Nothing. Second review done directly (no new defects): legacy states, reused operation ids, bad generation, no-op edits, lock handling probed. PR #22 is a draft awaiting owner review.

## Compound-failure round (verified)
Invariants checked across retries, resets, legacy data and lost responses. Review findings were not delivered (agent hit the usage limit), so cases were derived directly.
- Legacy future-dated inspection must not block completing its follow-up (fixed; domain + SQLite test).
- A lost response followed by a failed confirmation lookup must not let an edited form record a second inspection (fixed; browser test, red before / green after).
- Saving an unchanged edit tells the user nothing was recorded.
- Residual: a request still in flight when the confirmation lookup runs could land afterwards; not detectable client-side.

## External review round (7 findings; all implemented, see PR for evidence)
1 generation required, checked before replay (c913470) · 2 earliest completion kept (8d1a164 ancestor) · 3 PRAGMA user_version=1, newer refused (c913470) ·
4 browser receipts like SQLite operations (domain) · 5 exact-operation replay, no confirmation lookups (a18e872) ·
6 reset/seed/save share the Web Lock (a18e872) · 7 fixtures close DB handles before rmdir, asserted via /proc (c913470).
Windows itself was not available; final Windows verification is left to the reviewer.

## Not addressed
- Web Locks unavailable in some browsers: cross-tab check there is best-effort (revision check only).
- Opening a database file with a newer schema is not detected.

## Blocked
(none)
