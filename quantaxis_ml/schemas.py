"""Typed data contracts for quantaxis_ml (stdlib dataclasses, zero Pydantic dep)."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum
from typing import Any, Dict, List, Optional


class OperatingMode(str, Enum):
    """Explicit ML/execution operating mode boundary."""

    RULE_ONLY = "RULE_ONLY"
    ML_SHADOW = "ML_SHADOW"
    ML_ASSISTED_PAPER = "ML_ASSISTED_PAPER"


class ModelReadinessStatus(str, Enum):
    """Explicit readiness states preventing premature training/promotion."""

    MODEL_NOT_READY = "MODEL_NOT_READY"
    PROTOTYPE_ONLY = "PROTOTYPE_ONLY"
    SHADOW_ELIGIBLE = "SHADOW_ELIGIBLE"


class ForecastValidationStatus(str, Enum):
    """Mirrors src/engine/fundflowOppositePremiumSniper.ts validation semantics."""

    PENDING = "PENDING"
    GENERATED = "GENERATED"
    VERIFIED = "VERIFIED"
    BLOCKED = "BLOCKED"
    STALE = "STALE"


@dataclass(frozen=True)
class CandleRow:
    """Normalized OHLCV bar read from SQLite in read-only mode."""

    source_table: str  # "candles" | "monitoring_candles"
    session_date: str  # IST YYYY-MM-DD derived from candle_time
    instrument_key: str
    option_type: str  # "SPOT" | "CE" | "PE" | "UNDERLYING"
    timeframe: str
    candle_time: int  # epoch seconds
    candle_time_ist: str
    data_source: str
    quality: str
    open: float
    high: float
    low: float
    close: float
    volume: Optional[float]
    volume_authoritative: bool  # False for index spot series

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ContractPairRecord:
    """Exact option pair metadata from monitored_contract_pairs."""

    symbol: str
    session_date: str
    expiry: str
    strike: float
    ce_instrument_key: str
    pe_instrument_key: str
    underlying_key: str
    role: str
    lot_size: Optional[int]
    lot_size_source: str  # "metadata.lotSize" | "metadata.lot_size" | "instruments.lot_size" | "MISSING"
    metadata_present: bool

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class SessionArchiveManifest:
    """Deterministic versioned manifest for a single (archive, session, symbol, instrument_key)."""

    manifest_version: str
    archive_label: str  # "active" | "backup_pre_lotsize"
    source_session: str  # IST date of underlying data
    target_session: str  # trading session date for which bars apply
    symbol: str
    instrument_key: str
    option_type: str
    strike: Optional[float]
    expiry: Optional[str]
    lot_size: Optional[int]
    lot_size_source: str
    candle_interval: str
    bar_count: int
    first_candle_ist: str
    last_candle_ist: str
    source_provenance: str
    completeness_status: str  # "FULL_75_PLUS" | "INCOMPLETE"
    spot_volume_authoritative: bool
    excluded_volume_reason: Optional[str]
    strategy_id: str
    strategy_version: str
    dataset_version: str
    content_sha256: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ReadinessCheckResult:
    """Single deterministic training-readiness gate result."""

    gate_name: str
    passed: bool
    actual: Any
    required: Any
    severity: str  # "BLOCKING" | "WARNING"
    reason: str

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ReadinessReport:
    """Aggregate training-readiness evaluation (fail-closed to MODEL_NOT_READY)."""

    status: ModelReadinessStatus
    operating_mode_allowed: OperatingMode
    evaluated_at: str
    unique_sessions_active_db: int
    unique_sessions_backup_db: int
    unique_sessions_combined: int
    installed_optional_packages: Dict[str, bool]
    missing_optional_packages: List[str]
    blocking_reasons: List[str]
    checks: List[ReadinessCheckResult]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "status": self.status.value,
            "operating_mode_allowed": self.operating_mode_allowed.value,
            "evaluated_at": self.evaluated_at,
            "unique_sessions_active_db": self.unique_sessions_active_db,
            "unique_sessions_backup_db": self.unique_sessions_backup_db,
            "unique_sessions_combined": self.unique_sessions_combined,
            "installed_optional_packages": self.installed_optional_packages,
            "missing_optional_packages": self.missing_optional_packages,
            "blocking_reasons": self.blocking_reasons,
            "checks": [c.to_dict() for c in self.checks],
        }


@dataclass(frozen=True)
class DatasetAuditSummary:
    """Complete read-only Phase 1 dataset audit payload."""

    generated_at: str
    dataset_schema_version: str
    strategy_id: str
    strategy_version: str
    active_db_path: str
    backup_db_path: str
    active_db_table_counts: Dict[str, int]
    backup_db_table_counts: Dict[str, int]
    active_db_sessions: List[str]
    backup_db_sessions: List[str]
    combined_unique_sessions: List[str]
    snipper_records_by_symbol: Dict[str, Dict[str, Any]]
    discrepancies: List[str]
    manifest_count: int
    manifests_sha256: str
    readiness: ReadinessReport

    def to_dict(self) -> Dict[str, Any]:
        return {
            "generated_at": self.generated_at,
            "dataset_schema_version": self.dataset_schema_version,
            "strategy_id": self.strategy_id,
            "strategy_version": self.strategy_version,
            "active_db_path": self.active_db_path,
            "backup_db_path": self.backup_db_path,
            "active_db_table_counts": self.active_db_table_counts,
            "backup_db_table_counts": self.backup_db_table_counts,
            "active_db_sessions": self.active_db_sessions,
            "backup_db_sessions": self.backup_db_sessions,
            "combined_unique_sessions": self.combined_unique_sessions,
            "snipper_records_by_symbol": self.snipper_records_by_symbol,
            "discrepancies": self.discrepancies,
            "manifest_count": self.manifest_count,
            "manifests_sha256": self.manifests_sha256,
            "readiness": self.readiness.to_dict(),
        }


@dataclass(frozen=True)
class InferenceRequest:
    """Contract matching future FastAPI /v1/evaluate endpoint."""

    candidate_id: str
    strategy_id: str
    strategy_version: str
    symbol: str
    session_date: str
    instrument_key: str
    strike: Optional[float]
    expiry: Optional[str]
    lot_size: Optional[int]
    forecast_validation_status: str
    quote_age_seconds: Optional[float]
    requested_mode: str = OperatingMode.ML_SHADOW.value
    features: Dict[str, Optional[float]] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class InferenceResponse:
    """Fail-closed ML evaluation response (never invents probabilities)."""

    candidate_id: str
    effective_mode: OperatingMode
    model_status: ModelReadinessStatus
    model_version: Optional[str]
    decision: str  # "RULE_ONLY_FALLBACK" | "ABSTAIN" | "SHADOW_SCORE"
    ml_probability: Optional[float]  # None when MODEL_NOT_READY / abstained
    expected_move_pts: Optional[float]
    false_breakout_risk: Optional[float]
    abstained: bool
    live_execution_allowed: bool  # Always False in Phase 1
    reasons: List[str]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "candidate_id": self.candidate_id,
            "effective_mode": self.effective_mode.value,
            "model_status": self.model_status.value,
            "model_version": self.model_version,
            "decision": self.decision,
            "ml_probability": self.ml_probability,
            "expected_move_pts": self.expected_move_pts,
            "false_breakout_risk": self.false_breakout_risk,
            "abstained": self.abstained,
            "live_execution_allowed": False,
            "reasons": self.reasons,
        }
