"""Comprehensive stdlib unittest suite for quantaxis_ml Phase 1."""

from __future__ import annotations

import hashlib
import unittest
from pathlib import Path

from quantaxis_ml.audit_cli import run_read_only_audit
from quantaxis_ml.config import DEFAULT_CONFIG
from quantaxis_ml.inference_contract import evaluate_candidate_fail_closed
from quantaxis_ml.manifest import build_session_manifests, resolve_canonical_lot_size
from quantaxis_ml.readiness import evaluate_training_readiness
from quantaxis_ml.schemas import (
    InferenceRequest,
    ModelReadinessStatus,
    OperatingMode,
)
from quantaxis_ml.sqlite_reader import LedgerWriteForbiddenError, ReadOnlySQLiteReader


def _file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class QuantAxisMLFoundationTests(unittest.TestCase):
    def test_write_isolation_blocks_ledger_paths(self) -> None:
        with self.assertRaises(ValueError):
            DEFAULT_CONFIG.assert_research_write_allowed(DEFAULT_CONFIG.active_sqlite_path)
        with self.assertRaises(ValueError):
            DEFAULT_CONFIG.assert_research_write_allowed(DEFAULT_CONFIG.algo_state_path)
        with self.assertRaises(ValueError):
            DEFAULT_CONFIG.assert_research_write_allowed(
                DEFAULT_CONFIG.research_artifact_dir / "niftydesk.sqlite"
            )
        # Valid isolated artifact path passes
        DEFAULT_CONFIG.assert_research_write_allowed(
            DEFAULT_CONFIG.research_artifact_dir / "dataset_audit_v1.json"
        )

    def test_sqlite_reader_is_strictly_read_only(self) -> None:
        reader = ReadOnlySQLiteReader(DEFAULT_CONFIG.active_sqlite_path, DEFAULT_CONFIG)
        with self.assertRaises(LedgerWriteForbiddenError):
            reader.execute_write("DELETE FROM candles")
        counts = reader.table_counts()
        self.assertEqual(counts["candles"], 617)
        self.assertEqual(counts["monitoring_candles"], 0)
        self.assertEqual(counts["positions"], 2)

    def test_canonical_lot_size_rejects_one_and_invalid(self) -> None:
        self.assertEqual(resolve_canonical_lot_size({"lotSize": 65}), (65, "lotSize"))
        self.assertEqual(resolve_canonical_lot_size({"lot_size": 30}), (30, "lot_size"))
        self.assertEqual(resolve_canonical_lot_size({"lotSize": 1}), (None, "MISSING"))
        self.assertEqual(resolve_canonical_lot_size({"lot_size": 0}), (None, "MISSING"))
        self.assertEqual(resolve_canonical_lot_size({"lotSize": False}), (None, "MISSING"))
        self.assertEqual(resolve_canonical_lot_size({"lotSize": None}), (None, "MISSING"))
        self.assertEqual(resolve_canonical_lot_size({"lotSize": 65.5}), (None, "MISSING"))
        self.assertEqual(resolve_canonical_lot_size(None), (None, "MISSING"))

    def test_manifest_generation_is_deterministic_and_excludes_index_volume(self) -> None:
        reader = ReadOnlySQLiteReader(DEFAULT_CONFIG.active_sqlite_path, DEFAULT_CONFIG)
        candles = reader.load_candles_table()
        instruments = reader.load_instruments()
        m1 = build_session_manifests("active", candles, instruments, [], DEFAULT_CONFIG)
        m2 = build_session_manifests("active", candles, instruments, [], DEFAULT_CONFIG)
        self.assertEqual([m.content_sha256 for m in m1], [m.content_sha256 for m in m2])

        sessions = sorted({m.source_session for m in m1})
        self.assertEqual(sessions, ["2026-12-24", "2026-12-28", "2026-12-29"])

        dec29_spot = [
            m for m in m1 if m.source_session == "2026-12-29" and m.option_type == "SPOT"
        ]
        self.assertEqual(len(dec29_spot), 1)
        self.assertEqual(dec29_spot[0].completeness_status, "INCOMPLETE")
        self.assertFalse(dec29_spot[0].spot_volume_authoritative)
        self.assertIsNotNone(dec29_spot[0].excluded_volume_reason)

        dec24_ce = [
            m for m in m1 if m.source_session == "2026-12-24" and m.instrument_key == "NSE_FO|64019"
        ]
        self.assertEqual(len(dec24_ce), 1)
        self.assertEqual(dec24_ce[0].completeness_status, "FULL_75_PLUS")
        self.assertIsNone(dec24_ce[0].lot_size)
        self.assertEqual(dec24_ce[0].lot_size_source, "MISSING")

    def test_read_only_audit_does_not_mutate_ledgers(self) -> None:
        active_before = _file_sha256(DEFAULT_CONFIG.active_sqlite_path)
        algo_before = _file_sha256(DEFAULT_CONFIG.algo_state_path)
        backup_before = _file_sha256(DEFAULT_CONFIG.backup_sqlite_path)

        summary = run_read_only_audit(DEFAULT_CONFIG, write_artifacts=False)

        self.assertEqual(active_before, _file_sha256(DEFAULT_CONFIG.active_sqlite_path))
        self.assertEqual(algo_before, _file_sha256(DEFAULT_CONFIG.algo_state_path))
        self.assertEqual(backup_before, _file_sha256(DEFAULT_CONFIG.backup_sqlite_path))

        self.assertEqual(summary.active_db_sessions, ["2026-12-24", "2026-12-28", "2026-12-29"])
        self.assertEqual(
            summary.backup_db_sessions,
            ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"],
        )
        self.assertEqual(
            summary.combined_unique_sessions,
            ["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"],
        )
        self.assertEqual(summary.readiness.status, ModelReadinessStatus.MODEL_NOT_READY)
        self.assertEqual(summary.readiness.operating_mode_allowed, OperatingMode.RULE_ONLY)
        self.assertTrue(len(summary.readiness.blocking_reasons) >= 3)

    def test_readiness_gate_progression(self) -> None:
        deps_ok = {"pandas": True, "numpy": True, "sklearn": True, "pyarrow": True}
        sessions_120 = {f"2026-01-{i:03d}" for i in range(1, 121)}
        r_proto = evaluate_training_readiness(
            active_sessions=sessions_120,
            backup_sessions=set(),
            verified_forecast_sessions=sessions_120,
            config=DEFAULT_CONFIG,
            installed_packages=deps_ok,
        )
        self.assertEqual(r_proto.status, ModelReadinessStatus.PROTOTYPE_ONLY)
        self.assertEqual(r_proto.operating_mode_allowed, OperatingMode.RULE_ONLY)

        sessions_260 = {f"2026-01-{i:03d}" for i in range(1, 261)}
        r_shadow = evaluate_training_readiness(
            active_sessions=sessions_260,
            backup_sessions=set(),
            verified_forecast_sessions=sessions_260,
            config=DEFAULT_CONFIG,
            installed_packages=deps_ok,
        )
        self.assertEqual(r_shadow.status, ModelReadinessStatus.SHADOW_ELIGIBLE)
        self.assertEqual(r_shadow.operating_mode_allowed, OperatingMode.ML_SHADOW)

    def test_inference_contract_fails_closed(self) -> None:
        bad_req = InferenceRequest(
            candidate_id="cand-1",
            strategy_id="fundflow_opposite_premium_sniper",
            strategy_version="1.0.0",
            symbol="NIFTY50",
            session_date="2027-01-04",
            instrument_key="NSE_FO|44014",
            strike=25300.0,
            expiry="2027-01-05",
            lot_size=1,  # invalid 1-unit fallback
            forecast_validation_status="READY",  # legacy unverified
            quote_age_seconds=120.0,  # stale
        )
        resp = evaluate_candidate_fail_closed(bad_req, ModelReadinessStatus.MODEL_NOT_READY)
        self.assertEqual(resp.effective_mode, OperatingMode.RULE_ONLY)
        self.assertEqual(resp.model_status, ModelReadinessStatus.MODEL_NOT_READY)
        self.assertIsNone(resp.ml_probability)
        self.assertIsNone(resp.expected_move_pts)
        self.assertIsNone(resp.false_breakout_risk)
        self.assertTrue(resp.abstained)
        self.assertFalse(resp.live_execution_allowed)
        self.assertGreaterEqual(len(resp.reasons), 4)

        verified_req = InferenceRequest(
            candidate_id="cand-2",
            strategy_id="fundflow_opposite_premium_sniper",
            strategy_version="1.0.0",
            symbol="NIFTY50",
            session_date="2027-01-04",
            instrument_key="NSE_FO|44014",
            strike=25300.0,
            expiry="2027-01-05",
            lot_size=65,
            forecast_validation_status="VERIFIED",
            quote_age_seconds=2.5,
        )
        resp_ok = evaluate_candidate_fail_closed(
            verified_req, ModelReadinessStatus.MODEL_NOT_READY
        )
        self.assertEqual(resp_ok.effective_mode, OperatingMode.RULE_ONLY)
        self.assertIsNone(resp_ok.ml_probability)
        self.assertFalse(resp_ok.live_execution_allowed)
        self.assertTrue(resp_ok.abstained)


if __name__ == "__main__":
    unittest.main()
