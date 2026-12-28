// A letter's page, the writer's own (/letters/:id; GET /api/letters/mine/:id).
// In order: a suggestion from the campaign (each change marked in place,
// Take or Leave, "Save my letter"; under More "Take all" and "Keep mine"),
// their letter (Edit), the notes; then the one thing to do now — "This is
// my final text" (a confirm, with the campaign's share of the words when
// it's 20% or more), "Send it" once Ready (the Send sheet: their own email
// opens with the paper's address, the subject and the agreed text; the
// text is copied first), or the published link once it's out.
// Edits, notes and "I sent it" go through the outbox (they may be typed in
// a dead zone); agreeing, details, withdraw and delete need signal.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { applyHunks, campaignShare, mailtoFor, mailtoMax, wordDiff } from '@base-win/shared/letters';
import { action, apiGet } from '../api.js';
import { newClientId, onOutboxSent, queueAction } from '../offline.js';
import { NeedsSignalLine, useOnline } from '../components/NoSignal.jsx';
import { clearDraft, copyText, readDraft, writeDraft } from '../components/letterDrafts.js';
import { queuedText } from '../components/queued.js';
import {
  CampaignWords, Count, KIND_WORDS, loading, More, STATUS_WORDS, Unavailable, dayWords, firstWords, rulesLine, useLetterOutlets,
} from '../components/LetterBits.jsx';
import { t as lt } from '../letters-words.js';

const OUT = ['sent', 'published', 'withdrawn'];
const pct = (x) => Math.round(x * 100);
const keepBody = (v) => Boolean(v?.queued || String(v?.body || '').trim());

// A draft kept on this phone (edit:<id>, note:<id>) a moment after each change.
function useKept(name, value, keep) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    const t = setTimeout(() => (keep(value) ? writeDraft(name, value) : clearDraft(name)), 500);
    return () => clearTimeout(t);
  }, [name, value, keep]);
}

export default function LetterPage({ me, id }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['letters', 'mine', id], queryFn: () => apiGet(`/letters/mine/${id}`) });
  const l = q.data?.letter;
  const outletsQ = useLetterOutlets(me, l?.kind || 'letter');
  const [said, setSaid] = useState(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['letters'] });
    qc.invalidateQueries({ queryKey: ['brief'] });
  };
  // Read is seen (the server stamps it): the list's and Today's "Reply" go.
  const loaded = Boolean(q.data);
  useEffect(() => {
    if (!loaded) return;
    qc.invalidateQueries({ queryKey: ['letters', 'mine'], exact: true });
    qc.invalidateQueries({ queryKey: ['brief'] });
  }, [loaded, id, qc]);
  // Something of this letter reached the server from the outbox: read it again.
  useEffect(() => onOutboxSent(({ name, input }) => {
    if (name.startsWith('myletter.') && input?.id === id) refresh();
  }), [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isPending) return <Page><p className="ops-meta" role="status">{loading()}</p></Page>;
  if (q.isError) {
    return <Page><p className="error" role="alert">{q.error?.status === 404 ? lt('letters.gone') : <Unavailable onRetry={() => q.refetch()} />}</p></Page>;
  }
  return <Letter me={me} l={l} outletsQ={outletsQ} said={said} setSaid={setSaid} refresh={refresh} />;
}

function Page({ children }) {
  return (
    <div className="ops-page lt-page">
      <Link to="/letters" className="ops-back">{lt('letters.back.letters')}</Link>
      {children}
    </div>
  );
}

function Letter({ me, l, outletsQ, said, setSaid, refresh }) {
  // Papers the server dropped when the letter landed (taken off the list
  // while it waited on the phone): the read names them until the writer
  // picks again; the landing's own answer covers the moment before it.
  const landed = useLocation().state?.dropped || [];
  const dropped = [...(l.dropped_outlets || []), ...landed.filter((d) => !(l.dropped_outlets || []).some((x) => x.id === d.id))];
  const drafts = l.drafts || [];
  const newest = drafts[drafts.length - 1] || null;
  const writerDrafts = drafts.filter((d) => d.side === 'writer');
  const mineNow = writerDrafts[writerDrafts.length - 1] || null;
  const firstMine = writerDrafts[0] || null;
  const suggestion = newest?.side === 'campaign' && !OUT.includes(l.status) && l.status !== 'declined' ? newest : null;
  const agreed = drafts.find((d) => d.id === l.agreed_version) || null;
  const openSend = [...(l.sends || [])].reverse().find((s) => !s.outcome) || null;
  const published = [...(l.sends || [])].reverse().find((s) => s.outcome === 'published') || null;
  const notPrinted = l.status === 'ready' ? [...(l.sends || [])].reverse().find((s) => s.outcome === 'not_published') : null;
  const kept = readDraft(`edit:${l.id}`);
  const [editing, setEditing] = useState(() => (kept ? { body: kept.body || '', from_version: kept.from_version || null, queued: kept.queued || null } : null));
  const [sending, setSending] = useState(false);
  const chip = notPrinted ? lt('letters.notPrintedAt', { paper: notPrinted.outlet_name || lt('letters.thePaper') }) : STATUS_WORDS[l.status];
  const editable = !OUT.includes(l.status) && l.status !== 'declined';
  const canAgree = Boolean(mineNow && newest?.side === 'writer' && !l.agreed_version && editable && !editing);

  return (
    <Page>
      <div className="lt-head">
        <h1>{l.title || firstWords((agreed || mineNow || firstMine)?.body) || KIND_WORDS[l.kind]}</h1>
        <span className={`chip${notPrinted ? ' chip-warn' : ''}`}>{chip}</span>
      </div>
      {l.outlets.length > 0 && <p className="ops-meta">{l.outlets.map((o) => o.name).join(' · ')}</p>}
      {(l.outlets.length === 0 || l.dropped_outlets.length > 0) && editable && <PickAgain l={l} dropped={dropped} outletsQ={outletsQ} onDone={(m) => { setSaid(m); refresh(); }} />}
      {said && <p className="ops-done" role="status">{said}</p>}

      {suggestion && mineNow && !editing && (
        <Suggestion l={l} mine={mineNow} theirs={suggestion} onEdit={setEditing} onSaid={setSaid} />
      )}

      {editing ? (
        <EditBox l={l} editing={editing} setEditing={setEditing} onSaid={setSaid} />
      ) : mineNow && (
        <section className="lt-sec" aria-labelledby="lt-yours">
          <div className="lt-sec__head">
            <h2 className="lt-sub" id="lt-yours">{lt('letters.yourLetter')}</h2>
            {editable && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setEditing({ body: mineNow.body, from_version: null })}>{lt('letters.edit')}</button>}
          </div>
          <div className="lt-text">{(agreed || mineNow).body}</div>
          {(l.campaign_words || []).slice(0, 1).map((w) => <CampaignWords key={w.source} run={w.run} />)}
        </section>
      )}

      {canAgree && <FinalText l={l} mine={mineNow} first={firstMine} drafts={drafts} onDone={(m) => { setSaid(m); refresh(); }} />}

      {l.status === 'ready' && agreed && !sending && (
        <div className="ops-actions lt-now">
          <button type="button" className="btn btn-primary ops-tap ops-wide" onClick={() => setSending(true)}>{lt('letters.sendIt')}</button>
        </div>
      )}
      {['ready', 'sent'].includes(l.status) && agreed && sending && (
        <SendSheet me={me} l={l} agreed={agreed} outletsQ={outletsQ} onClose={() => setSending(false)}
          onSent={(m) => { setSending(false); setSaid(m); refresh(); }} />
      )}
      {l.status === 'sent' && openSend && !sending && <SentLine l={l} send={openSend} onAnother={() => setSending(true)} onDone={(m) => { setSaid(m); refresh(); }} />}
      {published && (
        <p className="lt-pub">{published.published_on
          ? lt('letters.publishedInOn', { paper: published.outlet_name || lt('letters.thePaper'), day: dayWords(published.published_on) })
          : lt('letters.publishedIn', { paper: published.outlet_name || lt('letters.thePaper') })}
          {published.url && <> · <a href={published.url} target="_blank" rel="noopener noreferrer">{lt('letters.readIt')}</a></>}</p>
      )}
      {l.status === 'declined' && (
        <section className="lt-sec" aria-label={lt('letters.answer')}>
          <p className="lt-note-campaign">{l.declined_note || lt('letters.wontWork')}</p>
        </section>
      )}

      <Notes l={l} onSaid={setSaid} />
      <LetterMore l={l} onDone={setSaid} />
    </Page>
  );
}

// ── Take or Leave, change by change ──
function Suggestion({ l, mine, theirs, onEdit, onSaid }) {
  const hunks = useMemo(() => wordDiff(mine.body, theirs.body), [mine.body, theirs.body]);
  const [taken, setTaken] = useState(() => new Set());
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const changes = hunks.map((h, k) => (h.kind === 'change' ? k : null)).filter((k) => k != null);
  const flip = (k, on) => setTaken((t) => { const n = new Set(t); if (on) n.add(k); else n.delete(k); return n; });
  const textOf = (ps) => ps.map((p) => p.text).join('');
  const keepMine = async () => {
    setBusy(true);
    try {
      const r = await queueAction('myletter.revise', { id: l.id, body: mine.body, client_id: newClientId() });
      onSaid(r.queued ? queuedText(r, 'Kept yours —') : lt('letters.keptText'));
    } catch (err) { onSaid(err.message); } finally { setBusy(false); }
  };
  return (
    <section className="lt-sec lt-sugg" aria-labelledby="lt-sugg-h">
      <h2 className="lt-sub" id="lt-sugg-h">{lt('letters.sugg.title')}</h2>
      <p className="ops-meta">{lt('letters.sugg.count', { n: changes.length, count: changes.length })}</p>
      <div className="lt-text lt-diff">
        {hunks.map((h, k) => (h.kind === 'same' ? <span key={k}>{textOf(h.from)}</span> : (
          <span key={k} className={`lt-change${taken.has(k) ? ' is-taken' : ''}`}>
            {textOf(h.from).trim() && <del>{textOf(h.from)}</del>}
            {textOf(h.to).trim() && <ins>{textOf(h.to)}</ins>}
            <span className="lt-take" role="radiogroup" aria-label={lt('letters.sugg.change', { number: changes.indexOf(k) + 1 })}>
              <button type="button" role="radio" aria-checked={taken.has(k)} className={`chip lt-chip${taken.has(k) ? ' is-on' : ''}`} onClick={() => flip(k, true)}>{lt('letters.sugg.take')}</button>
              <button type="button" role="radio" aria-checked={!taken.has(k)} className={`chip lt-chip${!taken.has(k) ? ' is-on' : ''}`} onClick={() => flip(k, false)}>{lt('letters.sugg.leave')}</button>
            </span>
          </span>
        )))}
      </div>
      <div className="ops-actions">
        <button type="button" className="btn btn-primary ops-tap" onClick={() => onEdit({ body: applyHunks(mine.body, theirs.body, taken), from_version: taken.size ? theirs.id : null })}>{lt('letters.sugg.saveMine')}</button>
      </div>
      <More label={lt('letters.sugg.moreChoices')}>
        {!all ? (
          <div className="ops-actions">
            <button type="button" className="btn ops-tap" onClick={() => setAll(true)}>{lt('letters.sugg.takeAll')}</button>
            <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={keepMine}>{lt('letters.sugg.keepMine')}</button>
          </div>
        ) : (
          <div className="lt-confirm" role="group" aria-label={lt('letters.sugg.takeAll')}>
            <span>{lt('letters.sugg.useAll')}</span>
            <button type="button" className="btn ops-tap" onClick={() => onEdit({ body: theirs.body, from_version: theirs.id })}>{lt('letters.yes')}</button>
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAll(false)}>{lt('letters.no')}</button>
          </div>
        )}
      </More>
    </section>
  );
}

// ── The edit box (from Edit, or Save my letter) ──
function EditBox({ l, editing, setEditing, onSaid }) {
  const name = `edit:${l.id}`;
  useKept(name, editing, keepBody);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const queued = Boolean(editing.queued);
  // The server has the edit: the box closes.
  useEffect(() => onOutboxSent(({ name: n, input }) => {
    if (n === 'myletter.revise' && editing.queued && input?.client_id === editing.queued) { clearDraft(name); setEditing(null); }
  }), [editing.queued, name, setEditing]);
  const save = async (e) => {
    e.preventDefault();
    if (!editing.body.trim()) { setError(lt('letters.err.empty')); return; }
    const cid = newClientId();
    const held = { ...editing, queued: cid };
    writeDraft(name, held);
    setEditing(held);
    setBusy(true); setError(null);
    try {
      const r = await queueAction('myletter.revise', { id: l.id, body: editing.body, client_id: cid, ...(editing.from_version ? { from_version: editing.from_version } : {}) });
      if (!r.queued) { clearDraft(name); setEditing(null); onSaid(lt('letters.saved')); } else onSaid(queuedText(r, 'Your edit is'));
    } catch (err) {
      const back = { body: editing.body, from_version: editing.from_version };
      writeDraft(name, back); setEditing(back); setError(err.message);
    } finally { setBusy(false); }
  };
  return (
    <form className="lt-sec" onSubmit={save} aria-label={lt('letters.yourLetter')}>
      <label className="lt-sub" htmlFor="lt-edit">{lt('letters.yourLetter')}</label>
      <textarea id="lt-edit" className="input lt-body" rows={12} maxLength={20000} readOnly={queued} value={editing.body}
        onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
      <Count text={editing.body} outlet={l.outlets[0]} />
      {error && <p className="error" role="alert">{error}</p>}
      {queued ? <p className="ops-done ops-done--wait" role="status">{lt('letters.draft.waiting')}</p> : (
        <div className="ops-actions">
          <button type="submit" className="btn btn-primary ops-tap" disabled={busy}>{busy ? lt('letters.saving') : lt('letters.save')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => { clearDraft(name); setEditing(null); }}>{lt('letters.cancel')}</button>
        </div>
      )}
    </form>
  );
}

// ── "This is my final text" ──
function FinalText({ l, mine, first, drafts, onDone }) {
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const share = useMemo(() => (first ? campaignShare(first.body, drafts.filter((d) => d.side === 'campaign').map((d) => d.body), mine.body) : 0), [first, drafts, mine.body]);
  const agree = async () => {
    setBusy(true); setError(null);
    try {
      await action('myletter.agree', { id: l.id, version_id: mine.id });
      onDone(lt('letters.status.ready'));
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <section className="lt-now" aria-label={lt('letters.final.label')}>
      {share >= 0.2 && <p className="lt-share">{lt('letters.final.share', { percent: pct(share) })}</p>}
      {!asking ? (
        <div className="ops-actions">
          <button type="button" className="btn btn-primary ops-tap ops-wide" onClick={() => setAsking(true)}>{lt('letters.final.button')}</button>
        </div>
      ) : (
        <div className="lt-confirm" role="group" aria-label={lt('letters.final.confirm')}>
          <span>{lt('letters.final.ask')}</span>
          <button type="button" className="btn ops-tap" disabled={busy || !online} onClick={agree}>{busy ? lt('letters.saving') : lt('letters.yes')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsking(false)}>{lt('letters.final.notYet')}</button>
        </div>
      )}
      {asking && !online && <NeedsSignalLine>{lt('letters.final.signal')}</NeedsSignalLine>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

// ── Send it ──
const SIGN_LINES = [['name', 'letters.sign.name'], ['city', 'letters.sign.city'], ['phone', 'letters.sign.phone'], ['address', 'letters.sign.address']];
function SendSheet({ me, l, agreed, outletsQ, onClose, onSent }) {
  const online = useOnline();
  const data = outletsQ.data;
  // The writer's own papers first, then the campaign's others for this kind
  // (after one turns it down, or to try another). A paper that has it now
  // (no answer yet) isn't offered again; one that turned it down isn't the
  // one picked for them.
  const out = new Set((l.sends || []).filter((s) => !s.outcome).map((s) => s.outlet_id));
  const turned = new Set((l.sends || []).filter((s) => s.outcome === 'not_published').map((s) => s.outlet_id));
  const own = new Set(l.outlets.map((x) => x.id));
  const all = [...l.outlets, ...(data?.outlets || []).filter((x) => !own.has(x.id))];
  const choices = all.filter((x) => !out.has(x.id));
  const blockedOf = (o) => l.blocked.find((b) => b.outlet_id === o.id) || null;
  const [pickId, setPickId] = useState(null);
  const first = choices.find((x) => !blockedOf(x) && !turned.has(x.id)) || choices.find((x) => !blockedOf(x)) || choices[0] || null;
  const o = choices.find((x) => x.id === pickId) || first;
  const blocked = o ? blockedOf(o) : null;
  const [subject, setSubject] = useState(() => (o?.subject_hint || l.title || firstWords(agreed.body, 8)));
  const [sign, setSign] = useState(() => ({ ...l.sign }));
  const [changed, setChanged] = useState({});
  // "I volunteer with …": theirs to add or take off here too.
  const [discl, setDiscl] = useState(Boolean(l.disclose_line));
  const [said, setSaid] = useState(null);
  const [shown, setShown] = useState(null); // the text, selected, when the clipboard said no
  const [missing, setMissing] = useState(null);
  const [busy, setBusy] = useState(false);
  const campaign = data?.campaign_name || me?.workspace?.name || 'the campaign';
  useEffect(() => { if (o?.subject_hint) setSubject(o.subject_hint); }, [o?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const signoff = [
    sign.name, sign.city, o?.asks_phone ? sign.phone : null, o?.asks_address ? sign.address : null,
    discl ? `I volunteer with ${campaign}` : null,
  ].filter((x) => x && String(x).trim()).join('\n');
  const whole = `${agreed.body.trim()}\n\n${signoff}`;
  const link = o?.email ? mailtoFor({ to: o.email, subject, body: agreed.body, signoff, max: mailtoMax() }) : null;
  const need = () => {
    if (!String(sign.name || '').trim()) return lt('letters.need.name');
    if (!String(sign.city || '').trim()) return lt('letters.need.city');
    if (o?.asks_phone && !String(sign.phone || '').trim()) return lt('letters.need.phone');
    if (o?.asks_address && !String(sign.address || '').trim()) return lt('letters.need.address');
    return null;
  };
  const keepSign = () => {
    const keys = Object.keys(changed).filter((k) => k !== 'disclose');
    if (!online || !Object.keys(changed).length) return;
    action('myletter.details', {
      id: l.id,
      ...(keys.length ? { sign: Object.fromEntries(keys.map((k) => [k, String(sign[k] || '').trim()])) } : {}),
      ...(changed.disclose ? { disclose_line: discl } : {}),
    }).then(() => setChanged({})).catch(() => { /* kept in the sheet */ });
  };
  const copyFirst = async () => {
    const ok = await copyText(whole);
    if (!ok) setShown(whole);
    return ok;
  };
  const openEmail = (e) => {
    const m = need();
    if (m) { e.preventDefault(); setMissing(m); return; }
    setMissing(null);
    keepSign();
    copyFirst().then((ok) => setSaid(!link.bodyInLink ? (ok ? lt('letters.copy.pasteEmail') : lt('letters.copy.belowEmail'))
      : (ok ? lt('letters.copy.also') : null)));
  };
  const copyLetter = async () => {
    const m = need();
    if (m) { setMissing(m); return; }
    setMissing(null);
    keepSign();
    setSaid(await copyFirst() ? lt('letters.copy.pasteForm') : lt('letters.copy.below'));
  };
  const sent = async () => {
    setBusy(true);
    try {
      const r = await queueAction('myletter.sent', { id: l.id, outlet_id: o.id, how: o.email ? 'email' : 'form', client_id: newClientId() });
      onSent(r.queued ? queuedText(r, 'Sent —') : lt('letters.sentTo', { paper: o.name }));
    } catch (err) { setSaid(err.message); } finally { setBusy(false); }
  };
  const notOut = async (b) => {
    const s = [...l.sends].reverse().find((x) => !x.outcome && x.outlet_name === b.by);
    if (!s) return;
    const r = await queueAction('myletter.not_published', { id: l.id, send_id: s.id, client_id: newClientId() }).catch((err) => ({ error: err.message }));
    onSent(r.error || (r.queued ? queuedText(r, 'Not published —') : lt('letters.notPublishedAt', { paper: b.by })));
  };

  return (
    <section className="card lt-sheet" aria-labelledby="lt-send-h">
      <div className="lt-sec__head">
        <h2 className="lt-sub" id="lt-send-h">{lt('letters.sendIt')}</h2>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onClose}>{lt('letters.close')}</button>
      </div>
      {choices.length === 0 && (
        <p className="ops-meta" role="status">
          {all.length > 0 ? lt('letters.everyPaper')
            : outletsQ.isPending && !data ? loading()
              : outletsQ.isError && !data ? <Unavailable onRetry={() => outletsQ.refetch()} />
                : lt('letters.noPapers')}
        </p>
      )}
      <div className="lt-chips" role="radiogroup" aria-label={lt('letters.paper')}>
        {choices.map((x) => {
          const b = blockedOf(x);
          return (
            <button key={x.id} type="button" role="radio" aria-checked={o?.id === x.id} aria-disabled={Boolean(b)}
              className={`chip lt-chip${o?.id === x.id ? ' is-on' : ''}${b ? ' is-blocked' : ''}`} onClick={() => setPickId(x.id)}>{x.name}</button>
          );
        })}
      </div>
      {o && blocked && (
        <div className="lt-remind">
          <p>{lt('letters.stillOut', { paper: blocked.by, day: dayWords(blocked.until) })}</p>
          <button type="button" className="btn ops-tap" onClick={() => notOut(blocked)}>{lt('letters.didntPrint')}</button>
        </div>
      )}
      {o && !blocked && (
        <>
          <p className="lt-rules">{rulesLine(o) && <span>{rulesLine(o)}</span>}{o.rules && <span className="lt-rules__line">{o.rules}</span>}</p>
          <Count text={agreed.body} outlet={o} />
          <div className="field">
            <label htmlFor="lt-subject">{lt('letters.subject')}</label>
            <input id="lt-subject" className="input" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="lt-text lt-agreed">{agreed.body}</div>
          <div className="lt-signoff">
            {SIGN_LINES.filter(([k]) => k === 'name' || k === 'city' || (k === 'phone' && o.asks_phone) || (k === 'address' && o.asks_address)).map(([k, label]) => (
              <div key={k} className="field">
                <label htmlFor={`lt-so-${k}`}>{lt(label)}</label>
                <input id={`lt-so-${k}`} className="input" type={k === 'phone' ? 'tel' : 'text'} maxLength={k === 'address' ? 300 : 120} value={sign[k] || ''}
                  onChange={(e) => { setSign({ ...sign, [k]: e.target.value }); setChanged({ ...changed, [k]: true }); setMissing(null); }} />
              </div>
            ))}
            {(o.disclose || discl) && (
              <label className="lt-check"><input type="checkbox" checked={discl} onChange={(e) => { setDiscl(e.target.checked); setChanged({ ...changed, disclose: true }); }} />
                <span>{lt('letters.addLine', { line: `I volunteer with ${campaign}` })}</span></label>
            )}
          </div>
          {missing && <p className="lt-remind" role="alert">{missing}</p>}
          <div className="ops-actions">
            {o.email ? (
              <a className="btn btn-primary ops-tap" href={link.href} onClick={openEmail}>{lt('letters.openEmail')}</a>
            ) : (
              <>
                <button type="button" className="btn btn-primary ops-tap" onClick={copyLetter}>{lt('letters.copyLetter')}</button>
                {o.form && <a className="btn ops-tap" href={o.form} target="_blank" rel="noopener noreferrer">{lt('letters.openForm')}</a>}
              </>
            )}
          </div>
          {said && <p className="ops-meta" role="status">{said}</p>}
          {shown && <textarea className="input lt-body" readOnly rows={8} value={shown} ref={(t) => t?.select()} aria-label={lt('letters.toCopy')} />}
          <div className="ops-actions lt-sent">
            <button type="button" className="btn ops-tap" disabled={busy} onClick={sent}>{lt('letters.iSent')}</button>
          </div>
        </>
      )}
    </section>
  );
}

// ── Sent: published, or not ──
function SentLine({ l, send, onAnother, onDone }) {
  const [pub, setPub] = useState(false);
  const [url, setUrl] = useState('');
  const [on, setOn] = useState('');
  const [error, setError] = useState(null);
  const run = async (name, input, words) => {
    setError(null);
    try {
      const r = await queueAction(name, { id: l.id, send_id: send.id, client_id: newClientId(), ...input });
      onDone(r.queued ? queuedText(r, `${words} —`) : words);
    } catch (err) { setError(err.message); }
  };
  return (
    <section className="lt-sec" aria-label={lt('letters.status.sent')}>
      <p>{lt('letters.sentToOn', { paper: send.outlet_name || lt('letters.thePaper'), day: dayWords(send.sent_at) })}</p>
      {!pub ? (
        <div className="ops-actions">
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setPub(true)}>{lt('letters.wasPublished')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => run('myletter.not_published', {}, lt('letters.notPublished'))}>{lt('letters.notPublished')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={onAnother}>{lt('letters.another')}</button>
        </div>
      ) : (
        <form className="lt-pubform" onSubmit={(e) => { e.preventDefault(); run('myletter.published', { url: url.trim(), ...(on ? { on } : {}) }, lt('letters.status.published')); }}>
          <div className="field"><label htmlFor="lt-url">{lt('letters.linkTo')}</label>
            <input id="lt-url" className="input" type="url" inputMode="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></div>
          <div className="field"><label htmlFor="lt-on">{lt('letters.dateLabel', { optional: <span key="optional" className="muted">{lt('letters.optional')}</span> })}</label>
            <input id="lt-on" className="input" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></div>
          <div className="ops-actions">
            <button type="submit" className="btn ops-tap">{lt('letters.save')}</button>
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setPub(false)}>{lt('letters.cancel')}</button>
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

// ── Notes ──
function Notes({ l, onSaid }) {
  const name = `note:${l.id}`;
  const [note, setNote] = useState(() => readDraft(name)?.body || '');
  const value = useMemo(() => ({ body: note }), [note]);
  useKept(name, value, keepBody);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const send = async (e) => {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true); setError(null);
    const cid = newClientId();
    try {
      writeDraft(name, { body: note, queued: cid });
      const r = await queueAction('myletter.note', { id: l.id, body: note.trim(), client_id: cid });
      setNote('');
      if (!r.queued) clearDraft(name);
      onSaid(r.queued ? queuedText(r, 'Your note is') : lt('letters.noteSent'));
    } catch (err) { writeDraft(name, { body: note }); setError(err.message); } finally { setBusy(false); }
  };
  return (
    <section className="lt-sec" aria-labelledby="lt-notes-h">
      <h2 className="lt-sub" id="lt-notes-h">{lt('letters.notes')}</h2>
      {(l.notes || []).length > 0 && (
        <ul className="lt-notes">
          {l.notes.map((n) => (
            <li key={n.id} className={n.side === 'campaign' ? 'is-campaign' : ''}>
              <span className="ops-meta">{n.side === 'campaign' ? `${lt('letters.campaign')}${n.by ? ` · ${n.by}` : ''}` : lt('letters.you')} · {dayWords(n.created_at)}</span>
              <span className="lt-note__body">{n.body}</span>
            </li>
          ))}
        </ul>
      )}
      <form className="lt-noteform" onSubmit={send}>
        <label className="ops-sr" htmlFor="lt-note">{lt('letters.noteTo')}</label>
        <textarea id="lt-note" className="input" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder={lt('letters.noteTo')} />
        <button type="submit" className="btn ops-tap" disabled={busy || !note.trim()}>{lt('letters.send')}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

// ── Pick a paper again (a paper was taken off the list) ──
function PickAgain({ l, dropped, outletsQ, onDone }) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => l.outlets.map((o) => o.id));
  const [error, setError] = useState(null);
  const outlets = outletsQ.data?.outlets || [];
  const save = async () => {
    setError(null);
    try { await action('myletter.details', { id: l.id, outlet_ids: ids }); setOpen(false); onDone(lt('letters.saved')); } catch (err) { setError(err.message); }
  };
  return (
    <div className="lt-remind">
      <p>{dropped.length ? lt('letters.pick.gone', { names: dropped.map((d) => d.name).filter(Boolean).join(', ') || lt('letters.pick.aPaper') }) : lt('letters.pick.none')}</p>
      {!open ? <button type="button" className="btn ops-tap" onClick={() => { setOpen(true); outletsQ.refetch(); }}>{dropped.length ? lt('letters.pick.again') : lt('letters.pick.one')}</button> : (
        <>
          {outlets.length === 0 && <p className="ops-meta">{lt('letters.noPapers')}</p>}
          <div className="lt-chips" role="group" aria-label={lt('letters.paper')}>
            {outlets.map((o) => (
              <button key={o.id} type="button" aria-pressed={ids.includes(o.id)} className={`chip lt-chip${ids.includes(o.id) ? ' is-on' : ''}`}
                onClick={() => setIds(ids.includes(o.id) ? ids.filter((x) => x !== o.id) : ids.length >= 3 ? ids : [...ids, o.id])}>{o.name}</button>
            ))}
          </div>
          <div className="ops-actions">
            <button type="button" className="btn ops-tap" disabled={!online} onClick={save}>{lt('letters.save')}</button>
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setOpen(false)}>{lt('letters.cancel')}</button>
          </div>
          {!online && <NeedsSignalLine>{lt('letters.signal.saved')}</NeedsSignalLine>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

// ── More: the reply emails, withdraw, delete ──
function LetterMore({ l, onDone }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const online = useOnline();
  const [asking, setAsking] = useState(null);
  const [error, setError] = useState(null);
  const canWithdraw = !['published', 'withdrawn'].includes(l.status);
  const canDelete = (l.sends || []).length === 0;
  const [emailMe, setEmailMe] = useState(l.email_me !== false);
  const [emailBusy, setEmailBusy] = useState(false);
  const flipEmail = async (on) => {
    setError(null); setEmailBusy(true); setEmailMe(on);
    try {
      await action('myletter.details', { id: l.id, email_me: on });
      qc.invalidateQueries({ queryKey: ['letters', 'mine', l.id] });
      onDone(on ? lt('letters.email.on') : lt('letters.email.off'));
    } catch (err) { setEmailMe(!on); setError(err.message); } finally { setEmailBusy(false); }
  };
  const go = async (what) => {
    setError(null);
    try {
      await action(what === 'delete' ? 'myletter.delete' : 'myletter.withdraw', { id: l.id });
      qc.invalidateQueries({ queryKey: ['letters'] });
      if (what === 'delete') navigate('/letters', { replace: true }); else { setAsking(null); onDone(lt('letters.status.withdrawn')); }
    } catch (err) { setError(err.message); }
  };
  const words = { withdraw: lt('letters.ask.withdraw'), delete: lt('letters.ask.delete') };
  return (
    <More>
      <label className="lt-check lt-emailme">
        <input type="checkbox" checked={emailMe} disabled={emailBusy || !online} onChange={(e) => flipEmail(e.target.checked)} />
        <span>{lt('letters.emailMe')}</span>
      </label>
      {!asking ? (canWithdraw || canDelete) && (
        <div className="ops-actions">
          {canWithdraw && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsking('withdraw')}>{lt('letters.withdraw')}</button>}
          {canDelete && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsking('delete')}>{lt('letters.delete')}</button>}
        </div>
      ) : (
        <div className="lt-confirm" role="group" aria-label={asking === 'delete' ? lt('letters.delete') : lt('letters.withdraw')}>
          <span>{words[asking]}</span>
          <button type="button" className="btn ops-tap" disabled={!online} onClick={() => go(asking)}>{lt('letters.yes')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsking(null)}>{lt('letters.no')}</button>
        </div>
      )}
      {asking && !online && <NeedsSignalLine>{lt('letters.signal.changed')}</NeedsSignalLine>}
      {error && <p className="error" role="alert">{error}</p>}
    </More>
  );
}
