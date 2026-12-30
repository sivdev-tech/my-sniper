import { isSnipperTradingDate, nextSnipperTradingDate } from './snipper';

const IST_OFFSET_SECONDS = 5.5 * 3600;
const OPEN_MINUTES = 9 * 60 + 15;
const CASH_CLOSE_MINUTES = 15 * 60 + 30;
const CAS_ORDER_END_MINUTES = 15 * 60 + 40;
const DERIVATIVES_CLOSE_MINUTES = 15 * 60 + 45;

export function istSessionTime(now: Date) {
  const local = new Date(now.getTime() + IST_OFFSET_SECONDS * 1000);
  return {
    date: local.toISOString().slice(0, 10),
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

/** The expiring index contract stops at 15:30; auto selection then moves on. */
export function earliestTradableOptionDate(now: Date): string {
  const { date, minutes } = istSessionTime(now);
  return isSnipperTradingDate(date) && minutes >= CASH_CLOSE_MINUTES
    ? nextSnipperTradingDate(date)
    : date;
}

/** Before today's CAS is finalized, refresh the forecast built from yesterday. */
export function snipperForecastTargetDate(now: Date): string {
  const { date, minutes } = istSessionTime(now);
  return isSnipperTradingDate(date) && minutes < 15 * 60 + 50
    ? date : nextSnipperTradingDate(date);
}

export function nseMarketPhase(now: Date, optionExpiry?: string) {
  const { date, minutes } = istSessionTime(now);
  if (!isSnipperTradingDate(date) || minutes < OPEN_MINUTES) {
    return { cash: 'closed' as const, indexOptionsOpen: false };
  }
  const expiringToday = optionExpiry === date;
  return {
    cash: minutes < CASH_CLOSE_MINUTES ? 'continuous' as const
      : minutes < CAS_ORDER_END_MINUTES ? 'cas' as const
      : minutes < DERIVATIVES_CLOSE_MINUTES ? 'matching' as const
      : 'closed' as const,
    indexOptionsOpen: minutes < (expiringToday ? CASH_CLOSE_MINUTES : DERIVATIVES_CLOSE_MINUTES),
  };
}
