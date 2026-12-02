// The public demo: the base.win website frames the demo's server
// (demo.base.win) and signs each visitor in as one demo account, with no
// password. Two settings, read only where BASE_ENV is "demo" or "staging"
// by name (lib/envname.js SAMPLE_ENVS: the two servers that hold the sample
// campaign and nothing real). Everywhere else neither is read, whatever the
// settings say: a client's server can't be framed by another site (voter
// data on screen) or opened without a sign-in, and nor can a developer's
// machine.
//   BASE_FRAME_HOSTS   the sites that may frame the app, comma-separated
//                          origins (https://base.win,https://www.base.win)
//   BASE_DEMO_EMAIL    the account every demo visitor is signed in as,
//                          one already in the campaign. A visitor can do
//                          whatever it can, so the campaign must be the
//                          sample one (lib/samplecampaign.js)
import { setting } from '@base-win/shared/old-names';
import { onSampleEnv } from './envname.js';
import { demoOn } from './demoguard.js';

// The demo's next form: every visitor has a private sample of their own
// (lib/demoguard.js says when; DEMO_SANDBOXES=on, on the demo only). There,
// every account is a demo account: each one's address ends @demo.invalid,
// a name no mail can reach.
export { demoOn };
// "This is the demo": the one shared demo account is set (staging and the
// demo today), or every visitor has their own sample.
export const onDemo = () => Boolean(demoEmail()) || demoOn();

// The allow-list: staging and demo. Not "anything but production".
const allowed = () => onSampleEnv();

export const frameHosts = () => {
  if (!allowed()) return [];
  const out = [];
  for (const raw of String(setting('BASE_FRAME_HOSTS') || '').split(',')) {
    let u;
    try { u = new URL(raw.trim()); } catch { continue; }
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') continue;
    if (!out.includes(u.origin)) out.push(u.origin);
  }
  return out;
};

export const demoEmail = () => {
  if (!allowed()) return '';
  const e = String(setting('BASE_DEMO_EMAIL') || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(e) ? e.slice(0, 320) : '';
};

// Whether an address is the demo account's (only on staging and demo).
export const isDemoAccount = (email) => (demoOn() && Boolean(String(email ?? '').trim()))
  || (Boolean(demoEmail()) && String(email ?? '').trim().toLowerCase() === demoEmail());
// The demo account's by its user id.
export const isDemoUser = async (db, userId) => {
  if (!userId) return false;
  if (demoOn()) return true;
  if (!demoEmail()) return false;
  const row = (await db.query('select email from users where id = $1', [userId])).rows[0];
  return isDemoAccount(row?.email);
};
