# NIFTYDESK Phase 5 Acceptance

Date: 1 January 2027 (IST)

## Scope

Phase 5 consolidates the professional terminal workflow around one authoritative local SQLite execution ledger. It does not change the Snipper formula, add live trading, enable Telegram, or deploy anything.

## Implementation completed

- Automated PAPER signal entries now cross the same durable `createCanonicalPaperOrder` coordinator used by manual paper tickets. Signal entries use deterministic SHA-256 idempotency keys, exact Upstox contract identity, fresh broker pricing and the existing worker lease/risk gates.
- Canonical position updates are merged back into the SQLite coordinator row instead of creating a second legacy position. Closed canonical positions create one idempotent exit order/fill record, so Orders, Positions and Performance remain consistent after refresh or restart.
- Performance is ledger-only and now reports realized/open/net P&L, wins/losses, win rate, profit factor, expectancy, maximum drawdown, average duration and strategy/CE-vs-PE breakdowns. Derived metrics are `null` when there are no closed trades; they are not fabricated as zero.
- Broker session persistence now distinguishes configured credentials without an access token, token expiry, rate limiting and network disconnection. The UI can explain the cause instead of presenting every failure as a generic connection state after the approved worker reload.
- Terminal now exposes a compact Decision Map with current Spot, orange POC/SNIPPER, H1, H2, L1, L2, feed state, CE/PE synchronized readiness and the next available CE/PE entry, stop and target plan. Existing chart levels and formula are unchanged.
- Performance UI now has a record-oriented execution ledger, derived metrics and setup/option-side summaries. Research and observation remain visibly separate from executable paper performance.
- Existing Orders, Positions, Automation, Settings and Backtest boundaries remain separate. Orders are history; Positions are open exposure; Signals/Backtest are research or observation; Performance is the canonical execution ledger.

## Validation evidence

Independent commands completed:

| Check | Result |
| --- | --- |
| `npm test` | **125 passed, 0 failed, 0 skipped** |
| `npm run typecheck` | **PASS** |
| `npm run build` | **PASS** |
| `git diff --check` | **PASS** |

The build still prints Vite's existing non-fatal native-config-loader warning for `__dirname` in `vite.config.ts`; it does not fail the build and was not changed because the current Vite configuration is otherwise valid.

Phase 5 regression coverage includes:

- canonical ledger performance with no closed trades returning unavailable derived metrics;
- closed-trade win rate, expectancy, duration and breakdown calculations;
- canonical idempotency and one authoritative order/fill/position lifecycle;
- stale/fresh broker gates, whole-lot validation, worker fencing and duplicate scanner prevention;
- incomplete sessions, exact contract mappings, recovery partial-success/failure behavior and zero orders/fills for historical recovery;
- responsive chart/terminal viewport and existing execution safety regressions.

## Runtime and service evidence

The existing user service was inspected without restarting or activating anything:

- Unit: `niftydesk.service`
- Status: active/running
- Working directory: `/home/venkat/my-sniper`
- Node: `/home/venkat/.nvm/versions/node/v22.23.2/bin/node` through npm/tsx
- Startup command: `/home/venkat/.nvm/versions/node/v22.23.2/bin/npm run start`
- Port: 3000, one Node application process owns the listener
- Environment file: `/home/venkat/.config/niftydesk/niftydesk.env`
- SQLite path: `/home/venkat/my-sniper/data/niftydesk.sqlite`
- Restart policy: `Restart=on-failure`, 5-second delay
- Shutdown: `SIGINT`, 30-second timeout
- Fencing: SQLite worker lease/epoch protection is active
- Browser-independent operation: the worker owns scheduler, feed/cache and persistence; the browser is not required for scheduled jobs

The worker heartbeat was current during the check. Persisted schedule was:

`08:45 health · 09:00 calendar · 09:10 prepare · 09:15 observe start · 09:20 first candle check · 15:15 entry cutoff · 15:30 finalize · 15:50 archive · 16:00 report · 16:10 Telegram summary`

The active service was deliberately not restarted. Therefore, the source changes in this iteration are test/build validated and included in the generated API artifact, but the already-running tsx process will load the changed backend code only after a user-approved service restart.

## Broker status and genuine blocker

Read-only broker verification was attempted through the local API. The result was:

- API key: configured
- API secret: configured
- redirect URI: configured
- access token in the **systemd environment**: missing/blank
- persisted broker state: `NOT_CONFIGURED`
- option-chain live feed and exact contract candles: unavailable in the active service

The local project `.env` contains an access token, but the systemd environment file defines `UPSTOX_ACCESS_TOKEN` as blank. Node environment precedence means the blank systemd value prevents the project `.env` value from being used by the service. No credential value was printed, copied or changed.

This is the actual reason the browser showed a modelled/fallback option chain and `Awaiting tick` rows. The UI correctly labels the feed as unavailable/modelled and does not use an old mark for an Instant paper buy.

The active browser was inspected at `/#terminal`, `/#positions`, `/#performance` and `/#automation`. Verified in the UI:

- Decision Map renders Spot, orange POC/SNIPPER, H1/H2/L1/L2 and CE/PE readiness.
- Option chain has Standard and Instant controls and visible paper-buy actions.
- Positions separates open exposure from Orders history and shows unavailable marks distinctly.
- Performance shows ledger-only totals and unavailable derived metrics when no closed executions exist.
- Automation shows 100% persisted candle completeness, worker heartbeat, recovery state, exact monitored contracts, preparation reference, recovery errors, schedule and safety state.

Direct mobile viewport resizing is not available in this desktop browser-control session. Responsive CSS/build checks passed; final mobile acceptance should be performed manually at a narrow viewport using the checklist below.

## Safety state observed

`PAPER · armed=false · killSwitch=true · acceptAllSignals=false · liveTradingEnabled=false`

No real orders, fills, Telegram messages, deployments or trading-history mutations were created by this Phase 5 iteration. The read-only SQLite checkpoint created before source changes is preserved at:

`data/checkpoints/phase5-20270101-053212/niftydesk.sqlite`

SHA-256: `46681bd288b14a2738b7dd79d824b5a51d5487c85376c42f7e9bf9e3be26b626`

## User-approved service activation commands

These commands are intentionally provided but were **not executed**. First correct the access token in the service-owned environment through the user's secure credential process; then approve the restart:

```bash
cd /home/venkat/my-sniper
systemctl --user cat niftydesk.service
systemctl --user daemon-reload
systemctl --user restart niftydesk.service
systemctl --user status niftydesk.service --no-pager
curl -sS http://localhost:3000/api/health
curl -sS http://localhost:3000/api/upstox/verify?force=1
```

If the user bus is unavailable, run the same commands from an active user session after enabling the user manager as appropriate. Do not create a second worker or start another server on port 3000.

## Final acceptance blockers

1. Upstox access token is absent from the systemd service environment, so live option ticks, exact live contract candles and actual broker recovery cannot be verified now.
2. The active service was not restarted without explicit approval; the new backend source must be loaded by the approved restart before unattended execution-path acceptance.
3. Mobile visual acceptance needs a real narrow browser viewport; the layout has responsive rules and passed build/type checks, but no mobile screenshot was claimed here.

After the token is corrected and the service is approved for restart, repeat broker verification, confirm `AUTHENTICATED`, inspect exact CE/PE keys, run the read-only candle/recovery check, and verify that paper execution remains disabled until the user explicitly changes the safety controls.
