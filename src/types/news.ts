export type NewsSentiment = 'bullish' | 'bearish' | 'neutral';

export type NewsVerdict =
  | 'Strong Bullish'
  | 'Mild Bullish'
  | 'Neutral / Mixed'
  | 'Mild Bearish'
  | 'Strong Bearish';

export type NewsCategory =
  | 'Indices'
  | 'Global & US'
  | 'FII / DII'
  | 'RBI & Rates'
  | 'Commodities'
  | 'Banking'
  | 'Earnings'
  | 'Policy & Geopolitics';

export interface NewsArticle {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  feedName: string;
  publishedAt: string;
  publishedMs: number;
  sentiment: NewsSentiment;
  score: number; // -10 to +10
  confidence: number; // 0 to 100
  category: NewsCategory;
  matchedSignals: string[];
}

export interface NewsSourceSummary {
  feedName: string;
  status: 'ok' | 'error';
  total: number;
  bullish: number;
  bearish: number;
  neutral: number;
  netScore: number; // -100 to +100
  verdict: NewsVerdict;
  error?: string;
}

export interface NewsCategorySummary {
  category: NewsCategory;
  total: number;
  bullish: number;
  bearish: number;
  neutral: number;
  netScore: number;
}

export interface NewsSentimentResponse {
  updatedAt: string;
  cached: boolean;
  totalArticles: number;
  activeSources: number;
  totalSources: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  bullishPct: number;
  bearishPct: number;
  neutralPct: number;
  netScore: number; // weighted -100 to +100
  verdict: NewsVerdict;
  expectation: string;
  confirmationNote: string;
  agreeingSources: number;
  agreeingDirection: NewsSentiment;
  sources: NewsSourceSummary[];
  categories: NewsCategorySummary[];
  topBullish: NewsArticle[];
  topBearish: NewsArticle[];
  articles: NewsArticle[];
}
