# QuantAxis AI — Execution Safety & Fail-Closed Design

Date: 2027-01-01  
Status: **Verified Read-Only — All Runtime Safety Locks Intact**

## Active Runtime Safety State (Verified Without Modification)

Source: `data/algo-state.json` & `data/niftydesk.sqlite` (`app_state.broker_session:upstox`)

| Control | Verified Value | Expected Safe State | Status |
|---|---|---|---|
| Trading Mode (`config.mode`) | `'paper'` | `'paper'` | **PASS** |
| Kill Switch (`config.killSwitch`) | `True` | `True` (ON) | **PASS** |
| Armed (`config.armed`) | `False` | `False` | **PASS** |
| Manual Paper (`config.manualPaperEnabled`) | `False` | `False` | **PASS** |
| Accept All Signals (`config.acceptAllSignals`) | `False` | `False` | **PASS** |
| Live Trading Execution (`serverSafety.ts`) | Hard-blocked (HTTP 403) | Disabled | **PASS** |
| Primary Strategy Config | `CONSERVATIVE` / `ORIGINAL_FIXED` / `HOLD_EXISTING` | Unchanged | **PASS** |
| Upstox Session (`broker_session:upstox`) | `TOKEN_EXPIRED` (`HTTP_401`, `verified: false`) | Re-auth required for Phase 2 | **EXPECTED / BLOCKED** |
| Active DB `paper_orders` / `fills` / `positions` | `4` / `4` / `2` (0 open, 2 closed) | Unchanged | **PASS** |
| Execution Intents | `0` | `0` | **PASS** |

## Hard Isolation Rules Enforced by `quantaxis_ml/`

1. **Database Read-Only Enforcement**: `ReadOnlySQLiteReader` opens SQLite using URI `file:<path>?mode=ro` and executes `PRAGMA query_only = ON`. Any call to `execute_write()` raises `LedgerWriteForbiddenError`.
2. **Write Directory Containment**: `MLConfig.assert_research_write_allowed()` rejects any write outside `data/ml_research/` and blocks protected path fragments (`niftydesk.sqlite*`, `algo-state.json`, `snipper-records.json`, `backups`, `checkpoints`).
3. **SHA-256 Ledger Integrity Proof**: Unit test `test_read_only_audit_does_not_mutate_ledgers` hashes `data/niftydesk.sqlite`, `data/algo-state.json`, and `data/backups/niftydesk-pre-lotsize-20270101-182835.sqlite` before and after running the full audit and asserts byte-for-byte identity.
4. **Fail-Closed Inference Contract**: `evaluate_candidate_fail_closed()` ALWAYS sets:
   - `live_execution_allowed = False`
   - `ml_probability = None`, `expected_move_pts = None`, `false_breakout_risk = None` whenever `model_status != SHADOW_ELIGIBLE` or any input check fails
   - `abstained = True` on wrong strategy, non-`VERIFIED` provenance (including legacy `READY`), missing/invalid `lot_size <= 1`, stale/missing `quote_age_seconds > 30s`, or `MODEL_NOT_READY`.
5. **No Silent 1-Unit Lot Fallback**: `resolve_canonical_lot_size()` requires integer `lotSize`/`lot_size > 1`; `None`, `0`, `1`, booleans, and floats return `(None, "MISSING")`.
6. **No Index Volume Fabrication**: `NSE_INDEX|*` and `BSE_INDEX|*` carry `spot_volume_authoritative = False` and exclude volume from SHA-256 bar digests and future ML features.

## Execution Authority Hierarchy (Phases 5–7)

```
Live Real-Money Execution ─── HARD BLOCKED (serverSafety.ts HTTP 403 + quantaxis_ml live_execution_allowed=False)
Kill Switch / Disarm ──────── ALWAYS WINS over ML and strategies
evaluateCentralRisk() ─────── ALWAYS WINS over ML sizing/ranking
Forecast Provenance Gate ──── Only VERIFIED passes (legacy READY / GENERATED / BLOCKED / STALE rejected)
Quote Freshness Gate ──────── Stale (>30s) or missing quote forces ABSTAIN
quantaxis_ml ──────────────── Zero direct order/fill/position write authority in any phase
```
