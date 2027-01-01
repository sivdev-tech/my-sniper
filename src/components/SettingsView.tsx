import { Settings2 } from 'lucide-react';
import { AlgoDeskView } from './AlgoDeskView';
import type { AlgoMode } from '../types/algo';

interface SettingsViewProps {
  onStatusChange?: (armed: boolean, mode: AlgoMode) => void;
  onNavigateTab: (tab: 'backtest' | 'snipper') => void;
  onRequestModeChange?: (mode: AlgoMode) => void;
  globalMode?: AlgoMode;
}

export function SettingsView({ onStatusChange, onNavigateTab, onRequestModeChange, globalMode }: SettingsViewProps) {
  return <div className="mx-auto w-full max-w-[1500px] space-y-4">
    <div className="rounded-xl border border-[#DCE7E4] bg-[#F7FCFA] px-4 py-3 md:px-5">
      <div className="flex items-center gap-2"><Settings2 className="h-4 w-4 text-[#008B68]" /><h1 className="text-sm font-semibold text-[#1E2233]">Settings &amp; risk</h1></div>
      <p className="mt-1 text-xs text-[#667085]">Change strategy, paper execution and risk controls here. Terminal, Orders and Signals stay read-only and focused.</p>
    </div>
    <AlgoDeskView onStatusChange={onStatusChange} onNavigateTab={onNavigateTab} onRequestModeChange={onRequestModeChange} globalMode={globalMode} />
  </div>;
}
