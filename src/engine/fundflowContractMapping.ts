import type { SymbolId } from '../types/trading';

export interface FundFlowContractMetadataRow {
  expiry?: string;
  instrument_key?: string;
  instrument_type?: string;
  strike_price?: number;
  lot_size?: number;
  tick_size?: number;
  trading_symbol?: string;
}

export interface FundFlowMappingRecord {
  symbol: SymbolId;
  date: string;
  expiry?: string;
  fundFlow: number;
  ceStrike: number;
  peStrike: number;
}

export interface ReconstructedContract {
  role: 'reference' | 'monitored';
  optionType: 'CE' | 'PE';
  strike: number;
  metadata: FundFlowContractMetadataRow;
}

export interface ReconstructedFundFlowMapping {
  symbol: SymbolId;
  sessionDate: string;
  expiry: string;
  reference: { ce: ReconstructedContract; pe: ReconstructedContract };
  monitored: { ce: ReconstructedContract; pe: ReconstructedContract };
  verifiedAt: string;
  provenance: 'UPSTOX_OPTION_CONTRACT_METADATA';
  strategyVersion: '1.0.0';
}

export type FundFlowMappingResult =
  | { ok: true; mapping: ReconstructedFundFlowMapping }
  | { ok: false; reason: string; code: 'MISSING' | 'AMBIGUOUS' | 'INVALID' };

function exactContract(
  rows: FundFlowContractMetadataRow[],
  expiry: string,
  strike: number,
  optionType: 'CE' | 'PE',
  role: 'reference' | 'monitored',
): FundFlowMappingResult | ReconstructedContract {
  const matches = rows.filter((row) =>
    row.expiry === expiry
    && row.instrument_type === optionType
    && Number(row.strike_price) === strike
    && typeof row.instrument_key === 'string'
    && row.instrument_key.length > 0,
  );
  if (matches.length === 0) return { ok: false, code: 'MISSING', reason: `No verified ${expiry} ${strike} ${optionType} contract was returned by Upstox.` };
  if (matches.length > 1) return { ok: false, code: 'AMBIGUOUS', reason: `Upstox returned ${matches.length} verified ${expiry} ${strike} ${optionType} contracts; mapping was rejected as ambiguous.` };
  return { role, optionType, strike, metadata: matches[0] };
}

/** Resolve a Fund Flow pair only from persisted inputs and an authoritative
 * broker contract catalogue. Instrument keys are deliberately opaque and are
 * never derived from strikes or trading-symbol text. */
export function reconstructFundFlowMapping(
  record: FundFlowMappingRecord,
  rows: FundFlowContractMetadataRow[],
  expectedExpiry?: string,
  verifiedAt = new Date().toISOString(),
): FundFlowMappingResult {
  if (!record.expiry || !/^\d{4}-\d{2}-\d{2}$/.test(record.expiry)) {
    return { ok: false, code: 'INVALID', reason: `SNIPPER record ${record.symbol}:${record.date} has no exact option expiry.` };
  }
  if (expectedExpiry && record.expiry !== expectedExpiry) {
    return { ok: false, code: 'INVALID', reason: `SNIPPER expiry ${record.expiry} does not match the independently expected expiry ${expectedExpiry}.` };
  }
  if (![record.fundFlow, record.ceStrike, record.peStrike].every((value) => Number.isFinite(value) && value > 0)) {
    return { ok: false, code: 'INVALID', reason: `SNIPPER record ${record.symbol}:${record.date} has invalid strikes.` };
  }
  const referenceCe = exactContract(rows, record.expiry, record.ceStrike, 'CE', 'reference');
  const referencePe = exactContract(rows, record.expiry, record.peStrike, 'PE', 'reference');
  const monitoredCe = exactContract(rows, record.expiry, record.fundFlow, 'CE', 'monitored');
  const monitoredPe = exactContract(rows, record.expiry, record.fundFlow, 'PE', 'monitored');
  const contracts = [referenceCe, referencePe, monitoredCe, monitoredPe];
  const failure = contracts.find((item): item is Exclude<typeof item, ReconstructedContract> => 'ok' in item && item.ok === false);
  if (failure) return failure;
  const [ce, pe, monitoredCeContract, monitoredPeContract] = contracts as [ReconstructedContract, ReconstructedContract, ReconstructedContract, ReconstructedContract];
  const keys = [ce.metadata.instrument_key, pe.metadata.instrument_key, monitoredCeContract.metadata.instrument_key, monitoredPeContract.metadata.instrument_key];
  if (keys.some((key) => !key) || new Set(keys).size !== 4) {
    return { ok: false, code: 'INVALID', reason: 'Reference and monitored contracts must have four independent verified instrument keys.' };
  }
  return {
    ok: true,
    mapping: {
      symbol: record.symbol,
      sessionDate: record.date,
      expiry: record.expiry,
      reference: { ce, pe },
      monitored: { ce: monitoredCeContract, pe: monitoredPeContract },
      verifiedAt,
      provenance: 'UPSTOX_OPTION_CONTRACT_METADATA',
      strategyVersion: '1.0.0',
    },
  };
}
