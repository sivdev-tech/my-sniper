"""Phase 2 & Phase 3 unit tests (stdlib unittest, zero fabricated metrics)."""

from __future__ import annotations

import hashlib
import math
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from quantaxis_ml.config import DEFAULT_CONFIG, MLConfig
from quantaxis_ml.db_reconcile import run_db_reconciliation
from quantaxis_ml.features import build_causal_feature_vector
from quantaxis_ml.historical_availability import assess_historical_availability
from quantaxis_ml.labeling import label_option_candidate
from quantaxis_ml.models import (
    LightGBMAdapter,
    LogisticRegressionBaseline,
    RandomForestAdapter,
    XGBoostAdapter,
)
from quantaxis_ml.schemas import CandleRow, ModelReadinessStatus, OperatingMode
from quantaxis_ml.sidecar import append_shadow_log_entry, get_sidecar_status_payload
from quantaxis_ml.validation import (
    build_walk_forward_folds,
    compute_binary_metrics,
    validate_no_fold_leakage,
)


IST = timezone(timedelta(hours=5, minutes=30))


def _make_bar(
    session_date: str,
    hour: int,
    minute: int,
    key: str,
    opt_type: str,
    o: float,
    h: float,
    l: float,
    c: float,
    vol: float = 1000.0,
    source: str = "upstox_live",
) -> CandleRow:
    y, m, d = [int(x) for x in session_date.split("-")]
    dt = datetime(y, m, d, hour, minute, tzinfo=IST)
    ts = int(dt.timestamp())
    return CandleRow(
        source_table="monitoring_candles",
        session_date=session_date,
        instrument_key=key,
        option_type=opt_type,
        timeframe="5m",
        candle_time=ts,
        candle_time_ist=dt.strftime("%Y-%m-%d %H:%M"),
        data_source=source,
        quality="MONITORING_ARCHIVE",
        open=o,
        high=h,
        low=l,
        close=c,
        volume=vol,
        volume_authoritative=opt_type in ("CE", "PE"),
    )


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Phase2Phase3Tests(unittest.TestCase):
    def test_db_reconciliation_read_only_and_reports_divergence(self) -> None:
        a_before = _sha256(DEFAULT_CONFIG.active_sqlite_path)
        b_before = _sha256(DEFAULT_CONFIG.backup_sqlite_path)
        report = run_db_reconciliation(DEFAULT_CONFIG, write_artifact=False)
        self.assertEqual(a_before, _sha256(DEFAULT_CONFIG.active_sqlite_path))
        self.assertEqual(b_before, _sha256(DEFAULT_CONFIG.backup_sqlite_path))
        self.assertEqual(report["mode"], "READ_ONLY_NO_OVERWRITE")
        self.assertFalse(report["migration_required"])
        self.assertIn("monitoring_candles", report["row_count_diffs"])
        self.assertEqual(report["row_count_diffs"]["monitoring_candles"]["active"], 0)
        self.assertEqual(report["row_count_diffs"]["monitoring_candles"]["backup"], 9884)
        self.assertEqual(len(report["positions_diff"]["only_in_backup"]), 3)

    def test_historical_availability_marks_ineligible_and_not_ready(self) -> None:
        rep = assess_historical_availability(DEFAULT_CONFIG, write_artifact=False)
        self.assertEqual(
            rep["environment_classification"], "CLOUD_PREVIEW_NOT_AUTHORITATIVE_BROKER_ARCHIVE"
        )
        self.assertEqual(rep["model_readiness_status"], "MODEL_NOT_READY")
        self.assertEqual(rep["manifests_eligible_for_training"], 0)
        self.assertEqual(rep["unique_sessions_available"], 6)

    def test_causal_features_zero_future_leakage_and_no_spot_volume(self) -> None:
        base_spot = []
        base_ce = []
        base_pe = []
        for i in range(25):
            total_min = 9 * 60 + 15 + i * 5
            hh, mm = divmod(total_min, 60)
            base_spot.append(
                _make_bar("2027-01-01", hh, mm, "NSE_INDEX|Nifty 50", "SPOT", 25200 + i, 25210 + i, 25195 + i, 25205 + i, vol=999999.0)
            )
            base_ce.append(
                _make_bar("2027-01-01", hh, mm, "NSE_FO|44014", "CE", 100 + i, 105 + i, 98 + i, 102 + i, vol=10000 + i * 200)
            )
            base_pe.append(
                _make_bar("2027-01-01", hh, mm, "NSE_FO|44042", "PE", 120 - i * 0.5, 123 - i * 0.5, 118 - i * 0.5, 119 - i * 0.5, vol=12000 + i * 100)
            )

        # Decision timestamp = close of bar index 20 (before bars 21..24 happen)
        decision_ts = base_spot[20].candle_time + 300
        vec_a = build_causal_feature_vector(
            candidate_id="leak-test",
            symbol="NIFTY50",
            session_date="2027-01-01",
            decision_ts=decision_ts,
            spot_bars=base_spot,
            ce_bars=base_ce,
            pe_bars=base_pe,
            fund_flow=25300.0,
            snipper=60.0,
            h1=25360.0,
            h2=25315.0,
            l1=25240.0,
            l2=25285.0,
            ref_ce_close=51.55,
            ref_pe_close=74.40,
            lot_size=65,
            forecast_verified=True,
            quote_age_seconds=2.0,
        )

        # Massively perturb future bars (index 21..24) — features at decision_ts MUST be bit-identical
        perturbed_spot = list(base_spot)
        perturbed_ce = list(base_ce)
        perturbed_pe = list(base_pe)
        for j in range(21, 25):
            b = perturbed_spot[j]
            perturbed_spot[j] = _make_bar("2027-01-01", 11, (j - 21) * 5, b.instrument_key, "SPOT", 99999, 99999, 1, 50000, vol=1)
            c = perturbed_ce[j]
            perturbed_ce[j] = _make_bar("2027-01-01", 11, (j - 21) * 5, c.instrument_key, "CE", 5000, 9999, 1, 8000, vol=1)
            p = perturbed_pe[j]
            perturbed_pe[j] = _make_bar("2027-01-01", 11, (j - 21) * 5, p.instrument_key, "PE", 5000, 9999, 1, 8000, vol=1)

        vec_b = build_causal_feature_vector(
            candidate_id="leak-test",
            symbol="NIFTY50",
            session_date="2027-01-01",
            decision_ts=decision_ts,
            spot_bars=perturbed_spot,
            ce_bars=perturbed_ce,
            pe_bars=perturbed_pe,
            fund_flow=25300.0,
            snipper=60.0,
            h1=25360.0,
            h2=25315.0,
            l1=25240.0,
            l2=25285.0,
            ref_ce_close=51.55,
            ref_pe_close=74.40,
            lot_size=65,
            forecast_verified=True,
            quote_age_seconds=2.0,
        )

        self.assertEqual(vec_a.features, vec_b.features)
        self.assertTrue(vec_a.spot_volume_excluded)
        self.assertFalse(any("spot_vol" in k for k in vec_a.features))
        self.assertIsNotNone(vec_a.features["opt_ce_vol_zscore_20"])

        # Delayed yahoo_live bars must be ignored
        yahoo_only = [_make_bar("2027-01-01", 9, 15, "NSE_INDEX|Nifty 50", "SPOT", 25200, 25210, 25190, 25205, source="yahoo_live")]
        vec_y = build_causal_feature_vector(
            candidate_id="yahoo-test",
            symbol="NIFTY50",
            session_date="2027-01-01",
            decision_ts=decision_ts,
            spot_bars=yahoo_only,
            ce_bars=base_ce,
            pe_bars=base_pe,
            fund_flow=25300.0,
            snipper=60.0,
            h1=None,
            h2=None,
            l1=None,
            l2=None,
            ref_ce_close=None,
            ref_pe_close=None,
            lot_size=None,
            forecast_verified=False,
            quote_age_seconds=5.0,
        )
        self.assertIn("NO_CLOSED_SPOT_BARS", vec_y.exclusion_reasons)
        self.assertIn("FORECAST_NOT_VERIFIED", vec_y.exclusion_reasons)
        self.assertIn("MISSING_CANONICAL_LOT_SIZE", vec_y.exclusion_reasons)

    def test_triple_barrier_labeling_conservative_tie_and_costs(self) -> None:
        entry_bar = _make_bar("2027-01-01", 10, 0, "NSE_FO|44014", "CE", 100, 102, 99, 100)
        # Ambiguous bar touches BOTH target (110) and stop (90) -> must resolve to AMBIGUOUS_BAR_STOP
        amb_bar = _make_bar("2027-01-01", 10, 5, "NSE_FO|44014", "CE", 100, 115, 88, 112)
        lbl = label_option_candidate(
            candidate_id="amb-1",
            session_date="2027-01-01",
            entry_ts=entry_bar.candle_time,
            entry_price=100.0,
            target_pts=10.0,
            stop_pts=10.0,
            lot_size=65,
            option_bars=[entry_bar, amb_bar],
            slippage_pts_per_side=1.0,
            brokerage_round_trip_rs=65.0,  # 1.0 pt/share
        )
        self.assertEqual(lbl.exit_reason, "AMBIGUOUS_BAR_STOP")
        self.assertEqual(lbl.y_target_before_stop, 0)
        self.assertEqual(lbl.y_false_breakout, 1)
        self.assertAlmostEqual(lbl.cost_pts_round_trip or 0.0, 3.0, places=4)
        self.assertAlmostEqual(lbl.y_expected_move_pts or 0.0, -13.0, places=4)

        # Clean target hit
        tgt_bar = _make_bar("2027-01-01", 10, 5, "NSE_FO|44014", "CE", 101, 112, 99, 111)
        lbl_win = label_option_candidate(
            candidate_id="win-1",
            session_date="2027-01-01",
            entry_ts=entry_bar.candle_time,
            entry_price=100.0,
            target_pts=10.0,
            stop_pts=10.0,
            lot_size=65,
            option_bars=[entry_bar, tgt_bar],
            slippage_pts_per_side=1.0,
            brokerage_round_trip_rs=65.0,
        )
        self.assertEqual(lbl_win.exit_reason, "TARGET")
        self.assertEqual(lbl_win.y_target_before_stop, 1)
        self.assertAlmostEqual(lbl_win.y_expected_move_pts or 0.0, 7.0, places=4)

        # Missing lot size -> UNLABELABLE
        lbl_bad = label_option_candidate(
            candidate_id="bad-1",
            session_date="2027-01-01",
            entry_ts=entry_bar.candle_time,
            entry_price=100.0,
            target_pts=10.0,
            stop_pts=10.0,
            lot_size=1,
            option_bars=[entry_bar, tgt_bar],
        )
        self.assertEqual(lbl_bad.exit_reason, "UNLABELABLE")
        self.assertIsNone(lbl_bad.y_target_before_stop)

    def test_walk_forward_validation_disjoint_and_chronological(self) -> None:
        # 6 sessions is too small -> 0 folds
        self.assertEqual(
            build_walk_forward_folds(["2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]),
            [],
        )
        dates = [f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}" for i in range(50)]
        folds = build_walk_forward_folds(
            dates, min_train_sessions=20, val_sessions_per_fold=10, embargo_sessions=2
        )
        self.assertGreaterEqual(len(folds), 2)
        ok, msg = validate_no_fold_leakage(folds)
        self.assertTrue(ok, msg)

        metrics = compute_binary_metrics([1, 0, 1, 0], [0.8, 0.2, 0.7, 0.3])
        self.assertEqual(metrics["accuracy"], 1.0)
        self.assertEqual(metrics["roc_auc"], 1.0)
        self.assertLess(metrics["brier_score"] or 1.0, 0.1)

    def test_models_refuse_model_not_ready_and_fixture_math_works(self) -> None:
        rows = [{"x": float(i - 10)} for i in range(20)]
        ys = [0 if i < 10 else 1 for i in range(20)]

        lr = LogisticRegressionBaseline()
        refused = lr.fit(rows, ys, ["x"], readiness_status=ModelReadinessStatus.MODEL_NOT_READY)
        self.assertFalse(refused.trained)
        self.assertEqual(refused.status, ModelReadinessStatus.MODEL_NOT_READY)
        self.assertIsNone(lr.predict_proba({"x": 5.0}))

        # Isolated synthetic fixture verification ONLY (never promoted/saved)
        fitted = lr.fit(
            rows,
            ys,
            ["x"],
            readiness_status=ModelReadinessStatus.MODEL_NOT_READY,
            allow_unit_test_fixture=True,
        )
        self.assertTrue(fitted.trained)
        self.assertIn("UNIT_TEST_FIXTURE_ONLY_NOT_PRODUCTION_MODEL", fitted.reasons)
        p_low = lr.predict_proba({"x": -8.0})
        p_high = lr.predict_proba({"x": 8.0})
        self.assertIsNotNone(p_low)
        self.assertIsNotNone(p_high)
        self.assertLess(p_low or 1.0, p_high or 0.0)
        self.assertIsNone(lr.predict_proba({"x": None}))

        for adapter in (RandomForestAdapter(), XGBoostAdapter(), LightGBMAdapter()):
            res = adapter.fit(rows, ys, ["x"], readiness_status=ModelReadinessStatus.MODEL_NOT_READY)
            self.assertFalse(res.trained)
            self.assertEqual(res.status, ModelReadinessStatus.MODEL_NOT_READY)
            self.assertIsNone(adapter.predict_proba({"x": 1.0}))

    def test_sidecar_status_and_isolated_shadow_log(self) -> None:
        status = get_sidecar_status_payload(DEFAULT_CONFIG)
        self.assertEqual(status["model_readiness_status"], "MODEL_NOT_READY")
        self.assertEqual(status["active_operating_mode"], OperatingMode.RULE_ONLY.value)
        self.assertFalse(status["live_execution_allowed"])
        self.assertFalse(status["automatic_execution_armed"])
        self.assertEqual(len(status["model_adapters"]), 4)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_cfg = MLConfig(research_artifact_dir=Path(tmp) / "ml_research")
            append_shadow_log_entry({"candidate_id": "t1", "effective_mode": "RULE_ONLY"}, tmp_cfg)
            logs = list((tmp_cfg.research_artifact_dir / "shadow_logs").glob("*.jsonl"))
            self.assertEqual(len(logs), 1)
            self.assertTrue(math.isfinite(float(len(logs[0].read_text()))))


if __name__ == "__main__":
    unittest.main()
