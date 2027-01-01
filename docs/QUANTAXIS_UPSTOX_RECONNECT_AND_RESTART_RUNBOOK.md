# QuantAxis — Upstox Reconnect & Controlled Restart Runbook

Date: 2027-01-01  
Scope: Local production host procedure for **operator + local Codex**.  
Cloud Status: **NOT EXECUTED** (this cloud environment does not hold broker credentials and does **not** restart the local production worker).

## Security Rules
- Never paste Upstox `API_KEY`, `API_SECRET`, `access_token`, or `.env` contents into chat, docs, or git.
- Never overwrite `data/niftydesk.sqlite` with a backup file.
- Keep `mode='paper'`, `killSwitch=true`, `armed=false`, `manualPaperEnabled=false`, `acceptAllSignals=false`, and `liveTradingEnabled=false` throughout reconnection and validation.

## 1. Upstox Authentication Reconnection Workflow (Local Host)

Existing routes (already wired in `server.ts` and UI):
- `GET /api/upstox/status` — returns session status without exposing tokens.
- `GET /api/upstox/verify?force=1` — verifies current broker token against Upstox profile/market endpoint.
- `POST /api/upstox/auth-url` — generates OAuth login URL using local `UPSTOX_REDIRECT_URI` (defaults to `<origin>/api/upstox/callback`).
- `GET /api/upstox/callback` — completes OAuth exchange server-side and stores session locally in `app_state['broker_session:upstox']`.

Steps for operator:
1. Open the local QuantAxis UI (`http://127.0.0.1:3000/#settings` or `#automation`).
2. Confirm safety banner shows **PAPER · Disarmed · Kill Switch ON · Live Disabled**.
3. Click **Reconnect Upstox** (calls `POST /api/upstox/auth-url` / `/api/upstox/connect`).
4. Complete Upstox OAuth login in the browser (tokens reset daily at 03:30 AM IST).
5. Confirm callback returns cleanly and `GET /api/upstox/verify?force=1` reports `verified: true` and `canonicalStatus: "AUTHENTICATED"`.
6. Do **not** arm auto-paper or disable kill switch after reconnect.

## 2. Controlled Local Restart Procedure (Local Host Only)

Purpose: load already-implemented `POST /api/snipper/validate` forecast provenance endpoint and validate latest production build on local host.

1. **Pre-restart snapshot (read-only backup, never overwrite active DB):**
   ```bash
   mkdir -p data/backups/manual
   cp data/niftydesk.sqlite data/backups/manual/niftydesk-pre-restart-$(date +%Y%m%d-%H%M%S).sqlite
   cp data/algo-state.json data/backups/manual/algo-state-pre-restart-$(date +%Y%m%d-%H%M%S).json
   ```
2. **Verify no open live orders and confirm safety state:**
   ```bash
   curl -s http://127.0.0.1:3000/api/health
   python3 -m quantaxis_ml.db_reconcile
   ```
   Confirm `liveTradingEnabled: false` and `DB integrity: ok`.
3. **Pull/review Codex changes & run local checks (do NOT start while checks fail):**
   ```bash
   npm run typecheck
   npm test
   npm run build
   ```
4. **Restart the local production worker using your existing service manager (e.g., `systemd`):**
   ```bash
   sudo systemctl restart <your-quantaxis-service>
   sudo systemctl status <your-quantaxis-service> --no-pager
   ```
   *(If running via manual process instead of systemd, stop the recorded PID gracefully with `SIGTERM`, confirm port 3000 is released, and launch the configured `start` script.)*
5. **Post-restart verification:**
   ```bash
   curl -s http://127.0.0.1:3000/api/health
   curl -s http://127.0.0.1:3000/api/upstox/verify?force=1
   ```
   Confirm:
   - `status: "ok"` and `liveTradingEnabled: false`
   - `algo-state.json`: `mode='paper'`, `killSwitch=true`, `armed=false`, `manualPaperEnabled=false`, `acceptAllSignals=false`
   - Existing SQLite `paper_orders`, `fills`, `positions` counts are unchanged.
6. **Activate forecast provenance validation for next target session (no orders created):**
   ```bash
   curl -s -X POST http://127.0.0.1:3000/api/snipper/validate \
     -H 'Content-Type: application/json' \
     -d '{"symbol":"NIFTY50"}'
   ```
   Verify response attaches immutable provenance bundle (`validationStatus: "VERIFIED"` only when underlying daily OHLC timestamp + exact CE/PE closing-window candles are archived).

## 3. Rollback Procedure
If `/api/health` fails or unexpected errors appear after restart:
1. Check service logs (`journalctl -u <your-quantaxis-service> -n 100 --no-pager`).
2. Revert code to previous verified commit/branch and rebuild (`npm run build`).
3. Restart service. **Only** restore a DB snapshot manually if `PRAGMA integrity_check` fails.
