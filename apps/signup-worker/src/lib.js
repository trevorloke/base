import { PLANS, ORG_TYPES, RESERVED } from "./config.js";

export const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });

export const randomId = (bytes = 16) => {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
};

export const nowIso = () => new Date().toISOString();

// Compares two strings in time that depends only on their length, so a
// wrong guess can't be narrowed down one character at a time.
export function safeEqual(a, b) {
  a = String(a ?? "");
  b = String(b ?? "");
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const sha256Hex = async (s) => {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

// "Authorization: Bearer <token>" against a secret. Both sides are hashed
// first, so even the secret's length isn't given away. A secret under 32
// characters never matches: a short one could be guessed.
export async function bearerMatches(header, secret) {
  if (!secret || String(secret).length < 32) return false;
  const m = /^Bearer (.+)$/.exec(String(header || ""));
  if (!m) return false;
  return safeEqual(await sha256Hex(m[1]), await sha256Hex(secret));
}

// Whether the /start/ form takes sign-ups: only once an operator has said so
// (SIGNUP_OPEN="true") and everything a paid sign-up needs is set: the
// database, Stripe and its webhook, Turnstile (both keys), and email, so a
// paid sign-up always reaches a person. Anything missing: closed.
export function signupOpen(env) {
  const set = (k) => typeof env[k] === "string" && env[k].trim() !== "";
  const siteKey = String(env.TURNSTILE_SITE_KEY || "").trim();
  return env.SIGNUP_OPEN === "true"
    && Boolean(env.DB)
    && ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "TURNSTILE_SECRET", "RESEND_API_KEY", "OPS_EMAIL"].every(set)
    && siteKey !== "" && !siteKey.startsWith("REPLACE");
}

// ---------- validation ----------
export function normalizeSlug(s) {
  return String(s || "").trim().toLowerCase();
}

export function slugProblem(slug) {
  if (!slug) return "Choose a web address.";
  if (slug.length < 3 || slug.length > 40) return "Use 3 to 40 characters.";
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) return "Use lowercase letters, numbers and hyphens, starting and ending with a letter or number.";
  if (slug.includes("--")) return "Don't use two hyphens in a row.";
  if (RESERVED.has(slug)) return "That address is reserved. Try another.";
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// A real calendar day, written YYYY-MM-DD.
export const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// Line breaks and other control characters out of everything typed: these
// go into email subjects and plain-text emails.
const clean = (v) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

export function validateSignup(b) {
  const errors = {};
  if (!b || typeof b !== "object" || Array.isArray(b)) b = {};
  const t = (k, max = 200) => clean(b[k]).slice(0, max);
  const out = {
    name: t("name", 120),
    email: t("email", 200).toLowerCase(),
    phone: t("phone", 40),
    org_name: t("org_name", 160),
    org_type: t("org_type", 40),
    office: t("office", 160),
    country: t("country", 80),
    region: t("region", 80),
    city: t("city", 120),
    election_date: t("election_date", 10),
    slug: normalizeSlug(b.slug),
    plan: t("plan", 40),
    agree: b.agree === true || b.agree === "on" || b.agree === "true",
  };
  if (!out.name) errors.name = "Enter your name.";
  if (!EMAIL_RE.test(out.email)) errors.email = "Enter a valid email address.";
  if (!out.org_name) errors.org_name = "Enter your campaign or organization's name.";
  if (!ORG_TYPES[out.org_type]) errors.org_type = "Choose what you're running.";
  if (!out.country) errors.country = "Choose a country.";
  if (out.election_date && !isDay(out.election_date)) errors.election_date = "Use a full date.";
  if (out.org_type !== "organization" && !out.election_date) errors.election_date = "Enter your election or deadline date.";
  const sp = slugProblem(out.slug);
  if (sp) errors.slug = sp;
  if (!PLANS[out.plan]) errors.plan = "Choose a plan.";
  if (!out.agree) errors.agree = "You need to accept the User Agreement to continue.";
  return { data: out, errors, ok: Object.keys(errors).length === 0 };
}

// ---------- storage (D1) ----------
// Every column the code may write. Column names go into the SQL itself, so
// any other name is refused rather than trusted (values are always bound).
export const COLUMNS = new Set([
  "id", "token", "created_at", "updated_at", "name", "email", "phone", "org_name", "org_type", "office", "country", "region",
  "city", "election_date", "slug", "plan", "terms_version", "terms_accepted_at", "terms_ip", "terms_user_agent", "status",
  "stage", "stage_started_at", "step", "attempts", "error", "stripe_session_id", "stripe_customer_id", "paid_at",
  "render_pg_id", "render_service_id", "service_host", "bootstrap_secret", "sign_in_url", "live_at", "lease_until",
  "ga_client_id", "ga_session_id",
]);
const columns = (keys) => {
  const bad = keys.filter((k) => !COLUMNS.has(k));
  if (bad.length) throw new Error(`unknown column ${bad[0]}`);
  return keys;
};

// The tests swap this for an in-memory version with the same methods.
export function d1Store(db) {
  return {
    async slugTaken(slug) {
      const r = await db.prepare("SELECT 1 FROM signups WHERE slug = ? AND status NOT IN ('expired','cancelled') LIMIT 1").bind(slug).first();
      return !!r;
    },
    async insert(row) {
      const keys = columns(Object.keys(row));
      await db.prepare(`INSERT INTO signups (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).bind(...keys.map((k) => row[k])).run();
    },
    async get(id) {
      return await db.prepare("SELECT * FROM signups WHERE id = ?").bind(id).first();
    },
    async update(id, fields) {
      fields.updated_at = nowIso();
      const keys = columns(Object.keys(fields));
      await db.prepare(`UPDATE signups SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...keys.map((k) => fields[k]), id).run();
    },
    async due(limit = 5) {
      const r = await db.prepare("SELECT * FROM signups WHERE status IN ('paid','provisioning') ORDER BY updated_at LIMIT ?").bind(limit).all();
      return r.results || [];
    },
    // One pass at a time per sign-up (provision.js): true when this caller
    // now holds the row until `untilIso`; false while another pass holds it.
    async claim(id, nowIsoStr, untilIso) {
      const r = await db.prepare("UPDATE signups SET lease_until = ? WHERE id = ? AND (lease_until IS NULL OR lease_until < ?)").bind(untilIso, id, nowIsoStr).run();
      return Boolean(r && r.meta && r.meta.changes === 1);
    },
    async release(id) {
      await db.prepare("UPDATE signups SET lease_until = NULL WHERE id = ?").bind(id).run();
    },
    async countDedicated() {
      const r = await db.prepare("SELECT COUNT(*) AS n FROM signups WHERE status IN ('provisioning','live')").first();
      return r ? r.n : 0;
    },
    async expireUnpaid(beforeIso) {
      await db.prepare("UPDATE signups SET status = 'expired' WHERE status = 'awaiting_payment' AND created_at < ?").bind(beforeIso).run();
    },
  };
}

// ---------- outside services ----------
// Not set up, or Turnstile can't be reached: no. Sign-up is closed without
// it anyway (signupOpen).
export async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET || !token) return false;
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET);
  body.append("response", String(token).slice(0, 2048));
  if (ip) body.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const d = await r.json();
    return d.success === true;
  } catch {
    return false;
  }
}

export async function sendEmail(env, { to, subject, text }) {
  if (!env.RESEND_API_KEY) {
    console.log("[email not configured]", to, subject);
    return false;
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    // Plain text only, never HTML, so nothing a person typed can become markup.
    body: JSON.stringify({ from: env.EMAIL_FROM || "base.win <go@base.win>", to: [to], subject: clean(subject).slice(0, 200), text }),
  });
  return r.ok;
}

export async function notifyOps(env, subject, text) {
  if (env.OPS_EMAIL) await sendEmail(env, { to: env.OPS_EMAIL, subject: `[base.win signup] ${subject}`, text });
}
