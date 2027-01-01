"""Read-only SQLite reconciliation and schema comparison tool.

Safety invariant:
- Strictly read-only (`file:<path>?mode=ro` + `PRAGMA query_only = ON`).
- Never overwrites, merges, or modifies either database.
- Writes reconciliation output exclusively under `data/ml_research/`.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Set

from .config import DEFAULT_CONFIG, MLConfig


def _connect_ro(path: Path) -> sqlite3.Connection:
    if not path.exists():
        raise FileNotFoundError(f"SQLite file not found: {path}")
    conn = sqlite3.connect(f"file:{path.resolve()}?mode=ro", uri=True, timeout=5.0)
    conn.execute("PRAGMA query_only = ON")
    return conn


def _inspect_schema_and_counts(path: Path) -> Dict[str, Any]:
    with _connect_ro(path) as conn:
        cur = conn.cursor()
        integrity = str(cur.execute("PRAGMA integrity_check").fetchone()[0])
        tables = [
            r[0]
            for r in cur.execute(
                "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
            ).fetchall()
        ]
        schema: Dict[str, List[Dict[str, Any]]] = {}
        counts: Dict[str, int] = {}
        for t in tables:
            safe_t = t.replace('"', '""')
            cols = cur.execute(f'PRAGMA table_info("{safe_t}")').fetchall()
            schema[t] = [
                {
                    "name": c[1],
                    "type": c[2],
                    "notnull": bool(c[3]),
                    "pk": bool(c[5]),
                }
                for c in cols
            ]
            counts[t] = int(cur.execute(f'SELECT COUNT(*) FROM "{safe_t}"').fetchone()[0])

        migrations = (
            [str(r[0]) for r in cur.execute("SELECT * FROM schema_migrations ORDER BY 1").fetchall()]
            if "schema_migrations" in tables
            else []
        )
        app_state_keys = (
            [r[0] for r in cur.execute("SELECT key FROM app_state ORDER BY key").fetchall()]
            if "app_state" in tables
            else []
        )
        position_ids = (
            [
                f"{r[0]}:{r[1]}"
                for r in cur.execute(
                    "SELECT position_id, status FROM positions ORDER BY position_id"
                ).fetchall()
            ]
            if "positions" in tables
            else []
        )
        order_ids = (
            [r[0] for r in cur.execute("SELECT order_id FROM paper_orders ORDER BY order_id").fetchall()]
            if "paper_orders" in tables
            else []
        )
        broker_session_status = None
        if "app_state" in tables:
            row = cur.execute(
                "SELECT payload_json FROM app_state WHERE key='broker_session:upstox'"
            ).fetchone()
            if row and row[0]:
                try:
                    parsed = json.loads(row[0])
                    broker_session_status = {
                        "status": parsed.get("status"),
                        "canonicalStatus": parsed.get("canonicalStatus"),
                        "verified": bool(parsed.get("verified")),
                        "checkedAt": parsed.get("checkedAt"),
                        "reason": parsed.get("reason"),
                    }
                except json.JSONDecodeError:
                    broker_session_status = {"parse_error": True}

        return {
            "path": str(path),
            "integrity": integrity,
            "schema": schema,
            "table_counts": counts,
            "schema_migrations": migrations,
            "app_state_keys": app_state_keys,
            "position_ids": position_ids,
            "order_ids": order_ids,
            "broker_session": broker_session_status,
        }


def run_db_reconciliation(
    config: MLConfig = DEFAULT_CONFIG,
    write_artifact: bool = True,
) -> Dict[str, Any]:
    """Compare active SQLite DB against backup snapshot without mutating either."""
    active = _inspect_schema_and_counts(config.active_sqlite_path)
    backup = _inspect_schema_and_counts(config.backup_sqlite_path)

    active_tables: Set[str] = set(active["schema"].keys())
    backup_tables: Set[str] = set(backup["schema"].keys())
    common_tables = sorted(active_tables & backup_tables)

    schema_diffs: Dict[str, Any] = {
        "only_in_active": sorted(active_tables - backup_tables),
        "only_in_backup": sorted(backup_tables - active_tables),
        "column_mismatches": {},
    }
    for t in common_tables:
        if active["schema"][t] != backup["schema"][t]:
            schema_diffs["column_mismatches"][t] = {
                "active_columns": active["schema"][t],
                "backup_columns": backup["schema"][t],
            }

    row_count_diffs: Dict[str, Dict[str, int]] = {}
    for t in common_tables:
        ac = active["table_counts"][t]
        bc = backup["table_counts"][t]
        if ac != bc:
            row_count_diffs[t] = {"active": ac, "backup": bc, "delta_backup_minus_active": bc - ac}

    active_pos = set(active["position_ids"])
    backup_pos = set(backup["position_ids"])
    active_orders = set(active["order_ids"])
    backup_orders = set(backup["order_ids"])
    active_state = set(active["app_state_keys"])
    backup_state = set(backup["app_state_keys"])

    report: Dict[str, Any] = {
        "report_version": "1.0.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "mode": "READ_ONLY_NO_OVERWRITE",
        "active_db": {
            "path": str(config.active_sqlite_path.relative_to(config.project_root)),
            "integrity": active["integrity"],
            "migration_count": len(active["schema_migrations"]),
            "broker_session": active["broker_session"],
            "total_tables": len(active_tables),
        },
        "backup_db": {
            "path": str(config.backup_sqlite_path.relative_to(config.project_root)),
            "integrity": backup["integrity"],
            "migration_count": len(backup["schema_migrations"]),
            "broker_session": backup["broker_session"],
            "total_tables": len(backup_tables),
        },
        "schema_identical": (
            not schema_diffs["only_in_active"]
            and not schema_diffs["only_in_backup"]
            and not schema_diffs["column_mismatches"]
        ),
        "schema_diffs": schema_diffs,
        "row_count_diffs": row_count_diffs,
        "positions_diff": {
            "only_in_active": sorted(active_pos - backup_pos),
            "only_in_backup": sorted(backup_pos - active_pos),
            "shared": sorted(active_pos & backup_pos),
        },
        "paper_orders_diff": {
            "only_in_active": sorted(active_orders - backup_orders),
            "only_in_backup": sorted(backup_orders - active_orders),
            "shared_count": len(active_orders & backup_orders),
        },
        "app_state_keys_diff": {
            "only_in_active": sorted(active_state - backup_state),
            "only_in_backup": sorted(backup_state - active_state),
        },
        "operator_guidance": [
            "NEVER overwrite data/niftydesk.sqlite with a backup snapshot automatically.",
            "On local production host, compare live local data/niftydesk.sqlite (not cloud preview copy) before deciding whether to import read-only historical monitoring_candles.",
            "Open MANUAL_PAPER positions in backup snapshot must be reconciled against local broker/paper ledger manually by operator.",
            "Schema migration required for Phase 2/3 ML foundation: NONE (zero DDL changes).",
        ],
        "migration_required": False,
    }

    if write_artifact:
        out_path = config.research_artifact_dir / "db_reconciliation_v1.json"
        config.assert_research_write_allowed(out_path)
        config.research_artifact_dir.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    return report


def main() -> None:
    report = run_db_reconciliation(write_artifact=True)
    print(
        json.dumps(
            {
                "mode": report["mode"],
                "schema_identical": report["schema_identical"],
                "row_count_diff_tables": sorted(report["row_count_diffs"].keys()),
                "positions_only_in_backup": report["positions_diff"]["only_in_backup"],
                "migration_required": report["migration_required"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
