// base.win sign-up service (Cloudflare Worker). Routes, all under https://base.win/api/:
//   GET  /api/config                    is sign-up open, and the Turnstile site key the form needs
//   GET  /api/check-name?slug=x        is x.base.win free? (reserved names and other sign-ups;
//                                      the DNS check waits for /api/signup, behind Turnstile)
//   POST /api/signup                    validate, record the agreement, return a Stripe Checkout URL
//   POST /api/stripe-webhook            Stripe tells us the payment went through
//   GET  /api/status?id=..&t=..         progress for the status page
//   POST /api/ops/resume?id=..          (ops token) restart a parked or queued signup
// A cron trigger runs provisioning every minute.
import { STEPS, TERMS_VERSION, PLANS } from "./config.js";
import { json, randomId, nowIso, validateSignup, normalizeSlug, slugProblem, d1Store, verifyTurnstile, notifyOps, safeEqual, bearerMatches, signupOpen } from "./lib.js";
import { createCheckout, verifyWebhook } from "./stripe.js";
import { advance, tick, dnsNameExists } from "./provision.js";
import { gaClientId, gaOn, gaSessionId, sendPurchase } from "./analytics.js";

// dns: also ask Cloudflare. Only /api/signup does, behind Turnstile, so the
// open name check can't spend the Cloudflare token's API limit.
async function nameFree(env, store, slug, { dns = false } = {}) {
  const problem = slugProblem(slug);
  if (problem) return { free: false, reason: problem };
  if (await store.slugTaken(slug)) return { free: false, reason: "That address is taken. Try another." };
  if (dns && (await dnsNameExists(env, slug))) return { free: false, reason: "That address is taken. Try another." };
  return { free: true };
}

export async function handle(request, env, ctx, store) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const clientAddr = request.headers.get("cf-connecting-ip") || "";

  // The /start/ page shows its form only when this says open (signupOpen).
  if (request.method === "GET" && path === "/api/config") {
    const open = signupOpen(env);
    return json({ open, turnstile_site_key: open ? String(env.TURNSTILE_SITE_KEY).trim() : null });
  }

  if (request.method === "GET" && path === "/api/check-name") {
    if (!signupOpen(env)) return json({ free: false, reason: "Sign-ups aren't open yet." }, 503);
    return json(await nameFree(env, store, normalizeSlug(url.searchParams.get("slug"))));
  }

  if (request.method === "POST" && path === "/api/signup") {
    if (!signupOpen(env)) return json({ ok: false, errors: { form: "Sign-ups aren't open yet." } }, 503);
    let body;
    try { body = await request.json(); } catch { return json({ ok: false, errors: { form: "Something went wrong. Please try again." } }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, errors: { form: "Something went wrong. Please try again." } }, 400);
    if (body.website) return json({ ok: false, errors: { form: "Please try again." } }, 400); // hidden field bots fill in
    if (!(await verifyTurnstile(env, body.turnstile, clientAddr))) return json({ ok: false, errors: { form: "Please confirm you're not a robot and try again." } }, 400);
    const { data, errors, ok } = validateSignup(body);
    if (!ok) return json({ ok: false, errors }, 422);
    const nf = await nameFree(env, store, data.slug, { dns: true });
    if (!nf.free) return json({ ok: false, errors: { slug: nf.reason } }, 409);

    const row = {
      id: randomId(12), token: randomId(16), created_at: nowIso(), updated_at: nowIso(),
      ...Object.fromEntries(["name", "email", "phone", "org_name", "org_type", "office", "country", "region", "city", "election_date", "slug", "plan"].map((k) => [k, data[k]])),
      terms_version: TERMS_VERSION, terms_accepted_at: nowIso(), terms_ip: clientAddr,
      terms_user_agent: (request.headers.get("user-agent") || "").slice(0, 300),
      status: "awaiting_payment", step: 0, attempts: 0,
    };
    try {
      await store.insert(row);
    } catch {
      // The same address taken a moment ago (the database's unique index).
      return json({ ok: false, errors: { slug: "That address is taken. Try another." } }, 409);
    }
    // Google Analytics' ids for this browser and its visit (analytics.js),
    // kept only while that is set up, and on their own so a database without
    // the columns still takes the sign-up.
    const gaId = gaOn(env) ? gaClientId(body.ga_client_id) : null;
    if (gaId) {
      const sid = gaSessionId(body.ga_session_id);
      try { await store.update(row.id, { ga_client_id: gaId, ...(sid ? { ga_session_id: sid } : {}) }); } catch { /* the columns are added by schema.sql */ }
    }
    try {
      const cs = await createCheckout(env, row);
      await store.update(row.id, { stripe_session_id: cs.id });
      return json({ ok: true, checkout_url: cs.url });
    } catch (e) {
      await notifyOps(env, "Checkout failed", `${row.slug}: ${e.message}`);
      return json({ ok: false, errors: { form: "We couldn't start the payment. Please try again, or contact us." } }, 502);
    }
  }

  if (request.method === "POST" && path === "/api/stripe-webhook") {
    const raw = await request.text();
    const evt = await verifyWebhook(env.STRIPE_WEBHOOK_SECRET, request.headers.get("stripe-signature"), raw);
    if (!evt) return json({ ok: false }, 400);
    const s = evt && evt.data && evt.data.object;
    if ((evt.type === "checkout.session.completed" || evt.type === "checkout.session.async_payment_succeeded") && s && typeof s === "object") {
      const id = String(s.client_reference_id || (s.metadata && s.metadata.signup_id) || "");
      const row = id && (await store.get(id));
      const paid = s.payment_status === "paid" || s.payment_status === "no_payment_required";
      // Only the Checkout session made for this sign-up counts.
      const ours = row && (!row.stripe_session_id || row.stripe_session_id === s.id);
      if (ours && paid && row.status === "awaiting_payment") {
        await store.update(id, { status: "paid", step: 1, stripe_customer_id: s.customer || null, paid_at: nowIso() });
        ctx.waitUntil(advance(env, store, await store.get(id)));
        // The purchase, for Google Analytics: off unless set up, and never in the way.
        ctx.waitUntil(sendPurchase(env, row, s));
      } else if (ours && paid && row.status === "expired" && !row.paid_at) {
        // Paid after the sign-up ran out: noted as paid, and a person sorts it out.
        await store.update(id, { stripe_customer_id: s.customer || null, paid_at: nowIso() });
        await notifyOps(env, `Paid after expiry: ${row.slug}`, `Signup ${row.id} (${row.slug}.base.win, ${row.email}) was paid after it expired. Approve it (POST /api/ops/resume?id=${row.id}; it answers 409 if the address has been taken since) or refund it in Stripe.`);
      }
    }
    return json({ ok: true });
  }

  if (request.method === "GET" && path === "/api/status") {
    const row = await store.get(url.searchParams.get("id") || "");
    if (!row || !safeEqual(row.token, url.searchParams.get("t"))) return json({ ok: false }, 404);
    return json({
      ok: true,
      status: row.status, // awaiting_payment | paid | provisioning | queued_for_review | needs_attention | live | expired
      step: row.step || 0,
      steps: STEPS.map((s) => s.replace("yourname", row.slug)),
      address: `${row.slug}.base.win`,
      plan: PLANS[row.plan] ? PLANS[row.plan].label : row.plan,
    });
  }

  if (request.method === "POST" && path === "/api/ops/resume") {
    if (!(await bearerMatches(request.headers.get("authorization"), env.OPS_TOKEN))) return json({ ok: false }, 401);
    const id = url.searchParams.get("id") || "";
    const row = await store.get(id);
    if (!row) return json({ ok: false }, 404);
    // Only a sign-up that is paid and waiting, or stopped, or paid after it
    // expired: never one not yet paid, nor one already live (that would set
    // it up a second time).
    const paidLate = row.status === "expired" && Boolean(row.paid_at);
    if (!paidLate && !["queued_for_review", "needs_attention", "paid"].includes(row.status)) return json({ ok: false, error: `status is ${row.status}` }, 409);
    // An expired sign-up gave up its address: only if no one has it since.
    if (paidLate && (await store.slugTaken(row.slug))) return json({ ok: false, error: "the address has been taken since; refund it in Stripe" }, 409);
    // Approved by a person: skip the cap check and carry on from wherever it stopped.
    const fields = row.stage && row.stage !== "done"
      ? { status: "provisioning", attempts: 0, error: null, stage_started_at: nowIso() }
      : { status: "provisioning", stage: "db_create", step: 1, attempts: 0, error: null, stage_started_at: nowIso() };
    // Not while a pass is working on it (provision.js advance).
    const now = Date.now();
    if (!(await store.claim(id, new Date(now).toISOString(), new Date(now + 60000).toISOString()))) return json({ ok: false, error: "busy: try again in a minute" }, 409);
    try {
      await store.update(id, fields);
    } catch {
      // The same address taken by an active sign-up (the database's unique index).
      return json({ ok: false, error: "the address has been taken since; refund it in Stripe" }, 409);
    } finally {
      await store.release(id);
    }
    ctx.waitUntil(advance(env, store, await store.get(id)));
    return json({ ok: true });
  }

  return json({ ok: false, error: "not found" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    return handle(request, env, ctx, d1Store(env.DB));
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env, d1Store(env.DB)));
  },
};
