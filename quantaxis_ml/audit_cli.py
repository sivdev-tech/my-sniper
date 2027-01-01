"""Read-only Phase 1 CLI: audits SQLite archives and writes manifests into data/ml_research/."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Set

from .config import DEFAULT_CONFIG, MLConfig
from .manifest import build_session_manifests, compute_sha256_json
from .readiness import evaluate_training_readiness
from .schemas import DatasetAuditSummary, SessionArchiveManifest
from .sqlite_reader import ReadOnlySQLiteReader, load_snipper_records_summary


def run_read_only_audit(
    config: MLConfig = DEFAULT_CONFIG,
    write_artifacts: bool = True,
) -> DatasetAuditSummary:
    """Inspect active + backup SQLite archives read-only and emit isolated research artifacts."""
    active_reader = ReadOnlySQLiteReader(config.active_sqlite_path, config)
    active_counts = active_reader.table_counts()
    active_instruments = active_reader.load_instruments()
    active_candles = active_reader.load_candles_table() + active_reader.load_monitoring_candles_table()
    active_pairs = active_reader.load_contract_pairs()
    active_manifests = build_session_manifests(
        "active", active_candles, active_instruments, active_pairs, config
    )
    active_sessions: Set[str] = {m.source_session for m in active_manifests}

    backup_counts = {}
    backup_manifests: List[SessionArchiveManifest] = []
    backup_sessions: Set[str] = set()
    if config.backup_sqlite_path.exists():
        backup_reader = ReadOnlySQLiteReader(config.backup_sqlite_path, config)
        backup_counts = backup_reader.table_counts()
        backup_instruments = backup_reader.load_instruments()
        backup_candles = (
            backup_reader.load_candles_table() + backup_reader.load_monitoring_candles_table()
        )
        backup_pairs = backup_reader.load_contract_pairs()
        backup_manifests = build_session_manifests(
            "backup_pre_lotsize", backup_candles, backup_instruments, backup_pairs, config
        )
        backup_sessions = {m.source_session for m in backup_manifests}

    all_manifests = active_manifests + backup_manifests
    manifests_dicts = [m.to_dict() for m in all_manifests]
    manifests_sha256 = compute_sha256_json(manifests_dicts)

    snipper_summary = load_snipper_records_summary(config.snipper_records_path)

    discrepancies: List[str] = []
    if backup_counts.get("monitoring_candles", 0) > active_counts.get("monitoring_candles", 0):
        discrepancies.append(
            f"Active DB monitoring_candles={active_counts.get('monitoring_candles', 0)} vs "
            f"backup_pre_lotsize monitoring_candles={backup_counts.get('monitoring_candles', 0)}."
        )
    if backup_counts.get("positions", 0) != active_counts.get("positions", 0):
        discrepancies.append(
            f"Active DB positions={active_counts.get('positions', 0)} vs "
            f"backup_pre_lotsize positions={backup_counts.get('positions', 0)}."
        )
    if backup_counts.get("signals", 0) != active_counts.get("signals", 0):
        discrepancies.append(
            f"Active DB signals={active_counts.get('signals', 0)} vs "
            f"backup_pre_lotsize signals={backup_counts.get('signals', 0)}."
        )
    missing_lot_count = sum(1 for m in all_manifests if m.option_type in ("CE", "PE") and m.lot_size is None)
    if missing_lot_count > 0:
        discrepancies.append(
            f"{missing_lot_count} option contract manifests lack canonical lot_size/lotSize metadata (no 1-unit fallback applied)."
        )
    incomplete_count = sum(1 for m in all_manifests if m.completeness_status != "FULL_75_PLUS")
    if incomplete_count > 0:
        discrepancies.append(
            f"{incomplete_count} manifests have fewer than {config.expected_full_session_bars_5m} 5m bars (marked INCOMPLETE)."
        )
    discrepancies.append(
        "Index spot rows carry non-zero volume in LIVE_BROKER/imported candles; marked spot_volume_authoritative=False and excluded from ML features."
    )

    readiness = evaluate_training_readiness(
        active_sessions=active_sessions,
        backup_sessions=backup_sessions,
        verified_forecast_sessions=set(),  # Runtime validator not yet activated / Upstox TOKEN_EXPIRED
        config=config,
    )

    summary = DatasetAuditSummary(
        generated_at=datetime.now(timezone.utc).isoformat(),
        dataset_schema_version=config.dataset_schema_version,
        strategy_id=config.primary_strategy_id,
        strategy_version=config.primary_strategy_version,
        active_db_path=str(config.active_sqlite_path.relative_to(config.project_root)),
        backup_db_path=str(config.backup_sqlite_path.relative_to(config.project_root)),
        active_db_table_counts=active_counts,
        backup_db_table_counts=backup_counts,
        active_db_sessions=sorted(active_sessions),
        backup_db_sessions=sorted(backup_sessions),
        combined_unique_sessions=sorted(active_sessions | backup_sessions),
        snipper_records_by_symbol=snipper_summary,
        discrepancies=discrepancies,
        manifest_count=len(all_manifests),
        manifests_sha256=manifests_sha256,
        readiness=readiness,
    )

    if write_artifacts:
        out_dir = config.research_artifact_dir
        config.assert_research_write_allowed(out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        manifest_path = out_dir / "session_manifests_v1.json"
        audit_path = out_dir / "dataset_audit_v1.json"
        config.assert_research_write_allowed(manifest_path)
        config.assert_research_write_allowed(audit_path)
        manifest_path.write_text(
            json.dumps(manifests_dicts, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        audit_path.write_text(
            json.dumps(summary.to_dict(), indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )

    return summary


def main() -> None:
    summary = run_read_only_audit(write_artifacts=True)
    print(
        json.dumps(
            {
                "status": summary.readiness.status.value,
                "operating_mode_allowed": summary.readiness.operating_mode_allowed.value,
                "active_sessions": summary.active_db_sessions,
                "backup_sessions": summary.backup_db_sessions,
                "combined_unique_sessions": summary.combined_unique_sessions,
                "manifest_count": summary.manifest_count,
                "manifests_sha256": summary.manifests_sha256,
                "artifacts_dir": str(DEFAULT_CONFIG.research_artifact_dir),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
