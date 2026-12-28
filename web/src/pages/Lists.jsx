// Lists — saved filters and hand-picked lists of people: the one audience
// for an email, a text, a phone bank (Call) and a pass (Walk), a CSV.
//   /lists           every list by name at once, then each one's numbers as
//                    they're counted (kept a minute on the server): how many
//                    it names and how many can be reached by any channel;
//                    Email · Text · Call · Walk, each with how many it
//                    reaches · New list
//   /lists/new       a new one: a saved filter (tag, rating, role, has, the
//                    field's cuts, and under More rules: gave, membership,
//                    shifts, a survey answer, another list, added since — the
//                    count updates as you pick) or a hand-picked list;
//                    People's "Save as a list" arrives here with the filter
//                    filled in
//   /lists/:id       its numbers, Email · Text · Call · Walk this list, its
//                    people, search, Add people (hand-picked), Remove, Edit the
//                    filter, Download CSV, Save these people as they are now
// Every number is the number, "Loading…" or "Unavailable — Try again".
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSettled } from '../components/useSettled.js';
import { usePersonSearch } from '../components/usePersonSearch.js';
import PersonResults from '../components/PersonResults.jsx';
import { VOLUNTEER_ROLES } from '@base-win/shared/canvass';
import { ApiError, apiGet } from '../api.js';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import SendToMailchimp from '../components/SendToMailchimp.jsx';
import { TakeItOut } from '../components/SendToSheet.jsx';
import { useFieldsList } from '../components/FieldsBits.jsx';
import { useScale } from '../components/RatingButtons.jsx';
import { useAction, ratingBands } from './People.jsx';
import { CUT_KEYS, CutFields, useTurfs } from '../components/FieldCuts.jsx';
import SendToCallHub from '../components/SendToCallHub.jsx';
import {
  loading, RULE_KEYS, RuleFields, SnapshotForm, Unavailable, fmt, useListCounts, useListNames,
} from '../components/AudienceBits.jsx';
import './shifts.css';
import './lists.css';
import { at } from '../base.js';
import { DeleteManyButton } from '../components/DeletePeople.jsx';
import { ex } from '../brand.js';
import { t as lt } from '../lists-words.js';

// The list CSV's columns (server ext/lists/rows.js), for the Sheets confirm's do-not-contact line.
const LIST_HEAD = ['Name', 'Email', 'Phone', 'Address', 'Unit', 'City', 'Postal code', 'Rating', 'Tags', 'Added'];

const FILTER_KEYS = ['q', 'tag', 'rating', 'role', 'has', 'field', ...CUT_KEYS, ...RULE_KEYS];
const HAS = [['', 'lists.has.anyone'], ['email', 'lists.has.email'], ['phone', 'lists.has.phone'], ['location', 'lists.has.location']];
const qs = (f) => new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([k, v]) => v && FILTER_KEYS.includes(k)))).toString();
const cleanFilter = (f) => Object.fromEntries(Object.entries(f || {}).filter(([k, v]) => v && FILTER_KEYS.includes(k)));

// A filter's count before it's saved: the number, Loading…, or Unavailable.
function Counts({ q, kind }) {
  if (q.isError && !q.data) return <Unavailable onRetry={() => q.refetch()} />;
  const counts = q.data?.counts;
  if (!counts) return loading();
  return (
    <span className="ls-counts">
      {lt('lists.people', { n: counts.total, count: <strong key="n" className="mono">{fmt(counts.total)}</strong> })}
      <span> {lt('lists.countsRest', { email: fmt(counts.with_email), text: fmt(counts.with_phone), call: fmt(counts.with_call) })}</span>
      {kind === 'filter' && <span className="muted"> {lt('lists.matchesToday')}</span>}
    </span>
  );
}

// Each way a list goes out, pointed at it: Email · Text · Call (a phone bank
// made from it) · Walk (a pass that walks it). counts: how many each reaches,
// once counted (a row); words: "Email this list" (the list's own page).
const WAYS = [
  { key: 'email', to: (id) => `/outreach/email?new=1&list=${id}`, n: 'with_email' },
  { key: 'text', to: (id) => `/outreach/texting?new=1&list=${id}`, n: 'with_phone' },
  { key: 'call', to: (id) => `/banks/new?list=${id}`, n: 'with_call' },
  { key: 'walk', to: (id) => `/passes?new=1&list=${id}`, n: null },
];
function Ways({ id, name, counts = null, page = false, off = false }) {
  return (
    <div className={`au-go${page ? ' au-go--page' : ''}`} role="group" aria-label={lt('lists.reach', { name })}>
      {WAYS.map((w) => {
        const n = w.n && counts ? counts[w.n] : null;
        // A list picked by a Private field stays in the office: the ways out are off.
        if (off) return <button key={w.key} type="button" className="btn ops-tap" disabled>{page ? lt(`lists.wayThis.${w.key}`) : lt(`lists.way.${w.key}`)}</button>;
        return (
          <Link key={w.key} className="btn ops-tap" to={w.to(id)}
            aria-label={page ? undefined : n != null ? lt(`lists.wayNameCount.${w.key}`, { way: lt(`lists.way.${w.key}`), name, count: fmt(n) }) : lt('lists.wayName', { way: lt(`lists.way.${w.key}`), name })}>
            {page ? lt(`lists.wayThis.${w.key}`) : lt(`lists.way.${w.key}`)}
            {!page && n != null && <span className="au-n" aria-hidden="true">{fmt(n)}</span>}
          </Link>
        );
      })}
    </div>
  );
}

// The filter fields: the same choices as People's own filter.
function FilterFields({ value, onChange, exclude = null }) {
  const scale = useScale();
  const turfs = useTurfs();
  const tags = useQuery({ queryKey: ['lists', 'tags'], queryFn: () => apiGet('/lists/tags') });
  const set = (k) => (v) => onChange({ ...value, [k]: v || '' });
  return (
    <div className="ls-filter">
      <div className="field">
        <label htmlFor="ls-tag">{lt('lists.f.tag')} <span className="muted">{lt('lists.f.tagHint')}</span></label>
        <input id="ls-tag" className="input" list="ls-tags" value={value.tag || ''} onChange={(e) => set('tag')(e.target.value)} placeholder={lt('lists.f.tagExample')} />
        <datalist id="ls-tags">{(tags.data?.tags ?? []).map((t) => <option key={t.tag} value={t.tag}>{t.n}</option>)}</datalist>
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="ls-rating">{lt('lists.f.rating')}</label>
          <select id="ls-rating" className="input" value={value.rating || ''} onChange={(e) => set('rating')(e.target.value)}>
            <option value="">{lt('lists.f.any')}</option>
            {ratingBands(scale).map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ls-role">{lt('lists.f.role')}</label>
          <select id="ls-role" className="input" value={value.role || ''} onChange={(e) => set('role')(e.target.value)}>
            <option value="">{lt('lists.f.any')}</option>
            {VOLUNTEER_ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ls-has">{lt('lists.f.has')}</label>
          <select id="ls-has" className="input" value={value.has || ''} onChange={(e) => set('has')(e.target.value)}>
            {HAS.map(([k, l]) => <option key={k} value={k}>{lt(l)}</option>)}
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="ls-q">{lt('lists.f.words')} <span className="muted">{lt('lists.f.wordsHint')}</span></label>
        <input id="ls-q" className="input" value={value.q || ''} onChange={(e) => set('q')(e.target.value)} />
      </div>
      <CutFields value={value} onChange={onChange} turfs={turfs} />
      <RuleFields value={value} onChange={onChange} exclude={exclude} />
    </div>
  );
}

// Counted once the typing settles: a city's file isn't counted on every key.
function usePreview(filter, on) {
  const key = useSettled(qs(filter));
  return useQuery({ queryKey: ['lists', 'preview', key], queryFn: () => apiGet(`/lists/preview?${key}`), enabled: on, retry: 1 });
}

// Add people to a hand-picked list: search, tap to add. Everyone the server
// finds, A–Z, more as it scrolls; the server says who is on the list already
// (however long it is, and whatever this screen's own search shows).
function AddPeople({ listId, onAdded }) {
  const [q, setQ] = useState('');
  // Added from here since the last answer (a new term asks the server again).
  const [added, setAdded] = useState(() => new Set());
  const boxRef = useRef(null);
  const found = usePersonSearch(q, { limit: 25, list: listId });
  const act = useAction(() => onAdded(), { needsSignal: true });
  const add = async (p) => {
    if (act.busy) return;
    const res = await act.run('list.add', { id: listId, person_ids: [p.id] });
    if (res) setAdded((s) => new Set(s).add(p.id));
  };
  return (
    <div className="ls-add">
      <div className="field">
        <label htmlFor="ls-add-q">{lt('lists.add.title')}</label>
        <input id="ls-add-q" ref={boxRef} className="input" type="search" autoComplete="off" placeholder={lt('lists.add.find')} value={q}
          onChange={(e) => { setQ(e.target.value); setAdded(new Set()); }} />
      </div>
      {act.error && <p className="error" role="alert">{act.error}</p>}
      <div className="ls-found">
        <PersonResults search={found} boxRef={boxRef} onPick={add} taken={added} takenLabel={lt('lists.add.taken')} desk
          offlineWords={lt('lists.add.offline')} />
      </div>
    </div>
  );
}

function NewList() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromPeople = cleanFilter(Object.fromEntries(params));
  const [name, setName] = useState('');
  const [kind, setKind] = useState('filter');
  const [filter, setFilter] = useState(fromPeople);
  const preview = usePreview(filter, kind === 'filter');
  const queryClient = useQueryClient();
  const act = useAction(() => queryClient.invalidateQueries({ queryKey: ['lists'] }), { needsSignal: true });
  const submit = async (e) => {
    e.preventDefault();
    const res = await act.run('list.create', { name: name.trim(), kind, ...(kind === 'filter' ? { filter: cleanFilter(filter) } : {}) });
    if (res) navigate(`/lists/${res.list.id}`, { replace: true });
  };
  return (
    <form className="ops-page ls-page" onSubmit={submit}>
      <Link className="ops-back" to="/lists">{lt('lists.back')}</Link>
      <div className="ops-head"><h1>{lt('lists.new')}</h1></div>
      <div className="field">
        <label htmlFor="ls-name">{lt('lists.name')}</label>
        <input id="ls-name" className="input" required maxLength={120} value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder={ex('list.name', lt('lists.nameExample'))} />
      </div>
      <div className="ls-kinds" role="radiogroup" aria-label={lt('lists.kind')}>
        <label className={`ls-kind${kind === 'filter' ? ' is-on' : ''}`}><input type="radio" name="kind" checked={kind === 'filter'} onChange={() => setKind('filter')} /> <span><strong>{lt('lists.kind.filter')}</strong><br /><span className="muted">{lt('lists.kind.filterHint')}</span></span></label>
        <label className={`ls-kind${kind === 'people' ? ' is-on' : ''}`}><input type="radio" name="kind" checked={kind === 'people'} onChange={() => setKind('people')} /> <span><strong>{lt('lists.handPicked')}</strong><br /><span className="muted">{lt('lists.kind.peopleHint')}</span></span></label>
      </div>
      {kind === 'filter' && (
        <>
          <FilterFields value={filter} onChange={setFilter} />
          <p className="ls-preview" aria-live="polite"><Counts q={preview} kind="filter" /></p>
        </>
      )}
      {kind === 'people' && <p className="ops-meta">{lt('lists.saveThenAdd')}</p>}
      {act.error && <p className="error" role="alert">{act.error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn btn-primary ops-tap" disabled={act.busy || !name.trim()}>{lt('lists.save')}</button>
        <Link className="btn btn-quiet ops-tap" to="/lists">{lt('lists.cancel')}</Link>
      </div>
    </form>
  );
}

// A list's numbers on its own page, each a number with a short label.
const FIGS = [['total', null], ['with_email', 'lists.fig.email'], ['with_phone', 'lists.fig.text'], ['with_call', 'lists.fig.call'], ['reachable', 'lists.fig.reach']];
function Figures({ counts }) {
  return (
    <ul className="au-figs" aria-label={lt('lists.howMany')}>
      {FIGS.map(([k, label]) => (
        <li key={k} className="au-fig">
          <span className="au-fig__n">{fmt(counts[k])}</span>
          <span className="au-fig__label">{label ? lt(label) : lt('lists.peopleWord', { n: counts.total })}</span>
        </li>
      ))}
    </ul>
  );
}

function OneList({ id }) {
  const navigate = useNavigate();
  const { me } = useOutletContext() ?? {};
  const manager = me?.role === 'manager';
  const queryClient = useQueryClient();
  const [typed, setQ] = useState('');
  const q = useSettled(typed.trim());
  const [editing, setEditing] = useState(false);
  const [filter, setFilter] = useState(null);
  const [asking, setAsking] = useState(false);
  // A search keeps the page on screen (dimmed) while it loads, never a blank page.
  const list = useQuery({
    queryKey: ['lists', id, q], queryFn: () => apiGet(`/lists/${id}?q=${encodeURIComponent(q)}&limit=500`),
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[1] === id ? prev : undefined),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['lists'] });
  const act = useAction(refresh, { needsSignal: true });
  const l = list.data?.list;
  useEffect(() => { if (l && filter == null) setFilter(l.filter || {}); }, [l, filter]);
  const preview = usePreview(filter || {}, !!(editing && l?.kind === 'filter'));
  const privFields = useFieldsList(true);
  if (noSignal(list)) return <NoSignal />;
  if (list.isError && !list.data) {
    return (
      <div className="ops-page ls-page">
        <Link className="ops-back" to="/lists">{lt('lists.back')}</Link>
        {list.error instanceof ApiError && list.error.status === 404
          ? <p className="ops-empty">{lt('lists.gone')}</p>
          : <p className="error" role="alert"><Unavailable onRetry={() => list.refetch()} /></p>}
      </div>
    );
  }
  if (!l) return <div className="ops-page ls-page"><Link className="ops-back" to="/lists">{lt('lists.back')}</Link><p className="muted">{lt('lists.loading')}</p></div>;
  const people = list.data.people;
  const stale = list.isPlaceholderData;
  // Picked by a Private field (Faith): it can't be walked, called, sent or copied (the server refuses too).
  const privIds = (privFields.data?.fields || []).filter((f) => f.sensitive).map((f) => f.id);
  const byPrivate = l.kind === 'filter' && [].concat(l.filter?.field || []).map((v) => String(v).split(':')[0]).filter((fid) => privIds.includes(fid));
  const office = byPrivate && byPrivate.length > 0
    ? (privFields.data.fields.find((f) => f.id === byPrivate[0])?.name || lt('lists.privateField')) : null;
  const saveFilter = async () => { if (await act.run('list.update', { id, filter: cleanFilter(filter) })) setEditing(false); };
  const del = async () => { if (await act.run('list.delete', { id })) navigate('/lists'); };
  return (
    <div className="ops-page ls-page">
      <Link className="ops-back" to="/lists">{lt('lists.back')}</Link>
      <div className="ops-head">
        <h1>{l.name}</h1>
      </div>
      <p className="ops-meta">{l.kind !== 'filter' ? lt('lists.is.people') : l.by_volunteer ? lt('lists.is.volunteerFilter') : lt('lists.is.filter')}</p>
      <Figures counts={list.data.counts} />
      {office && (
        <p className="muted ls-office">{lt(manager ? 'lists.office.manager' : 'lists.office.other', { field: office })}</p>
      )}
      <Ways id={id} name={l.name} page off={Boolean(office)} />
      <div className="ops-actions ls-tools">
        {/* Picked by a Private field: only a manager takes it out (the server refuses too). */}
        {office && !manager
          ? <button type="button" className="btn btn-quiet ops-tap" disabled>{lt('lists.csv')}</button>
          : <TakeItOut csvHref={at(`/api/lists/${id}/export.csv`)} source="list" of={id} name={l.name} count={list.data.counts.total} head={LIST_HEAD}
              offWhy={office ? lt('lists.sheetsNever') : null} />}
        <fieldset className="ls-offwrap" disabled={Boolean(office)}><SendToMailchimp listId={id} /></fieldset>
        {l.kind === 'filter' && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setEditing((v) => !v)}>{editing ? lt('lists.close') : lt('lists.editFilter')}</button>}
        {asking ? (
          <span className="ops-confirm"><span>{lt('lists.deleteAsk')}</span>
            <button type="button" className="btn ops-danger ops-tap" disabled={act.busy} onClick={del}>{lt('lists.yes')}</button>
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsking(false)}>{lt('lists.no')}</button></span>
        ) : <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsking(true)}>{lt('lists.delete')}</button>}
        {/* The people on it, not the list: a manager, with the campaign's switch on (components/DeletePeople.jsx). */}
        <DeleteManyButton me={me} source={{ list: id }} label={lt('lists.deletePeople')} disabled={!list.data.counts.total} onDone={() => list.refetch()} />
        <fieldset className="ls-offwrap" disabled={Boolean(office)}><SnapshotForm input={{ list_id: id }} count={list.data.counts.total} defaultName={l.name} /></fieldset>
      </div>
      {act.error && <p className="error" role="alert">{act.error}</p>}
      <fieldset className="ls-offwrap" disabled={Boolean(office)}><SendToCallHub kind="list" id={id} /></fieldset>
      {editing && l.kind === 'filter' && filter && (
        <div className="card ls-edit">
          <FilterFields value={filter} onChange={setFilter} exclude={id} />
          <p className="ls-preview" aria-live="polite"><Counts q={preview} kind="filter" /></p>
          <button type="button" className="btn btn-primary ops-tap" disabled={act.busy} onClick={saveFilter}>{lt('lists.saveFilter')}</button>
        </div>
      )}
      {l.kind === 'people' && <AddPeople listId={id} onAdded={refresh} />}
      <input className="input ls-search" type="search" placeholder={lt('lists.search')} aria-label={lt('lists.search')} value={typed} onChange={(e) => setQ(e.target.value)} />
      {list.isError && <p className="error" role="alert"><Unavailable onRetry={() => list.refetch()} /></p>}
      {!people.length && !stale && <p className="ops-empty">{q ? lt('lists.empty.name') : l.kind === 'people' ? lt('lists.empty.people') : lt('lists.empty.filter')}</p>}
      <ul className={`ops-rows${stale ? ' au-stale' : ''}`} aria-busy={stale || undefined}>
        {people.map((p) => (
          <li key={p.id} className="ops-item">
            <div className="ops-row ops-row--static">
              <Link className="ops-row__main ls-link" to={`/people/${p.id}`}>
                <span className="ops-row__name">{p.name}</span>
                <span className="ops-row__sub">{p.email && <span>{p.email}</span>}{p.phone && <span>{p.phone}</span>}{p.city && <span>{p.city}</span>}</span>
              </Link>
              {l.kind === 'people' && <button type="button" className="btn btn-quiet ops-tap" disabled={act.busy} onClick={() => act.run('list.remove', { id, person_ids: [p.id] })}>{lt('lists.remove')}</button>}
            </div>
          </li>
        ))}
      </ul>
      {list.data.total > people.length && <p className="ops-meta">{lt('lists.showing', { shown: fmt(people.length), total: fmt(list.data.total) })}</p>}
    </div>
  );
}

// A row's numbers: how many it names and how many can be reached at all — or
// Loading… / Unavailable while its count is on its way or failed.
function RowNumbers({ c }) {
  if (c?.counts) {
    return <span>{lt('lists.rowNumbers', { n: c.counts.total, count: fmt(c.counts.total), reach: fmt(c.counts.reachable) })}</span>;
  }
  if (c?.isError) return <Unavailable onRetry={c.refetch} />;
  return <span>{loading()}</span>;
}

function AllLists() {
  // The names at once; each list's numbers as they're counted.
  const lists = useListNames();
  const all = lists.data?.lists ?? [];
  const counts = useListCounts(all);
  return (
    <div className="ops-page ls-page">
      <div className="ops-head">
        <h1>{lt('lists.title')}</h1>
        <div className="ops-head__actions"><Link className="btn btn-primary ops-tap" to="/lists/new">{lt('lists.new')}</Link></div>
      </div>
      <p className="ops-meta">{lt('lists.about')}</p>
      {noSignal(lists) && <NoSignal />}
      {lists.isPending && !noSignal(lists) && <p className="muted">{loading()}</p>}
      {lists.isError && !noSignal(lists) && <p className="error" role="alert"><Unavailable onRetry={() => lists.refetch()} /></p>}
      {lists.isSuccess && !all.length && <p className="ops-empty">{lt('lists.none', { button: <em key="b">{lt('lists.saveAsList')}</em> })}</p>}
      <ul className="ops-rows">
        {all.map((l) => {
          const c = counts.get(l.id);
          return (
            <li key={l.id} className="ops-item">
              <div className="au-row">
                <span className="au-row__main">
                  <Link className="au-row__name" to={`/lists/${l.id}`}>{l.name}</Link>
                  <span className="ops-row__sub"><span>{l.kind === 'filter' ? lt('lists.savedFilter') : lt('lists.handPicked')}</span><RowNumbers c={c} /></span>
                </span>
                <Ways id={l.id} name={l.name} counts={c?.counts} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function Lists() {
  const { id } = useParams();
  if (id === 'new') return <NewList />;
  return id ? <OneList key={id} id={id} /> : <AllLists />;
}
