# Fund Flow Opposite Premium Sniper — Phase 1 Acceptance

## Implementation evidence

- Canonical strategy catalog entry: `fundflow_opposite_premium_sniper` / `1.0.0`.
- Shared formula implementation: `src/engine/fundflowOppositePremiumSniper.ts` uses the existing nearest-100 and premium-average helpers.
- Exact contract roles are validated and persisted as separate `reference` and `monitored` rows. Reference strikes may differ; the monitored CE/PE pair must share the Fund Flow strike.
- Preparation records are durable in SQLite under `app_state` keys named `fundflow_opposite_premium_sniper:<sessionDate>`.
- The Algo scan path is fail-closed on non-Upstox spot data, missing preparation, missing exact contract metadata, non-Upstox monitored candles and unsynchronized bars.
- Phase 1 candidates are saved to the signal ledger with predicates, levels, state and `observationOnly=true`; they are excluded from every order/fill path.
- Algo Desk shows the dedicated formula/confirmation panel only when this strategy is selected.

## Regression acceptance

The new regression file covers:

1. Full-precision formula and 31 December values.
2. Reference-vs-monitored contract mapping and key reuse rejection.
3. CE H2 breakout with opposite PE falling below `SNIPPER + 8` and no same-side crossing.
4. Symmetric PE L2 breakdown and values below the threshold.
5. Retest, failed-H2 reversal and incomplete-session blocking.
6. Aggressive, balanced and conservative confirmation behavior.
7. Level registry attachment and risk/reward rejection boundary.

The project suite currently reports **104 passing tests**.

## Validation commands

| Command | Result |
| --- | --- |
| `npm test` | PASS — 104 tests |
| `npm run typecheck` | PASS |
| `npm run build` | PASS — Vite production bundle generated; existing `__dirname` warning only |
| `git diff --check` | PASS |

## Historical validation boundary

No complete 31 December exact reference/monitored Upstox candle set was available in the local database at implementation time. The persisted database currently has monitoring candles for 30 December and no `monitored_contract_pairs` rows for this new strategy. Therefore no 31 December trade count, signal count, win rate or profit claim is made. Deterministic fixtures are the validation evidence until exact broker history is available.

## Explicitly not accepted in Phase 1

- No automatic paper order or fill.
- No live broker order.
- No Telegram trading alert.
- No historical tick reconstruction.
- No fabricated contract key, premium, exit, P&L or target.
- No strategy formula change.
- No Vercel deployment or systemd installation.
