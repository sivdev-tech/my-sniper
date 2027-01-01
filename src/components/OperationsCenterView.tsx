import { useEffect, useState } from 'react';
import { Activity, Settings2, ShieldCheck } from 'lucide-react';
import { AlgoDeskView } from './AlgoDeskView';
import { AutomationView } from './AutomationView';
import type { AlgoMode } from '../types/algo';

type OperationsPanel = 'algo' | 'automation';

interface OperationsCenterViewProps {
  initialPanel: OperationsPanel;
  onPanelChange: (panel: OperationsPanel) => void;
  onStatusChange?: (armed: boolean, mode: AlgoMode) => void;
  onNavigateTab: (tab: 'backtest' | 'snipper') => void;
  onRequestModeChange?: (mode: AlgoMode) => void;
  globalMode?: AlgoMode;
}

export function OperationsCenterView({ initialPanel, onPanelChange, onStatusChange, onNavigateTab, onRequestModeChange, globalMode }: OperationsCenterViewProps) {
  const [panel, setPanel] = useState<OperationsPanel>(initialPanel);

  useEffect(() => setPanel(initialPanel), [initialPanel]);

  const selectPanel = (next: OperationsPanel) => {
    setPanel(next);
    onPanelChange(next);
  };

  return <div className="mx-auto w-full max-w-[1500px]">
    <section className="overflow-hidden rounded-2xl border border-[#DCE7E4] bg-[#102A2A] text-white shadow-[0_18px_45px_-28px_rgba(15,118,110,0.8)]">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 md:px-6">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8FE3CA]">NiftyDesk operations</p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight md:text-2xl">One control center for paper trading</h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#C5E5DC]">Keep strategy decisions, worker health, broker readiness and safety controls in one predictable place.</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 rounded-xl border border-white/15 bg-[var(--nd-surface)]/10 px-3 py-2 text-[11px] text-[#D5F2EA]">
          <ShieldCheck className="h-4 w-4 text-[#8FE3CA]" /> PAPER-first control surface
        </div>
      </div>
      <div className="flex gap-1 border-t border-white/10 px-3 py-2 md:px-5" role="tablist" aria-label="Operations sections">
        <button type="button" role="tab" aria-selected={panel === 'algo'} onClick={() => selectPanel('algo')} className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${panel === 'algo' ? 'bg-[var(--nd-surface)] text-[#102A2A]' : 'text-[#C5E5DC] hover:bg-[var(--nd-surface-hover)]/10 hover:text-white'}`}><Settings2 className="h-3.5 w-3.5" />Algo &amp; risk</button>
        <button type="button" role="tab" aria-selected={panel === 'automation'} onClick={() => selectPanel('automation')} className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${panel === 'automation' ? 'bg-[var(--nd-surface)] text-[#102A2A]' : 'text-[#C5E5DC] hover:bg-[var(--nd-surface-hover)]/10 hover:text-white'}`}><Activity className="h-3.5 w-3.5" />Automation &amp; health</button>
      </div>
    </section>
    <div className="mt-4">
      {panel === 'algo' ? <AlgoDeskView onStatusChange={onStatusChange} onNavigateTab={onNavigateTab} onRequestModeChange={onRequestModeChange} globalMode={globalMode} /> : <AutomationView />}
    </div>
  </div>;
}
