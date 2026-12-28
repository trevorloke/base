// A manager can delete a person (server/ext/deletepeople).
//
//   useDeleteOn(me)       the switch is on and this is a manager, not a
//                         base.win support visit: only then is a button shown
//   DeletePersonLine      a profile's "Delete this person…" and its sheet
//   DeleteManyButton      the same for many at once: a list, the rows ticked
//                         in People, or what one import created
//   DeletePeopleSwitch    Team → the switch itself
//   DeleteImports         Data → the imports on record, each with its button
//
// Two words, used the same way everywhere: deleted (removed for good) and
// kept (stays, and the sheet says what and why). The sheet never says every
// copy is gone: other services, files already downloaded, the host's
// backups and a phone that stays offline are not reached, and it says so.
import { useEffect, useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { apiGet, apiPost, action, noAnswer } from '../api.js';
import { sawPeopleDeleted } from '../peopleDeleted.js';
import { t } from '../people-words.js';
import './delete-people.css';

const num = (n) => Number(n || 0).toLocaleString('en-CA');
// A plural line about n people: n picks the form, the count is shown grouped.
const counted = (key, n, more = {}) => t(key, { n: Number(n || 0), count: num(n), ...more });
const mayDelete = (me) => me?.role === 'manager' && !me?.operator;
const dayOf = (at) => { try { return new Date(at).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' }); } catch { return ''; } };

export function useDeleteOn(me) {
  const q = useQuery({ queryKey: ['delete-people'], queryFn: () => apiGet('/people/delete'), enabled: mayDelete(me), staleTime: 60000, retry: false });
  return mayDelete(me) && q.data?.on === true;
}

// What is kept so they are never contacted again, in words.
export const keptWords = (kept = {}, n = 1) => {
  const one = n === 1;
  const out = [];
  const email = (kept.unsubscribed || 0) + (kept.bounced || 0) + (kept.block_email || 0);
  const text = (kept.stop || 0) + (kept.block_text || 0);
  const call = (kept.no_call || 0) + (kept.block_call || 0);
  if (email) out.push(t(one ? 'people.del.kept.emailOne' : 'people.del.kept.emailMany'));
  if (text) out.push(t(one ? 'people.del.kept.textOne' : 'people.del.kept.textMany'));
  if (call) out.push(t(one ? 'people.del.kept.callOne' : 'people.del.kept.callMany'));
  // The two that hold for one sender only: said as what they hold, never as "never contact".
  if (kept.block_press) out.push(one ? t('people.del.kept.pressOne') : t('people.del.kept.pressMany', { count: num(kept.block_press) }));
  if (kept.block_ladder) out.push(one ? t('people.del.kept.ladderOne') : t('people.del.kept.ladderMany', { count: num(kept.block_ladder) }));
  if (kept.signs) out.push(counted('people.del.kept.signs', kept.signs));
  return out;
};
export const notReachedWords = (elsewhere = []) => [
  ...elsewhere.map((e) => (e.at ? t('people.del.not.serviceSent', { service: e.service, day: dayOf(e.at) }) : t('people.del.not.service', { service: e.service }))),
  t('people.del.not.files'), t('people.del.not.backups'), t('people.del.not.phone'),
];

function Sheet({ source, onClose, onDone }) {
  const titleId = useId();
  const many = !source.person;
  const [withRecords, setWithRecords] = useState(false);
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [pre, setPre] = useState(null);
  const [error, setError] = useState(null);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [run, setRun] = useState(null); // { done, total }
  const [finished, setFinished] = useState(null);
  const box = useRef(null);
  const key = JSON.stringify([source, withRecords, alsoBlock]);

  useEffect(() => {
    let off = false;
    setPre(null); setError(null);
    const opts = { with_records: withRecords, also_block: alsoBlock };
    const ask = source.ids
      ? apiPost('/people/delete/preview', { ids: source.ids, ...opts })
      : apiGet(`/people/delete/preview?${source.person ? `person=${source.person}` : source.list ? `list=${source.list}` : `import=${source.import}`}${withRecords ? '&with_records=1' : ''}${alsoBlock ? '&also_block=1' : ''}`);
    ask.then((r) => { if (!off) setPre(r); }).catch((e) => {
      if (off) return;
      if (e.body?.left_out) setPre({ ...e.body, refused: e.message });
      else setError(noAnswer(e) ? t('people.del.noAnswer') : e.message);
    });
    return () => { off = true; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !run) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [run, onClose]);

  const want = pre ? (many ? String(pre.people) : pre.name) : '';
  const squeeze = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  const typedRight = pre && !pre.refused && pre.people > 0 && (many ? typed.replace(/[\s,]/g, '') === want : squeeze(typed) === squeeze(want));
  const ready = typedRight && (!many || password.length > 0) && !run;

  const go = async () => {
    setError(null);
    const base = { ...(source.ids ? { ids: source.ids } : source.person ? { person: source.person } : source.list ? { list: source.list } : { import: source.import }),
      with_records: withRecords, also_block: alsoBlock };
    let token = pre.token;
    let first = true;
    let done = 0;
    const totals = { blocks: 0 };
    setRun({ done: 0, total: pre.people });
    try {
      while (token) {
        // One part of at most 500 people at a time; the answer's token carries on.
        const r = await action('person.delete', { ...base, token, ...(first ? { typed, ...(many ? { password } : {}) } : {}) });
        first = false;
        done += r.deleted;
        totals.blocks += r.never ?? r.blocks ?? 0;
        token = r.next;
        sawPeopleDeleted(r.deleted_at);
        setRun({ done, total: pre.people });
      }
      setFinished({ done, ...totals });
    } catch (e) {
      setError(done ? counted('people.del.stopped', done, { message: e.message }) : e.message);
      if (done) setFinished({ done, ...totals, stopped: true });
    } finally {
      setRun(null);
    }
  };

  const left = pre?.left_out || {};
  const kept = pre ? keptWords(pre.kept, pre.people) : [];
  return (
    <div className="dp-back" onClick={(e) => { if (e.target === e.currentTarget && !run) onClose(); }}>
      <section ref={box} tabIndex={-1} className="dp-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid="delete-sheet">
        {finished ? (
          <>
            <h2 id={titleId}>{counted('people.del.doneTitle', finished.done)}</h2>
            <p>{t('people.del.doneBody')}{finished.blocks ? ` ${counted('people.del.doneKept', finished.blocks)}` : ''}</p>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="dp-actions"><button type="button" className="btn btn-primary" onClick={() => onDone(finished)}>{t('people.del.done')}</button></div>
          </>
        ) : !pre ? (
          <>
            <h2 id={titleId}>{t(many ? 'people.del.titleMany' : 'people.del.titleOne')}</h2>
            {error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">{t('people.del.counting')}</p>}
            <div className="dp-actions"><button type="button" className="btn" onClick={onClose}>{t('people.del.cancel')}</button></div>
          </>
        ) : pre.refused && !many ? (
          <>
            <h2 id={titleId}>{t('people.del.cant')}</h2>
            <p role="alert">{pre.refused}</p>
            {left.money > 0 && <p className="muted">{t('people.del.cantMoney', { records: pre.left_out.money_records.join(', ') })}</p>}
            <div className="dp-actions"><button type="button" className="btn" onClick={onClose}>{t('people.del.close')}</button></div>
          </>
        ) : (
          <>
            <h2 id={titleId}>{many ? counted('people.del.askMany', pre.people) : t('people.del.askOne', { name: pre.name })}</h2>
            <p>
              {pre.removed.length ? t('people.del.removesList', { list: pre.removed.map((r) => r.say).join(', ') }) : t('people.del.removes')}
              {pre.merged > 0 && <> {counted('people.del.merged', pre.merged)}</>}
              {' '}{t('people.del.history')}
            </p>
            {many && (left.money > 0 || left.team > 0 || left.not_found > 0) && (
              <ul className="dp-left" data-testid="delete-left-out">
                {left.money > 0 && <li>{counted('people.del.leftMoney', left.money)}</li>}
                {left.team > 0 && <li>{counted('people.del.leftTeam', left.team)}</li>}
                {left.not_found > 0 && <li>{counted('people.del.leftNotFound', left.not_found)}</li>}
              </ul>
            )}
            {many && pre.active > 0 && (
              <label className="ot-check dp-check">
                <input type="checkbox" checked={withRecords} disabled={Boolean(run)} onChange={(e) => { setWithRecords(e.target.checked); setTyped(''); }} />
                <span>{counted('people.del.alsoRecords', pre.active, { kinds: Object.entries(pre.active_kinds).map(([k, c]) => `${k}: ${num(c)}`).join(', ') })}</span>
              </label>
            )}
            <p><strong>{t('people.del.keptLabel')}</strong> {kept.length ? kept.join(' ') : ''} {counted('people.del.record', pre.people)}</p>
            <label className="ot-check dp-check">
              <input type="checkbox" checked={alsoBlock} disabled={Boolean(run)} onChange={(e) => { setAlsoBlock(e.target.checked); setTyped(''); }} />
              <span>{t(many ? 'people.del.alsoBlockMany' : 'people.del.alsoBlockOne')}</span>
            </label>
            <p className="dp-not"><strong>{t('people.del.notLabel')}</strong> {notReachedWords(pre.elsewhere).join('; ')}.</p>
            <p className="dp-undo"><strong>{t('people.del.noUndo')}</strong></p>
            {pre.people === 0 ? <p role="status">{t('people.del.nobody')}</p> : (
              <>
                <label className="dp-field">
                  <span>{t(many ? 'people.del.typeMany' : 'people.del.typeOne', { want: <strong key="want">{want}</strong> })}</span>
                  <input type="text" value={typed} autoComplete="off" spellCheck={false} disabled={Boolean(run)} onChange={(e) => setTyped(e.target.value)} data-testid="delete-typed" />
                </label>
                {many && (
                  <label className="dp-field">
                    <span>{t('people.del.password')}</span>
                    <input type="password" value={password} autoComplete="current-password" disabled={Boolean(run)} onChange={(e) => setPassword(e.target.value)} data-testid="delete-password" />
                  </label>
                )}
              </>
            )}
            {run && <p role="status" data-testid="delete-progress">{t('people.del.progress', { done: num(run.done), total: num(run.total) })}</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="dp-actions">
              <button type="button" className="btn" disabled={Boolean(run)} onClick={onClose}>{t('people.del.cancel')}</button>
              <button type="button" className="btn ops-danger" disabled={!ready} onClick={go} data-testid="delete-confirm">
                {many ? counted('people.del.goMany', pre.people) : t('people.del.goOne')}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export function DeletePersonLine({ me, person }) {
  const on = useDeleteOn(me);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  if (!on) return null;
  return (
    <div className="dp-line">
      <button type="button" className="btn btn-quiet ops-danger" onClick={() => setOpen(true)} data-testid="delete-person">{t('people.del.thisPerson')}</button>
      {open && (
        <Sheet source={{ person: person.id }} onClose={() => setOpen(false)}
          onDone={() => { queryClient.invalidateQueries(); navigate('/people', { replace: true }); }} />
      )}
    </div>
  );
}

// source: { ids } | { list } | { import }
export function DeleteManyButton({ me, source, label, disabled = false, onDone = () => {} }) {
  const on = useDeleteOn(me);
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  if (!on) return null;
  return (
    <>
      <button type="button" className="btn btn-quiet ops-tap ops-danger" disabled={disabled} onClick={() => setOpen(true)} data-testid="delete-many">{label ?? t('people.del.these')}</button>
      {open && (
        <Sheet source={source} onClose={() => setOpen(false)}
          onDone={(r) => { setOpen(false); queryClient.invalidateQueries(); onDone(r); }} />
      )}
    </>
  );
}

const LAST = { one: 'people.del.sw.lastOne', list: 'people.del.sw.lastList', selection: 'people.del.sw.lastSelection', import: 'people.del.sw.lastImport' };

// Team → Settings: the switch, and the deletes so far.
export function DeletePeopleSwitch({ me }) {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['delete-people'], queryFn: () => apiGet('/people/delete'), enabled: me?.role === 'manager' && !me?.operator, retry: false });
  const [busy, setBusy] = useState(false);
  const [want, setWant] = useState(null);
  const [error, setError] = useState(null);
  const hintId = useId();
  if (me?.role !== 'manager') return null;
  const toggle = async (next) => {
    setBusy(true); setError(null); setWant(next);
    try { await action('workspace.deletePeople', { on: next }); await queryClient.invalidateQueries({ queryKey: ['delete-people'] }); } catch (e) { setError(e.message); } finally { setWant(null); setBusy(false); }
  };
  return (
    <section className="op-sec" aria-labelledby="dp-sec-h" data-testid="delete-switch">
      <h2 id="dp-sec-h">{t('people.del.sw.title')}</h2>
      {me.operator ? <p className="muted op-hint">{t('people.del.sw.operator')}</p> : (
        <>
          <label className="ot-check">
            <input type="checkbox" checked={want ?? (q.data?.on === true)} disabled={busy || !q.data} aria-describedby={hintId} onChange={(e) => toggle(e.target.checked)} />
            <span>{t('people.del.sw.label')}</span>
          </label>
          <p id={hintId} className="muted op-hint">
            {t('people.del.sw.hint')}
          </p>
          {q.data?.last?.length > 0 && (
            <ul className="dp-last">
              {q.data.last.map((e) => <li key={e.id}>{counted(LAST[e.how] || LAST.one, e.people, { day: dayOf(e.at), who: e.by_name || t('people.del.sw.aManager') })}</li>)}
            </ul>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}

// Data: the imports on record, each with what it created, and its file's
// name first where the import said it (one from before names were kept has none).
export function DeleteImports({ me }) {
  const on = useDeleteOn(me);
  const q = useQuery({ queryKey: ['delete-people', 'imports'], queryFn: () => apiGet('/people/delete/imports'), enabled: on, retry: false });
  if (!on || !q.data?.imports?.length) return null;
  return (
    <section className="dp-imports" aria-labelledby="dp-imp-h" data-testid="delete-imports">
      <h2 id="dp-imp-h">{t('people.del.imp.title')}</h2>
      <p className="muted">{t('people.del.imp.hint')}</p>
      <ul>
        {q.data.imports.map((i) => (
          <li key={i.id}>
            <span>{i.file_name ? <><span className="dp-imports__file">{i.file_name}</span> · </> : null}{counted('people.del.imp.line', i.created, { day: dayOf(i.started_at), who: i.by_name || t('people.del.imp.aManager') })}{i.filled ? `, ${t('people.del.imp.filled', { count: num(i.filled) })}` : ''}{i.still !== i.created ? ` · ${t('people.del.imp.still', { count: num(i.still) })}` : ''}</span>
            {i.still > 0 && <DeleteManyButton me={me} source={{ import: i.id }} label={counted('people.del.imp.delete', i.still)} onDone={() => q.refetch()} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
