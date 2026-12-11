# Audit checkpoint — branch audit/hiveledger-reliability

Working file for handover; delete before merging.

Baseline `3bcb8f0`: check, 37/37 tests, audit:public and test:browser passed (Node 22.23.5).

## Completed and verified (58/58 tests, browser checks pass)
- Domain: follow-up reopening, future dates, brood coercion, same-day move order, long ids.
- Server: cross-origin writes, foreign Host, null body, oversize body.
- UI: modal errors, retry idempotency, conflict/storage recovery, mobile reset, colony preselect, focus.
- Feature: "Needs attention" list.

## Unfinished
- Independent review of the diff.

## Not addressed (owner decision or low value)
- Reset restarts revision at 0, so a stale session can pass the revision check after a reset.
- No SQLite busy_timeout for a second process on the same file.
- Unchanged edits still add an audit event.
- An edit can date an inspection after its follow-up completion.

## Blocked
(none)
