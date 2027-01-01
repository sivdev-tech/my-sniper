"""Training readiness and optional dependency gatekeeper (fail-closed)."""

from __future__ import annotations

import importlib.util
from datetime import datetime, timezone
from typing import Dict, List, Set

from .config import DEFAULT_CONFIG, MLConfig
from .schemas import (
    ModelReadinessStatus,
    OperatingMode,
    ReadinessCheckResult,
    ReadinessReport,
)


OPTIONAL_ML_PACKAGES = (
    "pandas",
    "numpy",
    "sklearn",
    "pyarrow",
    "xgboost",
    "lightgbm",
    "fastapi",
    "uvicorn",
    "pytest",
)


def detect_installed_ml_packages() -> Dict[str, bool]:
    """Check presence of optional ML packages without importing or installing them."""
    return {
        pkg: importlib.util.find_spec(pkg) is not None for pkg in OPTIONAL_ML_PACKAGES
    }


def evaluate_training_readiness(
    active_sessions: Set[str],
    backup_sessions: Set[str],
    verified_forecast_sessions: Set[str],
    config: MLConfig = DEFAULT_CONFIG,
    installed_packages: Dict[str, bool] | None = None,
) -> ReadinessReport:
    """Evaluate strict Phase 1 readiness gates. Returns MODEL_NOT_READY when any blocking gate fails."""
    combined = active_sessions | backup_sessions
    pkgs = installed_packages if installed_packages is not None else detect_installed_ml_packages()
    missing_pkgs = sorted([name for name, ok in pkgs.items() if not ok])
    core_ml_ready = all(pkgs.get(name, False) for name in ("pandas", "numpy", "sklearn", "pyarrow"))

    checks: List[ReadinessCheckResult] = [
        ReadinessCheckResult(
            gate_name="min_sessions_prototype",
            passed=len(combined) >= config.min_sessions_prototype,
            actual=len(combined),
            required=config.min_sessions_prototype,
            severity="BLOCKING",
            reason=(
                "Combined synchronized sessions meet prototype research floor."
                if len(combined) >= config.min_sessions_prototype
                else (
                    f"Only {len(combined)} unique IST trading dates exist across active+backup "
                    f"archives ({sorted(combined)}); minimum {config.min_sessions_prototype} required "
                    "for prototype research."
                )
            ),
        ),
        ReadinessCheckResult(
            gate_name="min_sessions_baseline_validation",
            passed=len(combined) >= config.min_sessions_baseline_validation,
            actual=len(combined),
            required=config.min_sessions_baseline_validation,
            severity="BLOCKING",
            reason=(
                "Sufficient sessions for baseline chronological validation."
                if len(combined) >= config.min_sessions_baseline_validation
                else f"Need {config.min_sessions_baseline_validation} sessions for baseline validation."
            ),
        ),
        ReadinessCheckResult(
            gate_name="min_sessions_walk_forward",
            passed=len(combined) >= config.min_sessions_walk_forward,
            actual=len(combined),
            required=config.min_sessions_walk_forward,
            severity="BLOCKING",
            reason=(
                "Sufficient sessions for walk-forward validation."
                if len(combined) >= config.min_sessions_walk_forward
                else f"Need {config.min_sessions_walk_forward} sessions for walk-forward validation."
            ),
        ),
        ReadinessCheckResult(
            gate_name="verified_forecast_provenance",
            passed=len(verified_forecast_sessions) >= config.min_sessions_prototype,
            actual=len(verified_forecast_sessions),
            required=config.min_sessions_prototype,
            severity="BLOCKING",
            reason=(
                "Forecast provenance bundles verified across required sessions."
                if len(verified_forecast_sessions) >= config.min_sessions_prototype
                else (
                    "Zero sessions currently carry runtime-activated VERIFIED provenance bundles "
                    "(validator code exists but broker auth TOKEN_EXPIRED and restart not approved)."
                )
            ),
        ),
        ReadinessCheckResult(
            gate_name="optional_ml_python_dependencies",
            passed=core_ml_ready,
            actual=sorted([name for name, ok in pkgs.items() if ok]),
            required=["pandas", "numpy", "sklearn", "pyarrow"],
            severity="BLOCKING",
            reason=(
                "Core CPU ML stack installed."
                if core_ml_ready
                else f"Core ML packages not installed in Python 3.11 environment: {missing_pkgs}."
            ),
        ),
        ReadinessCheckResult(
            gate_name="active_vs_backup_ledger_consistency",
            passed=len(backup_sessions - active_sessions) == 0,
            actual={
                "active_only": sorted(active_sessions - backup_sessions),
                "backup_only": sorted(backup_sessions - active_sessions),
            },
            required="active_db_contains_all_sessions",
            severity="WARNING",
            reason=(
                "Active SQLite archive matches backup session coverage."
                if len(backup_sessions - active_sessions) == 0
                else (
                    "Active data/niftydesk.sqlite has 0 monitoring_candles while backup "
                    "niftydesk-pre-lotsize-20270101-182835.sqlite holds 9,884 rows across "
                    f"{sorted(backup_sessions - active_sessions)}."
                )
            ),
        ),
    ]

    blocking_reasons = [c.reason for c in checks if c.severity == "BLOCKING" and not c.passed]

    if blocking_reasons:
        status = ModelReadinessStatus.MODEL_NOT_READY
        mode = OperatingMode.RULE_ONLY
    elif len(combined) >= config.min_sessions_paper_shadow_candidate:
        status = ModelReadinessStatus.SHADOW_ELIGIBLE
        mode = OperatingMode.ML_SHADOW
    else:
        status = ModelReadinessStatus.PROTOTYPE_ONLY
        mode = OperatingMode.RULE_ONLY

    return ReadinessReport(
        status=status,
        operating_mode_allowed=mode,
        evaluated_at=datetime.now(timezone.utc).isoformat(),
        unique_sessions_active_db=len(active_sessions),
        unique_sessions_backup_db=len(backup_sessions),
        unique_sessions_combined=len(combined),
        installed_optional_packages=pkgs,
        missing_optional_packages=missing_pkgs,
        blocking_reasons=blocking_reasons,
        checks=checks,
    )
