# QuantAxis Forecast Validation Acceptance

Date: 2027-01-01  
Scope: targeted correction for forecast provenance and readiness semantics.  
Active worker: PID 67662.  
Runtime restart: **not performed**; restart requires explicit approval.

## Implemented correction

Forecast preparations now support explicit validation states:

`PENDING`, `GENERATED`, `VERIFIED`, `BLOCKED`, and `STALE`.

New broker-backed forecasts persist an immutable provenance bundle containing:

- reference/source session and target trading session;
- exact underlying and option instrument keys, strikes, and expiry;
- broker endpoint(s), candle interval, response price field, and closing-price methodology;
- broker candle/daily-OHLC timestamp and retrieval timestamp;
- source classification;
- selected raw response evidence sufficient to reproduce the chosen value;
- formula version, validation timestamp, validation errors, revision number, and an original-forecast-preserved marker.

Daily official OHLC, final regular-session candles, closing-session option candles, and LTP remain distinct methods. The implementation does not substitute one for another.

## January 4 recovery path

The existing authenticated validation endpoint is:

`POST /api/snipper/validate`

It reuses the authorized broker forecast path, persists newly recovered source evidence with the actual retrieval timestamp, and writes an audit revision containing the original forecast and the validated replacement. It does not create orders or fills.

The active service has not been restarted, so this new endpoint and persistence behavior are not loaded into PID 67662 during this acceptance run. Consequently, the January 4 evidence recovery is **BLOCKED pending an approved controlled restart**. No historical retrieval timestamp has been invented and no current database record has been rewritten by this task.

## Worker protection

The Fund Flow observation path now:

1. continues retrieving the raw spot and monitored CE/PE candles;
2. rejects legacy records with no provenance, legacy `READY`, `GENERATED`, `BLOCKED`, or `STALE` preparation status for confirmation;
3. permits Fund Flow confirmation and execution eligibility only when the preparation is explicitly `VERIFIED` and all provenance checks pass.

This keeps observation, candle archiving, and health monitoring independent from forecast approval. It does not weaken authentication, quote freshness, kill-switch, disarm, or live-execution protections.

## Compatibility

Historical records remain readable. Legacy `READY` is never silently promoted to `VERIFIED`; it is treated as unverified until a new broker evidence bundle is attached. Existing strategy mathematics and formula identifiers were unchanged.

The UI now displays generation status separately from provenance status, including target date, generated records, and whether provenance is `PENDING`, `GENERATED`, `VERIFIED`, `BLOCKED`, or `STALE`.

## Regression evidence

- Full test suite: **PASS — 154/154**.
- Existing 146-test baseline: **preserved and passing**.
- New focused validation coverage: generated/unverified, missing CE evidence, daily versus intraday close methodology, incorrect source session, wrong instrument/expiry, legacy READY, verified preparation, duplicate validation, restart persistence, and blocked forecast with continued raw observation.
- TypeScript check: **PASS**.
- Production build: **PASS**.
- `git diff --check`: **PASS**.

## Safety and runtime acceptance

| Requirement | Result |
|---|---|
| PAPER mode | PASS — unchanged |
| Kill switch ON | PASS — unchanged |
| Manual paper OFF | PASS — unchanged |
| Disarmed | PASS — unchanged |
| Signal acceptance OFF | PASS — unchanged |
| Live trading disabled | PASS — unchanged |
| Observation enabled | PASS — code path preserves raw observation |
| Telegram disabled | PASS — unchanged |
| Financial ledger unchanged | PASS — no orders, fills, positions, or intents modified |
| Active worker PID 67662 | PASS — unchanged |
| New correction loaded by active worker | **BLOCKED** — restart not authorized/performed |
| January 4 evidence persisted by new validator | **BLOCKED** — requires loaded validator and approved restart |

Overall assessment: **IMPLEMENTATION PASS; RUNTIME ACTIVATION BLOCKED pending explicit restart approval.**
