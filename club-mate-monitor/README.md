# Club-Mate stock monitor (Cloudflare Worker)

Polls the Square Online SKU API for **Club-Mate 24 x 330 ml** once an hour and
sends a [brrr.now](https://brrr.now) push notification the moment it flips from
out-of-stock to in-stock. A KV latch guarantees **one** notification per
restock rather than one every hour while it stays available.

Product page: <https://www.club-mate.uk/product/club-mate-24-x-330-ml/1>

## How it works

- **Data source:** the storefront's own JSON endpoint (`…/skus`), which returns
  `sold_out` and `inventory`. This is the same data the product page renders, so
  it's accurate and cheap — no headless browser needed. A `_cb` timestamp query
  param busts the edge cache on every poll.
- **In stock =** `sold_out === false` **or** `inventory > 0`.
- **Latch:** the last known state (`IN`/`OUT`) is kept in KV. We only notify on
  an `OUT → IN` transition.
- **Schedule:** hourly Cron Trigger (`0 * * * *`).

## Deploy

Requires a Cloudflare account and [`wrangler`](https://developers.cloudflare.com/workers/wrangler/).

```sh
cd club-mate-monitor
npm i -g wrangler          # or: npx wrangler ...
wrangler login

# 1) Create the KV namespace and paste the printed id into wrangler.toml
wrangler kv namespace create STOCK_STATE

# 2) Store the brrr.now token as a secret (not committed to source)
wrangler secret put BRRR_TOKEN
#   paste: br_usr_…

# 3) Ship it
wrangler deploy
```

## Test it

```sh
# Run a real stock check now and see the parsed result:
curl https://club-mate-monitor.<your-subdomain>.workers.dev

# Fire a one-off test push to confirm the token/route works:
curl "https://club-mate-monitor.<your-subdomain>.workers.dev/?notify=test"
```

You can also run the scheduled handler locally:

```sh
wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled"
```

## Notes

- The brrr.now token is a Worker **secret** (`BRRR_TOKEN`); it is never stored in
  this repo.
- If the storefront ever changes its SKU endpoint, update `SKU_API` in
  `src/index.js`.
