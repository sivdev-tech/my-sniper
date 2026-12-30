# Telegram observation alerts

Telegram is disabled by default. Monitoring has an independent stored `telegramEnabled=false` setting, and the server requires all of:

```dotenv
TELEGRAM_ENABLED=false
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

Create a bot using Telegram's official BotFather workflow, add the bot to the intended private chat, and obtain that chat's numeric chat ID. Put values only in the local environment file. Use a restrictive mode (`chmod 600 ~/.config/niftydesk/niftydesk.env`) and restart the local worker after changing environment values. The server validates the configured chat ID as numeric and never returns credentials to the UI.

After credentials are configured and Telegram observation alerts are explicitly enabled in Automation, the fenced worker dispatches persistent outbox rows. Categories include confirmed CE/PE Sniper observations, Upstox authentication blocks, market-data interruption/recovery, and daily summary. Provisional opportunities do not enqueue alerts by default. Messages include the observation-only statement and do not include credentials or account details.

Delivery claims are fenced and durable. The dispatcher sends at most one outbox item per worker tick, retries network/HTTP failures with a bounded exponential schedule, honors Telegram HTTP 429 `retry_after`, and stores each attempt. A crash after Telegram accepts a message but before local acknowledgement can lead to a retry; external Telegram delivery is at-least-once/ambiguous, not exactly-once.

Automated tests inject a mock transport. The Automation Center Telegram Test is independent of monitoring state, market hours and Upstox; it requires the configured Telegram transport and creates a persisted idempotent outbox event before delivery. On 29 December 2026, one user-authorized test message was delivered by the actual local NiftyDesk endpoint and verified in SQLite as one `TELEGRAM_TEST` event with one successful delivery attempt. No credentials were returned by the endpoint or included in logs.
