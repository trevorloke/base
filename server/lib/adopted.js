// Six settings a new organization's own server keeps in its own database
// (server_settings), so its first set-up needs no restart and no call to
// Render: base.win's sign-up sends them in the signed set-up
// (routes/bootstrap.js), they are saved here, and this process takes them
// at once, and again at every start (index.js).
//
//   BASE_PUBLIC_URL     https://<name>.base.win
//   BASE_ORG_NAME       the organization's name
//   BASE_TZ             its time zone
//   BASE_CITY           its city
//   BASE_PROVINCE       two letters, for an organization in Canada
//   BASE_JURISDICTION   its rules (lib/org.js JURISDICTIONS)
//
// Render's own settings always win: a name Render already holds (under its
// name today or its older one) is never changed here, only reported. Every
// reader of these six reads it when it is needed (lib/org.js, lib/calendar.js
// configuredUrl, ext/passwords/reset.js publicBase), so a value taken now
// is used now. BASE_SLATES is read once, when shared/canvass.js loads, so
// it is not one of them.
import { setting } from '@base-win/shared/old-names';
import { JURISDICTIONS } from './org.js';

export const ADOPTABLE = Object.freeze(['BASE_PUBLIC_URL', 'BASE_ORG_NAME', 'BASE_TZ', 'BASE_CITY', 'BASE_PROVINCE', 'BASE_JURISDICTION']);
export const PROVINCE_CODES = Object.freeze(['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);

// Words a person could type: not blank, no line breaks or control characters.
export const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
export const printable = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.length <= max && !CONTROL.test(s);
// https://<label>.base.win exactly: 3 to 40 of a-z and 0-9 with single
// hyphens between them; no path, no trailing slash.
const LABEL = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const publicUrlOk = (v) => {
  const m = /^https:\/\/([a-z0-9-]{3,40})\.base\.win$/.exec(typeof v === 'string' ? v : '');
  return Boolean(m) && LABEL.test(m[1]);
};
const zoneOk = (v) => {
  if (typeof v !== 'string' || !v || v.length > 64) return false;
  try { new Intl.DateTimeFormat(undefined, { timeZone: v }); return true; } catch { return false; }
};
const CHECKS = {
  BASE_PUBLIC_URL: publicUrlOk,
  BASE_ORG_NAME: (v) => printable(v, 120),
  BASE_TZ: zoneOk,
  BASE_CITY: (v) => printable(v, 80),
  BASE_PROVINCE: (v) => PROVINCE_CODES.includes(v),
  // The rules this server knows today.
  BASE_JURISDICTION: (v) => JURISDICTIONS.includes(v),
};
// Whether this server may keep this value under this name.
export const checkAdoptable = (name, value) => Object.hasOwn(CHECKS, name) && CHECKS[name](value);

// Inside the set-up's write: each value, in place of any saved before.
// values: { BASE_TZ: 'America/Vancouver', ... }.
export const saveAdopted = async (tx, values, requestId) => {
  for (const [name, value] of Object.entries(values)) {
    // Never the value in the message: only its name.
    if (!checkAdoptable(name, value)) throw new Error(`saveAdopted: ${name} is not a value this server keeps`);
    await tx.query(
      `insert into server_settings (setting, value, request_id) values ($1, $2, $3)
       on conflict (setting) do update set value = excluded.value, request_id = excluded.request_id, saved_at = now()`,
      [name, value, requestId],
    );
  }
};

// What this process set, and to what: a name whose value has been changed
// since by anything else is no longer this file's to change.
const mine = new Map();
const blank = (v) => v == null || String(v).trim() === '';
const ours = (name) => mine.has(name) && process.env[name] === mine.get(name);

// The saved values into this process, where Render holds none of its own.
// → { adopted: [names now set from the database], render: [names Render
// holds with a value of its own, which wins] }. A name Render holds with
// the same value is in neither: nothing was needed.
export const adoptSaved = async (db) => {
  const rows = (await db.query('select setting, value from server_settings')).rows;
  const saved = new Map(rows.map((r) => [r.setting, r.value]));
  const adopted = [];
  const render = [];
  for (const name of ADOPTABLE) {
    if (!saved.has(name)) continue;
    const value = saved.get(name);
    if (!checkAdoptable(name, value)) continue;
    const held = setting(name);
    if (ours(name) || blank(held)) {
      process.env[name] = value;
      mine.set(name, value);
      adopted.push(name);
    } else if (String(held).trim() !== value) {
      render.push(name);
    }
  }
  return { adopted, render };
};

// For health: the names whose value now comes from this server's database.
// Never a value.
export const adoptedNames = () => ADOPTABLE.filter(ours);

// A ready server reads them again every minute (index.js). While Render
// deploys, the old process and the new one run side by side for a moment:
// a set-up that lands on the old one is saved after the new one has read
// the table at its start, and the new one would otherwise go on without
// the address and place until it next starts. dbOf gives the database; a
// read that fails is tried again next time. → a function that stops it.
export const keepAdopting = (dbOf, { everyMs = 60_000 } = {}) => {
  const t = setInterval(() => { Promise.resolve().then(dbOf).then((db) => adoptSaved(db)).catch(() => {}); }, everyMs);
  t.unref?.();
  return () => clearInterval(t);
};
