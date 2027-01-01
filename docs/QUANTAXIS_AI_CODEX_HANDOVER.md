# QuantAxis AI — Local Codex Handover Report (After Phase 2 & Phase 3)

Date: 2027-01-01  
From: Google AI Studio (Cloud Preview)  
To: Local Codex & Operator (`/home/venkat/my-sniper`)  
Status: **STOPPED cleanly at end of Phase 2 & Phase 3.**

## 1. What Was Completed Safely in Cloud Preview
- **Phase 2 governance tools & runbooks**:
  - `quantaxis_ml/db_reconcile.py` — read-only SQLite schema & ledger reconciliation (zero overwrite!). Confirmed `schema_identical: true`, **0 DDL migrations required**, 18 row-count differences between cloud-preview `data/niftydesk.sqlite` and `data/backups/niftydesk-pre-lotsize-20270101-182835.sqlite`, and 3 open `MANUAL_PAPER` positions present only in the backup snapshot.
  - `quantaxis_ml/historical_availability.py` — strict anti-fabrication eligibility audit (`152` manifests, **`0` training-eligible**, `MODEL_NOT_READY`).
  - `quantaxis_ml/requirements-optional.txt` + `quantaxis_ml/pyproject.toml` — reviewed, pinned lightweight CPU-only dependencies (no CUDA, no paid APIs, no large models).
  - `docs/QUANTAXIS_UPSTOX_RECONNECT_AND_RESTART_RUNBOOK.md` — zero-credential OAuth reconnect & controlled restart/rollback steps.
- **Phase 3 isolated ML & integration contracts**:
  - `quantaxis_ml/features.py` — strictly causal point-in-time feature builder (`bar_close_time <= decision_ts`), excludes `NSE_INDEX|*`/`BSE_INDEX|*` volume, rejects `yahoo_live`/synthetic/preview bars. Verified with a future-bar perturbation leakage sentinel test.
  - `quantaxis_ml/labeling.py` — conservative triple-barrier outcome labeling (ambiguous bar resolves to `AMBIGUOUS_BAR_STOP`), deducts slippage + brokerage using canonical `lot_size > 1`, enforces `15:15 IST` cutoff.
  - `quantaxis_ml/validation.py` — chronological walk-forward splitter with purge/embargo gaps + pure-stdlib binary metrics (`brier_score`, `log_loss`, `roc_auc`, `accuracy`, `base_rate`).
  - `quantaxis_ml/models/` — pure-stdlib `LogisticRegressionBaseline` (math verified strictly on synthetic unit fixture; refuses real training when `MODEL_NOT_READY`), plus CPU-only adapters for `RandomForestAdapter`, `XGBoostAdapter` (`tree_method="hist"`, `device="cpu"`), and `LightGBMAdapter`.
  - `quantaxis_ml/sidecar.py` — FastAPI sidecar architecture (`127.0.0.1:8010`) with `/health`, `/v1/status`, `/v1/modes`, `/v1/readiness`, `/v1/evaluate` and isolated JSONL shadow logging (`data/ml_research/shadow_logs/`).
  - `src/engine/mlIntelligence.ts` — pure TypeScript operating-mode contract (`RULE_ONLY`, `ML_SHADOW`, `ML_ASSISTED_PAPER`) wrapping existing `executionCoordinator.ts` veto authority (`LIVE_DISABLED`, `killSwitch`, `armed=false`, `VERIFIED` provenance, canonical `lotSize > 1`).
  - `src/components/AiIntelligenceView.tsx` — read-only **AI Intelligence** page wired into the `Analytics` dropdown and Command Palette (`#ai-intelligence`). Shows honest `MODEL_NOT_READY` status, zero fake charts or probabilities.
- **Safety confirmed untouched**:
  - `mode='paper'`, `killSwitch=true`, `armed=false`, `manualPaperEnabled=false`, `acceptAllSignals=false`, live execution HTTP 403 disabled.
  - Existing strategies, `data/niftydesk.sqlite`, `data/algo-state.json`, `package.json`, and `server.ts` were **not** mutated.
  - No Firebase or secondary database introduced.

## 2. Exact Commands for Local Codex (Execute in Order)

```bash
# 1. Inspect diff cleanly inside local git repo
git status
git diff --check

# 2. Verify existing Node/TS suite (including real local api.test.ts) & build
npm run typecheck
npm test
npm run build

# 3. Create isolated CPU-only Python virtualenv (no CUDA)
python3 -m venv .venv-ml
source .venv-ml/bin/activate
pip install --upgrade pip
pip install -r quantaxis_ml/requirements-optional.txt

# 4. Run Python unit & integration tests (all adapters now detectable)
python3 -m pytest quantaxis_ml/tests -v

# 5. Re-run read-only reconciliation & availability against AUTHORITATIVE LOCAL SQLite DB
python3 -m quantaxis_ml.db_reconcile
python3 -m quantaxis_ml.historical_availability
python3 -m quantaxis_ml.audit_cli
```

## 3. Local Operator Actions Before Phase 4 Training
1. Follow `docs/QUANTAXIS_UPSTOX_RECONNECT_AND_RESTART_RUNBOOK.md` to:
   - Reconnect Upstox OAuth (do **not** commit credentials).
   - Take a manual backup of local `data/niftydesk.sqlite` and `data/algo-state.json` (never overwrite active DB with a backup).
   - Perform controlled local restart to load `POST /api/snipper/validate`.
2. Reconcile any difference between local `data/niftydesk.sqlite` and local backups (specifically check the 3 open `MANUAL_PAPER` `NSE_FO|44042` positions found in the preview workspace backup).
3. Backfill canonical exchange `lot_size` metadata (138/152 preview option manifests currently lack it).
4. Recover authentic synchronized broker sessions (minimum **20** for prototype research, **60** for baseline validation, **120** for walk-forward, **250** for `SHADOW_ELIGIBLE`).
5. **Do NOT** arm automatic paper execution or disable kill switch until Phase 4–6 shadow evaluations are reviewed and explicitly approved.

## 4. Optional Sidecar Smoke Test (After Local Venv Install)
```bash
source .venv-ml/bin/activate
uvicorn quantaxis_ml.sidecar:create_sidecar_app --factory --host 127.0.0.1 --port 8010
curl -s http://127.0.0.1:8010/health
curl -s http://127.0.0.1:8010/v1/status
```
Confirm `model_readiness_status: "MODEL_NOT_READY"`, `active_operating_mode: "RULE_ONLY"`, and `live_execution_allowed: false`.

## 5. Do NOT Merge Blindly Checklist
- [ ] Do not copy cloud-preview `data/niftydesk.sqlite` or `data/algo-state.json` over local production files.
- [ ] Do not treat `data/ml_research/*.json` generated in cloud preview as authoritative local broker archives; regenerate locally in step 5 above.
- [ ] Keep `docs/QUANTAXIS_AI_IMPLEMENTATION_MATRIX.md` updated as Codex completes local verification.
