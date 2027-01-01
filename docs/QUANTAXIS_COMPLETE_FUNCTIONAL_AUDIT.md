# QuantAxis Complete Functional Audit

Date: 2027-01-01 IST  
Revision: `9d89dc3`  
Scope: local repository and the already-running local service. No production restart was performed for this audit.

## Executive result

**PASS:** source audit, separated trading permissions, safety gates, isolated manual paper lifecycle, exact Fund Flow mapping, regression suite, TypeScript, build, and browser DOM smoke checks.

**BLOCKED:** activating the newly built browser/API bundle in the running service. The user explicitly prohibited another restart. The running PID therefore remains the previously restarted build; source changes are ready for the next approved maintenance restart.

## Root causes repaired

1. Manual paper orders lost the live quote timestamp while moving from Terminal/chain to the durable API. The backend correctly rejected the request as stale. The draft and instant-buy paths now carry normalized `quoteTime`.
2. A successful durable paper fill navigated to the observation-only Outcomes view, obscuring the canonical position. It now navigates to Positions.
3. The ticket confirmation incorrectly described the canonical SQLite write as browser-only storage. The copy now states that it is a local SQLite paper fill and never a broker order.
4. Generic Dual-Side Sniper contract rows are classified separately from Fund Flow monitored rows; exact Fund Flow selection remains scoped by session, symbol, strategy and contract identity.
5. Manual paper entry permission is now independent from automatic-paper arming. The kill switch remains a higher-priority entry block.

## Verified controls

- Authentication, same-origin mutation protection, worker lease fencing and durable SQLite remain in the backend path.
- Entry gate rejects live mode, kill switch, disarmed paper mode, stale/non-broker data, invalid lots and missing exact contracts.
- Manual entry gate uses `manualPaperEnabled`; automatic strategy entry still uses `armed` and `acceptAllSignals`.
- Paper exits remain separate from live broker order routes and require confirmation, fresh quotes and whole-lot validation.
- Upstox is read-only authenticated in the running service; Telegram is disabled.
- No existing order, fill, position, execution intent or historical record was created, deleted or modified by this audit.

## Runtime evidence

- Service PID `228350`; worker PID `228374`; started `2027-01-01 09:48:02 IST`.
- Listener `127.0.0.1:3000` only.
- Health `ok`; background worker running; SQLite durable storage enabled.
- Ledger: `paper_orders=4`, `fills=4`, `positions=2`, `execution_intents=0`.
- Exact active pair: Spot `NSE_INDEX|Nifty 50`, CE `NSE_FO|44014`, PE `NSE_FO|44042`, expiry `2027-01-05`.
- Current session persisted exact-pair rows: CE `245`, PE `245`; Spot rows available for the current session window: `16`.

## Verification commands/results

- Regression tests: **144/144 PASS** (141 baseline plus 3 isolated manual-paper permission/runtime tests).
- TypeScript: **PASS**.
- Production build: **PASS**.
- `git diff --check`: **PASS**.
- Browser DOM: Terminal, exact strategy levels, option chain, standard/1-click controls, live quote updates and safety state visible.

## Remaining blockers

- A complete current-session report and prior-session reaction conclusion require a full persisted session; they must not be inferred from partial candles.
- The source hotfix requires one future approved service restart before claiming the running PID has loaded it.
