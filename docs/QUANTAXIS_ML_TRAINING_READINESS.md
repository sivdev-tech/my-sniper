# QuantAxis ML — Training Readiness Evaluation

Date: 2027-01-01  
Evaluator: `quantaxis_ml.readiness.evaluate_training_readiness`  
Verdict: **`MODEL_NOT_READY`**  
Allowed Operating Mode: **`RULE_ONLY`**

## Gate-by-Gate Results

| Gate | Actual | Required | Severity | Passed |
|---|---:|---:|---|---|
| `min_sessions_prototype` | **6** | 20 | BLOCKING | **FAIL** |
| `min_sessions_baseline_validation` | **6** | 60 | BLOCKING | **FAIL** |
| `min_sessions_walk_forward` | **6** | 120 | BLOCKING | **FAIL** |
| `verified_forecast_provenance` | **0** | 20 | BLOCKING | **FAIL** |
| `optional_ml_python_dependencies` | `[]` | `pandas`, `numpy`, `sklearn`, `pyarrow` | BLOCKING | **FAIL** |
| `active_vs_backup_ledger_consistency` | active=3, backup=6 (`backup_only`: Dec 30, Dec 31, Jan 1) | matched active archive | WARNING | **FAIL** |

## Installed vs Missing Python Environment

- **Installed**: Python **3.11.2** standard library (`sqlite3`, `json`, `csv`, `hashlib`, `dataclasses`, `unittest`).
- **Missing (NOT installed, awaiting approval)**: `fastapi`, `lightgbm`, `numpy`, `pandas`, `pyarrow`, `pytest`, `sklearn`, `uvicorn`, `xgboost`.
- **Hardware**: 4 vCPU, 4.0 GiB RAM (3.3 GiB free), 756 GiB free disk, **NO GPU**. Strictly CPU-first models only.

## Why Training Is Strictly Blocked Right Now

1. **Insufficient sample size**: Only **6 unique IST trading dates** exist across active + backup SQLite archives (`2026-12-24`, `2026-12-28`, `2026-12-29`, `2026-12-30`, `2026-12-31`, `2027-01-01`). Training a classifier or regressor on 6 sessions would massively overfit and produce meaningless probabilities.
2. **Zero runtime-activated `VERIFIED` forecast provenance bundles**: While the validation state machine and `POST /api/snipper/validate` endpoint are implemented in code, the worker has not been restarted and Upstox auth is currently **`TOKEN_EXPIRED` (`HTTP_401`)**.
3. **Missing canonical option lot size**: 138 of 152 option manifests lack canonical `lot_size`/`lotSize` metadata.
4. **Core ML libraries absent**: `pandas`, `numpy`, `scikit-learn`, and `pyarrow` are not installed (deliberately withheld pending approval).
5. **No synthetic substitution permitted**: Fabricating historical premiums or stitching unrelated strikes/expiries is explicitly prohibited.

## Progression Ladder (Required Before Advancing)

| Stage | Min Sessions | Min Labeled Candidates | Additional Gates | Allowed Mode |
|---|---:|---:|---|---|
| Current State | 6 | 0 | — | `RULE_ONLY` (`MODEL_NOT_READY`) |
| Prototype Research | 20 | 100 | `VERIFIED` provenance + core CPU deps | `RULE_ONLY` (`PROTOTYPE_ONLY`) |
| Baseline Validation | 60 | 250 | Chronological holdout (`>= 10` sessions) | `RULE_ONLY` (`PROTOTYPE_ONLY`) |
| Walk-Forward Research | 120 | 500 | Purged/embargoed CV beats naive base rate | `RULE_ONLY` (`PROTOTYPE_ONLY`) |
| Shadow Candidate | 250 | 1,000 | Calibrated Brier/log-loss, drift checks, operator sign-off | `ML_SHADOW` (`SHADOW_ELIGIBLE`) |
| Paper Assisted | 250 + 20–60 shadow sessions | Reconciled shadow log | Explicit operator approval + `evaluateCentralRisk` veto | `ML_ASSISTED_PAPER` |
