// Profile fields (managers) — /people/fields, from People → More.
//   Title "Profile fields", one yellow "Add a field" (a name, a kind — Text ·
//   Yes/No · Pick one · Number · Date — its choices, and "Volunteers can see
//   this", off). Then the fields in the order profiles show them: name, kind,
//   how many are filled in, "Volunteers see it". Tap one to rename it, add a
//   choice, change its kind, flip the volunteers switch, move it, or take it
//   off ("Take off? Everything filled in is kept." Yes · No). Its kind is free
//   while nothing is filled in; after that it can only become Text (the line
//   under the kinds says so, and the server refuses anything else). A choice
//   someone has can't be dropped. "Taken off · N" under the list brings one
//   back. Staff and treasurers fill fields in on profiles; this screen is
//   the manager's (the server refuses anyone else's changes too). With no
//   signal it keeps its title and says so; changes are off ("Changing
//   fields needs signal").
//   A field's editor also has "Private" (never shown to volunteers, put in
//   downloads or used to pick who is reached) and, for Pick one, "Show as"
//   (Buttons · Scroll-down list). A Text field whose words suit a list gets
//   "Turn into a list" (?list=<id>, FieldToList.jsx); a notice at the top
//   says so while Dwelling type or Campus is still typed.
import { useId, useRef, useState } from 'react';
import { Link, Navigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action } from '../api.js';
import { NeedsSignalLine, NoSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import { FIELDS_QUERY, KINDS, KIND_LABEL, hasChoices } from '../components/FieldsBits.jsx';
import FieldToList from './FieldToList.jsx';
import { t as wt } from '../people-words.js';
import './shifts.css';
import './surveys.css';
import './fields.css';

const fmtN = (n) => (Number(n) || 0).toLocaleString('en-CA');

const CHOICES_MAX = 40;
const filledIn = (n) => wt('people.fd.filledIn', { count: fmtN(n) });
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function Switch({ on, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="sv-switch fd-switch" disabled={disabled}
      onClick={() => onChange(!on)}>
      <span className="sv-switch__track" aria-hidden="true"><span className="sv-switch__dot" /></span>
      <span className="sv-switch__label">{label}</span>
    </button>
  );
}
const VolunteersSwitch = (p) => <Switch {...p} label={wt('people.fd.volunteersSee')} />;
// The two Dwelling type and Campus fields the notice offers to turn into lists.
export const LISTABLE_NAMES = ['dwelling type', 'campus'];

// initial: the field as GET /fields has it (editing), or null (adding).
// A choice someone has is decided once, when the form opens: it shows as
// words with its count (no ✕). Every other row — added or unused — stays an
// input with ✕, whatever is typed in it (a twin is caught on Save).
function FieldForm({ initial = null, primary = false, submitLabel, busy, onSubmit, onCancel, onList }) {
  const uid = useId();
  const used = new Map((initial?.uses || []).map((u) => [u.value, u.n]));
  const nextKey = useRef(0);
  const row = (words, kept = false) => ({ words, kept, key: nextKey.current++ });
  const [name, setName] = useState(initial?.name || '');
  const [kind, setKind] = useState(initial?.kind || 'text');
  const [choices, setChoices] = useState(() => (hasChoices(initial?.kind)
    ? initial.choices.map((c) => row(c, (used.get(c) || 0) > 0))
    : [row(''), row('')]));
  const [volunteers, setVolunteers] = useState(Boolean(initial?.volunteers));
  const [sensitive, setSensitive] = useState(Boolean(initial?.sensitive));
  const [display, setDisplay] = useState(initial?.display || 'buttons');
  const [error, setError] = useState(null);
  const filled = initial?.filled || 0;
  const kindLocked = filled > 0;
  const setChoice = (key, v) => setChoices((list) => list.map((x) => (x.key === key ? { ...x, words: v } : x)));
  const removable = choices.length > 2;

  const submit = async (e) => {
    e.preventDefault();
    const clean = choices.map((c) => c.words.trim()).filter(Boolean);
    if (!name.trim()) { setError(wt('people.fd.addName')); return; }
    if (hasChoices(kind) && clean.length < 2) { setError(wt('people.fd.twoChoices')); return; }
    setError(null);
    const input = {};
    if (!initial || name.trim() !== initial.name) input.name = name.trim();
    if (!initial || kind !== initial.kind) input.kind = kind;
    if (hasChoices(kind) && (!initial || kind !== initial.kind || !sameList(clean, initial.choices))) input.choices = clean;
    if (!initial ? volunteers : volunteers !== initial.volunteers) input.volunteers = volunteers;
    if (!initial ? sensitive : sensitive !== Boolean(initial.sensitive)) input.sensitive = sensitive;
    if (kind === 'choice' && (!initial ? display === 'list' : display !== (initial.display || 'buttons'))) input.display = display;
    const err = await onSubmit(input);
    if (err) setError(err);
  };

  // Why the kinds are as they are, in one line.
  const kindLine = !kindLocked ? null
    : kind === initial.kind
      ? wt({ text: 'people.fd.lockedText', note: 'people.fd.lockedNote', choice: 'people.fd.lockedChoice' }[initial.kind] || 'people.fd.lockedOther', { n: Number(filled), count: String(filled) })
      : wt(kind === 'choices' ? 'people.fd.keepsChoice' : 'people.fd.toText', { count: String(filled) });

  return (
    <form className={`sv-qform fd-fform${primary ? ' card' : ''}`} onSubmit={submit} aria-label={submitLabel}>
      <div className="field">
        <label htmlFor={`${uid}-name`}>{wt('people.fd.name')}</label>
        <input id={`${uid}-name`} className="input fd-input" required autoFocus={!initial} maxLength={60} autoComplete="off"
          placeholder={wt('people.fd.namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <span className="sv-label" id={`${uid}-kind`}>{wt('people.fd.type')}</span>
        <div className="sv-kinds" role="group" aria-labelledby={`${uid}-kind`}>
          {KINDS.map((k) => (
            <button key={k.code} type="button" className="sv-kind" aria-pressed={kind === k.code}
              disabled={kindLocked && k.code !== initial.kind && k.code !== 'text' && k.code !== 'note' && !(initial.kind === 'choice' && k.code === 'choices')} onClick={() => setKind(k.code)}>
              {k.label}
            </button>
          ))}
        </div>
        {kindLine && <p className="fd-why muted">{kindLine}</p>}
      </div>
      {hasChoices(kind) && (
        <div className="field sv-choices">
          <span className="sv-label">{wt('people.fd.choices')}</span>
          {choices.map((c, i) => {
            // A choice someone has keeps its words (they're what's on file).
            if (c.kept) {
              return (
                <div className="sv-choice fd-choice--kept" key={c.key}>
                  <span className="fd-choice__words">{c.words}</span>
                  <span className="fd-choice__n mono">{filledIn(used.get(c.words) || 0)}</span>
                </div>
              );
            }
            return (
              <div className="sv-choice" key={c.key}>
                <input className="input" aria-label={wt('people.fd.choiceN', { place: String(i + 1) })} maxLength={80} autoComplete="off"
                  value={c.words} onChange={(e) => setChoice(c.key, e.target.value)} />
                {removable && (
                  <button type="button" className="btn btn-quiet sv-choice__x" aria-label={wt('people.fd.removeChoiceN', { place: String(i + 1) })}
                    onClick={() => setChoices((list) => list.filter((x) => x.key !== c.key))}>✕</button>
                )}
              </div>
            );
          })}
          {choices.length < CHOICES_MAX && (
            <button type="button" className="btn btn-quiet ops-tap sv-choice__add" onClick={() => setChoices((list) => [...list, row('')])}>
              {wt('people.fd.addChoice')}
            </button>
          )}
        </div>
      )}
      {kind === 'choice' && (
        <div className="field">
          <span className="sv-label" id={`${uid}-show`}>{wt('people.fd.showAs')}</span>
          <div className="sv-kinds" role="group" aria-labelledby={`${uid}-show`}>
            {[['buttons', 'people.fd.buttons'], ['list', 'people.fd.scrollList']].map(([code, label]) => (
              <button key={code} type="button" className="sv-kind" aria-pressed={display === code} onClick={() => setDisplay(code)}>{wt(label)}</button>
            ))}
          </div>
        </div>
      )}
      {/* A Text field with words on file: it can become a list, if its words suit one. */}
      {initial && initial.kind === 'text' && kind === 'text' && initial.filled > 0 && !initial.as_written_of && !initial.converting && (
        initial.suits
          ? <button type="button" className="btn btn-quiet ops-tap fd-tolist" onClick={onList}>{wt('people.fd.turnIntoList')}</button>
          : <p className="fd-why muted">{wt('people.fd.notSuited')}</p>
      )}
      <VolunteersSwitch on={volunteers && !sensitive} onChange={setVolunteers} disabled={busy || sensitive} />
      <div className="fd-private-sw">
        <Switch on={sensitive} label={wt('people.fd.private')} disabled={busy}
          onChange={(on) => { setSensitive(on); if (on) setVolunteers(false); }} />
        <p className="fd-why muted">{wt('people.fd.privateWhy')}</p>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className={`btn ops-tap ${primary ? 'btn-primary' : 'ops-solid'}`} disabled={busy}>{submitLabel}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onCancel}>{wt('people.fd.cancel')}</button>
      </div>
    </form>
  );
}

const rowSub = (f, all = []) => [
  KIND_LABEL[f.kind],
  filledIn(f.filled),
  f.volunteers ? wt('people.fd.volunteersSeeIt') : null,
  f.sensitive ? wt('people.fd.private') : null,
  f.kind === 'choice' && f.display === 'list' ? wt('people.fd.scrollList') : null,
  f.as_written_of ? wt('people.fd.keptFrom', { name: all.find((x) => x.id === f.as_written_of)?.name || wt('people.fd.aList') }) : null,
  f.converting ? wt('people.fd.converting') : null,
].filter(Boolean).join(' · ');

function FieldRow({ f, all, index, total, open, busy, onToggle, onSave, onMove, onRetire, onList }) {
  const [confirm, setConfirm] = useState(false);
  const bodyId = `fd-f-${f.id}`;
  return (
    <li className="ops-item fd-item" data-open={open ? '' : undefined}>
      <button type="button" className="ops-row" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        <span className="ops-row__main">
          <span className="ops-row__name">{f.name}</span>
          <span className="ops-row__sub">{rowSub(f, all)}</span>
        </span>
      </button>
      {open && (
        <div className="ops-body" id={bodyId}>
          <FieldForm initial={f} submitLabel={wt('people.fd.save')} busy={busy} onSubmit={onSave} onCancel={onToggle} onList={onList} />
          <div className="ops-actions sv-qmove">
            <button type="button" className="btn ops-tap" disabled={busy || index === 0} onClick={() => onMove(-1)}>{wt('people.fd.moveUp')}</button>
            <button type="button" className="btn ops-tap" disabled={busy || index === total - 1} onClick={() => onMove(1)}>{wt('people.fd.moveDown')}</button>
            {confirm ? (
              <span className="ops-confirm" role="group" aria-label={wt('people.fd.takeOffThis')}>
                <span>{wt('people.fd.takeOffAsk')}</span>
                <button type="button" className="btn ops-tap sv-danger" disabled={busy} onClick={onRetire}>{wt('people.fd.yes')}</button>
                <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(false)}>{wt('people.fd.no')}</button>
              </span>
            ) : (
              <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(true)}>{wt('people.fd.takeOff')}</button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function TakenOff({ fields, busy, onRestore }) {
  const [open, setOpen] = useState(false);
  if (!fields.length) return null;
  return (
    <div className="ops-foot">
      <button type="button" className="ops-more disclose" aria-expanded={open} aria-controls="fd-off" onClick={() => setOpen((v) => !v)}>
        {wt('people.fd.takenOffCount', { count: String(fields.length) })}
      </button>
      {open && (
        <ol id="fd-off" className="ops-rows ops-more-body" aria-label={wt('people.fd.takenOff')}>
          {fields.map((f) => (
            <li key={f.id} className="ops-item" data-tone="past">
              <div className="ops-row ops-row--static">
                <span className="ops-row__main">
                  <span className="ops-row__name">{f.name}</span>
                  <span className="ops-row__sub">{KIND_LABEL[f.kind]} · {filledIn(f.filled)}</span>
                </span>
                <span className="ops-row__end">
                  <button type="button" className="btn ops-tap" disabled={busy} onClick={() => onRestore(f)}>{wt('people.fd.bringBack')}</button>
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function Fields() {
  const { me } = useOutletContext() ?? {};
  const [params, setParams] = useSearchParams();
  const adding = params.get('add') === '1';
  const queryClient = useQueryClient();
  // While a field is being turned into a list: read again every 2 s (its progress).
  const q = useQuery({
    ...FIELDS_QUERY,
    enabled: me?.role === 'manager',
    refetchInterval: (query) => (query.state.data?.fields || []).some((f) => f.converting) ? 2000 : false,
  });
  const listId = params.get('list');
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
  const online = useOnline();

  if (me?.role !== 'manager') return <Navigate to="/people" replace />;

  // Every change is one action; a refusal shows in place, in the server's words.
  const run = async (name, input, done) => {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      const res = await action(name, input);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['fields'] }),
        queryClient.invalidateQueries({ queryKey: ['person'] }),
      ]);
      if (done) setSaid(done);
      return { res };
    } catch (e) {
      return { error: e.message };
    } finally {
      setBusy(false);
    }
  };
  const inPlace = async (name, input, done) => {
    const r = await run(name, input, done);
    if (r.error) setError(r.error);
    return r;
  };

  const back = <Link to="/people" className="ops-back">{wt('people.fd.backPeople')}</Link>;
  // The same head whatever the list's state: where you are, then why it's empty.
  const head = <>{back}<div className="ops-head"><h1>{wt('people.fd.title')}</h1></div></>;
  if (noSignal(q)) return <div className="ops-page fd-page">{head}<NoSignal /></div>;
  if (q.isPending) return <div className="ops-page fd-page">{head}<p className="muted">{wt('people.fd.loading')}</p></div>;
  if (q.isError) return <div className="ops-page fd-page">{head}<p className="error" role="alert">{q.error.message}</p></div>;
  // No signal: the list as last loaded here, every change off.
  const locked = busy || !online;
  const all = q.data.fields || [];
  const live = all.filter((f) => !f.retired);
  const off = all.filter((f) => f.retired);
  const toList = (id) => { setOpenId(null); setSaid(null); setError(null); setParams({ list: id }); };
  if (listId) {
    return <FieldToList id={listId} fields={all} online={online} onBack={() => setParams({})} />;
  }
  // Dwelling type and Campus still typed, with words on file: they can be lists now.
  const typed = live.filter((f) => f.kind === 'text' && f.filled > 0 && !f.as_written_of && LISTABLE_NAMES.includes(f.name.trim().toLowerCase()));

  const add = async (input) => {
    const r = await run('field.create', input, wt('people.fd.added', { name: input.name }));
    if (r.res) setParams({}, { replace: true });
    return r.error;
  };
  const save = (f) => async (input) => {
    if (!Object.keys(input).length) { setOpenId(null); return null; }
    const r = await run('field.update', { id: f.id, ...input }, wt('people.fd.saved'));
    if (r.res) setOpenId(null);
    return r.error;
  };
  const move = (i, by) => {
    const ids = live.map((x) => x.id);
    const [moved] = ids.splice(i, 1);
    ids.splice(i + by, 0, moved);
    inPlace('field.reorder', { ids });
  };
  const retire = async (f) => {
    const r = await inPlace('field.retire', { id: f.id }, wt('people.fd.tookOff', { name: f.name }));
    if (r.res) setOpenId(null);
  };

  return (
    <div className="ops-page fd-page">
      {back}
      <div className="ops-head">
        <h1>{wt('people.fd.title')}</h1>
        {!adding && (
          <div className="ops-actions">
            <button type="button" className="btn ops-tap" disabled={!online || locked}
              onClick={async () => {
                const r = await run('field.standard', {}, null);
                if (r.error) { setError(r.error); return; }
                const added = r.res?.added || [];
                setSaid(added.length ? wt('people.fd.addedStandard', { n: added.length, count: String(added.length), names: added.map((f) => f.name).join(', ') }) : wt('people.fd.allHere'));
              }}>
              {wt('people.fd.addStandard')}
            </button>
            <button type="button" className="btn btn-primary ops-tap" disabled={!online}
              onClick={() => { setOpenId(null); setSaid(null); setParams({ add: '1' }); }}>
              {wt('people.fd.addField')}
            </button>
          </div>
        )}
      </div>
      {!online && <NeedsSignalLine>{wt('people.fd.needsSignal')}</NeedsSignalLine>}

      {said && <p className="ops-done" role="status">{said}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {typed.length > 0 && !adding && (
        <div className="fd-notice" role="note">
          <p>{typed.length === 1 ? wt('people.fd.canBeOne', { name: typed[0].name }) : typed.length === 2 ? wt('people.fd.canBeTwo', { first: typed[0].name, second: typed[1].name }) : wt('people.fd.canBeMany', { names: typed.map((f) => f.name).join(', ') })}</p>
          {typed.map((f) => (
            <button key={f.id} type="button" className="btn btn-quiet ops-tap" onClick={() => toList(f.id)}>
              {wt(f.converting ? 'people.fd.nameConverting' : 'people.fd.turnName', { name: f.name })}
            </button>
          ))}
        </div>
      )}

      {adding && (
        <FieldForm key={`add-${live.length}`} primary submitLabel={wt('people.fd.addFieldSubmit')} busy={locked}
          onSubmit={add} onCancel={() => setParams({})} />
      )}

      {live.length === 0 ? (
        !adding && <p className="ops-empty">{wt('people.fd.none')}</p>
      ) : (
        <ol className="ops-rows" aria-label={wt('people.fd.fields')}>
          {live.map((f, i) => (
            <FieldRow
              key={f.id}
              f={f}
              all={all}
              onList={() => toList(f.id)}
              index={i}
              total={live.length}
              open={openId === f.id}
              busy={locked}
              onToggle={() => { setError(null); setOpenId((cur) => (cur === f.id ? null : f.id)); }}
              onSave={save(f)}
              onMove={(by) => move(i, by)}
              onRetire={() => retire(f)}
            />
          ))}
        </ol>
      )}

      <TakenOff fields={off} busy={locked} onRestore={(f) => inPlace('field.restore', { id: f.id }, wt('people.fd.isBack', { name: f.name }))} />
    </div>
  );
}
