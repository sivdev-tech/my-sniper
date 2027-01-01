"""Strictly read-only SQLite and JSON reader for QuantAxis archives.

Uses SQLite URI `mode=ro` plus `PRAGMA query_only = ON` so accidental mutation
is impossible at the database connection level.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config import DEFAULT_CONFIG, MLConfig
from .schemas import CandleRow, ContractPairRecord


IST = timezone(timedelta(hours=5, minutes=30))


class LedgerWriteForbiddenError(RuntimeError):
    """Raised if any caller attempts a write operation through ReadOnlySQLiteReader."""


def _epoch_to_ist(epoch_seconds: int) -> Tuple[str, str]:
    dt = datetime.fromtimestamp(int(epoch_seconds), tz=IST)
    return dt.strftime("%Y-%m-%d"), dt.strftime("%Y-%m-%d %H:%M")


def _is_index_key(instrument_key: str, cfg: MLConfig) -> bool:
    return any(instrument_key.startswith(prefix) for prefix in cfg.index_key_prefixes)


class ReadOnlySQLiteReader:
    """Read-only accessor for QuantAxis SQLite databases."""

    def __init__(self, db_path: Path, config: MLConfig = DEFAULT_CONFIG) -> None:
        self.db_path = Path(db_path)
        self.config = config
        if not self.db_path.exists():
            raise FileNotFoundError(f"SQLite archive not found: {self.db_path}")

    def _connect(self) -> sqlite3.Connection:
        uri = f"file:{self.db_path.resolve()}?mode=ro"
        conn = sqlite3.connect(uri, uri=True, timeout=5.0)
        conn.execute("PRAGMA query_only = ON")
        return conn

    def execute_write(self, *_args: Any, **_kwargs: Any) -> None:
        """Explicitly forbidden: financial ledgers are strictly read-only in quantaxis_ml."""
        raise LedgerWriteForbiddenError(
            f"quantaxis_ml refuses all writes to SQLite ledger: {self.db_path}"
        )

    def table_counts(self) -> Dict[str, int]:
        counts: Dict[str, int] = {}
        with self._connect() as conn:
            cur = conn.cursor()
            tables = [
                row[0]
                for row in cur.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
                ).fetchall()
            ]
            for table in tables:
                safe_table = table.replace('"', '""')
                cnt = cur.execute(f'SELECT COUNT(*) FROM "{safe_table}"').fetchone()[0]
                counts[table] = int(cnt)
        return counts

    def load_instruments(self) -> Dict[str, Dict[str, Any]]:
        """Return instrument metadata keyed by instrument_key."""
        result: Dict[str, Dict[str, Any]] = {}
        with self._connect() as conn:
            cur = conn.cursor()
            cols = [r[1] for r in cur.execute("PRAGMA table_info(instruments)").fetchall()]
            if not cols:
                return result
            for row in cur.execute("SELECT * FROM instruments").fetchall():
                rec = dict(zip(cols, row))
                key = str(rec.get("instrument_key") or "")
                if key:
                    result[key] = rec
        return result

    def load_candles_table(self) -> List[CandleRow]:
        """Read normalized bars from the `candles` table."""
        rows: List[CandleRow] = []
        with self._connect() as conn:
            cur = conn.cursor()
            cols = [r[1] for r in cur.execute("PRAGMA table_info(candles)").fetchall()]
            if not cols:
                return rows
            sql = (
                "SELECT instrument_key, timeframe, candle_time, open, high, low, close, "
                "volume, data_source, quality FROM candles ORDER BY instrument_key, candle_time"
            )
            for rec in cur.execute(sql).fetchall():
                instrument_key, timeframe, candle_time, o, h, l, c, vol, data_source, quality = rec
                session_date, ist_label = _epoch_to_ist(int(candle_time))
                is_index = _is_index_key(str(instrument_key), self.config)
                opt_type = "SPOT" if is_index else "UNKNOWN"
                vol_val = float(vol) if vol is not None else None
                rows.append(
                    CandleRow(
                        source_table="candles",
                        session_date=session_date,
                        instrument_key=str(instrument_key),
                        option_type=opt_type,
                        timeframe=str(timeframe),
                        candle_time=int(candle_time),
                        candle_time_ist=ist_label,
                        data_source=str(data_source or "unknown"),
                        quality=str(quality or "UNKNOWN"),
                        open=float(o),
                        high=float(h),
                        low=float(l),
                        close=float(c),
                        volume=vol_val,
                        volume_authoritative=False if is_index else (vol_val is not None),
                    )
                )
        return rows

    def load_monitoring_candles_table(self) -> List[CandleRow]:
        """Read normalized bars from the `monitoring_candles` table."""
        rows: List[CandleRow] = []
        with self._connect() as conn:
            cur = conn.cursor()
            cols = [r[1] for r in cur.execute("PRAGMA table_info(monitoring_candles)").fetchall()]
            if not cols:
                return rows
            sql = (
                "SELECT instrument_key, option_type, timeframe, candle_time, open, high, low, close, "
                "volume, source FROM monitoring_candles ORDER BY instrument_key, candle_time"
            )
            for rec in cur.execute(sql).fetchall():
                instrument_key, option_type, timeframe, candle_time, o, h, l, c, vol, source = rec
                session_date, ist_label = _epoch_to_ist(int(candle_time))
                is_index = _is_index_key(str(instrument_key), self.config) or str(option_type) == "SPOT"
                vol_val = float(vol) if vol is not None else None
                rows.append(
                    CandleRow(
                        source_table="monitoring_candles",
                        session_date=session_date,
                        instrument_key=str(instrument_key),
                        option_type=str(option_type or ("SPOT" if is_index else "UNKNOWN")),
                        timeframe=str(timeframe),
                        candle_time=int(candle_time),
                        candle_time_ist=ist_label,
                        data_source=str(source or "unknown"),
                        quality="MONITORING_ARCHIVE",
                        open=float(o),
                        high=float(h),
                        low=float(l),
                        close=float(c),
                        volume=vol_val,
                        volume_authoritative=False if is_index else (vol_val is not None),
                    )
                )
        return rows

    def load_contract_pairs(self) -> List[ContractPairRecord]:
        """Read exact contract pair definitions from `monitored_contract_pairs`."""
        pairs: List[ContractPairRecord] = []
        instruments = self.load_instruments()
        with self._connect() as conn:
            cur = conn.cursor()
            cols = [r[1] for r in cur.execute("PRAGMA table_info(monitored_contract_pairs)").fetchall()]
            if not cols:
                return pairs
            for row in cur.execute("SELECT * FROM monitored_contract_pairs").fetchall():
                rec = dict(zip(cols, row))
                meta_raw = rec.get("metadata_json")
                meta: Dict[str, Any] = {}
                if isinstance(meta_raw, str) and meta_raw.strip():
                    try:
                        parsed = json.loads(meta_raw)
                        if isinstance(parsed, dict):
                            meta = parsed
                    except json.JSONDecodeError:
                        meta = {}
                ce_key = str(rec.get("ce_instrument_key") or "")
                pe_key = str(rec.get("pe_instrument_key") or "")
                lot_size, lot_source = _extract_lot_size_from_meta(meta, instruments.get(ce_key))
                pairs.append(
                    ContractPairRecord(
                        symbol=str(rec.get("symbol") or ""),
                        session_date=str(rec.get("session_date") or ""),
                        expiry=str(rec.get("expiry") or ""),
                        strike=float(rec.get("strike") or 0.0),
                        ce_instrument_key=ce_key,
                        pe_instrument_key=pe_key,
                        underlying_key=str(rec.get("underlying_key") or ""),
                        role=str(rec.get("role") or ""),
                        lot_size=lot_size,
                        lot_size_source=lot_source,
                        metadata_present=bool(meta),
                    )
                )
        return pairs

    def load_app_state_keys(self) -> List[str]:
        with self._connect() as conn:
            cur = conn.cursor()
            return [r[0] for r in cur.execute("SELECT key FROM app_state ORDER BY key").fetchall()]


def _extract_lot_size_from_meta(
    metadata: Dict[str, Any],
    instrument_row: Optional[Dict[str, Any]],
) -> Tuple[Optional[int], str]:
    """Resolve canonical lotSize / lot_size without ever falling back to 1."""
    for leg_name in ("ce", "pe"):
        leg = metadata.get(leg_name)
        if isinstance(leg, dict):
            for field_name in ("lotSize", "lot_size"):
                val = leg.get(field_name)
                if isinstance(val, (int, float)) and int(val) > 1:
                    return int(val), f"metadata.{field_name}"
    if isinstance(instrument_row, dict):
        val = instrument_row.get("lot_size")
        if isinstance(val, (int, float)) and int(val) > 1:
            return int(val), "instruments.lot_size"
    return None, "MISSING"


def load_snipper_records_summary(path: Path) -> Dict[str, Dict[str, Any]]:
    """Summarize data/snipper-records.json without mutating it."""
    if not path.exists():
        return {}
    with path.open("r", encoding="utf-8") as fh:
        raw = json.load(fh)
    if not isinstance(raw, list):
        return {}
    by_symbol: Dict[str, List[str]] = {}
    for item in raw:
        if not isinstance(item, dict):
            continue
        symbol = str(item.get("symbol") or "UNKNOWN")
        target = str(item.get("targetDate") or item.get("date") or "")
        if target:
            by_symbol.setdefault(symbol, []).append(target)
    summary: Dict[str, Dict[str, Any]] = {}
    for symbol, dates in sorted(by_symbol.items()):
        sorted_dates = sorted(set(dates))
        summary[symbol] = {
            "count": len(dates),
            "unique_target_dates": len(sorted_dates),
            "first_date": sorted_dates[0] if sorted_dates else None,
            "last_date": sorted_dates[-1] if sorted_dates else None,
        }
    return summary
