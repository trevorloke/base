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
import './delete-people.css';

const num = (n) => Number(n || 0).toLocaleString('en-CA');
const people = (n) => `${num(n)} ${n === 1 ? 'person' : 'people'}`;
const mayDelete = (me) => me?.role === 'manager' && !me?.operator;
const dayOf = (at) => { try { return new Date(at).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' }); } catch { return ''; } };

export function useDeleteOn(me) {
  const q = useQuery({ queryKey: ['delete-people'], queryFn: () => apiGet('/people/delete'), enabled: mayDelete(me), staleTime: 60000, retry: false });
  return mayDelete(me) && q.data?.on === true;
}

// What is kept so they are never contacted again, in words.
export const keptWords = (kept = {}, n = 1) => {
  const their = n === 1 ? 'Their' : 'Some';
  const out = [];
  const email = (kept.unsubscribed || 0) + (kept.bounced || 0) + (kept.block_email || 0);
  const text = (kept.stop || 0) + (kept.block_text || 0);
  const call = (kept.no_call || 0) + (kept.block_call || 0);
  if (email) out.push(`${their} email ${n === 1 ? 'stays' : 'addresses stay'} on the do-not-email list, with nothing else about them.`);
  if (text) out.push(`${their} number${n === 1 ? ' stays' : 's stay'} on the do-not-text list, with nothing else about them.`);
  if (call) out.push(`${their} number${n === 1 ? ' stays' : 's stay'} on the do-not-call list, with nothing else about them.`);
  // The two that hold for one sender only: said as what they hold, never as "never contact".
  if (kept.block_press) out.push(n === 1 ? 'A press release will not go to their email again.' : `A press release will not go to ${num(kept.block_press)} of these addresses again.`);
  if (kept.block_ladder) out.push(n === 1 ? 'A ladder will not text their number again.' : `A ladder will not text ${num(kept.block_ladder)} of these numbers again.`);
  if (kept.signs) out.push(`${num(kept.signs)} installed ${kept.signs === 1 ? 'sign stays' : 'signs stay'} as a bare address, with no name and no note, so a crew can still collect ${kept.signs === 1 ? 'it' : 'them'}.`);
  return out;
};
export const notReachedWords = (elsewhere = []) => [
  ...elsewhere.map((e) => `${e.service}${e.at ? ` (sent ${dayOf(e.at)})` : ''}: remove them there by hand`),
  'files already downloaded or printed', 'the host’s backups, until they age out', 'a phone that has not been online since',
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
      else setError(noAnswer(e) ? 'No answer — check your signal' : e.message);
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
      setError(done ? `${people(done)} deleted, then it stopped: ${e.message}` : e.message);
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
            <h2 id={titleId}>{people(finished.done)} deleted</h2>
            <p>Deleted from this campaign in base.win.{finished.blocks ? ` ${num(finished.blocks)} ${finished.blocks === 1 ? 'address or number was' : 'addresses and numbers were'} kept as never contact.` : ''}</p>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="dp-actions"><button type="button" className="btn btn-primary" onClick={() => onDone(finished)}>Done</button></div>
          </>
        ) : !pre ? (
          <>
            <h2 id={titleId}>{many ? 'Delete people' : 'Delete this person'}</h2>
            {error ? <p className="error" role="alert">{error}</p> : <p className="muted" role="status">Counting what would be deleted…</p>}
            <div className="dp-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
          </>
        ) : pre.refused && !many ? (
          <>
            <h2 id={titleId}>This person can’t be deleted</h2>
            <p role="alert">{pre.refused}</p>
            {left.money > 0 && <p className="muted">They have {pre.left_out.money_records.join(', ')}. A campaign has to keep its contribution records, so nothing here removes one.</p>}
            <div className="dp-actions"><button type="button" className="btn" onClick={onClose}>Close</button></div>
          </>
        ) : (
          <>
            <h2 id={titleId}>{many ? `Delete ${people(pre.people)}?` : `Delete ${pre.name}?`}</h2>
            <p>
              This removes {many ? 'them' : 'them'} from this campaign for good
              {pre.removed.length ? <>: {pre.removed.map((r) => r.say).join(', ')}.</> : '.'}
              {pre.merged > 0 && <> {num(pre.merged)} earlier duplicate {pre.merged === 1 ? 'record' : 'records'} made one with them {pre.merged === 1 ? 'goes' : 'go'} too.</>}
              {' '}Their entries in History stay as entries, with the details removed.
            </p>
            {many && (left.money > 0 || left.team > 0 || left.not_found > 0) && (
              <ul className="dp-left" data-testid="delete-left-out">
                {left.money > 0 && <li>{people(left.money)} {left.money === 1 ? 'has' : 'have'} money records and {left.money === 1 ? 'is' : 'are'} left out.</li>}
                {left.team > 0 && <li>{people(left.team)} {left.team === 1 ? 'is a team member’s or a candidate’s own record and is' : 'are team members’ or candidates’ own records and are'} left out.</li>}
                {left.not_found > 0 && <li>{people(left.not_found)} could not be found.</li>}
              </ul>
            )}
            {many && pre.active > 0 && (
              <label className="ot-check dp-check">
                <input type="checkbox" checked={withRecords} disabled={Boolean(run)} onChange={(e) => { setWithRecords(e.target.checked); setTyped(''); }} />
                <span>Also delete {people(pre.active)} the campaign has its own records about ({Object.entries(pre.active_kinds).map(([k, c]) => `${k}: ${num(c)}`).join(', ')})</span>
              </label>
            )}
            <p><strong>Kept:</strong> {kept.length ? kept.join(' ') : ''} A record that {people(pre.people)} {pre.people === 1 ? 'was' : 'were'} deleted, by you, today, with counts and no names.</p>
            <label className="ot-check dp-check">
              <input type="checkbox" checked={alsoBlock} disabled={Boolean(run)} onChange={(e) => { setAlsoBlock(e.target.checked); setTyped(''); }} />
              <span>Also never contact {many ? 'these addresses and numbers' : 'this address and number'} again</span>
            </label>
            <p className="dp-not"><strong>Not reached:</strong> {notReachedWords(pre.elsewhere).join('; ')}.</p>
            <p className="dp-undo"><strong>This cannot be undone.</strong></p>
            {pre.people === 0 ? <p role="status">Nobody here can be deleted.</p> : (
              <>
                <label className="dp-field">
                  <span>{many ? <>Type <strong>{want}</strong>, the number of people, to delete.</> : <>Type <strong>{want}</strong> to delete.</>}</span>
                  <input type="text" value={typed} autoComplete="off" spellCheck={false} disabled={Boolean(run)} onChange={(e) => setTyped(e.target.value)} data-testid="delete-typed" />
                </label>
                {many && (
                  <label className="dp-field">
                    <span>Your password</span>
                    <input type="password" value={password} autoComplete="current-password" disabled={Boolean(run)} onChange={(e) => setPassword(e.target.value)} data-testid="delete-password" />
                  </label>
                )}
              </>
            )}
            {run && <p role="status" data-testid="delete-progress">Deleting… {num(run.done)} of {num(run.total)}</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="dp-actions">
              <button type="button" className="btn" disabled={Boolean(run)} onClick={onClose}>Cancel</button>
              <button type="button" className="btn ops-danger" disabled={!ready} onClick={go} data-testid="delete-confirm">
                {many ? `Delete ${people(pre.people)}` : 'Delete for good'}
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
      <button type="button" className="btn btn-quiet ops-danger" onClick={() => setOpen(true)} data-testid="delete-person">Delete this person…</button>
      {open && (
        <Sheet source={{ person: person.id }} onClose={() => setOpen(false)}
          onDone={() => { queryClient.invalidateQueries(); navigate('/people', { replace: true }); }} />
      )}
    </div>
  );
}

// source: { ids } | { list } | { import }
export function DeleteManyButton({ me, source, label = 'Delete these people…', disabled = false, onDone = () => {} }) {
  const on = useDeleteOn(me);
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  if (!on) return null;
  return (
    <>
      <button type="button" className="btn btn-quiet ops-tap ops-danger" disabled={disabled} onClick={() => setOpen(true)} data-testid="delete-many">{label}</button>
      {open && (
        <Sheet source={source} onClose={() => setOpen(false)}
          onDone={(r) => { setOpen(false); queryClient.invalidateQueries(); onDone(r); }} />
      )}
    </>
  );
}

const HOW = { one: '', list: ' (from a list)', selection: ' (a selection)', import: ' (from an import)' };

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
      <h2 id="dp-sec-h">Deleting people</h2>
      {me.operator ? <p className="muted op-hint">Only the campaign’s own managers change this, and only they delete people.</p> : (
        <>
          <label className="ot-check">
            <input type="checkbox" checked={want ?? (q.data?.on === true)} disabled={busy || !q.data} aria-describedby={hintId} onChange={(e) => toggle(e.target.checked)} />
            <span>Managers may delete people</span>
          </label>
          <p id={hintId} className="muted op-hint">
            A deleted person is removed from this campaign for good: their record, what was logged about them, and the details in History. It cannot be undone.
            People with money records are never deleted. Only a manager can do it; base.win support cannot.
          </p>
          {q.data?.last?.length > 0 && (
            <ul className="dp-last">
              {q.data.last.map((e) => <li key={e.id}>{dayOf(e.at)}: {e.by_name || 'A manager'} deleted {people(e.people)}{HOW[e.how] || ''}</li>)}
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
      <h2 id="dp-imp-h">Imports</h2>
      <p className="muted">Deleting an import deletes the people it created. Details it added to people already on file stay: taking those back is separate work.</p>
      <ul>
        {q.data.imports.map((i) => (
          <li key={i.id}>
            <span>{i.file_name ? <><span className="dp-imports__file">{i.file_name}</span> · </> : null}{dayOf(i.started_at)} by {i.by_name || 'a manager'}: {people(i.created)} created{i.filled ? `, ${num(i.filled)} added to` : ''}{i.still !== i.created ? ` · ${num(i.still)} still on file` : ''}</span>
            {i.still > 0 && <DeleteManyButton me={me} source={{ import: i.id }} label={`Delete the ${people(i.still)} it created…`} onDone={() => q.refetch()} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
