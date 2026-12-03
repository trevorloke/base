// The ticket email (EVENTS spec 4.9): sent to the buyer once their places
// are issued — the order's own link (/t/<order code>), each place's QR (its
// /k/<ticket code> address, drawn as an HTML table so every mail app shows
// it) and short code, the event in a calendar file. The online link and a
// house party's address are in it: the buyer has a place.
//
//   queueTicketEmail(tx, ws, orderId, { base })
//       in the write that issues the order. base: the website's address the
//       order came through ('https://example.org', 'http://host/site'), for
//       the links. Nothing is queued while the switch is off.
//   gathering.ticketEmail { order_id, base }  the job.
//
// A code is stored only hashed, so the job makes the order a new code (and
// so new ticket codes, codes.js seatCode) as it sends: the email is the one
// place a code is ever written. Sent again (the desk's "Send their places
// again"), the older links stop working.
//
// Who gets it: the buyer only, at the email on their record, unless that
// address bounced or reported spam (a link they asked for themselves always
// goes otherwise: lib/reach.js 'self'). Guests the buyer named get nothing
// [FA/lawyer to confirm: CASL, spec 4.7]. While the switch is off the job
// sends nothing and writes nothing.
import { createHash } from 'node:crypto';
import { icsCalendar } from '@base-win/shared/ics';
import { whereWords } from '@base-win/shared/shiftkinds';
import { runAction } from '../../lib/events.js';
import { enqueueJob } from '../../lib/jobs.js';
import { sendEmail, shiftWhen } from '../../lib/notify.js';
import { whyNot } from '../../lib/reach.js';
import { qrMatrix } from '../../lib/qr.js';
import { DEFAULT_TZ } from '../../lib/org.js';
import { isOn } from './switch.js';
import { gatheringOf } from './issue.js';
import { orderCode, seatCode, calCode, hashToken } from './codes.js';
import { W } from './words.js';

export const EMAIL_JOB = 'gathering.ticketEmail';
const QR_MAX = 5; // places drawn in the email (about 14 KB each); the rest are on the order's page
const ATTACH_TYPE = 'text/calendar; method=PUBLISH; charset=utf-8';

export const queueTicketEmail = async (tx, ws, orderId, { base }) => {
  if (!base || !(await isOn(tx, ws))) return false;
  await enqueueJob(tx, { workspaceId: ws, kind: EMAIL_JOB, payload: { order_id: orderId, base }, key: `${EMAIL_JOB}:${orderId}:${Date.now()}` });
  return true;
};

// The desk's "Send their places" (ticket.order.send), or the tick on "Add a
// guest" and "Record a payment": queued in the desk's write, to the buyer's
// email on file, through the address the order first came through (else
// the site's). The links they already have stop working. → true, or throws
// 409 in plain words (no email on file, no website address).
export const queueDeskTicketEmail = async (tx, ws, orderId) => {
  const o = (await tx.query(
    `select o.id, p.email from ticket_orders o left join persons p on p.id = o.person_id and p.deleted_at is null
      where o.id = $1 and o.workspace_id = $2`, [orderId, ws],
  )).rows[0];
  if (!o) throw Object.assign(new Error('order not found'), { status: 404 });
  if (!o.email) throw Object.assign(new Error(W.noEmail), { status: 409, why: 'no_email', extra: { not_sent: 'no_email' } });
  const { mainAddress, readSettings } = await import('../site/store.js');
  const had = (await tx.query(
    `select payload->>'base' as base from jobs where workspace_id = $1 and kind = $3 and payload->>'order_id' = $2
      order by created_at desc limit 1`, [ws, o.id, EMAIL_JOB],
  )).rows[0]?.base;
  const base = had || mainAddress(await readSettings(tx, ws));
  if (!base) throw Object.assign(new Error(W.noSiteAddress), { status: 409, why: 'no_site_address', extra: { not_sent: 'no_site_address' } });
  return queueTicketEmail(tx, ws, o.id, { base });
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// A QR as an HTML table: one row of runs (colspan) per row of modules, with
// the quiet zone. Mail apps that drop SVG and images still draw tables.
export const qrTable = (text, px = 4) => {
  const m = qrMatrix(text);
  const quiet = 4;
  const n = m.length + quiet * 2;
  const rows = [];
  for (let y = -quiet; y < m.length + quiet; y += 1) {
    const row = y >= 0 && y < m.length ? m[y] : [];
    const cells = [];
    let x = -quiet;
    while (x < m.length + quiet) {
      const dark = Boolean(row[x]);
      let end = x;
      while (end + 1 < m.length + quiet && Boolean(row[end + 1]) === dark) end += 1;
      const span = end - x + 1;
      cells.push(`<td${span > 1 ? ` colspan=${span}` : ''}${dark ? ' bgcolor=#000000' : ''}></td>`);
      x = end + 1;
    }
    rows.push(`<tr height=${px}>${cells.join('')}</tr>`);
  }
  // Column widths once (the first row's cells, one per module), so a run's
  // colspan needs no width of its own.
  const cols = `<tr height=0>${`<td width=${px}></td>`.repeat(n)}</tr>`;
  return `<table role="img" aria-label="QR code" cellpadding=0 cellspacing=0 border=0 bgcolor=#ffffff style="border-collapse:collapse;table-layout:fixed;width:${n * px}px;line-height:0;font-size:0">${cols}${rows.join('')}</table>`;
};

// The event as one calendar entry.
export const eventEntry = (g, { url = null, showPlace = true, tz = DEFAULT_TZ } = {}) => {
  const start = new Date(g.starts_at).toISOString();
  const end = new Date(g.ends_at || new Date(new Date(g.starts_at).getTime() + 2 * 3600000)).toISOString();
  const where = showPlace && g.location ? whereWords(g.location) : '';
  return {
    uid: `gathering-${g.id}@base.win`,
    title: g.title,
    start,
    end,
    where,
    details: [shiftWhen(g, g, tz), where ? `Where: ${where}` : null, g.online_url && showPlace ? `Join online: ${g.online_url}` : null, url].filter(Boolean).join('\n'),
    url,
  };
};

// The words, plain and HTML. seats: [{ name, short_code, url }].
export const ticketEmailWords = ({ g, seats, orderUrl, workspaceName, tz }) => {
  const where = g.location ? whereWords(g.location) : null;
  const when = shiftWhen(g, g, tz);
  const count = seats.length;
  const subject = `You’re booked: ${g.title}`;
  const lines = [
    `You’re booked for ${g.title}.`,
    [g.title, when, where ? `Where: ${where}` : null, g.online_url ? `Join online: ${g.online_url}` : null].filter(Boolean).join('\n'),
    count > 1 ? `You have ${count} places. Each has its own code to show at the door:` : 'Show this code at the door:',
    seats.map((s) => `${s.short_code} · ${s.name}`).join('\n'),
    `Your places, their names and "Can’t come?": ${orderUrl}`,
    'Add to your calendar: open the attached file.',
    `— ${workspaceName}`,
  ];
  const text = lines.join('\n\n');
  const drawn = seats.slice(0, QR_MAX);
  const html = `<!doctype html><html><body style="margin:0;padding:16px;font:16px/1.5 Arial,Helvetica,sans-serif;color:#111;background:#fff">
<p style="margin:0 0 12px"><strong>You’re booked for ${esc(g.title)}.</strong></p>
<p style="margin:0 0 12px">${esc(when)}${where ? `<br>Where: ${esc(where)}` : ''}${g.online_url ? `<br>Join online: <a href="${esc(g.online_url)}">${esc(g.online_url)}</a>` : ''}</p>
<p style="margin:0 0 12px">${count > 1 ? `You have ${count} places. Each has its own code to show at the door.` : 'Show this at the door.'}</p>
${drawn.map((s) => `<div style="margin:0 0 20px">${qrTable(s.url)}<p style="margin:6px 0 0;font:700 20px/1.3 'Courier New',monospace;letter-spacing:2px">${esc(s.short_code)}</p><p style="margin:0">${esc(s.name)} · <a href="${esc(s.url)}">Open this place</a></p></div>`).join('\n')}
${count > drawn.length ? `<p style="margin:0 0 12px">The other places are on <a href="${esc(orderUrl)}">your booking’s page</a>.</p>` : ''}
<p style="margin:0 0 12px"><a href="${esc(orderUrl)}" style="display:inline-block;padding:12px 18px;background:#111;color:#fff;text-decoration:none;border-radius:6px">See your places</a></p>
<p style="margin:0 0 12px">Name your guests, or tell us you can’t come, on that page.</p>
<p style="margin:0">— ${esc(workspaceName)}</p></body></html>`;
  return { subject, text, html };
};

const sendTicketEmail = async (db, job) => {
  const ws = job.workspace_id;
  const { order_id: orderId, base } = job.payload || {};
  if (!orderId || !base) return;
  if (!(await isOn(db, ws))) return;
  const o = (await db.query(
    `select o.id, o.gathering_id, o.person_id, p.email, p.tags, p.name, w.name as ws_name, w.settings
       from ticket_orders o left join persons p on p.id = o.person_id and p.deleted_at is null join workspaces w on w.id = o.workspace_id
      where o.id = $1 and o.workspace_id = $2`, [orderId, ws],
  )).rows[0];
  if (!o?.email) return;
  const g = await gatheringOf(db, ws, o.gathering_id);
  if (!g || g.cancelled_at || g.shift_deleted_at) return;
  if (new Date(g.ends_at || g.starts_at).getTime() < Date.now()) return;
  if (await whyNot(db, 'email', 'self', { workspaceId: ws, email: o.email, personId: o.person_id, tags: o.tags })) return;
  const tz = (typeof o.settings === 'string' ? JSON.parse(o.settings) : o.settings)?.tz || DEFAULT_TZ;
  // New codes, kept hashed, in one write.
  const code = orderCode();
  const seats = [];
  await runAction(db, { workspaceId: ws, actorId: null, action: EMAIL_JOB }, async (tx, emit) => {
    await tx.query('update ticket_orders set code_hash = $3, cal_hash = $4, updated_at = now() where id = $1 and workspace_id = $2', [orderId, ws, hashToken(code), hashToken(calCode(code))]);
    const rows = (await tx.query(
      `select t.id, t.short_code, t.person_id, t.attendee_name, tp.name as person_name from tickets t left join persons tp on tp.id = t.person_id
        where t.order_id = $1 and t.workspace_id = $2 and t.status in ('issued', 'checked_in')
        order by coalesce(t.person_id = $3, false) desc, t.created_at, t.id`, [orderId, ws, o.person_id],
    )).rows;
    for (const t of rows) {
      const c = seatCode(code, t.id);
      await tx.query('update tickets set code_hash = $3, updated_at = now() where id = $1 and workspace_id = $2', [t.id, ws, hashToken(c)]);
      seats.push({ name: t.attendee_name || t.person_name || W.guestOf(o.name), short_code: t.short_code, url: `${base}/k/${c}` });
    }
    emit('ticket_order', orderId, 'update', { emailed: true, places: rows.length });
  });
  if (!seats.length) return;
  const orderUrl = `${base}/t/${code}`;
  const words = ticketEmailWords({ g, seats, orderUrl, workspaceName: o.ws_name, tz });
  const ics = icsCalendar({ name: o.ws_name, now: new Date(g.starts_at), events: [eventEntry(g, { url: g.slug ? `${base}/events/${g.slug}` : null, tz })] });
  const res = await sendEmail({
    to: o.email, subject: words.subject, text: words.text, html: words.html,
    attachments: [{ filename: 'event.ics', content: Buffer.from(ics, 'utf8').toString('base64'), content_type: ATTACH_TYPE }],
    idempotencyKey: `ticket-email-${orderId}-${createHash('sha256').update(code).digest('hex').slice(0, 12)}`,
  });
  if (res.status === 'failed' && !res.unknown) throw new Error(`the ticket email was not sent: ${res.detail || 'refused'}`);
};

export const emailJobs = { [EMAIL_JOB]: sendTicketEmail };
