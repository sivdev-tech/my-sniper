# QuantAxis Paper Execution Acceptance

## Safety contract

The authoritative service remains PAPER, execution disarmed, kill switch active, automatic entries disabled, live trading disabled, observation enabled and Telegram disabled. This audit did not create an active-ledger test trade.

Manual paper permission is an independent setting. Enabling it does not arm automatic strategy execution; the emergency kill switch still blocks all new entries. Paper exits do not depend on either entry permission.

## Isolated lifecycle result

`tests/manualPaperExecutionRuntime.test.ts` uses a temporary SQLite directory and mock broker quote seam. It verified:

1. Manual paper POST creates one canonical order and fill.
2. Repeating the same idempotency key returns the same order rather than duplicating it.
3. Positions exposes one open position at the expected quantity.
4. Confirmed paper exit with a fresh quote closes the isolated position.
5. Kill switch rejection returns `409 Kill switch is active.` and leaves the isolated ledger unchanged.

Result: **3/3 isolated runtime tests PASS**, including manual permission enabled while automatic arming remains false.

## Browser safety

The Terminal DOM exposes Standard and 1-click paper-buy controls, but no order was submitted. Existing Positions was flat, so no exit control was clicked against user data. The source repair is built but requires the next approved service restart before the running browser bundle can be accepted as activated.
