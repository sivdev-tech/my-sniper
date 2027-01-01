import { ShieldAlert, SlidersHorizontal, X, Zap } from 'lucide-react';

export interface OneClickOrderSettings {
  lots: number;
  product: 'MIS' | 'NRML';
  orderType: 'MARKET' | 'LIMIT';
  stopLossPts: number;
  targetPts: number;
  confirmAboveLots: number;
}

export const DEFAULT_ONE_CLICK_SETTINGS: OneClickOrderSettings = {
  lots: 1,
  product: 'MIS',
  orderType: 'MARKET',
  stopLossPts: 0,
  targetPts: 0,
  confirmAboveLots: 10,
};

export const ONE_CLICK_SETTINGS_KEY = 'niftydesk.oneclick-settings.v1';

export function readOneClickSettings(): OneClickOrderSettings {
  try {
    const raw = window.localStorage.getItem(ONE_CLICK_SETTINGS_KEY);
    if (!raw) return DEFAULT_ONE_CLICK_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<OneClickOrderSettings>;
    const lots = Math.max(1, Math.min(50, Math.round(Number(parsed.lots) || 1)));
    const confirmAboveLots = Math.max(1, Math.min(100, Math.round(Number(parsed.confirmAboveLots) || 10)));
    return {
      lots,
      product: parsed.product === 'NRML' ? 'NRML' : 'MIS',
      orderType: parsed.orderType === 'LIMIT' ? 'LIMIT' : 'MARKET',
      stopLossPts: Math.max(0, Math.min(500, Number(parsed.stopLossPts) || 0)),
      targetPts: Math.max(0, Math.min(1000, Number(parsed.targetPts) || 0)),
      confirmAboveLots,
    };
  } catch {
    return DEFAULT_ONE_CLICK_SETTINGS;
  }
}

export function saveOneClickSettings(next: OneClickOrderSettings): void {
  try {
    window.localStorage.setItem(ONE_CLICK_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

const LOT_PRESETS = [1, 2, 5, 10, 20];

interface ChainSettingsModalProps {
  showMsr: boolean;
  onToggleMsr: () => void;
  showGreeks: boolean;
  onToggleGreeks: () => void;
  oneClick: OneClickOrderSettings;
  onChangeOneClick: (next: OneClickOrderSettings) => void;
  lotSize: number;
  symbolShortName: string;
  onClose: () => void;
}

export function ChainSettingsModal({
  showMsr,
  onToggleMsr,
  showGreeks,
  onToggleGreeks,
  oneClick,
  onChangeOneClick,
  lotSize,
  symbolShortName,
  onClose,
}: ChainSettingsModalProps) {
  const totalQty = oneClick.lots * lotSize;
  const update = <K extends keyof OneClickOrderSettings>(key: K, value: OneClickOrderSettings[K]) => {
    onChangeOneClick({ ...oneClick, [key]: value });
  };

  return (
    <div
      className="fixed inset-0 bg-black/55 backdrop-blur-[2px] z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Option chain and 1-Click order settings"
        className="nd-pop-in w-full max-w-[420px] bg-[var(--nd-surface)] rounded-2xl border border-[var(--nd-border-strong)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[var(--nd-accent)]" />
            <h3 className="text-sm font-bold text-[var(--nd-ink)]">Chain &amp; 1-Click Settings</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1 text-[var(--nd-muted)] hover:text-[var(--nd-ink)] rounded-lg hover:bg-[var(--nd-surface-hover)] cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* 1-Click Quick Order Configuration */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--nd-ink)]">
                <Zap className="w-3.5 h-3.5 text-[var(--nd-accent)]" />
                <span>1-Click Paper Order Defaults</span>
              </div>
              <span className="font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded bg-[var(--nd-accent-soft)] text-[var(--nd-accent)] tabular-nums">
                {oneClick.lots}L · {totalQty} qty
              </span>
            </div>

            {/* Lots preset selector + custom input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--nd-body)] font-medium">Default Lots ({symbolShortName})</span>
                <span className="font-mono text-[var(--nd-muted)] tabular-nums">1 lot = {lotSize} qty</span>
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {LOT_PRESETS.map((preset) => {
                  const active = oneClick.lots === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => update('lots', preset)}
                      className={`h-8 rounded-lg border text-xs font-mono font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[var(--nd-accent)] text-white border-[var(--nd-accent)] shadow-xs'
                          : 'bg-[var(--nd-surface-muted)] text-[var(--nd-body)] border-[var(--nd-border)] hover:border-[var(--nd-border-strong)] hover:text-[var(--nd-ink)]'
                      }`}
                    >
                      {preset}L
                    </button>
                  );
                })}
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={oneClick.lots}
                  onChange={(e) => update('lots', Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 1))))}
                  aria-label="Custom lot count"
                  className="nd-input h-8 rounded-lg px-2 text-center text-xs font-mono font-semibold tabular-nums"
                />
              </div>
            </div>

            {/* Product & Order Type */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <span className="text-[11px] text-[var(--nd-body)] font-medium">Product</span>
                <div className="grid grid-cols-2 p-0.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
                  {(['MIS', 'NRML'] as const).map((prod) => (
                    <button
                      key={prod}
                      type="button"
                      onClick={() => update('product', prod)}
                      className={`py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                        oneClick.product === prod
                          ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                          : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                      }`}
                    >
                      {prod}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-[var(--nd-body)] font-medium">Order Type</span>
                <div className="grid grid-cols-2 p-0.5 rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface-muted)]">
                  {(['MARKET', 'LIMIT'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => update('orderType', kind)}
                      className={`py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                        oneClick.orderType === kind
                          ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-xs'
                          : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
                      }`}
                    >
                      {kind === 'MARKET' ? 'Mkt' : 'Limit'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Optional SL / Target points + Confirm Guard */}
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-[10.5px] text-[var(--nd-muted)]">SL pts (0=off)</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  step={1}
                  value={oneClick.stopLossPts}
                  onChange={(e) => update('stopLossPts', Math.max(0, Math.min(500, Number(e.target.value) || 0)))}
                  className="nd-input w-full h-8 rounded-lg px-2 text-xs font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10.5px] text-[var(--nd-muted)]">Target pts</span>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  step={1}
                  value={oneClick.targetPts}
                  onChange={(e) => update('targetPts', Math.max(0, Math.min(1000, Number(e.target.value) || 0)))}
                  className="nd-input w-full h-8 rounded-lg px-2 text-xs font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10.5px] text-[var(--nd-muted)]">Ticket &gt; lots</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  value={oneClick.confirmAboveLots}
                  onChange={(e) => update('confirmAboveLots', Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 10))))}
                  className="nd-input w-full h-8 rounded-lg px-2 text-xs font-mono tabular-nums"
                />
              </label>
            </div>

            {oneClick.lots > oneClick.confirmAboveLots && (
              <div className="flex items-start gap-2 rounded-lg border border-[var(--nd-amber)]/35 bg-[var(--nd-amber-soft)] px-2.5 py-2 text-[11px] text-[var(--nd-amber)]">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Because <b>{oneClick.lots}L</b> exceeds your safety cap of <b>{oneClick.confirmAboveLots}L</b>, clicking B will open the confirmation ticket first.
                </span>
              </div>
            )}

            <p className="text-[10.5px] text-[var(--nd-muted)] leading-relaxed">
              Saved in this browser. Applies strictly to <b>Paper</b> mode orders when 1-Click is active — live broker execution stays disabled.
            </p>
          </section>

          <hr className="border-[var(--nd-border)]" />

          {/* Chain Display Toggles */}
          <section className="space-y-3.5">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--nd-muted)]">
              Chain Display
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-[var(--nd-ink)]">
                  Max Pain, Support, Resistance
                </div>
                <div className="text-[11px] text-[var(--nd-muted)]">M, S, R markers on chain &amp; chart</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showMsr}
                onClick={onToggleMsr}
                className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
                  showMsr ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-border-strong)]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                    showMsr ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold text-[var(--nd-ink)]">Greeks</div>
                <div className="text-[11px] text-[var(--nd-muted)]">Delta, Gamma, Theta, I.V</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showGreeks}
                onClick={onToggleGreeks}
                className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer shrink-0 ${
                  showGreeks ? 'bg-[var(--nd-accent)]' : 'bg-[var(--nd-border-strong)]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                    showGreeks ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </section>
        </div>

        <div className="px-5 py-3 border-t border-[var(--nd-border)] bg-[var(--nd-surface-muted)] flex items-center justify-between">
          <button
            type="button"
            onClick={() => onChangeOneClick(DEFAULT_ONE_CLICK_SETTINGS)}
            className="text-[11px] font-medium text-[var(--nd-muted)] hover:text-[var(--nd-ink)] cursor-pointer"
          >
            Reset defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="nd-btn-primary px-4 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
