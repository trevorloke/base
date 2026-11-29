// Opt-out words in every language (I18N.md §3.3, D18). English is exactly
// what it was (the old functions are copied here from 34a4194 and every
// English reply gets the same answer). Each other language's stop words
// opt out as a whole message, folded for case, accents, vowel marks and
// punctuation; inside a longer reply they only raise the one-tap flag.
// Nothing new ever opts a number back in: opt-outs only widen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keywordOf, asksToStop } from '../ext/texting/rules.js';
import { STOP_LISTS, foldReply, otherStart } from '../../shared/i18n/stopwords.js';
import { CODES } from '../../shared/i18n/languages.js';

// server/ext/texting/rules.js at 34a4194, verbatim.
const STOP_WORDS = new Set([
  'STOP', 'STOPALL', 'STOP ALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT',
  'OPTOUT', 'OPT OUT', 'REVOKE', 'STOP PLEASE', 'PLEASE STOP', 'STOP TEXTING', 'STOP TEXTING ME',
  'PLEASE STOP TEXTING ME', 'STOP TEXTING ME PLEASE', 'STOP IT', 'STOP MESSAGING ME', 'UNSUBSCRIBE ME',
  'REMOVE ME', 'DO NOT TEXT ME', "DON'T TEXT ME", 'DONT TEXT ME', 'NO MORE TEXTS',
]);
const START_WORDS = new Set(['START', 'UNSTOP']);
const plainWords = (body) => String(body ?? '').toUpperCase().replace(/[‘’]/g, "'")
  .replace(/[^A-Z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const oldKeyword = (body) => {
  const w = plainWords(body);
  if (STOP_WORDS.has(w)) return 'stop';
  if (START_WORDS.has(w)) return 'start';
  return null;
};
const ASKS_STOP = /\b(STOP|STOPALL|UNSUBSCRIBE|UNSUB|OPT ?OUT|REMOVE ME|TAKE ME OFF|(DON'?T|DO NOT|NEVER) (TEXT|MESSAGE|CONTACT|CALL)|NO MORE (TEXTS?|MESSAGES?))\b/;
const oldAsks = (body) => oldKeyword(body) == null && ASKS_STOP.test(plainWords(body));

const ENGLISH = [
  'STOP', 'stop', 'Stop.', ' STOPALL ', 'unsubscribe', 'Cancel', 'END', 'quit!', 'START', 'unstop', 'Unstop!',
  'Stop by the office?', 'yes', 'Yes!', 'no', 'No thanks', 'I will not stop supporting you', '', '   ', null, undefined,
  'STOP 🙏', 'Please stop texting me', 'Stop it', 'Don’t text me', "don't text me", 'remove me.', 'No thanks, stop',
  'Please stop texting me now', 'unsubscribe me from this list', 'Count me in!', 'Fine', 'fine.', 'OK', 'Sure, see you there',
  'Unstoppable', 'Who is this?', 'wrong number', 'Take me off your list', 'never call me again', 'Stopping by later',
  'END OF STORY', 'cancel my order', 'Opt out', 'optout', 'REVOKE', 'Revoke consent', 'help', 'HELP', 'info',
  'My name is Ada', 'What time is the meeting?', '👍', '12', 'Call me at 250-555-0101', 'stop!!!', 'S T O P',
  // Romanised Hindi, Punjabi and Urdu ("Acha" is "OK"), and English with a
  // word another language uses for stop inside it: the same answer as before.
  'Acha', 'ACHA', 'acha.', 'Acha!', 'Acha ok', 'Acha ji', 'Acha I will come', 'acha see you', 'Accha', 'Achha ji',
  'Theek hai', 'theek', 'Haan', 'Haan ji', 'Ji', 'Bas', 'Sahi hai', 'Chalo', 'Shukriya',
  'I live in Baja', 'Baja California', 'nail polish remover', 'We are on Remover Road',
];

test('English: every reply gets exactly the answer it got before', () => {
  for (const b of ENGLISH) {
    assert.equal(keywordOf(b), oldKeyword(b), `keyword ${JSON.stringify(b)}`);
    assert.equal(asksToStop(b), oldAsks(b), `flag ${JSON.stringify(b)}`);
  }
});

test('every language has a list that says where it comes from', () => {
  assert.deepEqual(Object.keys(STOP_LISTS).sort(), [...CODES].sort());
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    assert.ok(typeof l.source === 'string' && l.source.length > 20, `${code} cites its source`);
    assert.equal(typeof l.review, 'boolean', code);
    for (const k of ['stop', 'stopWhole', 'start']) assert.ok(Array.isArray(l[k]), `${code}.${k}`);
    if (code !== 'en') assert.ok(l.stop.length >= 3, `${code} has stop words`);
  }
  // No word is a stop word in one language and a start word in another,
  // and none is an English start word.
  const stops = new Set(Object.values(STOP_LISTS).flatMap((l) => [...l.stop, ...l.stopWhole].map(foldReply)));
  for (const l of Object.values(STOP_LISTS)) for (const w of l.start) assert.ok(!stops.has(foldReply(w)), w);
  for (const w of START_WORDS) assert.ok(!stops.has(w), w);
  // English words that are ordinary replies are never stop words.
  for (const w of ['FINE', 'OK', 'YES', 'NO', 'TAMA', 'TD', 'SI', 'OUI', 'JA', 'NEIN']) assert.ok(!stops.has(w), w);
  // Nor are ordinary romanised Hindi, Punjabi and Urdu replies.
  for (const w of ['ACHA', 'ACCHA', 'ACHHA', 'ACHCHA', 'THEEK', 'THEEK HAI', 'THIK HAI', 'HAAN', 'HAN', 'HAAN JI', 'JI', 'BAS', 'NAHI', 'SAHI', 'CHALO', 'SHUKRIYA']) assert.ok(!stops.has(w), w);
  // Nor Filipino ones: "Pare" is "buddy", "Sige" is "OK".
  for (const w of ['PARE', 'SIGE', 'OO', 'OPO', 'SALAMAT']) assert.ok(!stops.has(w), w);
});

test('each language: its stop words opt out as a whole message', () => {
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    for (const w of [...l.stop, ...l.stopWhole]) {
      for (const v of [w, w.toLowerCase(), ` ${w}. `, `${w}!!`, `${w} 🙏`]) assert.equal(keywordOf(v), 'stop', `${code}: ${JSON.stringify(v)}`);
    }
  }
  for (const v of ['ARRÊT', 'arret', 'Arrêt ', 'arrêt.', 'ARRÊTER', 'Désabonner', 'désinscription']) assert.equal(keywordOf(v), 'stop', v);
  for (const v of ['Baja', 'no más', 'No mas mensajes', 'darme de baja']) assert.equal(keywordOf(v), 'stop', v);
  for (const v of ['الغاء', 'إلغاء', 'إِلْغَاء', 'تـوقـف', 'الغاء الاشتراك']) assert.equal(keywordOf(v), 'stop', v);
  for (const v of ['הסר', 'הָסֵר', 'ਬੰਦ', 'ਬੰਦ ਕਰੋ', 'बंद करें', 'روکیں', '退订', '退訂。', '配信停止', '수신거부', '수신 거부']) assert.equal(keywordOf(v), 'stop', v);
  assert.equal(keywordOf('ＳＴＯＰ'), 'stop', 'English on a full-width keyboard');
  assert.equal(keywordOf('Stöp'), 'stop', 'accents off');
});

test('inside a longer reply: only the flag, never an opt-out', () => {
  const flagged = ['Por favor, dame de baja ya', 'Merci, arrêt svp', 'Bitte abmelden danke', 'من فضلك توقف عن الرسائل', 'ਕਿਰਪਾ ਕਰਕੇ ਬੰਦ ਕਰੋ ਜੀ', '请退订谢谢', '수신거부합니다', 'もう配信停止してください', 'Paki tigil na po'];
  for (const b of flagged) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), true, b);
  }
  // Common words that only opt out as a whole message, never flag inside one.
  for (const b of ['Unstoppable', 'I play alto sax', 'basta pasta night?', 'fin whale spotted', 'The end is near, vote early', 'Fine by me', 'fine']) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), oldAsks(b), b);
  }
  // Words that are ordinary inside a sentence in their own language, or in
  // English, opt out alone and never flag inside: Urdu ختم ("finished"),
  // Spanish BAJA, Portuguese REMOVER. The longer phrases still flag.
  for (const b of ['میٹنگ کب ختم ہوگی؟', 'کام ختم ہو گیا', 'Vivo en Baja California', 'Comprei removedor e remover de esmalte']) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), false, b);
  }
  for (const v of ['ختم', 'Baja', 'remover']) assert.equal(keywordOf(v), 'stop', v);
  assert.equal(keywordOf('alto'), 'stop', 'alone, it is a request');
  assert.equal(keywordOf('Basta!'), 'stop');
});

test('nothing new opts a number back in', () => {
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    for (const w of l.start) {
      assert.equal(keywordOf(w), null, `${code}: ${w} is listed, not wired`);
      assert.equal(otherStart(w), true, `${code}: ${w} is recognised for when it is wired`);
    }
  }
  assert.equal(keywordOf('START'), 'start', 'English START still does');
});
