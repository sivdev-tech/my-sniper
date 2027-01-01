import type { SymbolId } from '../types/trading';
import type { ForecastProvenance, ForecastValidationStatus } from './fundflowOppositePremiumSniper';

export const SNIPPER_STORAGE_KEY = 'niftydesk.snipper.records.v1';
export const SNIPPER_RECORD_EVENT = 'niftydesk.snipper.record-updated';
export const SNIPPER_FACTOR = 26.11;
export const NSE_BSE_2027_WEEKDAY_TRADING_HOLIDAYS = [
  { date: '2027-01-26', name: 'Republic Day', day: 'Tuesday' },
  { date: '2027-03-10', name: 'Id-Ul-Fitr (Ramadan Eid)', day: 'Wednesday' },
  { date: '2027-03-22', name: 'Holi', day: 'Monday' },
  { date: '2027-03-26', name: 'Good Friday', day: 'Friday' },
  { date: '2027-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti', day: 'Wednesday' },
  { date: '2027-04-15', name: 'Shri Ram Navami', day: 'Thursday' },
  { date: '2027-04-19', name: 'Shri Mahavir Jayanti', day: 'Monday' },
  { date: '2027-05-17', name: 'Bakri Id', day: 'Monday' },
  { date: '2027-06-16', name: 'Muharram', day: 'Wednesday' },
  { date: '2027-10-29', name: 'Diwali Laxmi Pujan', day: 'Friday', specialSession: 'Muhurat Trading' },
] as const;
export const NSE_BSE_2027_WEEKEND_HOLIDAYS = [
  { date: '2027-03-06', name: 'Mahashivratri', day: 'Saturday' },
  { date: '2027-05-01', name: 'Maharashtra Day', day: 'Saturday' },
  { date: '2027-08-15', name: 'Independence Day', day: 'Sunday' },
  { date: '2027-09-04', name: 'Ganesh Chaturthi', day: 'Saturday' },
  { date: '2027-10-02', name: 'Mahatma Gandhi Jayanti', day: 'Saturday' },
  { date: '2027-10-09', name: 'Dussehra', day: 'Saturday' },
  { date: '2027-10-30', name: 'Diwali-Balipratipada', day: 'Saturday' },
  { date: '2027-11-14', name: 'Prakash Gurpurb Sri Guru Nanak Dev', day: 'Sunday' },
  { date: '2027-12-25', name: 'Christmas', day: 'Saturday' },
] as const;
export const NSE_BSE_2027_SETTLEMENT_HOLIDAYS = [
  { date: '2027-02-19', name: 'Chhatrapati Shivaji Maharaj Jayanti' },
  { date: '2027-04-01', name: 'Annual Bank Closing' },
  { date: '2027-04-07', name: 'Gudhi Padwa' },
  { date: '2027-05-20', name: 'Buddha Purnima' },
] as const;
export const MCX_2027_FULL_DAY_HOLIDAYS = ['2027-01-26', '2027-03-26', '2027-10-29'] as const;
export const MCX_2027_SESSION_STATUS = {
  '2027-01-01': { morning: 'OPEN', evening: 'CLOSED' },
  '2027-01-26': { morning: 'CLOSED', evening: 'CLOSED' },
  '2027-03-10': { morning: 'CLOSED', evening: 'OPEN' },
  '2027-03-22': { morning: 'CLOSED', evening: 'OPEN' },
  '2027-03-26': { morning: 'CLOSED', evening: 'CLOSED' },
  '2027-04-14': { morning: 'CLOSED', evening: 'OPEN' },
  '2027-04-15': { morning: 'CLOSED', evening: 'OPEN' },
  '2027-04-19': { morning: 'CLOSED', evening: 'OPEN' },
  '2027-05-17': { morning: 'CLOSED', evening: 'OPEN' },
  '2027-06-16': { morning: 'CLOSED', evening: 'OPEN' },
  '2027-10-29': { morning: 'CLOSED', evening: 'SPECIAL_TIMING_UNANNOUNCED' },
} as const;
export const NSE_BSE_2027_MUHURAT_DATE = '2027-10-29';
export const NSE_BSE_2027_REGULAR_TRADING_DATES = ['2027-01-01'] as const;

export const SNIPPER_HOLIDAYS = new Set([
  '2026-01-26', '2026-03-03', '2026-03-26', '2026-03-31', '2026-04-03', '2026-04-14',
  '2026-05-01', '2026-05-28', '2026-06-26', '2026-09-14', '2026-10-02', '2026-10-20',
  '2026-11-10', '2026-11-24', '2026-12-25',
  ...NSE_BSE_2027_WEEKDAY_TRADING_HOLIDAYS.map((holiday) => holiday.date),
]);

export function isSnipperTradingDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
  const day = parsed.getUTCDay();
  return day !== 0 && day !== 6 && !SNIPPER_HOLIDAYS.has(date);
}

export function isNseBseSettlementHoliday(date: string) {
  return NSE_BSE_2027_SETTLEMENT_HOLIDAYS.some((holiday) => holiday.date === date);
}

export function isMcxFullDayHoliday(date: string) {
  return (MCX_2027_FULL_DAY_HOLIDAYS as readonly string[]).includes(date);
}

export function isNseBseMuhuratDate(date: string) {
  return date === NSE_BSE_2027_MUHURAT_DATE;
}

export function nextSnipperTradingDate(date: string) {
  const cursor = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(cursor.getTime())) throw new Error(`Invalid market date: ${date}`);
  for (let offset = 1; offset <= 370; offset++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const candidate = cursor.toISOString().slice(0, 10);
    if (isSnipperTradingDate(candidate)) return candidate;
  }
  throw new Error(`No trading session found after ${date}`);
}

/**
 * SNIPPER record inputs use the nearest 100-point fundflow level. The paired
 * option strikes stay exactly 100 points either side of that rounded level.
 */
export function snipperInputLevelsFromClose(close: number) {
  if (!Number.isFinite(close) || close <= 0) {
    throw new Error('Market close must be a positive finite number.');
  }
  const fundFlow = Math.floor(close / 100 + 0.5) * 100;
  return {
    fundFlow,
    ceStrike: fundFlow + 100,
    peStrike: fundFlow - 100,
  };
}

/** SNIPPER value is the arithmetic mean of the selected CE and PE premiums. */
export function snipperValueFromPremiums(cePremium: number, pePremium: number) {
  if (![cePremium, pePremium].every((value) => Number.isFinite(value) && value >= 0)) {
    throw new Error('CE and PE premiums must be finite non-negative numbers.');
  }
  return (cePremium + pePremium) / 2;
}

export function snipperForecastDate(asOfDate: string) {
  return isSnipperTradingDate(asOfDate) ? asOfDate : nextSnipperTradingDate(asOfDate);
}

export type SnipperSide = 'CE' | 'PE' | null;
export interface SnipperRecord {
  id: string;
  symbol: SymbolId;
  date: string;
  /** Session date represented by the saved prior-day OHLC inputs. */
  inputDate?: string;
  /** Verified calculation-contract expiry, which must cover the forecast session. */
  expiry?: string;
  /** Final cash-index close comes from the broker's current daily OHLC after CAS. */
  closeSource?: 'UPSTOX_DAILY_OHLC';
  /** Both option premiums come from completed Upstox candles on inputDate. */
  premiumSource?: 'UPSTOX_HISTORICAL_CANDLES';
  /** A forecast can be stored for a holiday even though no outcome candle exists. */
  sessionStatus?: 'trading' | 'holiday';
  high: number;
  low: number;
  close: number;
  fundFlow: number;
  ceStrike: number;
  peStrike: number;
  ce: number;
  pe: number;
  validationStatus?: ForecastValidationStatus;
  validationCheckedAt?: string;
  validationErrors?: string[];
  provenance?: ForecastProvenance;
  validationRevision?: number;
}

export const SNIPPER_SEED: SnipperRecord[] = [
  {
    "id": "BANKNIFTY:2026-12-01",
    "symbol": "BANKNIFTY",
    "date": "2026-12-01",
    "high": 64787.15,
    "low": 63478.75,
    "close": 64787.15,
    "fundFlow": 64800,
    "ceStrike": 64900,
    "peStrike": 64700,
    "ce": 966.15,
    "pe": 1365.4,
    "inputDate": "2026-11-30"
  },
  {
    "id": "NIFTY50:2026-12-01",
    "symbol": "NIFTY50",
    "date": "2026-12-01",
    "high": 26150.55,
    "low": 25729.65,
    "close": 26150.55,
    "fundFlow": 26150,
    "ceStrike": 26200,
    "peStrike": 26100,
    "ce": 41.85,
    "pe": 136.9,
    "inputDate": "2026-11-30"
  },
  {
    "id": "SENSEX:2026-12-01",
    "symbol": "SENSEX",
    "date": "2026-12-01",
    "high": 85021.02,
    "low": 83767,
    "close": 85021.02,
    "fundFlow": 85000,
    "ceStrike": 85100,
    "peStrike": 84900,
    "ce": 456,
    "pe": 580.05,
    "inputDate": "2026-11-30"
  },
  {
    "id": "BANKNIFTY:2026-12-02",
    "symbol": "BANKNIFTY",
    "date": "2026-12-02",
    "high": 64663,
    "low": 64015.15,
    "close": 64168.05,
    "fundFlow": 64200,
    "ceStrike": 64300,
    "peStrike": 64100,
    "ce": 1320.15,
    "pe": 948.15,
    "inputDate": "2026-12-01"
  },
  {
    "id": "NIFTY50:2026-12-02",
    "symbol": "NIFTY50",
    "date": "2026-12-02",
    "high": 26077.15,
    "low": 25864.35,
    "close": 25893.25,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 249.3,
    "pe": 142.45,
    "inputDate": "2026-12-01"
  },
  {
    "id": "SENSEX:2026-12-02",
    "symbol": "SENSEX",
    "date": "2026-12-02",
    "high": 84982.23,
    "low": 84231.87,
    "close": 84483.08,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 549.4,
    "pe": 308.05,
    "inputDate": "2026-12-01"
  },
  {
    "id": "BANKNIFTY:2026-12-03",
    "symbol": "BANKNIFTY",
    "date": "2026-12-03",
    "high": 64019.85,
    "low": 63239.25,
    "close": 63785.55,
    "fundFlow": 63800,
    "ceStrike": 63900,
    "peStrike": 63700,
    "ce": 1133.5,
    "pe": 1071.5,
    "inputDate": "2026-12-02"
  },
  {
    "id": "NIFTY50:2026-12-03",
    "symbol": "NIFTY50",
    "date": "2026-12-03",
    "high": 25813.85,
    "low": 25536.8,
    "close": 25670,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 174.25,
    "pe": 173,
    "inputDate": "2026-12-02"
  },
  {
    "id": "SENSEX:2026-12-03",
    "symbol": "SENSEX",
    "date": "2026-12-03",
    "high": 84122.1,
    "low": 83215.06,
    "close": 83630.69,
    "fundFlow": 83600,
    "ceStrike": 83700,
    "peStrike": 83500,
    "ce": 258.9,
    "pe": 337.35,
    "inputDate": "2026-12-02"
  },
  {
    "id": "BANKNIFTY:2026-12-04",
    "symbol": "BANKNIFTY",
    "date": "2026-12-04",
    "high": 64086.95,
    "low": 62923.95,
    "close": 63275.7,
    "fundFlow": 63300,
    "ceStrike": 63400,
    "peStrike": 63200,
    "ce": 1203.5,
    "pe": 950.55,
    "inputDate": "2026-12-03"
  },
  {
    "id": "NIFTY50:2026-12-04",
    "symbol": "NIFTY50",
    "date": "2026-12-04",
    "high": 25820,
    "low": 25480.75,
    "close": 25648.5,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 169.6,
    "pe": 124.45,
    "inputDate": "2026-12-03"
  },
  {
    "id": "SENSEX:2026-12-04",
    "symbol": "SENSEX",
    "date": "2026-12-04",
    "high": 84176.95,
    "low": 83001.21,
    "close": 83367.37,
    "fundFlow": 83400,
    "ceStrike": 83500,
    "peStrike": 83300,
    "ce": 833.7,
    "pe": 551.1,
    "inputDate": "2026-12-03"
  },
  {
    "id": "BANKNIFTY:2026-12-07",
    "symbol": "BANKNIFTY",
    "date": "2026-12-07",
    "high": 64379.7,
    "low": 62616,
    "close": 64118.75,
    "fundFlow": 64100,
    "ceStrike": 64200,
    "peStrike": 64000,
    "ce": 1294.8,
    "pe": 850.45,
    "inputDate": "2026-12-04"
  },
  {
    "id": "NIFTY50:2026-12-07",
    "symbol": "NIFTY50",
    "date": "2026-12-07",
    "high": 25802.65,
    "low": 25457.15,
    "close": 25698.9,
    "fundFlow": 25700,
    "ceStrike": 25750,
    "peStrike": 25650,
    "ce": 147.3,
    "pe": 89.7,
    "inputDate": "2026-12-04"
  },
  {
    "id": "SENSEX:2026-12-07",
    "symbol": "SENSEX",
    "date": "2026-12-07",
    "high": 84178.36,
    "low": 82962.25,
    "close": 83796.94,
    "fundFlow": 83800,
    "ceStrike": 83900,
    "peStrike": 83700,
    "ce": 728.2,
    "pe": 498.15,
    "inputDate": "2026-12-04"
  },
  {
    "id": "BANKNIFTY:2026-12-08",
    "symbol": "BANKNIFTY",
    "date": "2026-12-08",
    "high": 64277,
    "low": 63698.35,
    "close": 64265.6,
    "fundFlow": 64300,
    "ceStrike": 64400,
    "peStrike": 64200,
    "ce": 1064.2,
    "pe": 932.45,
    "inputDate": "2026-12-07"
  },
  {
    "id": "NIFTY50:2026-12-08",
    "symbol": "NIFTY50",
    "date": "2026-12-08",
    "high": 25921.2,
    "low": 25677,
    "close": 25921.2,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 58.5,
    "pe": 75.3,
    "inputDate": "2026-12-07"
  },
  {
    "id": "SENSEX:2026-12-08",
    "symbol": "SENSEX",
    "date": "2026-12-08",
    "high": 84505.04,
    "low": 83694.59,
    "close": 84478.13,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 425.7,
    "pe": 512.3,
    "inputDate": "2026-12-07"
  },
  {
    "id": "BANKNIFTY:2026-12-09",
    "symbol": "BANKNIFTY",
    "date": "2026-12-09",
    "high": 64708.75,
    "low": 64097.9,
    "close": 64155.65,
    "fundFlow": 64200,
    "ceStrike": 64300,
    "peStrike": 64100,
    "ce": 1165.2,
    "pe": 797.8,
    "inputDate": "2026-12-08"
  },
  {
    "id": "NIFTY50:2026-12-09",
    "symbol": "NIFTY50",
    "date": "2026-12-09",
    "high": 26142.05,
    "low": 25873.95,
    "close": 25935.35,
    "fundFlow": 25950,
    "ceStrike": 26000,
    "peStrike": 25900,
    "ce": 210.2,
    "pe": 139.3,
    "inputDate": "2026-12-08"
  },
  {
    "id": "SENSEX:2026-12-09",
    "symbol": "SENSEX",
    "date": "2026-12-09",
    "high": 85230.97,
    "low": 84325.91,
    "close": 84406.94,
    "fundFlow": 84400,
    "ceStrike": 84500,
    "peStrike": 84300,
    "ce": 575.5,
    "pe": 263.15,
    "inputDate": "2026-12-08"
  },
  {
    "id": "BANKNIFTY:2026-12-10",
    "symbol": "BANKNIFTY",
    "date": "2026-12-10",
    "high": 64570.75,
    "low": 63985.8,
    "close": 64295.95,
    "fundFlow": 64300,
    "ceStrike": 64400,
    "peStrike": 64200,
    "ce": 1057.05,
    "pe": 829.4,
    "inputDate": "2026-12-09"
  },
  {
    "id": "NIFTY50:2026-12-10",
    "symbol": "NIFTY50",
    "date": "2026-12-10",
    "high": 26041.85,
    "low": 25840.2,
    "close": 25963.35,
    "fundFlow": 25950,
    "ceStrike": 26000,
    "peStrike": 25900,
    "ce": 180.25,
    "pe": 141.85,
    "inputDate": "2026-12-09"
  },
  {
    "id": "SENSEX:2026-12-10",
    "symbol": "SENSEX",
    "date": "2026-12-10",
    "high": 84925.69,
    "low": 84222.16,
    "close": 84512.45,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 322.9,
    "pe": 253.5,
    "inputDate": "2026-12-09"
  },
  {
    "id": "BANKNIFTY:2026-12-11",
    "symbol": "BANKNIFTY",
    "date": "2026-12-11",
    "high": 64492.4,
    "low": 63833.45,
    "close": 63869.55,
    "fundFlow": 63900,
    "ceStrike": 64000,
    "peStrike": 63800,
    "ce": 1066.7,
    "pe": 750,
    "inputDate": "2026-12-10"
  },
  {
    "id": "NIFTY50:2026-12-11",
    "symbol": "NIFTY50",
    "date": "2026-12-11",
    "high": 26008.25,
    "low": 25704.4,
    "close": 25719.45,
    "fundFlow": 25700,
    "ceStrike": 25750,
    "peStrike": 25650,
    "ce": 170.35,
    "pe": 106.8,
    "inputDate": "2026-12-10"
  },
  {
    "id": "SENSEX:2026-12-11",
    "symbol": "SENSEX",
    "date": "2026-12-11",
    "high": 84804.73,
    "low": 83792.71,
    "close": 83839.77,
    "fundFlow": 83800,
    "ceStrike": 83900,
    "peStrike": 83700,
    "ce": 772.7,
    "pe": 536.25,
    "inputDate": "2026-12-10"
  },
  {
    "id": "BANKNIFTY:2026-12-14",
    "symbol": "BANKNIFTY",
    "date": "2026-12-14",
    "high": 64639.85,
    "low": 63439.95,
    "close": 64552.9,
    "fundFlow": 64600,
    "ceStrike": 64700,
    "peStrike": 64500,
    "ce": 996.95,
    "pe": 810.5,
    "inputDate": "2026-12-11"
  },
  {
    "id": "NIFTY50:2026-12-14",
    "symbol": "NIFTY50",
    "date": "2026-12-14",
    "high": 25953.9,
    "low": 25549.9,
    "close": 25921.8,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 140.5,
    "pe": 95,
    "inputDate": "2026-12-11"
  },
  {
    "id": "SENSEX:2026-12-14",
    "symbol": "SENSEX",
    "date": "2026-12-14",
    "high": 84708.39,
    "low": 83317.45,
    "close": 84605.19,
    "fundFlow": 84600,
    "ceStrike": 84700,
    "peStrike": 84500,
    "ce": 655.75,
    "pe": 555.8,
    "inputDate": "2026-12-11"
  },
  {
    "id": "BANKNIFTY:2026-12-15",
    "symbol": "BANKNIFTY",
    "date": "2026-12-15",
    "high": 64682.6,
    "low": 63899.45,
    "close": 64391.65,
    "fundFlow": 64400,
    "ceStrike": 64500,
    "peStrike": 64300,
    "ce": 852.3,
    "pe": 820.25,
    "inputDate": "2026-12-14"
  },
  {
    "id": "NIFTY50:2026-12-15",
    "symbol": "NIFTY50",
    "date": "2026-12-15",
    "high": 26046.4,
    "low": 25798.1,
    "close": 25931.5,
    "fundFlow": 25950,
    "ceStrike": 26000,
    "peStrike": 25900,
    "ce": 54.95,
    "pe": 105.45,
    "inputDate": "2026-12-14"
  },
  {
    "id": "SENSEX:2026-12-15",
    "symbol": "SENSEX",
    "date": "2026-12-15",
    "high": 84980.45,
    "low": 84098.32,
    "close": 84602.55,
    "fundFlow": 84600,
    "ceStrike": 84700,
    "peStrike": 84500,
    "ce": 419.2,
    "pe": 562.2,
    "inputDate": "2026-12-14"
  },
  {
    "id": "BANKNIFTY:2026-12-16",
    "symbol": "BANKNIFTY",
    "date": "2026-12-16",
    "high": 64843.45,
    "low": 63950.05,
    "close": 64081.75,
    "fundFlow": 64100,
    "ceStrike": 64200,
    "peStrike": 64000,
    "ce": 958.9,
    "pe": 596.05,
    "inputDate": "2026-12-15"
  },
  {
    "id": "NIFTY50:2026-12-16",
    "symbol": "NIFTY50",
    "date": "2026-12-16",
    "high": 26050.2,
    "low": 25815.25,
    "close": 25900.6,
    "fundFlow": 25900,
    "ceStrike": 25950,
    "peStrike": 25850,
    "ce": 214.6,
    "pe": 127.9,
    "inputDate": "2026-12-15"
  },
  {
    "id": "SENSEX:2026-12-16",
    "symbol": "SENSEX",
    "date": "2026-12-16",
    "high": 84984.44,
    "low": 84212.8,
    "close": 84459.91,
    "fundFlow": 84500,
    "ceStrike": 84600,
    "peStrike": 84400,
    "ce": 444.45,
    "pe": 301.55,
    "inputDate": "2026-12-15"
  },
  {
    "id": "BANKNIFTY:2026-12-17",
    "symbol": "BANKNIFTY",
    "date": "2026-12-17",
    "high": 64008.95,
    "low": 63070.8,
    "close": 63250.95,
    "fundFlow": 63300,
    "ceStrike": 63400,
    "peStrike": 63200,
    "ce": 868.2,
    "pe": 679.65,
    "inputDate": "2026-12-16"
  },
  {
    "id": "NIFTY50:2026-12-17",
    "symbol": "NIFTY50",
    "date": "2026-12-17",
    "high": 25880.4,
    "low": 25637,
    "close": 25666.7,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 179.75,
    "pe": 129.8,
    "inputDate": "2026-12-16"
  },
  {
    "id": "SENSEX:2026-12-17",
    "symbol": "SENSEX",
    "date": "2026-12-17",
    "high": 84334.64,
    "low": 83449.81,
    "close": 83537.32,
    "fundFlow": 83500,
    "ceStrike": 83600,
    "peStrike": 83400,
    "ce": 287,
    "pe": 188.85,
    "inputDate": "2026-12-16"
  },
  {
    "id": "BANKNIFTY:2026-12-18",
    "symbol": "BANKNIFTY",
    "date": "2026-12-18",
    "high": 63702.7,
    "low": 62860.15,
    "close": 63579.75,
    "fundFlow": 63600,
    "ceStrike": 63700,
    "peStrike": 63500,
    "ce": 769.5,
    "pe": 599.8,
    "inputDate": "2026-12-17"
  },
  {
    "id": "NIFTY50:2026-12-18",
    "symbol": "NIFTY50",
    "date": "2026-12-18",
    "high": 25679.65,
    "low": 25455.9,
    "close": 25660.25,
    "fundFlow": 25650,
    "ceStrike": 25700,
    "peStrike": 25600,
    "ce": 137.9,
    "pe": 110.1,
    "inputDate": "2026-12-17"
  },
  {
    "id": "SENSEX:2026-12-18",
    "symbol": "SENSEX",
    "date": "2026-12-18",
    "high": 83669.79,
    "low": 82946.72,
    "close": 83586.55,
    "fundFlow": 83600,
    "ceStrike": 83700,
    "peStrike": 83500,
    "ce": 661.2,
    "pe": 540.65,
    "inputDate": "2026-12-17"
  },
  {
    "id": "BANKNIFTY:2026-12-21",
    "symbol": "BANKNIFTY",
    "date": "2026-12-21",
    "high": 64037,
    "low": 63229,
    "close": 63909.6,
    "fundFlow": 63900,
    "ceStrike": 64000,
    "peStrike": 63800,
    "ce": 688.05,
    "pe": 500.35,
    "inputDate": "2026-12-18"
  },
  {
    "id": "NIFTY50:2026-12-21",
    "symbol": "NIFTY50",
    "date": "2026-12-21",
    "high": 25819.6,
    "low": 25543.3,
    "close": 25728.55,
    "fundFlow": 25750,
    "ceStrike": 25800,
    "peStrike": 25700,
    "ce": 114.45,
    "pe": 66.25,
    "inputDate": "2026-12-18"
  },
  {
    "id": "SENSEX:2026-12-21",
    "symbol": "SENSEX",
    "date": "2026-12-21",
    "high": 83987.3,
    "low": 83170.22,
    "close": 83654.4,
    "fundFlow": 83700,
    "ceStrike": 83800,
    "peStrike": 83600,
    "ce": 637.7,
    "pe": 378.8,
    "inputDate": "2026-12-18"
  },
  {
    "id": "BANKNIFTY:2026-12-22",
    "symbol": "BANKNIFTY",
    "date": "2026-12-22",
    "high": 63918.45,
    "low": 62876.5,
    "close": 62906.95,
    "fundFlow": 62900,
    "ceStrike": 63000,
    "peStrike": 62800,
    "ce": 605.35,
    "pe": 472.15,
    "inputDate": "2026-12-21"
  },
  {
    "id": "NIFTY50:2026-12-22",
    "symbol": "NIFTY50",
    "date": "2026-12-22",
    "high": 25761.15,
    "low": 25532.85,
    "close": 25562.55,
    "fundFlow": 25550,
    "ceStrike": 25600,
    "peStrike": 25500,
    "ce": 65.7,
    "pe": 43.95,
    "inputDate": "2026-12-21"
  },
  {
    "id": "SENSEX:2026-12-22",
    "symbol": "SENSEX",
    "date": "2026-12-22",
    "high": 83802.17,
    "low": 83109.14,
    "close": 83277.82,
    "fundFlow": 83300,
    "ceStrike": 83400,
    "peStrike": 83200,
    "ce": 386.85,
    "pe": 398.9,
    "inputDate": "2026-12-21"
  },
  {
    "id": "BANKNIFTY:2026-12-23",
    "symbol": "BANKNIFTY",
    "date": "2026-12-23",
    "high": 63053.55,
    "low": 61822.9,
    "close": 62739,
    "fundFlow": 62700,
    "ceStrike": 62800,
    "peStrike": 62600,
    "ce": 544.25,
    "pe": 385.35,
    "inputDate": "2026-12-22"
  },
  {
    "id": "NIFTY50:2026-12-23",
    "symbol": "NIFTY50",
    "date": "2026-12-23",
    "high": 25609.55,
    "low": 25247.85,
    "close": 25465.2,
    "fundFlow": 25450,
    "ceStrike": 25500,
    "peStrike": 25400,
    "ce": 148.9,
    "pe": 108.95,
    "inputDate": "2026-12-22"
  },
  {
    "id": "SENSEX:2026-12-23",
    "symbol": "SENSEX",
    "date": "2026-12-23",
    "high": 83375.72,
    "low": 82152.71,
    "close": 82831.56,
    "fundFlow": 82800,
    "ceStrike": 82900,
    "peStrike": 82700,
    "ce": 351,
    "pe": 246.95,
    "inputDate": "2026-12-22"
  },
  {
    "id": "BANKNIFTY:2026-12-24",
    "symbol": "BANKNIFTY",
    "date": "2026-12-24",
    "high": 63028,
    "low": 62251.2,
    "close": 62990.5,
    "fundFlow": 63000,
    "ceStrike": 63100,
    "peStrike": 62900,
    "ce": 349.65,
    "pe": 396.35,
    "inputDate": "2026-12-23"
  },
  {
    "id": "NIFTY50:2026-12-24",
    "symbol": "NIFTY50",
    "date": "2026-12-24",
    "inputDate": "2026-12-23",
    "high": 25526,
    "low": 25312,
    "close": 25526,
    "fundFlow": 25500,
    "ceStrike": 25600,
    "peStrike": 25400,
    "ce": 87,
    "pe": 89
  },
  {
    "id": "SENSEX:2026-12-24",
    "symbol": "SENSEX",
    "date": "2026-12-24",
    "high": 83070.55,
    "low": 82347.31,
    "close": 82965.33,
    "fundFlow": 83000,
    "ceStrike": 83100,
    "peStrike": 82900,
    "ce": 179.45,
    "pe": 208.55,
    "inputDate": "2026-12-23"
  },
  {
    "id": "BANKNIFTY:2026-12-28",
    "symbol": "BANKNIFTY",
    "date": "2026-12-28",
    "inputDate": "2026-12-24",
    "high": 63235.45,
    "low": 62666,
    "close": 62977.1,
    "fundFlow": 63000,
    "ceStrike": 63100,
    "peStrike": 62900,
    "ce": 280.05,
    "pe": 290.25
  },
  {
    "id": "NIFTY50:2026-12-28",
    "symbol": "NIFTY50",
    "date": "2026-12-28",
    "inputDate": "2026-12-24",
    "high": 25496.25,
    "low": 25253,
    "close": 25280.4,
    "fundFlow": 25300,
    "ceStrike": 25400,
    "peStrike": 25200,
    "ce": 56.4,
    "pe": 72.55
  },
  {
    "id": "SENSEX:2026-12-28",
    "symbol": "SENSEX",
    "date": "2026-12-28",
    "inputDate": "2026-12-24",
    "high": 82998.66,
    "low": 82102.55,
    "close": 82179.2,
    "fundFlow": 82200,
    "ceStrike": 82300,
    "peStrike": 82100,
    "ce": 465,
    "pe": 483.05
  },
  {
    "id": "BANKNIFTY:2026-12-29",
    "symbol": "BANKNIFTY",
    "date": "2026-12-29",
    "inputDate": "2026-12-28",
    "high": 63404.55,
    "low": 62438.3,
    "close": 63391.75,
    "fundFlow": 63400,
    "ceStrike": 63500,
    "peStrike": 63300,
    "ce": 146.7,
    "pe": 214.25
  },
  {
    "id": "NIFTY50:2026-12-29",
    "symbol": "NIFTY50",
    "date": "2026-12-29",
    "inputDate": "2026-12-28",
    "high": 25390.65,
    "low": 25163.55,
    "close": 25390.65,
    "fundFlow": 25400,
    "ceStrike": 25500,
    "peStrike": 25300,
    "ce": 22.8,
    "pe": 43
  },
  {
    "id": "SENSEX:2026-12-29",
    "symbol": "SENSEX",
    "date": "2026-12-29",
    "inputDate": "2026-12-28",
    "high": 82570.64,
    "low": 81864.4,
    "close": 82519.08,
    "fundFlow": 82500,
    "ceStrike": 82600,
    "peStrike": 82400,
    "ce": 399.55,
    "pe": 323.5
  }
];

export const SNIPPER_FORMULA_STORAGE_KEY = 'niftydesk.snipper.formula.v2';
export const SNIPPER_FORMULA_EVENT = 'niftydesk.snipper.formula-updated';

export type SnipperFormulaId = 'snipper_2611' | 'classic_pivot' | 'hybrid_2611' | 'original_2611';
export const DEFAULT_SNIPPER_FORMULA: SnipperFormulaId = 'snipper_2611';

export const SNIPPER_FORMULAS: Record<
  SnipperFormulaId,
  { id: SnipperFormulaId; label: string; shortLabel: string; formulaText: string; centerLabel: string }
> = {
  snipper_2611: {
    id: 'snipper_2611',
    label: 'SNIPPER 26.11% (Fundflow ± SNIPPER)',
    shortLabel: 'SNIPPER 26.11%',
    formulaText: 'H1 = FF + SNIPPER · L1 = FF − SNIPPER · 26.11 value = SNIPPER×26.11÷100 · H2/L2 = FF ± 26.11 value',
    centerLabel: 'FF',
  },
  classic_pivot: {
    id: 'classic_pivot',
    label: 'Classic Pivot (R1/R2 · S1/S2)',
    shortLabel: 'Classic Pivot',
    formulaText: 'P = (H+L+C)/3 · H2 = 2P−L · H1 = P+(H−L) · L2 = 2P−H · L1 = P−(H−L)',
    centerLabel: 'Pivot',
  },
  hybrid_2611: {
    id: 'hybrid_2611',
    label: 'Hybrid 26.11% (Range + SNIPPER)',
    shortLabel: 'Hybrid 26.11%',
    formulaText: 'Outer = (Range+SNIPPER)×26.11% · Inner H2/L2 = Outer÷2 around Fundflow',
    centerLabel: 'FF',
  },
  original_2611: {
    id: 'original_2611',
    label: 'Original 26.11% Sheet',
    shortLabel: 'Original 26.11%',
    formulaText: 'H2/L2 = FF ± (SNIPPER×26.11%) · H1/L1 = FF ± (SNIPPER + Range×13.055%)',
    centerLabel: 'FF',
  },
};

export function isSnipperFormulaId(value: unknown): value is SnipperFormulaId {
  return value === 'snipper_2611' || value === 'classic_pivot' || value === 'hybrid_2611' || value === 'original_2611';
}

export function readSnipperFormula(): SnipperFormulaId {
  if (typeof window === 'undefined') return DEFAULT_SNIPPER_FORMULA;
  try {
    const raw = window.localStorage.getItem(SNIPPER_FORMULA_STORAGE_KEY);
    return isSnipperFormulaId(raw) ? raw : DEFAULT_SNIPPER_FORMULA;
  } catch {
    return DEFAULT_SNIPPER_FORMULA;
  }
}

export function saveSnipperFormula(formula: SnipperFormulaId) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SNIPPER_FORMULA_STORAGE_KEY, formula);
  } catch {
    // ignore quota errors
  }
  window.dispatchEvent(new CustomEvent(SNIPPER_FORMULA_EVENT, { detail: formula }));
}

export function deriveSnipperRecord(
  r: SnipperRecord,
  factor = SNIPPER_FACTOR,
  formula: SnipperFormulaId = DEFAULT_SNIPPER_FORMULA
) {
  const diff = r.high - r.low;
  const sniper = snipperValueFromPremiums(r.ce, r.pe);
  const rangeFactor = (diff * factor) / 100;
  let sniperFactor = (sniper * factor) / 100;
  let outerFactor = sniper;
  let center = r.fundFlow;
  let high1 = r.fundFlow + outerFactor;
  let low1 = r.fundFlow - outerFactor;
  let high2 = r.fundFlow + sniperFactor;
  let low2 = r.fundFlow - sniperFactor;

  if (formula === 'classic_pivot') {
    center = (r.high + r.low + r.close) / 3;
    high2 = 2 * center - r.low;
    high1 = center + diff;
    low2 = 2 * center - r.high;
    low1 = center - diff;
    outerFactor = diff;
  } else if (formula === 'hybrid_2611') {
    center = r.fundFlow;
    outerFactor = ((diff + sniper) * factor) / 100;
    sniperFactor = outerFactor * 0.5;
    high2 = center + sniperFactor;
    low2 = center - sniperFactor;
    high1 = center + outerFactor;
    low1 = center - outerFactor;
  } else if (formula === 'original_2611') {
    outerFactor = sniper + rangeFactor / 2;
    high1 = center + outerFactor;
    low1 = center - outerFactor;
  } else {
    high1 = center + sniper;
    low1 = center - sniper;
    high2 = center + sniperFactor;
    low2 = center - sniperFactor;
  }

  const belowCE = r.ce < sniper;
  const belowPE = r.pe < sniper;
  const potential: SnipperSide = belowCE !== belowPE ? (belowCE ? 'PE' : 'CE') : null;
  const premiumImbalance = (r.ce + r.pe) > 0 ? Math.abs(r.ce - r.pe) / (r.ce + r.pe) : 0;
  const premiumEdge = Math.abs(r.ce - r.pe);
  const centerLabel = SNIPPER_FORMULAS[formula].centerLabel;
  return {
    diff,
    sniper,
    rangeFactor,
    sniperFactor,
    outerFactor,
    premiumImbalance,
    premiumEdge,
    center,
    centerLabel,
    formula,
    high1,
    low1,
    high2,
    low2,
    potential,
    belowCE,
    belowPE,
  };
}

export interface SnipperLevelBacktest {
  matchedSessions: number;
  signalDays: number;
  noEntry: number;
  target1: number;
  target2: number;
  stopped: number;
  ambiguous: number;
  noExit: number;
  holidaySessions: number;
  pendingSessions: number;
  missingSessions: number;
  trades: SnipperLevelTrade[];
  netPoints: number;
  openPoints: number;
  fromDate?: string;
  toDate?: string;
}

export interface SnipperLevelTrade {
  date: string;
  bias: Exclude<SnipperSide, null>;
  trigger: number;
  entry: number | null;
  target1: number;
  target2: number;
  stop: number;
  exit: number | null;
  points: number | null;
  outcome: 'no-entry' | 'target-1' | 'target-2' | 'stop' | 'ambiguous' | 'open';
}

export interface SnipperBacktestSettings {
  factor?: number;
  minPremiumImbalance?: number;
  fromDate?: string;
  toDate?: string;
}

/** Tests a fundflow-break entry against saved next-session OHLC, matched by inputDate.
 * Both stop and target touched on the same daily candle are counted as ambiguous.
 */
export function backtestSnipperLevels(
  records: SnipperRecord[],
  asOfDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()),
  settings: SnipperBacktestSettings = {}
): SnipperLevelBacktest {
  const outcomeByDate = new Map<string, Pick<SnipperRecord, 'high' | 'low' | 'close'>>();
  for (const record of records) {
    if (record.inputDate) outcomeByDate.set(record.inputDate, record);
  }
  const result: SnipperLevelBacktest = {
    matchedSessions: 0,
    signalDays: 0,
    noEntry: 0,
    target1: 0,
    target2: 0,
    stopped: 0,
    ambiguous: 0,
    noExit: 0,
    holidaySessions: 0,
    pendingSessions: 0,
    missingSessions: 0,
    trades: [],
    netPoints: 0,
    openPoints: 0,
    fromDate: settings.fromDate,
    toDate: settings.toDate,
  };

  for (const record of records) {
    if ((settings.fromDate && record.date < settings.fromDate) || (settings.toDate && record.date > settings.toDate)) continue;
    const levels = deriveSnipperRecord(record, settings.factor ?? SNIPPER_FACTOR);
    const candle = outcomeByDate.get(record.date);
    if (!candle) {
      if (record.sessionStatus === 'holiday' || !isSnipperTradingDate(record.date)) result.holidaySessions++;
      else if (record.date >= asOfDate) result.pendingSessions++;
      else result.missingSessions++;
      continue;
    }
    result.matchedSessions++;
    if (!levels.potential || levels.premiumImbalance < (settings.minPremiumImbalance ?? 0)) continue;
    result.signalDays++;

    const isCall = levels.potential === 'CE';
    const target1 = isCall ? levels.high2 : levels.low2;
    const target2 = isCall ? levels.high1 : levels.low1;
    const stop = isCall ? levels.low2 : levels.high2;
    const entryHit = isCall ? candle.high >= record.fundFlow : candle.low <= record.fundFlow;
    if (!entryHit) {
      result.noEntry++;
      result.trades.push({ date: record.date, bias: levels.potential, trigger: record.fundFlow, entry: null, target1, target2, stop, exit: null, points: null, outcome: 'no-entry' });
      continue;
    }
    const target1Hit = isCall ? candle.high >= target1 : candle.low <= target1;
    const target2Hit = isCall ? candle.high >= target2 : candle.low <= target2;
    const stopHit = isCall ? candle.low <= stop : candle.high >= stop;

    let outcome: SnipperLevelTrade['outcome'];
    let exit: number | null = null;
    let points: number | null = null;
    if (stopHit && (target1Hit || target2Hit)) {
      result.ambiguous++;
      outcome = 'ambiguous';
    } else if (stopHit) {
      result.stopped++;
      outcome = 'stop';
      exit = stop;
      points = isCall ? stop - record.fundFlow : record.fundFlow - stop;
    } else if (target2Hit) {
      result.target2++;
      outcome = 'target-2';
      exit = target2;
      points = isCall ? target2 - record.fundFlow : record.fundFlow - target2;
    } else if (target1Hit) {
      result.target1++;
      outcome = 'target-1';
      exit = target1;
      points = isCall ? target1 - record.fundFlow : record.fundFlow - target1;
    } else {
      result.noExit++;
      outcome = 'open';
      exit = candle.close;
      points = isCall ? candle.close - record.fundFlow : record.fundFlow - candle.close;
    }
    if (points !== null && outcome !== 'ambiguous') {
      if (outcome === 'open') result.openPoints += points;
      else result.netPoints += points;
    }
    result.trades.push({ date: record.date, bias: levels.potential, trigger: record.fundFlow, entry: record.fundFlow, target1, target2, stop, exit, points, outcome });
  }
  result.netPoints = Number(result.netPoints.toFixed(2));
  result.openPoints = Number(result.openPoints.toFixed(2));
  return result;
}

/** Compares a small, fixed grid on early sessions and reports later sessions separately. */
export function compareSnipperSettings(records: SnipperRecord[]) {
  const outcomeDates = new Set(records.filter((record) => record.inputDate).map((record) => record.inputDate!));
  const matchedDates = [...new Set(records.filter((record) => outcomeDates.has(record.date)).map((record) => record.date))].sort();
  if (matchedDates.length < 6) return [];
  const splitIndex = Math.floor(matchedDates.length * 2 / 3);
  const trainThrough = matchedDates[splitIndex - 1];
  const holdoutFrom = matchedDates[splitIndex];
  const factors = [20, 23, SNIPPER_FACTOR, 29, 32];
  const tilts = [0, 0.1, 0.2, 0.3];
  return factors.flatMap((factor) => tilts.map((minPremiumImbalance) => {
    const train = backtestSnipperLevels(records, undefined, { factor, minPremiumImbalance, toDate: trainThrough });
    const holdout = backtestSnipperLevels(records, undefined, { factor, minPremiumImbalance, fromDate: holdoutFrom });
    return { factor, minPremiumImbalance, trainPoints: train.netPoints, holdoutPoints: holdout.netPoints, trainTrades: train.target1 + train.target2 + train.stopped, holdoutTrades: holdout.target1 + holdout.target2 + holdout.stopped, holdoutAmbiguous: holdout.ambiguous, splitDate: holdoutFrom };
  }));
}

export function squareTradeLevels(entry: number) {
  if (!Number.isFinite(entry) || entry <= 0) return null;
  const root = Math.floor(Math.sqrt(entry));
  const exactSquare = root * root === entry;
  const lowerRoot = exactSquare ? root - 1 : root;
  const nextRoot = root + 1;
  return {
    target1: nextRoot * nextRoot,
    target2: (nextRoot + 1) * (nextRoot + 1),
    stop1: lowerRoot * lowerRoot,
    stop2: Math.max(0, lowerRoot - 1) ** 2,
  };
}

export function evaluateSquareTrail(entry: number, current: number, peak: number) {
  const levels = squareTradeLevels(entry);
  if (!levels) return null;
  const target1Reached = peak >= levels.target1;
  const target2Reached = current >= levels.target2;
  const trailingStop = target1Reached ? entry : levels.stop1;
  const stopped = !target2Reached && current <= trailingStop;
  return {
    ...levels,
    trailingStop,
    target1Reached,
    target2Reached,
    stopped,
    status: target2Reached ? 'target2' as const : stopped ? 'stopped' as const : target1Reached ? 'trailing' as const : 'active' as const,
  };
}

export function readSnipperRecords(): SnipperRecord[] {
  const seeds = SNIPPER_SEED.filter((record) => isSnipperTradingDate(record.date));
  if (typeof window === 'undefined') return seeds;
  try {
    const raw = window.localStorage.getItem(SNIPPER_STORAGE_KEY);
    if (raw === null) return seeds;
    const parsed = JSON.parse(raw) as SnipperRecord[];
    if (!Array.isArray(parsed)) return seeds;
    const stored = parsed.filter((record) => isSnipperTradingDate(record.date)).map((r) => ({ ...r, symbol: r.symbol ?? 'NIFTY50' }));
    const storedIds = new Set(stored.map((record) => record.id));
    return [...stored, ...seeds.filter((record) => !storedIds.has(record.id))];
  } catch {
    return seeds;
  }
}
