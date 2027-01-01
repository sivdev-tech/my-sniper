# QuantAxis Live Engine Reliability

Status: **PASS for code-level fixes and regression coverage; BLOCKED for authenticated safety verification and runtime activation without an approved restart.**

## Safety verification

The current local status endpoint reports:

| Setting | Required | Observed | Result |
|---|---:|---:|---|
| Mode | PAPER | PAPER | PASS |
| killSwitch | true | false | FAIL |
| manualPaperEnabled | false | true | FAIL |
| armed | false | false | PASS |
| acceptAllSignals | false | false | PASS |
| live execution | disabled | disabled | PASS |
| observation | enabled | enabled in persisted monitoring settings | PASS |
| Telegram | disabled | disabled | PASS |

The supported config endpoint requires application authentication and returned HTTP 401. No authentication bypass or direct SQLite mutation was used. The kill switch remains a user-action blocker.

## Confirmed reliability defects and fixes

1. The process-wide feed stopped REST polling whenever the WebSocket state was `live`, even if no fresh tick had arrived. The fallback now resumes only when the shared stream has gone quiet beyond the freshness window. This does not mark stale data fresh.
2. Fund Flow monitoring requested monitored option candles using `record.inputDate`, which is the prior session used for reference premiums. It now requests the current `sessionDate` and filters Spot, CE and PE to that session.
3. Fund Flow monitoring evaluated the entire returned history against the wall clock. It now builds a synchronized completed-candle prefix and passes that explicit completed set to the same deterministic evaluator used by replay. Future candles cannot influence the current observation.

The edits are not active in the already-running service because no restart was authorized. Build and tests compile the new code successfully; activation requires a separately approved restart.

## Reliability boundaries retained

- Broker-only sources remain required for observation.
- CE and PE identity, strike and expiry must match.
- Stale or missing quotes/candles remain fail-closed.
- Historical recovery never creates orders or delayed entries.
- Duplicate event IDs remain deterministic and persisted with `INSERT OR IGNORE` semantics.
- The worker lease remains the single local scanner owner.

## Health separation

The existing engine separates authentication failures, connection failures, quote freshness blocks and candle completeness in its logs/events. The January 1 evidence showed repeated authentication/freshness/connection blocks and a complete final archive, but did not prove a specific worker-down interval. That interval remains **UNRESOLVED**, not inferred.

## Verification

- TypeScript: **PASS**.
- Production build: **PASS**.
- Tests: **145/145 PASS**; the previous 144-test baseline is preserved and one parity regression was added.
- `git diff --check`: **PASS**.
- No orders, fills, historical financial edits, deployment, GitHub push or restart: **PASS**.
