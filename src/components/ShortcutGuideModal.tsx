import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutGuideModalProps {
  open: boolean;
  onClose: () => void;
}

const GROUPS = [
  {
    title: 'Global Navigation',
    items: [
      { keys: ['⌘', 'K'], alt: 'Ctrl+K', desc: 'Open Quick Jump & Multi-Asset Search' },
      { keys: ['?'], desc: 'Open Keyboard Shortcut Guide' },
      { keys: ['Esc'], desc: 'Close active modal, drawer, or palette' },
    ],
  },
  {
    title: 'Trading Terminal',
    items: [
      { keys: ['I'], desc: 'Toggle Chart Layers & Indicators popover' },
      { keys: ['E'], desc: 'Hide / Show all chart markings (clean mode)' },
      { keys: ['F'], desc: 'Toggle Full-Screen chart workspace' },
      { keys: ['R'], desc: 'Refresh candles and live quotes' },
      { keys: ['Ctrl', 'Z'], desc: 'Undo last chart drawing' },
      { keys: ['Ctrl', 'Y'], desc: 'Redo chart drawing' },
    ],
  },
];

export function ShortcutGuideModal({ open, onClose }: ShortcutGuideModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-[var(--qa-border-strong)] bg-[var(--qa-surface)] shadow-2xl overflow-hidden nd-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--qa-border)] bg-[var(--qa-bg-secondary)]">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-[var(--qa-brand)]" />
            <h2 className="text-sm font-semibold text-[var(--qa-text-primary)]">Keyboard Shortcuts</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts guide"
            className="p-1 rounded-md text-[var(--qa-text-secondary)] hover:text-[var(--qa-text-primary)] hover:bg-[var(--qa-surface-hover)] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {GROUPS.map((group) => (
            <div key={group.title} className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--qa-text-secondary)]">
                {group.title}
              </div>
              <div className="divide-y divide-[var(--qa-border)] rounded-lg border border-[var(--qa-border)] overflow-hidden">
                {group.items.map((item) => (
                  <div
                    key={item.desc}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs bg-[var(--qa-surface)]"
                  >
                    <span className="text-[var(--qa-text-body)]">{item.desc}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <span key={k} className="nd-kbd">
                          {k}
                        </span>
                      ))}
                      {item.alt && (
                        <>
                          <span className="text-[10px] text-[var(--qa-text-secondary)]">/</span>
                          <span className="nd-kbd">{item.alt}</span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
