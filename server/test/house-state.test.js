// The map's house door switch (web/src/components/houseState.js): each
// door's state comes from the server's answer for the open round first,
// then knocks made on this phone, and a walk list kept on the phone only
// when the server can't answer (offline), and only that round's. No browser
// needed. Every name and address is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptFor, serverStates, houseDoorState, firstToKnock } from '../../web/src/components/houseState.js';

const door = (key, ids) => ({ key, persons: ids.map((id) => ({ id })) });
const MAIN = door('10388 134 st|', ['ana']);
const BSMT = door('10388 134 st|BSMT', ['ben']);
const kept = (passId, doors, at = 1) => ({ at, data: { pass: passId ? { id: passId } : null, doors } });

test('the server answer wins: a door knocked from another phone is not "Not knocked"', () => {
  const server = serverStates({ pass: { id: 'r2' }, doors: [
    { key: MAIN.key, unit: '', state: 'again', in_round: true },
    { key: BSMT.key, unit: 'BSMT', state: 'open', in_round: true },
  ] });
  assert.equal(houseDoorState(MAIN, { server }), 'again');
  assert.equal(houseDoorState(BSMT, { server }), 'open');
  // A knock made on this phone (sent, or still in the outbox) is newer than the answer.
  assert.equal(houseDoorState(BSMT, { server, knocks: { ben: { outcome: 'refused' } } }), 'done');
  assert.equal(houseDoorState(BSMT, { server, knocks: { ben: { outcome: 'no_answer' } } }), 'again');
  // Done on the server stays done.
  const done = serverStates({ doors: [{ key: MAIN.key, state: 'done', in_round: true }] });
  assert.equal(houseDoorState(MAIN, { server: done, knocks: { ana: { outcome: 'no_answer' } } }), 'done');
  // Not on this round.
  const off = serverStates({ doors: [{ key: BSMT.key, state: 'open', in_round: false }] });
  assert.equal(houseDoorState(BSMT, { server: off }), 'off');
  // A door the server didn't name (added on this phone since): not knocked.
  assert.equal(houseDoorState(door('10388 134 st|COACH', ['cy']), { server }), 'open');
  // Voted wins (Election day).
  assert.equal(houseDoorState(MAIN, { server, voted: true }), 'voted');
  // With the server's answer, a kept list is not read at all.
  const old = keptFor([kept('r2', [{ civic: '10388 134 st', state: 'done', persons: [{ id: 'ana' }] }])]);
  assert.equal(houseDoorState(MAIN, { server, kept: old }), 'again');
});

test('offline: only the walk lists kept for the open round are read', () => {
  // The newest list is this round's (r2); an older list from the round before says Main is done.
  const lists = [
    kept('r2', [{ civic: '10388 134 st', state: 'open', persons: [{ id: 'ana' }], house_doors: [{ unit: '', in_round: true }, { unit: 'BSMT', in_round: false }] }], 3),
    kept('r1', [{ civic: '10388 134 st', state: 'done', persons: [{ id: 'ana' }] }, { civic: '10388 134 st', state: 'done', persons: [{ id: 'ben' }] }], 2),
  ];
  const k = keptFor(lists);
  assert.equal(houseDoorState(MAIN, { kept: k }), 'open', 'last round\'s Done is not this round\'s');
  assert.equal(houseDoorState(BSMT, { kept: k }), 'off', 'this round leaves the suite out');
  // The round the server named (answered for another house earlier) picks the lists.
  assert.equal(houseDoorState(MAIN, { kept: keptFor(lists, 'r1') }), 'done');
  assert.equal(houseDoorState(MAIN, { kept: keptFor(lists, 'r9') }), 'open', 'no list for that round: nothing kept is read');
  // No list at all: not knocked, and this phone's own knocks still count.
  assert.equal(houseDoorState(MAIN, {}), 'open');
  assert.equal(houseDoorState(MAIN, { knocks: { ana: { outcome: 'no_answer' } } }), 'again');
  assert.equal(houseDoorState(MAIN, { kept: keptFor([]) }), 'open');
});

test('a tap on the house opens the first door not knocked, else the first to try again, else Main', () => {
  const states = (m) => (d) => m[d.key];
  const coach = door('10388 134 st|COACH', ['cy']);
  const doors = [MAIN, BSMT, coach];
  assert.equal(firstToKnock(doors, states({ [MAIN.key]: 'again', [BSMT.key]: 'open', [coach.key]: 'open' })), BSMT);
  assert.equal(firstToKnock(doors, states({ [MAIN.key]: 'done', [BSMT.key]: 'again', [coach.key]: 'done' })), BSMT);
  assert.equal(firstToKnock(doors, states({ [MAIN.key]: 'done', [BSMT.key]: 'done', [coach.key]: 'off' })), MAIN);
  assert.equal(firstToKnock(doors, states({ [MAIN.key]: 'open', [BSMT.key]: 'open', [coach.key]: 'open' })), MAIN);
  assert.equal(firstToKnock([], () => 'open'), null);
});

// b12: a No answer that uses the round's last try finishes the door at once
// (shared/passes.js doorState: anyone's tries running out finishes it), not
// "Try again" until the next open. The round (its tries and kind) and the
// time of the answer are passed in, so a knock the answer already counts is
// not counted twice.
test('a No answer from this phone that uses the last try reads Done; one that leaves a try reads Try again', () => {
  const round = { id: 'r2', kind: 'persuasion', tries: 2 };
  const T0 = Date.parse('2026-10-01T18:00:00Z');
  const later = new Date(T0 + 60_000).toISOString();
  const earlier = new Date(T0 - 60_000).toISOString();
  // Main was knocked once already (from another phone): one try left.
  const server = serverStates({ pass: round, doors: [
    { key: MAIN.key, unit: '', state: 'again', in_round: true, tries: 1 },
    { key: BSMT.key, unit: 'BSMT', state: 'open', in_round: true, tries: 0 },
  ] });
  const no = (at, extra = {}) => ({ outcome: 'no_answer', at, ...extra });
  assert.equal(houseDoorState(MAIN, { server, pass: round, asOf: T0, knocks: { ana: no(later) } }), 'done', 'the second No answer of two tries');
  assert.equal(houseDoorState(BSMT, { server, pass: round, asOf: T0, knocks: { ben: no(later) } }), 'again', 'the first of two');
  // Still on the phone (the outbox): never in the answer, whatever its time.
  assert.equal(houseDoorState(MAIN, { server, pass: round, asOf: T0, knocks: { ana: no(earlier, { queued: true }) } }), 'done');
  // Sent before the answer was read: the answer's 1 try is that knock; one is left.
  assert.equal(houseDoorState(MAIN, { server, pass: round, asOf: T0, knocks: { ana: no(earlier) } }), 'again');
  // One try a round: the first No answer finishes it.
  const once = { ...round, tries: 1 };
  assert.equal(houseDoorState(BSMT, { server, pass: once, asOf: T0, knocks: { ben: no(later) } }), 'done');
  // A lit drop: any visit finishes the door.
  assert.equal(houseDoorState(BSMT, { server, pass: { ...round, kind: 'lit', tries: 3 }, asOf: T0, knocks: { ben: no(later) } }), 'done');
  // With no round named, as before: Try again.
  assert.equal(houseDoorState(MAIN, { server, knocks: { ana: no(later) } }), 'again');
});

test('offline: the kept walk list\'s tries and round say when this phone\'s No answer uses the last try', () => {
  const at = Date.parse('2026-10-01T18:00:00Z');
  const lists = [{ at, data: { pass: { id: 'r2', kind: 'persuasion', tries: 2 }, doors: [
    { civic: '10388 134 st', state: 'again', tries: 1, persons: [{ id: 'ana' }] },
    { civic: '10388 134 st', state: 'open', tries: 0, persons: [{ id: 'ben' }] },
  ] } }];
  const k = keptFor(lists);
  assert.equal(k.pass?.tries, 2, 'the round the list was kept for');
  assert.equal(k.at, at);
  const later = new Date(at + 60_000).toISOString();
  const from = { kept: k, pass: k.pass, asOf: k.at };
  assert.equal(houseDoorState(MAIN, { ...from, knocks: { ana: { outcome: 'no_answer', at: later } } }), 'done');
  assert.equal(houseDoorState(BSMT, { ...from, knocks: { ben: { outcome: 'no_answer', at: later } } }), 'again');
  assert.equal(houseDoorState(MAIN, from), 'again', 'nothing knocked here: the list\'s Try again');
});

// Review fix: tries are counted per person, as shared/passes.js doorState
// counts them. Two people behind one door: a No answer on the one who has
// not been knocked does not use up the other's last try.
test('two people at one door: a No answer on the person not yet knocked reads Try again, not Done', () => {
  const round = { id: 'r2', kind: 'persuasion', tries: 2 };
  const T0 = Date.parse('2026-10-01T18:00:00Z');
  const later = new Date(T0 + 60_000).toISOString();
  const both = door('10388 134 st|', ['ana', 'ben']);
  // Ana was knocked once from another phone; Ben not yet.
  const server = serverStates({ pass: round, doors: [
    { key: both.key, unit: '', state: 'again', in_round: true, tries: 1, tries_by: { ana: 1, ben: 0 } },
  ] });
  const no = { outcome: 'no_answer', at: later };
  const from = { server, pass: round, asOf: T0 };
  assert.equal(houseDoorState(both, { ...from, knocks: { ben: no } }), 'again', 'Ana 1, Ben 1: one try left for each');
  assert.equal(houseDoorState(both, { ...from, knocks: { ana: no } }), 'done', 'Ana\'s second No answer uses her last try');
  // Offline: the kept walk list's person rows carry each one's own tries.
  const k = keptFor([{ at: T0, data: { pass: round, doors: [
    { civic: '10388 134 st', state: 'again', tries: 1, persons: [{ id: 'ana', pass_tries: 1 }, { id: 'ben', pass_tries: 0 }] },
  ] } }]);
  const off = { kept: k, pass: k.pass, asOf: k.at };
  assert.equal(houseDoorState(both, { ...off, knocks: { ben: no } }), 'again', 'offline: Ben\'s first No answer');
  assert.equal(houseDoorState(both, { ...off, knocks: { ana: no } }), 'done', 'offline: Ana\'s second');
});
