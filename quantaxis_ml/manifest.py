"""Deterministic archive manifest builder with SHA-256 provenance hashing."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from typing import Any, Dict, List, Optional, Tuple

from .config import DEFAULT_CONFIG, MLConfig
from .schemas import CandleRow, ContractPairRecord, SessionArchiveManifest


def compute_sha256_json(payload: Any) -> str:
    """Return deterministic SHA-256 hex digest of a JSON-serializable object."""
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def resolve_canonical_lot_size(
    record: Optional[Dict[str, Any]],
) -> Tuple[Optional[int], str]:
    """Accept canonical `lotSize` or `lot_size` strictly > 1; never default to 1."""
    if not isinstance(record, dict):
        return None, "MISSING"
    for field_name in ("lotSize", "lot_size"):
        value = record.get(field_name)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)) and value == int(value) and int(value) > 1:
            return int(value), field_name
    return None, "MISSING"


def _infer_symbol_from_key(instrument_key: str, meta_symbol: Optional[str]) -> str:
    if meta_symbol:
        return meta_symbol
    if "Nifty Bank" in instrument_key:
        return "BANKNIFTY"
    if "Nifty 50" in instrument_key:
        return "NIFTY50"
    if "SENSEX" in instrument_key.upper():
        return "SENSEX"
    return "UNKNOWN"


def build_session_manifests(
    archive_label: str,
    candles: List[CandleRow],
    instruments: Dict[str, Dict[str, Any]],
    contract_pairs: List[ContractPairRecord],
    config: MLConfig = DEFAULT_CONFIG,
) -> List[SessionArchiveManifest]:
    """Group bars by (session_date, instrument_key, timeframe) and emit SHA-256 manifests."""
    pair_lookup: Dict[str, ContractPairRecord] = {}
    for pair in contract_pairs:
        if pair.ce_instrument_key and (
            pair.ce_instrument_key not in pair_lookup or pair.lot_size is not None
        ):
            pair_lookup[pair.ce_instrument_key] = pair
        if pair.pe_instrument_key and (
            pair.pe_instrument_key not in pair_lookup or pair.lot_size is not None
        ):
            pair_lookup[pair.pe_instrument_key] = pair

    grouped: Dict[Tuple[str, str, str], List[CandleRow]] = defaultdict(list)
    for row in candles:
        grouped[(row.session_date, row.instrument_key, row.timeframe)].append(row)

    manifests: List[SessionArchiveManifest] = []
    for (session_date, instrument_key, timeframe), rows in sorted(grouped.items()):
        rows_sorted = sorted(rows, key=lambda r: (r.candle_time, r.source_table))
        dedup_by_ts: Dict[int, CandleRow] = {}
        for r in rows_sorted:
            # Prefer HISTORICAL_BROKER / candles table only deterministically; retain latest entry
            # if duplicates exist across sources and record bar_count on unique timestamps.
            dedup_by_ts[r.candle_time] = r
        unique_rows = [dedup_by_ts[ts] for ts in sorted(dedup_by_ts)]

        inst = instruments.get(instrument_key)
        pair = pair_lookup.get(instrument_key)

        option_type = unique_rows[0].option_type
        if inst and inst.get("option_type"):
            option_type = str(inst["option_type"])
        is_index = any(instrument_key.startswith(p) for p in config.index_key_prefixes) or option_type in (
            "SPOT",
            "UNDERLYING",
        )
        if is_index:
            option_type = "SPOT"

        symbol = _infer_symbol_from_key(
            instrument_key,
            (str(inst["symbol"]) if inst and inst.get("symbol") else None)
            or (pair.symbol if pair else None),
        )
        strike: Optional[float] = None
        expiry: Optional[str] = None
        lot_size: Optional[int] = None
        lot_size_source = "MISSING"

        if inst:
            if inst.get("strike") is not None and not is_index:
                strike = float(inst["strike"])
            if inst.get("expiry") and not is_index:
                expiry = str(inst["expiry"])
            lot_size, lot_size_source = resolve_canonical_lot_size(inst)
        if pair and not is_index:
            if strike is None and pair.strike:
                strike = float(pair.strike)
            if expiry is None and pair.expiry:
                expiry = str(pair.expiry)
            if lot_size is None and pair.lot_size is not None:
                lot_size = pair.lot_size
                lot_size_source = pair.lot_size_source

        sources = sorted({f"{r.source_table}:{r.data_source}:{r.quality}" for r in unique_rows})
        bar_count = len(unique_rows)
        completeness = (
            "FULL_75_PLUS" if bar_count >= config.expected_full_session_bars_5m else "INCOMPLETE"
        )
        excluded_volume_reason: Optional[str] = None
        if is_index:
            excluded_volume_reason = (
                "INDEX_VOLUME_NON_AUTHORITATIVE_EXCLUDED_FROM_ML_FEATURES"
            )

        digest_payload = [
            {
                "t": r.candle_time,
                "o": round(r.open, 4),
                "h": round(r.high, 4),
                "l": round(r.low, 4),
                "c": round(r.close, 4),
                "v": None if is_index else (round(r.volume, 4) if r.volume is not None else None),
            }
            for r in unique_rows
        ]
        content_sha256 = compute_sha256_json(
            {
                "archive_label": archive_label,
                "session_date": session_date,
                "instrument_key": instrument_key,
                "timeframe": timeframe,
                "bars": digest_payload,
            }
        )

        manifests.append(
            SessionArchiveManifest(
                manifest_version=config.dataset_schema_version,
                archive_label=archive_label,
                source_session=session_date,
                target_session=session_date,
                symbol=symbol,
                instrument_key=instrument_key,
                option_type=option_type,
                strike=strike,
                expiry=expiry,
                lot_size=lot_size,
                lot_size_source=lot_size_source,
                candle_interval=timeframe,
                bar_count=bar_count,
                first_candle_ist=unique_rows[0].candle_time_ist,
                last_candle_ist=unique_rows[-1].candle_time_ist,
                source_provenance="|".join(sources),
                completeness_status=completeness,
                spot_volume_authoritative=False if is_index else True,
                excluded_volume_reason=excluded_volume_reason,
                strategy_id=config.primary_strategy_id,
                strategy_version=config.primary_strategy_version,
                dataset_version=f"{config.dataset_schema_version}:{archive_label}",
                content_sha256=content_sha256,
            )
        )
    return manifests
