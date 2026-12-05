// End-to-end test with every outside service faked: node test/run.mjs
import assert from "node:assert/strict";
import { handle } from "../src/index.js";
import { tick, advance } from "../src/provision.js";
import { hmacHex } from "../src/stripe.js";
import { gaClientId, gaSessionId, purchaseEvent } from "../src/analytics.js";

// ---- in-memory store with the same methods as d1Store ----
function memStore() {
  const rows = new Map();
  return {
    rows,
    async slugTaken(slug) { return [...rows.values()].some((r) => r.slug === slug && !["expired", "cancelled"].includes(r.status)); },
    async insert(row) { rows.set(row.id, { ...row }); },
    async get(id) { return rows.has(id) ? { ...rows.get(id) } : null; },
    async update(id, f) { rows.set(id, { ...rows.get(id), ...f, updated_at: new Date().toISOString() }); },
    async due() { return [...rows.values()].filter((r) => ["paid", "provisioning"].includes(r.status)).map((r) => ({ ...r })); },
    // Checked and set with no await between, as D1's single UPDATE does.
    async claim(id, now, until) {
      const r = rows.get(id);
      if (!r || (r.lease_until && r.lease_until >= now)) return false;
      rows.set(id, { ...r, lease_until: until });
      return true;
    },
    async release(id) { if (rows.has(id)) rows.set(id, { ...rows.get(id), lease_until: null }); },
    async countDedicated() { return [...rows.values()].filter((r) => ["provisioning", "live"].includes(r.status)).length; },
    async expireUnpaid() {},
  };
}

// ---- fake outside world ----
const calls = [];
const mpSent = []; // Measurement Protocol posts to Google Analytics
let mpDown = false;
let pgPolls = 0, deployPolls = 0, domainPolls = 0;
let bootstrapStatus = 200;
let serviceUrl = "https://bw-jane-for-council.onrender.com";
let cnameTaken = false; // a record with the name exists already, pointing elsewhere
const fakeFetch = async (input, init = {}) => {
  const url = String(input);
  const method = init.method || "GET";
  calls.push(`${method} ${url}`);
  const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json" } });
  if (url.startsWith("https://challenges.cloudflare.com")) return J({ success: true });
  if (url === "https://api.stripe.com/v1/checkout/sessions") {
    const p = new URLSearchParams(init.body);
    assert.equal(p.get("line_items[0][price_data][unit_amount]"), "1900");
    return J({ id: "cs_test_1", url: "https://checkout.stripe.test/cs_test_1", _mode: p.get("mode") });
  }
  if (url.includes("api.cloudflare.com") && method === "GET") {
    if (url.includes("broken.base.win")) return J({ success: false, errors: [{ code: 10000 }] }, 500);
    return J({ success: true, result: url.includes("taken.base.win") ? [{ id: 1 }] : cnameTaken ? [{ type: "CNAME", content: "someone-else.example.org" }] : [] });
  }
  if (url.includes("api.cloudflare.com") && method === "POST") return cnameTaken ? J({ success: false, errors: [{ code: 81053 }] }, 400) : J({ success: true, result: {} });
  if (url === "https://api.render.com/v1/postgres" && method === "POST") return J({ id: "dpg-1" }, 201);
  if (url === "https://api.render.com/v1/postgres/dpg-1") return J({ id: "dpg-1", status: ++pgPolls < 2 ? "creating" : "available" });
  if (url === "https://api.render.com/v1/postgres/dpg-1/connection-info") return J({ internalConnectionString: "postgres://internal/db" });
  if (url === "https://api.render.com/v1/services" && method === "POST") {
    const b = JSON.parse(init.body);
    assert.equal(b.name, "bw-jane-for-council");
    assert.equal(b.envVars.find((v) => v.key === "DATABASE_URL").value, "postgres://internal/db");
    assert.equal(b.envVars.find((v) => v.key === "PUBLIC_HOST").value, "jane-for-council.base.win");
    return J({ service: { id: "srv-1", serviceDetails: { url: serviceUrl } }, deployId: "dep-1" }, 201);
  }
  if (url.startsWith("https://api.render.com/v1/services/srv-1/deploys")) return J([{ deploy: { id: "dep-1", status: ++deployPolls < 3 ? "build_in_progress" : "live" } }]);
  if (url === "https://api.render.com/v1/services/srv-1/custom-domains" && method === "POST") return J({}, 201);
  if (url.endsWith("/custom-domains/jane-for-council.base.win/verify")) return J({});
  if (url.endsWith("/custom-domains/jane-for-council.base.win")) return J({ verificationStatus: ++domainPolls < 2 ? "unverified" : "verified" });
  if (url === "https://bw-jane-for-council.onrender.com/api/ops/bootstrap") {
    assert.match(init.headers.authorization, /^Bearer [0-9a-f]{48}$/);
    assert.equal(init.redirect, "manual");
    const b = JSON.parse(init.body);
    assert.deepEqual(Object.keys(b).sort(), ["admin", "campaign", "host", "plan", "template", "terms"]);
    assert.equal(b.host, "jane-for-council.base.win");
    return bootstrapStatus === 200 ? J({ sign_in_url: "https://jane-for-council.base.win/welcome/abc" }) : new Response("nope", { status: bootstrapStatus });
  }
  if (url === "https://api.resend.com/emails") return J({ id: "em_1" });
  if (url.startsWith("https://www.google-analytics.com/mp/collect?")) {
    mpSent.push({ url, body: JSON.parse(init.body), headers: init.headers });
    if (mpDown) throw new TypeError("fetch failed");
    return new Response(null, { status: 204 });
  }
  throw new Error("unexpected fetch " + method + " " + url);
};
globalThis.fetch = fakeFetch;

const env = {
  STRIPE_SECRET_KEY: "sk_test", STRIPE_WEBHOOK_SECRET: "whsec_test", RENDER_API_KEY: "rk", RENDER_OWNER_ID: "tea-1",
  RENDER_SERVICE_TEMPLATE: JSON.stringify({ type: "web_service", repo: "https://github.com/example/basewin-app", branch: "main", serviceDetails: { runtime: "node", plan: "starter", region: "oregon", envSpecificDetails: { buildCommand: "npm ci && npm run build", startCommand: "npm start" } }, envVars: [{ key: "DATABASE_URL", value: "{{DATABASE_URL}}" }, { key: "PUBLIC_HOST", value: "{{HOST}}" }, { key: "BOOTSTRAP_SECRET", value: "{{BOOTSTRAP_SECRET}}" }] }),
  CF_API_TOKEN: "cf", CF_ZONE_ID: "zone", TURNSTILE_SECRET: "ts", RESEND_API_KEY: "re", OPS_EMAIL: "ops@example.org", OPS_TOKEN: "ops-token-0123456789abcdef0123456789",
  AUTO_PROVISION: "true", MAX_DEDICATED: "20", SIGNUP_OPEN: "true", TURNSTILE_SITE_KEY: "0x4AAAAAAAtestsitekey", DB: {},
};
const ctxWaits = [];
const ctx = { waitUntil: (p) => ctxWaits.push(p) };
const store = memStore();
const req = (method, path, body, headers = {}) => new Request("https://base.win" + path, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });

// 0. closed unless the operator opened it and everything it needs is set
const configOf = async (e) => (await handle(req("GET", "/api/config"), e, ctx, store)).json();
assert.deepEqual(await configOf(env), { open: true, turnstile_site_key: "0x4AAAAAAAtestsitekey" });
for (const k of ["SIGNUP_OPEN", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "TURNSTILE_SECRET", "RESEND_API_KEY", "OPS_EMAIL", "DB"]) {
  const e = { ...env };
  delete e[k];
  assert.deepEqual(await configOf(e), { open: false, turnstile_site_key: null }, `closed without ${k}`);
}
assert.equal((await configOf({ ...env, SIGNUP_OPEN: "false" })).open, false, "as shipped");
assert.equal((await configOf({ ...env, TURNSTILE_SITE_KEY: "REPLACE_WITH_TURNSTILE_SITE_KEY" })).open, false, "placeholder site key");
let closed = await handle(req("POST", "/api/signup", {}), { ...env, SIGNUP_OPEN: "false" }, ctx, store);
assert.equal(closed.status, 503);
assert.equal(store.rows.size, 0);

// 1. name checks: closed with the form; reserved names and other sign-ups,
// and never a Cloudflare call (that waits for /api/signup, behind Turnstile)
closed = await handle(req("GET", "/api/check-name?slug=jane"), { ...env, SIGNUP_OPEN: "false" }, ctx, store);
assert.equal(closed.status, 503);
assert.equal((await closed.json()).free, false);
const cfBefore = calls.filter((c) => c.includes("api.cloudflare.com")).length;
let r = await (await handle(req("GET", "/api/check-name?slug=admin"), env, ctx, store)).json();
assert.equal(r.free, false, "reserved");
r = await (await handle(req("GET", "/api/check-name?slug=Jane-For-Council"), env, ctx, store)).json();
assert.equal(r.free, true);
r = await (await handle(req("GET", "/api/check-name?slug=" + encodeURIComponent("a.b/../x")), env, ctx, store)).json();
assert.equal(r.free, false, "only letters, numbers and hyphens");
r = await (await handle(req("GET", "/api/check-name?slug=taken"), env, ctx, store)).json();
assert.equal(calls.filter((c) => c.includes("api.cloudflare.com")).length, cfBefore, "no DNS lookup from the open name check");

// 2. invalid form
let res = await handle(req("POST", "/api/signup", { name: "", email: "bad", slug: "x", plan: "nope", turnstile: "tok" }), env, ctx, store);
assert.equal(res.status, 422);
r = await res.json();
assert.ok(r.errors.email && r.errors.slug && r.errors.plan && r.errors.agree);

// 2b. not JSON objects, no Turnstile token, an impossible date, a line break in a name
assert.equal((await handle(req("POST", "/api/signup", "null"), env, ctx, store)).status, 400);
assert.equal((await handle(req("POST", "/api/signup", "[1]"), env, ctx, store)).status, 400);
const base = { name: "Jane Doe", email: "candidate@example.org", org_name: "Jane for Council", org_type: "candidate", office: "City council", country: "Canada", region: "BC", city: "Vancouver", election_date: "2027-10-16", slug: "jane-for-council", plan: "free", agree: true };
assert.equal((await handle(req("POST", "/api/signup", base), env, ctx, store)).status, 400, "no Turnstile token");
res = await handle(req("POST", "/api/signup", { ...base, election_date: "2027-02-30", turnstile: "tok" }), env, ctx, store);
assert.equal(res.status, 422);
assert.ok((await res.json()).errors.election_date);
assert.equal(store.rows.size, 0);

// 2c. the DNS check at sign-up: an existing record, or a lookup that fails, is taken
const dnsForm = { name: "Jane Doe", email: "candidate@example.org", org_name: "Jane for Council", org_type: "candidate", office: "City council", country: "Canada", region: "BC", city: "Vancouver", election_date: "2027-10-16", plan: "free", agree: true, turnstile: "tok" };
for (const slug of ["taken", "broken"]) {
  res = await handle(req("POST", "/api/signup", { ...dnsForm, slug }), env, ctx, store);
  assert.equal(res.status, 409, slug);
  assert.ok((await res.json()).errors.slug, slug);
}
assert.equal(store.rows.size, 0);

// 3. valid form -> checkout
const form = { name: "Jane\r\nBcc: x@example.org Doe", email: "candidate@example.org", org_name: "Jane for Council", org_type: "candidate", office: "City council", country: "Canada", region: "BC", city: "Vancouver", election_date: "2027-10-16", slug: "jane-for-council", plan: "free", agree: true, turnstile: "tok" };
res = await handle(req("POST", "/api/signup", form), env, ctx, store);
r = await res.json();
assert.equal(res.status, 200, JSON.stringify(r));
assert.equal(r.checkout_url, "https://checkout.stripe.test/cs_test_1");
const row0 = [...store.rows.values()][0];
assert.equal(row0.status, "awaiting_payment");
assert.equal(row0.terms_version, "2026-12-04");
assert.ok(!/[\r\n]/.test(row0.name), "no line breaks kept");

// 4. same address can't be taken twice
res = await handle(req("POST", "/api/signup", { ...form, email: "other@example.org" }), env, ctx, store);
assert.equal(res.status, 409);

// 5. webhook with a bad signature is refused
const evt = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_1", client_reference_id: row0.id, payment_status: "paid", customer: "cus_1" } } });
res = await handle(req("POST", "/api/stripe-webhook", evt, { "stripe-signature": "t=1,v1=bad" }), env, ctx, store);
assert.equal(res.status, 400);

// 5b. no signing secret set: nothing is believed, even a "signed" event
const t0 = Math.floor(Date.now() / 1000);
const sig0 = await hmacHex("", `${t0}.${evt}`).catch(() => "x");
res = await handle(req("POST", "/api/stripe-webhook", evt, { "stripe-signature": `t=${t0},v1=${sig0}` }), { ...env, STRIPE_WEBHOOK_SECRET: "" }, ctx, store);
assert.equal(res.status, 400);
// another Checkout session than this sign-up's is ignored
const other = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_other", client_reference_id: row0.id, payment_status: "paid" } } });
const sigO = await hmacHex(env.STRIPE_WEBHOOK_SECRET, `${t0}.${other}`);
res = await handle(req("POST", "/api/stripe-webhook", other, { "stripe-signature": `t=${t0},v1=${sigO}` }), env, ctx, store);
assert.equal(res.status, 200);
assert.equal(store.rows.get(row0.id).status, "awaiting_payment");

// 6. good webhook -> paid -> provisioning starts
const t = Math.floor(Date.now() / 1000);
const sig = await hmacHex(env.STRIPE_WEBHOOK_SECRET, `${t}.${evt}`);
res = await handle(req("POST", "/api/stripe-webhook", evt, { "stripe-signature": `t=${t},v1=${sig}` }), env, ctx, store);
assert.equal(res.status, 200);
await Promise.all(ctxWaits);

// 7. run the cron until live
for (let i = 0; i < 12 && store.rows.get(row0.id).status !== "live"; i++) await tick(env, store);
const done = store.rows.get(row0.id);
assert.equal(done.status, "live", JSON.stringify(done));
assert.equal(done.step, 6);
assert.equal(done.bootstrap_secret, null, "secret cleared");
assert.equal(done.sign_in_url, null, "link cleared");

// 8. status endpoint hides other people's signups and shows progress
res = await handle(req("GET", `/api/status?id=${row0.id}&t=wrong`), env, ctx, store);
assert.equal(res.status, 404);
r = await (await handle(req("GET", `/api/status?id=${row0.id}&t=${row0.token}`), env, ctx, store)).json();
assert.equal(r.status, "live");
assert.ok(r.steps[3].includes("jane-for-council"));

// 8b. ops resume: the token in full, and never a live sign-up
const opsReq = (id, token) => req("POST", `/api/ops/resume?id=${id}`, undefined, token ? { authorization: `Bearer ${token}` } : {});
assert.equal((await handle(opsReq(row0.id), env, ctx, store)).status, 401);
assert.equal((await handle(opsReq(row0.id, env.OPS_TOKEN.slice(0, -1)), env, ctx, store)).status, 401);
assert.equal((await handle(opsReq(row0.id, env.OPS_TOKEN + "x"), env, ctx, store)).status, 401);
assert.equal((await handle(opsReq(row0.id, "short"), { ...env, OPS_TOKEN: "short" }, ctx, store)).status, 401, "a short ops token never works");
assert.equal((await handle(opsReq(row0.id, env.OPS_TOKEN), env, ctx, store)).status, 409, "already live");

// 9. a second signup when the app has no bootstrap endpoint parks instead of looping
bootstrapStatus = 404; pgPolls = 0; deployPolls = 0; domainPolls = 0;
store.rows.get(row0.id).slug = "jane-for-council"; // keep fakes simple: reuse same names
const row2 = { ...row0, id: "second", token: "tok2", status: "paid", stage: null, step: 1, render_pg_id: null, render_service_id: null, service_host: null, bootstrap_secret: null };
store.rows.set("second", row2);
store.rows.get(row0.id).status = "expired"; // free the name for this test
for (let i = 0; i < 12 && !["live", "needs_attention"].includes(store.rows.get("second").status); i++) await tick(env, store);
assert.equal(store.rows.get("second").status, "needs_attention");

// 9b. Render gives an address that isn't onrender.com: the secret is never sent there
const callsBefore = calls.length;
serviceUrl = "https://169.254.169.254";
store.rows.set("fourth", { ...row2, id: "fourth", status: "paid", stage: null, error: null });
store.rows.get("second").status = "expired";
for (let i = 0; i < 12 && !["live", "needs_attention"].includes(store.rows.get("fourth").status); i++) await tick(env, store);
assert.equal(store.rows.get("fourth").status, "needs_attention");
assert.match(store.rows.get("fourth").error, /onrender\.com/);
assert.ok(!calls.slice(callsBefore).some((c) => c.includes("169.254")), "nothing sent to that address");
serviceUrl = "https://bw-jane-for-council.onrender.com";

// 9c. a DNS name someone else already points elsewhere is never taken over
cnameTaken = true; bootstrapStatus = 200; pgPolls = 0; deployPolls = 0;
store.rows.get("fourth").status = "expired";
store.rows.set("fifth", { ...row2, id: "fifth", status: "paid", stage: null, error: null });
for (let i = 0; i < 12 && !["live", "needs_attention"].includes(store.rows.get("fifth").status); i++) await tick(env, store);
assert.equal(store.rows.get("fifth").status, "needs_attention");
assert.match(store.rows.get("fifth").error, /points elsewhere/);
cnameTaken = false;
store.rows.get("fifth").status = "expired";

// 10. the cap queues signups for review
const env2 = { ...env, MAX_DEDICATED: "0" };
store.rows.set("third", { ...row2, id: "third", status: "paid", stage: null });
await tick(env2, store);
assert.equal(store.rows.get("third").status, "queued_for_review");

// 11. as shipped (AUTO_PROVISION unset or "false"), a paid sign-up waits for a person
store.rows.set("sixth", { ...row2, id: "sixth", status: "paid", stage: null });
await tick({ ...env, AUTO_PROVISION: "false" }, store);
assert.equal(store.rows.get("sixth").status, "queued_for_review");

// 12. a person approves a queued sign-up with the ops token
res = await handle(opsReq("sixth", env.OPS_TOKEN), env, ctx, store);
assert.equal(res.status, 200);
assert.notEqual(store.rows.get("sixth").status, "queued_for_review");

// 13. two passes at once (the cron tick and an approval, or the webhook) make one database and one service
await Promise.all(ctxWaits); // step 12's approval, finished first
calls.length = 0; pgPolls = 0; deployPolls = 0; domainPolls = 0; bootstrapStatus = 200;
for (const id of ["third", "sixth"]) store.rows.get(id).status = "expired";
store.rows.set("seventh", { ...row2, id: "seventh", status: "paid", stage: null, error: null, lease_until: null });
for (let i = 0; i < 12 && store.rows.get("seventh").status !== "live"; i++) {
  const row = await store.get("seventh");
  await Promise.all([advance(env, store, row), advance(env, store, row), tick(env, store)]);
}
assert.equal(store.rows.get("seventh").status, "live");
assert.equal(calls.filter((c) => c === "POST https://api.render.com/v1/postgres").length, 1, "one database");
assert.equal(calls.filter((c) => c === "POST https://api.render.com/v1/services").length, 1, "one service");
assert.equal(store.rows.get("seventh").lease_until, null, "let go after each pass");
store.rows.get("seventh").status = "expired";

// 14. paid after it expired: noted as paid, and a person can approve it while the address is free
const late = { ...row2, id: "late", token: "tok8", status: "expired", stage: null, step: 0, paid_at: null, stripe_session_id: "cs_late", lease_until: null };
store.rows.set("late", late);
const lateEvt = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_late", client_reference_id: "late", payment_status: "paid", customer: "cus_8" } } });
const tl = Math.floor(Date.now() / 1000);
res = await handle(req("POST", "/api/stripe-webhook", lateEvt, { "stripe-signature": `t=${tl},v1=${await hmacHex(env.STRIPE_WEBHOOK_SECRET, `${tl}.${lateEvt}`)}` }), env, ctx, store);
assert.equal(res.status, 200);
assert.equal(store.rows.get("late").status, "expired");
assert.ok(store.rows.get("late").paid_at, "the payment is noted");
// someone else holds the address now: 409
store.rows.set("holder", { ...row2, id: "holder", status: "awaiting_payment", lease_until: null });
assert.equal((await handle(opsReq("late", env.OPS_TOKEN), env, ctx, store)).status, 409);
store.rows.get("holder").status = "expired";
// an expired sign-up never paid can't be started
store.rows.set("unpaid", { ...row2, id: "unpaid", status: "expired", paid_at: null, lease_until: null });
assert.equal((await handle(opsReq("unpaid", env.OPS_TOKEN), env, ctx, store)).status, 409);
// the address free again: approved
ctxWaits.length = 0;
res = await handle(opsReq("late", env.OPS_TOKEN), env, ctx, store);
assert.equal(res.status, 200);
await Promise.all(ctxWaits);
assert.ok(["provisioning", "live"].includes(store.rows.get("late").status), store.rows.get("late").status);

// 15. Google Analytics: the paid setup fee as a purchase, only when set up,
// only for a browser that said yes (it sends ga_client_id), never in the way
assert.equal(mpSent.length, 0, "nothing sent to Google as shipped (no GA settings)");
assert.equal(gaClientId("123456789.1700000000"), "123456789.1700000000");
for (const bad of ["", "GA1.1.123.456", "123", "1.2.3", "abc.def", "1.2;x", " 1.2", 12.34, null, "1".repeat(40) + "." + "2".repeat(40)]) assert.equal(gaClientId(bad), null, String(bad));
const GA_ENV = { ...env, GA_MEASUREMENT_ID: "G-8MMHXZZ7DT", GA_API_SECRET: "mp-secret-value" };
const paidEvt = (sid, rowId, extra = {}) => JSON.stringify({ type: "checkout.session.completed", data: { object: { id: sid, client_reference_id: rowId, payment_status: "paid", customer: "cus_9", amount_total: 1900, currency: "usd", ...extra } } });
const hook = async (e, body) => { const tt = Math.floor(Date.now() / 1000); return handle(req("POST", "/api/stripe-webhook", body, { "stripe-signature": `t=${tt},v1=${await hmacHex(e.STRIPE_WEBHOOK_SECRET, `${tt}.${body}`)}` }), e, ctx, store); };
const signUp = async (e, slug, extra) => {
  for (const r0 of store.rows.values()) if (r0.slug === slug) r0.status = "expired";
  const before = new Set(store.rows.keys());
  const res0 = await handle(req("POST", "/api/signup", { ...form, name: "Jane Doe", slug, ...extra }), e, ctx, store);
  assert.equal(res0.status, 200, slug);
  return [...store.rows.values()].find((r0) => !before.has(r0.id));
};
const logs = [];
const realLog = { log: console.log, error: console.error, warn: console.warn };
for (const k of Object.keys(realLog)) console[k] = (...a) => logs.push(a.map(String).join(" "));
try {
  // a valid id is kept; anything else is dropped
  let g = await signUp(GA_ENV, "ga-one", { ga_client_id: "123456789.1700000000" });
  assert.equal(g.ga_client_id, "123456789.1700000000");
  const junk = await signUp(GA_ENV, "ga-junk", { ga_client_id: "jane@example.org" });
  assert.equal(junk.ga_client_id, undefined, "not a client id: dropped");
  // off (as shipped, or half set up): the browser's ids are not even kept
  for (const e of [env, { ...env, GA_MEASUREMENT_ID: "G-8MMHXZZ7DT" }, { ...env, GA_API_SECRET: "mp-secret-value" }]) {
    const off = await signUp(e, "ga-kept-off", { ga_client_id: "123.456", ga_session_id: "1733400000" });
    assert.equal(off.ga_client_id ?? null, null, "no client id kept while off");
    assert.equal(off.ga_session_id ?? null, null, "no session id kept while off");
  }
  // the visit's session id goes with the purchase, so the sale joins the visit that led to it
  const sess = await signUp(GA_ENV, "ga-sess", { ga_client_id: "11.22", ga_session_id: "1733400000" });
  assert.equal(sess.ga_session_id, "1733400000");
  assert.deepEqual(purchaseEvent(GA_ENV, sess, { id: "cs_s", amount_total: 1900, currency: "usd" }).events[0].params,
    { currency: "USD", value: 19, transaction_id: "cs_s", session_id: "1733400000", engagement_time_msec: 1 });
  const badSess = await signUp(GA_ENV, "ga-bad-sess", { ga_client_id: "11.22", ga_session_id: "1733400000; x" });
  assert.equal(badSess.ga_session_id, undefined, "not a session id: dropped");
  assert.equal(gaSessionId("12a"), null);
  assert.equal(gaSessionId(12), null);
  // paid: one purchase, with the amount Stripe took and the Checkout session id, and nothing about the person
  ctxWaits.length = 0;
  assert.equal((await hook(GA_ENV, paidEvt("cs_test_1", g.id))).status, 200);
  await Promise.all(ctxWaits);
  assert.equal(mpSent.length, 1);
  const u = new URL(mpSent[0].url);
  assert.equal(u.origin + u.pathname, "https://www.google-analytics.com/mp/collect");
  assert.equal(u.searchParams.get("measurement_id"), "G-8MMHXZZ7DT");
  assert.equal(u.searchParams.get("api_secret"), "mp-secret-value");
  assert.deepEqual(mpSent[0].body, { client_id: "123456789.1700000000", events: [{ name: "purchase", params: { currency: "USD", value: 19, transaction_id: "cs_test_1" } }] });
  assert.doesNotMatch(JSON.stringify(mpSent[0].body), /jane|example\.org|ga-one|cus_9/i, "no name, email, address or customer id");
  // Stripe's retry of the same event: not counted twice
  ctxWaits.length = 0;
  await hook(GA_ENV, paidEvt("cs_test_1", g.id));
  await Promise.all(ctxWaits);
  assert.equal(mpSent.length, 1, "once per sale");
  // no client id (no yes to cookies): nothing sent
  ctxWaits.length = 0;
  await hook(GA_ENV, paidEvt("cs_test_1", junk.id));
  await Promise.all(ctxWaits);
  assert.equal(store.rows.get(junk.id).status !== "awaiting_payment", true, "still paid");
  assert.equal(mpSent.length, 1, "no id, no event");
  // off unless both settings are there, and the measurement id is one
  for (const [k, v] of [["GA_MEASUREMENT_ID", ""], ["GA_API_SECRET", ""], ["GA_MEASUREMENT_ID", "UA-123-1"], ["GA_MEASUREMENT_ID", "G-1&api_secret=x"]]) {
    g = await signUp(GA_ENV, "ga-off", { ga_client_id: "5.6" });
    ctxWaits.length = 0;
    assert.equal((await hook({ ...GA_ENV, [k]: v }, paidEvt("cs_test_1", g.id))).status, 200);
    await Promise.all(ctxWaits);
    assert.equal(mpSent.length, 1, `off with ${k}=${JSON.stringify(v)}`);
    assert.equal(purchaseEvent({ ...GA_ENV, [k]: v }, g, { id: "cs_x", amount_total: 1900, currency: "usd" }), null);
  }
  // Google not reachable: the webhook answers 200 and the sign-up is paid all the same
  mpDown = true;
  g = await signUp(GA_ENV, "ga-down", { ga_client_id: "7.8" });
  ctxWaits.length = 0;
  assert.equal((await hook(GA_ENV, paidEvt("cs_test_1", g.id))).status, 200);
  await Promise.all(ctxWaits);
  assert.equal(mpSent.length, 2, "tried");
  assert.notEqual(store.rows.get(g.id).status, "awaiting_payment");
  mpDown = false;
  // an amount Stripe didn't give: nothing invented
  assert.equal(purchaseEvent(GA_ENV, g, { id: "cs_x", currency: "usd" }), null);
  assert.equal(purchaseEvent(GA_ENV, g, { id: "cs_x", amount_total: 1900 }), null);
  // a column the database doesn't have yet: the sign-up still goes through
  const strict = { ...store, update: async (id, f) => { if ("ga_client_id" in f) throw new Error("no such column: ga_client_id"); return store.update(id, f); } };
  for (const r0 of store.rows.values()) if (r0.slug === "ga-old-db") r0.status = "expired";
  assert.equal((await handle(req("POST", "/api/signup", { ...form, slug: "ga-old-db", ga_client_id: "9.9" }), GA_ENV, ctx, strict)).status, 200);
} finally {
  Object.assign(console, realLog);
}
assert.ok(!logs.some((l) => l.includes("mp-secret-value")), "the secret is never logged");

console.log("all signup tests passed;", calls.length, "fake calls");
