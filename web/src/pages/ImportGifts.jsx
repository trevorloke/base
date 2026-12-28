// Donations → More → Import donations (/money/import) — gifts made in another
// tool, brought in from its spreadsheet, so the year's limit, the donor
// tiers, next year's lapsed list and the disclosure all see them. Three
// steps, one button each, the way People → Import works (its file reader
// and its steps are shared with it):
//   1 Choose a file    a CSV, or an Excel workbook's first sheet (or paste)
//   2 Match columns    each column → what it is. No tool's column names are
//                      assumed: components/GiftColumns.js matches a heading
//                      by what it means, then by the values, and the person
//                      corrects it. A Payment status column brings in only
//                      what went through (its words asked about, like Paid
//                      by's). Then Check — a dry run, nothing saved.
//   3 Import           what the check found: the gifts and their total, the
//                      donors found, the gifts that need a donor, what is
//                      already here, what can't come in — and anyone the
//                      file would take over the year's limit. Import saves
//                      them a call at a time (one import, so a call sent
//                      twice adds nothing).
// A gift brought in is quiet: no receipt number is used, nothing is
// emailed, no ladder starts, and it is not in To thank (the server's rule).
// Under the steps: the files brought in before, each taken back whole for a
// day. Managers and treasurers only (the server refuses anyone else).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useOutletContext } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { SLATES as FALLBACK_SLATES, slateLabel } from '@base-win/shared/canvass';
import { dateOrderOf, readGiftDate } from '@base-win/shared/giftfile';
import { action, fmtMoney } from '../api.js';
import { newClientId } from '../offline.js';
import { readXlsx, toCsv } from '../components/xlsx.js';
import {
  GIFT_FIELDS, SKIP, SCI_RE, guessGiftMapping, giftRow, fileRows, callsOf, tallyOf, overLimit,
  valuesIn, methodOf, slateOf, statusOf, columnValues, usedFor, keepUsed,
} from '../components/GiftColumns.js';
import { ImportsList, invalidateGifts } from '../components/GiftImportBits.jsx';
import {
  readTable, shapeTable, decodeBytes, isSpreadsheetBinary, fmtN, fmtMB, breathe, DELIM_NAMES, MAX_FILE_BYTES,
  Step, Bar, Reveal, InvalidList, rowsWord, colsWord, sourceName, PASTED,
} from './ImportPeople.jsx';
import { t as wt } from '../imports-words.js';
import './shifts.css';
import '../components/gift-import.css';

const AGENT_ROLES = ['manager', 'treasurer'];
const MONEY_ROLES = ['manager', 'treasurer', 'staff'];
const GIFTS = { one: 'gift', many: 'gifts' };
const METHOD_KEYS = { card: 'card', etransfer: 'etransfer', cheque: 'cheque', cash: 'cash', pad: 'pad', 'in-kind': 'inKind' };
const methodWord = (code) => (METHOD_KEYS[code] ? wt(`imports.gifts.method.${METHOD_KEYS[code]}`) : code);
// Read at render, so the words follow the language.
const methods = () => Object.keys(METHOD_KEYS).map((code) => [code, methodWord(code)]);
const slatesOf = (me) => (Array.isArray(me?.org?.slates) && me.org.slates.length ? me.org.slates : FALLBACK_SLATES);
// "Mar 4, 2026" from 2026-03-04 (the day as written, never shifted).
const dayWords = (iso) => {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return y && m && d ? new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
};

function errText(e) {
  if (!e?.status) return wt('imports.err.offline');
  if (e.status === 401) return wt('imports.err.signedOut');
  if (e.status === 403) return wt('imports.gifts.err.agentOnly');
  const m = String(e.message || '').trim();
  return m ? wt(/[.!?]$/.test(m) ? 'imports.err.saidAsIs' : 'imports.err.said', { message: m }) : wt('imports.err.other', { status: e.status });
}

const Head = () => (
  <div className="page-head imp-head">
    <div>
      <Link to="/money" className="eyebrow imp-back">{wt('imports.gifts.back')}</Link>
      <h1>{wt('imports.gifts.title')}</h1>
    </div>
  </div>
);

export default function ImportGifts() {
  const { me } = useOutletContext() ?? {};
  if (!MONEY_ROLES.includes(me?.role)) return <Navigate to="/money" replace />;
  if (!AGENT_ROLES.includes(me.role)) {
    return (
      <div className="imp-page">
        <Head />
        <p className="ops-empty">{wt('imports.gifts.agentOnly')}</p>
      </div>
    );
  }
  return <Flow me={me} />;
}

function Count({ label, value, note, tone }) {
  return (
    <div className={`imp-count${tone ? ` is-${tone}` : ''}`}>
      <dt className="eyebrow">{label}</dt>
      <dd>
        <span className="imp-count__n mono">{value}</span>
        {note && <span className="imp-count__note">{note}</span>}
      </dd>
    </div>
  );
}

// What each value of a column means: the file's own words, most common
// first, each with a choice (the same rows People → Import uses for ratings).
function Meanings({ title, hint, values, current, own, options, none, onPick, disabled, say }) {
  return (
    <section className="imp-rmap gi-rmap" aria-label={title}>
      <p className="imp-hint imp-hint--sm gi-rmap-hint">{hint}</p>
      <ul className="imp-rmap__list">
        {values.map(({ value, n }) => {
          const cur = current(value) || '';
          return (
            <li key={value.toLowerCase()} className={`imp-rmap__row${cur ? ' is-used' : ''}`}>
              <span className="imp-rmap__val"><span className="imp-rmap__word">{value}</span> <span className="mono muted">{rowsWord(n)}</span></span>
              <span className="imp-map__arrow" aria-hidden="true">→</span>
              <select className="input imp-rmap__select" value={cur} disabled={disabled}
                aria-label={say(value)} onChange={(e) => onPick(value, e.target.value)}>
                <option value="">{none}</option>
                {options.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
              {own(value) && <span className="imp-rmap__own mono" aria-hidden="true">{wt('imports.yours')}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Flow({ me }) {
  const queryClient = useQueryClient();
  const slates = slatesOf(me);
  const timeZone = me?.workspace?.settings?.tz || me?.org?.tz || undefined;
  const fields = useMemo(() => GIFT_FIELDS.filter((f) => f.key !== 'slate' || slates.length > 1), [slates.length]);

  // Step 1 — the file
  const [source, setSource] = useState(null); // { name, headers, records, delimiter, all, header }
  const [loadError, setLoadError] = useState(null);
  const [reading, setReading] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  // Step 2 — the columns, then the check (a dry run). A change throws the check away.
  const [mapping, setMapping] = useState([]);
  const [orderPick, setOrderPick] = useState('mdy'); // 03/04/2026: which number is the month, when the file can't say
  const [methodMap, setMethodMap] = useState({}); // a Paid by value (lower-cased) → a method ('' not recorded), by choice
  const [slateMap, setSlateMap] = useState({}); // a Slate value → a slate ('' the first one), by choice
  const [statusMap, setStatusMap] = useState({}); // a Payment status value → 'in' ('' left out), by choice
  const [bumped, setBumped] = useState(null); // { col, key } — a column switched off by a pick
  const [check, setCheck] = useState(null); // { phase, done, total, answers: [{ res, part }], error }
  // Rows that look like a gift already typed in here: left out when ticked
  // (asked in the check; the same answers are counted again).
  const [leaveTyped, setLeaveTyped] = useState(false);
  // Step 3 — the import
  const [imp, setImp] = useState(null); // { phase, sent, total, fresh, waiting, already, flagged, invalid, totals, error, resumeAt }
  const run = useRef(null); // the import under way: its id and its calls, the same on a retry

  const busy = Boolean(reading) || check?.phase === 'running' || imp?.phase === 'running';
  const locked = busy || imp?.phase === 'done' || imp?.phase === 'error';

  // Don't lose a half-sent import to a stray tab close.
  useEffect(() => {
    if (imp?.phase !== 'running') return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [imp?.phase]);

  const fresh = () => { setCheck(null); setImp(null); setBumped(null); run.current = null; };
  const guess = (shaped, header) => guessGiftMapping(shaped.headers, shaped.records, { slates, noHeader: !header });

  const loadText = async (text, name, size = text.length) => {
    const what = `Reading ${fmtMB(size)}…`;
    let shown = -1;
    const t = await readTable(text, (share) => {
      const pct = Math.floor(share * 100);
      if (pct !== shown) { shown = pct; setReading(`${what} ${pct}%`); }
    }, GIFTS);
    if (t.error) { setLoadError(t.error); return; }
    const shaped = shapeTable(t.all, t.header, GIFTS);
    if (shaped.error) { setLoadError(shaped.error); return; }
    setLoadError(null);
    setSource({ name, ...t, ...shaped });
    setMapping(guess(shaped, t.header));
    setMethodMap({});
    setSlateMap({});
    setStatusMap({});
    setOrderPick('mdy');
    setLeaveTyped(false);
    fresh();
  };
  const setHeader = (on) => {
    if (!source) return;
    const shaped = shapeTable(source.all, on, GIFTS);
    if (shaped.error) return;
    setSource({ ...source, header: on, ...shaped });
    setMapping(guess(shaped, on));
    fresh();
  };
  const loadFile = async (file) => {
    if (!file) return;
    setLoadError(null);
    if (file.size > MAX_FILE_BYTES) { setLoadError(wt('imports.file.tooBig', { size: fmtMB(MAX_FILE_BYTES) })); return; }
    setReading(wt('imports.file.reading', { size: fmtMB(file.size) }));
    await breathe();
    try {
      let buf = await file.arrayBuffer();
      if (isSpreadsheetBinary(buf, file.name)) {
        // An Excel workbook (.xlsx): its first sheet. An old .xls, Numbers or OpenDocument file needs saving as CSV.
        if (!/\.(xlsx|xlsm)$/i.test(file.name) && new Uint8Array(buf.slice(0, 2))[0] !== 0x50) {
          setLoadError(wt('imports.file.oldSheet'));
          return;
        }
        let book;
        try {
          book = await readXlsx(buf);
        } catch (err) {
          setLoadError(err.message || wt('imports.file.badWorkbook'));
          return;
        }
        buf = null;
        await loadText(toCsv(book.rows), `${file.name} · ${book.sheet}`, file.size);
        return;
      }
      const text = decodeBytes(buf);
      buf = null;
      await loadText(text, file.name, file.size);
    } catch {
      setLoadError(wt('imports.file.unreadable'));
    } finally {
      setReading(null);
    }
  };
  const onPick = (e) => { const file = e.target.files?.[0]; e.target.value = ''; loadFile(file); };
  const onDrop = (e) => { e.preventDefault(); setDragOver(false); if (!locked) loadFile(e.dataTransfer?.files?.[0]); };
  const usePaste = async () => {
    if (!pasteText.trim()) { setLoadError(wt('imports.file.pasteFirst')); return; }
    setReading(wt('imports.file.readingPlain'));
    try { await loadText(pasteText, PASTED); } finally { setReading(null); }
    setPasteOpen(false);
  };
  const startOver = () => { setSource(null); setMapping([]); setMethodMap({}); setSlateMap({}); setStatusMap({}); setLeaveTyped(false); setLoadError(null); setPasteText(''); fresh(); };

  const setField = (col, key) => {
    let bump = null;
    setMapping(mapping.map((k, j) => {
      if (j === col) return key;
      if (key && k === key) { bump = { col: j, key }; return SKIP; }
      return k;
    }));
    setBumped(bump);
    setCheck(null);
  };

  // ── Derived ──
  const records = source?.records || [];
  const total = records.length;
  const col = (key) => mapping.indexOf(key);
  const dateCol = col('date');
  const methodCol = col('method');
  const slateCol = slates.length > 1 ? col('slate') : -1;
  const statusCol = col('status');
  // Which number of 03/04/2026 is the month: what the column itself says, else the person's pick.
  const orderSeen = useMemo(() => (source && dateCol >= 0 ? dateOrderOf(source.records.map((r) => r.cells[dateCol])) : null), [source, dateCol]);
  const order = orderSeen === 'mdy' || orderSeen === 'dmy' ? orderSeen : orderPick;
  const askOrder = orderSeen === 'either' || orderSeen === 'mixed';
  const orderExample = useMemo(() => {
    if (!askOrder) return null;
    const v = columnValues(source.records, dateCol, 2000).find((x) => readGiftDate(x, { order: 'mdy' }) && readGiftDate(x, { order: 'dmy' }));
    return v ? { value: v.split(/[ ,T]/)[0], mdy: dayWords(readGiftDate(v, { order: 'mdy' })), dmy: dayWords(readGiftDate(v, { order: 'dmy' })) } : null;
  }, [askOrder, source, dateCol]);
  const opts = useMemo(() => ({ order, timeZone, methodMap, slateMap, statusMap, slates }), [order, timeZone, methodMap, slateMap, statusMap, slates]);
  // The whole file as the rows to send, what can't be read here, and what its payment status leaves out.
  const file = useMemo(() => (source ? fileRows(source.records, mapping, opts) : { rows: [], unread: [], unpaid: [], repeats: 0, alike: 0 }), [source, mapping, opts]);
  const examples = useMemo(() => (source ? source.headers.map((_, i) => columnValues(source.records, i, 3)) : []), [source]);
  const preview = useMemo(() => (source ? source.records.slice(0, 5).map((r) => ({ at: r.row, ...giftRow(r.cells, mapping, opts) })) : []), [source, mapping, opts]);
  const methodValues = useMemo(() => (source ? valuesIn(source.records, methodCol) : []), [source, methodCol]);
  const slateValues = useMemo(() => (source ? valuesIn(source.records, slateCol) : []), [source, slateCol]);
  const statusValues = useMemo(() => (source ? valuesIn(source.records, statusCol) : []), [source, statusCol]);
  const unknownMethods = methodValues.filter(({ value }) => !Object.hasOwn(methodMap, value.toLowerCase()) && !methodOf(null, value)).length;
  // A value in the Slate column that names no slate would go to the first one unasked: the limit is per slate, so it is asked.
  const unknownSlates = slateValues.filter(({ value }) => !Object.hasOwn(slateMap, value.toLowerCase()) && !slateOf(null, slates, value)).length;
  // A payment status it doesn't know is left out until the person says it comes in: asked.
  const unknownStatuses = statusValues.filter(({ value }) => !Object.hasOwn(statusMap, value.toLowerCase()) && statusOf(null, value) === null).length;
  // The words that left rows out, most common first ("Refunded · Failed").
  const unpaidWords = useMemo(() => valuesIn(file.unpaid.map((u) => ({ cells: [u.status] })), 0, 4).map((v) => v.value).join(' · '), [file]);
  // Numbers Excel cut short ("1.6047E+10"), by column: how many.
  const sciByCol = useMemo(() => {
    const out = {};
    if (!source) return out;
    source.headers.forEach((_, i) => {
      if (mapping[i] !== 'phone' && mapping[i] !== 'source_id') return;
      const n = source.records.reduce((m, r) => m + (SCI_RE.test(String(r.cells[i] ?? '').trim()) ? 1 : 0), 0);
      if (n) out[i] = n;
    });
    return out;
  }, [source, mapping]);
  const hasDonor = ['name', 'first', 'last', 'email'].some((k) => mapping.includes(k));
  const ready = hasDonor && mapping.includes('amount') && mapping.includes('date');
  const usedCount = mapping.filter(Boolean).length;
  const usedFields = fields.filter((f) => mapping.includes(f.key)).map((f) => f.label);
  const setMeaning = (set) => (value, code) => { set((m) => ({ ...m, [value.toLowerCase()]: code })); setCheck(null); };

  // ── Check (a dry run: nothing is saved) ──
  const runCheck = async () => {
    const parts = callsOf(file.rows);
    const sum = file.rows.length;
    const answers = [];
    const used = []; // the gifts on the books that answered for a row so far: each answers once
    const id = newClientId(); // no import is made by a check
    setCheck({ phase: 'running', done: 0, total: sum });
    try {
      let done = 0;
      for (const part of parts) {
        const res = await action('gift.import', { import_id: id, file_name: source.name, rows: part, dry_run: true, typed_used: usedFor(used, part) });
        keepUsed(used, res, part);
        answers.push({ res, part });
        done += part.length;
        setCheck({ phase: 'running', done, total: sum });
      }
      setCheck({ phase: 'done', done: sum, total: sum, answers });
    } catch (e) {
      setCheck({ phase: 'error', done: 0, total: sum, error: errText(e) });
    }
  };

  // ── Import: a call at a time, all under one import ──
  const runImport = async (from = 0) => {
    if (from === 0) {
      run.current = {
        id: newClientId(), parts: callsOf(file.rows), leave: leaveTyped, used: [],
        acc: { fresh: 0, waiting: 0, already: 0, flagged: 0, typedIn: 0, typedLeft: 0, invalid: [], totals: null },
      };
    }
    const { id, parts, acc, leave, used } = run.current;
    const sum = parts.reduce((n, p) => n + p.length, 0);
    const sentBefore = (i) => parts.slice(0, i).reduce((n, p) => n + p.length, 0);
    setImp({ phase: 'running', sent: sentBefore(from), total: sum, ...acc });
    let i = from;
    try {
      for (; i < parts.length; i += 1) {
        const res = await action('gift.import', { import_id: id, file_name: source.name, rows: parts[i], leave_typed: leave, typed_used: usedFor(used, parts[i]) });
        keepUsed(used, res, parts[i]);
        (res.results || []).forEach((r, k) => {
          if (r.state === 'new') { acc.fresh += 1; if (r.flagged) acc.flagged += 1; if (r.typed) acc.typedIn += 1; }
          else if (r.state === 'typed') acc.typedLeft += 1;
          else if (r.state === 'waiting') acc.waiting += 1;
          else if (r.state === 'already') acc.already += 1;
          else if (r.state === 'invalid') acc.invalid.push({ row: parts[i][k]?.row ?? null, text: r.error });
        });
        acc.totals = res.totals || acc.totals;
        setImp({ phase: 'running', sent: sentBefore(i + 1), total: sum, ...acc });
      }
      setImp({ phase: 'done', sent: sum, total: sum, ...acc });
    } catch (e) {
      setImp({ phase: 'error', sent: sentBefore(i), total: sum, ...acc, error: errText(e), resumeAt: i });
    } finally {
      invalidateGifts(queryClient);
    }
  };

  const checked = check?.phase === 'done';
  const t = useMemo(() => (checked ? tallyOf(check.answers, { leave: leaveTyped }) : null), [checked, check, leaveTyped]);
  const willBring = t ? t.fresh + t.waiting : 0;
  const cantImport = t ? [...file.unread, ...t.invalid].sort((a, b) => (a.row ?? 0) - (b.row ?? 0)) : [];
  const over = t ? overLimit(t) : [];
  const imported = imp?.phase === 'done';
  const held = imp?.totals; // what the import holds on the books, as the server has it
  const at = !source ? 1 : !checked ? 2 : 3;
  const stepState = (n) => (n < at ? 'done' : n === at ? 'now' : 'todo');

  return (
    <div className="imp-page">
      <Head />

      {/* ── 1. Choose ── */}
      <Step n={1} title={wt('imports.step1.title')} line={wt('imports.gifts.step1.line')} state={stepState(1)}>
        {source ? (
          <div className="imp-source">
            <p>
              <strong>{sourceName(source.name)}</strong>
              <span className="muted"> · {rowsWord(source.records.length)}</span>
            </p>
            <button type="button" className="btn btn-quiet imp-tap" onClick={startOver} disabled={busy}
              title={wt('imports.file.shape', { columns: colsWord(source.headers.length), delimiter: DELIM_NAMES[source.delimiter] })}>
              {imported ? wt('imports.file.another') : wt('imports.file.change')}
            </button>
          </div>
        ) : (
          <>
            <label htmlFor="gi-file" className={`imp-drop${dragOver ? ' is-over' : ''}${reading ? ' is-busy' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
              <input id="gi-file" className="imp-file-input" type="file"
                accept=".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={onPick} disabled={Boolean(reading)} />
              <span className={`btn ${pasteOpen ? 'btn-quiet' : 'btn-primary'} imp-tap imp-drop__btn`}>{reading || wt('imports.file.choose')}</span>
              <span className="imp-drop__or">{wt('imports.file.drop')}</span>
            </label>
            {!pasteOpen ? (
              <button type="button" className="btn btn-quiet imp-tap" onClick={() => setPasteOpen(true)}>{wt('imports.paste.open')}</button>
            ) : (
              <div className="imp-paste">
                <div className="field">
                  <label htmlFor="gi-paste">{wt('imports.gifts.paste.label')}</label>
                  <textarea id="gi-paste" className="input mono imp-paste__text" rows={7} spellCheck={false}
                    placeholder={'Ana Example, ana@example.org, 50.00, 2026-03-01\nBen Example, ben@example.org, 20.00, 2026-03-02'}
                    value={pasteText} onChange={(e) => setPasteText(e.target.value)} />
                </div>
                <div className="imp-actions">
                  <button type="button" className="btn btn-primary imp-tap" onClick={usePaste} disabled={busy}>{wt('imports.paste.use')}</button>
                  <button type="button" className="btn btn-quiet imp-tap" onClick={() => setPasteOpen(false)}>{wt('imports.cancel')}</button>
                </div>
              </div>
            )}
          </>
        )}
        {loadError && <p className="error" role="alert">{loadError}</p>}
      </Step>

      {/* ── 2. Match columns, then check ── */}
      <Step n={2} title={wt('imports.step2.title')} line={wt('imports.step2.line')} state={stepState(2)}>
        {source && (checked ? (
          <div className="imp-source">
            <p className="imp-summary">{usedFields.join(' · ')}</p>
            {!imp && <button type="button" className="btn btn-quiet imp-tap" onClick={() => setCheck(null)}>{wt('imports.change')}</button>}
          </div>
        ) : (
          <>
            <label className="imp-headrow">
              <input type="checkbox" checked={source.header} disabled={locked || (!source.header && source.all.length < 2)}
                onChange={(e) => setHeader(e.target.checked)} />
              {wt('imports.headerRow')}
            </label>
            <ul className="imp-map">
              {source.headers.map((h, i) => {
                const id = `gi-col-${i}`;
                const ex = examples[i] || [];
                return (
                  <li key={i} className={`imp-map__row${mapping[i] ? ' is-used' : ''}`}>
                    <div className="imp-map__src">
                      <label htmlFor={id} className="imp-map__head">{h}</label>
                      <span className="imp-map__ex">{ex.length ? ex.join(' · ') : wt('imports.col.empty')}</span>
                    </div>
                    <span className="imp-map__arrow" aria-hidden="true">→</span>
                    <select id={id} className="input imp-map__select" value={mapping[i] || SKIP} disabled={locked}
                      onChange={(e) => setField(i, e.target.value)}>
                      <option value={SKIP}>{wt('imports.col.skip')}</option>
                      {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                    {bumped?.col === i && (
                      <p className="imp-map__note" role="status">
                        {wt('imports.col.bumped', { field: fields.find((f) => f.key === bumped.key)?.label })}
                      </p>
                    )}
                    {sciByCol[i] > 0 && (
                      <p className="imp-map__note is-warn">
                        {wt(mapping[i] === 'source_id' ? 'imports.gifts.col.sciRows' : 'imports.gifts.col.sciPhones', { n: sciByCol[i], count: fmtN(sciByCol[i]) })}
                      </p>
                    )}
                    {mapping[i] === 'source_id' && file.repeats > 0 && (
                      <p className="imp-map__note is-warn">
                        {wt('imports.gifts.col.repeats', { n: file.repeats, count: fmtN(file.repeats) })}
                      </p>
                    )}
                    {mapping[i] === 'email' && file.badEmails > 0 && (
                      <p className="imp-map__note">
                        {wt('imports.gifts.col.badEmails', { n: file.badEmails, count: fmtN(file.badEmails) })}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>

            {askOrder && (
              <div className="gi-ask" role="group" aria-labelledby="gi-order-h">
                <p className="gi-ask__q" id="gi-order-h">{orderExample ? wt('imports.gifts.order.exampleIs', { value: orderExample.value }) : wt('imports.gifts.order.datesHave')}</p>
                <div className="ops-seg">
                  {[['mdy', orderExample?.mdy || wt('imports.gifts.order.month')], ['dmy', orderExample?.dmy || wt('imports.gifts.order.day')]].map(([code, label]) => (
                    <button key={code} type="button" aria-pressed={order === code} disabled={locked}
                      onClick={() => { setOrderPick(code); setCheck(null); }}>
                      {label}
                    </button>
                  ))}
                </div>
                {orderSeen === 'mixed' && <p className="imp-map__note is-warn">{wt('imports.gifts.order.mixed')}</p>}
              </div>
            )}

            {methodValues.length > 0 && (
              <Reveal label={unknownMethods ? wt('imports.gifts.paid.toSay', { count: fmtN(unknownMethods) }) : wt('imports.gifts.paid.title')} defaultOpen={unknownMethods > 0}>
                <Meanings title={wt('imports.gifts.paid.title')} disabled={locked} values={methodValues}
                  hint={wt('imports.gifts.paid.hint')}
                  current={(v) => methodOf(methodMap, v)} own={(v) => Object.hasOwn(methodMap, v.toLowerCase())}
                  options={methods()} none={wt('imports.gifts.paid.none')} say={(v) => wt('imports.gifts.paid.aria', { value: v })} onPick={setMeaning(setMethodMap)} />
              </Reveal>
            )}
            {statusValues.length > 0 && (
              <Reveal label={unknownStatuses ? wt('imports.gifts.status.toSay', { count: fmtN(unknownStatuses) }) : wt('imports.gifts.status.title')} defaultOpen={unknownStatuses > 0}>
                <Meanings title={wt('imports.gifts.status.title')} disabled={locked} values={statusValues}
                  hint={wt('imports.gifts.status.hint')}
                  current={(v) => (statusOf(statusMap, v) ? 'in' : '')} own={(v) => Object.hasOwn(statusMap, v.toLowerCase())}
                  options={[['in', wt('imports.gifts.status.in')]]} none={wt('imports.gifts.status.out')} say={(v) => wt('imports.gifts.status.aria', { value: v })} onPick={setMeaning(setStatusMap)} />
              </Reveal>
            )}
            {slateValues.length > 0 && (
              <Reveal label={unknownSlates ? wt('imports.gifts.slate.toSay', { count: fmtN(unknownSlates) }) : wt('imports.gifts.slate.title')} defaultOpen={unknownSlates > 0}>
                <Meanings title={wt('imports.gifts.slate.title')} disabled={locked} values={slateValues}
                  hint={wt('imports.gifts.slate.hint', { slate: slates[0].label })}
                  current={(v) => slateOf(slateMap, slates, v)} own={(v) => Object.hasOwn(slateMap, v.toLowerCase())}
                  options={slates.map((s) => [s.code, s.label])} none={wt('imports.gifts.slate.first', { slate: slates[0].label })}
                  say={(v) => wt('imports.gifts.slate.aria', { value: v })} onPick={setMeaning(setSlateMap)} />
              </Reveal>
            )}

            {!ready && (
              <p className="imp-need" role="alert">
                {wt('imports.gifts.need', { donor: <strong key="donor">{wt('imports.gifts.need.donor')}</strong>, amount: <strong key="amount">{wt('imports.gifts.need.amount')}</strong>, date: <strong key="date">{wt('imports.gifts.need.date')}</strong> })}
              </p>
            )}
            {/* More than one slate and no column for it: said, since the year's limit is per slate. */}
            {ready && slates.length > 1 && slateCol < 0 && (
              <p className="imp-hint gi-slate-note">{wt('imports.gifts.noSlateCol', { slate: slates[0].label })}</p>
            )}

            {ready && preview.length > 0 && (
              <Reveal label={wt('imports.preview.title')}>
                <div className="imp-preview__scroll">
                  <table className="table imp-preview__table">
                    <thead><tr><th className="mono">{wt('imports.rowHead')}</th><th>{wt('imports.gifts.preview.donor')}</th><th>{wt('imports.gifts.preview.amount')}</th><th>{wt('imports.gifts.preview.date')}</th><th>{wt('imports.gifts.preview.paidBy')}</th></tr></thead>
                    <tbody>
                      {preview.map((p) => (
                        <tr key={p.at}>
                          <td className="mono muted">{p.at}</td>
                          {p.out ? <td colSpan={4}><span className="muted">{wt('imports.gifts.preview.leftOut', { why: p.out })}</span></td> : p.error ? <td colSpan={4}><span className="danger-text">{p.error}</span></td> : (
                            <>
                              <td>{p.row.name || [p.row.first, p.row.last].filter(Boolean).join(' ') || p.row.email || <span className="danger-text">{wt('imports.gifts.preview.noDonor')}</span>}</td>
                              <td className="mono">{fmtMoney(p.row.amount_cents)}</td>
                              <td>{dayWords(p.row.date)}</td>
                              <td>{p.row.method ? methodWord(p.row.method) : <span className="muted">—</span>}</td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Reveal>
            )}

            {check?.phase === 'running' ? (
              <div className="imp-running" role="status" aria-live="polite">
                <Bar value={check.done} max={check.total} label={wt('imports.check.bar')} />
                <p className="imp-line mono">{wt('imports.check.progress', { done: fmtN(check.done), total: fmtN(check.total) })}</p>
              </div>
            ) : (
              <div className="imp-actions">
                <button type="button" className="btn btn-primary imp-tap" onClick={() => runCheck()} disabled={!ready || busy || locked || file.rows.length === 0}>
                  {wt('imports.check.button', { n: total, count: fmtN(total) })}
                </button>
                <span className="imp-line imp-line--inline">{wt('imports.check.columns', { used: fmtN(usedCount), total: fmtN(source.headers.length) })}</span>
              </div>
            )}
            {ready && file.rows.length === 0 && (
              <p className="imp-line">
                {file.unpaid.length > 0 && file.unread.length === 0
                  ? wt('imports.gifts.allUnpaid')
                  : wt('imports.gifts.noneRead')}
              </p>
            )}
            {check?.phase === 'error' && <p className="error" role="alert">{wt('imports.check.failed', { error: check.error })}</p>}
          </>
        ))}
      </Step>

      {/* ── 3. Import ── */}
      <Step n={3} title={imported ? wt('imports.step3.done') : wt('imports.step3.title')} line={!imp && willBring > 0 ? wt('imports.step3.line') : null} state={imported ? 'done' : stepState(3)}>
        {checked && (
          <>
            {!imp && (
              <div className="imp-result" role="status">
                <dl className="imp-counts">
                  <Count label={wt('imports.gifts.count.gifts')} value={fmtN(willBring)} note={fmtMoney(t.cents)} tone="ok" />
                  <Count label={wt('imports.gifts.count.donors')} value={fmtN(t.people.size)} />
                  <Count label={wt('imports.gifts.count.settle')} value={fmtN(t.waiting)} note={t.waiting ? wt('imports.gifts.count.needDonor') : null} />
                  <Count label={wt('imports.gifts.count.already')} value={fmtN(t.already)} />
                  <Count label={wt('imports.count.cant')} value={fmtN(cantImport.length)} tone={cantImport.length ? 'danger' : null} />
                </dl>
                {over.length > 0 && (
                  <div className="gi-over">
                    <p className="gi-over__lead">{wt('imports.gifts.over.lead', { n: over.length, count: fmtN(over.length) })}</p>
                    <ul className="gi-over__list">
                      {over.slice(0, 12).map((o) => (
                        <li key={`${o.person_id}|${o.year}|${o.slate}`}>
                          <span>{o.name} · {o.year}{slates.length > 1 ? ` · ${slateLabel(o.slate, slates)}` : ''}</span>
                          <span className="mono">{wt('imports.gifts.over.line', { total: fmtMoney(o.total_cents), cap: fmtMoney(o.cap_cents) })}</span>
                        </li>
                      ))}
                    </ul>
                    {over.length > 12 && <p className="imp-hint imp-hint--sm">{wt('imports.gifts.over.more', { count: fmtN(over.length - 12) })}</p>}
                    <p className="imp-hint imp-hint--sm">{wt('imports.gifts.over.hint')}</p>
                  </div>
                )}
                {t.typed > 0 && (
                  <div className="gi-typed">
                    <p className="gi-typed__lead">{wt('imports.gifts.typed.lead', { n: t.typed, count: fmtN(t.typed) })}</p>
                    <p className="imp-hint imp-hint--sm">{wt('imports.gifts.typed.hint')}</p>
                    <label className="gi-typed__leave">
                      <input type="checkbox" checked={leaveTyped} onChange={(e) => setLeaveTyped(e.target.checked)} />
                      <span>{wt('imports.gifts.typed.leave', { n: t.typed })}</span>
                    </label>
                    <Reveal label={wt('imports.seeThem')}>
                      {t.typed > t.typedRows.length && <p className="imp-hint imp-hint--sm">{wt('imports.firstOf', { shown: fmtN(t.typedRows.length), count: fmtN(t.typed) })}</p>}
                      <ul className="imp-matches__list">
                        {t.typedRows.map((x, i) => (
                          <li key={`${x.row}-${i}`}>
                            <span className="mono muted">{wt('imports.rowN', { n: fmtN(x.row) })}</span> {x.donor || '—'} → <strong>{x.person}</strong>
                            <span className="muted"> · {fmtMoney(x.amount_cents)} · {dayWords(x.date)}</span>
                          </li>
                        ))}
                      </ul>
                    </Reveal>
                  </div>
                )}
                {file.unpaid.length > 0 && (
                  <p className="imp-hint imp-hint--sm">{wt('imports.gifts.unpaid', { n: file.unpaid.length, count: fmtN(file.unpaid.length), words: unpaidWords })}</p>
                )}
                {t.waiting > 0 && <p className="imp-hint imp-hint--sm">{wt('imports.gifts.waiting', { n: t.waiting, count: fmtN(t.waiting) })}</p>}
                {file.repeats > 0 && <p className="imp-map__note is-warn gi-note">{wt('imports.gifts.repeats', { n: file.repeats, count: fmtN(file.repeats) })}</p>}
                {file.alike > 0 && <p className="imp-hint imp-hint--sm">{wt('imports.gifts.alike', { n: file.alike, count: fmtN(file.alike) })}</p>}
                {t.matches.length > 0 && (
                  <Reveal label={t.differs ? wt('imports.gifts.who.differs', { count: fmtN(t.differs) }) : wt('imports.gifts.who.title')} defaultOpen={t.differs > 0}>
                    {t.fresh > t.matches.length && <p className="imp-hint imp-hint--sm">{wt('imports.firstOf', { shown: fmtN(t.matches.length), count: fmtN(t.fresh) })}</p>}
                    <ul className="imp-matches__list">
                      {t.matches.map((m, i) => (
                        <li key={`${m.row}-${i}`}>
                          <span className="mono muted">{wt('imports.rowN', { n: fmtN(m.row) })}</span> {m.donor || '—'} → <strong>{m.person}</strong>
                          <span className="muted"> — {m.by === 'email' ? wt('imports.gifts.who.sameEmail') : wt('imports.gifts.who.sameNameAnd', { by: m.by })}</span>
                          {m.differs && <> <span className="chip chip-warn">{wt('imports.gifts.who.anotherName')}</span></>}
                        </li>
                      ))}
                    </ul>
                  </Reveal>
                )}
                <InvalidList invalid={cantImport}
                  intro={wt('imports.gifts.invalid.check', { n: cantImport.length, count: fmtN(cantImport.length) })} />
                {willBring === 0 && t.already + t.typedLeft > 0 && <p className="imp-line">{wt('imports.gifts.nothingNew')}</p>}
                {willBring === 0 && t.already + t.typedLeft === 0 && <p className="imp-line">{wt('imports.nothingYet')}</p>}
                {willBring > 0 && (
                  <div className="imp-actions">
                    <button type="button" className="btn btn-primary imp-tap" onClick={() => runImport(0)}>{wt('imports.gifts.run.button', { n: willBring, count: fmtN(willBring) })}</button>
                  </div>
                )}
              </div>
            )}

            {imp && (
              <div className="imp-running" role="status" aria-live="polite">
                {imp.phase !== 'done' && <Bar value={imp.sent} max={imp.total} label={wt('imports.run.bar')} />}
                {imp.phase === 'running' && <p className="imp-line mono">{wt('imports.run.progress', { sent: fmtN(imp.sent), total: fmtN(imp.total) })}</p>}
                {imp.phase === 'error' && (
                  <>
                    <p className="error" role="alert">
                      {wt('imports.gifts.run.stopped', { error: imp.error })}{imp.sent > 0 ? ` ${wt('imports.gifts.run.saved')}` : ''}
                    </p>
                    <div className="imp-actions">
                      <button type="button" className="btn btn-primary imp-tap" onClick={() => runImport(imp.resumeAt)}>{wt('imports.run.tryRest')}</button>
                    </div>
                  </>
                )}
                {imp.phase === 'done' && (
                  <>
                    <p className="imp-done">{wt('imports.gifts.done.line', { n: held?.gifts ?? imp.fresh, count: fmtN(held?.gifts ?? imp.fresh), total: fmtMoney(held?.cents ?? 0) })}</p>
                    <ul className="gi-after">
                      {(held?.waiting ?? imp.waiting) > 0 && (
                        <li>{wt('imports.gifts.done.needDonor', { n: held?.waiting ?? imp.waiting, count: fmtN(held?.waiting ?? imp.waiting) })}{held ? ` · ${fmtMoney(held.waiting_cents)}` : ''}</li>
                      )}
                      {(held?.flagged ?? imp.flagged) > 0 && <li>{wt('imports.gifts.done.flagged', { n: held?.flagged ?? imp.flagged, count: fmtN(held?.flagged ?? imp.flagged) })}</li>}
                      {imp.already > 0 && <li>{wt('imports.gifts.done.already', { n: imp.already, count: fmtN(imp.already) })}</li>}
                      {imp.typedLeft > 0 && <li>{wt('imports.gifts.done.typedLeft', { n: imp.typedLeft, count: fmtN(imp.typedLeft) })}</li>}
                      {file.unpaid.length > 0 && <li>{wt('imports.gifts.done.unpaid', { n: file.unpaid.length, count: fmtN(file.unpaid.length), words: unpaidWords })}</li>}
                      {imp.typedIn > 0 && <li>{wt('imports.gifts.done.typedIn', { n: imp.typedIn, count: fmtN(imp.typedIn) })}</li>}
                      <li>{wt('imports.gifts.done.noReceipts')}</li>
                    </ul>
                    <InvalidList invalid={imp.invalid}
                      intro={wt('imports.gifts.invalid.skipped', { n: imp.invalid.length, count: fmtN(imp.invalid.length) })} />
                    <div className="imp-actions imp-next">
                      {(held?.waiting ?? imp.waiting) > 0 && <Link className="btn imp-tap" to="/money/import/waiting">{wt('imports.gifts.pickDonors')}</Link>}
                      <Link className="btn imp-tap" to="/money">{wt('imports.gifts.seeDonations')}</Link>
                    </div>
                    <p className="imp-hint imp-hint--sm">{wt('imports.gifts.wrongFile')}</p>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </Step>

      <ImportsList />
    </div>
  );
}
