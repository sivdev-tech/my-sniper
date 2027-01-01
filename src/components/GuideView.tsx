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
import {
  FUNDFLOW_OPPOSITE_FORMULA_ID,
  FUNDFLOW_OPPOSITE_STRATEGY_ID,
  FUNDFLOW_OPPOSITE_TOLERANCE,
} from '../engine/strategyDisplay';

interface GuideViewProps {
  onNavigateTab: (tab: 'terminal' | 'algo' | 'backtest' | 'snipper') => void;
}

function SnipperLadderDiagram() {
  const levels = [
    { label: 'H1', desc: 'Outer Upside Target', y: 26, color: 'var(--nd-accent)', dash: '' },
    { label: 'H2', desc: 'Inner Breakout Level', y: 58, color: 'var(--nd-accent)', dash: '4 3' },
    { label: 'FF', desc: 'Fund Flow Strike (Center)', y: 90, color: 'var(--nd-amber)', dash: '' },
    { label: 'L2', desc: 'Inner Breakdown Level', y: 122, color: 'var(--nd-danger)', dash: '4 3' },
    { label: 'L1', desc: 'Outer Downside Support', y: 154, color: 'var(--nd-danger)', dash: '' },
  ];
  return (
    <svg viewBox="0 0 320 180" className="h-44 w-full rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]" role="img" aria-label="Exact SNIPPER level order from top to bottom: H1, H2, Fund Flow FF, L2, L1">
      <line x1="28" x2="28" y1="20" y2="160" stroke="var(--nd-border-strong)" strokeWidth="1.5" />
      {levels.map((lvl) => (
        <g key={lvl.label}>
          <line x1="42" x2="210" y1={lvl.y} y2={lvl.y} stroke={lvl.color} strokeWidth={lvl.label === 'FF' ? 2.2 : 1.5} strokeDasharray={lvl.dash} />
          <circle cx="28" cy={lvl.y} r="4" fill={lvl.color} />
          <text x="218" y={lvl.y + 4} fontSize="11" fontWeight="700" fill={lvl.color} fontFamily="var(--font-mono)">{lvl.label}</text>
          <text x="242" y={lvl.y + 3.5} fontSize="9.5" fill="var(--nd-muted)" fontFamily="var(--font-sans)">{lvl.desc.split(' ').slice(0, 2).join(' ')}</text>
        </g>
      ))}
    </svg>
  );
}

function TrapsDiagram() {
  return (
    <svg viewBox="0 0 320 180" className="h-44 w-full rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]" role="img" aria-label="Bull trap sweep above resistance and bear trap sweep below support">
      {/* Bull Trap */}
      <line x1="16" x2="148" y1="62" y2="62" stroke="var(--nd-danger)" strokeDasharray="4 3" />
      <text x="18" y="24" fontSize="10" fontWeight="700" fill="var(--nd-danger)">B-TRAP (Short Sweep)</text>
      <polyline points="28,96 52,72 72,42 94,76 128,118" fill="none" stroke="var(--nd-ink)" strokeWidth="2" />
      <circle cx="72" cy="42" r="4" fill="var(--nd-danger)" />
      <text x="18" y="158" fontSize="9.5" fill="var(--nd-muted)">False high wick → PE bias</text>

      <line x1="160" x2="160" y1="18" y2="162" stroke="var(--nd-border-strong)" />

      {/* Bear Trap */}
      <line x1="172" x2="304" y1="118" y2="118" stroke="var(--nd-accent)" strokeDasharray="4 3" />
      <text x="174" y="24" fontSize="10" fontWeight="700" fill="var(--nd-accent)">S-TRAP (Long Sweep)</text>
      <polyline points="184,84 208,108 228,138 250,104 284,62" fill="none" stroke="var(--nd-ink)" strokeWidth="2" />
      <circle cx="228" cy="138" r="4" fill="var(--nd-accent)" />
      <text x="174" y="158" fontSize="9.5" fill="var(--nd-muted)">False low wick → CE bias</text>
    </svg>
  );
}

function OppositePremiumDiagram() {
  return (
    <svg viewBox="0 0 320 180" className="h-44 w-full rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]" role="img" aria-label="Fund Flow Opposite Premium Sniper rule: trigger when one leg weakens and opposite crosses SNIPPER plus 8">
      <line x1="20" x2="300" y1="92" y2="92" stroke="var(--nd-amber)" strokeWidth="1.8" strokeDasharray="4 3" />
      <text x="24" y="86" fontSize="9.5" fill="var(--nd-amber)" fontWeight="600">Prem SNIPPER (avg CE, PE)</text>

      <line x1="20" x2="300" y1="68" y2="68" stroke="var(--nd-accent)" strokeWidth="1.5" />
      <text x="180" y="62" fontSize="9.5" fill="var(--nd-accent)" fontWeight="600">SNIPPER + {FUNDFLOW_OPPOSITE_TOLERANCE}</text>

      <polyline points="30,108 75,100 120,118 175,134 250,146" fill="none" stroke="var(--nd-danger)" strokeWidth="2" />
      <text x="230" y="158" fontSize="9.5" fill="var(--nd-danger)" fontWeight="600">Weak leg</text>

      <polyline points="30,86 75,88 120,76 175,54 250,36" fill="none" stroke="var(--nd-accent)" strokeWidth="2.2" />
      <circle cx="142" cy="68" r="4" fill="var(--nd-accent)" />
      <text x="210" y="30" fontSize="9.5" fill="var(--nd-accent)" fontWeight="600">Opposite leg</text>
    </svg>
  );
}

function SafetyWorkflowDiagram() {
  const nodes = [
    { x: 18, label: 'Backtest' },
    { x: 96, label: 'Research' },
    { x: 174, label: 'Observe' },
    { x: 248, label: 'PAPER' },
  ];
  return (
    <svg viewBox="0 0 320 180" className="h-44 w-full rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]" role="img" aria-label="Safe workflow: Backtest, Research, Observation, Paper mode. Live trading disabled in this release.">
      {nodes.map((n, i) => (
        <g key={n.label}>
          <rect x={n.x} y="66" width="58" height="36" rx="6" fill="var(--nd-surface)" stroke={i === 3 ? 'var(--nd-accent)' : 'var(--nd-border-strong)'} strokeWidth={i === 3 ? 2 : 1.2} />
          <text x={n.x + 29} y="88" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--nd-ink)">{n.label}</text>
          {i < nodes.length - 1 && (
            <line x1={n.x + 60} x2={n.x + 76} y1="84" y2="84" stroke="var(--nd-muted)" strokeWidth="1.5" />
          )}
        </g>
      ))}
      <rect x="64" y="124" width="192" height="28" rx="6" fill="var(--nd-surface)" stroke="var(--nd-danger)" strokeDasharray="3 3" />
      <text x="160" y="142" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--nd-danger)">Live Trading Disabled in This Release</text>
    </svg>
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

  const cards = [
    {
      id: 'snipper-levels',
      badge: 'Exact Ladder Order',
      title: 'H1 → H2 → Fund Flow (FF) → L2 → L1',
      titleTe: 'ఖచ్చితమైన స్నిప్పర్ లెవెల్స్ క్రమం',
      diagram: <SnipperLadderDiagram />,
      caption: 'Top to bottom under snipper_2611: H1 (outer upside target), H2 (inner upside breakout), Fund Flow / FF (center reference strike), L2 (inner downside breakdown), L1 (outer downside support).',
      captionTe: 'పై నుండి కిందికి (snipper_2611): H1 (పై టార్గెట్), H2 (బ్రేక్‌అవుట్), FF (మధ్య ఫండ్‌ఫ్లో స్థాయి), L2 (బ్రేక్‌డౌన్), L1 (కింది సపోర్ట్).',
    },
    {
      id: 'ff-opp',
      badge: 'Implemented Strategy',
      title: 'Fund Flow Opposite Premium Sniper',
      titleTe: 'ఫండ్‌ఫ్లో ఆపోజిట్ ప్రీమియం స్నిప్పర్',
      diagram: <OppositePremiumDiagram />,
      caption: `Strategy ${FUNDFLOW_OPPOSITE_STRATEGY_ID} uses formula ${FUNDFLOW_OPPOSITE_FORMULA_ID} strictly (never Hybrid). Premium SNIPPER is (CE + PE)/2, with opposite confirmation threshold +${FUNDFLOW_OPPOSITE_TOLERANCE}.`,
      captionTe: `${FUNDFLOW_OPPOSITE_STRATEGY_ID} ఖచ్చితంగా ${FUNDFLOW_OPPOSITE_FORMULA_ID} సూత్రాన్ని మాత్రమే వాడుతుంది. ప్రీమియం SNIPPER = (CE + PE)/2, ఆపోజిట్ కన్ఫర్మేషన్ = +${FUNDFLOW_OPPOSITE_TOLERANCE}.`,
    },
    {
      id: 'traps',
      badge: 'Price Action',
      title: 'Bull & Bear Liquidity Traps',
      titleTe: 'బుల్ & బేర్ ట్రాప్స్',
      diagram: <TrapsDiagram />,
      caption: 'B-TRAP marks a false breakout wick above resistance that closes back inside (PE bias). S-TRAP marks a false sweep below support that closes back above (CE bias).',
      captionTe: 'B-TRAP: రెసిస్టెన్స్ పైన ఫేక్ విక్ తర్వాత కింద క్లోజ్ అయితే PE వైపు రివర్సల్. S-TRAP: సపోర్ట్ కింద ఫేక్ విక్ తర్వాత పైన క్లోజ్ అయితే CE వైపు రివర్సల్.',
    },
    {
      id: 'safety-loop',
      badge: 'Safety Loop',
      title: 'Research → Observe → PAPER Mode',
      titleTe: 'పరిశీలన → పేపర్ మోడ్ సురక్షిత విధానం',
      diagram: <SafetyWorkflowDiagram />,
      caption: 'Validate with actual option candles in Research, monitor in observation-only Automation, and review PAPER mode with kill switch active. Live trading is disabled in this release.',
      captionTe: 'Research లో నిజమైన ఆప్షన్ క్యాండిల్స్‌తో పరీక్షించి, Automation లో పరిశీలించి, PAPER మోడ్‌లోనే సమీక్షించండి. ఈ వెర్షన్‌లో Live ట్రేడింగ్ ఆపివేయబడింది.',
    },
  ];

  const steps: Array<{
    step: string;
    title: string;
    te: string;
    desc: string;
    action?: { label: string; tab: 'terminal' | 'algo' | 'backtest' | 'snipper' };
  }> = [
    {
      step: '1',
      title: 'Authenticate Upstox (Daily)',
      te: 'రోజువారీ Upstox కనెక్ట్ చేయండి',
      desc: 'Reconnect your daily Upstox session for live option chain quotes, candles, and contract mapping.',
      action: { label: 'Open SNIPPER', tab: 'snipper' },
    },
    {
      step: '2',
      title: 'Use Chart-First Terminal',
      te: 'చార్ట్-ఫస్ట్ టెర్మినల్ వాడండి',
      desc: 'Open the collapsible Strategy & Levels drawer only when you need H1/H2/FF/L2/L1, POC, and preparation details. Drag the divider to resize Option Chain.',
      action: { label: 'Open Terminal', tab: 'terminal' },
    },
    {
      step: '3',
      title: 'Separate Spot vs Premium Results',
      te: 'స్పాట్ & ప్రీమియం ఫలితాలను వేరుగా చూడండి',
      desc: 'Spot FF is the strike reference; Prem SNIPPER is the option premium midpoint. Never mix estimated spot backtests with actual option research.',
    },
    {
      step: '4',
      title: 'Check Actual Option Research',
      te: 'నిజమైన ఆప్షన్ రీసెర్చ్ చూడండి',
      desc: 'Review complete vs incomplete session counts before drawing conclusions. At least 20 complete exact CE/PE sessions are targeted.',
      action: { label: 'Open Backtest', tab: 'backtest' },
    },
    {
      step: '5',
      title: 'Review Observation & Ledgers',
      te: 'లెడ్జర్లను వేరుగా సమీక్షించండి',
      desc: 'Orders, Positions, and Performance strictly separate Upstox Broker, Canonical SQLite Paper, Legacy Algo, and Legacy Browser Paper records.',
      action: { label: 'Open Settings', tab: 'algo' },
    },
    {
      step: '6',
      title: 'PAPER Mode Only (Live Disabled)',
      te: 'పేపర్ మోడ్ మాత్రమే (లైవ్ ఆపివేయబడింది)',
      desc: 'Live order execution is disabled in this release. Keep monitoring observation-only and the kill switch active until formal release approval.',
    },
  ];

  return (
    <main className="mx-auto w-full max-w-[1520px] space-y-5 px-4 py-4 lg:px-6">
      <header className="nd-panel px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--nd-accent)] mb-1">
            <BookOpen className="w-3.5 h-3.5" />
            Trading Playbook · English + తెలుగు
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--nd-ink)]">
            QuantAxis Help &amp; Signal Guide
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[var(--nd-muted)] leading-relaxed">
            Exact level ordering (H1 → H2 → FF → L2 → L1), strategy identity separation, terminal shortcuts, and observation safety rules.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('snipper')}
            className="nd-btn-secondary px-3.5 py-2 text-xs font-semibold"
          >
            Open SNIPPER
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('terminal')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[var(--nd-accent)] hover:opacity-90 rounded-lg cursor-pointer"
          >
            Go to Terminal
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Terminal Shortcuts Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { Icon: Layers, title: 'Multi-Pane Layout', desc: 'Select 1–4 charts from Terminal toolbar. Click any pane to load CE/PE strikes into it.' },
          { Icon: Eye, title: 'Plain Mode (E)', desc: 'Toggle off every overlay, indicator, trap, and drawing for clean candlestick reading.' },
          { Icon: Maximize2, title: 'Fullscreen (F)', desc: 'Press F to expand the chart workspace; press Esc to exit.' },
          { Icon: AlertTriangle, title: 'Live Trading Disabled', desc: 'This release enforces PAPER mode with kill switch active. No real orders are sent.' },
        ].map(({ Icon, title, desc }) => (
          <div key={title} className="nd-panel flex items-start gap-3 px-4 py-3">
            <Icon className="h-4 w-4 shrink-0 mt-0.5 text-[var(--nd-accent)]" />
            <div>
              <div className="text-xs font-semibold text-[var(--nd-ink)]">{title}</div>
              <p className="mt-0.5 text-[11px] text-[var(--nd-muted)] leading-relaxed">{desc}</p>
            </div>
          </div>
        ))}
      </section>

      {/* Crisp SVG Concept Diagrams */}
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--nd-ink)]">
            Visual Concept Diagrams (చిత్రాలతో సులభంగా అర్థం చేసుకోండి)
          </h2>
          <p className="text-xs text-[var(--nd-muted)]">
            Accurate vector diagrams matching the exact formulas implemented in QuantAxis.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {cards.map((card) => (
            <article key={card.id} className="nd-panel flex flex-col gap-2.5 p-3.5">
              {card.diagram}
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--nd-accent)]">{card.badge}</div>
              <h3 className="text-sm font-semibold text-[var(--nd-ink)]">{card.title}</h3>
              <div className="text-[11px] font-medium text-[var(--nd-accent)]">{card.titleTe}</div>
              <p className="text-xs leading-relaxed text-[var(--nd-body)]">{card.caption}</p>
              <p className="mt-auto rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--nd-ink)]">
                {card.captionTe}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* 6-Step Workflow */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {steps.map((s) => (
          <div key={s.step} className="nd-panel p-4 flex flex-col justify-between gap-2.5">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded bg-[var(--nd-surface-muted)] border border-[var(--nd-border)] text-[var(--nd-accent)] text-xs font-mono font-bold flex items-center justify-center shrink-0">
                  {s.step}
                </span>
                <div>
                  <h2 className="text-xs font-semibold text-[var(--nd-ink)]">{s.title}</h2>
                  <p className="text-[11px] text-[var(--nd-accent)]">{s.te}</p>
                </div>
              </div>
              <p className="mt-2 text-xs text-[var(--nd-body)] leading-relaxed">{s.desc}</p>
            </div>
            {s.action && (
              <button
                type="button"
                onClick={() => onNavigateTab(s.action!.tab)}
                className="w-fit inline-flex items-center gap-1 text-xs font-semibold text-[var(--nd-accent)] hover:underline cursor-pointer"
              >
                {s.action.label} <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </section>

      {/* Core Concept Notes */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="nd-panel p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-[var(--nd-info)]">
            <FlaskConical className="w-4 h-4" />
            <h3 className="text-xs font-semibold text-[var(--nd-ink)]">Backtest vs Actual Research</h3>
          </div>
          <p className="text-xs text-[var(--nd-body)] leading-relaxed">
            Estimated spot/delta backtests are indicative only. Actual Option Research replays verified historical CE/PE 5-minute candles only.
          </p>
          <p className="text-[11px] text-[var(--nd-accent)] leading-relaxed">
            స్పాట్ బ్యాక్‌టెస్ట్ అంచనా మాత్రమే. Actual Option Research నిజమైన CE/PE క్యాండిల్స్‌పై మాత్రమే నడుస్తుంది.
          </p>
        </div>
        <div className="nd-panel p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-[var(--nd-danger)]">
            <ShieldAlert className="w-4 h-4" />
            <h3 className="text-xs font-semibold text-[var(--nd-ink)]">Stop-Loss Hunting Protection</h3>
          </div>
          <p className="text-xs text-[var(--nd-body)] leading-relaxed">
            Markets often poke past key levels to trigger tight stop-losses (B-TRAP / S-TRAP) before reversing. Use candle-close confirmation and SL buffer in Settings.
          </p>
          <p className="text-[11px] text-[var(--nd-accent)] leading-relaxed">
            ఫేక్ విక్స్‌తో SL హిట్ అవ్వకుండా ఉండటానికి క్యాండిల్ క్లోజ్ కన్ఫర్మేషన్ + SL బఫర్ వాడండి.
          </p>
        </div>
        <div className="nd-panel p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-[var(--nd-accent)]">
            <Lock className="w-4 h-4" />
            <h3 className="text-xs font-semibold text-[var(--nd-ink)]">Daily Profit Lock &amp; Max Loss</h3>
          </div>
          <p className="text-xs text-[var(--nd-body)] leading-relaxed">
            Once either threshold hits in Settings, new entries are locked for the rest of the session to prevent overtrading.
          </p>
          <p className="text-[11px] text-[var(--nd-accent)] leading-relaxed">
            రోజుకు నిర్ణయించిన లాభం లేదా నష్టం తాకగానే కొత్త ఎంట్రీలు లాక్ అవుతాయి.
          </p>
        </div>
      </section>

      {/* Searchable Signal Dictionary */}
      <section className="nd-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--nd-ink)]">
              Signal &amp; Chart Label Dictionary (సిగ్నల్ అర్థాలు)
            </h2>
            <p className="text-[11px] text-[var(--nd-muted)]">
              Reference for every tag shown on the Terminal chart.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="nd-input flex h-8 items-center gap-1.5 px-2 w-52">
              <Search className="w-3.5 h-3.5 text-[var(--nd-muted)] shrink-0" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ENG+, Hammer, తెలుగు…"
                className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--nd-muted)]"
              />
            </label>
            <div className="flex items-center p-0.5 bg-[var(--nd-surface)] border border-[var(--nd-border)] rounded-md text-[11px]">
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
                  className={`px-2 py-1 rounded font-medium cursor-pointer ${
                    cat === tab.id ? 'bg-[var(--nd-surface-muted)] text-[var(--nd-ink)] font-semibold' : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="divide-y divide-[var(--nd-border)]">
          {filtered.map((item) => (
            <div key={item.tag} className="px-4 py-3 grid grid-cols-1 lg:grid-cols-12 gap-3 hover:bg-[var(--nd-surface-hover)]">
              <div className="lg:col-span-3 flex items-start gap-2.5">
                <span className={`px-2 py-0.5 rounded font-mono text-xs font-bold shrink-0 border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] ${
                  item.bias === 'CE' ? 'text-[var(--nd-accent)]' : item.bias === 'PE' ? 'text-[var(--nd-danger)]' : item.bias === 'Level' ? 'text-[var(--nd-info)]' : 'text-[var(--nd-body)]'
                }`}>
                  {item.tag}
                </span>
                <div>
                  <div className="text-xs font-semibold text-[var(--nd-ink)]">{item.title}</div>
                  <div className="text-[10px] text-[var(--nd-muted)] flex items-center gap-1 mt-0.5">
                    {item.bias === 'CE' ? (
                      <><TrendingUp className="w-3 h-3 text-[var(--nd-accent)]" /> Bullish → CE</>
                    ) : item.bias === 'PE' ? (
                      <><TrendingUp className="w-3 h-3 text-[var(--nd-danger)] rotate-180" /> Bearish → PE</>
                    ) : (
                      <><CheckCircle2 className="w-3 h-3" /> {item.bias}</>
                    )}
                  </div>
                </div>
              </div>
              <div className="lg:col-span-4 space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--nd-muted)]">English</div>
                <p className="text-xs text-[var(--nd-body)] leading-relaxed">{item.meaningEn}</p>
                <p className="text-[11px] text-[var(--nd-info)]">{item.actionEn}</p>
              </div>
              <div className="lg:col-span-5 space-y-0.5 rounded-md border border-[var(--nd-border)] bg-[var(--nd-surface-muted)] px-3 py-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--nd-accent)]">తెలుగు</div>
                <p className="text-xs text-[var(--nd-ink)] leading-relaxed">{item.meaningTe}</p>
                <p className="text-[11px] text-[var(--nd-accent)]">{item.actionTe}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
