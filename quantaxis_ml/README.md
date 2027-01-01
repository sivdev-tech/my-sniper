# quantaxis_ml (Phase 1 — Data Foundation)

Isolated Python 3.11 research package for QuantAxis AI.

## Safety Guarantees
- **Read-only**: opens SQLite databases using `file:<path>?mode=ro` and `PRAGMA query_only = ON`.
- **Isolated outputs**: writes research manifests and audits only to `data/ml_research/`.
- **Zero external installs in Phase 1**: uses Python 3.11 stdlib only. Optional CPU-only dependencies are listed in `requirements-optional.txt` and are **not installed** without explicit approval.
- **Fail-closed**: returns `MODEL_NOT_READY` and `RULE_ONLY` with `live_execution_allowed=False` whenever data, provenance, freshness, or optional ML libraries are absent.
- **Index volume excluded**: marks `NSE_INDEX|*` and `BSE_INDEX|*` spot volume as `spot_volume_authoritative=False`.
- **Canonical lot size**: accepts `lotSize` / `lot_size` strictly `> 1`; never falls back to `1`.

## Commands
```bash
python3 -m quantaxis_ml.audit_cli
python3 -m unittest discover -s quantaxis_ml/tests -v
```
