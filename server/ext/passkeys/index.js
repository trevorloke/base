// Passkeys: sign in with your phone or laptop's own unlock, no password and
// no code (lib/passkeys.js has the how; routes/auth.js signs in with one).
//
//   sql        passkeys, passkey_tickets (lib/passkeys.js)
//   actions    passkey.begin { password, code? } · passkey.add · passkey.remove
//   api        GET /passkeys: your own
//
// Sign-ins: never in the export, never on the log beyond that one was
// added or removed, and its name.
import { Hono } from 'hono';
import { PASSKEY_SQL, passkeysOf } from '../../lib/passkeys.js';

export const sql = PASSKEY_SQL;
export { actions } from './actions.js';

export const api = new Hono();
api.get('/passkeys', async (c) => {
  const ctx = c.get('ctx');
  return c.json({ passkeys: await passkeysOf(c.get('db'), ctx.user.id) });
});
