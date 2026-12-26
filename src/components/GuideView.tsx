import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  FlaskConical,
  Layers,
  Lock,
  Maximize2,
  Search,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { SIGNAL_GUIDE_ITEMS, type GuideCategory } from '../data/signalGuide';

interface GuideViewProps {
  onNavigateTab: (tab: 'terminal' | 'algo' | 'backtest' | 'snipper') => void;
}

interface VisualGuideCard {
  id: string;
  title: string;
  titleTe: string;
  badge: string;
  src: string;
  alt: string;
  caption: string;
  captionTe: string;
  fallbackLabel: string;
}

const VISUAL_GUIDE_CARDS: VisualGuideCard[] = [
  {
    id: 'snipper-levels',
    title: 'SNIPPER Level Ladder',
    titleTe: 'స్నిప్పర్ లెవెల్స్ మ్యాప్',
    badge: 'Levels',
    src: '/src/assets/images/guide_snipper_levels_1798246579362.jpg',
    alt: 'Diagram illustrating SNIPPER upside targets, Fundflow pivot, and downside support levels',
    caption:
      'Formula order from top to bottom: H1 = outer upside target, H2 = inner breakout trigger, Pivot / FF = center Fundflow strike, L2 = inner breakdown trigger, L1 = outer downside support.',
    captionTe:
      'సూత్ర క్రమం (పై నుండి కిందికి): H1 = పై టార్గెట్, H2 = బ్రేక్‌అవుట్ ఎంట్రీ, Pivot/FF = మధ్య ఫండ్‌ఫ్లో స్థాయి, L2 = బ్రేక్‌డౌన్ ఎంట్రీ, L1 = కింది సపోర్ట్.',
    fallbackLabel: 'H1 → H2 → Pivot / FF → L2 → L1',
  },
  {
    id: 'traps',
    title: 'Bull & Bear Liquidity Traps',
    titleTe: 'బుల్ & బేర్ ట్రాప్స్',
    badge: 'Price Action',
    src: '/src/assets/images/guide_bull_bear_traps_1798246579894.jpg',
    alt: 'Educational chart diagram showing Bull Trap sweep above resistance and Bear Trap sweep below support',
    caption:
      'B-TRAP marks a false breakout wick above resistance/PDH that closes back inside — often signaling a reversal to the downside (PE). S-TRAP marks a false sweep below support/PDL that closes back above — often signaling upside reversal (CE).',
    captionTe:
      'B-TRAP: రెసిస్టెన్స్ పైన ఫేక్ బ్రేక్‌అవుట్ విక్ తర్వాత కింద క్లోజ్ అయితే PE వైపు రివర్సల్ అవకాశం. S-TRAP: సపోర్ట్ కింద ఫేక్ స్వీప్ తర్వాత పైన క్లోజ్ అయితే CE వైపు రివర్సల్ అవకాశం.',
    fallbackLabel: 'B-TRAP (Short Sweep) · S-TRAP (Long Sweep)',
  },
  {
    id: 'oi-sentiment',
    title: 'Option Chain OI % Bias',
    titleTe: 'OI శాతం మార్కెట్ దిశ',
    badge: 'Option Chain',
    src: '/src/assets/images/guide_oi_sentiment_1798246580815.jpg',
    alt: 'Diagram comparing Put Open Interest support versus Call Open Interest resistance',
    caption:
      'Heavy Put OI writing (≥ 55% of total OI) acts as a floor and supports a Call-side (bullish) move. Heavy Call OI writing (≥ 55%) acts as a ceiling and supports a Put-side (bearish) move. Between 45%–55% indicates a balanced range.',
    captionTe:
      'Put OI ≥ 55% ఉంటే పుట్ రైటర్ల సపోర్ట్ బలంగా ఉంటుంది → Call (CE) వైపు మొగ్గు. Call OI ≥ 55% ఉంటే కాల్ రైటర్ల రెసిస్టెన్స్ బలంగా ఉంటుంది → Put (PE) వైపు మొగ్గు.',
    fallbackLabel: 'Put OI ≥ 55% → Call Bias · Call OI ≥ 55% → Put Bias',
  },
  {
    id: 'algo-workflow',
    title: 'Paper → Live Algo Safety Loop',
    titleTe: 'పేపర్ నుండి లైవ్ సురక్షిత విధానం',
    badge: 'Workflow',
    src: '/src/assets/images/guide_algo_workflow_1798246580349.jpg',
    alt: 'Workflow diagram showing Backtest, Paper Trading validation, Daily Profit Lock, and Live confirmation',
    caption:
      'Validate entries in Backtest, watch live execution in Paper mode for 10 trading sessions with Daily Profit Lock and Max Loss enabled, and switch to Live only after confirming consistent results.',
    captionTe:
      'ముందు Backtest చేసి, కనీసం 10 సెషన్లు Paper మోడ్‌లో లాభం లాక్ & గరిష్ట నష్టం రూల్స్‌తో పరిశీలించండి. ఫలితాలు స్థిరంగా ఉన్నప్పుడే Live మోడ్‌కు మారండి.',
    fallbackLabel: 'Backtest → 10-Day Paper Test → Profit Lock → Live',
  },
];

function GuideDiagramImage({ card }: { card: VisualGuideCard }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="flex h-48 w-full flex-col items-center justify-center rounded-xl border border-[#DDE0E6] bg-gradient-to-br from-[#F3F7FF] via-white to-[#EBFCF7] px-4 text-center">
        <Layers className="mb-2 h-7 w-7 text-[#008B68]" />
        <div className="text-xs font-semibold text-[#1E2233]">{card.title}</div>
        <div className="mt-1 font-mono text-[11px] text-[#667085]">{card.fallbackLabel}</div>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#E6E9EF] bg-[#F8F9FB]">
      <img
        src={card.src}
        alt={card.alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="h-52 w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
      />
    </div>
  );
}

export function GuideView({ onNavigateTab }: GuideViewProps) {
  const [cat, setCat] = useState<'all' | GuideCategory>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SIGNAL_GUIDE_ITEMS.filter((item) => {
      if (cat !== 'all' && item.category !== cat) return false;
      if (!q) return true;
      return (
        item.tag.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.meaningEn.toLowerCase().includes(q) ||
        item.meaningTe.toLowerCase().includes(q)
      );
    });
  }, [cat, query]);

  const steps: Array<{
    step: string;
    title: string;
    te: string;
    desc: string;
    action?: { label: string; tab: 'terminal' | 'algo' | 'backtest' | 'snipper' };
  }> = [
    {
      step: '1',
      title: 'Connect Upstox (Morning)',
      te: 'ఉదయం Upstox కనెక్ట్ చేయండి',
      desc: 'Open SNIPPER tab and connect your daily Upstox session for live option prices, OI percentages, and execution readiness.',
      action: { label: 'Open SNIPPER', tab: 'snipper' },
    },
    {
      step: '2',
      title: 'Use Multi-Pane & Option Chain',
      te: 'మల్టీ-చార్ట్ & ఆప్షన్ చైన్ వాడండి',
      desc: 'Pick 1, 2, 3, or 4 charts from the Layout dropdown in Terminal. Click any pane to highlight it, then click a CE/PE strike to load that contract right inside that pane.',
      action: { label: 'Open Terminal', tab: 'terminal' },
    },
    {
      step: '3',
      title: 'Read Traps & OI % Bias',
      te: 'ట్రాప్స్ & OI శాతం చూడండి',
      desc: 'Toggle Traps to spot B-TRAP / S-TRAP liquidity sweeps directly on candles, and check the Call vs Put OI % banner at the top of Option Chain.',
    },
    {
      step: '4',
      title: 'Backtest Before Trading',
      te: 'ట్రేడింగ్ ముందు Backtest చేయండి',
      desc: 'Run Backtest or "Run Past Test" in Algo Desk to verify win rate %, profit factor, and drawdown before trusting a setup.',
      action: { label: 'Open Backtest', tab: 'backtest' },
    },
    {
      step: '5',
      title: '10-Day Paper Mode Test',
      te: '10 రోజుల Paper మోడ్ పరీక్ష',
      desc: 'Keep the top header switch highlighted on emerald PAPER mode while watching Daily Profit Lock and Max Loss across 10 live market sessions.',
      action: { label: 'Open Algo Desk', tab: 'algo' },
    },
    {
      step: '6',
      title: 'Switch to Live (With Confirmation)',
      te: 'కన్ఫర్మ్ చేసి Live మోడ్‌కు మారండి',
      desc: 'Flip the top global switch to LIVE only after consistent paper results. Real order mode always requires an explicit confirmation step.',
    },
  ];

  return (
    <div className="w-full space-y-6 nd-reveal">
      {/* Hero Header */}
      <section className="rounded-2xl border border-[#E6E9EF] bg-white px-6 py-6 nd-hero-mesh flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008B68] mb-1.5">
            <BookOpen className="w-4 h-4" />
            Visual Trading Playbook · English + తెలుగు
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1E2233]">
            How to Master NiftyDesk
          </h1>
          <p className="mt-1.5 text-sm text-[#5A6272] leading-relaxed">
            Clear visual diagrams for SNIPPER levels, Bull/Bear liquidity traps, Option Chain OI % directional bias, multi-pane terminal shortcuts, and safe paper-to-live algo discipline.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigateTab('snipper')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-[#1E2233] bg-white border border-[#DDE0E6] hover:bg-[#F8F9FB] rounded-lg cursor-pointer shadow-xs"
          >
            Open SNIPPER
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('terminal')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#00B386] hover:bg-[#009E76] rounded-lg cursor-pointer shadow-xs"
          >
            Go to Terminal
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </section>

      {/* Terminal Quick Shortcuts Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="flex items-start gap-3 rounded-xl border border-[#E6E9EF] bg-white px-4 py-3.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EBFCF7] text-[#008B68]">
            <Layers className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-[#1E2233]">Layout Dropdown (1 / 2 / 3 / 4)</div>
            <p className="mt-0.5 text-[11px] text-[#667085]">
              Click any chart pane first, then click an Option Chain strike to plot it in that exact pane.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-xl border border-[#E6E9EF] bg-white px-4 py-3.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#4338CA]">
            <Eye className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-[#1E2233]">
              Plain Mode <kbd className="ml-1 rounded border border-[#CBD5E1] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px]">E</kbd>
            </div>
            <p className="mt-0.5 text-[11px] text-[#667085]">
              One-click eye toggle hides every indicator, level, trap, and drawing for pure candlestick reading.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-xl border border-[#E6E9EF] bg-white px-4 py-3.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FFF7ED] text-[#C2410C]">
            <Maximize2 className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-[#1E2233]">
              Fullscreen <kbd className="ml-1 rounded border border-[#CBD5E1] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[10px]">F</kbd>
            </div>
            <p className="mt-0.5 text-[11px] text-[#667085]">
              Press <span className="font-mono font-semibold">F</span> anywhere in Terminal to expand full screen. Press <span className="font-mono font-semibold">Esc</span> to exit.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 rounded-xl border border-[#E6E9EF] bg-white px-4 py-3.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FEF2F0] text-[#C94126]">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div>
            <div className="text-xs font-semibold text-[#1E2233]">Liquidity Traps (B-TRAP / S-TRAP)</div>
            <p className="mt-0.5 text-[11px] text-[#667085]">
              Automatically marks false breakouts and breakdowns in Signals and on all chart panes.
            </p>
          </div>
        </div>
      </section>

      {/* Visual Diagram Gallery */}
      <section className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#1E2233]">
              Visual Concept Diagrams (చిత్రాలతో సులభంగా అర్థం చేసుకోండి)
            </h2>
            <p className="text-xs text-[#667085]">
              Study the four core concepts used across NiftyDesk before taking a single trade.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {VISUAL_GUIDE_CARDS.map((card) => (
            <article
              key={card.id}
              className="group nd-card-lift flex flex-col gap-3 rounded-2xl border border-[#E6E9EF] bg-white p-4"
            >
              <GuideDiagramImage card={card} />
              <div className="space-y-1.5 flex-1 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#008B68]">
                    {card.badge}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-[#1E2233]">{card.title}</h3>
                <div className="text-[11px] font-medium text-[#047857]">{card.titleTe}</div>
                <p className="mt-1 text-xs leading-relaxed text-[#475467]">{card.caption}</p>
                <p className="mt-auto rounded-lg border border-[#E2F3EA] bg-[#F8FCF9] px-3 py-2 text-[11px] leading-relaxed text-[#065F46]">
                  {card.captionTe}
                </p>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 6-Step Workflow */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {steps.map((s) => (
          <div
            key={s.step}
            className="nd-card-lift bg-white border border-[#E6E9EF] rounded-xl p-4 flex flex-col justify-between gap-3"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-[#EBFCF7] text-[#008B68] text-xs font-bold flex items-center justify-center shrink-0">
                  {s.step}
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-[#1E2233]">{s.title}</h2>
                  <p className="text-[11px] text-[#008B68] font-medium">{s.te}</p>
                </div>
              </div>
              <p className="mt-2.5 text-xs text-[#475467] leading-relaxed">{s.desc}</p>
            </div>
            {s.action && (
              <button
                type="button"
                onClick={() => onNavigateTab(s.action!.tab)}
                className="w-fit inline-flex items-center gap-1 text-xs font-semibold text-[#4F46E5] hover:underline cursor-pointer"
              >
                {s.action.label} <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </section>

      {/* Core Concept Deep Dives */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E6E9EF] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#4F46E5]">
            <FlaskConical className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">What is Backtest? (బ్యాక్‌టెస్ట్ అంటే ఏమిటి?)</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Backtesting replays a strategy on <b>past real market candles</b> to show how many times it won, lost, and how much net P&amp;L it would have produced after brokerage and slippage.
          </p>
          <p className="text-xs text-[#047857] leading-relaxed">
            గత మార్కెట్ డేటాపై స్ట్రాటజీని పరీక్షించి, నిజమైన డబ్బు పెట్టే ముందే అది ఎంత % సక్సెస్ ఇస్తుందో తెలుసుకోవడం.
          </p>
        </div>

        <div className="bg-white border border-[#E6E9EF] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#C94126]">
            <ShieldAlert className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">Stop-Loss Hunting Protection</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Markets often poke past key levels to trigger tight stop-losses (a <b>B-TRAP</b> or <b>S-TRAP</b>) before reversing sharply. Pair <b>Candle-Close Confirm</b> + <b>SL Buffer</b> in Algo Desk to filter out wick fakeouts.
          </p>
          <p className="text-xs text-[#047857] leading-relaxed">
            చిన్న విక్‌తో స్టాప్-లాస్ హిట్ అయి తర్వాత టార్గెట్‌కు వెళ్లడాన్ని తగ్గించడానికి: క్యాండిల్ క్లోజ్ కన్ఫర్మేషన్ + SL బఫర్ వాడండి.
          </p>
        </div>

        <div className="bg-white border border-[#E6E9EF] rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-[#008B68]">
            <Lock className="w-4 h-4" />
            <h3 className="text-sm font-semibold text-[#1E2233]">Daily Profit Lock &amp; Max Loss</h3>
          </div>
          <p className="text-xs text-[#475467] leading-relaxed">
            Set <b>Daily Profit Lock</b> (e.g. ₹2,000) and <b>Max Daily Loss</b>. Once either threshold hits, the algo locks new entries for the rest of the day to protect gains from overtrading.
          </p>
          <p className="text-xs text-[#047857] leading-relaxed">
            రోజుకు నిర్ణయించిన లాభం లేదా నష్టం తాకగానే ఆటోమేటిక్‌గా ట్రేడింగ్ లాక్ అవుతుంది. దీనివల్ల ఓవర్-ట్రేడింగ్ జరగదు.
          </p>
        </div>
      </section>

      {/* Full Searchable Signal Dictionary */}
      <section className="bg-white border border-[#E6E9EF] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#ECEDF0] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#1E2233]">
              Signal &amp; Chart Label Dictionary (సిగ్నల్ అర్థాలు)
            </h2>
            <p className="text-xs text-[#667085]">
              Clear meanings for every tag you see on the Terminal chart including ENG+, ENG-, M-STR, OR, OB, SN, POC, and VIX.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#7C7E8C] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ENG+, Hammer, తెలుగు…"
                className="pl-8 pr-3 py-1.5 text-xs bg-[#F8F9FB] border border-[#DDE0E6] rounded-lg focus:outline-none focus:border-[#00B386] w-56"
              />
            </div>
            <div className="flex items-center p-0.5 bg-[#F8F9FB] border border-[#ECEDF0] rounded-lg text-xs">
              {([
                { id: 'all', label: 'All' },
                { id: 'candle', label: 'Candles' },
                { id: 'strategy', label: 'Strategies' },
                { id: 'level', label: 'Levels' },
                { id: 'indicator', label: 'Indicators' },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCat(tab.id)}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    cat === tab.id ? 'bg-white text-[#008B68] shadow-xs' : 'text-[#667085] hover:text-[#1E2233]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-[#F0F1F4]">
          {filtered.map((item) => (
            <div key={item.tag} className="px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-3 hover:bg-[#FAFBFD]">
              <div className="lg:col-span-3 flex items-start gap-2.5">
                <span
                  className={`px-2 py-1 rounded font-mono text-xs font-bold shrink-0 ${
                    item.bias === 'CE'
                      ? 'bg-[#D1FAE5] text-[#047857]'
                      : item.bias === 'PE'
                      ? 'bg-[#FEE2E2] text-[#B91C1C]'
                      : item.bias === 'Level'
                      ? 'bg-[#E0E7FF] text-[#4338CA]'
                      : 'bg-[#F3F4F6] text-[#475467]'
                  }`}
                >
                  {item.tag}
                </span>
                <div>
                  <div className="text-sm font-semibold text-[#1E2233]">{item.title}</div>
                  <div className="text-[11px] font-medium text-[#7C7E8C] flex items-center gap-1 mt-0.5">
                    {item.bias === 'CE' ? (
                      <>
                        <TrendingUp className="w-3 h-3 text-[#047857]" /> Bullish → Call (CE)
                      </>
                    ) : item.bias === 'PE' ? (
                      <>
                        <TrendingUp className="w-3 h-3 text-[#B91C1C] rotate-180" /> Bearish → Put (PE)
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-[#667085]" /> {item.bias}
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="lg:col-span-4 space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7C7E8C]">English</div>
                <p className="text-xs text-[#344054] leading-relaxed">{item.meaningEn}</p>
                <p className="text-[11px] text-[#4F46E5] font-medium">{item.actionEn}</p>
              </div>
              <div className="lg:col-span-5 space-y-1 bg-[#F8FCF9] rounded-lg px-3.5 py-2 border border-[#E2F3EA]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#047857]">తెలుగు</div>
                <p className="text-xs text-[#1E2233] leading-relaxed">{item.meaningTe}</p>
                <p className="text-[11px] text-[#047857] font-medium">{item.actionTe}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
