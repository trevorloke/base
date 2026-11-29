// Opt-out words in every registry language, for texts (I18N.md §3.3, D18).
//
// English is server/ext/texting/rules.js's own path (STOP_WORDS,
// START_WORDS, ASKS_STOP), byte for byte as it was. This is a second path,
// asked only when the English one finds nothing, so it can only ever add
// opt-outs:
//   - a reply that is, as a whole, one of a language's stop words opts the
//     number out, as carriers do with STOP. Whole-message only: "alto",
//     "fin" and "basta" occur in ordinary replies.
//   - a reply with one of the `stop` words inside it only raises the thread's
//     one-tap "Opt out this number" flag; a person decides.
//   - `start` words are listed for review and NOT wired: nothing here opts a
//     number back in (START, in English, always does). Wiring them is a
//     decision for the lead and counsel, and a one-line change in rules.js.
// Every language is recognised always, whatever a campaign has switched on.
//
// Matching folds the reply first (foldReply): NFKC (full-width "ＳＴＯＰ" is
// STOP), upper case, accents off Latin letters (ARRÊT → ARRET), Arabic and
// Hebrew vowel marks, hamza seats and tatweel off, punctuation and emoji
// to spaces. The lists below are folded the same way when this loads.
//
// Each list says where it comes from. `review: true` marks words drafted
// from general usage that a fluent reviewer must confirm before release.
// None of them can opt anyone back in, but a wrong one is not cheap: a
// whole-message opt-out tags the number do-not-text in every campaign on
// the server that has texted it (server/ext/texting/public.js), and the
// carrier sends no confirmation, so the person is silently dropped. A word
// that is an ordinary reply in any language spoken here (English, or
// romanised Hindi, Punjabi and Urdu: "Acha" is "OK") is never listed, and a
// word that is ordinary inside a sentence goes in stopWhole, not stop.
//
//   stop       whole message opts out; inside a longer reply, raises the flag
//   stopWhole  whole message opts out; inside a reply means nothing (common words)
//   start      listed, not wired (see above)
export const STOP_LISTS = Object.freeze({
  en: {
    stop: [], stopWhole: [], start: [],
    source: 'server/ext/texting/rules.js STOP_WORDS, START_WORDS and ASKS_STOP (carrier and CTIA keywords), unchanged; this path adds only English typed on another keyboard (ＳＴＯＰ).',
    review: false,
  },
  es: {
    stop: ['DARME DE BAJA', 'DAME DE BAJA', 'DETENER', 'PARAR', 'CANCELAR', 'DESUSCRIBIR', 'DESUSCRIBIRME', 'NO MAS MENSAJES', 'NO ME ENVIES MAS'],
    stopWhole: ['BAJA', 'ALTO', 'BASTA', 'FIN', 'NO MAS'],
    start: ['ALTA', 'INICIAR', 'REANUDAR'],
    source: 'Drafted. Twilio Advanced Opt-Out takes Spanish keyword sets ("Language Specific Keywords"); BAJA is common Latin American and US Spanish SMS practice, unconfirmed by a carrier list. BAJA alone opts out; inside a reply it is a place ("Baja California"), so only DARME/DAME DE BAJA flag.',
    review: true,
  },
  de: {
    stop: ['STOPP', 'ABMELDEN', 'ABBESTELLEN', 'AUSTRAGEN', 'KEINE SMS', 'KEINE NACHRICHTEN'],
    stopWhole: ['ENDE'],
    start: ['ANMELDEN'],
    source: 'Drafted from general German usage (STOPP is the German spelling of STOP).',
    review: true,
  },
  ja: {
    stop: ['停止', '配信停止', '配信解除', '解除', '中止', 'ストップ', 'やめて'],
    stopWhole: [],
    start: ['開始', '再開'],
    source: 'Drafted (配信停止 / 配信解除 are the usual words in Japanese marketing messages).',
    review: true,
  },
  pt: {
    stop: ['SAIR', 'PARAR', 'CANCELAR', 'DESCADASTRAR', 'DESINSCREVER'],
    stopWhole: ['REMOVER', 'CHEGA', 'FIM'],
    start: ['VOLTAR', 'INICIAR'],
    source: 'Drafted (SAIR and CANCELAR are the usual words in Brazilian SMS). REMOVER is whole-message only: inside a reply it is English ("nail polish remover"). PARE is left out on purpose: in Filipino "Pare" means "buddy"; PARAR covers it.',
    review: true,
  },
  it: {
    stop: ['ANNULLA', 'CANCELLA', 'DISISCRIVI', 'DISISCRIVIMI', 'RIMUOVIMI', 'NON SCRIVERMI PIU'],
    stopWhole: ['BASTA'],
    start: ['RIPRENDI', 'ISCRIVIMI'],
    source: 'Drafted from general Italian usage. FINE is left out on purpose: in English "Fine" means yes.',
    review: true,
  },
  sw: {
    stop: ['SITISHA', 'SIMAMISHA', 'ONDOA', 'NIONDOE', 'JIONDOE'],
    stopWhole: ['TOKA'],
    start: ['ANZA', 'ENDELEA'],
    source: 'Drafted from general Swahili usage. ACHA ("leave off") is left out on purpose: in romanised Hindi, Punjabi and Urdu "Acha" means "OK".',
    review: true,
  },
  ar: {
    stop: ['توقف', 'أوقف', 'إيقاف', 'إلغاء', 'إلغاء الاشتراك', 'الغاء الاشتراك'],
    stopWhole: [],
    start: ['ابدأ', 'بدء'],
    source: 'Drafted from general Arabic usage; vowel marks and hamza seats are folded, so إلغاء and الغاء both match.',
    review: true,
  },
  he: {
    stop: ['הסר', 'הסרה', 'הסירו', 'עצור', 'תפסיק', 'ביטול'],
    stopWhole: [],
    start: ['התחל'],
    source: 'הסר is the removal word Israeli commercial messages use under the Communications Law (section 30A); the others are drafted.',
    review: true,
  },
  fr: {
    stop: ['ARRET', 'ARRETER', 'DESABONNER', 'DESABONNEMENT', 'DESINSCRIRE', 'DESINSCRIPTION', 'ANNULER'],
    stopWhole: ['FIN'],
    start: ['DEMARRER', 'REPRENDRE'],
    source: 'ARRET (ARRÊT) is the French opt-out keyword Canadian short codes must answer (CWTA guidelines; Twilio, "How to Use Advanced Opt Out for Canadian Short Code Keyword Responses"); the others are drafted.',
    review: true,
  },
  pa: {
    stop: ['ਬੰਦ ਕਰੋ', 'ਰੋਕੋ', 'ਰੋਕ ਦਿਓ'],
    stopWhole: ['ਬੰਦ'],
    start: ['ਸ਼ੁਰੂ'],
    source: 'Drafted from general Punjabi (Gurmukhi) usage. ਬੰਦ ("closed") alone opts out; inside a reply only ਬੰਦ ਕਰੋ flags.',
    review: true,
  },
  'zh-Hans': {
    stop: ['退订', '取消订阅', '停止', '停止发送', '不要再发'],
    stopWhole: [],
    start: ['订阅', '开始'],
    source: '退订 is the unsubscribe word Chinese commercial SMS use ("回复TD退订"); TD itself is left out (in Canada it is a bank); the others are drafted.',
    review: true,
  },
  'zh-Hant': {
    stop: ['退訂', '取消訂閱', '停止', '停止發送', '不要再發'],
    stopWhole: [],
    start: ['訂閱', '開始'],
    source: 'The Traditional forms of the zh-Hans list; drafted.',
    review: true,
  },
  hi: {
    stop: ['रोकें', 'रोको', 'बंद करें', 'सदस्यता रद्द', 'सदस्यता समाप्त'],
    stopWhole: ['बंद'],
    start: ['शुरू'],
    source: 'Drafted from general Hindi usage. बंद ("closed") alone opts out; inside a reply only बंद करें flags.',
    review: true,
  },
  tl: {
    stop: ['TIGIL', 'ITIGIL', 'HINTO', 'IHINTO', 'TAMA NA', 'AYAW KO NA'],
    stopWhole: [],
    start: ['SIMULA', 'UMPISA'],
    source: 'Drafted from general Filipino usage. TAMA alone is left out: it means "right".',
    review: true,
  },
  ko: {
    stop: ['수신거부', '수신 거부', '중지', '정지', '그만'],
    stopWhole: [],
    start: ['시작', '수신동의'],
    source: '수신거부 is the opt-out word Korean commercial messages carry (Information and Communications Network Act, article 50); the others are drafted.',
    review: true,
  },
  ur: {
    stop: ['بند کریں', 'روکیں', 'روکو'],
    stopWhole: ['بند', 'ختم'],
    start: ['شروع'],
    source: 'Drafted from general Urdu usage. بند ("closed") and ختم ("finished") alone opt out, as END does in English; inside a reply they are ordinary words, so only بند کریں flags.',
    review: true,
  },
});

const MARKS = /[̀-֑ͯ-ׇؐ-ًؚ-ٰٟۖ-ۭـ]/g;
const ARABIC_FORMS = { 'ك': 'ک', 'ي': 'ی', 'ى': 'ی', 'ة': 'ه', 'ۀ': 'ه' };
export const foldReply = (body) => String(body ?? '')
  .normalize('NFKC').replace(/[‘’]/g, "'")
  .normalize('NFD').replace(MARKS, '').normalize('NFC')
  .replace(/[كيىةۀ]/g, (c) => ARABIC_FORMS[c])
  .toUpperCase()
  .replace(/[^\p{L}\p{N}\p{M}']+/gu, ' ').replace(/\s+/g, ' ')
  .trim();

// Scripts written without spaces between words (or, for Korean, with
// endings joined on): a word inside a reply is found as a substring.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const folded = (list) => list.map(foldReply).filter(Boolean);
const WHOLE = new Set(); const INSIDE = []; const START = new Set();
for (const l of Object.values(STOP_LISTS)) {
  for (const w of folded([...l.stop, ...l.stopWhole])) WHOLE.add(w);
  INSIDE.push(...folded(l.stop));
  for (const w of folded(l.start)) START.add(w);
}

// The whole reply is a stop word in some language.
export const otherStop = (body) => WHOLE.has(foldReply(body));
// A stop word inside a longer reply (the flag, never an opt-out).
export const otherAsksStop = (body) => {
  const f = foldReply(body);
  if (!f || WHOLE.has(f)) return false;
  const spaced = ` ${f} `;
  return INSIDE.some((w) => (UNSPACED.test(w) ? f.includes(w) : spaced.includes(` ${w} `)));
};
// Listed for review; not wired anywhere (see the top of this file).
export const otherStart = (body) => START.has(foldReply(body));
