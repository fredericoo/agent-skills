/**
 * Club-Mate stock monitor — Cloudflare Worker.
 *
 * Runs on an hourly Cron Trigger. Polls the Square Online SKU API for the
 * "Club-Mate 24 x 330 ml" product and sends a brrr.now push notification the
 * moment it flips from out-of-stock to in-stock. A KV latch ensures you get
 * exactly one notification per restock, not one every hour while it stays up.
 *
 * Config lives in wrangler.toml ([vars]); the brrr.now token is a Worker
 * secret (BRRR_TOKEN) so it never lands in source control.
 */

const SKU_API =
  "https://cdn5.editmysite.com/app/store/api/v28/editor/users/139049822" +
  "/sites/982743195728728276/store-locations/LE13W46BNB39R/products/1/skus" +
  "?page=1&per_page=100&include=image,media_files,product,subscriptions" +
  "&cache-version=2026-03-25";

const PRODUCT_URL = "https://www.club-mate.uk/product/club-mate-24-x-330-ml/1";
const LATCH_KEY = "club-mate-24x330:last_state"; // "IN" | "OUT"

/** Fetch the SKU and decide whether it is purchasable right now. */
async function fetchStock() {
  // Bust any edge cache with a unique query param.
  const url = `${SKU_API}&_cb=${Date.now()}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "Cache-Control": "no-cache" },
    cf: { cacheTtl: 0, cacheEverything: false },
  });
  if (!res.ok) throw new Error(`SKU API HTTP ${res.status}`);
  const body = await res.json();
  const sku = body?.data?.[0];
  if (!sku) throw new Error("SKU API returned no data[0]");
  const soldOut = sku.sold_out;
  const inventory = sku.inventory;
  const inStock =
    soldOut === false || (typeof inventory === "number" && inventory > 0);
  return { inStock, inventory, soldOut };
}

/** Send the restock push via brrr.now. */
async function notify(env, inventory) {
  const res = await fetch(`https://api.brrr.now/v1/${env.BRRR_TOKEN}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: `Club-Mate 24 x 330 ml is IN STOCK now (inventory: ${inventory}). Order: ${PRODUCT_URL}`,
      title: "🧉 Club-Mate is in stock!",
      thread_id: "club-mate-stock",
      sound: "upbeat_bells",
      volume: 1,
      interruption_level: "critical",
    }),
  });
  if (!res.ok) throw new Error(`brrr.now HTTP ${res.status}`);
}

/** Core check: poll, compare against the latch, notify on OUT->IN transition. */
async function runCheck(env) {
  const { inStock, inventory, soldOut } = await fetchStock();
  const state = inStock ? "IN" : "OUT";
  const last = env.STOCK_STATE ? await env.STOCK_STATE.get(LATCH_KEY) : null;

  let notified = false;
  if (inStock && last !== "IN") {
    await notify(env, inventory);
    notified = true;
  }
  if (env.STOCK_STATE) await env.STOCK_STATE.put(LATCH_KEY, state);

  return { state, inventory, soldOut, previous: last, notified };
}

export default {
  // Hourly cron entry point.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      runCheck(env).then(
        (r) => console.log("scheduled check:", JSON.stringify(r)),
        (e) => console.error("scheduled check failed:", e.message),
      ),
    );
  },

  // Manual trigger for testing: GET / runs a check and returns the result.
  // GET /?notify=test sends a one-off test push to verify the token.
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.searchParams.get("notify") === "test") {
      await notify(env, "TEST");
      return Response.json({ ok: true, sent: "test notification" });
    }
    try {
      const r = await runCheck(env);
      return Response.json({ ok: true, ...r });
    } catch (e) {
      return Response.json({ ok: false, error: e.message }, { status: 502 });
    }
  },
};
