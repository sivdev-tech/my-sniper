# NiftyDesk Upstox connection

## Connect from the application

Open the **Automation** tab and use the **Upstox connection** card. It shows whether server credentials are present, whether the current token is valid, and the exact OAuth redirect URI. Select **Connect Upstox** or **Reconnect Upstox**, approve access on Upstox, then return to Automation to verify the session.

The connection card never accepts or displays the API key, API secret or access token. It only displays configuration presence and a masked account identifier after a successful profile check. Connecting Upstox does not arm PAPER trading, turn off the kill switch or enable live trading.

## Local server configuration

Create or edit `~/my-sniper/.env` on the machine running NiftyDesk. Add the values from the Upstox Developer app on that machine only:

```dotenv
UPSTOX_API_KEY=<your app key>
UPSTOX_API_SECRET=<your app secret>
UPSTOX_REDIRECT_URI=http://localhost:3000/api/upstox/callback
```

Register the exact redirect URI shown in Automation in the Upstox Developer Portal. If the application uses a different hostname or port, set `UPSTOX_REDIRECT_URI` to that exact URL and register the same value in Upstox. OAuth redirect URI matching is exact.

Protect the file and restart the local Node server so its environment is reloaded:

```bash
cd ~/my-sniper
chmod 600 .env
PORT=3000 npm run dev
```

For a production local server use the repository's documented `npm run start` command. Do not put credentials in frontend variables, source files, screenshots, support chats or command-line arguments. Do not send them to NiftyDesk support or an assistant.

## What the statuses mean

- **API key / API secret missing:** server-side setup is incomplete. The Connect button is withheld because authorization cannot finish without both.
- **Disconnected:** credentials are available but there is no access token yet. Use Connect.
- **Expired:** Upstox rejected the token. Reconnect and authorize again.
- **Connected:** a read-only Upstox profile request succeeded. This verifies authentication, not instrument entitlement, quote freshness or trading readiness.
- **Error:** the API could not complete the profile request. Refresh after checking connectivity and the Upstox app configuration.

An Upstox access token is short lived and may need a daily reconnect. NiftyDesk stores a returned token server-side in the local environment file with restrictive file permissions. On a hosted/serverless deployment, do not rely on local files for durable token storage; this project has not accepted hosted broker execution.

## Trading safety

Broker connection is separate from monitoring and execution controls. Keep `mode=paper`, `armed=false`, `killSwitch=true`, and `liveTradingEnabled=false`. No OAuth action places an order.
