"""Fail-closed inference contract for future FastAPI ML sidecar.

In Phase 1, no model is trained or promoted. Every candidate evaluation strictly
returns MODEL_NOT_READY / RULE_ONLY_FALLBACK with live_execution_allowed=False.
Never fabricates probabilities or expected moves.
"""

from __future__ import annotations

from typing import List

from .schemas import (
    ForecastValidationStatus,
    InferenceRequest,
    InferenceResponse,
    ModelReadinessStatus,
    OperatingMode,
)


MAX_ALLOWED_QUOTE_AGE_SECONDS = 30.0


def evaluate_candidate_fail_closed(
    request: InferenceRequest,
    readiness_status: ModelReadinessStatus = ModelReadinessStatus.MODEL_NOT_READY,
) -> InferenceResponse:
    """Validate candidate metadata and fail closed when model/provenance/freshness is not ready."""
    reasons: List[str] = []

    if request.strategy_id != "fundflow_opposite_premium_sniper":
        reasons.append(
            f"Candidate strategy '{request.strategy_id}' is not the primary ML target strategy."
        )

    if request.forecast_validation_status != ForecastValidationStatus.VERIFIED.value:
        reasons.append(
            f"Forecast provenance status is '{request.forecast_validation_status}', not 'VERIFIED'."
        )

    if request.lot_size is None or request.lot_size <= 1:
        reasons.append(
            "Canonical contract lot_size missing or invalid (1-unit fallback forbidden)."
        )

    if request.quote_age_seconds is None or request.quote_age_seconds > MAX_ALLOWED_QUOTE_AGE_SECONDS:
        reasons.append(
            f"Quote freshness invalid or stale (age={request.quote_age_seconds}s, max={MAX_ALLOWED_QUOTE_AGE_SECONDS}s)."
        )

    if readiness_status != ModelReadinessStatus.SHADOW_ELIGIBLE:
        reasons.append(
            f"Model readiness is '{readiness_status.value}'; no validated model artifact is promoted."
        )

    # Always fail closed to RULE_ONLY_FALLBACK / ABSTAIN with no invented probabilities.
    return InferenceResponse(
        candidate_id=request.candidate_id,
        effective_mode=OperatingMode.RULE_ONLY,
        model_status=readiness_status,
        model_version=None,
        decision="ABSTAIN" if reasons else "RULE_ONLY_FALLBACK",
        ml_probability=None,
        expected_move_pts=None,
        false_breakout_risk=None,
        abstained=True,
        live_execution_allowed=False,
        reasons=reasons or ["Phase 1 safety gate: ML scoring disabled."],
    )


def create_optional_fastapi_app():
    """Optional FastAPI sidecar factory (only usable after user approves installing fastapi/uvicorn)."""
    try:
        from fastapi import FastAPI  # type: ignore
    except ImportError as exc:
        raise RuntimeError(
            "FastAPI is not installed. See quantaxis_ml/requirements-optional.txt (approval required before install)."
        ) from exc

    app = FastAPI(title="QuantAxis ML Sidecar (Read-Only / Phase 1)", version="0.1.0")

    @app.get("/health")
    def health():
        return {
            "status": "ok",
            "mode": OperatingMode.RULE_ONLY.value,
            "model_status": ModelReadinessStatus.MODEL_NOT_READY.value,
            "live_execution_allowed": False,
        }

    @app.post("/v1/evaluate")
    def evaluate(payload: dict):
        req = InferenceRequest(
            candidate_id=str(payload.get("candidate_id", "")),
            strategy_id=str(payload.get("strategy_id", "")),
            strategy_version=str(payload.get("strategy_version", "")),
            symbol=str(payload.get("symbol", "")),
            session_date=str(payload.get("session_date", "")),
            instrument_key=str(payload.get("instrument_key", "")),
            strike=payload.get("strike"),
            expiry=payload.get("expiry"),
            lot_size=payload.get("lot_size"),
            forecast_validation_status=str(payload.get("forecast_validation_status", "PENDING")),
            quote_age_seconds=payload.get("quote_age_seconds"),
            requested_mode=str(payload.get("requested_mode", OperatingMode.ML_SHADOW.value)),
            features=dict(payload.get("features") or {}),
        )
        return evaluate_candidate_fail_closed(req).to_dict()

    return app
