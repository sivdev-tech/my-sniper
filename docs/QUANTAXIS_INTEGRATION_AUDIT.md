# QuantAxis Integration Audit

Date: 2027-01-01  
Repository: `/home/venkat/my-sniper`  
Revision tested: `9d89dc3`

## Executive result

**Integration status: PASS with documented blockers.** The post-redesign frontend remains connected to the existing backend, SQLite store, strategy engines, authentication gates, Upstox integration and observation worker. One genuine regression was fixed: session-independent retrieval could select a newer or stale Fund Flow preparation merely because it was inserted later. Retrieval is now explicitly session-date aware.

## Repository and runtime

- Branch: `main`
- Git revision: `9d89dc3` (`feat: rebrand application to QuantAxis and add UI enhancements`)
- Existing local chart correction preserved in `src/components/GrowwTerminal.tsx`.
- Existing production user service: `niftydesk.service`, enabled and active.
- Service working directory: `/home/venkat/my-sniper`.
- Service bind: `127.0.0.1:3000`.
- Controlled restart completed at 2027-01-01 09:14:50 IST.
- Main service PID: 214946; Node worker PID: 214996.
- Service start time: Fri 2027-01-01 09:14:50 IST.
- Only one authoritative worker was observed in the service cgroup.
- No duplicate worker, deployment or external trading action was performed.

A consistent SQLite backup was created before code changes at:

`/tmp/quantaxis-db-backup.HRtscE/niftydesk.sqlite`

An additional timestamped backup was created immediately before restart at:

`/tmp/quantaxis-db-backup-final.QFOTAH/niftydesk.sqlite` (mode `600`)

Both backups are outside the repository and were created with SQLite `VACUUM INTO`; no financial records were changed. SQLite `PRAGMA integrity_check` returned `ok` after restart.

## Session-date fix

Before this audit:

- `latestFundFlowPreparation()` selected the newest inserted `app_state` row across all sessions.
- `latestMonitoringEvents()` selected the newest events across all sessions.
- `monitoringDataHealth(sessionDate)` therefore could display a preparation or error from another session.

After this audit:

- `latestFundFlowPreparation(sessionDate?)` retrieves the exact `fundflow_opposite_premium_sniper:<sessionDate>` key when a date is supplied.
- `latestMonitoringEvents(limit, sessionDate?)` filters event timestamps using the Asia/Kolkata session date.
- Data Health requests exact-session preparation, exact-session forecast events and exact-session error events.
- Existing no-argument callers retain their previous latest-history behavior.
- Weekend, holiday, missing-record, session-rollover and restart behavior is covered by `tests/sessionAwareStore.test.ts`.

## Strategy integrity

The Fund Flow Opposite Premium Sniper implementation remains unchanged mathematically:

- `H1 = FF + S`
- `H2 = FF + S × 0.2611`
- `L2 = FF − S × 0.2611`
- `L1 = FF − S`

The implementation uses `FUNDFLOW_FACTOR = 0.2611`, keeps Hybrid and Classic Pivot formulas separate, validates exact reference/monitored contract identity, and keeps premium levels distinct from underlying spot levels. Existing tests cover opposite-premium confirmation, symmetric CE/PE behavior, duplicate opportunity suppression, stale/provisional blocking, no-lookahead behavior and no automatic reversal.

## Broker and data integrity

- Production health: `durableStorage=true`, `backgroundExecution=true`, `liveTradingEnabled=false`.
- Production worker: running, browser-independent, SQLite-backed, PID 214996.
- Market session: closed for the algorithm scan; the quote feed reported `connected=true` and `state=live`. Because this is outside a validated trading tick window, live-tick readiness remains pending.
- Upstox state is reported separately from quote freshness; an authenticated/configured broker is not treated as a fresh tick source.
- Exact monitored contract mappings and candle timestamps are persisted through SQLite.
- Data Health computes the 75-slot grid from actual `monitoring_candles` timestamps and reports missing slots and synchronization.
- Existing candle recovery, fencing, restart and December-session tests remain green.
- No December 30 or December 31 records were changed.
- Runtime-generated observation snapshots changed naturally after restart (`data/algo-state.json` and `data/gift-nifty-snapshots.json`); these are preserved and contain no new orders, fills or positions.

## API verification

Unauthenticated production requests were tested without exposing credentials:

| Endpoint | Result |
| --- | --- |
| `/api/health` | 200, JSON health response |
| `/api/automation/status` | 401, authentication required |
| `/api/research/fundflow/sessions` | 401, authentication required |
| `/api/strategy/fundflow-phase3` | 401, authentication required |
| `/api/algo/fundflow/status` | 200, read-only status response |
| `/api/algo/execution/performance` | 401, authentication required |
| `/api/snipper/records` | 200, read-only records response |

The existing automated API and hosted-auth tests verify cookie/bearer authentication, fail-closed behavior and absence of order/fill side effects.

## Financial separation and safety

The audited code and tests preserve separation between canonical SQLite paper execution, broker records, legacy Algo records, browser paper state, historical research and forward observations. Performance aggregation remains ledger-source specific. Stale MTM is not relabeled as fresh live P&L.

Observed production safety state:

- Mode: `paper`
- Armed: `false`
- Kill switch: `true`
- Live trading: disabled
- Market open: false
- Worker: browser-independent and SQLite-backed

No orders, fills, positions or financial ledger rows were created by this audit.

## Security and resource checks

- Local production service is bound to loopback only (`127.0.0.1:3000`).
- Protected monitoring, research and execution-performance endpoints reject unauthenticated requests.
- Live execution is hard-disabled by the server safety middleware and execution gate.
- No credentials or tokens were printed; only boolean availability/status fields were inspected.
- Production Node process observed at approximately 110 MB RSS and 1.9% CPU at the sampling point.
- Production bundle directory is approximately 7.1 MB; no dependency was added.
- Browser console had no application errors during the page sweep.

## Remaining blockers

1. Mobile, tablet, laptop, 1920px, 2560px and ultrawide viewport acceptance is blocked because the available browser automation surface cannot set viewport dimensions. These sizes are not claimed as passed.
2. The active session has a `monitoring_sessions` row, exact CE/PE contract pairs for `2027-01-01`, and a current-session `fundflow_opposite_premium_sniper:2027-01-01` key; however, that preparation has zero records and there is no complete 75-candle Spot/CE/PE set. The UI correctly reports this rather than using stale preparation.
3. The production status exposes an Upstox token and the feed reports connected/live, but the worker’s persisted monitoring evidence includes stale/blocked option-candle messages. A valid market-session tick validation remains pending; no live-readiness claim is made.
4. Protected authenticated API endpoints were verified to reject unauthenticated access (`401`), but no credentials were exposed or injected for an authenticated browser session during this audit.

## Final readiness

**Controlled restart: PASS.**  
**Application/runtime integration: PASS with blockers.** The service is active and the redesigned application is reviewable, but live market readiness and current-session monitoring completeness remain BLOCKED/PENDING as documented above. No profitability or production-readiness claim is made.
