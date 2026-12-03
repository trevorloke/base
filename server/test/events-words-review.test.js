// The Events words after review (findings 20–23): the waiting list has its own
// email hint; the seating card says one thing when everyone is seated and its
// rename button says what it does; paid tickets' FMV split is left to the
// financial agent [financial agent / lawyer to confirm]; one walk-in is singular.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import words from '../../shared/i18n/en/events.js';
import { UI_WORDS } from '../../shared/site/ui-words.js';
import { makeT } from '../../shared/i18n/t.js';

const src = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const t = makeT('en', { english: words });

test('the waiting list says why it wants an email, not "your places are sent here"', () => {
  assert.equal(UI_WORDS['event.wait.emailHint'], 'If a place frees up, we email you here.');
  const ev = src('shared/site/components/event.js');
  const wait = ev.slice(ev.indexOf('function WaitForm'), ev.indexOf('function WaitForm') + 1500);
  assert.match(wait, /emailHint="event\.wait\.emailHint"/);
});

test('seating: one line when everyone is seated; the rename button says "Rename table"', () => {
  assert.equal(t('events.seat.autoDoneAll', { seated: 6 }), 'Seated 6. Everyone has a seat.');
  assert.equal(words['events.seat.rename'], 'Rename table');
  const gala = src('web/src/pages/GatheringGala.jsx');
  assert.match(gala, /r\.left \? t\('events\.seat\.autoDone', \{ seated: r\.seated, n: r\.left \}\) : t\('events\.seat\.autoDoneAll'/);
  assert.match(gala, /saidNow\?\.left === 0 \? null : <p className="muted">\{t\('events\.seat\.allSeated'\)\}/);
});

test('seating: "1 still needs a table"; the last Seat everyone line shows only while its count stands, so hand-seating the rest still says everyone has a seat', () => {
  assert.equal(t('events.seat.autoDone', { seated: 6, n: 1 }), 'Seated 6. 1 still needs a table.');
  assert.equal(t('events.seat.autoDone', { seated: 6, n: 3 }), 'Seated 6. 3 still need a table.');
  const gala = src('web/src/pages/GatheringGala.jsx');
  assert.match(gala, /const saidNow = seatSaidNow\(said, loose\);/);
  assert.ok(!/\(said \? null :/.test(gala), 'never hidden just because something was said once');
  assert.match(gala, /\{saidNow && <p className="ops-done" role="status">\{saidNow\.text\}<\/p>\}/);
});

test('seating: the "N still need a table" line counts places, as the server does — one party of 2 left over still shows it', () => {
  const gala = src('web/src/pages/GatheringGala.jsx');
  const line = gala.match(/export const seatSaidNow = (\(said, loose\) => .+);\n/);
  assert.ok(line, 'seatSaidNow is one line');
  const seatSaidNow = new Function(`return ${line[1]}`)();
  const party = (n, k) => ({ key: k, places: Array.from({ length: n }, (_, i) => ({ id: `${k}${i}` })) });
  const said = { left: 2, text: 'Seated 6. 2 still need a table.' };
  // Seat everyone left one party of 2 (the server's left counts its 2 places).
  assert.equal(seatSaidNow(said, [party(2, 'a')]), said);
  // Two singles left: still 2 places.
  assert.equal(seatSaidNow(said, [party(1, 'a'), party(1, 'b')]), said);
  // The organiser hand-seats one of them: the count no longer stands.
  assert.equal(seatSaidNow(said, [party(1, 'b')]), null);
  // Everyone seated by hand: the line goes, "Everyone has a seat." shows.
  assert.equal(seatSaidNow(said, []), null);
  const all = { left: 0, text: 'Seated 8. Everyone has a seat.' };
  assert.equal(seatSaidNow(all, []), all);
  assert.equal(seatSaidNow(null, []), null);
});

test('paid tickets leave the split to the financial agent', () => {
  for (const k of ['events.paid.hint', 'events.paid.fmvHint']) {
    assert.match(words[k], /financial agent/, k);
    assert.ok(!/\bis a contribution\b|\bThe rest of the price is a contribution\b/.test(words[k]), `${k} asserts the split`);
  }
});

test('one walk-in, two walk-ins', () => {
  assert.equal(t('events.door.walkinsIn', { n: 1 }), 'including 1 walk-in');
  assert.equal(t('events.door.walkinsIn', { n: 2 }), 'including 2 walk-ins');
});

test('Add a guest and Record a payment: the send tick only for someone with an email; a send that didn’t go is said, with why', () => {
  assert.match(t('events.guests.notSent.no-email'), /weren’t emailed: they have no email on file/);
  assert.match(t('events.guests.notSent.no-site-address'), /weren’t emailed: the website has no address yet/);
  assert.equal(t('events.guests.sendNeedsEmail'), 'They have no email on file, so their places can’t be emailed.');
  const guests = src('web/src/pages/GatheringAttendees.jsx');
  assert.match(guests, /const canSend = Boolean\(person\?\.email\);/);
  assert.match(guests, /\{person && \(canSend \? \(/);
  assert.match(guests, /\.\.\.\(canSend && sendIt \? \{ send_places: true \} : \{\}\)/);
  assert.match(guests, /if \(r\?\.not_sent\) setWarn\(notSentWord\(r\.not_sent\)\);/);
  assert.match(guests, /err\?\.body\?\.not_sent \? notSentWord\(err\.body\.not_sent\)/, 'Send their places says why it didn’t go');
  const money = src('web/src/pages/GatheringMoney.jsx');
  assert.match(money, /const canSend = Boolean\(who\?\.email\);/);
  assert.match(money, /\{who && \(canSend \? \(/);
  assert.match(money, /\.\.\.\(canSend && sendIt \? \{ send_places: true \} : \{\}\)/);
  assert.match(money, /if \(r\.not_sent\) setWarn\(notSentWord\(r\.not_sent\)\);/);
  assert.match(money, /e\?\.body\?\.not_sent \? notSentWord\(e\.body\.not_sent\)/);
  for (const f of [guests, money]) assert.match(f, /\{warn && <p className="error" role="alert" data-testid="ev-not-sent">\{warn\}<\/p>\}/);
});

test('cancelling an event with paid orders asks: Refund everyone (refund all) or Keep the money for now', () => {
  assert.equal(t('events.one.cancelRefund'), 'Refund everyone');
  assert.equal(t('events.one.cancelKeep'), 'Keep the money for now');
  assert.equal(t('events.one.cancelPaid', { n: 1 }), '1 order was paid for. Give the money back?');
  assert.equal(t('events.one.cancelPaid', { n: 3 }), '3 orders were paid for. Give the money back?');
  assert.equal(t('events.one.cancelRefunding', { n: 2 }), '2 refunds are on their way.');
  const edit = src('web/src/pages/GatheringEdit.jsx');
  const end = edit.slice(edit.indexOf('function Ending('), edit.indexOf('export default function GatheringEdit'));
  assert.match(end, /const paidOrders = seesMoney\(me\) \? Number\(g\.paid_orders\) \|\| 0 : 0;/);
  assert.match(end, /action\('gathering\.cancel', \{ id: g\.id, note: note\.trim\(\) \|\| null, refund \}\)/);
  assert.match(end, /onClick=\{\(\) => cancel\('all'\)\} data-testid="event-cancel-refund">\{t\('events\.one\.cancelRefund'\)\}/);
  assert.match(end, /onClick=\{\(\) => cancel\('none'\)\}[^>]*data-testid="event-cancel-keep">\{t\('events\.one\.cancelKeep'\)\}/);
  assert.match(end, /paidOrders > 0 \? \(/);
});
