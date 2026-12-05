// Google Analytics on base.win's own CRM (hq.base.win) — and nowhere else.
// The same app runs every client's campaign, whose screens hold voters and
// supporters: there this is off and the app is exactly as it was. It is on
// only where APP_GA_ID is set to a Google tag id (G-…), which only
// base.win's own service has (render.yaml, base-win-hq). Never on staging
// or the demo, whatever is set. INTEGRATIONS.md, "Google Analytics on
// base.win's own CRM".
//
//   gaId          the tag id when on, else null
//   gaHtml        the app's page with the tag high in its <head>: Consent
//                 Mode first (every Google cookie off until the person's
//                 yes, given on hq.base.win itself and kept in its own
//                 localStorage), then the tag, which sends no page view of
//                 its own
//   gaPath        an address as Google may see it: no ?query, no #hash,
//                 every id and token as :id
//   gaCsp         a policy widened by exactly Google's hosts, where it has
//                 the directive at all
//   clientIdOf    "GA1.1.123.456" (the _ga cookie) → "123.456"
//   mpSend        an event from the server (Measurement Protocol): only with
//                 GA_API_SECRET set too and a client id; never throws, never
//                 waits long, never says the secret
//   mpForUser     the same, for a signed-in person, with the client id their
//                 browser gave after a yes to cookies (ext/ga)
import { onSampleEnv } from './envname.js';

export const GA_ID_RE = /^G-[A-Z0-9]{6,12}$/;

// The setting, read exactly: anything but a tag id is off.
export const gaId = (env = process.env) => {
  const id = String(env.APP_GA_ID || '').trim();
  if (!GA_ID_RE.test(id)) return null;
  // Staging and the demo hold made-up campaigns for visitors to try: never.
  if (onSampleEnv(env)) return null;
  return id;
};

// The hosts Google's instructions name, and no others.
export const GA_HOSTS = Object.freeze({
  'script-src': Object.freeze(['https://www.googletagmanager.com']),
  'connect-src': Object.freeze(['https://*.google-analytics.com', 'https://*.analytics.google.com']),
});

// A policy that already limits scripts or connections lets Google's hosts
// through those two; a policy without them (the app's page today: plugins
// and <base> only) is left exactly as it is, since nothing there blocks
// Google. Never a new directive.
export const gaCsp = (csp) => {
  if (!csp) return csp;
  return String(csp).split(';').map((part) => {
    const d = part.trim().split(/\s+/)[0]?.toLowerCase();
    const hosts = GA_HOSTS[d];
    if (!hosts) return part;
    const have = new Set(part.trim().split(/\s+/));
    const more = hosts.filter((h) => !have.has(h));
    return more.length ? `${part.replace(/\s+$/, '')} ${more.join(' ')}` : part;
  }).join(';');
};

// An address as Google may see it. The app's addresses carry what must never
// go to Google: a supporter's id (/people/<id>), a search typed into the
// address (?q=Jane), an invite's token (/join/<token>), a reset link's
// (#t=…). Kept: a path's plain lowercase words (people, settings, a tab's
// name). Everything else is :id. The query and the hash go.
// Written to run as it is in the page too (gaHtml puts its text there), so
// it uses nothing from outside itself.
export function gaPath(path) {
  var segs = String(path == null ? '' : path).split(/[?#]/)[0].split('/');
  for (var i = 1; i < segs.length; i++) {
    var s = segs[i];
    if (!s) continue;
    var word = s.length <= 24 && /^[a-z]+(?:-[a-z]+)*$/.test(s);
    segs[i] = word && !/^(?:join|enter|reset|u|bu)$/.test(segs[i - 1]) ? s : ':id';
  }
  var out = segs.join('/');
  return out.charAt(0) === '/' ? out : '/' + out;
}

// The script that runs first, before the app. Consent Mode's "all denied" is
// the first thing Google hears; a yes already given here (this site's own
// localStorage, which no other *.base.win site can write, unlike a cookie
// for all of base.win) is the second. Every
// event then carries the cleaned address and a title made from it, never the
// page's own address or title, and no page view goes until the app sends one
// for each screen (web/src/ga.js).
const inline = (id) => [
  '(function(){',
  `var w=window,d=document,ID=${JSON.stringify(id)};`,
  'w.dataLayer=w.dataLayer||[];',
  'function gtag(){w.dataLayer.push(arguments);}',
  'w.gtag=gtag;',
  `var path=${gaPath.toString()};`,
  'var said=null;try{said=w.localStorage.getItem("bw-cookies");}catch(e){}',
  'if(said!=="yes"&&said!=="no")said=null;',
  'var all=function(v){return{ad_storage:v,ad_user_data:v,ad_personalization:v,analytics_storage:v};};',
  'gtag("consent","default",all("denied"));',
  'if(said==="yes")gtag("consent","update",all("granted"));',
  'var o=location.origin,p=path(location.pathname),ref="";',
  'try{var u=new URL(d.referrer);ref=u.origin===o?o+path(u.pathname):u.origin+"/";}catch(e){}',
  'gtag("set",{page_location:o+p,page_title:p,page_referrer:ref});',
  'gtag("js",new Date());',
  'gtag("config",ID,{send_page_view:false});',
  'w.__bwGa={id:ID,path:path,said:said};',
  '})();',
].join('');

const TAG_RE = /<script id="bw-ga">[\s\S]*?<\/script>|<script async id="bw-ga-tag"[^>]*><\/script>/g;

// The app's page with the tag in, high in <head> (after its charset); once,
// never twice. No id: the page exactly as it came.
export const gaHtml = (html, id) => {
  if (!id || !GA_ID_RE.test(id)) return html;
  const head = `<script id="bw-ga">${inline(id)}</script>`
    + `<script async id="bw-ga-tag" src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>`;
  const out = html.replace(TAG_RE, '');
  if (/<meta\s+charset=[^>]*>/i.test(out)) return out.replace(/<meta\s+charset=[^>]*>/i, (m) => `${m}${head}`);
  return out.replace(/<head[^>]*>/i, (m) => `${m}${head}`);
};

// The _ga cookie's value ("GA1.1.123456789.1700000000") or a client id
// already cut ("123456789.1700000000") → the client id; anything else, null.
export const clientIdOf = (v) => {
  const s = String(v ?? '').trim();
  const m = /^GA\d+\.\d+\.(\d{1,20}\.\d{1,20})$/.exec(s) || /^(\d{1,20}\.\d{1,20})$/.exec(s);
  return m ? m[1] : null;
};

// ── Server events (Measurement Protocol) ──
// On only with the tag id and GA_API_SECRET both set. GA_DEBUG=on sends to
// Google's checking address instead, which records nothing and answers with
// what it would refuse (said in the log).
export const mpSettings = (env = process.env) => {
  const id = gaId(env);
  const secret = String(env.GA_API_SECRET || '').trim();
  if (!id || !secret) return null;
  return { id, secret, debug: String(env.GA_DEBUG || '').trim() === 'on' };
};

const EVENT_NAME = /^[a-z][a-z0-9_]{0,39}$/;
const MP_TIMEOUT_MS = 3000;

// { clientId, userId, events: [{ name, params }] } → { sent, why }. Never
// throws; the caller does not wait on it (void mpSend(…)). The secret is in
// the address and so the address is never logged, nor the error's own words.
export const mpSend = async ({ clientId, userId = null, events = [] } = {}, {
  env = process.env, fetch: send = globalThis.fetch, timeoutMs = MP_TIMEOUT_MS, log = console,
} = {}) => {
  const s = mpSettings(env);
  if (!s) return { sent: false, why: 'off' };
  const cid = clientIdOf(clientId);
  if (!cid) return { sent: false, why: 'no client id' };
  const list = (Array.isArray(events) ? events : []).filter((e) => EVENT_NAME.test(e?.name || ''))
    .slice(0, 25).map((e) => ({ name: e.name, params: { ...(e.params || {}) } }));
  if (!list.length) return { sent: false, why: 'no event' };
  const body = { client_id: cid, ...(userId ? { user_id: String(userId) } : {}), events: list };
  const url = `https://www.google-analytics.com/${s.debug ? 'debug/' : ''}mp/collect`
    + `?measurement_id=${encodeURIComponent(s.id)}&api_secret=${encodeURIComponent(s.secret)}`;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  try {
    const res = await send(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: stop.signal,
    });
    if (s.debug) {
      const said = await res.json().catch(() => null);
      log.info?.(`base.win: Google Analytics check (GA_DEBUG): ${JSON.stringify(said?.validationMessages ?? said)}`);
    }
    if (!res.ok) {
      log.warn?.(`base.win: Google Analytics event not sent (Google answered ${res.status})`);
      return { sent: false, why: `status ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    const why = err?.name === 'AbortError' || stop.signal.aborted ? 'no answer in time' : 'no connection';
    log.warn?.(`base.win: Google Analytics event not sent (${why})`);
    return { sent: false, why };
  } finally {
    clearTimeout(timer);
  }
};

// For a signed-in person: their id as user_id, and the client id their
// browser gave after a yes (ext/ga). None kept: nothing is sent.
export const mpForUser = async (db, userId, events, opts = {}) => {
  if (!mpSettings(opts.env || process.env) || !userId) return { sent: false, why: 'off' };
  let row = null;
  try {
    row = (await db.query('select client_id from ga_clients where user_id = $1', [userId])).rows[0];
  } catch { /* the table not made yet */ }
  if (!row?.client_id) return { sent: false, why: 'no client id' };
  return mpSend({ clientId: row.client_id, userId, events }, opts);
};
