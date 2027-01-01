"""Configuration and strict safety guardrails for quantaxis_ml."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Tuple


PROJECT_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class MLConfig:
    """Immutable configuration for isolated Phase 1 ML data foundation."""

    project_root: Path = PROJECT_ROOT
    active_sqlite_path: Path = PROJECT_ROOT / "data" / "niftydesk.sqlite"
    backup_sqlite_path: Path = (
        PROJECT_ROOT / "data" / "backups" / "niftydesk-pre-lotsize-20270101-182835.sqlite"
    )
    snipper_records_path: Path = PROJECT_ROOT / "data" / "snipper-records.json"
    algo_state_path: Path = PROJECT_ROOT / "data" / "algo-state.json"

    # Strictly isolated research artifact directory (never inside SQLite ledger).
    research_artifact_dir: Path = PROJECT_ROOT / "data" / "ml_research"

    # Strategy binding (must match src/engine/fundflowOppositePremiumSniper.ts).
    primary_strategy_id: str = "fundflow_opposite_premium_sniper"
    primary_strategy_version: str = "1.0.0"
    dataset_schema_version: str = "1.0.0"

    # CPU-first hardware guardrail (verified: 4 vCPU, 4.0 GiB RAM, NO GPU).
    cpu_only: bool = True
    max_memory_mb: int = 2048
    expected_bar_interval: str = "5m"
    expected_full_session_bars_5m: int = 75

    # Non-authoritative index volume policy (must stay False for NIFTY/BANKNIFTY spot).
    spot_volume_authoritative: bool = False
    index_key_prefixes: Tuple[str, ...] = ("NSE_INDEX|", "BSE_INDEX|")

    # Sample-size / readiness thresholds (research minimum vs paper-shadow gate).
    min_sessions_prototype: int = 20
    min_sessions_baseline_validation: int = 60
    min_sessions_walk_forward: int = 120
    min_sessions_paper_shadow_candidate: int = 250
    min_labeled_candidates_prototype: int = 100
    min_holdout_sessions: int = 10

    # Forbidden paths for any write operation performed by quantaxis_ml.
    protected_paths: Tuple[str, ...] = field(
        default_factory=lambda: (
            "niftydesk.sqlite",
            "niftydesk.sqlite-wal",
            "niftydesk.sqlite-shm",
            "algo-state.json",
            "snipper-records.json",
            "snipper-records.backup.json",
            "backups",
            "checkpoints",
        )
    )

    def assert_research_write_allowed(self, target_path: Path) -> None:
        """Raise ValueError if a write targets anything outside research_artifact_dir."""
        resolved_target = target_path.resolve()
        resolved_root = self.research_artifact_dir.resolve()
        if resolved_target == resolved_root:
            return
        if resolved_root not in resolved_target.parents:
            raise ValueError(
                f"Write forbidden outside isolated research_artifact_dir ({resolved_root}): {resolved_target}"
            )
        for name in self.protected_paths:
            if name in resolved_target.parts:
                raise ValueError(f"Write forbidden to protected ledger path fragment '{name}': {resolved_target}")


DEFAULT_CONFIG = MLConfig()
