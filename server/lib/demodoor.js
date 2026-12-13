// The shared demo's first visit: straight through the demo's door, before
// the app asks anything.
//
// On the public demo with its one shared sample (BASE_ENV=demo, the demo
// account set, no private samples: lib/demo.js), a visitor who opens the
// app with no sign-in used to load it, have it ask /api/auth/me (a 401 in
// their browser's console), and only then be sent through /api/auth/demo by
// the sign-in page (web/src/pages/Login.jsx). Here the server sends a
// signed-out visitor's first page straight to the door instead, so the app
// never asks signed out.
//
// Only there, by name: BASE_ENV must be exactly "demo". Staging also sets
// the demo account (render.yaml) and keeps its own sign-in page, so a
// staging visitor who wants the form is never sent to the demo account. A
// client's server never has the demo account (lib/demo.js reads it on
// staging and the demo only). Where every visitor has a private sample
// (DEMO_SANDBOXES=on) the chooser at /try is the way in, as before.
//
// Never a loop: the door lands the visitor with ?from=door, and a page asked
// with that is served as it is. A browser that keeps no cookie then gets the
// app, signed out, and the sign-in page's own one try and its "The demo
// could not sign you in." (Login.jsx). The app takes ?from=door off the
// address (web/src/main.jsx).
import { getCookie } from 'hono/cookie';
import { SESSION_COOKIE } from './auth.js';
import { envName } from './envname.js';
import { demoEmail } from './demo.js';
import { demoOn } from './demoguard.js';
import { START } from '../demo/kinds/shape.js';

export const FROM_DOOR = 'from=door';
// The sign-in pages and the chooser are left alone (each has its own way in),
// at the field app's address and the desk's; so is anything with a file's name.
const OWN_WAY_IN = /^\/(?:(?:admin|desk|field)\/)?(?:login|signup|join|forgot|reset|try)(?:\/|$)/;
const NOT_A_PAGE = /^\/(?:api|assets|site|site-assets|tiles|hooks|stripe)(?:\/|$)/;

// Whether this server is the shared demo that sends a first visit to its door.
export const doorFirst = () => envName() === 'demo' && Boolean(demoEmail()) && !demoOn();

export const demoDoorFirst = async (c, next) => {
  if (c.req.method !== 'GET' || !doorFirst()) return next();
  const path = c.req.path;
  if (NOT_A_PAGE.test(path) || OWN_WAY_IN.test(path) || /\.[a-z0-9]{1,15}$/i.test(path)) return next();
  if (!/text\/html/i.test(c.req.header('accept') || '')) return next();
  if (getCookie(c, SESSION_COOKIE)) return next();
  if (new URL(c.req.url).searchParams.get('from') === 'door') return next();
  c.header('Cache-Control', 'no-store');
  return c.redirect(`${c.env?.base || ''}/api/auth/demo`, 302);
};

// Where the door lands the demo's manager: on the demo, the desk's who knows
// whom, where every private sample opens (demo/kinds/shape.js START), with the
// mark above; the field app's start everywhere else, as before.
export const doorLanding = (base = '') => (envName() === 'demo' ? `${base}${START}?${FROM_DOOR}` : `${base}/`);
