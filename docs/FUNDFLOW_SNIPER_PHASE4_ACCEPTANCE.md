# NiftyDesk Phase 4 — Unified Execution, Orders, Positions and Performance

**Review date:** 1 January 2027 (Asia/Kolkata)  
**Release state:** local PAPER/research only; `armed=false`, `killSwitch=true`, `acceptAllSignals=false`, `liveTradingEnabled=false`

## Scope and source-of-truth audit

The existing project was extended in place. Existing SQLite candles, market archives, browser records and dirty working-tree changes were preserved.

The audit found four execution surfaces:

1. `algoEngine.ts` creates automated PAPER positions after central risk checks and persists them through `LocalTradingStore.saveAlgoSnapshot`.
2. `sniperPositionManager.ts` manages the dual-side Sniper continuation state and is the established manager for that strategy.
3. `pairTrading.ts` and `hlcTrading.ts` are legacy broker/GTT routes. Their live submission paths remain hard-blocked by `assertLiveTradingDisabled`; they are not used by the new paper coordinator.
4. `OrderTicketModal.tsx` and the Terminal instant-buy path previously wrote manual paper orders to browser `localStorage`, which made them invisible to the SQLite worker and inconsistent across browser profiles.

The Phase 4 boundary is now explicit in `src/engine/executionCoordinator.ts`. Research/observation and historical replay cannot create orders or fills; live execution is unconditionally rejected; manual and automated paper are distinct modes.

## Implemented

- Added the canonical modes `OBSERVATION_ONLY`, `HISTORICAL_RESEARCH`, `MANUAL_PAPER`, `AUTOMATED_PAPER` and `LIVE_DISABLED`.
- Added canonical order states and lifecycle transitions (`CREATED → VALIDATING → FILLED`, with rejected/failed paths represented by the same contract).
- Added a durable, idempotent SQLite coordinator path for new manual paper entries. It commits the order, whole-quantity simulated fill, authoritative open position and trade event in one transaction under the existing fenced worker lease.
- Added exact contract identity, expiry, strike, CE/PE, lot size, lots, quantity, requested/fill price, data source, price basis, provenance and idempotency fields to the canonical payload.
- Added `/api/algo/execution/orders`, `/api/algo/execution/positions`, `/api/algo/execution/performance` and `/api/algo/execution/manual-paper`.
- Routed Terminal instant paper buys and the order ticket through the durable endpoint. Existing browser-only records remain readable as legacy records and are not silently overwritten.
- Added a dedicated Performance page with ledger-derived paper totals and explicit separation of paper, research and observation.
- Added durable unified-paper sections to Orders and Positions. Missing marks remain `—`/unavailable; they are never fabricated as zero.
- Added automated-paper execution gating through the coordinator mode boundary while preserving the established Sniper position manager and central risk checks.

## Accounting and risk boundary

The coordinator records a simulated fill at the submitted paper fill price and does not apply a second slippage adjustment. Performance is derived from durable position rows. Research and observation do not contribute to paper P&L, win rate, trades or open risk. Live broker order submission remains blocked by `assertLiveTradingDisabled`.

The existing central risk engine remains responsible for premium capital, daily loss, profit lock, maximum trades, concurrent positions, consecutive losses, cooldown and open-risk checks. The coordinator adds mode, freshness, exact-contract and whole-lot validation before a paper order can be committed.

## Safety evidence

- No real broker order was submitted.
- No Telegram message was sent.
- No historical candle, trading history or strategy formula was changed.
- No systemd service was installed, restarted or enabled by this change.
- The active worker remains the existing single `niftydesk.service` process on port 3000. A second server was not started.
- A non-mutating `git stash create` checkpoint was generated before edits; untracked files remain in the working tree and were preserved.
- A SQLite-consistent backup was written to `data/checkpoints/phase4-20270101-0530/niftydesk.sqlite` using `VACUUM INTO` while the worker remained running. SHA-256: `4d253dfb37a34af81e331ec06d54552e60abf724bfc66d43e178a91260e61148`.

## Validation matrix

| Gate | Result |
| --- | --- |
| Mode separation and live hard reject | Covered by `tests/phase4Execution.test.ts` |
| Stale/incomplete/whole-lot validation | Covered by `tests/phase4Execution.test.ts` |
| Idempotent order/fill/position transaction | Covered by `tests/phase4Execution.test.ts` and existing SQLite tests |
| Orders/Positions/Performance UI | Implemented; desktop smoke check required after the source reload |
| Mobile responsiveness | Responsive layout uses wrapping and horizontal table scroll; direct viewport resize remains environment-dependent |
| Full project test/typecheck/build/diff | PASS — 124 tests; typecheck, build and diff check passed |
| Active runtime reload | BLOCKED BY APPROVAL — existing service was not restarted; new execution endpoints return `404 Unknown API route` until reload |

## Remaining blockers

1. The already-running service must be restarted by an operator before it loads these new source changes. It was intentionally not restarted without explicit approval.
2. Existing pre-Phase4 browser-only paper records are still legacy data. They remain visible, but an explicit migration/reconciliation workflow is still required before claiming that every historical browser record is in SQLite.
3. The coordinator currently records new manual entries as whole-quantity fills; deterministic partial-fill simulation and full order cancellation/expiry controls are not enabled.
4. No live trading readiness is claimed. PAPER remains disarmed and the kill switch remains active.

### Operator-approved reload

These commands were **not run** during this acceptance because the active service must not be restarted without approval:

```bash
cd /home/venkat/my-sniper
systemctl --user restart niftydesk.service
systemctl --user status niftydesk.service --no-pager
curl -sS http://127.0.0.1:3000/api/algo/execution/performance
```
