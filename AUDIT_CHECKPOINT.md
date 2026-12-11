# Audit checkpoint — branch audit/hiveledger-reliability

Working file for handover; delete before merging.

Baseline `3bcb8f0`: check, 37/37 tests, audit:public and test:browser passed (Node 22.23.5).

## Completed and verified (62/62 tests in UTC and Pacific/Auckland, browser checks pass)
- Domain: follow-up reopening, future dates, brood coercion, same-day move order, long ids.
- Server: cross-origin writes, foreign Host, null body, oversize body.
- UI: modal errors, retry idempotency, conflict/storage recovery, mobile reset, colony preselect, focus.
- Feature: "Needs attention" list.

- Independent review: five findings (legacy future dates, stale follow-up replay, storage warning, non-string enums, timezone-blind test), all fixed.

## Unfinished
Nothing planned. PR #22 is a draft awaiting owner review.

## Not addressed (owner decision or low value)
- Reset restarts revision at 0, so a stale session can pass the revision check after a reset.
- No SQLite busy_timeout for a second process on the same file.
- Unchanged edits still add an audit event.
- An edit can date an inspection after its follow-up completion.
- After a lost response, changing the form and saving again can record a second inspection.
- Browser-mode revision check across tabs is not locked.

## Blocked
(none)
