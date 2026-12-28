// Website → Languages (TR, SITE.md "Languages"): the website in ਪੰਜਾਬੀ and
// 中文, made ahead of time and checked by people.
//   /website/languages              one row per language (its chip and its
//                                   counts) and the month's characters
//   /website/languages/:code        one language: Turn on (with what it
//                                   costs), the checklist while it gets
//                                   ready, the sentences to check, correct
//                                   or approve, recent edits with Undo, the
//                                   names kept as written; under More, search
//                                   listing, older posts and Turn off
//   /website/languages/:code/legal  the words the law needs (WebsiteLanguageLegal)
// Reads: GET /api/site/languages… (language-reads.js). Writes are actions
// (site.settings.save for a manager's switches, site.translation.*,
// site.names.keep, site.translate.now). Someone with only "Website
// translations" suggests; the server decides what goes live.
import { useEffect, useId, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { NoSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import { MoreMenu, Toast, WebsiteTabs, useToast } from '../components/site/Bits.jsx';
import { day } from '../components/site/useSite.js';
import { hasArea } from '../Shell.jsx';
import { LANGUAGES as SITE_LANGUAGES } from '@base-win/shared/site/languages';
import { t } from '../insights-words.js';
import { Unavailable } from './WebsiteSites.jsx';
import './shifts.css';
import '../editor.css';
import './website.css';
import './website-languages.css';

// Every language a website can be read in (the registry's, shared/i18n/languages.js).
export const LANGS = Object.fromEntries(SITE_LANGUAGES.filter((l) => l.code !== 'en').map((l) => [l.code, { label: l.label, name: l.name, path: l.path }]));
const n = (x) => Number(x || 0).toLocaleString('en-CA');
export const useLanguages = () => useQuery({ queryKey: ['site-languages'], queryFn: () => apiGet('/site/languages') });
const useRefresh = () => {
  const qc = useQueryClient();
  return (code) => Promise.all([
    qc.invalidateQueries({ queryKey: ['site-languages'] }),
    code && qc.invalidateQueries({ queryKey: ['site-language', code] }),
    qc.invalidateQueries({ queryKey: ['site'] }),
  ]);
};

// On · Getting ready · Off · Needs approval · English changed
export const chipOf = (l) => {
  if (!l.on) return [t('website.lg.chip.off'), 'ops-chip-muted'];
  if (l.offered) return l.legal.stale_keys.length ? [t('website.lg.chip.changed'), 'chip-warn'] : [t('website.lg.chip.on'), 'chip-ok'];
  if (l.ready_at && (l.legal.state === 'missing' || l.legal.stale_keys.includes('authorizedBy'))) return [t('website.lg.chip.needsApproval'), 'chip-warn'];
  return [t('website.lg.chip.gettingReady'), 'ops-chip-muted'];
};
const Chip = ({ l }) => { const [w, cls] = chipOf(l); return <span className={`chip ${cls}`}>{w}</span>; };
const countsLine = (c) => (c ? [
  t('website.lg.sentences', { n: c.live, count: c.live }), c.waiting ? t('website.lg.count.waiting', { count: n(c.waiting) }) : null, c.suggested ? t('website.lg.count.suggested', { count: n(c.suggested) }) : null,
  c.failed ? t('website.lg.count.failed', { count: n(c.failed) }) : null, t('website.lg.count.checked', { count: n(c.checked) }),
].filter(Boolean).join(' · ') : t('website.lg.notOn'));
const errorWords = (e) => (e === 'monthly-limit' ? t('website.lg.limitReached') : e);

// The settings the manager's switches save: only what changed, so a name a
// translator kept meanwhile is never put back as this screen last read it.
const saveLanguages = (settings, patch) => action('site.settings.save', { languages: patch });

function KeyNote({ d, manager }) {
  if (d.key) return null;
  const anyReady = d.languages.some((l) => l.ready_at);
  return (
    <p className={`card lg-note${anyReady ? ' wb-warn' : ''}`} role="status">
      {anyReady ? t('website.lg.keyMissing') : t('website.lg.keyAdd')}
      {manager && <> <Link to="/settings/services">{t('website.lg.services')}</Link></>}
    </p>
  );
}

function Limit({ d, manager }) {
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(String(d.usage.limit));
  const [err, setErr] = useState(null);
  const stopped = d.languages.some((l) => l.on && l.last_error === 'monthly-limit');
  const save = async (e) => {
    e.preventDefault();
    setErr(null);
    try { await saveLanguages(d.settings, { monthlyChars: Number(String(v).replace(/[^\d]/g, '')) }); await refresh(); setOpen(false); } catch (x) { setErr(x.message); }
  };
  return (
    <div className="lg-usage">
      <p>{t('website.lg.thisMonth', { used: n(d.usage.chars), limit: n(d.usage.limit) })}</p>
      {stopped && <p className="wb-warn">{t('website.lg.monthlyReached')}</p>}
      {manager && !open && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setOpen(true)}>{t('website.lg.changeLimit')}</button>}
      {open && (
        <form className="lg-inline" onSubmit={save}>
          <label htmlFor="lg-limit">{t('website.lg.charsMonth')}</label>
          <input id="lg-limit" className="input" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} />
          <p className="wb-field__hint">{t('website.lg.limitHint')}</p>
          {err && <p className="wb-field__err" role="alert">{err}</p>}
          <div className="ops-actions">
            <button type="submit" className="btn ops-tap">{t('website.lg.save')}</button>
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setOpen(false)}>{t('website.lg.cancel')}</button>
          </div>
        </form>
      )}
    </div>
  );
}

// A language the campaign has turned on, or has words in from before.
const started = (l) => l.on || Boolean(l.counts);
const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Every other language, found by its English name, its own name or its code.
function AddLanguage({ languages }) {
  const [find, setFind] = useState('');
  const id = useId();
  if (!languages.length) return null;
  const want = fold(find.trim());
  const shown = want ? languages.filter((l) => [l.name, l.label, l.code].some((w) => fold(w).includes(want))) : languages;
  return (
    <section className="lg-add" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="wb-card-h">{t('website.languages.add.title')}</h2>
      <label className="field" htmlFor={`${id}-find`}>
        <span>{t('website.languages.add.find')}</span>
        <input id={`${id}-find`} className="input" type="search" value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off" />
      </label>
      <p className="wb-row__sub" role="status">{t('website.languages.add.shown', { n: shown.length })}</p>
      <ul className="wb-rows lg-rows lg-rows--add" aria-labelledby={`${id}-h`}>
        {shown.map((l) => (
          <li key={l.code} className="wb-row lg-row">
            <Link className="lg-row__link" to={`/website/languages/${l.code}`}>
              <span className="lg-row__top">
                <span className="lg-row__label" lang={l.code}>{l.label}</span>
                <span className="lg-row__name">{l.name}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function WebsiteLanguages() {
  const { me } = useOutletContext() || {};
  const manager = me?.role === 'manager';
  const q = useLanguages();
  const d = q.data;
  return (
    <div className="wb-page lg-page">
      <div className="ops-head"><h1>{t('website.lg.title')}</h1></div>
      <WebsiteTabs />
      <p className="wb-help">{t('website.languages.help', { n: Object.keys(LANGS).length })}</p>
      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.lg.loading')}</p>}
      {q.isError && !noSignal(q) && <Unavailable q={q} />}
      {d && (
        <>
          <KeyNote d={d} manager={manager} />
          <ul className="wb-rows lg-rows" aria-label={t('website.lg.title')}>
            {d.languages.filter(started).map((l) => (
              <li key={l.code} className="wb-row lg-row">
                <Link className="lg-row__link" to={`/website/languages/${l.code}`}>
                  <span className="lg-row__top">
                    <span className="lg-row__label" lang={l.code}>{l.label}</span>
                    <span className="lg-row__name">{l.name}</span>
                    <Chip l={l} />
                  </span>
                  <span className="wb-row__sub">{countsLine(l.counts)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <AddLanguage languages={d.languages.filter((l) => !started(l))} />
          <Limit d={d} manager={manager} />
        </>
      )}
    </div>
  );
}

// ── One language ──

function TurnOn({ d, l, manager, say }) {
  const refresh = useRefresh();
  const est = useQuery({ queryKey: ['site-language-estimate', l.code], queryFn: () => apiGet(`/site/languages/${l.code}/estimate`), enabled: manager && !l.on });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  if (!manager || l.on) return null;
  const e = est.data;
  const left = e ? Math.max(0, e.usage.limit - e.usage.chars) : 0;
  // Chinese comes on in both scripts; either can be turned off under More.
  const codes = l.code === 'zh-Hans' ? ['zh-Hans', 'zh-Hant'] : [l.code];
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await saveLanguages(d.settings, { on: [...new Set([...d.settings.on, ...codes])] });
      await refresh(l.code);
      say(codes.length > 1 ? t('website.lg.turnedOnBoth', { first: LANGS[codes[0]].label, second: LANGS[codes[1]].label }) : t('website.lg.turnedOn', { language: LANGS[codes[0]].label }));
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <section className="card lg-turnon" aria-label={t('website.lg.turnOn')}>
      {est.isPending && <p className="muted">{t('website.lg.loading')}</p>}
      {est.isError && <Unavailable q={est} />}
      {e && (e.converted
        ? <p>{t('website.lg.noChars')}</p>
        : <p>{t('website.lg.firstNeeds', { essential: n(e.essential), all: n(e.all), left: n(left), limit: n(e.usage.limit) })}</p>)}
      {e && !e.converted && e.essential > left && (
        <p className="wb-warn" role="status">{t('website.lg.notEnough', { link: <Link key="link" to="/website/languages">{t('website.lg.notEnoughLink')}</Link> })}</p>
      )}
      {l.code === 'zh-Hans' && <p className="wb-field__hint">{t('website.lg.chineseTogether')}</p>}
      {err && <p className="wb-field__err" role="alert">{err}</p>}
      <button type="button" className="btn btn-primary ops-tap" disabled={busy} onClick={go}>{busy ? t('website.lg.turningOn') : t('website.lg.turnOn')}</button>
    </section>
  );
}

function Tick({ done, children, to }) {
  return (
    <li className="lg-check" data-done={done ? '' : undefined}>
      <span className="lg-check__mark" aria-hidden="true">{done ? '✓' : '○'}</span>
      <span className="ws-sr">{done ? t('website.lg.tickDone') : t('website.lg.tickToDo')}{' '}</span>
      {done || !to ? <span>{children}</span> : <Link to={to}><span>{children}</span></Link>}
    </li>
  );
}

// Preview before visitors see the language (decision 35): a half-hour link
// to the home page in it, asked for on the tap (the tab opens first, so no
// pop-up blocker stops it).
function DraftPreview({ code, say }) {
  const open = async () => {
    const w = window.open('about:blank', '_blank');
    try {
      const r = await apiGet(`/site/languages/${code}/preview`);
      if (w) w.location.href = r.url; else window.location.href = r.url;
    } catch (e) {
      if (w) w.close();
      say(e.message || t('website.lg.previewFail'));
    }
  };
  return (
    <button type="button" className="btn btn-quiet ops-tap" onClick={open}>
      {t('website.lg.preview')}<span aria-hidden="true"> ↗</span><span className="ws-sr"> {t('website.lg.newTab')}</span>
    </button>
  );
}

function Checklist({ d, l }) {
  if (!l.on || l.offered) return null;
  const c = l.counts || { live: 0, waiting: 0 };
  const approved = l.legal.state !== 'missing' && !l.legal.stale_keys.includes('authorizedBy');
  return (
    <section className="card lg-checklist" aria-labelledby="lg-ready-h">
      <h2 id="lg-ready-h" className="wb-card-h">{t('website.lg.chip.gettingReady')}</h2>
      <ul className="lg-checks">
        <Tick done={d.key || Boolean(l.ready_at)} to="/settings/services">{t('website.lg.ready.key')}</Tick>
        <Tick done={d.agent} to="/website/settings#org">{t('website.lg.ready.agent')}</Tick>
        <Tick done={approved} to={`/website/languages/${l.code}/legal`}>{t('website.lg.ready.approved', { language: <span key="lang" lang={l.code}>{l.label}</span> })}</Tick>
        <Tick done={Boolean(l.ready_at)}>{t('website.lg.ready.first', { done: n(c.live - c.waiting), total: n(c.live) })}</Tick>
      </ul>
      <p className="wb-help">{t('website.lg.ready.visitors', { language: <span key="lang" lang={l.code}>{l.label}</span> })}</p>
    </section>
  );
}

const ORIGIN = { machine: 'website.lg.origin.machine', converted: 'website.lg.origin.converted', edited: 'website.lg.origin.edited' };
// A sentence's {slots} (a name or a number the site puts in) as plain
// chips, so a checker sees them as parts to keep, not code to translate.
const SLOT = /(\{[A-Za-z_]+\})/;
const withSlots = (text) => String(text).split(SLOT).map((part, i) => (i % 2 ? <span key={i} className="lg-slot">{part.slice(1, -1)}</span> : part));
const hasSlot = (text) => SLOT.test(String(text || ''));

const FILTERS = [['check', 'website.lg.filter.check'], ['suggested', 'website.lg.filter.suggested'], ['failed', 'website.lg.filter.failed'], ['edited', 'website.lg.origin.edited'], ['all', 'website.lg.filter.all']];

function Sentence({ s, code, mayLive, onDone, say }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(s.text || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const id = useId();
  const run = async (name, input, words) => {
    setBusy(true);
    setErr(null);
    try { await action(name, input); say(words); setOpen(false); await onDone(); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const chip = s.suggestion ? [t('website.lg.filter.suggested'), 'chip-warn'] : s.failure ? [t('website.lg.filter.failed'), 'chip-warn'] : s.checked_at ? [t('website.lg.checked'), 'chip-ok'] : ORIGIN[s.origin] ? [t(ORIGIN[s.origin]), 'ops-chip-muted'] : null;
  const save = (e) => { e.preventDefault(); run('site.translation.save', { lang: code, src_hash: s.src_hash, text }, mayLive ? t('website.lg.savedLive') : t('website.lg.savedSuggested')); };
  const looksRight = () => run('site.translation.check', { lang: code, src_hashes: [s.src_hash] }, t('website.lg.checked'));
  const rows = Math.min(10, Math.max(2, Math.ceil(((s.text || s.src).length) / 50)));
  return (
    <li className="lg-sent" data-open={open ? '' : undefined}>
      <p className="lg-sent__src" lang="en">{withSlots(s.src)}</p>
      {s.text !== null && <p className="lg-sent__text" lang={code}>{withSlots(s.text)}</p>}
      {hasSlot(s.src) && <p className="lg-sent__hint">{t('website.lg.keepGrey')}</p>}
      {s.earlier && <p className="lg-sent__earlier">{t('website.lg.earlier', { text: <span key="was" lang={code}>{s.earlier}</span> })}</p>}
      {s.failure && <p className="lg-sent__why">{s.failure.reason}</p>}
      {s.suggestion && (
        <div className="lg-sent__sugg">
          <p className="lg-sent__text" lang={code}>{s.suggestion.text}</p>
          <p className="lg-sent__meta">{t('website.lg.suggestedBy', { name: s.suggestion.by_name || t('website.lg.someone') })}{s.suggestion.at ? ` · ${day(s.suggestion.at)}` : ''}</p>
          <div className="ops-actions">
            {!s.suggestion.mine && <button type="button" className="btn ops-tap" disabled={busy} onClick={() => run('site.translation.approve', { lang: code, version_id: s.suggestion.id }, t('website.lg.approved'))}>{t('website.lg.looksRight')}</button>}
            <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => run('site.translation.decline', { lang: code, version_id: s.suggestion.id }, s.suggestion.mine ? t('website.lg.takenBack') : t('website.lg.declined'))}>{s.suggestion.mine ? t('website.lg.takeBack') : t('website.lg.decline')}</button>
          </div>
        </div>
      )}
      <p className="lg-sent__meta">
        <span>{s.place_label}</span>
        {chip && <span className={`chip ${chip[1]}`}>{chip[0]}</span>}
        {s.checked_by_name && <span>{t('website.lg.by', { name: s.checked_by_name })}</span>}
      </p>
      {!open && !s.suggestion && (
        <div className="ops-actions">
          <button type="button" className="btn btn-quiet ops-tap" aria-expanded="false" onClick={() => { setText(s.text || ''); setOpen(true); }}>{s.text === null ? t('website.lg.typeIt') : t('website.lg.change')}</button>
          {s.text !== null && !s.checked_at && !s.mine && <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={looksRight}>{t('website.lg.looksRight')}</button>}
        </div>
      )}
      {open && (
        <form className="lg-edit" onSubmit={save}>
          <label htmlFor={`${id}-t`} className="ws-sr">{t('website.lg.inLanguage', { language: LANGS[code].label })}</label>
          <textarea id={`${id}-t`} className="input lg-edit__box" lang={code} rows={rows} value={text} autoFocus onChange={(e) => setText(e.target.value)} />
          <div className="ops-actions">
            <button type="submit" className="btn ops-tap" disabled={busy}>{mayLive ? t('website.lg.save') : t('website.lg.suggest')}</button>
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setOpen(false)}>{t('website.lg.cancel')}</button>
          </div>
        </form>
      )}
      {err && <p className="wb-field__err" role="alert">{err}</p>}
    </li>
  );
}

function Sentences({ code, mayLive, say, failedCount }) {
  const [filter, setFilter] = useState('check');
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  const [after, setAfter] = useState(0);
  const refresh = useRefresh();
  useEffect(() => { const t = setTimeout(() => { setQuery(typed.trim()); setAfter(0); }, 300); return () => clearTimeout(t); }, [typed]);
  const key = ['site-language', code, 'sentences', filter, query, after];
  const q = useQuery({ queryKey: key, queryFn: () => apiGet(`/site/languages/${code}/sentences?filter=${filter}&q=${encodeURIComponent(query)}&after=${after}`) });
  const done = () => refresh(code);
  return (
    <section className="lg-list" aria-labelledby="lg-list-h">
      <h2 id="lg-list-h" className="wb-h2">{t('website.lg.sentencesTitle')}</h2>
      <p className="wb-help">{t('website.lg.sentencesHelp')}</p>
      <div className="lg-filters" role="group" aria-label={t('website.lg.show')}>
        {FILTERS.map(([k, w]) => (
          <button key={k} type="button" className="chip lg-filter" aria-pressed={filter === k} onClick={() => { setFilter(k); setAfter(0); }}>
            {t(w)}{k === 'failed' && failedCount ? ` (${n(failedCount)})` : ''}
          </button>
        ))}
      </div>
      <label className="ws-sr" htmlFor="lg-q">{t('website.lg.search')}</label>
      <input id="lg-q" className="input lg-search" type="search" placeholder={t('website.lg.search')} value={typed} onChange={(e) => setTyped(e.target.value)} />
      {q.isPending && <p className="muted">{t('website.lg.loading')}</p>}
      {q.isError && <Unavailable q={q} />}
      {q.data && (
        <>
          <p className="lg-total" aria-live="polite">{filter === 'check' ? t('website.lg.toCheck', { count: n(q.data.total) }) : t('website.lg.sentences', { n: q.data.total, count: q.data.total })}</p>
          {q.data.sentences.length === 0 && <p className="ops-empty">{filter === 'check' ? t('website.lg.nothingToCheck') : t('website.lg.noneHere')}</p>}
          <ul className="lg-sents">
            {q.data.sentences.map((s) => <Sentence key={`${s.src_hash}:${s.text}:${s.suggestion?.id}`} s={s} code={code} mayLive={mayLive} onDone={done} say={say} />)}
          </ul>
          <div className="ops-actions">
            {after > 0 && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAfter(Math.max(0, after - 50))}>{t('website.lg.earlierOnes')}</button>}
            {q.data.next !== null && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAfter(q.data.next)}>{t('website.lg.moreSentences')}</button>}
          </div>
        </>
      )}
    </section>
  );
}

function Edits({ code, mayUndo, say }) {
  const refresh = useRefresh();
  const q = useQuery({ queryKey: ['site-language', code, 'edits'], queryFn: () => apiGet(`/site/languages/${code}/edits`) });
  const [err, setErr] = useState(null);
  const undo = async (e) => {
    setErr(null);
    try { await action('site.translation.undo', { lang: code, version_id: e.id }); say(t('website.lg.undone')); await refresh(code); } catch (x) { setErr(x.message); }
  };
  const STATE = { live: 'website.lg.state.live', suggested: 'website.lg.filter.suggested', declined: 'website.lg.state.declined', replaced: 'website.lg.state.replaced' };
  return (
    <section className="lg-edits" aria-labelledby="lg-edits-h">
      <h2 id="lg-edits-h" className="wb-h2">{t('website.lg.recentEdits')}</h2>
      {q.isPending && <p className="muted">{t('website.lg.loading')}</p>}
      {q.isError && <Unavailable q={q} />}
      {err && <p className="wb-field__err" role="alert">{err}</p>}
      {q.data && q.data.edits.length === 0 && <p className="ops-empty">{t('website.lg.noEdits')}</p>}
      {q.data && q.data.edits.length > 0 && (
        <ul className="lg-sents">
          {q.data.edits.map((e) => (
            <li key={e.id} className="lg-sent">
              {e.src && <p className="lg-sent__src" lang="en">{e.src}</p>}
              {e.before && <p className="lg-sent__before"><span className="ws-sr">{t('website.lg.before')} </span><del lang={code}>{e.before}</del></p>}
              <p className="lg-sent__text" lang={code}><span className="ws-sr">{t('website.lg.after')} </span>{e.text}</p>
              <p className="lg-sent__meta"><span>{e.by_name || t('website.lg.someoneCap')} · {day(e.at)}</span><span className="chip ops-chip-muted">{STATE[e.state] ? t(STATE[e.state]) : e.state}</span></p>
              {mayUndo && e.live && e.before && <div className="ops-actions"><button type="button" className="btn btn-quiet ops-tap" onClick={() => undo(e)}>{t('website.lg.undo')}</button></div>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Names({ d, say }) {
  const refresh = useRefresh();
  const [name, setName] = useState('');
  const [err, setErr] = useState(null);
  const keep = async (nm, on = true) => {
    setErr(null);
    try { await action('site.names.keep', { name: nm, keep: on }); say(on ? t('website.lg.nameKept', { name: nm }) : t('website.lg.nameNotKept', { name: nm })); setName(''); await refresh(); } catch (x) { setErr(x.message); }
  };
  return (
    <section className="lg-names" aria-labelledby="lg-names-h">
      <h2 id="lg-names-h" className="wb-h2">{t('website.lg.namesTitle')}</h2>
      <p className="wb-help">{t('website.lg.namesHelp')}</p>
      <ul className="lg-chips">
        {d.names.kept.map((nm) => (
          <li key={nm} className="chip lg-name">{nm}
            {d.names.typed.includes(nm) && <button type="button" className="lg-name__x" aria-label={t('website.lg.stopKeeping', { name: nm })} onClick={() => keep(nm, false)}>✕</button>}
          </li>
        ))}
      </ul>
      {d.names.too_many && <p className="wb-warn">{t('website.lg.tooManyNames')}</p>}
      <form className="lg-inline" onSubmit={(e) => { e.preventDefault(); if (name.trim()) keep(name.trim()); }}>
        <label htmlFor="lg-name">{t('website.lg.anotherName')}</label>
        <div className="lg-inline__row">
          <input id="lg-name" className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn ops-tap">{t('website.lg.keep')}</button>
        </div>
      </form>
      {err && <p className="wb-field__err" role="alert">{err}</p>}
      {d.names.possible.length > 0 && (
        <details className="lg-more">
          <summary className="lg-h3">{t('website.lg.possibleNames', { count: d.names.possible.length })}</summary>
          <ul className="lg-possible">
            {d.names.possible.map((nm) => (
              <li key={nm}><span>{nm}</span><button type="button" className="btn btn-quiet ops-tap" onClick={() => keep(nm)}>{t('website.lg.keepAsWritten')}<span className="ws-sr"> — {nm}</span></button></li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

// "Stop showing ਪੰਜਾਬੀ? Yes · No" — a question in place.
function Ask({ text, onYes, onNo }) {
  return (
    <div className="card lg-ask" role="alertdialog" aria-label={text}>
      <p>{text}</p>
      <div className="ops-actions">
        <button type="button" className="btn ops-tap" autoFocus onClick={onYes}>{t('website.lg.yes')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onNo}>{t('website.lg.no')}</button>
      </div>
    </div>
  );
}

export function WebsiteLanguage() {
  const { code } = useParams();
  const { me } = useOutletContext() || {};
  const manager = me?.role === 'manager';
  const mayLive = manager || hasArea({ ...me, role: me?.role }, 'site');
  const online = useOnline();
  const q = useLanguages();
  const refresh = useRefresh();
  const { toast, say, clear } = useToast();
  const [ask, setAsk] = useState(null);
  const [err, setErr] = useState(null);
  const d = q.data;
  const l = d?.languages.find((x) => x.code === code);
  if (!LANGS[code]) return <div className="wb-page"><h1>{t('website.lg.noSuch')}</h1><Link to="/website/languages">{t('website.lg.title')}</Link></div>;
  const set = async (patch, words) => {
    setAsk(null);
    setErr(null);
    try { await saveLanguages(d.settings, patch); await refresh(code); say(words); } catch (x) { setErr(x.message); }
  };
  const now = async () => {
    setErr(null);
    try { await action('site.translate.now', {}); say(t('website.lg.translating')); setTimeout(() => refresh(code), 5000); } catch (x) { setErr(x.message); }
  };
  const label = LANGS[code].label;
  return (
    <div className="wb-page lg-page">
      <p className="ops-back-row"><Link className="ops-back" to="/website/languages">{t('website.lg.back')}</Link></p>
      <div className="ops-head lg-head">
        <h1><span lang={code}>{label}</span> <span className="lg-head__name">{LANGS[code].name}</span></h1>
        {l && <Chip l={l} />}
        {l && manager && l.on && (
          <MoreMenu label={t('website.lg.moreFor', { language: LANGS[code].name })} items={[
            { label: l.index ? t('website.lg.hideSearch') : t('website.lg.showSearch'), onClick: () => setAsk('index') },
            { label: d.settings.oldPosts ? t('website.lg.stopOld') : t('website.lg.translateOld'), onClick: () => set({ oldPosts: !d.settings.oldPosts }, d.settings.oldPosts ? t('website.lg.oldStay') : t('website.lg.oldWill')) },
            { label: t('website.lg.turnOff'), danger: true, onClick: () => setAsk('off') },
          ]} />
        )}
      </div>
      <WebsiteTabs />
      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.lg.loading')}</p>}
      {q.isError && !noSignal(q) && <Unavailable q={q} />}
      {ask === 'off' && <Ask text={t('website.lg.stopShowing', { language: label })} onNo={() => setAsk(null)} onYes={() => set({ on: d.settings.on.filter((c) => c !== code) }, t('website.lg.isOff', { language: label }))} />}
      {ask === 'index' && <Ask text={l.index ? t('website.lg.hideAsk', { language: label }) : t('website.lg.listAsk', { language: label })} onNo={() => setAsk(null)}
        onYes={() => set({ index: { ...d.settings.index, [code]: !l.index } }, l.index ? t('website.lg.hidden') : t('website.lg.listed'))} />}
      {err && <p className="wb-field__err" role="alert">{err}</p>}
      {d && l && (
        <>
          <KeyNote d={d} manager={manager} />
          <TurnOn d={d} l={l} manager={manager && online} say={say} />
          <Checklist d={d} l={l} />
          {l.legal.stale_keys.length > 0 && l.legal.state === 'stale' && (
            <p className="card lg-note wb-warn">
              {t('website.lg.englishChanged', { list: (l.legal.stale_labels || l.legal.stale_keys).join(', '), link: <Link key="link" to={`/website/languages/${code}/legal`}>{t('website.lg.approveNew')}</Link> })}
            </p>
          )}
          {/* The month's limit reached: trying again can't help until it changes. */}
          {l.last_error && <p className="card lg-note wb-warn" role="status">{errorWords(l.last_error)}{' '}
            {l.last_error === 'monthly-limit'
              ? (manager ? <Link className="btn btn-quiet ops-tap" to="/website/languages">{t('website.lg.changeLimit')}</Link> : null)
              : <button type="button" className="btn btn-quiet ops-tap" onClick={now}>{t('website.lg.tryAgain')}</button>}</p>}
          <div className="lg-links">
            <Link className="btn btn-quiet ops-tap" to={`/website/languages/${code}/legal`}>{t('website.lg.legal')}</Link>
            {l.offered && <a className="btn btn-quiet ops-tap" href={`${d.site || '/site'}${LANGS[code].path}/`} target="_blank" rel="noopener">{t('website.lg.preview')}<span aria-hidden="true"> ↗</span><span className="ws-sr"> {t('website.lg.newTab')}</span></a>}
            {l.on && !l.offered && <DraftPreview code={code} say={say} />}
            {l.on && l.counts?.waiting > 0 && l.last_error !== 'monthly-limit' && <button type="button" className="btn btn-quiet ops-tap" onClick={now}>{t('website.lg.translateNow')}</button>}
          </div>
          {(l.on || l.counts) && <Sentences code={code} mayLive={mayLive} say={say} failedCount={l.counts?.failed || 0} />}
          {(l.on || l.counts) && <Edits code={code} mayUndo={mayLive} say={say} />}
          <Names d={d} say={say} />
        </>
      )}
      <Toast toast={toast} onClear={clear} />
    </div>
  );
}
