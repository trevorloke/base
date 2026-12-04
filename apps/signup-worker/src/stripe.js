import { PLANS, SETUP_FEE_CENTS, SITE } from "./config.js";
import { safeEqual } from "./lib.js";

function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

// One Checkout page: the $19 setup fee, plus the plan's own price if one is configured.
export async function createCheckout(env, row) {
  const plan = PLANS[row.plan];
  const priceId = plan.stripePriceVar ? env[plan.stripePriceVar] : null;
  const lineItems = [
    {
      price_data: {
        currency: "usd",
        unit_amount: SETUP_FEE_CENTS,
        product_data: { name: "base.win setup", description: `One-time setup and launch of ${row.slug}.base.win` },
      },
      quantity: 1,
    },
  ];
  let mode = "payment";
  if (priceId) {
    lineItems.push({ price: priceId, quantity: 1 });
    if (plan.recurring) mode = "subscription";
  }
  const params = {
    mode,
    client_reference_id: row.id,
    customer_email: row.email,
    success_url: `${SITE}/start/status/?id=${row.id}&t=${row.token}`,
    cancel_url: `${SITE}/start/?cancelled=1`,
    metadata: { signup_id: row.id, slug: row.slug, plan: row.plan },
    line_items: Object.fromEntries(lineItems.map((li, i) => [i, li])),
  };
  if (mode === "payment") params.payment_intent_data = { metadata: { signup_id: row.id } };
  else params.subscription_data = { metadata: { signup_id: row.id } };

  const r = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: form(params),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(`stripe ${r.status}: ${d.error && d.error.message}`);
  return { id: d.id, url: d.url };
}

async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Verifies the Stripe-Signature header. Returns the parsed event or null.
// No signing secret set: nothing is believed.
export async function verifyWebhook(secret, header, raw, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !header) return null;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")).filter((p) => p.length === 2 && p[0] !== "v1"));
  const sigs = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(nowSec - t) > toleranceSec) return null;
  const expected = await hmacHex(secret, `${t}.${raw}`);
  if (!sigs.some((s) => safeEqual(s, expected))) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export { hmacHex };
