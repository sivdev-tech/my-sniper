# QuantAxis AI — System Architecture

Date: 2027-01-01  
Scope: Existing TypeScript/Node runtime + isolated Phase 1 Python package (`quantaxis_ml/`) + target Phases 2–7 architecture.

## Current Verified Architecture (Runtime Unchanged)

- **Frontend**: React 19 + Vite 8 + TypeScript 7 + Tailwind CSS v4 (`lightweight-charts` v5.4).
  - Views include Terminal (`GrowwTerminal.tsx`), Orders, Positions (`BrokerPositionsView.tsx`), Signals, Analytics, Automation, SNIPPER Levels, and unified Settings (`SettingsView.tsx` + `AlgoDeskView.tsx`).
- **Backend / Worker**: Node.js + Express (`server.ts`, `algoEngine.ts`), safety gate (`serverSafety.ts` hard-blocking live trading with HTTP 403), SQLite storage (`data/niftydesk.sqlite`, `schema_migrations=7`, integrity `ok`), JSON state (`data/algo-state.json`, `data/snipper-records.json`).
- **Strategy Engine (`src/engine/`, 29 modules)**:
  - Canonical registry: `strategyRegistry.ts` (`STRATEGY_REGISTRY` derived from `ALGO_STRATEGY_CATALOG`, 13 strategies synced into SQLite `strategy_configs`).
  - Primary strategy: `fundflowOppositePremiumSniper.ts` (`fundflow_opposite_premium_sniper` v1.0.0, formula `fundflow_nearest100_opposite_premium_2611` v1.0.0).
  - Supporting modules: `fundflowContractMapping.ts`, `fundflowPhase3.ts`, `fundflowResearch.ts`, `sniperPair.ts`, `sniperPositionManager.ts`, `candleRecovery.ts`, `sessionCandles.ts`, `upstoxMarketFeed.ts`, `dailyMonitoring.ts`, `executionCoordinator.ts`, `riskEngine.ts`, `localStore.ts`, `marketSession.ts`, `manualPaperOrders.ts`, `snipper.ts`, `backtester.ts`, `indicators.ts`, `options.ts`, `pivots.ts`, `premiumPair.ts`, `referenceLevels.ts`, `traps.ts`, `marketData.ts`, `hlcReplay.ts`, `giftNifty.ts`, `strategies.ts`, `strategyDisplay.ts`, `fundflowOppositePremiumSniper.ts`.
- **Execution & Risk Boundary**:
  - `executionCoordinator.ts` enforces modes: `OBSERVATION_ONLY`, `HISTORICAL_RESEARCH`, `MANUAL_PAPER`, `AUTOMATED_PAPER`, `LIVE_DISABLED` (hard reject).
  - `riskEngine.ts` (`evaluateCentralRisk`) enforces capital, full option premium-at-risk sizing, daily loss limit, daily profit lock, max trades/day, max concurrent positions, consecutive loss halt, cooldown, kill switch, and fresh broker data.

## Isolated Phase 1 Python Layer (`quantaxis_ml/`)

Zero coupling to the Node runtime. Runs strictly out-of-process with **read-only** SQLite access (`file:<path>?mode=ro` + `PRAGMA query_only = ON`) and writes only to `data/ml_research/`.

```
data/niftydesk.sqlite (ro) ─────────────┐
data/backups/...pre-lotsize.sqlite (ro) ┼─► quantaxis_ml/sqlite_reader.py
data/snipper-records.json (ro) ─────────┘            │
                                                     ▼
                                          quantaxis_ml/manifest.py (SHA-256)
                                                     │
                                                     ▼
                                          quantaxis_ml/readiness.py (fail-closed)
                                                     │
                                                     ▼
                                          data/ml_research/{session_manifests_v1,dataset_audit_v1}.json
                                                     │
   [Future Phase 5+ HTTP sidecar] ◄──── quantaxis_ml/inference_contract.py (FastAPI factory, unactivated)
```

## Module Responsibilities

| File | Purpose | Side Effects |
|---|---|---|
| `quantaxis_ml/config.py` | Immutable paths, CPU guardrails, sample-size thresholds, `assert_research_write_allowed()` | None |
| `quantaxis_ml/schemas.py` | Typed stdlib dataclasses (`OperatingMode`, `ModelReadinessStatus`, `SessionArchiveManifest`, `InferenceRequest/Response`) | None |
| `quantaxis_ml/sqlite_reader.py` | Read-only SQLite URI (`mode=ro`, `PRAGMA query_only=ON`), raises `LedgerWriteForbiddenError` on writes | None |
| `quantaxis_ml/manifest.py` | Deterministic SHA-256 manifest generator, canonical `lotSize`/`lot_size > 1` check, index volume exclusion flag | None |
| `quantaxis_ml/readiness.py` | Enforces 20/60/120/250 session gates, provenance gate, optional package presence check | None |
| `quantaxis_ml/inference_contract.py` | Fail-closed `evaluate_candidate_fail_closed` + optional unactivated FastAPI factory | None |
| `quantaxis_ml/audit_cli.py` | Read-only CLI emitting manifest & audit JSON into `data/ml_research/` | Writes `data/ml_research/*.json` only |

## Operating Modes & Separation of Concerns

1. **`RULE_ONLY`** (current active allowed mode): Deterministic Fund Flow strategy only. Zero ML influence.
2. **`ML_SHADOW`** (target Phase 5, gated on `SHADOW_ELIGIBLE` model): ML scores logged alongside deterministic candidates; **zero execution authority**.
3. **`ML_ASSISTED_PAPER`** (target Phase 6, gated on shadow validation & operator approval): ML may filter/rank/size *only* inside `evaluateCentralRisk` and `executionCoordinator` paper bounds.
4. **Live Real-Money Execution**: **Permanently disabled** (`LIVE_DISABLED`, HTTP 403 in `serverSafety.ts`, `live_execution_allowed: false` in `quantaxis_ml`).

## Forecast Provenance Integration

`docs/QUANTAXIS_FORECAST_VALIDATION_ACCEPTANCE.md` confirms the code correction IS implemented (`PENDING`, `GENERATED`, `VERIFIED`, `BLOCKED`, `STALE` states + immutable provenance bundle + `POST /api/snipper/validate` + worker blocks confirmation unless `VERIFIED`). Runtime activation remains **BLOCKED** pending an approved restart and fresh Upstox authentication (`TOKEN_EXPIRED`).
