import { createHash } from 'node:crypto';
import type {
  NewsArticle,
  NewsCategory,
  NewsCategorySummary,
  NewsSentiment,
  NewsSentimentResponse,
  NewsSourceSummary,
  NewsVerdict,
} from './src/types/news';

interface FeedDefinition {
  name: string;
  url: string;
  maxItems: number;
  weight: number;
}

const NEWS_FEEDS: FeedDefinition[] = [
  {
    name: 'ET Markets',
    url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
    maxItems: 25,
    weight: 1.2,
  },
  {
    name: 'Business Standard',
    url: 'https://www.business-standard.com/rss/markets-106.rss',
    maxItems: 22,
    weight: 1.15,
  },
  {
    name: 'LiveMint',
    url: 'https://www.livemint.com/rss/markets',
    maxItems: 22,
    weight: 1.15,
  },
  {
    name: 'CNBC-TV18',
    url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml',
    maxItems: 25,
    weight: 1.15,
  },
  {
    name: 'Google · India Markets',
    url: 'https://news.google.com/rss/search?q=NIFTY+OR+Sensex+OR+RBI+OR+BankNifty+OR+FII+DII+when:2d&hl=en-IN&gl=IN&ceid=IN:en',
    maxItems: 25,
    weight: 1.0,
  },
  {
    name: 'Google · Global Macro',
    url: 'https://news.google.com/rss/search?q=crude+oil+OR+Federal+Reserve+OR+Wall+Street+OR+gold+price+OR+USD+INR+when:2d&hl=en-IN&gl=IN&ceid=IN:en',
    maxItems: 20,
    weight: 0.95,
  },
];

interface WeightedPhrase {
  pattern: RegExp;
  label: string;
  score: number;
}

// Financial phrase lexicon tuned for Indian equity indices & macro catalysts.
// Longer / multi-word phrases are evaluated first so negations & reversals win.
const SENTIMENT_RULES: WeightedPhrase[] = [
  // Strong Bullish
  { pattern: /\brecord high(s)?\b/i, label: 'record high', score: 3.2 },
  { pattern: /\ball[- ]time high\b/i, label: 'all-time high', score: 3.4 },
  { pattern: /\b(strong|sharp|massive)\s+(rally|buying|rebound|bounce|recovery|inflow)/i, label: 'strong rally', score: 3.0 },
  { pattern: /\brate cut(s)?\b/i, label: 'rate cut', score: 2.6 },
  { pattern: /\b(fii|fpi)\s+(buy|buying|inflow|net buyer)/i, label: 'FII buying', score: 2.7 },
  { pattern: /\b(dii)\s+(buy|buying|inflow|net buyer)/i, label: 'DII buying', score: 2.0 },
  { pattern: /\b(beats?|topped|surpassed)\s+(estimates?|expectations?|street|forecast)/i, label: 'beats estimates', score: 2.6 },
  { pattern: /\b(bullish breakout|breakout above|golden cross)\b/i, label: 'breakout', score: 2.5 },
  { pattern: /\b(crude|oil)\s+(falls?|drops?|slips?|eases?|cools?|slides?|declines?)/i, label: 'crude cools', score: 2.1 },
  { pattern: /\b(cuts?|trims?|erases?|pares?)\s+losses\b/i, label: 'pares losses', score: 2.2 },
  { pattern: /\b(ceasefire|peace deal|trade deal|tariff relief)\b/i, label: 'de-escalation', score: 2.8 },
  { pattern: /\b(stimulus|liquidity boost|gdp growth beats|strong gdp)\b/i, label: 'growth boost', score: 2.5 },
  { pattern: /\b(upgrades?|buy rating|target raised|raises? target)\b/i, label: 'upgrade', score: 2.3 },

  // Strong Bearish
  { pattern: /\b(no|rule(s|d) out|unlikely|delays?)\s+rate cut/i, label: 'no rate cut', score: -2.6 },
  { pattern: /\b(market|sensex|nifty|stocks?)\s+(crash|plunge|tumble|tank|bloodbath|meltdown)/i, label: 'market plunge', score: -3.4 },
  { pattern: /\b(heavy|sharp|massive|relentless)\s+(sell[- ]?off|selling|outflow|fall|drop|slump)/i, label: 'heavy sell-off', score: -3.1 },
  { pattern: /\b(fii|fpi)\s+(sell|selling|outflow|dump|net seller|exits?)/i, label: 'FII selling', score: -2.8 },
  { pattern: /\brate hike(s)?\b/i, label: 'rate hike', score: -2.7 },
  { pattern: /\b(crude|oil)\s+(surges?|jumps?|spikes?|soars?|rallies?|hits? high)/i, label: 'crude surges', score: -2.3 },
  { pattern: /\b(misses?|below|disappoints?)\s+(estimates?|expectations?|street|forecast)/i, label: 'misses estimates', score: -2.6 },
  { pattern: /\b(erases?|wipes? out|gives? up|pares?)\s+(all\s+)?gains\b/i, label: 'erases gains', score: -2.6 },
  { pattern: /\b(52[- ]week low|record low|all[- ]time low|multi[- ]month low)\b/i, label: 'new low', score: -2.6 },
  { pattern: /\b(downgrades?|sell rating|target cut|cuts? target|slashed? target)\b/i, label: 'downgrade', score: -2.4 },
  { pattern: /\b(recession|stagflation|default|war escalat|geopolitical tension|missile|sanctions?|tariff hike|trade war)\b/i, label: 'macro risk', score: -2.8 },
  { pattern: /\b(rupee\s+(hits?\s+low|weakens?|slides?|falls?|plunges?))\b/i, label: 'rupee weakness', score: -1.8 },

  // Moderate Bullish words
  { pattern: /\b(surges?|soars?|zooms?|jumps?|rallies?|rally)\b/i, label: 'rally', score: 2.0 },
  { pattern: /\b(gains?|advances?|climbs?|rebounds?|recovers?|recovery|bounces?|uptick|upside|bullish|optimis|upbeat|dovish|stronger)\b/i, label: 'bullish move', score: 1.5 },
  { pattern: /\b(rises?|rise|higher|green|positive|outperform|buoyant|accumulat|expansion|profit rises|revenue rises|net profit up)\b/i, label: 'positive', score: 1.3 },
  { pattern: /\b(dividend|buyback|bonus issue|order win|contract win|expansion plan|inflows?)\b/i, label: 'corporate boost', score: 1.6 },
  { pattern: /\b(inflation\s+(eases?|cools?|drops?|falls?|moderates?))\b/i, label: 'inflation cools', score: 2.0 },
  { pattern: /\b(rupee\s+(rises?|gains?|strengthens?|recovers?))\b/i, label: 'rupee strengthens', score: 1.4 },

  // Moderate Bearish words
  { pattern: /\b(plunges?|tumbles?|crashes?|slumps?|tanks?|sinks?|sell[- ]?off|rout)\b/i, label: 'sharp fall', score: -2.1 },
  { pattern: /\b(falls?|drops?|slides?|slips?|declines?|tumbles?|sheds?|loses?|loss|losses|bearish|weak|weaker|hawkish|pressure|drag)\b/i, label: 'bearish move', score: -1.5 },
  { pattern: /\b(lower|red|negative|cautious|volatile|volatility|concern|fear|risk|slowdown|outflows?|deficit|debt|fraud|penalty|probe|ban|litigation)\b/i, label: 'caution / risk', score: -1.25 },
  { pattern: /\b(inflation\s+(rises?|jumps?|spikes?|hot|higher))\b/i, label: 'inflation spike', score: -2.1 },
  { pattern: /\b(profit falls?|profit drops?|revenue falls?|net loss|margin pressure|layoffs?)\b/i, label: 'weak earnings', score: -2.0 },
  { pattern: /\b(gap[- ]down|lower circuit|breakdown)\b/i, label: 'breakdown', score: -2.2 },
];

const CATEGORY_RULES: Array<{ category: NewsCategory; pattern: RegExp }> = [
  { category: 'FII / DII', pattern: /\b(fii|fpi|dii|foreign institutional|domestic institutional|inflows?|outflows?)\b/i },
  { category: 'RBI & Rates', pattern: /\b(rbi|reserve bank|repo rate|mpc|monetary policy|inflation|cpi|wpi|fed|fomc|powell|interest rate|yield|bond)\b/i },
  { category: 'Commodities', pattern: /\b(crude|brent|wti|oil|gold|silver|copper|commodity|commodities|natural gas|opec)\b/i },
  { category: 'Banking', pattern: /\b(banknifty|bank nifty|hdfc|icici|sbi|axis bank|kotak|indusind|psu bank|nbfc|credit growth|lending)\b/i },
  { category: 'Global & US', pattern: /\b(wall street|dow jones|nasdaq|s&p|us market|asian market|nikkei|hang seng|gift nifty|china|europe|dollar index|usd\/inr|rupee)\b/i },
  { category: 'Earnings', pattern: /\b(q1|q2|q3|q4|earnings|results|net profit|revenue|ebitda|margin|guidance|dividend|buyback)\b/i },
  { category: 'Policy & Geopolitics', pattern: /\b(budget|tariff|sebi|government|ministry|tax|gst|war|sanction|election|geopolit|trump|trade deal|ceasefire)\b/i },
  { category: 'Indices', pattern: /\b(nifty|sensex|dalal street|bse|nse|midcap|smallcap|equity|stock market|markets?)\b/i },
];

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeHttpUrl(raw: string): string {
  const cleaned = decodeHtmlEntities(raw).trim();
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return '';
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? m[1] : '';
}

function normalizeFingerprint(title: string): string {
  return title
    .toLowerCase()
    .replace(/\b(the|a|an|in|on|at|to|for|of|with|by|from|as|and|or|is|are|be|says|amid|after|ahead|over|into)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 7)
    .join(' ');
}

function classifyCategory(text: string): NewsCategory {
  for (const rule of CATEGORY_RULES) {
    if (rule.pattern.test(text)) return rule.category;
  }
  return 'Indices';
}

function scoreArticleSentiment(title: string, summary: string): {
  sentiment: NewsSentiment;
  score: number;
  confidence: number;
  matchedSignals: string[];
} {
  // Title carries heavier weight than description text
  const titleText = title;
  const bodyText = summary.slice(0, 260);
  let total = 0;
  let hits = 0;
  const matchedSignals: string[] = [];
  const seenLabels = new Set<string>();

  for (const rule of SENTIMENT_RULES) {
    const titleHit = rule.pattern.test(titleText);
    const bodyHit = !titleHit && rule.pattern.test(bodyText);
    if (!titleHit && !bodyHit) continue;
    // Skip overlapping generic label once a stronger specific phrase matched
    if (seenLabels.has(rule.label)) continue;
    seenLabels.add(rule.label);
    const contrib = titleHit ? rule.score * 1.15 : rule.score * 0.55;
    total += contrib;
    hits += 1;
    if (matchedSignals.length < 4) matchedSignals.push(rule.label);
  }

  // Clamp into -10..+10 range
  const score = Math.max(-10, Math.min(10, Math.round(total * 10) / 10));
  const sentiment: NewsSentiment = score >= 0.9 ? 'bullish' : score <= -0.9 ? 'bearish' : 'neutral';
  const confidence =
    sentiment === 'neutral'
      ? Math.max(25, Math.min(55, 35 + hits * 6))
      : Math.max(48, Math.min(96, Math.round(48 + Math.abs(score) * 7.5 + Math.min(hits, 3) * 4)));

  return { sentiment, score, confidence, matchedSignals };
}

function verdictFromScore(netScore: number): NewsVerdict {
  if (netScore >= 28) return 'Strong Bullish';
  if (netScore >= 10) return 'Mild Bullish';
  if (netScore <= -28) return 'Strong Bearish';
  if (netScore <= -10) return 'Mild Bearish';
  return 'Neutral / Mixed';
}

function parseFeedItems(xml: string, feed: FeedDefinition): NewsArticle[] {
  const matches = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  const now = Date.now();
  const out: NewsArticle[] = [];

  for (const block of matches.slice(0, feed.maxItems)) {
    const rawTitle = stripTags(extractTag(block, 'title'));
    if (!rawTitle || rawTitle.length < 12) continue;

    // Google News titles often end with " - Source Name"
    let source = feed.name;
    let title = rawTitle;
    const gSource = stripTags(extractTag(block, 'source'));
    if (gSource) {
      source = gSource;
      if (title.endsWith(` - ${gSource}`)) {
        title = title.slice(0, -(` - ${gSource}`).length).trim();
      }
    }

    const rawDesc = stripTags(extractTag(block, 'description'));
    const summary =
      rawDesc && rawDesc.toLowerCase() !== title.toLowerCase() && !rawDesc.startsWith('http')
        ? rawDesc.slice(0, 220)
        : '';

    const link = sanitizeHttpUrl(extractTag(block, 'link'));
    if (!link) continue;

    const rawDate = stripTags(extractTag(block, 'pubDate'));
    const parsedMs = rawDate ? Date.parse(rawDate) : NaN;
    const publishedMs = Number.isFinite(parsedMs) ? Math.min(parsedMs, now) : now;
    const publishedAt = new Date(publishedMs).toISOString();

    const combined = `${title} ${summary}`;
    const category = classifyCategory(combined);
    const { sentiment, score, confidence, matchedSignals } = scoreArticleSentiment(title, summary);

    const hash = createHash('sha1').update(`${feed.name}|${link}|${title}`).digest('hex').slice(0, 16);
    const id = `${feed.name}:${hash}`;
    out.push({
      id,
      title,
      summary,
      link,
      source,
      feedName: feed.name,
      publishedAt,
      publishedMs,
      sentiment,
      score,
      confidence,
      category,
      matchedSignals,
    });
  }

  return out;
}

function buildExpectation(
  verdict: NewsVerdict,
  bullishPct: number,
  bearishPct: number,
  agreeingSources: number,
  totalActive: number,
  topBullish: NewsArticle[],
  topBearish: NewsArticle[]
): { expectation: string; confirmationNote: string } {
  const bullLead = topBullish[0]?.matchedSignals[0] ?? 'positive momentum';
  const bearLead = topBearish[0]?.matchedSignals[0] ?? 'selling pressure';

  if (verdict === 'Strong Bullish') {
    return {
      expectation: `Bullish headlines dominate (${bullishPct}% bullish vs ${bearishPct}% bearish across ${agreeingSources}/${totalActive} sources). Expect dip-buying interest and upside follow-through on NIFTY & SENSEX if price holds above key support.`,
      confirmationNote: `Confirm trend only when 5m candles break above Today's High or SNIPPER upside level with Put OI building. News alone is not an entry trigger.`,
    };
  }
  if (verdict === 'Mild Bullish') {
    return {
      expectation: `Sentiment leans mildly bullish (${bullishPct}% bullish vs ${bearishPct}% bearish), led by ${bullLead}. Expect cautious upward drift with intraday pullbacks rather than a one-way rally.`,
      confirmationNote: `Look for CE strength above VWAP / resistance flip before confirming long bias. Keep watch on counter-risks like ${bearLead}.`,
    };
  }
  if (verdict === 'Strong Bearish') {
    return {
      expectation: `Bearish headlines dominate (${bearishPct}% bearish vs ${bullishPct}% bullish across ${agreeingSources}/${totalActive} sources). Expect sell-on-rise pressure, wider volatility, and downside tests if support cracks.`,
      confirmationNote: `Confirm breakdown only when candles close below Today's Low or SNIPPER downside level with Call OI building. Avoid blind chasing on stretched red bars.`,
    };
  }
  if (verdict === 'Mild Bearish') {
    return {
      expectation: `Sentiment leans mildly bearish (${bearishPct}% bearish vs ${bullishPct}% bullish), pressured by ${bearLead}. Expect choppy bounces that face resistance on higher levels.`,
      confirmationNote: `Confirm PE setups only near failed highs or liquidity traps (B-TRAP) aligned with your Terminal levels.`,
    };
  }
  return {
    expectation: `News flow is mixed and balanced (${bullishPct}% bullish vs ${bearishPct}% bearish). Expect range-bound, two-sided price action where technical levels matter more than headlines.`,
    confirmationNote: `Wait for a clean breakout outside Previous Day / Today's High-Low range before trusting any directional move.`,
  };
}

let newsCache: { expiresAt: number; payload: NewsSentimentResponse } | null = null;
const NEWS_CACHE_TTL_MS = 5 * 60 * 1000;

export async function fetchMarketNewsSentiment(forceRefresh = false): Promise<NewsSentimentResponse> {
  if (!forceRefresh && newsCache && newsCache.expiresAt > Date.now()) {
    return { ...newsCache.payload, cached: true };
  }

  const results = await Promise.all(
    NEWS_FEEDS.map(async (feed) => {
      try {
        const resp = await fetch(feed.url, {
          signal: AbortSignal.timeout(6000),
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; NiftyDesk/1.0)',
            Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
          },
        });
        if (!resp.ok) {
          return { feed, status: 'error' as const, items: [] as NewsArticle[], error: `HTTP ${resp.status}` };
        }
        const xml = await resp.text();
        const items = parseFeedItems(xml, feed);
        return { feed, status: 'ok' as const, items };
      } catch (err) {
        return {
          feed,
          status: 'error' as const,
          items: [] as NewsArticle[],
          error: err instanceof Error ? err.message : 'Feed timeout',
        };
      }
    })
  );

  // Deduplicate headlines across feeds while keeping freshest/strongest copy
  const seenFingerprints = new Set<string>();
  const seenIds = new Set<string>();
  const allArticles: NewsArticle[] = [];
  const sourceWeightMap = new Map(NEWS_FEEDS.map((f) => [f.name, f.weight]));

  const sources: NewsSourceSummary[] = results.map((res) => {
    const uniqueForFeed: NewsArticle[] = [];
    for (const item of res.items) {
      if (seenIds.has(item.id)) continue;
      const fp = normalizeFingerprint(item.title);
      if (fp.length >= 8 && seenFingerprints.has(fp)) continue;
      if (fp.length >= 8) seenFingerprints.add(fp);
      seenIds.add(item.id);
      uniqueForFeed.push(item);
      allArticles.push(item);
    }

    const bullish = res.items.filter((i) => i.sentiment === 'bullish').length;
    const bearish = res.items.filter((i) => i.sentiment === 'bearish').length;
    const neutral = res.items.filter((i) => i.sentiment === 'neutral').length;
    const total = res.items.length;
    const rawNet = total > 0 ? Math.round(((bullish - bearish) / total) * 100) : 0;

    return {
      feedName: res.feed.name,
      status: res.status,
      total: uniqueForFeed.length > 0 ? uniqueForFeed.length : total,
      bullish,
      bearish,
      neutral,
      netScore: rawNet,
      verdict: verdictFromScore(rawNet),
      error: res.error,
    };
  });

  // Sort newest first
  allArticles.sort((a, b) => b.publishedMs - a.publishedMs);

  const now = Date.now();
  let weightedSum = 0;
  let weightedAbs = 0;

  for (const a of allArticles) {
    const ageHours = Math.max(0, (now - a.publishedMs) / 3_600_000);
    const recency = ageHours <= 6 ? 1.5 : ageHours <= 24 ? 1.2 : 0.85;
    const sWeight = sourceWeightMap.get(a.feedName) ?? 1;
    const w = recency * sWeight;
    weightedSum += a.score * w;
    weightedAbs += Math.max(1.5, Math.abs(a.score)) * w;
  }

  const bullishCount = allArticles.filter((a) => a.sentiment === 'bullish').length;
  const bearishCount = allArticles.filter((a) => a.sentiment === 'bearish').length;
  const neutralCount = allArticles.filter((a) => a.sentiment === 'neutral').length;
  const totalArticles = allArticles.length;

  const bullishPct = totalArticles > 0 ? Math.round((bullishCount / totalArticles) * 100) : 0;
  const bearishPct = totalArticles > 0 ? Math.round((bearishCount / totalArticles) * 100) : 0;
  const neutralPct = Math.max(0, 100 - bullishPct - bearishPct);

  // Blend weighted lexicon score with simple bullish-vs-bearish count ratio
  const lexiconNet = weightedAbs > 0 ? (weightedSum / weightedAbs) * 100 : 0;
  const countNet = totalArticles > 0 ? ((bullishCount - bearishCount) / totalArticles) * 100 : 0;
  const netScore = Math.max(-100, Math.min(100, Math.round(lexiconNet * 0.65 + countNet * 0.35)));
  const verdict = verdictFromScore(netScore);

  const activeSources = sources.filter((s) => s.status === 'ok' && s.total > 0).length;
  const agreeingDirection: NewsSentiment =
    netScore >= 10 ? 'bullish' : netScore <= -10 ? 'bearish' : 'neutral';
  const agreeingSources = sources.filter((s) => {
    if (s.status !== 'ok' || s.total === 0) return false;
    if (agreeingDirection === 'bullish') return s.netScore > 0;
    if (agreeingDirection === 'bearish') return s.netScore < 0;
    return Math.abs(s.netScore) <= 10;
  }).length;

  // Per-category summary
  const catMap = new Map<NewsCategory, { total: number; bullish: number; bearish: number; neutral: number }>();
  for (const a of allArticles) {
    const cur = catMap.get(a.category) ?? { total: 0, bullish: 0, bearish: 0, neutral: 0 };
    cur.total += 1;
    cur[a.sentiment] += 1;
    catMap.set(a.category, cur);
  }
  const categories: NewsCategorySummary[] = Array.from(catMap.entries())
    .map(([category, v]) => ({
      category,
      ...v,
      netScore: v.total > 0 ? Math.round(((v.bullish - v.bearish) / v.total) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const topBullish = [...allArticles]
    .filter((a) => a.sentiment === 'bullish')
    .sort((a, b) => b.score - a.score || b.publishedMs - a.publishedMs)
    .slice(0, 4);
  const topBearish = [...allArticles]
    .filter((a) => a.sentiment === 'bearish')
    .sort((a, b) => a.score - b.score || b.publishedMs - a.publishedMs)
    .slice(0, 4);

  const { expectation, confirmationNote } = buildExpectation(
    verdict,
    bullishPct,
    bearishPct,
    agreeingSources,
    Math.max(1, activeSources),
    topBullish,
    topBearish
  );

  const payload: NewsSentimentResponse = {
    updatedAt: new Date().toISOString(),
    cached: false,
    totalArticles,
    activeSources,
    totalSources: NEWS_FEEDS.length,
    bullishCount,
    bearishCount,
    neutralCount,
    bullishPct,
    bearishPct,
    neutralPct,
    netScore,
    verdict,
    expectation,
    confirmationNote,
    agreeingSources,
    agreeingDirection,
    sources,
    categories,
    topBullish,
    topBearish,
    articles: allArticles,
  };

  newsCache = { expiresAt: Date.now() + NEWS_CACHE_TTL_MS, payload };
  return payload;
}
