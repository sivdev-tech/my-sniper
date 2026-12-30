# GIFT Nifty

The GIFT Nifty page reads the Upstox `GLOBAL_INDEX|SGX NIFTY` global-index instrument and pairs it with the prior NIFTY 50 cash close. Upstox lists this global index feed with approximately 120 seconds of latency; the page shows the exchange quote timestamp and labels the raw futures-to-cash difference as an indication because contract basis is not adjusted.

## Local tracking

When the local server is running and Upstox is connected, it saves an hourly checkpoint at :45 from 15:45 IST through 02:45 IST, plus a 09:14 IST premarket checkpoint on weekdays. Snapshots are stored in `data/gift-nifty-snapshots.json` and are not written by Vercel functions.

The premarket review captures at 09:14 IST. Because Upstox lists approximately 120 seconds of source latency, historical comparisons use the last one-minute candle at or before 09:12 as the value that would have been observable then. It compares that value with the prior NIFTY cash close and checks the indicated direction against the actual NIFTY cash open. The neutral band is 0.10% of the prior NIFTY close, with a minimum of 5 points. It reports direction matches on available sessions; this is a descriptive historical check, not a guaranteed forecast.

If Upstox or the historical minute feed is unavailable, the page shows the missing-source state instead of filling values with modeled prices.
