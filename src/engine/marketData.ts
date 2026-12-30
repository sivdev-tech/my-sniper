export type MarketDataClassification = 'LIVE_BROKER' | 'HISTORICAL_BROKER' | 'DELAYED_INDEX' | 'ESTIMATED_OPTION' | 'SIMULATED' | 'STALE' | 'UNAVAILABLE';

export function classifyMarketDataSource(source: unknown, stale = false): MarketDataClassification {
  if (stale) return 'STALE';
  switch (String(source ?? '').toLowerCase()) {
    case 'upstox_live': return 'LIVE_BROKER';
    case 'historical':
    case 'historical_broker': return 'HISTORICAL_BROKER';
    case 'yahoo_live':
    case 'delayed_index': return 'DELAYED_INDEX';
    case 'spot_delta_sim':
    case 'estimated_option':
    case 'modelled_from_spot': return 'ESTIMATED_OPTION';
    case 'fixture':
    case 'simulated': return 'SIMULATED';
    default: return 'UNAVAILABLE';
  }
}

export function isBrokerPaperDataEligible(source: unknown, quoteFresh: boolean): boolean {
  return String(source ?? '').toLowerCase() === 'upstox_live' && quoteFresh;
}
