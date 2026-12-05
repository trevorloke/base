// The paid setup fee as a Google Analytics purchase (Measurement Protocol),
// for the browser that signed up: its Analytics id (ga_client_id) and the
// visit's session id (ga_session_id, so the sale joins the visit and the ad
// that brought it) come from the /start/ form, which sends them only after a
// yes to cookies on base.win. Neither is kept while this is off (gaOn).
// Off unless GA_MEASUREMENT_ID and the GA_API_SECRET secret are both set;
// nothing is sent for a sign-up with no id. Only the ids, the amount Stripe
// took, its currency and the Checkout session id are sent: never a name, an
// email, a phone number or an address. It never holds up or fails the
// webhook, and the secret, which rides in the request's address, is never
// logged.

const MP = "https://www.google-analytics.com/mp/collect";
const CLIENT_ID = /^\d+\.\d+$/;

// A client id as Google Analytics writes it (the last two parts of _ga), or null.
export function gaClientId(v) {
  return typeof v === "string" && v.length <= 64 && CLIENT_ID.test(v) ? v : null;
}

// A session id as Google Analytics writes it in its _ga_<stream> cookie, or null.
export function gaSessionId(v) {
  return typeof v === "string" && /^\d{1,20}$/.test(v) ? v : null;
}

const settings = (env) => {
  const id = String((env && env.GA_MEASUREMENT_ID) || "").trim();
  const secret = String((env && env.GA_API_SECRET) || "").trim();
  return /^G-[A-Z0-9]{4,15}$/.test(id) && secret ? { id, secret } : null;
};
// Whether this is set up at all: only then is a browser's id kept.
export const gaOn = (env) => Boolean(settings(env));

// The event, or null when there is nothing to send.
export function purchaseEvent(env, row, session) {
  if (!settings(env) || !row || !gaClientId(row.ga_client_id) || !session) return null;
  const cents = session.amount_total, currency = String(session.currency || "");
  if (!Number.isInteger(cents) || cents < 0 || !/^[a-z]{3}$/i.test(currency) || typeof session.id !== "string" || !session.id) return null;
  const params = { currency: currency.toUpperCase(), value: cents / 100, transaction_id: session.id };
  const sid = gaSessionId(row.ga_session_id);
  if (sid) Object.assign(params, { session_id: sid, engagement_time_msec: 1 });
  return { client_id: row.ga_client_id, events: [{ name: "purchase", params }] };
}

// Sends it; resolves either way, so it can go to ctx.waitUntil as it is.
export async function sendPurchase(env, row, session) {
  try {
    const body = purchaseEvent(env, row, session);
    if (!body) return false;
    const { id, secret } = settings(env);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(`${MP}?measurement_id=${encodeURIComponent(id)}&api_secret=${encodeURIComponent(secret)}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal,
    });
    clearTimeout(timer);
    return r.ok;
  } catch {
    return false; // not reachable: the sale stands, Analytics just doesn't hear of it
  }
}
