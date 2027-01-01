# QuantAxis ML — Dataset Audit Report

Date: 2027-01-01  
Generated from: `data/ml_research/dataset_audit_v1.json` (read-only audit; `manifests_sha256: 76e40dd04e6ddf3345eaf6f418b3084d3b46eaed5c7353116e9891a1d783aa0d`, **152 manifests**)  
Zero financial ledgers or databases were modified.

## Executive Summary

- **Unique IST trading dates combined across active + backup SQLite archives**: **6** (`2026-12-24`, `2026-12-28`, `2026-12-29`, `2026-12-30`, `2026-12-31`, `2027-01-01`).
- **Active DB (`data/niftydesk.sqlite`)**: **3** sessions (`2026-12-24`, `2026-12-28`, `2026-12-29`), **617** rows in `candles`, **0** rows in `monitoring_candles`.
- **Backup DB (`data/backups/niftydesk-pre-lotsize-20270101-182835.sqlite`)**: **6** sessions (`2026-12-24` .. `2027-01-01`), **617** rows in `candles` + **9,884** rows in `monitoring_candles`.
- **Training readiness verdict**: **`MODEL_NOT_READY`** (strictly insufficient data + unactivated forecast provenance + uninstalled optional Python ML packages).

## Table-by-Table Comparison (Active DB vs Backup Snapshot)

| Table | Active `data/niftydesk.sqlite` | Backup `niftydesk-pre-lotsize-20270101-182835.sqlite` | Discrepancy Note |
|---|---:|---:|---|
| `candles` | 617 | 617 | Identical imported 2026-12-24/28/29 5m NIFTY50 + 25400 CE/PE (exp `2026-12-29`) |
| `monitoring_candles` | **0** | **9,884** | **CRITICAL**: Backup holds Dec 28–Jan 1 NIFTY50 + BANKNIFTY option monitoring series |
| `monitored_contract_pairs` | 0 | 22 | 10 BANKNIFTY pairs (`2027-01-01`) + 12 NIFTY50 pairs (`2026-12-30`, `2026-12-31`, `2027-01-01`) |
| `monitoring_events` | 0 | 1,010 | Includes 40 `fundflow_opposite_premium_sniper` `REJECTED`, 4 `sniper_dual_side` `CONFIRMED`, 728 `CONNECTION_FAILURE`, 224 `CONNECTION_RESTORED`, 4 `SNIPPER_FORECAST` |
| `signals` | 0 | 106 | Mixed `upstox_live` and `yahoo_live` (`pattern_*`, `sniper`, `vwap_orb`) |
| `signal_revisions` | 0 | 225 | Absent in active DB |
| `paper_orders` | 4 | 7 | Backup includes 3 additional manual paper orders |
| `fills` | 4 | 7 | Matches `paper_orders` |
| `positions` | 2 (0 open, 2 closed) | 5 (3 open, 2 closed) | 3 open `MANUAL_PAPER` `NSE_FO|44042` (`NIFTY 05 Jan 25300 Put`, lotSize=65) exist in backup only |
| `execution_intents` | 0 | 0 | Both clean |
| `instruments` | 3 | 3 | All 3 have `lot_size = NULL` |
| `strategy_configs` | 13 | 13 | Matched |
| `app_state` | 2 | 12 | Backup holds `fundflow_opposite_premium_sniper:*`, `fundflow_phase3_opportunities:2027-01-01`, and 2 `fundflow_research_run:*` keys |
| `trade_events` | 250 | 1,497 | Operational history larger in backup |
| `daily_monitoring_reports` | 0 | 3 | Reports for Dec 30, Dec 31, Jan 1 |

## Active DB `candles` Coverage (617 rows, `sniper-nifty-2026-12-29.json`)

All rows carry `timeframe='5m'`, `data_source='upstox_live'`, `quality='IMPORTED_UNVERIFIED_COMPLETENESS'`, `lot_size=NULL`.

| IST Session | `NSE_INDEX\|Nifty 50` | `NSE_FO\|64019` (25400 CE) | `NSE_FO\|64020` (25400 PE) | Completeness | Spot Volume Flag |
|---|---:|---:|---:|---|---|
| `2026-12-24` | 75 bars | 75 bars | 75 bars | `FULL_75_PLUS` | Non-zero (`930,852`) — **NON-AUTHORITATIVE** |
| `2026-12-28` | 75 bars | 75 bars | 75 bars | `FULL_75_PLUS` | Non-zero (`1,023,895`) — **NON-AUTHORITATIVE** |
| `2026-12-29` | 55 bars | 56 bars | 56 bars | **`INCOMPLETE`** (stops ~13:45–13:50 IST) | Non-zero — **NON-AUTHORITATIVE** |

## Backup DB `monitoring_candles` Coverage (9,884 rows)

| IST Session | Total Instruments | `NSE_INDEX\|Nifty 50` Bars (raw vol) | `NSE_INDEX\|Nifty Bank` Bars (raw vol) | Option Contracts | Option Bars |
|---|---:|---:|---:|---:|---:|
| `2026-12-28` | 30 | 77 (`4,003,701`) | 77 (`9,972,420`) | 28 | 2,156 |
| `2026-12-29` | 30 | 77 (`4,033,554`) | 77 (`8,313,597`) | 28 | 2,156 |
| `2026-12-30` | 30 | 78 (`1,165,398`) | 78 (`10,001,670`) | 28 | 1,662 |
| `2026-12-31` | 24 | 77 (`128,120`) | 77 (`10,445,763`) | 22 | 1,690 |
| `2027-01-01` | 22 | 75 (`2,979,807`) | 75 (`4,291,018`) | 20 | 1,452 |

Note: `HISTORICAL_BROKER` rows on `NSE_INDEX|*` have `volume=0.0`, while `LIVE_BROKER` rows populate non-zero volume. Both are treated strictly as **`spot_volume_authoritative=False`** and excluded from ML features.

## Auxiliary Non-SQLite Research Assets

- **`data/snipper-records.json`**: 72 total records — **24 unique target dates** each for `BANKNIFTY`, `NIFTY50`, `SENSEX` (`2026-12-01` .. `2027-01-04`). Useful as level-forecast metadata, NOT standalone 5m option OHLCV candles.
- **`data/historical/sniper-nifty-2026-12-29.json`**: Source file for active `candles` (617 rows).
- **`data/nifty-25500-20261224.json`**: Contains `CE`, `spot`, `PE` series for `2026-12-24` (25500 strike).
- **`data/reports/monitoring/`**: `2026-12-30`, `2026-12-31`, `2027-01-01` (`.csv`, `.html`, `.json`).
- **`data/audit/snipper-forecast-revisions/`**: 3 files for `2026-12-30`.

## Data Quality Discrepancies Identified

1. **Active vs Backup SQLite divergence**: `data/niftydesk.sqlite` has 0 `monitoring_candles`, 0 `signals`, 2 closed positions; `data/backups/niftydesk-pre-lotsize-20270101-182835.sqlite` has 9,884 `monitoring_candles`, 106 `signals`, 5 positions (3 open). Operators must verify which DB is canonical before Phase 2 ingestion.
2. **Missing canonical lot size**: **138** of 152 option contract manifests lack `lot_size`/`lotSize` metadata. `quantaxis_ml` records `MISSING` and never defaults to `1`.
3. **Incomplete bars**: **15** manifests have `< 75` 5m bars (`INCOMPLETE`).
4. **Non-authoritative index volume**: `NSE_INDEX|Nifty 50` and `NSE_INDEX|Nifty Bank` emit non-zero volume in `LIVE_BROKER`/imported rows; excluded from all ML features.
5. **Mixed signal sources in backup**: `signals` mixes `upstox_live` and `yahoo_live`; Phase 3 labeling must filter strictly by authoritative broker provenance.
6. **January 4 raw CE retention gap**: Per `docs/QUANTAXIS_FORECAST_PROVENANCE_2027-01-04.md`, raw CE `15:40` candle (`NSE_FO|44055`) and v3 daily-OHLC `live_ohlc.ts` were not archived on disk; `POST /api/snipper/validate` is implemented but not activated pending approved restart + Upstox re-auth.
