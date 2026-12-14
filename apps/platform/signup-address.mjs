// A new customer's own address, added by itself. The rule: Cloudflare and
// Render are asked only from inside a signed-in request, and changed only
// by a press with a code typed for it; this is the one path that reaches
// either with no press. Once a sign-up's link has gone out, its address is
// added to its own service in Render; only once Render's own list for
// that service shows the address is its DNS record made in Cloudflare;
// then Render is asked to check it. Never a DNS record for a name Render
// doesn't list on this campaign's own service: if Render refuses the
// address, no record is made and it needs a person. This file is that one path, and
// the only thing the sign-up runner is handed for it: server.mjs builds it
// inside makeApp, where the Render client and the Cloudflare client are,
// and hands the runner add(), check() and labels(). The runner never has
// either client.
//
// What it can ask for, and no more:
//   Cloudflare  one CNAME for <name>.base.win, at that campaign's own
//               Render host, DNS only, made only when nothing is at the
//               name (the client's own ensure: it never changes or removes
//               a record); and which names have a record (a read)
//   Render      that campaign's service, read and checked the way every
//               change's is; its addresses (a read); its own address
//               added; that address checked
//
// What it refuses, whoever asks:
//   - anything while Cloudflare isn't set up here or "Add addresses by
//     themselves" is off: both are read again right before every call out
//     (ask() below);
//   - any campaign but a self-serve one whose link went out, given its
//     server in the last 24 hours (or tried again by an operator in the
//     last 24), not connected yet, whose address is exactly its own short
//     name at base.win, a name a record may be made for;
//   - a step on a sign-up within 30 seconds of its last, or beside one
//     still in hand: the row's next time is moved ahead before anything is
//     asked, so a second round, another process during a deploy or a
//     restart finds it not due. A step that stopped half-way is safe to
//     take again: the address is looked for in Render before it is added,
//     and the record is looked for before it is made;
//   - a seventh sign-up's add in an hour (a sign-up's own later tries and
//     its checks aren't counted), counted from the log, so the limit holds
//     across a restart: each of the two changes writes its line first, in
//     one transaction with the count.
// Every step is on the log (signup.address: the name, the step and what
// became of it; by no operator), and each change is on the log before it
// is asked for. Never a token, a record or a host.
import { cfg } from './config.mjs';
import { appendLog } from './log.mjs';
import { getCampaign, getEnv } from './campaigns.mjs';
import { domainFor } from './render-guard.mjs';
import { readSettings } from './signup-claim.mjs';

const ADDS_AN_HOUR = 6;
// Between two steps on one sign-up, at least; how long a step in hand
// holds its row; and how long a sign-up waits when the hour is full.
const EVERY_S = 30;
const HELD_S = 300;
const FULL_S = 60;
export const ADDRESS_LIMITS = Object.freeze({ addsAnHour: ADDS_AN_HOUR, everySeconds: EVERY_S, heldSeconds: HELD_S, fullSeconds: FULL_S });

// Why Cloudflare didn't make the record, as the Sign-ups page's words have it (words.mjs).
const DNS_PROBLEMS = ['taken', 'refused', 'unreachable', 'bad-answer', 'unknown', 'bad-target'];
const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
// A name HQ may be told is taken: one that could be a campaign's short
// name (letters, numbers and dashes). HQ takes the list whole or not at
// all, so nothing else in the zone is ever in it.
const TOLD_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Nothing was asked, or nothing more: turned off, or not set up.
const OFF = Object.freeze({ ok: false, off: true });
const off = () => ({ ok: false, why: 'off' });
// A call that didn't go through: which step, and why in a word (words.mjs
// has the words). The runner tries again.
const failed = (step, problem) => ({ ok: false, why: 'failed', step, problem });

// render, dns: how makeApp gets each client now (none without its
// settings). dnsName: the names a record may be made for.
// → { add(name), check(name), labels() }
//   add, check → { ok: true, now: 'check' | 'done' }
//     | { ok: false, why: 'off' | 'not-due' | 'full' | 'taken' | 'missing' }
//     | { ok: false, why: 'refused', problem: 'row' | 'late' | 'name' | 'render' }
//       ('render': Render refused the address, and no record was made)
//     | { ok: false, why: 'failed', step, problem }
//   labels → the names with a record under base.win, or null
export const makeAddress = ({ db, render, dns, dnsName }) => {
  // Is the path on? Cloudflare set up here, and the setting on.
  const on = async () => cfg().dns === true && (await readSettings(db))?.auto_address === true;
  // Every call out goes through here: the two are read again right before
  // it, and anything thrown is "no answer".
  const ask = async (call) => {
    if (!(await on())) return OFF;
    try { return await call(); } catch { return { ok: false, problem: 'error', unsure: true }; }
  };
  const line = (slug, step, result) => db.transaction((tx) => appendLog(tx, { action: 'signup.address', campaign: slug, payload: { slug, step, result } }));

  // Is this a sign-up whose address may be added by itself? Rows here
  // only: nothing is asked of anyone.
  const gate = async (name) => {
    const no = (problem) => ({ ok: false, why: 'refused', problem });
    if (typeof name !== 'string') return no('row');
    const camp = await getCampaign(db, name);
    if (!camp || camp.kind !== 'client' || camp.selfserve !== true || camp.archived_at) return no('row');
    const rows = (await db.query(`select signup_id, state, live_at, address_step,
        (greatest(claimed_at, coalesce(address_again_at, claimed_at)) > now() - interval '24 hours') as fresh
      from selfserve where campaign = $1`, [name])).rows;
    if (rows.length !== 1 || rows[0].state !== 'reported' || rows[0].live_at) return no('row');
    if (!rows[0].fresh) return no('late');
    const host = domainFor(camp);
    if (host !== `${camp.name}.base.win` || !dnsName(camp.name)) return no('name');
    const envRow = await getEnv(db, name, 'production');
    if (!envRow?.server_url || !envRow.render_service) return no('row');
    return { ok: true, camp, row: rows[0], envRow, host, label: camp.name };
  };

  // One step at a time for a sign-up: its next time is moved ahead before
  // anything is asked, and set again when the step ends.
  const takeTurn = async (row) => (await db.query(`update selfserve set address_next_at = now() + $2::int * interval '1 second'
      where signup_id = $1 and state = 'reported' and live_at is null and (address_next_at is null or address_next_at <= now())
      returning signup_id`, [row.signup_id, HELD_S])).rows.length === 1;
  const rest = (row, seconds) => db.query(`update selfserve set address_next_at = now() + $2::int * interval '1 second'
      where signup_id = $1 and address_next_at is not null`, [row.signup_id, seconds]);
  // The other sign-ups a change was asked for in the last hour: each
  // change (the address in Render, the record) wrote its line first. A
  // sign-up's own tries aren't counted against it.
  const addsThisHour = async (q, slug) => (await q.query(`select count(distinct payload->>'slug')::int as n from ops_log
      where action = 'signup.address' and payload->>'step' in ('render-add', 'dns') and payload->>'result' = 'asked'
        and at > now() - interval '1 hour' and payload->>'slug' <> $1`, [slug])).rows[0].n;
  // The line that says a change is about to be asked for, counted with the
  // hour's limit in one transaction. → false when the hour is full.
  const counted = (g, step) => db.transaction(async (tx) => {
    await tx.query('select id from signup_settings where id = 1 for update');
    if ((await addsThisHour(tx, g.label)) >= ADDS_AN_HOUR) return false;
    await appendLog(tx, { action: 'signup.address', campaign: g.label, payload: { slug: g.label, step, result: 'asked' } });
    return true;
  });

  // Its service, read from Render now and checked as every change's is
  // (render-guard.mjs: this campaign's, in base.win's workspace, at the
  // address saved here, on the server first recognised there).
  const service = async (g, client, step) => {
    const health = (await db.query(`select * from checks where campaign = $1 and env = 'production' and via = 'server'
      order by at desc limit 1`, [g.label])).rows[0] || null;
    const got = await ask(() => client.target(g.camp, g.envRow, health));
    if (got === OFF) return { stop: off() };
    if (got.ok) return { target: got.target };
    await line(g.label, step, 'no-service');
    return { stop: failed(step, got.code ? `svc-${got.code}` : 'render-quiet') };
  };

  // Ask Render to check the address, then read what Render says of it.
  const verify = async (g, client, t) => {
    const checked = await ask(() => client.checkDomain(t));
    if (checked === OFF) return off();
    const back = await ask(() => client.domains(t.service, { fresh: true }));
    const read = back !== OFF && back.ok;
    const mine = read ? back.list.find((d) => d.name === g.host) : null;
    const result = mine?.verified === true ? 'verified' : (read && !mine) || checked.problem === 'not-found' ? 'missing' : checked.ok ? 'waiting' : 'failed';
    await line(g.label, 'render-check', result);
    if (result === 'verified') return { ok: true, now: 'done' };
    if (result === 'waiting') return { ok: true, now: 'check' };
    return result === 'missing' ? { ok: false, why: 'missing' } : failed('render-check', 'render-quiet');
  };

  // The address in Render first, then its DNS record, and the record only
  // once Render's fresh list for this campaign's own service shows the
  // address. (Checked at once when Render listed it already.)
  const add = async (name) => {
    if (!(await on())) return off();
    const g = await gate(name);
    if (!g.ok) return g;
    if (g.row.address_step === 'done') return { ok: false, why: 'refused', problem: 'row' };
    const client = render();
    const zone = dns();
    if (!client || !zone?.configured) return off();
    if (!(await takeTurn(g.row))) return { ok: false, why: 'not-due' };
    let wait = EVERY_S;
    const full = () => { wait = FULL_S; return { ok: false, why: 'full' }; };
    try {
      // Six sign-ups an hour: looked at before anything is asked of anyone…
      if ((await addsThisHour(db, g.label)) >= ADDS_AN_HOUR) return full();
      const svc = await service(g, client, 'render-add');
      if (svc.stop) return svc.stop;
      const t = svc.target;
      // Render: is the address on this service already? An add with no
      // answer may have been made, so the look decides, never the memory of it.
      const look = () => ask(() => client.domains(t.service, { fresh: true }));
      const unread = async () => { await line(g.label, 'render-add', 'not-read'); return failed('render-add', 'render-quiet'); };
      let seen = await look();
      if (seen === OFF) return off();
      if (!seen.ok) return await unread();
      const was = seen.list.some((d) => d.name === g.host);
      if (!was) {
        // …and counted with the line that says the address is about to be
        // asked for, in one transaction.
        if (!(await counted(g, 'render-add'))) return full();
        const added = await ask(() => client.addDomain(t));
        if (added === OFF) { await line(g.label, 'render-add', 'off'); return off(); }
        await line(g.label, 'render-add', added.ok ? 'added' : added.unsure ? 'no-answer' : 'refused');
        // Render said no: no record is made. Too many calls just now is
        // tried again on a later round; any other no needs a person.
        if (!added.ok && !added.unsure) return added.problem === 'busy' ? failed('render-add', 'render-refused') : { ok: false, why: 'refused', problem: 'render' };
        // Render's list again, whatever its answer was: the record is made
        // only for an address that list shows.
        seen = await look();
        if (seen === OFF) return off();
        if (!seen.ok) return await unread();
        if (!seen.list.some((d) => d.name === g.host)) { await line(g.label, 'render-add', 'not-listed'); return failed('render-add', 'render-unlisted'); }
      }
      // Render lists it on this campaign's own service: now its record, at
      // that service's own host. Its line first, counted as the address's was.
      if (!(await counted(g, 'dns'))) return full();
      const record = await ask(() => zone.ensureCname(g.label, hostOf(t.url)));
      if (record === OFF) { await line(g.label, 'dns', 'off'); return off(); }
      // A lookup that failed is 'unknown'; why it failed says more, when it is one of these.
      const cause = record.problem === 'unknown' && ['refused', 'unreachable', 'bad-answer'].includes(record.cause) ? record.cause : record.problem;
      const said = record.ok ? (record.made ? 'made' : 'there') : DNS_PROBLEMS.includes(cause) ? cause : 'unknown';
      await line(g.label, 'dns', said);
      if (said === 'taken') return { ok: false, why: 'taken' };
      if (!record.ok) return failed('dns', `dns-${said}`);
      return was ? await verify(g, client, t) : { ok: true, now: 'check' };
    } finally { await rest(g.row, wait); }
  };

  // Ask Render to check an address this path got listed there.
  const check = async (name) => {
    if (!(await on())) return off();
    const g = await gate(name);
    if (!g.ok) return g;
    if (g.row.address_step !== 'check') return { ok: false, why: 'refused', problem: 'row' };
    const client = render();
    if (!client || !dns()?.configured) return off();
    if (!(await takeTurn(g.row))) return { ok: false, why: 'not-due' };
    try {
      const svc = await service(g, client, 'render-check');
      return svc.stop || await verify(g, client, svc.target);
    } finally { await rest(g.row, EVERY_S); }
  };

  // The first labels under base.win that have a DNS record, for the names
  // HQ is told are taken: only ones shaped like a campaign's short name.
  // A read; the client keeps it 10 minutes.
  const labels = async () => {
    const zone = dns();
    if (!zone?.configured) return null;
    const got = await ask(() => zone.labels());
    return got !== OFF && got.ok ? [...got.labels].filter((l) => typeof l === 'string' && TOLD_RE.test(l)).sort() : null;
  };

  return Object.freeze({ add, check, labels });
};
