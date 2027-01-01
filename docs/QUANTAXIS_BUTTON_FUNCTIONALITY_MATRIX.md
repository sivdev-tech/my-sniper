# QuantAxis Button Functionality Matrix

| Area/control | Expected | Actual evidence | Result |
|---|---|---|---|
| Terminal navigation | Opens live terminal | DOM route rendered with Upstox quotes and chart | PASS |
| Fund Flow | Opens three-pane Spot/CE/PE layout | Control present with exact FF OPP levels and Pair ready | PASS / click activation pending safe non-mutating review |
| Standard paper buy | Opens review ticket, requires confirmation and fresh quote | Control present for CE and PE chain rows; source path repaired and isolated lifecycle passes | PASS source / runtime activation BLOCKED |
| 1-click paper buy | Uses one lot and freshest ask/LTP, still respects safety gates | Toggle visible; backend gate rejects disarmed/kill-switch entry | PASS source |
| Orders | Separates canonical paper, legacy, research and observation ledgers | Existing browser smoke evidence and scoped summary tests | PASS |
| Positions | Shows canonical positions and exits | Existing page verified flat; no user position was created | PASS display; live exit click not exercised |
| Exit controls | Confirmation, fresh quote, valid lots, paper-only route | Isolated fixture covers full exit; no live endpoint call | PASS isolated |
| Signals | Observation-only signals, no fabricated fills | Existing signal ledger and regression coverage | PASS |
| Performance | No cross-ledger P&L mixing | Scoped summary test passes | PASS |
| Automation | Worker, scheduler, session mapping and data health | Existing browser/runtime evidence | PASS |
| Settings | PAPER, disarmed, automatic entries off | Browser DOM and API status agree | PASS |
| Backtest | Research-only handoff remains disarmed | Existing browser smoke evidence | PASS |

Responsive layouts and theme states remain covered by the existing UI regression suite; visual screenshots were not used because the previous PNG attachment was explicitly excluded.
