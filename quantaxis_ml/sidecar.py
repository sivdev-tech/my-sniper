"""FastAPI ML Sidecar Architecture (Phase 3 contract, unactivated until Phase 5).

Safety invariants:
- Strictly local loopback (`127.0.0.1:8010`), read-only shadow logging only.
- Exposes `/health`, `/v1/status`, `/v1/readiness`, `/v1/modes`, `/v1/evaluate`.
- Never writes to SQLite financial ledgers or arms/disarms execution.
- Returns `MODEL_NOT_READY`, `effective_mode: RULE_ONLY`, `live_execution_allowed: false`
  whenever no validated model artifact exists.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict

from .config import DEFAULT_CONFIG, MLConfig
from .inference_contract import evaluate_candidate_fail_closed
from .models import list_model_adapter_statuses
from .schemas import InferenceRequest, ModelReadinessStatus, OperatingMode


SUPPORTED_OPERATING_MODES = [
    {
        "mode": OperatingMode.RULE_ONLY.value,
        "allowed_now": True,
        "description": "Deterministic Fund Flow Opposite Premium Sniper only. Zero ML influence.",
    },
    {
        "mode": OperatingMode.ML_SHADOW.value,
        "allowed_now": False,
        "description": "ML evaluates & logs candidates alongside strategy with zero execution authority. Requires SHADOW_ELIGIBLE model.",
    },
    {
        "mode": OperatingMode.ML_ASSISTED_PAPER.value,
        "allowed_now": False,
        "description": "Paper-only filtering/sizing strictly inside existing executionCoordinator and evaluateCentralRisk vetoes. Requires shadow validation & operator approval.",
    },
]


def get_sidecar_status_payload(config: MLConfig = DEFAULT_CONFIG) -> Dict[str, Any]:
    """Return honest sidecar architecture status usable without FastAPI installed."""
    return {
        "service": "quantaxis-ml-sidecar",
        "version": "0.3.0",
        "environment": "local_only_unactivated_in_cloud_preview",
        "default_bind": "127.0.0.1:8010",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "model_readiness_status": ModelReadinessStatus.MODEL_NOT_READY.value,
        "active_operating_mode": OperatingMode.RULE_ONLY.value,
        "live_execution_allowed": False,
        "automatic_execution_armed": False,
        "model_adapters": list_model_adapter_statuses(),
        "supported_modes": SUPPORTED_OPERATING_MODES,
        "shadow_log_dir": str((config.research_artifact_dir / "shadow_logs").relative_to(config.project_root)),
    }


def append_shadow_log_entry(
    payload: Dict[str, Any],
    config: MLConfig = DEFAULT_CONFIG,
) -> None:
    """Append read-only shadow evaluation JSONL strictly inside data/ml_research/shadow_logs/."""
    log_dir = config.research_artifact_dir / "shadow_logs"
    date_tag = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    log_path = log_dir / f"shadow-{date_tag}.jsonl"
    config.assert_research_write_allowed(log_path)
    log_dir.mkdir(parents=True, exist_ok=True)
    with log_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(payload, sort_keys=True) + "\n")


def create_sidecar_app(config: MLConfig = DEFAULT_CONFIG):
    """Build FastAPI app when local Codex installs optional `fastapi` and `uvicorn`."""
    try:
        from fastapi import FastAPI  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "FastAPI not installed. Install locally via quantaxis_ml/requirements-optional.txt."
        ) from exc

    app = FastAPI(title="QuantAxis ML Sidecar", version="0.3.0")

    @app.get("/health")
    def health() -> Dict[str, Any]:
        return {
            "status": "ok",
            "service": "quantaxis-ml-sidecar",
            "model_readiness_status": ModelReadinessStatus.MODEL_NOT_READY.value,
            "live_execution_allowed": False,
        }

    @app.get("/v1/status")
    def status() -> Dict[str, Any]:
        return get_sidecar_status_payload(config)

    @app.get("/v1/modes")
    def modes() -> Dict[str, Any]:
        return {
            "active_mode": OperatingMode.RULE_ONLY.value,
            "modes": SUPPORTED_OPERATING_MODES,
        }

    @app.get("/v1/readiness")
    def readiness() -> Dict[str, Any]:
        audit_path = config.research_artifact_dir / "dataset_audit_v1.json"
        if not audit_path.exists():
            return {
                "status": ModelReadinessStatus.MODEL_NOT_READY.value,
                "reason": "dataset_audit_v1.json not generated yet.",
            }
        return json.loads(audit_path.read_text(encoding="utf-8")).get("readiness", {})

    @app.post("/v1/evaluate")
    def evaluate(body: Dict[str, Any]) -> Dict[str, Any]:
        req = InferenceRequest(
            candidate_id=str(body.get("candidate_id", "")),
            strategy_id=str(body.get("strategy_id", "")),
            strategy_version=str(body.get("strategy_version", "1.0.0")),
            symbol=str(body.get("symbol", "")),
            session_date=str(body.get("session_date", "")),
            instrument_key=str(body.get("instrument_key", "")),
            strike=body.get("strike"),
            expiry=body.get("expiry"),
            lot_size=body.get("lot_size"),
            forecast_validation_status=str(body.get("forecast_validation_status", "PENDING")),
            quote_age_seconds=body.get("quote_age_seconds"),
            requested_mode=str(body.get("requested_mode", OperatingMode.ML_SHADOW.value)),
            features=dict(body.get("features") or {}),
        )
        resp = evaluate_candidate_fail_closed(req, ModelReadinessStatus.MODEL_NOT_READY)
        result = resp.to_dict()
        append_shadow_log_entry(
            {
                "logged_at": datetime.now(timezone.utc).isoformat(),
                "request": req.to_dict(),
                "response": result,
            },
            config,
        )
        return result

    return app
