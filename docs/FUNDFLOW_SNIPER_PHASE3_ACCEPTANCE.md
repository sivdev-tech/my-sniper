# Fund Flow Opposite Premium Sniper — Phase 3 Final Acceptance

**Review date:** 1 January 2027 (Asia/Kolkata)  
**Scope:** historical research, PE/CE symmetry, lifecycle persistence, worker integration, and local UI acceptance  
**Release state:** local research only. PAPER remains disarmed and live execution remains disabled.

## Safety and data boundary

The Phase 3 ledger is observation/research-only. It does not create orders, fills or positions, send Telegram messages, change the Snipper formula, or rewrite historical candles.

The verified safety state is:

- `mode=paper`
- `armed=false`
- `killSwitch=true`
- `acceptAllSignals=false`
- `liveTradingEnabled=false`
- `telegramEnabled=false`
- `snipperForecastTelegramEnabled=false`

The running local service is the existing single `niftydesk.service` worker on port 3000. SQLite worker leasing and fencing remain enabled. No duplicate server was started and the existing market archive was preserved.

## Runtime and broker evidence

The active unit was inspected without restarting it:

- Node executable: `/home/venkat/.nvm/versions/node/v22.23.2/bin/node`
- Startup: `/home/venkat/.nvm/versions/node/v22.23.2/bin/npm run start`
- Working directory: `/home/venkat/my-sniper`
- Port: `3000`
- Environment file: `/home/venkat/.config/niftydesk/niftydesk.env` when present
- Restart policy: `on-failure`, 5-second delay; graceful `SIGINT`; 30-second stop timeout
- Browser-independent worker: confirmed through the systemd process and SQLite heartbeat

Observed runtime responses:

- `/api/health`: `status=ok`, durable SQLite storage and background execution enabled.
- `/api/automation/status`: scheduler `RUNNING`, worker fenced, `armed=false`, broker `AUTHENTICATED`, both `sniper_dual_side` and `fundflow_opposite_premium_sniper` enabled, Telegram disabled.
- `/api/upstox/verify?force=1`: `connected=true`, derivatives enabled, read-only account mask `•••B58`, “Upstox connected and ready”.
- `/api/strategy/fundflow-phase3`: HTTP 200 for the persisted Dec 30 and Dec 31 research sessions.

The active process was intentionally not restarted during this acceptance pass. The PE mapping fix below is validated by the source-level suite and direct SQLite replay; an operator-approved service restart is required before the already-running process can load that final source change.

## Data health and exact contracts

The persisted SQLite records contain complete synchronized sessions:

| Session | Expected | Spot | CE | PE | Synchronized | Completeness |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 Dec 2026 | 75 | 75 | 75 | 75 | 75 | 100% |
| 31 Dec 2026 | 75 | 75 | 75 | 75 | 75 | 100% |

Exact monitored mappings were verified from persisted metadata:

- 30 Dec: NIFTY, expiry `2027-01-05`, strike `25300`, spot `NSE_INDEX|Nifty 50`, CE `NSE_FO|44014`, PE `NSE_FO|44042`, lot size 65.
- 31 Dec: NIFTY, expiry `2027-01-05`, strike `25100`, spot `NSE_INDEX|Nifty 50`, CE `NSE_FO|43995`, PE `NSE_FO|43999`, lot size 65.

The worker heartbeat is persisted as `RUNNING`; broker state is `AUTHENTICATED`; the latest persisted next-session preparation is available for 31 Dec → 1 Jan with Fund Flow 25300 and the exact 25400 CE / 25200 PE reference pair.

## Historical opportunity audit

The replay uses exact synchronized spot, monitored CE and monitored PE candles from SQLite. It does not force a CE/PE balance.

| Session | Raw confirmations | Unique opportunities | Suppressed duplicates | CE / PE opportunities | Eligible research entries |
| --- | ---: | ---: | ---: | ---: | ---: |
| 30 Dec 2026 | 22 | 6 | 16 | 2 / 4 | 1 |
| 31 Dec 2026 | 19 | 6 | 13 | 6 / 0 | 5 |

The key PE finding is now explicit:

- A real implementation defect was fixed: the shared `S3` retest state was always mapped to CE, even when the retest was below L2. `directionFor()` and the synthetic transition path now classify an S3 retest at/under L2 as PE.
- Dec 30 contains four PE retest confirmations at approximately 12:30, 13:05, 13:50 and 14:35 IST. All occurred after the move was already extended below L1, so the documented no-chase rule rejected them before entry. No PE fill is fabricated.
- Dec 31 contains no confirmed PE entry: the bearish spot move did not complete the required PE-rising / CE-weak / opposite-premium confirmation while the move was still risk-valid.
- A stopped CE opportunity does not automatically reverse into PE. A PE entry must independently satisfy level, premium, freshness, reward/risk and cooldown checks.

Representative eligible ledger entries under Balanced + H2/L2 invalidation + next underlying level:

| Date / signal | Option | Entry | Stop | Exit | Result |
| --- | --- | ---: | ---: | ---: | --- |
| 30 Dec 10:50 → 10:55 | CE | ₹221.75 | ₹209.75 | ₹209.75 | STOP, net -₹853 |
| 31 Dec 09:25 → 09:30 | CE | ₹186.15 | ₹174.15 | ₹174.15 | STOP, net -₹853 |
| 31 Dec 10:10 → 10:15 | CE | ₹196.00 | ₹184.00 | ₹184.00 | STOP, net -₹853 |
| 31 Dec 10:50 → 10:55 | CE | ₹181.05 | ₹169.05 | ₹169.05 | STOP, net -₹853 |
| 31 Dec 12:40 → 12:45 | CE | ₹168.90 | ₹156.90 | ₹277.95 | TARGET, net ₹7,015.25 |
| 31 Dec 13:50 → 13:55 | CE | ₹195.00 | ₹183.00 | ₹183.00 | STOP, net -₹853 |

## Replay laboratory

The comparison used the actual 5-minute option candles, next-candle-open entry, one lot of 65, ₹30 per order estimated brokerage, 0.10 premium-point slippage each way, no chase beyond H1/L1, and no automatic reversal. Six stop models × six target models × three confirmation modes were evaluated: **108 combinations**.

Best and worst result in the two-session research sample for each mode:

| Mode | Best combination | Trades W/L | Net | PF | Expectancy | Max DD | Worst combination | Net |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| Aggressive | Option ATR + Fixed premium R:R | 3 · 2/1 | ₹6,407.75 | 4.34 | ₹2,135.92 | ₹1,917.70 | Option swing + Swing trail | -₹5,582.75 |
| Balanced | Option ATR + Fixed premium R:R | 3 · 2/1 | ₹6,407.75 | 4.34 | ₹2,135.92 | ₹1,917.70 | Option swing + Swing trail | -₹5,582.75 |
| Conservative | Option ATR + Fixed premium R:R | 2 · 2/0 | ₹8,284.50 | 9.99 | ₹4,142.25 | ₹0 | Fixed premium + Swing trail | -₹1,405.25 |

The result is a two-session research comparison, not a production recommendation or out-of-sample proof. The engine exposes every supported stop/target selector rather than silently selecting the best historical row.

Default underlying-level research results:

| Session | Eligible | Gross | Costs | Net | Wins / losses | Win rate | PF | Max DD | Avg hold | Avg MFE / MAE |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 Dec 2026 | 1 | -₹780.00 | ₹73.00 | -₹853.00 | 0 / 1 | 0% | 0.00 | ₹853.00 | 0 min | 0.85 / 22.50 |
| 31 Dec 2026 | 5 | ₹3,968.25 | ₹365.00 | ₹3,603.25 | 1 / 4 | 20% | 2.06 | ₹2,559.00 | 8 min | 27.89 / 18.54 |

Stops and targets use their own price domain. Underlying H1/H2/L1/L2 levels are triggers and invalidations, not option-premium fill prices. Same-candle stop/target ambiguity resolves stop-first.

## Worker integration and persistence

The monitoring worker now includes `fundflow_opposite_premium_sniper` in the migrated legacy default strategy list while preserving user-defined strategy lists. It runs observation-only, persists the preparation, exact mappings, ledger and transition events under the existing fenced SQLite lease, and never enters the execution path. The active local settings were updated to include both monitoring strategies with Telegram disabled.

The durable lifecycle is:

`WAITING → CANDIDATE → CONFIRMED → ENTRY_ELIGIBLE → TRACKING → TARGET_REACHED / INVALIDATED / STOPPED / SESSION_CLOSED`

Research states also include retest, reversal candidate/confirmation and cooldown. Restart persistence tests verify that a ledger survives reopening SQLite with zero orders and fills.

## Browser acceptance

Desktop acceptance was performed in the existing local Chrome tab:

- Backtest rendered the Phase 3 panel with mode, stop and target selectors, refresh/loading state, metrics and record-wise opportunity table.
- Selector changes (Conservative, Option ATR, Fixed premium R:R) and refresh completed through the client fetch path.
- Terminal rendered the compact panel and correctly showed unavailable preparation when the selected current session had no persisted preparation.
- The desktop accessibility tree showed no visible horizontal overflow in the Phase 3 panel. The panel uses responsive wrapping, two-column mobile metrics and an isolated horizontal scroll for its record table.

The CUA environment does not expose a viewport-resize capability, so a direct mobile screenshot/interaction pass could not be completed here. Responsive classes were inspected in the rendered components; final mobile visual acceptance remains an environment limitation.

## Validation

- `rtk npm test` — **120 passed, 0 failed, 0 skipped**
- `rtk npm run typecheck` — **PASS**
- `rtk npm run build` — **PASS** (existing Vite `__dirname` compatibility warning only)
- `rtk git diff --check` — **PASS**

Focused regression coverage includes PE symmetry, exact mappings, complete/incomplete sessions, duplicate suppression, actual option replay, risk-budget rejection, same-candle stop ordering, no automatic reversal, restart persistence, worker lease fencing and zero execution side effects.

## Changed files in this phase

- `src/engine/fundflowOppositePremiumSniper.ts` — corrected bearish S3 retest direction mapping.
- `src/engine/fundflowPhase3.ts` — corrected synthetic transition mapping for rejected bearish S3 retests.
- `src/engine/dailyMonitoring.ts` — included Fund Flow observation in migrated legacy defaults.
- `tests/fundflowOppositePremiumSniper.test.ts` — added bearish S3 → PE regression coverage.
- `tests/dailyMonitoring.test.ts` — added legacy-default observation coverage.
- `src/engine/localStore.ts`, `algoEngine.ts`, `src/components/FundFlowPhase3Panel.tsx`, `src/components/GrowwTerminal.tsx`, `src/components/BacktestView.tsx`, `tests/fundflowPhase3.test.ts` — Phase 3 implementation and acceptance work from this iteration.

## Final acceptance matrix

| Gate | Status | Evidence / limitation |
| --- | --- | --- |
| Exact Dec 30/31 historical audit | **PASS** | SQLite sessions are 75/75/75 and the six eligible entries are ledgered without fabricated PE trades. |
| CE/PE symmetric setup classification | **PASS** | Source fix plus regression test; Dec 30 PE confirmations are now visible as rejected extended moves. |
| 108 stop/target/mode comparison | **PASS** | All 3 × 6 × 6 combinations evaluated on exact option candles. |
| Stable lifecycle and restart persistence | **PASS** | Fenced SQLite ledger and zero-order/fill restart tests pass. |
| Worker integration | **PASS** | Fund Flow is enabled in observation-only monitoring settings; heartbeat and scheduler are running. |
| Upstox read-only authentication | **PASS** | Live verification returned connected, derivatives enabled and authenticated account state. |
| Desktop Terminal/Backtest UI | **PASS** | Controls, refresh, loading/unavailable states and record table verified in Chrome. |
| Mobile visual acceptance | **BLOCKED (environment)** | CUA viewport resizing is unavailable; responsive implementation is present but no direct mobile screenshot was possible. |
| Latest source loaded by active process | **DEFERRED** | No restart was performed. Apply the operator-approved restart below before using the final PE mapping in the running worker. |
| Live trading readiness | **BLOCKED by safety** | PAPER, disarmed, kill switch and liveTradingEnabled=false are intentionally preserved. |

## Operator-approved service activation / reload commands

The service is already active in this environment. If you approve loading the final source change, run:

```bash
cd /home/venkat/my-sniper
./scripts/install-user-service.sh
systemctl --user daemon-reload
systemctl --user enable niftydesk.service
systemctl --user restart niftydesk.service
systemctl --user status niftydesk.service --no-pager
curl -sS http://localhost:3000/api/health
```

If the user bus is unavailable, start the same unit from a logged-in user session and inspect `journalctl --user -u niftydesk.service -f`. Do not enable live trading or Telegram as part of this reload.
