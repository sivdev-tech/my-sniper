# QuantAxis AI — Master Plan (Phases 0–7)

Date: 2027-01-01  
Repository: QuantAxis (`/home/venkat/my-sniper`)  
Primary deterministic strategy: **Fund Flow Opposite Premium Sniper** (`fundflow_opposite_premium_sniper` v1.0.0)  
Execution constraint: **PAPER research only. Live real-money execution remains hard-disabled.**  
Current checkpoint: **STOP at Phase 1 Acceptance Checkpoint** (Phases 2–7 awaiting explicit approval, fresh broker auth, optional Python dependencies, and expanded historical data).

## Objective

Augment—never replace—the deterministic **Fund Flow Opposite Premium Sniper** strategy with a CPU-first, fail-closed machine learning evaluation layer for candidate quality scoring, market-regime classification, false-breakout risk estimation, target-before-stop probability, and expected option premium movement.

## Phase Roadmap & Resource Estimates

| Phase | Scope | Key Gate | Current Status | Est. Remaining Effort |
|---|---|---|---|---|
| **Phase 0** | Existing project audit (strategy registry, Fund Flow provenance, SQLite schemas, execution/risk boundary, hardware, baseline tests) | 154/154 baseline verified, hardware & gaps documented | **PASS** | 0 days (complete) |
| **Phase 1** | Isolated Python ML data foundation (`quantaxis_ml/`), read-only SQLite reader, SHA-256 manifests, canonical lot-size & index-volume guardrails, fail-closed contract | Zero ledger mutation, `unittest` green, `MODEL_NOT_READY` enforced | **PASS** (code & tests) | 0 days (complete; stopped here) |
| **Phase 2** | Historical data expansion via authorized Upstox recovery (20 → 60 → 120 → 250 synchronized sessions), forecast validator activation (`POST /api/snipper/validate`), active-vs-backup DB reconciliation, approved optional Python deps (`pandas`, `numpy`, `scikit-learn`, `pyarrow`) | Active Upstox token, approved restart, >= 20–60 verified sessions | **BLOCKED** | 2–5 eng days + data accumulation |
| **Phase 3** | Leak-free feature engineering & causal labeling pipeline (spot + exact CE/PE premium features, index volume excluded, purge/embargo chronological splits) | Zero lookahead tests passing, reproducible Parquet datasets | **BLOCKED** | 2–3 eng days (after Phase 2) |
| **Phase 4** | CPU-first baseline models (Logistic Regression, Random Forest / calibrated tree baselines; optional LightGBM/XGBoost CPU hist) with walk-forward CV | Out-of-sample Brier / log-loss / calibration beat naive base rate | **BLOCKED** | 2–4 eng days (after Phase 3) |
| **Phase 5** | Isolated FastAPI ML sidecar (`POST /v1/evaluate`), shadow logging (`ML_SHADOW`), drift/staleness abstention, fail-closed fallback to `RULE_ONLY` | End-to-end shadow parity, zero execution authority | **BLOCKED** | 2–3 eng days (after Phase 4) |
| **Phase 6** | Controlled `ML_ASSISTED_PAPER` evaluation with deterministic risk engine (`evaluateCentralRisk`), trailing stop/target exit research, reversal policy validation | 20–60 shadow/paper sessions reconciled without slippage bias | **BLOCKED** | 3–5 eng days (after Phase 5) |
| **Phase 7** | Monitoring, UI readiness badges, drift alarms, model registry promotion/rollback runbook | Operator sign-off, kill-switch & rollback drills green | **BLOCKED** | 2–3 eng days (after Phase 6) |

## Hardware & Dependency Budget

Verified host environment:
- **CPU**: 4 vCPU cores
- **RAM**: 4.0 GiB total (~3.3 GiB available, 0 swap)
- **Disk**: 756G available (277M used, 1%)
- **GPU**: None (`NO_GPU` — strictly CPU-first)
- **Python**: 3.11.2 (stdlib only currently; `pandas`, `numpy`, `scikit-learn`, `pyarrow`, `xgboost`, `lightgbm`, `fastapi`, `uvicorn`, `pytest` **not installed** and withheld pending approval)

## Critical Prerequisites Before Phase 2

1. Reconnect Upstox broker authentication (`broker_session:upstox` currently `TOKEN_EXPIRED`, `HTTP_401`).
2. Approve controlled runtime restart so the already-implemented `POST /api/snipper/validate` forecast provenance endpoint is loaded into the worker.
3. Reconcile the discrepancy between active `data/niftydesk.sqlite` (617 `candles`, 0 `monitoring_candles`, 2 closed positions) and `data/backups/niftydesk-pre-lotsize-20270101-182835.sqlite` (9,884 `monitoring_candles`, 106 `signals`, 5 positions including 3 open `MANUAL_PAPER` `NSE_FO|44042` positions).
4. Approve installation of CPU-only packages listed in `quantaxis_ml/requirements-optional.txt`.
5. Recover authentic historical option + spot sessions (never substitute synthetic premiums or unrelated contracts).
