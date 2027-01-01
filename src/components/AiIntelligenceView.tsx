import { useState } from 'react';
import { PHASE3_READINESS_SNAPSHOT } from '../engine/mlIntelligence';

type PanelSection = 'readiness' | 'models' | 'modes';

/**
 * Read-only AI Intelligence status desk.
 * Strictly surfaces verified cloud-preview Phase 0–3 audit state without
 * fabricating model probabilities, confidence scores, or live telemetry.
 */
export function AiIntelligenceView() {
  const [section, setSection] = useState<PanelSection>('readiness');
  const snap = PHASE3_READINESS_SNAPSHOT;

  const progressPct = Math.min(100, Math.round((snap.uniqueSessionsCombined / snap.minSessionsPrototype) * 100));

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6">
      <div className="flex flex-col gap-3 border-b border-[var(--nd-border)] pb-4 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[var(--nd-ink)]">
            AI Intelligence
          </h1>
          <p className="mt-1 text-xs text-[var(--nd-muted)]">
            {snap.primaryStrategy} · v{snap.primaryStrategyVersion} · {snap.environmentLabel} · Audited {snap.auditDate}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="AI Intelligence sections"
          className="flex items-center gap-1 rounded-lg bg-[var(--nd-surface-hover)] p-1 self-start md:self-auto"
        >
          {([
            ['readiness', 'Readiness'],
            ['models', 'Model Adapters'],
            ['modes', 'Modes & Safety'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={section === id}
              onClick={() => setSection(id)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                section === id
                  ? 'bg-[var(--nd-surface)] text-[var(--nd-ink)] shadow-sm'
                  : 'text-[var(--nd-muted)] hover:text-[var(--nd-ink)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Primary honest status strip (single elevation, hairline border, tabular figures) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4">
          <div className="text-xs text-[var(--nd-muted)]">Training Readiness</div>
          <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {snap.modelStatus}
          </div>
          <div className="mt-1 text-xs text-[var(--nd-muted)]">
            No model trained or promoted
          </div>
        </div>

        <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4">
          <div className="text-xs text-[var(--nd-muted)]">Allowed Operating Mode</div>
          <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-[var(--nd-ink)]">
            {snap.allowedMode}
          </div>
          <div className="mt-1 text-xs text-[var(--nd-muted)]">
            Live execution disabled · Disarmed
          </div>
        </div>

        <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4">
          <div className="text-xs text-[var(--nd-muted)]">Unique Verified Sessions</div>
          <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-[var(--nd-ink)]">
            {snap.uniqueSessionsCombined} / {snap.minSessionsPrototype}
          </div>
          <div className="mt-1 text-xs text-[var(--nd-muted)]">
            Active DB: {snap.activeDbSessions} · Backup DB: {snap.backupDbSessions}
          </div>
        </div>

        <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-4">
          <div className="text-xs text-[var(--nd-muted)]">Broker &amp; Kill Switch</div>
          <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-[var(--nd-ink)]">
            {snap.upstoxSessionStatus}
          </div>
          <div className="mt-1 text-xs text-[var(--nd-muted)]">
            Kill Switch {snap.killSwitchActive ? 'ON' : 'OFF'} · Reconnect locally
          </div>
        </div>
      </div>

      {section === 'readiness' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[var(--nd-ink)]">
                  Historical Session Progress toward Prototype Floor
                </h2>
                <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
                  {snap.manifestsTotal} SHA-256 manifests audited · {snap.missingLotSizeManifests} missing canonical lot size · {snap.incompleteManifests} incomplete sessions
                </p>
              </div>
              <span className="font-mono text-xs font-medium tabular-nums text-[var(--nd-ink)]">
                {progressPct}% of 20-session minimum
              </span>
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--nd-surface-hover)]">
              <div
                className="h-full bg-amber-500 transition-transform"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-[var(--nd-muted)]">
              <span>Prototype: {snap.minSessionsPrototype}</span>
              <span>Baseline: {snap.minSessionsBaseline}</span>
              <span>Walk-forward: {snap.minSessionsWalkForward}</span>
              <span>Shadow eligible: {snap.minSessionsShadow}</span>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden">
            <div className="border-b border-[var(--nd-border)] px-5 py-3">
              <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Phase 2 &amp; 3 Gate Evaluation</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--nd-border)] text-[var(--nd-muted)]">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Gate</th>
                    <th className="px-5 py-2.5 font-medium">Actual</th>
                    <th className="px-5 py-2.5 font-medium">Required</th>
                    <th className="px-5 py-2.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--nd-border)]">
                  {snap.gates.map((gate) => (
                    <tr key={gate.name} className="hover:bg-[var(--nd-surface-hover)] transition-colors">
                      <td className="px-5 py-3 text-[var(--nd-ink)]">{gate.name}</td>
                      <td className="px-5 py-3 font-mono tabular-nums text-[var(--nd-body)]">{gate.actual}</td>
                      <td className="px-5 py-3 font-mono tabular-nums text-[var(--nd-muted)]">{gate.required}</td>
                      <td
                        className={`px-5 py-3 text-right font-mono font-semibold tabular-nums ${
                          gate.status === 'PASS'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {gate.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {section === 'models' && (
        <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] overflow-hidden">
          <div className="border-b border-[var(--nd-border)] px-5 py-3">
            <h2 className="text-sm font-semibold text-[var(--nd-ink)]">CPU-First Model Adapters</h2>
            <p className="mt-0.5 text-xs text-[var(--nd-muted)]">
              No CUDA, no paid APIs, no fabricated metrics. Adapters fail closed to MODEL_NOT_READY until local Codex installs dependencies and data reaches SHADOW_ELIGIBLE.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--nd-border)] text-[var(--nd-muted)]">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Model</th>
                  <th className="px-5 py-2.5 font-medium">Backend</th>
                  <th className="px-5 py-2.5 font-medium">Package</th>
                  <th className="px-5 py-2.5 font-medium">Trained</th>
                  <th className="px-5 py-2.5 font-medium">Status Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nd-border)]">
                {snap.modelAdapters.map((adapter) => (
                  <tr key={adapter.name} className="hover:bg-[var(--nd-surface-hover)] transition-colors">
                    <td className="px-5 py-3 font-medium text-[var(--nd-ink)]">{adapter.name}</td>
                    <td className="px-5 py-3 text-[var(--nd-body)]">{adapter.backend}</td>
                    <td className="px-5 py-3 font-mono text-[var(--nd-muted)]">
                      {adapter.installed ? 'Available' : 'Not installed'}
                    </td>
                    <td className="px-5 py-3 font-mono text-amber-600 dark:text-amber-400">
                      {adapter.trained ? 'Yes' : 'No'}
                    </td>
                    <td className="px-5 py-3 text-[var(--nd-muted)]">{adapter.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === 'modes' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Operating Modes</h2>
            <div className="divide-y divide-[var(--nd-border)] text-xs">
              <div className="py-3 first:pt-0">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-[var(--nd-ink)]">RULE_ONLY</span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">ACTIVE ALLOWED</span>
                </div>
                <p className="mt-1 text-[var(--nd-muted)]">
                  Deterministic Fund Flow Opposite Premium Sniper strategy only. Zero ML influence.
                </p>
              </div>
              <div className="py-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-[var(--nd-ink)]">ML_SHADOW</span>
                  <span className="font-mono text-amber-600 dark:text-amber-400">LOCKED · MODEL_NOT_READY</span>
                </div>
                <p className="mt-1 text-[var(--nd-muted)]">
                  Evaluates &amp; logs candidates into isolated shadow JSONL logs with zero execution authority.
                </p>
              </div>
              <div className="py-3 last:pb-0">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold text-[var(--nd-ink)]">ML_ASSISTED_PAPER</span>
                  <span className="font-mono text-amber-600 dark:text-amber-400">LOCKED · DISARMED</span>
                </div>
                <p className="mt-1 text-[var(--nd-muted)]">
                  Paper-only filtering through existing executionCoordinator and evaluateCentralRisk vetoes. Real-money execution remains permanently blocked.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--nd-border)] bg-[var(--nd-surface)] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--nd-ink)]">Data &amp; Execution Safeguards</h2>
            <ul className="space-y-2.5 text-xs text-[var(--nd-body)]">
              {snap.safetyGuards.map((guard) => (
                <li key={guard} className="border-b border-[var(--nd-border)] pb-2.5 last:border-b-0 last:pb-0">
                  {guard}
                </li>
              ))}
            </ul>
            <p className="pt-2 text-xs text-[var(--nd-muted)]">
              Local sidecar contract: <span className="font-mono">127.0.0.1:8010</span> (<span className="font-mono">/health</span>, <span className="font-mono">/v1/status</span>, <span className="font-mono">/v1/readiness</span>, <span className="font-mono">/v1/modes</span>, <span className="font-mono">/v1/evaluate</span>).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
