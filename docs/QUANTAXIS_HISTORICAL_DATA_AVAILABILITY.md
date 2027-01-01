# QuantAxis Historical Data Availability

Status: **PASS for the three exact sessions; BLOCKED for expansion beyond them with the currently authorized evidence.**

## Exact synchronized sessions

| Session | Spot | CE | PE | Synchronized | Source | Result |
|---|---:|---:|---:|---:|---|---|
| 2026-12-30 | 75 | 75 | 75 | 75 | authorized broker archive | COMPLETE |
| 2026-12-31 | 75 | 75 | 75 | 75 | authorized broker archive | COMPLETE |
| 2027-01-01 | 75 | 75 | 75 | 75 | authorized broker archive | COMPLETE |

The exact pair is strike/session/expiry scoped. No synthetic premiums, substituted expired contracts, paid API or fabricated candle was used.

## Expansion targets

Targets of 20, 60 and 120 sessions could not be truthfully claimed from the available local archive. No additional exact synchronized sessions were recovered in this pass because authenticated broker recovery was unavailable to the task and the user prohibited substituted data. Therefore:

- 20-session target: **BLOCKED**.
- 60-session target: **BLOCKED**.
- 120-session target: **BLOCKED**.
- Forward observation archive: **SUPPORTED**, once the user restores authentication/safety through the application.

Historical recovery remains bounded, broker-source-only and idempotent. A recovered bar may complete an archive and research report, but it is never replayed into a delayed live entry.

## Capital-protection consequence

The three sessions are development data, not independent validation. Performance statistics must not be used to activate an experimental strategy until the archive reaches a predeclared chronological sample and an untouched holdout.
