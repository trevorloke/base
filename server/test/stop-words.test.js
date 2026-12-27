// Opt-out words in every language (I18N.md §3.3, D18). English is exactly
// what it was (the old functions are copied here from 34a4194 and every
// English reply gets the same answer). Each other language's stop words
// opt out as a whole message, folded for case, accents, vowel marks and
// punctuation; inside a longer reply they only raise the one-tap flag.
// A short word that is also an ordinary reply somewhere ("Basta", "Fin",
// "Alto") never opts out by itself: alone it raises the flag, and a person
// decides. Nothing new ever opts a number back in: opt-outs only widen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keywordOf, asksToStop } from '../ext/texting/rules.js';
import { STOP_LISTS, foldReply, otherStart } from '../../shared/i18n/stopwords.js';
import { APP_CODES } from '../../shared/i18n/languages.js';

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
  // English with an apostrophe or quotes about it.
  "'STOP'", "'stop'", '\u2018STOP\u2019', "don't", "Fin's here", "I can't make it",
];

// Short words that mean stop in one language and are an ordinary reply, a
// name or an English word in another ("Basta" is "just because" in
// Filipino, "Fin" is a name, "Alto" and "Baja" are high and low). None may
// ever opt a number out by itself.
const NEVER_ALONE = ['BASTA', 'FIN', 'ALTO', 'BAJA', 'TOKA', 'CHEGA', 'FIM', 'ENDE', 'REMOVER'];

test('English: every reply gets exactly the answer it got before', () => {
  for (const b of ENGLISH) {
    assert.equal(keywordOf(b), oldKeyword(b), `keyword ${JSON.stringify(b)}`);
    assert.equal(asksToStop(b), oldAsks(b), `flag ${JSON.stringify(b)}`);
  }
  // No English keyword moved for the short words either: none opts out.
  for (const w of NEVER_ALONE) {
    for (const v of [w, w.toLowerCase(), w[0] + w.slice(1).toLowerCase(), `${w}!`, `${w.toLowerCase()}.`, `'${w}'`, `${w} \u2764\uFE0F`]) {
      assert.equal(keywordOf(v), oldKeyword(v), `keyword ${JSON.stringify(v)}`);
      assert.equal(keywordOf(v), null, `no opt-out ${JSON.stringify(v)}`);
    }
  }
});

test('a short word that is an ordinary reply elsewhere only raises the flag, and only alone', () => {
  const stops = new Set(Object.values(STOP_LISTS).flatMap((l) => [...l.stop, ...l.stopWhole].map(foldReply)));
  const flagWhole = new Set(Object.values(STOP_LISTS).flatMap((l) => l.flagWhole.map(foldReply)));
  for (const w of NEVER_ALONE) {
    assert.ok(!stops.has(w), `${w} is not an automatic stop word`);
    assert.ok(flagWhole.has(w), `${w} is listed as flag-only`);
    for (const v of [w, w.toLowerCase(), `${w}!`, ` ${w}. `]) {
      assert.equal(keywordOf(v), null, v);
      assert.equal(asksToStop(v), true, `${v} raises the flag for a person`);
    }
  }
  for (const b of ['I play alto sax', 'basta pasta night?', 'fin whale spotted', 'Vivo en Baja California', 'nail polish remover', 'Am Ende gut', 'Toka hapa kesho']) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), false, b);
  }
  // Nothing on a flag-only list is also an opt-out word.
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    for (const w of [...l.flag, ...l.flagWhole]) assert.ok(!stops.has(foldReply(w)), `${code}: ${w}`);
  }
});

test('other ways people say stop raise the flag and never opt out by themselves', () => {
  const said = [
    'Arr\u00eatez', 'Arr\u00eate', 'D\u00e9sabonnez-moi', 'Arr\u00eatez svp',
    'No quiero m\u00e1s mensajes', 'No me env\u00eden m\u00e1s', 'Alto por favor', 'Baja por favor', 'Detente',
    '\u092c\u0902\u0926 \u0915\u0930\u094b', '\u092c\u0902\u0926 \u0915\u0930 \u0926\u094b', '\u092e\u0924 \u092d\u0947\u091c\u094b', '\u0930\u0941\u0915\u094b',
    '\u0a2c\u0a70\u0a26 \u0a15\u0a30 \u0a26\u0a3f\u0a13', '\u0a28\u0a3e \u0a2d\u0a47\u0a1c\u0a4b',
    '\u0628\u0646\u062f \u06a9\u0631\u0648', '\u0628\u0646\u062f \u06a9\u0631 \u062f\u06cc\u06ba', '\u0645\u062a \u0628\u06be\u06cc\u062c\u0648',
    '\u05ea\u05e4\u05e1\u05d9\u05e7\u05d5', '\u05dc\u05d4\u05e1\u05d9\u05e8',
    '\u53d6\u6d88', '\u522b\u53d1\u4e86', '\u5225\u767c\u4e86',
    'Aufh\u00f6ren', 'Abmeldung', 'Huwag na', 'ayoko na', '\u3059\u3068\u3063\u3077',
    '\uadf8\ub9cc \ubcf4\ub0b4\uc138\uc694', '\uadf8\ub9cc\ud574\uc694',
  ];
  for (const b of said) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), true, b);
  }
  // A whole-only flag word means nothing inside a sentence.
  for (const b of ['\u53d6\u6d88\u4f1a\u8bae\u4e86\u5417', '\u0925\u094b\u0921\u093c\u093e \u0930\u0941\u0915\u094b \u092e\u0948\u0902 \u0906 \u0930\u0939\u093e \u0939\u0942\u0901']) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), false, b);
  }
});

test('Korean: the short words opt out alone and do not flag inside a name or a sentence', () => {
  for (const v of ['\uc815\uc9c0', '\uc911\uc9c0', '\uadf8\ub9cc', '\uc218\uc2e0\uac70\ubd80']) assert.equal(keywordOf(v), 'stop', v);
  for (const b of ['\uc815\uc9c0\ud6c8', '\uc815\uc9c0\uc601\uc785\ub2c8\ub2e4', '\uadf8\ub9cc\ud07c \uc88b\uc544\uc694', '\uc911\uc9c0\ub97c \ubaa8\uc544']) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), false, b);
  }
  for (const b of ['\uc218\uc2e0\uac70\ubd80\ud569\ub2c8\ub2e4', '\uc774\uc81c \uadf8\ub9cc \ubcf4\ub0b4\uc138\uc694']) assert.equal(asksToStop(b), true, b);
});

test('emoji with a variation selector or keycap after a stop word', () => {
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    for (const w of [...l.stop, ...l.stopWhole]) {
      for (const v of [`${w} \u2764\uFE0F`, `${w} \u2665\uFE0F`, `${w} \u2639\uFE0F`, `${w}\u203C\uFE0F`]) assert.equal(keywordOf(v), 'stop', `${code}: ${JSON.stringify(v)}`);
      // A keycap leaves its digit behind: not the whole message, so a person decides.
      if (l.stop.includes(w)) assert.equal(asksToStop(`${w} 1\uFE0F\u20E3`), true, `${code}: ${w} keycap`);
    }
  }
  assert.equal(keywordOf('STOP \u2764\uFE0F'), 'stop');
});

test('a stop word in single quotes, or joined by an apostrophe', () => {
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    for (const w of [...l.stop, ...l.stopWhole]) {
      for (const v of [`'${w}'`, `\u2018${w}\u2019`]) assert.equal(keywordOf(v), 'stop', `${code}: ${v}`);
    }
  }
  for (const b of ["l'arr\u00eat", "L\u2019arr\u00eat svp", "merci 'arr\u00eat' svp"]) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), true, b);
  }
});

test('every language has a list that says where it comes from', () => {
  // Every language texts are written in. A website-only language (siteOnly)
  // sends none; it joins the app with a reviewed list of its own, never a guess.
  assert.deepEqual(Object.keys(STOP_LISTS).sort(), [...APP_CODES].sort());
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    assert.ok(typeof l.source === 'string' && l.source.length > 20, `${code} cites its source`);
    assert.equal(typeof l.review, 'boolean', code);
    if (code !== 'en' && !l.review) assert.equal(l.approved, 'owner, 2026-12-02', `${code}: who approved it, and when`);
    for (const k of ['stop', 'stopWhole', 'flag', 'flagWhole', 'start']) assert.ok(Array.isArray(l[k]), `${code}.${k}`);
    if (code !== 'en') assert.ok(l.stop.length + l.stopWhole.length >= 3 && l.stop.length >= 1, `${code} has stop words`);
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
  for (const w of ['PARE', 'SIGE', 'OO', 'OPO', 'SALAMAT', 'BASTA', 'PARA', 'HUWAG NA']) assert.ok(!stops.has(w), w);
  // Nor words that are a name or an everyday word in English or another
  // language here: these may only ever raise the flag.
  for (const w of NEVER_ALONE) assert.ok(!stops.has(w), w);
});

test('each language: its stop words opt out as a whole message', () => {
  for (const [code, l] of Object.entries(STOP_LISTS)) {
    for (const w of [...l.stop, ...l.stopWhole]) {
      for (const v of [w, w.toLowerCase(), ` ${w}. `, `${w}!!`, `${w} 🙏`]) assert.equal(keywordOf(v), 'stop', `${code}: ${JSON.stringify(v)}`);
    }
  }
  for (const v of ['ARRÊT', 'arret', 'Arrêt ', 'arrêt.', 'ARRÊTER', 'Désabonner', 'désinscription']) assert.equal(keywordOf(v), 'stop', v);
  for (const v of ['no más', 'No mas mensajes', 'darme de baja']) assert.equal(keywordOf(v), 'stop', v);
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
  for (const b of ['Unstoppable', 'I play alto sax', 'basta pasta night?', 'fin whale spotted', 'The end is near, vote early', 'Fine by me', 'fine', 'No mas tacos por favor']) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), oldAsks(b), b);
  }
  // Words that are ordinary inside a sentence in their own language, or in
  // English, never flag inside: Urdu ختم ("finished"), Spanish BAJA,
  // Portuguese REMOVER. The longer phrases still flag.
  for (const b of ['میٹنگ کب ختم ہوگی؟', 'کام ختم ہو گیا', 'Vivo en Baja California', 'Comprei removedor e remover de esmalte']) {
    assert.equal(keywordOf(b), null, b);
    assert.equal(asksToStop(b), false, b);
  }
  for (const v of ['ختم', 'بند', 'No mas']) assert.equal(keywordOf(v), 'stop', v);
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
