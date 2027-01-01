# QuantAxis UI Acceptance

Date: 2027-01-01  
Repository: `/home/venkat/my-sniper`  
Revision tested: `9d89dc3` plus the preserved local chart-layout correction and session-aware store changes

## Acceptance result

**Desktop UI acceptance: PASS.** The isolated preview ran on `127.0.0.1:4317` with a temporary data directory after the approved production restart. Production port 3000 and the production SQLite files were not used by the preview.

## Page matrix

| Page | Result | Evidence |
| --- | --- | --- |
| Terminal | PASS | QuantAxis shell, chart canvases, OHLC readout, levels, Option Chain and safety banner rendered; main canvases measured 670–745px wide. |
| Orders | PASS | Execution Blotter rendered with source-separated paper/broker sections. |
| Positions | PASS | Positions page rendered with empty-state and MTM/source labels. |
| Signals | PASS | Signal ledger rendered with PAPER/disarmed state. |
| Performance | PASS | Canonical SQLite, legacy Algo, research and observation separation rendered. |
| Backtest | PASS | Backtest Report and chart canvases rendered. |
| Strategy Lab | PASS | Strategy Lab rendered. |
| Actual Option Research | PASS | Persisted CE/PE research page rendered. |
| Historical Market Context | PASS | Long-term research page rendered. |
| SNIPPER Levels | PASS | Levels, session inputs and forecast state rendered. |
| GIFT Nifty | PASS | GIFT Nifty page rendered. |
| Market News | PASS | Market News & Trend Confirmation rendered. |
| Automation | PASS | Local Operations page rendered with observation/safety state. |
| Settings | PASS | Settings, appearance, density, broker and safety sections rendered. |
| Login | NOT REQUIRED | Local preview used loopback development access; production protected endpoints were separately verified to require authentication. |

Every page had the expected heading, no horizontal overflow at the available desktop viewport, and no visible application error text. Browser logs contained only Vite connection messages and the standard React DevTools information message.

## Branding and interaction checks

- QuantAxis title, wordmark and `One Platform. Every Market.` tooltip are present.
- QuantAxis SVG favicon is present.
- Light, Dark and System theme controls changed the root theme state.
- Compact and Comfortable density controls changed the density state.
- Command palette opened and exposed all major navigation targets.
- Notification center opened and showed broker/session status.
- Keyboard shortcut guide opened and listed global and terminal shortcuts.
- Analytics navigation exposed Performance, Backtest, Strategy Lab, Actual Option Research and 15-Year Context.
- Financial values use tabular/fixed-width presentation in the audited views.

## Chart correction

The incoming redesign still contained the previously identified zero-width chart-container regression. The verified local correction in `src/components/GrowwTerminal.tsx` was preserved. After the correction, the terminal chart canvases had non-zero dimensions and the Option Chain remained visible.

## Responsive result

| Target | Result |
| --- | --- |
| Available desktop browser viewport | PASS |
| 1366×768 | BLOCKED — viewport resizing is unavailable in the connected browser surface |
| 1920×1080 | BLOCKED — viewport resizing is unavailable |
| 2560×1440 | BLOCKED — viewport resizing is unavailable |
| 3440×1440 ultrawide | BLOCKED — viewport resizing is unavailable |
| Tablet | BLOCKED — viewport resizing is unavailable |
| Mobile | BLOCKED — viewport resizing is unavailable |

No responsive size is claimed as passed without actually setting that viewport.

## Test results

- `npm test`: **138/138 passed**
- `npm run typecheck`: **PASS**
- `npm run build`: **PASS**
- `git diff --check`: **PASS**

The original 136-test baseline is preserved. Two session-date regression tests were added.

## Review notes

The visual redesign is suitable for desktop review. The fresh post-restart DOM sweep used no prior PNG attachments. Final mobile/tablet acceptance requires a browser runner with explicit viewport control. The approved production reload is complete; the isolated preview was stopped and no deployment or GitHub push was performed.
