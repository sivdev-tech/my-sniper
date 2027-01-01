"""QuantAxis ML — Isolated, read-only research & model readiness package.

Safety invariants:
- Strictly CPU-first, Python 3.11 stdlib only (optional ML libs documented separately).
- Never mutates SQLite financial ledgers, runtime state, or broker sessions.
- Never enables live execution, manual paper, or automated paper trading.
- Fails closed to MODEL_NOT_READY / RULE_ONLY when evidence or data are insufficient.
"""

from .config import MLConfig, DEFAULT_CONFIG
from .schemas import (
    OperatingMode,
    ModelReadinessStatus,
    ForecastValidationStatus,
    CandleRow,
    ContractPairRecord,
    SessionArchiveManifest,
    ReadinessCheckResult,
    ReadinessReport,
    DatasetAuditSummary,
    InferenceRequest,
    InferenceResponse,
)
from .sqlite_reader import ReadOnlySQLiteReader, LedgerWriteForbiddenError
from .manifest import build_session_manifests, resolve_canonical_lot_size, compute_sha256_json
from .readiness import evaluate_training_readiness, detect_installed_ml_packages
from .inference_contract import evaluate_candidate_fail_closed

__all__ = [
    "MLConfig",
    "DEFAULT_CONFIG",
    "OperatingMode",
    "ModelReadinessStatus",
    "ForecastValidationStatus",
    "CandleRow",
    "ContractPairRecord",
    "SessionArchiveManifest",
    "ReadinessCheckResult",
    "ReadinessReport",
    "DatasetAuditSummary",
    "InferenceRequest",
    "InferenceResponse",
    "ReadOnlySQLiteReader",
    "LedgerWriteForbiddenError",
    "build_session_manifests",
    "resolve_canonical_lot_size",
    "compute_sha256_json",
    "evaluate_training_readiness",
    "detect_installed_ml_packages",
    "evaluate_candidate_fail_closed",
]
