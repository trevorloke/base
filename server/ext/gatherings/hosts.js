// A house party's host (EVENTS spec 4.19): a supporter on file who sees and
// looks after their own party's guest list — and nothing else — from a link
// of their own, /h/<code> on the website, with no sign-in. The link is kept
// only hashed (gathering_hosts.code_hash); sending a new one ends the old.
// Answers 404 while Events are off.
//
//   gathering.host.set   { gathering_id, person_id | null }  a house party
//                        only (none: any event); a new host (or none) ends
//                        the old link. An event no longer a house party has
//                        no host (gathering.edit), and an old link opens nothing.
//   gathering.host.send  { gathering_id }  a new link, emailed to the host
//                        (the desk is shown it too, to send another way)
//
// What the host may do (eventpages.js /h/<code>, through hostDo): see the
// list (names, places, arrived or not — never an email or a phone, never
// money); add a guest by name (free places, as the desk's "Add a guest");
// give up a guest's free places; check a guest in on the night. The log
// says each was the host's ({ by: 'host' }), never who.
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { newId } from '../../lib/events.js';
import { sendEmail, shiftWhen } from '../../lib/notify.js';
import { DEFAULT_TZ } from '../../lib/org.js';
import { whyNot } from '../../lib/reach.js';
import { mustBeOn, isOn } from './switch.js';
import { gatheringOf } from './issue.js';
import { orderCode, hashToken, CODE_RE } from './codes.js';
import { W } from './words.js';

const DESK = ['manager', 'treasurer', 'staff'];
const parseJ = (v, d) => { if (v && typeof v === 'object') return v; try { return JSON.parse(v); } catch { return d; } };

const live = async (tx, ctx, id) => {
  await mustBeOn(tx, ctx.workspaceId);
  const g = await gatheringOf(tx, ctx.workspaceId, id);
  if (!g || g.shift_deleted_at) throw httpError(404, 'event not found');
  return g;
};

export const hostOf = async (q, ws, gatheringId) => (await q.query(
  `select h.person_id, p.name, p.email, h.code_hash is not null as has_link, h.updated_at
     from gathering_hosts h join persons p on p.id = h.person_id and p.deleted_at is null
    where h.workspace_id = $1 and h.gathering_id = $2`, [ws, gatheringId],
)).rows[0] || null;

// The party a host's link opens, or null (a wrong or ended link, Events off).
export const hostByCode = async (q, ws, code) => {
  if (!CODE_RE.test(String(code || '')) || !(await isOn(q, ws))) return null;
  const h = (await q.query('select gathering_id, person_id from gathering_hosts where workspace_id = $1 and code_hash = $2', [ws, hashToken(code)])).rows[0];
  if (!h) return null;
  const g = await gatheringOf(q, ws, h.gathering_id);
  // A host is a house party's only (spec D.5): an event that became something else has none.
  return g && !g.shift_deleted_at && g.type === 'house_party' ? { g, personId: h.person_id } : null;
};

// The host's view of the list: no contact details, no money.
export const hostList = async (q, ws, gatheringId) => {
  const { attendeeRows } = await import('./api.js');
  const rows = await attendeeRows(q, ws, gatheringId);
  const orders = new Map();
  for (const r of rows) {
    if (!['issued', 'checked_in'].includes(r.status)) continue;
    const o = orders.get(r.order_id) || { order_id: r.order_id, name: r.buyer_name || r.name, free: !(Number(r.order_total_cents) > 0), places: [] };
    o.places.push({ id: r.id, name: r.name, guest: r.guest, in: r.status === 'checked_in' });
    orders.set(r.order_id, o);
  }
  return [...orders.values()];
};

export const hostActions = {
  'gathering.host.set': {
    roles: DESK,
    input: z.object({ gathering_id: z.uuid(), person_id: z.uuid().nullable() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      const had = (await tx.query('select id, person_id from gathering_hosts where workspace_id = $1 and gathering_id = $2', [ws, g.id])).rows[0];
      // No host: whatever the event is now (a link can always be ended).
      if (!input.person_id) {
        if (had) {
          await tx.query('delete from gathering_hosts where id = $1', [had.id]);
          emit('gathering_host', had.id, 'void', { gathering_id: g.id });
        }
        return { host: null };
      }
      if (g.type !== 'house_party') throw httpError(409, W.hostOnlyParty);
      const p = (await tx.query('select id from persons where id = $1 and workspace_id = $2 and deleted_at is null', [input.person_id, ws])).rows[0];
      if (!p) throw httpError(404, 'person not found');
      if (had?.person_id === p.id) return { host: { person_id: p.id } };
      if (had) {
        await tx.query('update gathering_hosts set person_id = $2, code_hash = null, updated_at = now() where id = $1', [had.id, p.id]);
        emit('gathering_host', had.id, 'update', { gathering_id: g.id, person_id: p.id });
      } else {
        const id = newId();
        await tx.query('insert into gathering_hosts (id, workspace_id, gathering_id, person_id) values ($1, $2, $3, $4)', [id, ws, g.id, p.id]);
        emit('gathering_host', id, 'create', { gathering_id: g.id, person_id: p.id });
      }
      return { host: { person_id: p.id } };
    },
  },

  'gathering.host.send': {
    roles: DESK,
    input: z.object({ gathering_id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const ws = ctx.workspaceId;
      const g = await live(tx, ctx, input.gathering_id);
      if (g.type !== 'house_party') throw httpError(409, W.hostOnlyParty);
      const h = (await tx.query(
        `select h.id, h.person_id, p.email, p.name, p.tags from gathering_hosts h join persons p on p.id = h.person_id and p.deleted_at is null
          where h.workspace_id = $1 and h.gathering_id = $2`, [ws, g.id],
      )).rows[0];
      if (!h) throw httpError(409, W.noHost);
      // Who may get it is decided in one place (lib/reach.js). The desk
      // sends it, the host did not ask for it, so it goes as a shift's
      // notice does: never a suppressed or blocked address, nor one tagged
      // do-not-email or do-not-contact. Refused, the desk is shown the link
      // to send another way.
      const mailTo = h.email && !(await whyNot(tx, 'email', 'shift', { workspaceId: ws, email: h.email, personId: h.person_id, tags: parseJ(h.tags, []) })) ? h.email : null;
      const { mainAddress, readSettings } = await import('../site/store.js');
      const base = mainAddress(await readSettings(tx, ws));
      if (!base) throw httpError(409, W.noSiteAddress);
      const code = orderCode();
      await tx.query('update gathering_hosts set code_hash = $2, updated_at = now() where id = $1', [h.id, hashToken(code)]);
      emit('gathering_host', h.id, 'update', { gathering_id: g.id, link: 'new' });
      const w = (await tx.query('select name, settings from workspaces where id = $1', [ws])).rows[0];
      return {
        url: `${base}/h/${code}`, emailed: Boolean(mailTo),
        _mail: mailTo ? { to: mailTo, words: hostWords({ g, url: `${base}/h/${code}`, name: h.name, workspaceName: w?.name || '', tz: parseJ(w?.settings, {})?.tz || DEFAULT_TZ }) } : null,
      };
    },
    after: async (db, ctx, result) => {
      const { _mail: mail, ...rest } = result || {};
      if (mail) await sendEmail({ to: mail.to, subject: mail.words.subject, text: mail.words.text });
      return { result: rest };
    },
  },
};

export const hostWords = ({ g, url, name, workspaceName, tz = DEFAULT_TZ }) => ({
  subject: `Your guest list: ${g.title}`,
  text: [
    `Hi ${String(name || '').split(' ')[0] || 'there'},`,
    '',
    `Thank you for hosting ${g.title}.`,
    shiftWhen(g, g, tz),
    '',
    'Your guest list is here. You can add guests, take people off, and check them in on the night:',
    url,
    '',
    'Keep this link to yourself: anyone with it can see your list.',
    '',
    workspaceName,
  ].join('\n'),
});
