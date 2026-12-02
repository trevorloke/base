// Opt-out words in every registry language, for texts (I18N.md §3.3, D18).
//
// English is server/ext/texting/rules.js's own path (STOP_WORDS,
// START_WORDS, ASKS_STOP), byte for byte as it was. This is a second path,
// asked only when the English one finds nothing, so it can only ever add
// opt-outs:
//   - a reply that is, as a whole, one of a language's stop words opts the
//     number out, as carriers do with STOP.
//   - a reply with one of the `stop` words inside it only raises the thread's
//     one-tap "Opt out this number" flag; a person decides.
//   - a short word that means stop in one language and is an everyday
//     reply, a name or an English word in another ("Basta" is "just
//     because" in Filipino, "Fin" is a name, "Alto" and "Baja" are high and
//     low) never opts anyone out. Alone, it raises the flag (`flagWhole`);
//     inside a longer reply it means nothing.
//   - other ways people say stop that are less sure (verb forms, "don't
//     send") raise the flag only (`flag`). A wrong flag costs one glance.
//   - `start` words are listed for review and NOT wired: nothing here opts a
//     number back in (START, in English, always does). Wiring them is a
//     decision for the lead and counsel, and a one-line change in rules.js.
// Every language is recognised always, whatever a campaign has switched on.
//
// Matching folds the reply first (foldReply): NFKC (full-width "ＳＴＯＰ" is
// STOP), upper case, accents off Latin letters (ARRÊT → ARRET), Arabic and
// Hebrew vowel marks, hamza seats and tatweel off, punctuation and emoji
// to spaces (with the marks an emoji carries: the variation selector in
// "❤️", the keycap in "1️⃣"). The lists below are folded the same way when
// this loads. Single quotes about a word, and a French "l'", are looked
// through here, never in the English path.
//
// Each list says where it comes from. `review: true` marks words drafted
// from general usage that are not yet approved for release. On 2026-12-02
// the owner approved every drafted list for release (`approved` says so);
// a fluent speaker has not yet confirmed them word by word, so a fix from one
// is still welcome. A new list starts at `review: true`.
// None of them can opt anyone back in, but a wrong one is not cheap: a
// whole-message opt-out tags the number do-not-text in every campaign on
// the server that has texted it (server/ext/texting/public.js), and the
// carrier sends no confirmation, so the person is silently dropped. A word
// that is an ordinary reply in any language spoken here (English, Filipino,
// or romanised Hindi, Punjabi and Urdu: "Acha" is "OK") is never an
// opt-out: it is left out or goes in flagWhole. A word that is ordinary
// inside a sentence goes in stopWhole, not stop.
//
//   stop       whole message opts out; inside a longer reply, raises the flag
//   stopWhole  whole message opts out; inside a reply means nothing (common words)
//   flag       whole message or inside a reply: raises the flag, never opts out
//   flagWhole  whole message raises the flag; inside a reply means nothing
//   start      listed, not wired (see above)
export const STOP_LISTS = Object.freeze({
  en: {
    stop: [], stopWhole: [], flag: [], flagWhole: [], start: [],
    source: 'server/ext/texting/rules.js STOP_WORDS, START_WORDS and ASKS_STOP (carrier and CTIA keywords), unchanged; this path adds only English typed on another keyboard (ＳＴＯＰ).',
    review: false,
  },
  es: {
    stop: ['DARME DE BAJA', 'DAME DE BAJA', 'DETENER', 'PARAR', 'CANCELAR', 'DESUSCRIBIR', 'DESUSCRIBIRME', 'NO MAS MENSAJES', 'NO ME ENVIES MAS'],
    stopWhole: ['NO MAS'],
    flag: ['NO QUIERO MAS', 'NO ME ENVIEN', 'ALTO POR FAVOR', 'BAJA POR FAVOR'],
    flagWhole: ['BAJA', 'ALTO', 'BASTA', 'FIN', 'DETENTE'],
    start: ['ALTA', 'INICIAR', 'REANUDAR'],
    source: 'Drafted. Twilio Advanced Opt-Out takes Spanish keyword sets ("Language Specific Keywords"); BAJA is common Latin American and US Spanish SMS practice, unconfirmed by a carrier list. BAJA, ALTO, BASTA and FIN alone only raise the flag: they are low, high, "just because" in Filipino, and a name. Inside a reply BAJA is a place ("Baja California"), so only DARME/DAME DE BAJA flag. PARA and PARE are left out: "for" in Spanish and Filipino, "buddy" in Filipino.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  de: {
    stop: ['STOPP', 'ABMELDEN', 'ABBESTELLEN', 'AUSTRAGEN', 'KEINE SMS', 'KEINE NACHRICHTEN'],
    stopWhole: [],
    flag: ['AUFHÖREN', 'ABMELDUNG'],
    flagWhole: ['ENDE'],
    start: ['ANMELDEN'],
    source: 'Drafted from general German usage (STOPP is the German spelling of STOP). ENDE alone only raises the flag.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  ja: {
    stop: ['停止', '配信停止', '配信解除', '解除', '中止', 'ストップ', 'やめて'],
    stopWhole: [],
    flag: ['すとっぷ'],
    flagWhole: [],
    start: ['開始', '再開'],
    source: 'Drafted (配信停止 / 配信解除 are the usual words in Japanese marketing messages).',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  pt: {
    stop: ['SAIR', 'PARAR', 'CANCELAR', 'DESCADASTRAR', 'DESINSCREVER'],
    stopWhole: [],
    flag: [],
    flagWhole: ['REMOVER', 'CHEGA', 'FIM'],
    start: ['VOLTAR', 'INICIAR'],
    source: 'Drafted (SAIR and CANCELAR are the usual words in Brazilian SMS). REMOVER, CHEGA and FIM alone only raise the flag; inside a reply REMOVER is English ("nail polish remover"). PARE is left out on purpose: in Filipino "Pare" means "buddy"; PARAR covers it.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  it: {
    stop: ['ANNULLA', 'CANCELLA', 'DISISCRIVI', 'DISISCRIVIMI', 'RIMUOVIMI', 'NON SCRIVERMI PIU'],
    stopWhole: [],
    flag: [],
    flagWhole: ['BASTA'],
    start: ['RIPRENDI', 'ISCRIVIMI'],
    source: 'Drafted from general Italian usage. BASTA alone only raises the flag: in Filipino it is an everyday reply ("just because"). FINE is left out on purpose: in English "Fine" means yes.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  sw: {
    stop: ['SITISHA', 'SIMAMISHA', 'ONDOA', 'NIONDOE', 'JIONDOE'],
    stopWhole: [],
    flag: [],
    flagWhole: ['TOKA'],
    start: ['ANZA', 'ENDELEA'],
    source: 'Drafted from general Swahili usage. TOKA alone only raises the flag. ACHA ("leave off") is left out on purpose: in romanised Hindi, Punjabi and Urdu "Acha" means "OK".',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  ar: {
    stop: ['توقف', 'أوقف', 'إيقاف', 'إلغاء', 'إلغاء الاشتراك', 'الغاء الاشتراك'],
    stopWhole: [],
    flag: [],
    flagWhole: [],
    start: ['ابدأ', 'بدء'],
    source: 'Drafted from general Arabic usage; vowel marks and hamza seats are folded, so إلغاء and الغاء both match.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  he: {
    stop: ['הסר', 'הסרה', 'הסירו', 'עצור', 'תפסיק', 'ביטול'],
    stopWhole: [],
    flag: ['תפסיקו', 'להסיר'],
    flagWhole: [],
    start: ['התחל'],
    source: 'הסר is the removal word Israeli commercial messages use under the Communications Law (section 30A); the others are drafted.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  fr: {
    stop: ['ARRET', 'ARRETER', 'DESABONNER', 'DESABONNEMENT', 'DESINSCRIRE', 'DESINSCRIPTION', 'ANNULER'],
    stopWhole: [],
    flag: ['ARRETEZ', 'ARRETE', 'DESABONNEZ', 'DESINSCRIVEZ'],
    flagWhole: ['FIN'],
    start: ['DEMARRER', 'REPRENDRE'],
    source: 'ARRET (ARRÊT) is the French opt-out keyword Canadian short codes must answer (CWTA guidelines; Twilio, "How to Use Advanced Opt Out for Canadian Short Code Keyword Responses"); the others are drafted. FIN alone only raises the flag: it is also a name.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  pa: {
    stop: ['ਬੰਦ ਕਰੋ', 'ਰੋਕੋ', 'ਰੋਕ ਦਿਓ'],
    stopWhole: ['ਬੰਦ'],
    flag: ['ਬੰਦ ਕਰ', 'ਨਾ ਭੇਜੋ'],
    flagWhole: [],
    start: ['ਸ਼ੁਰੂ'],
    source: 'Drafted from general Punjabi (Gurmukhi) usage. ਬੰਦ ("closed") alone opts out; inside a reply ਬੰਦ ਕਰੋ, ਬੰਦ ਕਰ … and ਨਾ ਭੇਜੋ flag.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  'zh-Hans': {
    stop: ['退订', '取消订阅', '停止', '停止发送', '不要再发'],
    stopWhole: [],
    flag: ['别发'],
    flagWhole: ['取消'],
    start: ['订阅', '开始'],
    source: '退订 is the unsubscribe word Chinese commercial SMS use ("回复TD退订"); TD itself is left out (in Canada it is a bank); the others are drafted.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  'zh-Hant': {
    stop: ['退訂', '取消訂閱', '停止', '停止發送', '不要再發'],
    stopWhole: [],
    flag: ['別發'],
    flagWhole: ['取消'],
    start: ['訂閱', '開始'],
    source: 'The Traditional forms of the zh-Hans list; drafted.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  hi: {
    stop: ['रोकें', 'रोको', 'बंद करें', 'सदस्यता रद्द', 'सदस्यता समाप्त'],
    stopWhole: ['बंद'],
    flag: ['बंद करो', 'बंद कर दो', 'मत भेजो'],
    flagWhole: ['रुको'],
    start: ['शुरू'],
    source: 'Drafted from general Hindi usage. बंद ("closed") alone opts out; inside a reply बंद करें and the everyday forms (बंद करो, बंद कर दो, मत भेजो) flag.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  tl: {
    stop: ['TIGIL', 'ITIGIL', 'HINTO', 'IHINTO', 'TAMA NA', 'AYAW KO NA'],
    stopWhole: [],
    flag: ['HUWAG NA', 'AYOKO NA'],
    flagWhole: [],
    start: ['SIMULA', 'UMPISA'],
    source: 'Drafted from general Filipino usage. TAMA alone is left out: it means "right".',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  ko: {
    stop: ['수신거부', '수신 거부'],
    stopWhole: ['중지', '정지', '그만'],
    flag: ['그만 보내', '그만보내', '그만해', '그만 해', '그만하세요'],
    flagWhole: [],
    start: ['시작', '수신동의'],
    source: '수신거부 is the opt-out word Korean commercial messages carry (Information and Communications Network Act, article 50); the others are drafted. 중지, 정지 and 그만 opt out alone only: joined to other letters they are names (정지훈) and other words (그만큼).',
    review: false,
    approved: 'owner, 2026-12-02',
  },
  ur: {
    stop: ['بند کریں', 'روکیں', 'روکو'],
    stopWhole: ['بند', 'ختم'],
    flag: ['بند کرو', 'بند کر', 'مت بھیجو'],
    flagWhole: [],
    start: ['شروع'],
    source: 'Drafted from general Urdu usage. بند ("closed") and ختم ("finished") alone opt out, as END does in English; inside a reply they are ordinary words, so only بند کریں and the everyday forms (بند کرو, بند کر …, مت بھیجو) flag.',
    review: false,
    approved: 'owner, 2026-12-02',
  },
});

const MARKS = /[̀-֑ͯ-ׇؐ-ًؚ-ٰٟۖ-ۭـ]/g;
const ARABIC_FORMS = { 'ك': 'ک', 'ي': 'ی', 'ى': 'ی', 'ة': 'ه', 'ۀ': 'ه' };
export const foldReply = (body) => String(body ?? '')
  .normalize('NFKC').replace(/[‘’]/g, "'")
  .normalize('NFD').replace(MARKS, '').normalize('NFC')
  .replace(/[كيىةۀ]/g, (c) => ARABIC_FORMS[c])
  .toUpperCase()
  // The marks an emoji leaves behind (variation selectors, keycaps) are
  // marks too, and would otherwise stay stuck to the word.
  .replace(/[\uFE00-\uFE0F\u20D0-\u20FF\u{E0100}-\u{E01EF}]/gu, ' ')
  .replace(/[^\p{L}\p{N}\p{M}']+/gu, ' ').replace(/\s+/g, ' ')
  .trim();

// Scripts written without spaces between words (or, for Korean, with
// endings joined on): a word inside a reply is found as a substring.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const folded = (list) => list.map(foldReply).filter(Boolean);
const WHOLE = new Set(); const INSIDE = []; const FLAG_WHOLE = new Set(); const START = new Set();
for (const l of Object.values(STOP_LISTS)) {
  for (const w of folded([...l.stop, ...l.stopWhole])) WHOLE.add(w);
  INSIDE.push(...folded([...l.stop, ...l.flag]));
  for (const w of folded([...l.flag, ...l.flagWhole])) FLAG_WHOLE.add(w);
  for (const w of folded(l.start)) START.add(w);
}
// Single quotes about a reply ('ARRET') come off; an apostrophe inside it
// (l'arrêt) becomes a space for the look inside. Only this path does this:
// English replies are read by rules.js as they always were.
const unquoted = (f) => f.replace(/(^|\s)'+/g, '$1').replace(/'+(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
const apart = (f) => f.replace(/'+/g, ' ').replace(/\s+/g, ' ').trim();
const wholeIn = (set, f) => set.has(f) || set.has(unquoted(f));

// The whole reply is a stop word in some language.
export const otherStop = (body) => wholeIn(WHOLE, foldReply(body));
// A stop word inside a longer reply, or a flag-only word (the flag, never
// an opt-out).
export const otherAsksStop = (body) => {
  const f = foldReply(body);
  if (!f || wholeIn(WHOLE, f)) return false;
  if (wholeIn(FLAG_WHOLE, f)) return true;
  return [f, apart(f)].some((g) => {
    const spaced = ` ${g} `;
    return INSIDE.some((w) => (UNSPACED.test(w) ? g.includes(w) : spaced.includes(` ${w} `)));
  });
};
// Listed for review; not wired anywhere (see the top of this file).
export const otherStart = (body) => START.has(foldReply(body));
