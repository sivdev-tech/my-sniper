"""Historical data availability and ML eligibility assessor (strict anti-fabrication).

Rules:
- Google AI Studio preview data is NEVER treated as authoritative local broker data.
- Modelled option chains, synthetic premiums, and delayed fallback feeds (`yahoo_live`)
  are NEVER eligible for ML training.
- Index spot volume is ALWAYS excluded (`spot_volume_authoritative=False`).
- Missing canonical lot size (`lot_size <= 1` or `None`) disqualifies an option series.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

from .config import DEFAULT_CONFIG, MLConfig
from .manifest import build_session_manifests
from .sqlite_reader import ReadOnlySQLiteReader, load_snipper_records_summary


DISALLOWED_TRAINING_SOURCES = ("yahoo_live", "simulated", "synthetic", "modelled", "preview", "estimated")


def _classify_manifest_eligibility(m: Dict[str, Any]) -> Dict[str, Any]:
    reasons: List[str] = []
    prov = str(m.get("source_provenance") or "").lower()
    if any(bad in prov for bad in DISALLOWED_TRAINING_SOURCES):
        reasons.append("DISALLOWED_NON_AUTHORITATIVE_SOURCE")
    if m.get("completeness_status") != "FULL_75_PLUS":
        reasons.append("INCOMPLETE_SESSION_BARS")
    if m.get("option_type") in ("CE", "PE") and (m.get("lot_size") is None or int(m.get("lot_size") or 0) <= 1):
        reasons.append("MISSING_CANONICAL_LOT_SIZE")
    # In Phase 2 cloud-preview audit, runtime-activated VERIFIED provenance bundles are not yet attached.
    reasons.append("FORECAST_PROVENANCE_NOT_YET_VERIFIED")
    return {
        "archive_label": m["archive_label"],
        "session_date": m["source_session"],
        "symbol": m["symbol"],
        "instrument_key": m["instrument_key"],
        "option_type": m["option_type"],
        "bar_count": m["bar_count"],
        "lot_size": m["lot_size"],
        "spot_volume_authoritative": m["spot_volume_authoritative"],
        "eligibility": "INELIGIBLE" if reasons else "ELIGIBLE",
        "reasons": reasons,
    }


def assess_historical_availability(
    config: MLConfig = DEFAULT_CONFIG,
    write_artifact: bool = True,
) -> Dict[str, Any]:
    """Produce honest historical availability inventory across local workspace archives."""
    active_reader = ReadOnlySQLiteReader(config.active_sqlite_path, config)
    active_manifests = build_session_manifests(
        "active",
        active_reader.load_candles_table() + active_reader.load_monitoring_candles_table(),
        active_reader.load_instruments(),
        active_reader.load_contract_pairs(),
        config,
    )

    backup_manifests = []
    if config.backup_sqlite_path.exists():
        b_reader = ReadOnlySQLiteReader(config.backup_sqlite_path, config)
        backup_manifests = build_session_manifests(
            "backup_pre_lotsize",
            b_reader.load_candles_table() + b_reader.load_monitoring_candles_table(),
            b_reader.load_instruments(),
            b_reader.load_contract_pairs(),
            config,
        )

    all_dicts = [m.to_dict() for m in (active_manifests + backup_manifests)]
    classified = [_classify_manifest_eligibility(m) for m in all_dicts]
    eligible_count = sum(1 for c in classified if c["eligibility"] == "ELIGIBLE")
    reason_counts: Dict[str, int] = {}
    for item in classified:
        for r in item["reasons"]:
            reason_counts[r] = reason_counts.get(r, 0) + 1

    # Auxiliary JSON inventory (read-only)
    aux_files: List[Dict[str, Any]] = []
    hist_dir = config.project_root / "data" / "historical"
    if hist_dir.exists():
        for p in sorted(hist_dir.glob("*.json")):
            aux_files.append(
                {
                    "path": str(p.relative_to(config.project_root)),
                    "size_bytes": p.stat().st_size,
                    "role": "raw_historical_json",
                    "training_eligible_as_is": False,
                    "note": "Requires verified provenance & canonical lot_size before Phase 3/4 training.",
                }
            )
    extra_24 = config.project_root / "data" / "nifty-25500-20261224.json"
    if extra_24.exists():
        aux_files.append(
            {
                "path": str(extra_24.relative_to(config.project_root)),
                "size_bytes": extra_24.stat().st_size,
                "role": "option_pair_snapshot_2026-12-24",
                "training_eligible_as_is": False,
                "note": "Single-session 25500 snapshot; requires provenance & lot_size verification.",
            }
        )
    mon_dir = config.project_root / "data" / "reports" / "monitoring"
    mon_dates = sorted({p.stem for p in mon_dir.glob("*.json")}) if mon_dir.exists() else []

    snipper_summary = load_snipper_records_summary(config.snipper_records_path)
    unique_sessions = sorted({m["source_session"] for m in all_dicts})

    report: Dict[str, Any] = {
        "report_version": "1.0.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "environment_classification": "CLOUD_PREVIEW_NOT_AUTHORITATIVE_BROKER_ARCHIVE",
        "model_readiness_status": "MODEL_NOT_READY",
        "unique_sessions_available": len(unique_sessions),
        "session_dates": unique_sessions,
        "required_sessions": {
            "prototype": config.min_sessions_prototype,
            "baseline_validation": config.min_sessions_baseline_validation,
            "walk_forward": config.min_sessions_walk_forward,
            "shadow_eligible": config.min_sessions_paper_shadow_candidate,
        },
        "manifests_total": len(classified),
        "manifests_eligible_for_training": eligible_count,
        "disqualification_reason_counts": reason_counts,
        "auxiliary_files": aux_files,
        "monitoring_report_dates": mon_dates,
        "snipper_records_metadata_only": snipper_summary,
        "next_required_local_actions": [
            "Reconnect Upstox OAuth on local host (never commit tokens or credentials).",
            "Activate POST /api/snipper/validate via controlled local restart.",
            "Run local historical recovery for 20 -> 60 -> 120 -> 250 synchronized sessions with exact contract keys and canonical lot_size.",
            "Re-run python3 -m quantaxis_ml.historical_availability on local host after recovery.",
        ],
    }

    if write_artifact:
        out_path = config.research_artifact_dir / "historical_availability_v1.json"
        config.assert_research_write_allowed(out_path)
        config.research_artifact_dir.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    return report


def main() -> None:
    rep = assess_historical_availability(write_artifact=True)
    print(
        json.dumps(
            {
                "environment": rep["environment_classification"],
                "model_readiness_status": rep["model_readiness_status"],
                "unique_sessions_available": rep["unique_sessions_available"],
                "manifests_total": rep["manifests_total"],
                "manifests_eligible_for_training": rep["manifests_eligible_for_training"],
                "disqualification_reason_counts": rep["disqualification_reason_counts"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
