# Audit checkpoint — branch audit/hiveledger-reliability

Baseline `3bcb8f0` (master): npm run check, npm test (37/37), audit:public, test:browser (4 widths) all passed on Node 22.23.5.

## Reproduced, unfixed
1. Editing an inspection reopens its completed follow-up.
2. Future-dated inspections/moves accepted (can block later moves).
3. broodFrames `" "`, `false`, `[]` stored as 0; `true` as 1.
4. Same-day pre-move inspection can be redated past the move.
5. 80-char operation IDs create records that cannot be edited/completed.
6. Cross-origin POST /api/reset succeeds; foreign Host header accepted.
7. `null` JSON body returns 500; oversize body returns 400 not 413.

## Suspected from code (UI)
Save errors hidden behind modal; reset unavailable <=850px; topbar inspection ignores open colony; retry not idempotent; partial stored state crashes.

## Verified / fixed
(none yet)

## Blocked
(none)
