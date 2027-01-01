# QuantAxis AI — Shared Implementation Status Matrix (Google AI Studio + Local Codex)

Last Updated: 2027-01-01  
Checkpoint: **Phase 2 & Phase 3 implemented — STOPPED for Local Codex handover.**  
Rule: Keep this document updated after every AI Studio or local Codex change.

## Environment Boundary Distinction

- **Cloud Preview (`Google AI Studio`)**: Static code verification, TypeScript checks, production build, read-only audits against preview-workspace SQLite copies, and pure Python stdlib unit tests. **Preview market data is NEVER authoritative broker data.** No broker credentials, no local production restart, no local venv installation.
- **Local Production Host (`Local Codex`)**: Authoritative Upstox OAuth reconnection, controlled production restart (`POST /api/snipper/validate`), local venv installation of CPU-only dependencies, authoritative local SQLite reconciliation, historical session recovery (20 → 250 sessions), and Phase 4+ training/shadow activation.

## Phase Status Overview

| Phase | Cloud Preview Status | Local Runtime Status | Notes |
|---|---|---|---|
| **Phase 0 — Project Audit** | **PASS** | Pending local re-confirm | Baseline 154/154 TS tests verified |
| **Phase 1 — `quantaxis_ml` Foundation** | **PASS** | Ready for Codex pull | 152 SHA-256 manifests, read-only SQLite reader, `MODEL_NOT_READY` gate |
| **Phase 2 — Governance, Reconciliation & Runbooks** | **PASS** (read-only tools & docs) | **PENDING LOCAL** | `schema_identical=true`, 0 migrations required; Upstox reconnect & restart require local operator |
| **Phase 3 — Features, Labeling, Models, Sidecar & Dashboard** | **PASS** (contracts + stdlib tests) | **PENDING LOCAL** | Causal feature engine, conservative labeling, walk-forward CV, 4 model adapters, FastAPI architecture, read-only UI, TS execution contract |
| **Phase 4 — Real Model Training & Walk-Forward Eval** | **BLOCKED** (`MODEL_NOT_READY`) | **BLOCKED** | Requires >= 20–60+ verified sessions + local CPU Python venv |
| **Phase 5 — Active FastAPI Sidecar & `ML_SHADOW`** | **BLOCKED** | **BLOCKED** | Architecture implemented; runtime server unactivated |
| **Phase 6 — `ML_ASSISTED_PAPER` Paper Evaluation** | **BLOCKED** | **BLOCKED** | TS contract implemented; disarmed & locked at `RULE_ONLY` |
| **Phase 7 — Production Monitoring & Drift Alerts** | **BLOCKED** | **BLOCKED** | Depends on Phases 4–6 |

## Complete Change Log (Files Created / Modified)

### Phase 1 (Prior Checkpoint)
- Created `quantaxis_ml/{__init__,config,schemas,sqlite_reader,manifest,readiness,inference_contract,audit_cli}.py`, `quantaxis_ml/README.md`, `quantaxis_ml/tests/{__init__,test_foundation}.py`.
- Generated isolated artifacts: `data/ml_research/{session_manifests_v1,dataset_audit_v1}.json`.
- Created 8 baseline docs: `QUANTAXIS_AI_MASTER_PLAN.md`, `QUANTAXIS_AI_ARCHITECTURE.md`, `QUANTAXIS_AI_IMPLEMENTATION_MATRIX.md`, `QUANTAXIS_ML_DATASET_AUDIT.md`, `QUANTAXIS_ML_FEATURE_DICTIONARY.md`, `QUANTAXIS_ML_TRAINING_READINESS.md`, `QUANTAXIS_AI_EXECUTION_SAFETY.md`, `QUANTAXIS_AI_ACCEPTANCE_REPORT.md`.

### Phase 2 & Phase 3 (This Handover)
| File | Action | Purpose |
|---|---|---|
| `quantaxis_ml/db_reconcile.py` | Created | Read-only SQLite schema & row-count reconciliation (never overwrites active DB) |
| `quantaxis_ml/historical_availability.py` | Created | Strict ML eligibility classifier rejecting preview/estimated/incomplete/missing-lot-size records |
| `quantaxis_ml/requirements-optional.txt` | Updated | Reviewed, pinned lightweight CPU-only dependencies (no CUDA/GPU/paid SDKs) |
| `quantaxis_ml/pyproject.toml` | Created | Python packaging metadata with zero mandatory runtime deps and optional CPU extras |
| `quantaxis_ml/features.py` | Created | Strictly causal point-in-time feature engine (`bar_close_time <= decision_ts`, index volume excluded) |
| `quantaxis_ml/labeling.py` | Created | Conservative triple-barrier outcome labeler net of slippage + brokerage, `15:15 IST` cutoff |
| `quantaxis_ml/validation.py` | Created | Chronological walk-forward splitter with purge/embargo + stdlib binary metrics (`brier_score`, `log_loss`, `roc_auc`) |
| `quantaxis_ml/models/__init__.py` | Created | Model adapter exports |
| `quantaxis_ml/models/base.py` | Created | `QuantAxisModelAdapter` protocol & non-fabricated `ModelTrainingResult` |
| `quantaxis_ml/models/logistic_baseline.py` | Created | Pure-stdlib L2 Logistic Regression baseline (refuses `MODEL_NOT_READY`; unit-fixture math verified) |
| `quantaxis_ml/models/adapters.py` | Created | Optional CPU adapters for Random Forest (`sklearn`), XGBoost (`hist`/`cpu`), LightGBM (fail closed when missing) |
| `quantaxis_ml/sidecar.py` | Created | FastAPI sidecar architecture (`/health`, `/v1/status`, `/v1/modes`, `/v1/readiness`, `/v1/evaluate`) + isolated shadow JSONL logger |
| `quantaxis_ml/tests/test_phase2_phase3.py` | Created | Phase 2/3 unittest suite (DB immutability, eligibility, future-leakage sentinel, conservative labeling, walk-forward, model gating, sidecar) |
| `src/engine/mlIntelligence.ts` | Created | Pure TS operating modes (`RULE_ONLY`, `ML_SHADOW`, `ML_ASSISTED_PAPER`) wrapping existing `executionCoordinator.ts` |
| `src/components/AiIntelligenceView.tsx` | Created | Read-only AI Intelligence dashboard displaying verified readiness, adapters, modes & safeguards |
| `src/App.tsx` | Modified | Added lazy route + single `Analytics` menu item for `ai-intelligence` (header 3-zone layout unchanged) |
| `src/components/CommandPalette.tsx` | Modified | Added `AI Intelligence` entry to Cmd+K palette |
| `tests/mlIntelligence.test.ts` | Created | Unit tests for fail-closed TS ML operating modes & `executionCoordinator` veto preservation |
| `docs/QUANTAXIS_UPSTOX_RECONNECT_AND_RESTART_RUNBOOK.md` | Created | Zero-credential Upstox reconnect workflow + controlled local restart & rollback guide |
| `docs/QUANTAXIS_AI_CODEX_HANDOVER.md` | Created | Complete handover checklist and exact commands for local Codex |
| `data/ml_research/db_reconciliation_v1.json` | Generated | Read-only reconciliation snapshot (`schema_identical=true`, 18 row-count diffs, 3 backup-only open positions) |
| `data/ml_research/historical_availability_v1.json` | Generated | Honest availability inventory (`152` manifests, `0` eligible, `MODEL_NOT_READY`) |

## Dependencies

- **Mandatory new dependencies**: **NONE** (`package.json` untouched; Python core remains 3.11 stdlib-only).
- **Approved optional CPU-only Python dependencies (local Codex venv install ONLY)**:
  `numpy==2.1.3`, `pandas==2.2.3`, `scikit-learn==1.5.2`, `pyarrow==18.1.0`, `xgboost==2.1.3`, `lightgbm==4.5.0`, `fastapi==0.115.6`, `uvicorn==0.34.0`, `pytest==8.3.4`.
- **Forbidden**: CUDA/GPU builds, paid APIs, Firebase/Cloud SQL/other databases, large foundation model downloads.

## Database Migration Requirements

- **Phase 0–3 migration required**: **NONE** (`schema_identical: true` between active and backup SQLite, zero DDL changes).
- **Never overwrite `data/niftydesk.sqlite` with a backup file.**

## API Contracts

### Existing Node / Express Routes (Unchanged)
- `GET /api/health` — returns `{ status: "ok", liveTradingEnabled: false }`
- `GET /api/upstox/status`, `GET /api/upstox/verify?force=1`, `POST /api/upstox/auth-url`, `GET /api/upstox/callback`
- `POST /api/snipper/validate` — implemented in `server.ts`, requires controlled local restart + valid Upstox auth

### Planned Local Python Sidecar (`quantaxis_ml/sidecar.py`, `127.0.0.1:8010`, unactivated)
- `GET /health` -> `{ status, service, model_readiness_status, live_execution_allowed: false }`
- `GET /v1/status` -> adapter availability, active mode (`RULE_ONLY`), safety locks
- `GET /v1/modes` -> `RULE_ONLY` (allowed), `ML_SHADOW` (locked), `ML_ASSISTED_PAPER` (locked)
- `GET /v1/readiness` -> reads `data/ml_research/dataset_audit_v1.json` readiness object
- `POST /v1/evaluate` -> fail-closed `InferenceResponse` (`ml_probability: null`, `abstained: true`, `live_execution_allowed: false` until `SHADOW_ELIGIBLE`); appends isolated JSONL under `data/ml_research/shadow_logs/`

## Tests Performed vs Requiring Local Execution

### Performed in Cloud Preview (This Turn)
- `python3 -m unittest discover -s quantaxis_ml/tests -v` (Phase 1 + Phase 2 + Phase 3)
- `npm run typecheck` (`tsc --noEmit`)
- `npm run build` (`vite build && node scripts/build-api.mjs`)
- `npm test` (existing regression suite + new `tests/mlIntelligence.test.ts`; note sandbox skips TCP listener `api.test.ts` if `NIFTYDESK_SKIP_API_TESTS=1`)
- `git diff --check`: **BLOCKED / N/A** in cloud preview (no `.git` folder present)

### Requiring Local Execution via Codex
1. `git status` & `git diff --check` in local git clone.
2. Full `npm test` **including** `api.test.ts` with real local TCP listener.
3. Creating `.venv-ml` and installing `quantaxis_ml/requirements-optional.txt`.
4. Running `python3 -m pytest quantaxis_ml/tests -v` inside `.venv-ml` (verifies `sklearn`/`xgboost`/`lightgbm`/`fastapi` adapter detection).
5. Running `python3 -m quantaxis_ml.db_reconcile` and `python3 -m quantaxis_ml.historical_availability` against the **authoritative local** `data/niftydesk.sqlite` (NOT cloud preview copy).
6. Upstox OAuth reconnect + controlled restart + `POST /api/snipper/validate`.
7. Authoritative historical recovery for 20 → 60 → 120 → 250 synchronized sessions.

## Remaining Blockers
1. Upstox token expired (`TOKEN_EXPIRED`, `HTTP_401`) — must reconnect locally.
2. Local production worker restart not executed from cloud — required to load `POST /api/snipper/validate`.
3. Only **6** unique IST dates in cloud-preview SQLite archives (`0` training-eligible manifests due to unverified provenance, `138` missing canonical lot sizes, `15` incomplete sessions).
4. Active vs backup SQLite divergence (18 table count diffs; 3 open `MANUAL_PAPER` positions in backup only) must be reconciled on the authoritative local machine.
5. Optional CPU Python stack (`numpy`, `pandas`, `scikit-learn`, `pyarrow`, `xgboost`, `lightgbm`, `fastapi`, `uvicorn`) awaiting local installation via Codex.
