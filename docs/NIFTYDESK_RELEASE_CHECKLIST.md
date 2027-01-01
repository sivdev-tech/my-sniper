# NIFTYDESK Release Checklist

Use this checklist for a controlled local release. Every item needs evidence; a green UI alone is not acceptance evidence.

| Gate | Evidence required | Status at Phase 7 |
| --- | --- | --- |
| Source tests | `npm test` with zero failures | PASS — 130 tests after the Phase 7 patches |
| Type safety | `npm run typecheck` | PASS |
| Production build | `npm run build` | PASS |
| Diff hygiene | `git diff --check` | PASS |
| Dependency audit | `npm audit --omit=dev` | One low dev-tool advisory; no moderate/high/critical |
| Safety flags | PAPER, disarmed, kill switch, live disabled | PASS |
| Real broker orders | No order endpoint succeeds while safety is active | PASS by source gates; no live order attempted |
| Worker uniqueness | One listener and one fenced worker | PASS |
| Worker restart | Controlled failure/restart evidence | NOT RUN; requires operator approval |
| Graceful shutdown | SIGINT and clean SQLite close evidence | Source/service configuration verified; live restart not run |
| Research API | Active runtime returns research data | PASS — HTTP 200 after approved reload; two complete sessions |
| Browser pages | Orders, Positions, Signals, Performance, Automation, Terminal | PASS read-only inspection, with stale/legacy data caveats |
| Mobile layout | Manual viewport checks below | NOT VERIFIED by available browser surface |
| Broker session | Active read-only Upstox access token survives/reconnects after restart | BLOCKED — access token missing |
| Observation activation | Explicitly approved observation-only monitoring with valid next job | NOT APPLIED — awaiting approval |
| Forward market session | Complete a regular session without fabricated data | PENDING |
| Release/deploy | Approved artifact and deployment evidence | NOT APPLICABLE; no deployment performed |

## Final local commands

Run each independently from `/home/venkat/my-sniper`:

```bash
npm test
npm run typecheck
npm run build
git diff --check
npm audit --omit=dev
```

If a command is blocked by the environment, record the exact command and its stderr; continue with every other validation. Do not call a blocked dependency a pass.

## Manual browser acceptance

At each viewport, inspect the same flow without changing safety or placing a trade:

1. Open Terminal and confirm the current spot value is visible, candles have bodies/wicks, POC is orange, labels do not overlap, and the chain shows live/stale status.
2. Open the expanded option chain and confirm CE/PE rows, expiry, strike, LTP, OI and buy controls are aligned.
3. Open an order ticket and confirm Standard and Instant are distinct, lot quantity is whole-lot only, and the button states explain why an order is blocked.
4. Navigate Orders → Positions → Signals → Performance → Automation → Backtest. Confirm Orders contains order history, Positions contains only open exposure, and Performance uses the canonical ledger.
5. On Automation, confirm data health, exact monitored contracts, heartbeat, broker status, recovery state, schedule and safety flags.
6. On Backtest, confirm actual option research clearly says unavailable/insufficient when the API is unavailable; no estimated value may be presented as actual option evidence.

Required viewport sizes: 375×812, 390×844, 768×1024 and a desktop width of at least 1280px. Check horizontal scrolling only inside tables/chain panels, no page-wide overflow, readable controls, sticky headers, and no clipped buy/recovery buttons.

## Release decision

Do not label NIFTYDESK unattended-ready, live-ready or research-validated until the blocked active-runtime reload, a forward session, mobile checks and the stated research sample threshold are complete.
