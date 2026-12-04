// Sets up a paid signup step by step. Each cron tick (every minute) moves each signup forward
// until it has to wait (database starting, app building, domain verifying). Every step is safe to repeat.
import { ROOT_DOMAIN, PLANS } from "./config.js";
import { nowIso, randomId, sendEmail, notifyOps } from "./lib.js";

const RENDER = "https://api.render.com/v1";
const MAX_ATTEMPTS = 5;
const TIMEOUT_MIN = { db_wait: 20, deploy_wait: 40, domain_wait: 30 };
// How long one pass may hold a sign-up. Longer than any pass takes (the
// slowest call times out at 30 s); a pass that dies frees it when it runs out.
const LEASE_MS = 5 * 60 * 1000;

async function render(env, method, path, body) {
  const r = await fetch(RENDER + path, {
    method,
    headers: { authorization: `Bearer ${env.RENDER_API_KEY}`, accept: "application/json", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let d = null;
  try { d = text ? JSON.parse(text) : null; } catch { d = text; }
  if (!r.ok) {
    const e = new Error(`render ${method} ${path} -> ${r.status}: ${typeof d === "string" ? d : JSON.stringify(d)}`);
    e.status = r.status;
    throw e;
  }
  return d;
}

const dnsRecords = async (env, slug) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(env.CF_ZONE_ID)}/dns_records?name=${encodeURIComponent(`${slug}.${ROOT_DOMAIN}`)}`, {
    headers: { authorization: `Bearer ${env.CF_API_TOKEN}` },
  });
  const d = await r.json();
  if (!d.success) throw new Error(`cloudflare dns lookup: ${JSON.stringify(d.errors)}`);
  return d.result || [];
};

async function cloudflareCname(env, slug, target) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(env.CF_ZONE_ID)}/dns_records`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ type: "CNAME", name: `${slug}.${ROOT_DOMAIN}`, content: target, proxied: env.CF_PROXIED === "true", ttl: 1, comment: "base.win signup" }),
  });
  const d = await r.json();
  if (d.success) return;
  // A record with that name already: fine only if it is ours from an earlier
  // attempt. One pointing anywhere else is never taken over.
  if ((d.errors || []).some((e) => [81053, 81057, 81058].includes(e.code))) {
    const mine = (await dnsRecords(env, slug)).some((x) => x.type === "CNAME" && String(x.content).toLowerCase() === target);
    if (mine) return;
    throw new Error(`a DNS record for ${slug}.${ROOT_DOMAIN} already exists and points elsewhere`);
  }
  throw new Error(`cloudflare dns: ${JSON.stringify(d.errors)}`);
}

// Not set up: only the reserved names and earlier sign-ups count. A lookup
// that fails says taken, so a name is never offered on a guess.
export async function dnsNameExists(env, slug) {
  if (!env.CF_API_TOKEN) return false;
  try {
    return (await dnsRecords(env, slug)).length > 0;
  } catch {
    return true;
  }
}

// The new app's own address as Render gave it: <name>.onrender.com and
// nothing else, because the bootstrap secret is sent there.
export const renderHost = (url) => {
  const host = String(url || "").replace(/^https:\/\//, "").replace(/\/$/, "").toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$/.test(host) ? host : null;
};

// The template is your existing client service, written as JSON in RENDER_SERVICE_TEMPLATE.
// {{PLACEHOLDERS}} in env var values are filled in for each new campaign.
function buildService(env, row, vars) {
  const tpl = JSON.parse(env.RENDER_SERVICE_TEMPLATE);
  const fill = (s) => String(s).replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? ""));
  const envVars = (tpl.envVars || []).map((v) => (v.value !== undefined ? { key: v.key, value: fill(v.value) } : v));
  return { ...tpl, type: tpl.type || "web_service", name: `${env.RENDER_NAME_PREFIX || "bw-"}${row.slug}`, ownerId: env.RENDER_OWNER_ID, envVars };
}

const minutesSince = (iso) => (Date.now() - new Date(iso).getTime()) / 60000;

async function move(store, row, fields) {
  Object.assign(row, fields, { attempts: 0, stage_started_at: nowIso() });
  await store.update(row.id, { ...fields, attempts: 0, stage_started_at: nowIso() });
}

async function park(env, store, row, reason) {
  await store.update(row.id, { status: "needs_attention", error: String(reason).slice(0, 900) });
  await notifyOps(env, `Needs attention: ${row.slug}`, `Signup ${row.id} (${row.slug}.base.win, ${row.email}) stopped at stage "${row.stage}".\n\n${reason}\n\nFix the cause, then resume it: POST /api/ops/resume?id=${row.id} with the ops token.`);
  await sendEmail(env, {
    to: row.email,
    subject: "Your base.win setup is taking a little longer",
    text: `Hi ${row.name},\n\nWe're finishing the last part of setting up ${row.slug}.base.win by hand. We'll email you within one business day, and usually much sooner.\n\nYou can see progress at https://base.win/start/status/?id=${row.id}&t=${row.token}\n\nThe base.win team\ngo@base.win`,
  });
}

// One pass over one signup. Returns when it has to wait. Only one pass works
// on a sign-up at a time (the cron tick, an approval and the webhook can
// overlap), and it works from the row as stored, so a server is never made
// twice.
export async function advance(env, store, row) {
  const now = Date.now();
  if (!(await store.claim(row.id, new Date(now).toISOString(), new Date(now + LEASE_MS).toISOString()))) return;
  try {
    const fresh = await store.get(row.id);
    if (fresh) await pass(env, store, fresh);
  } finally {
    await store.release(row.id);
  }
}

async function pass(env, store, row) {
  if (row.status === "paid") {
    const dedicated = await store.countDedicated();
    const max = Number(env.MAX_DEDICATED || 20);
    if (env.AUTO_PROVISION !== "true" || PLANS[row.plan].review || dedicated >= max) {
      await store.update(row.id, { status: "queued_for_review" });
      await notifyOps(env, `Review: ${row.slug}`, `Signup ${row.id} (${row.org_name}, ${row.email}, plan ${row.plan}) is paid and waiting for approval.\nReason: ${env.AUTO_PROVISION !== "true" ? "automatic setup is off" : PLANS[row.plan].review ? "plan needs a quote" : `cap of ${max} dedicated servers reached`}.\nApprove: POST /api/ops/resume?id=${row.id}`);
      await sendEmail(env, { to: row.email, subject: "We've got your base.win sign-up", text: `Hi ${row.name},\n\nThanks for signing up. We'll finish setting up ${row.slug}.base.win within one business day and email you a sign-in link.\n\nProgress: https://base.win/start/status/?id=${row.id}&t=${row.token}\n\nThe base.win team` });
      return;
    }
    await store.update(row.id, { status: "provisioning", stage: "db_create", step: 1, stage_started_at: nowIso(), attempts: 0 });
    Object.assign(row, { status: "provisioning", stage: "db_create", step: 1, stage_started_at: nowIso() });
  }

  for (let guard = 0; guard < 8 && row.status === "provisioning"; guard++) {
    try {
      const limit = TIMEOUT_MIN[row.stage];
      if (limit && minutesSince(row.stage_started_at) > limit) return await park(env, store, row, `Timed out after ${limit} minutes at ${row.stage}.`);

      switch (row.stage) {
        case "db_create": {
          if (!row.render_pg_id) {
            const d = await render(env, "POST", "/postgres", {
              name: `${env.RENDER_NAME_PREFIX || "bw-"}${row.slug}-db`,
              ownerId: env.RENDER_OWNER_ID,
              plan: env.RENDER_PG_PLAN || "basic_256mb",
              region: env.RENDER_REGION || "oregon",
              version: env.RENDER_PG_VERSION || "16",
            });
            await store.update(row.id, { render_pg_id: d.id });
            row.render_pg_id = d.id;
          }
          await move(store, row, { stage: "db_wait" });
          break;
        }
        case "db_wait": {
          const pg = await render(env, "GET", `/postgres/${row.render_pg_id}`);
          if (pg.status !== "available") return;
          await move(store, row, { stage: "svc_create", step: 2 });
          break;
        }
        case "svc_create": {
          if (!row.render_service_id) {
            const ci = await render(env, "GET", `/postgres/${row.render_pg_id}/connection-info`);
            const secret = row.bootstrap_secret || randomId(24);
            const body = buildService(env, row, {
              DATABASE_URL: ci.internalConnectionString,
              SLUG: row.slug,
              HOST: `${row.slug}.${ROOT_DOMAIN}`,
              BOOTSTRAP_SECRET: secret,
              CAMPAIGN_NAME: row.org_name,
              ADMIN_EMAIL: row.email,
            });
            const d = await render(env, "POST", "/services", body);
            const svc = d.service || d;
            const host = renderHost(svc.serviceDetails && svc.serviceDetails.url);
            await store.update(row.id, { render_service_id: svc.id, service_host: host, bootstrap_secret: secret });
            Object.assign(row, { render_service_id: svc.id, service_host: host, bootstrap_secret: secret });
            if (!host) return await park(env, store, row, `Render gave the new service no onrender.com address (${String(svc.serviceDetails && svc.serviceDetails.url).slice(0, 200)}).`);
          }
          await move(store, row, { stage: "deploy_wait" });
          break;
        }
        case "deploy_wait": {
          const list = await render(env, "GET", `/services/${row.render_service_id}/deploys?limit=1`);
          const dep = list && list[0] ? list[0].deploy || list[0] : null;
          if (!dep) return;
          if (["build_failed", "update_failed", "canceled", "deactivated", "pre_deploy_failed"].includes(dep.status)) {
            return await park(env, store, row, `Deploy ${dep.id} ended with status ${dep.status}.`);
          }
          if (dep.status !== "live") return;
          await move(store, row, { stage: "domain_add", step: 3 });
          break;
        }
        case "domain_add": {
          const name = `${row.slug}.${ROOT_DOMAIN}`;
          await cloudflareCname(env, row.slug, row.service_host);
          try {
            await render(env, "POST", `/services/${row.render_service_id}/custom-domains`, { name });
          } catch (e) {
            if (e.status !== 409) throw e; // 409: already added on an earlier attempt
          }
          await move(store, row, { stage: "bootstrap", step: 4 });
          break;
        }
        case "bootstrap": {
          // Calls the new app directly on its onrender.com address, so it doesn't wait for the certificate.
          const host = renderHost(row.service_host);
          if (!host) return await park(env, store, row, `No onrender.com address to send the campaign to (${String(row.service_host).slice(0, 200)}).`);
          if (!row.bootstrap_secret) return await park(env, store, row, "The one-time setup secret is gone, so the campaign can't be added automatically. Add it by hand.");
          const r = await fetch(`https://${host}/api/ops/bootstrap`, {
            method: "POST",
            redirect: "manual", // the secret goes to that address only, never on to another
            signal: AbortSignal.timeout(30000),
            headers: { authorization: `Bearer ${row.bootstrap_secret}`, "content-type": "application/json" },
            body: JSON.stringify({
              host: `${row.slug}.${ROOT_DOMAIN}`,
              plan: row.plan,
              template: row.org_type,
              campaign: { name: row.org_name, type: row.org_type, office: row.office, country: row.country, region: row.region, city: row.city, election_date: row.election_date },
              admin: { name: row.name, email: row.email, phone: row.phone },
              terms: { version: row.terms_version, accepted_at: row.terms_accepted_at },
            }),
          });
          if (r.status === 404 || r.status === 501) return await park(env, store, row, "The app answered 404 at /api/ops/bootstrap: BOOTSTRAP_SECRET isn't set on the new service (32 or more characters), or it runs a release without that endpoint. Add the campaign by hand.");
          // A campaign is there already (an earlier try that answered too late): only a person can make the sign-in link now.
          // Or someone else made one there first: check who before any link goes out.
          if (r.status === 409) return await park(env, store, row, "The app already has a campaign, so no sign-in link came back. It may be from an earlier try that answered too late, or someone else may have claimed the server: check that its manager is this person before sending any password link.");
          if (!r.ok) throw new Error(`bootstrap -> ${r.status}: ${(await r.text()).slice(0, 300)}`);
          const d = await r.json().catch(() => ({}));
          // Only a link on the campaign's own address goes in the email.
          const link = typeof d.sign_in_url === "string" && d.sign_in_url.startsWith(`https://${row.slug}.${ROOT_DOMAIN}/`) ? d.sign_in_url : `https://${row.slug}.${ROOT_DOMAIN}/`;
          // The campaign is made: the secret has done its job, so it goes now.
          await store.update(row.id, { sign_in_url: link, bootstrap_secret: null });
          Object.assign(row, { sign_in_url: link, bootstrap_secret: null });
          try { await render(env, "POST", `/services/${row.render_service_id}/custom-domains/${row.slug}.${ROOT_DOMAIN}/verify`); } catch (_) { /* checked next */ }
          await move(store, row, { stage: "domain_wait" });
          break;
        }
        case "domain_wait": {
          const cd = await render(env, "GET", `/services/${row.render_service_id}/custom-domains/${row.slug}.${ROOT_DOMAIN}`);
          if (cd.verificationStatus !== "verified") {
            try { await render(env, "POST", `/services/${row.render_service_id}/custom-domains/${row.slug}.${ROOT_DOMAIN}/verify`); } catch (_) {}
            return;
          }
          await move(store, row, { stage: "email", step: 5 });
          break;
        }
        case "email": {
          const ok = await sendEmail(env, {
            to: row.email,
            subject: `${row.org_name} is live on base.win`,
            text: `Hi ${row.name},\n\nYour campaign is set up at https://${row.slug}.${ROOT_DOMAIN}\n\nSet your password and sign in here (the link works once):\n${row.sign_in_url}\n\nYour website, roles and a starter plan are ready for you to make your own. Reply to this email any time.\n\nThe base.win team\ngo@base.win`,
          });
          if (!ok && env.RESEND_API_KEY) throw new Error("welcome email failed");
          await store.update(row.id, { status: "live", stage: "done", step: 6, sign_in_url: null, bootstrap_secret: null, live_at: nowIso() });
          row.status = "live";
          await notifyOps(env, `Live: ${row.slug}`, `${row.org_name} (${row.email}) is live at https://${row.slug}.${ROOT_DOMAIN} on plan ${row.plan}.`);
          return;
        }
        default:
          return await park(env, store, row, `Unknown stage ${row.stage}`);
      }
    } catch (e) {
      const attempts = (row.attempts || 0) + 1;
      row.attempts = attempts;
      if (attempts >= MAX_ATTEMPTS) return await park(env, store, row, e.message);
      await store.update(row.id, { attempts, error: String(e.message).slice(0, 900) });
      return;
    }
  }
}

export async function tick(env, store) {
  await store.expireUnpaid(new Date(Date.now() - 24 * 3600 * 1000).toISOString());
  for (const row of await store.due(5)) await advance(env, store, row);
}
