// A house's doors on the map's door switch: what state each one is in.
// No browser code here (server/test/house-state.test.js reads it).
//
//   serverStates(answer)        the server's answer (GET /buildings/house/:id:
//                               { pass, doors: [{ key, state, in_round, tries, tries_by }] }) as
//                               a Map by door key, or null when there is none
//   keptFor(lists, passId)      the walk lists kept on this phone (newest
//                               first, each { at, data }) → { byPerson, tries,
//                               off, pass, at }, read only for one round: the
//                               one the server named, else the newest kept
//                               list's. A list kept on an earlier round never
//                               says a door is done now.
//   houseDoorState(d, from)     'voted' | 'done' | 'again' | 'off' | 'open'.
//                               from: { server, kept, knocks, voted, pass, asOf }:
//                               pass the open round ({ kind, tries }), asOf
//                               when the answer (or the kept list) was read
//   firstToKnock(doors, stateOf) the door a tap on the house opens: the first
//                               not knocked, else the first to try again, else Main
//
// The order: voted; the server's state for the open round (else, offline,
// the kept list's) when it is done; a knock made on this phone (sent from
// the card, or still in the outbox), which is newer; the round's state; not
// on this round; else not knocked.
//
// A knock from this phone that isn't final finishes the door when it uses
// the round's last try, as the server's doorState would (shared/passes.js:
// anyone's tries running out, or any visit on a lit drop); else Try again.
// Tries are counted per person, as doorState counts them: each person's
// own so far is the answer's tries_by (or the kept list's pass_tries), and
// a knock on that person still in the outbox, or sent after the answer was
// read, adds one to that person's only.
import { TERMINAL } from '@base-win/shared/passes';

export const serverStates = (answer) => (Array.isArray(answer?.doors)
  ? new Map(answer.doors.map((d) => [d.key, d]))
  : null);

const roundOf = (list) => list?.data?.pass?.id ?? null;
// A person's own tries; without them (an answer or list that names only the
// door's most), the door's count is that person's only when they are alone there.
const ownTries = (own, d) => (own != null ? Number(own) || 0 : ((d?.persons?.length ?? 1) <= 1 ? Number(d?.tries) || 0 : 0));
const msOf = (t) => (typeof t === 'number' ? t : Date.parse(t ?? ''));

export const keptFor = (lists, passId) => {
  const byPerson = new Map();
  const tries = new Map();
  const off = new Set();
  let pass = null;
  let at = null;
  const all = (lists || []).filter(Boolean);
  const want = passId !== undefined ? passId : (all.length ? roundOf(all[0]) : null);
  for (const list of all) {
    if (roundOf(list) !== want) continue;
    if (!pass && list.data?.pass) pass = list.data.pass;
    // The newest kept list read for this round (knocks after it are not in it).
    if (at == null && Number.isFinite(msOf(list.at))) at = msOf(list.at);
    for (const d of list.data?.doors || []) {
      for (const p of d.persons || []) {
        if (!byPerson.has(p.id)) byPerson.set(p.id, d.state || 'open');
        if (!tries.has(p.id)) tries.set(p.id, ownTries(p.pass_tries, d));
      }
      if (d.civic) for (const h of d.house_doors || []) if (h.in_round === false) off.add(`${d.civic}|${h.unit}`);
    }
  }
  return { byPerson, tries, off, pass, at };
};

// This phone's knock at a door, not final: done when it uses the round's
// last try (or the round is a lit drop), else Try again.
const afterKnock = (d, mine, { srv, server, kept, pass, asOf }) => {
  if (!pass) return 'again';
  if (pass.kind === 'lit') return 'done';
  const max = Number(pass.tries);
  if (!Number.isFinite(max) || max < 1) return 'again';
  const since = Number.isFinite(msOf(asOf)) ? msOf(asOf) : null;
  const isNew = (k) => Boolean(k) && (k.queued || since == null || !(msOf(k.at) <= since));
  const triesOf = (p) => (server
    ? ownTries(srv?.tries_by?.[p.id], { tries: srv?.tries, persons: d.persons })
    : kept?.tries?.get(p.id) || 0);
  return d.persons.some((p) => triesOf(p) + (isNew(mine[p.id]) ? 1 : 0) >= max) ? 'done' : 'again';
};

export const houseDoorState = (d, { server = null, kept = null, knocks = null, voted = false, pass = null, asOf = null } = {}) => {
  if (voted) return 'voted';
  const srv = server ? server.get(d.key) : undefined;
  const listed = server ? srv?.state : d.persons.map((p) => kept?.byPerson.get(p.id)).find(Boolean);
  if (listed === 'done') return 'done';
  const mine = d.persons.map((p) => knocks?.[p.id]).filter(Boolean);
  if (mine.length) {
    return mine.some((k) => TERMINAL.includes(k.outcome)) ? 'done' : afterKnock(d, knocks, { srv, server, kept, pass, asOf });
  }
  if (listed && listed !== 'open') return listed;
  if (server ? srv?.in_round === false : kept?.off.has(d.key)) return 'off';
  return 'open';
};

export const firstToKnock = (doors, stateOf) => {
  const list = doors || [];
  return list.find((d) => stateOf(d) === 'open') || list.find((d) => stateOf(d) === 'again') || list[0] || null;
};
