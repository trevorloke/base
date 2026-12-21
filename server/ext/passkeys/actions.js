// Adding and removing your own passkeys (lib/passkeys.js).
//
//   passkey.begin { password, code? }   your password again, and a code from
//                                       your app when two-step sign-in is on:
//                                       a passkey signs in with neither, so
//                                       nobody holding only a signed-in
//                                       screen can add one → { options, ticket }
//   passkey.add { ticket, response, name? }   what the device made → the passkey
//   passkey.remove { id }               one of yours; its device can't sign in after
//
// The slow work (the password's hash, the device's answer checked) is done
// in before(), never while the campaign's write lock is held.
import { z } from 'zod';
import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server';
import { httpError } from '../../actions/util.js';
import { verifyPassword, dummyVerify } from '../../lib/auth.js';
import { makeLimiter } from '../../lib/guard.js';
import { checkCode, codeFails, twoStepRow } from '../../lib/twostep.js';
import { isDemoAccount } from '../../lib/demo.js';
import { newId } from '../../lib/events.js';
import { MAX_PASSKEYS, NAME_MAX, newTicket, originOf, peekTicket, spendTicket } from '../../lib/passkeys.js';

const EVERYONE = ['manager', 'treasurer', 'staff', 'volunteer'];
// Ten wrong passwords for one person in 15 minutes, then a pause.
const passwordFails = makeLimiter({ windowMs: 15 * 60_000, max: 10 });

export const NOT_HERE = 'passkeys need a secure address (https) — open base.win at its own address and try again';
const DEMO_KEEPS = 'The demo can’t change this.';
const WRONG_PASSWORD = 'that password doesn’t match';
const NEED_CODE = 'type the newest code from your authenticator app too';
const WRONG_CODE = 'that code doesn’t match — type the newest code from your app';
const NO_PASSWORD = 'set a password first (Forgot your password? on the sign-in page), then add a passkey';
const DIDNT_WORK = 'that passkey couldn’t be checked — start again';

// What the campaign calls itself on the device's "save a passkey" sheet.
const rpNameOf = (ctx) => `${String(ctx.workspace?.name || 'Campaign').slice(0, 40)} (base.win)`;

export const actions = {
  'passkey.begin': {
    roles: EVERYONE,
    input: z.object({ password: z.string().min(1).max(200), code: z.string().trim().max(40).optional() }),
    before: async (db, ctx, input) => {
      if (isDemoAccount(ctx.user?.email)) throw httpError(409, DEMO_KEEPS);
      if (!originOf(ctx.origin)) throw httpError(400, NOT_HERE);
      const key = `user:${ctx.user.id}`;
      if (passwordFails.count(key) >= 10) throw httpError(429, 'too many wrong passwords — wait 15 minutes, then try again');
      const row = (await db.query('select password_hash from users where id = $1', [ctx.user.id])).rows[0];
      if (!String(row?.password_hash || '').startsWith('scrypt:')) { await dummyVerify(); throw httpError(400, NO_PASSWORD); }
      if (!(await verifyPassword(input.password, row.password_hash))) { passwordFails(key); throw httpError(400, WRONG_PASSWORD); }
      passwordFails.clear(key);
      if (input.code && codeFails(key)) throw httpError(429, 'too many wrong codes — wait 15 minutes, then try again');
      return { ok: true };
    },
    handler: async (tx, ctx, input) => {
      const at = originOf(ctx.origin);
      if ((await twoStepRow(tx, ctx.user.id))?.on_since) {
        if (!input.code) throw httpError(400, NEED_CODE);
        // A code from the app, used up here like any other.
        const r = await checkCode(tx, ctx.user.id, input.code, { allowRecovery: false });
        if (!r.used) throw httpError(400, WRONG_CODE);
      }
      const mine = (await tx.query('select credential_id, transports from passkeys where user_id = $1', [ctx.user.id])).rows;
      if (mine.length >= MAX_PASSKEYS) throw httpError(409, `you have ${MAX_PASSKEYS} passkeys — remove one first`);
      const options = await generateRegistrationOptions({
        rpName: rpNameOf(ctx),
        rpID: at.rpID,
        userName: ctx.user.email,
        userDisplayName: ctx.user.name || ctx.user.email,
        userID: new TextEncoder().encode(ctx.user.id),
        attestationType: 'none',
        // A device that already holds one of yours says so instead of making a second.
        excludeCredentials: mine.map((m) => ({ id: m.credential_id, transports: typeof m.transports === 'string' ? JSON.parse(m.transports) : m.transports })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      const ticket = await newTicket(tx, { kind: 'add', userId: ctx.user.id, challenge: options.challenge, origin: at.origin, rpID: at.rpID });
      return { options, ticket };
    },
  },

  'passkey.add': {
    roles: EVERYONE,
    input: z.object({
      ticket: z.string().max(100),
      response: z.object({ id: z.string().max(1400), rawId: z.string().max(1400), type: z.literal('public-key') }).passthrough(),
      name: z.string().trim().max(NAME_MAX).optional(),
    }),
    before: async (db, ctx, input) => {
      const t = await peekTicket(db, input.ticket, 'add');
      if (!t || t.user_id !== ctx.user.id) throw httpError(400, 'that took too long — start again');
      let v;
      try {
        v = await verifyRegistrationResponse({
          response: input.response,
          expectedChallenge: t.challenge,
          expectedOrigin: t.origin,
          expectedRPID: t.rp_id,
          requireUserVerification: true,
        });
      } catch { throw httpError(400, DIDNT_WORK); }
      if (!v.verified) throw httpError(400, DIDNT_WORK);
      return { t, info: v.registrationInfo };
    },
    handler: async (tx, ctx, input, emit, { t, info }) => {
      if (!(await spendTicket(tx, input.ticket))) throw httpError(400, 'that took too long — start again');
      const cred = info.credential;
      const taken = (await tx.query('select 1 from passkeys where credential_id = $1', [cred.id])).rows[0];
      if (taken) throw httpError(409, 'this device’s passkey is already added');
      const id = newId();
      const name = input.name || 'Passkey';
      await tx.query(
        `insert into passkeys (id, user_id, credential_id, public_key, counter, transports, rp_id, origin, name, backed_up)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, ctx.user.id, cred.id, Buffer.from(cred.publicKey).toString('base64url'), cred.counter || 0,
          JSON.stringify(cred.transports || input.response?.response?.transports || []), t.rp_id, t.origin, name, Boolean(info.credentialBackedUp)],
      );
      emit('passkey', id, 'create', { name, at: t.rp_id });
      return { id, name };
    },
  },

  'passkey.remove': {
    roles: EVERYONE,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const n = await tx.query('delete from passkeys where id = $1 and user_id = $2', [input.id, ctx.user.id]);
      if (n.affectedRows === 0) throw httpError(404, 'passkey not found');
      emit('passkey', input.id, 'void', { removed: true });
      return { removed: input.id };
    },
  },
};
