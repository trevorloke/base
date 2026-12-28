// One ladder: what starts it, its goal, its steps as cards, and who's on it.
//   Header: the name and the one yellow "Turn on" (while it's off). On, a
//     quiet "Turn off" — everyone holds their place until it's back on.
//   Starts when: one line; Change opens the picker in place (what was done
//     on the website, a shift booked, came, missed, any gift, a membership,
//     a survey, a tag…).
//   Goal: one line ("Until they come to a shift" — they come off as soon as
//     they do it); Change picks one, or none.
//   Steps: numbered cards (Wait · Email · Text · Tag · Follow-up; Send to
//     a web address, Remove a tag and Stop under "Other steps"). A card
//     opens in place to edit, move or remove it; what the server won't save
//     (an address inside a private network) is said in the card. "Send to a
//     web address": the address (https) and a short label; the card says
//     where it goes (the site's name only) and what it never carries; its
//     More details send a test (one message about a made-up person, the
//     answer said in place) and show the campaign's signing secret when
//     asked, with "Make a new secret" beside it. A step kind this page
//     doesn't know says so and is saved as it is. An email
//     card says who it goes to: only people who said
//     yes to email ("· 67 people said yes"); a text card, the texting rules
//     it keeps (its hours, never after STOP, the opt-out line added). "+ First
//     name" / "+ Campaign" put in [first name] / [campaign] — the fields and
//     lines show those words, {{first_name}} / {{campaign}} are stored
//     underneath (LaddersWords.js); a {…} that wouldn't fill in is flagged
//     before saving, and so is a text that doesn't say who it's from.
//   People: each person and where they are ("Waiting until Fri, Oct 24",
//     "Waiting — email isn't connected", "Waiting for texting hours",
//     "Reached the goal"); a row opens on what each step did, with Take off.
//     Finished people fold away.
//   More: rename, "Let people go through again", Delete.
import { useEffect, useId, useRef, useState } from 'react';
import { useCaret } from '../components/useCaret.js';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { LANGUAGES as SITE_LANGUAGES } from '@base-win/shared/site/languages';
import { NeedsSignal, NoSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import {
  CONNECT_TO, GoalPicker, LadBack, STEP_KINDS, TriggerPicker, countsLine, fmtWhen, goalHint, goalOf, logLine, otherSteps,
  stepLine, triggerLine, triggerMissing, whereLine,
} from '../components/LaddersBits.jsx';
import {
  FILLS, KNOWN_STEPS, cleanStep, emailWho, hookMissing, hookSaid, hookWho, textNamesCampaign, textWho, toCodes, toWords, unfilled,
} from '../components/LaddersWords.js';
import { t as wt } from '../ladders-words.js';
import './shifts.css';
import './ladders.css';
import './ladders-webhook.css';
import { AUTHORIZED_KEY, AuthorizedBanner, authLine, needsAsk, useAuthorized } from '../components/Authorized.jsx';

const BLANK = {
  wait: { kind: 'wait', n: 1, unit: 'days' },
  email: { kind: 'email', subject: '', body: '' },
  text: { kind: 'text', body: '' },
  tag: { kind: 'tag', tag: '' },
  untag: { kind: 'untag', tag: '' },
  followup: { kind: 'followup', text: '' },
  stop: { kind: 'stop' },
  webhook: { kind: 'webhook', url: '', label: '' },
};
const doesSomething = (steps) => steps.some((s) => s.kind !== 'wait' && s.kind !== 'stop');
const TEXT_MAX = 900;

// What a step needs before it can be saved. campaign: its name, which a
// text must say (or carry [campaign]).
const missing = (s, campaign) => {
  if (s.kind === 'wait' && !(Number(s.n) >= 1)) return wt('ladders.edit.need.howLong');
  if (s.kind === 'email' && !s.subject.trim()) return wt('ladders.edit.need.subject');
  if (s.kind === 'email' && !s.body.trim()) return wt('ladders.edit.need.message');
  if (s.kind === 'email') { const u = unfilled(s.subject) || unfilled(s.body); if (u) return u; }
  // The codes stored are a little longer than the words in the field.
  if (s.kind === 'email' && s.subject.trim().length > 200) return wt('ladders.edit.need.shortSubject');
  if (s.kind === 'email' && s.body.trim().length > 20000) return wt('ladders.edit.need.shortMessage');
  if (s.kind === 'text' && !s.body.trim()) return wt('ladders.edit.need.text');
  if (s.kind === 'text') { const u = unfilled(s.body); if (u) return u; }
  if (s.kind === 'text' && s.body.trim().length > TEXT_MAX) return wt('ladders.edit.need.shortText');
  if (s.kind === 'text' && !textNamesCampaign(s.body, campaign)) return wt('ladders.edit.need.sayWho', { campaign: campaign || wt('ladders.edit.theCampaign') });
  if ((s.kind === 'tag' || s.kind === 'untag') && !s.tag.trim()) return wt('ladders.edit.need.tag');
  if (s.kind === 'followup' && !s.text.trim()) return wt('ladders.edit.need.followup');
  if (s.kind === 'followup' && s.text.trim().length > 300) return wt('ladders.edit.need.shortFollowup');
  if (s.kind === 'webhook') return hookMissing(s);
  return null;
};
// Subject and message, and the two fill-in buttons: a tap puts the fill-in
// ("[first name]") where the cursor was (in whichever of the two was last
// touched). The fields show the words; the step keeps the codes.
function EmailFields({ s, set, idp }) {
  const subject = useRef(null);
  const body = useRef(null);
  const last = useRef('body');
  const putCaret = useCaret();
  const insert = (word) => {
    const key = last.current;
    const el = (key === 'subject' ? subject : body).current;
    const val = toWords(s[key]);
    const at = typeof el?.selectionStart === 'number' ? el.selectionStart : val.length;
    const end = typeof el?.selectionEnd === 'number' ? el.selectionEnd : at;
    set({ ...s, [key]: toCodes(val.slice(0, at) + word + val.slice(end)) });
    const caret = at + word.length;
    putCaret(el, caret);
  };
  return (
    <>
      <div className="field">
        <label htmlFor={`${idp}-subj`}>{wt('ladders.edit.subject')}</label>
        <input id={`${idp}-subj`} ref={subject} className="input lad-input" maxLength={200} autoComplete="off"
          placeholder={wt('ladders.edit.subjectExample')} value={toWords(s.subject)}
          onFocus={() => { last.current = 'subject'; }} onChange={(e) => set({ ...s, subject: toCodes(e.target.value) })} />
      </div>
      <div className="field">
        <label htmlFor={`${idp}-body`}>{wt('ladders.edit.message')}</label>
        <textarea id={`${idp}-body`} ref={body} className="input lad-input lad-body" rows={6} maxLength={20000}
          placeholder={wt('ladders.edit.messageExample')} value={toWords(s.body)}
          onFocus={() => { last.current = 'body'; }} onChange={(e) => set({ ...s, body: toCodes(e.target.value) })} />
      </div>
      <div className="lad-tokens" role="group" aria-label={wt('ladders.edit.fillIn')}>
        {FILLS.map((f) => (
          <button key={f.code} type="button" className="btn btn-quiet ops-tap lad-token"
            onMouseDown={(e) => e.preventDefault()} onClick={() => insert(f.word)}>{f.button}</button>
        ))}
      </div>
      <p className="lad-hint">{wt('ladders.edit.unsubscribeAdded')}</p>
    </>
  );
}

// A text: the words, the two fill-ins, and what the texting rules add.
function TextFields({ s, set, idp }) {
  const box = useRef(null);
  const putCaret = useCaret();
  const insert = (word) => {
    const el = box.current;
    const val = toWords(s.body);
    const at = typeof el?.selectionStart === 'number' ? el.selectionStart : val.length;
    const end = typeof el?.selectionEnd === 'number' ? el.selectionEnd : at;
    // "…shift!" + [campaign] reads "…shift! [campaign]", never glued on.
    const put = at > 0 && !/\s/.test(val[at - 1]) ? ` ${word}` : word;
    set({ ...s, body: toCodes(val.slice(0, at) + put + val.slice(end)) });
    const caret = at + put.length;
    putCaret(el, caret);
  };
  // "Authorized by …" goes before the STOP line once it is filled in
  // (components/Authorized.jsx): counted with the words.
  const auth = authLine(useAuthorized().data);
  const n = toWords(s.body).length + (auth ? auth.length + 1 : 0);
  return (
    <>
      <div className="field">
        <label htmlFor={`${idp}-text`}>{wt('ladders.edit.text')}</label>
        <textarea id={`${idp}-text`} ref={box} className="input lad-input lad-body lad-text" rows={4} maxLength={TEXT_MAX}
          aria-describedby={`${idp}-text-hint`} placeholder={wt('ladders.edit.textExample')}
          value={toWords(s.body)} onChange={(e) => set({ ...s, body: toCodes(e.target.value) })} />
      </div>
      <div className="lad-tokens" role="group" aria-label={wt('ladders.edit.fillIn')}>
        {FILLS.map((f) => (
          <button key={f.code} type="button" className="btn btn-quiet ops-tap lad-token"
            onMouseDown={(e) => e.preventDefault()} onClick={() => insert(f.word)}>{f.button}</button>
        ))}
      </div>
      <p className="lad-hint" id={`${idp}-text-hint`}>{auth ? wt('ladders.edit.textAddsBoth', { line: auth }) : wt('ladders.edit.textAdds')} <span className="mono">{n}/{TEXT_MAX}</span></p>
    </>
  );
}

// The keyboard's place follows a tap that swaps what was tapped for
// something else ("Show secret" for the secret, a "+ Email" button for its
// form): say what to focus, and it is focused once it is on the page.
function useFocusOn() {
  const find = useRef(null);
  useEffect(() => {
    const el = find.current?.();
    if (el) { find.current = null; el.focus(); }
  });
  return (fn) => { find.current = fn; };
}

// "Send a test": one message about a made-up person to the address in the
// field as it is typed — saved or not — and what the address answered, in
// place. Setting up the other tool usually takes one first (a Zapier catch
// hook asks for a request before its fields can be used).
function SendTest({ s }) {
  const { id } = useParams();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState(null);
  // An answer is about the address it was sent to: gone once that changes.
  useEffect(() => { setSaid(null); }, [s.url]);
  // While it sends the button stays as it is but for its words (a button
  // that goes grey under the keyboard drops the keyboard's place).
  const send = async () => {
    if (busy) return;
    const why = hookMissing(s);
    if (why) { setSaid({ ok: false, words: why }); return; }
    setBusy(true);
    setSaid(null);
    try {
      const r = await action('ladder.testHook', { id, url: s.url.trim(), label: s.label.trim() });
      setSaid({ ok: r.result === 'sent', words: hookSaid(r) });
    } catch (e) { setSaid({ ok: false, words: e.message }); } finally { setBusy(false); }
  };
  return (
    <div className="lad-hook-more">
      <span className="lad-hook-more__name">{wt('ladders.edit.sendTest')}</span>
      <p className="lad-hint">{wt('ladders.edit.sendTestHint')}</p>
      <div className="ops-actions">
        <button type="button" className="btn ops-tap" disabled={!online} aria-busy={busy} onClick={send}>{busy ? wt('ladders.edit.sending') : wt('ladders.edit.sendTest')}</button>
        {!online && <NeedsSignal>{wt('ladders.edit.needsSignal')}</NeedsSignal>}
      </div>
      {said && <p className={said.ok ? 'ops-done lad-hook-said' : 'error lad-hook-said'} role={said.ok ? 'status' : 'alert'}>{said.words}</p>}
    </div>
  );
}

// The campaign's signing secret, for whoever sets up the other end: asked
// for with a tap (no screen loads it), shown to copy, hidden again. "Make a
// new secret" replaces it at once — for when someone who has seen it
// leaves — after one more Yes, in place.
function SigningSecret() {
  const online = useOnline();
  const [secret, setSecret] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [made, setMade] = useState(false);
  const focusOn = useFocusOn();
  const showBtn = useRef(null);
  const copyBtn = useRef(null);
  const newBtn = useRef(null);
  const noBtn = useRef(null);
  const ask = async (name) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await action(name, {});
      focusOn(() => copyBtn.current);
      setSecret(r.secret);
      setCopied(false);
      setConfirm(false);
      setMade(name === 'ladder.newSigningSecret');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(secret); setCopied(true); } catch { setCopied(false); }
  };
  const hide = () => { focusOn(() => showBtn.current); setSecret(null); setCopied(false); setConfirm(false); setMade(false); setError(null); };
  return (
    <div className="lad-hook-more lad-hook-secret">
      <span className="lad-hook-more__name">{wt('ladders.edit.secret')}</span>
      <p className="lad-hint">{wt('ladders.edit.secretHint')}</p>
      {secret ? (
        <>
          <code className="lad-hook-secret__code">{secret}</code>
          {made && <p className="ops-done lad-hook-said">{wt('ladders.edit.secretNew')}</p>}
          {confirm ? (
            <div className="ops-confirm">
              <span>{wt('ladders.edit.secretAsk')}</span>
              <button type="button" className="btn ops-danger ops-tap" disabled={!online} aria-busy={busy} onClick={() => ask('ladder.newSigningSecret')}>{wt('ladders.edit.yes')}</button>
              <button ref={noBtn} type="button" className="btn btn-quiet ops-tap" onClick={() => { focusOn(() => newBtn.current); setConfirm(false); }}>{wt('ladders.edit.no')}</button>
              {!online && <NeedsSignal>{wt('ladders.edit.needsSignal')}</NeedsSignal>}
            </div>
          ) : (
            <div className="ops-actions">
              <button ref={copyBtn} type="button" className="btn ops-tap" onClick={copy}>{copied ? wt('ladders.edit.copied') : wt('ladders.edit.copy')}</button>
              <button type="button" className="btn btn-quiet ops-tap" onClick={hide}>{wt('ladders.edit.hide')}</button>
              <button ref={newBtn} type="button" className="btn btn-quiet ops-tap" onClick={() => { focusOn(() => noBtn.current); setConfirm(true); }}>{wt('ladders.edit.secretMake')}</button>
            </div>
          )}
        </>
      ) : (
        <div className="ops-actions">
          <button ref={showBtn} type="button" className="btn ops-tap" disabled={!online} aria-busy={busy} onClick={() => ask('ladder.signingSecret')}>{wt('ladders.edit.secretShow')}</button>
          {!online && <NeedsSignal>{wt('ladders.edit.needsSignal')}</NeedsSignal>}
        </div>
      )}
      {error && <p className="error lad-hook-said" role="alert">{error}</p>}
      <span className="lad-sr" role="status">{copied ? wt('ladders.edit.saidCopied') : made ? wt('ladders.edit.saidNewSecret') : secret ? wt('ladders.edit.saidSecret') : ''}</span>
    </div>
  );
}

// "Send to a web address": where, and a short label (the card's name, the
// start of each line on a person's log, and "step" in what is sent). More
// details: a test message, and the signing secret.
function HookFields({ s, set, idp }) {
  const [more, setMore] = useState(false);
  return (
    <div className="lad-hook">
      <div className="field">
        <label htmlFor={`${idp}-url`}>{wt('ladders.edit.webAddress')}</label>
        <input id={`${idp}-url`} className="input lad-input" inputMode="url" maxLength={500} autoComplete="off"
          autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby={`${idp}-url-hint`}
          placeholder="https://hooks.zapier.com/…" value={s.url} onChange={(e) => set({ ...s, url: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor={`${idp}-label`}>{wt('ladders.edit.hookLabel')}</label>
        <input id={`${idp}-label`} className="input lad-input" maxLength={40} autoComplete="off"
          placeholder="Zapier" value={s.label} onChange={(e) => set({ ...s, label: e.target.value })} />
      </div>
      <p className="lad-hint" id={`${idp}-url-hint`}>{wt('ladders.edit.hookSends')}</p>
      <button type="button" className="ops-more disclose disclose--inline" aria-expanded={more} aria-controls={`${idp}-more`}
        onClick={() => setMore((v) => !v)}>
        {wt('ladders.edit.moreDetails')}
      </button>
      {more && (
        <div id={`${idp}-more`} className="ops-more-body lad-hook-mores">
          <SendTest s={s} />
          <SigningSecret />
        </div>
      )}
    </div>
  );
}

function StepFields({ s, set, idp, tags }) {
  if (s.kind === 'wait') {
    return (
      <div className="lad-wait">
        <div className="field">
          <label htmlFor={`${idp}-n`}>{wt('ladders.edit.wait')}</label>
          <input id={`${idp}-n`} className="input lad-input lad-num" type="number" inputMode="numeric" min={1} max={365}
            value={s.n} onChange={(e) => set({ ...s, n: e.target.value })} />
        </div>
        <div className="ops-seg lad-seg" role="group" aria-label={wt('ladders.edit.hoursOrDays')}>
          {['hours', 'days'].map((u) => (
            <button key={u} type="button" aria-pressed={s.unit === u} onClick={() => set({ ...s, unit: u })}>{u === 'hours' ? wt('ladders.edit.hours') : wt('ladders.edit.days')}</button>
          ))}
        </div>
      </div>
    );
  }
  if (s.kind === 'email') return <EmailFields s={s} set={set} idp={idp} />;
  if (s.kind === 'text') return <TextFields s={s} set={set} idp={idp} />;
  if (s.kind === 'tag' || s.kind === 'untag') {
    return (
      <div className="field">
        <label htmlFor={`${idp}-tag`}>{s.kind === 'tag' ? wt('ladders.edit.addTag') : wt('ladders.edit.removeTag')}</label>
        <input id={`${idp}-tag`} className="input lad-input" list={`${idp}-tags`} maxLength={40} autoComplete="off"
          placeholder={wt('ladders.edit.tagExample')} value={s.tag} onChange={(e) => set({ ...s, tag: e.target.value })} />
        <datalist id={`${idp}-tags`}>{(tags || []).map((t) => <option key={t} value={t} />)}</datalist>
      </div>
    );
  }
  if (s.kind === 'webhook') return <HookFields s={s} set={set} idp={idp} />;
  if (s.kind === 'followup') {
    return (
      <div className="field">
        <label htmlFor={`${idp}-fu`}>{wt('ladders.edit.followup')}</label>
        <input id={`${idp}-fu`} className="input lad-input" maxLength={300} autoComplete="off"
          placeholder={wt('ladders.edit.followupExample')} value={toWords(s.text)}
          onChange={(e) => set({ ...s, text: toCodes(e.target.value) })} />
      </div>
    );
  }
  if (s.kind === 'stop') return <p className="lad-hint">{wt('ladders.edit.endsHere')}</p>;
  // A kind this page has no fields for (LaddersWords.js UNKNOWN_STEP): it
  // can be moved here, and saving hands it back as it is; to take it away
  // the server asks for a reload first (KNOWN_STEPS).
  return <p className="lad-hint">{wt('ladders.edit.reload')}</p>;
}

// problem: why the server wouldn't save this step ({ message }: LaddersEdit's
// stepError), said here, where the tap was — never one from before this
// editor opened, and gone as soon as the step is changed.
function StepEditor({ initial, saveLabel, onSave, onCancel, busy, tags, extra, campaign, problem }) {
  const [s, setS] = useState(initial);
  const [error, setError] = useState(null);
  const [seen, setSeen] = useState(problem);
  const refused = problem && problem !== seen ? problem.message : null;
  const change = (next) => { setError(null); setSeen(problem); setS(next); };
  const idp = useId();
  const submit = async (e) => {
    e.preventDefault();
    const why = missing(s, campaign);
    if (why) { setError(why); return; }
    setError(null);
    await onSave(cleanStep(s));
  };
  return (
    <form className="lad-step-form" onSubmit={submit}>
      <StepFields s={s} set={change} idp={idp} tags={tags} />
      {(error || refused) && <p className="error" role="alert">{error || refused}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn ops-solid ops-tap" disabled={busy}>{saveLabel}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onCancel}>{wt('ladders.edit.cancel')}</button>
        {extra}
      </div>
    </form>
  );
}

function StepCard({ step, index, count, open, onToggle, onSave, onRemove, onMove, busy, tags, emailYes, campaign, problem }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="ops-item lad-step" data-open={open || undefined}>
      <button type="button" className="ops-row" aria-expanded={open} onClick={onToggle}>
        <span className="lad-step__n" aria-hidden="true">{index + 1}</span>
        <span className="ops-row__main">
          <span className="ops-row__name lad-step__line">{stepLine(step)}</span>
          {step.kind === 'email' && (
            <span className="ops-row__sub lad-step__who">{emailWho(emailYes)}</span>
          )}
          {step.kind === 'text' && (
            <span className="ops-row__sub lad-step__who">{textWho}</span>
          )}
          {step.kind === 'webhook' && (
            <span className="ops-row__sub lad-step__who">{hookWho(step)}</span>
          )}
        </span>
      </button>
      {open && (
        <div className="ops-body">
          <StepEditor initial={step} saveLabel={wt('ladders.edit.saveStep')} onSave={onSave} onCancel={onToggle} busy={busy} tags={tags} campaign={campaign} problem={problem}
            extra={<>
              {index > 0 && <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => onMove(-1)} aria-label={wt('ladders.edit.moveUp')}>↑</button>}
              {index < count - 1 && <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => onMove(1)} aria-label={wt('ladders.edit.moveDown')}>↓</button>}
            </>} />
          {confirm ? (
            <div className="ops-confirm">
              <span>{wt('ladders.edit.removeStepAsk')}</span>
              <button type="button" className="btn ops-danger ops-tap" disabled={busy} onClick={onRemove}>{wt('ladders.edit.yes')}</button>
              <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(false)}>{wt('ladders.edit.no')}</button>
            </div>
          ) : (
            <button type="button" className="btn btn-quiet ops-tap lad-remove" onClick={() => setConfirm(true)}>{wt('ladders.edit.removeStep')}</button>
          )}
        </div>
      )}
    </li>
  );
}

function AddStep({ onAdd, busy, tags, campaign, problem }) {
  const [kind, setKind] = useState(null);
  const [more, setMore] = useState(false);
  const focusOn = useFocusOn();
  const row = useRef(null);
  const head = useRef(null);
  // Back on the button that opened the step, once the step is added or cancelled.
  const close = (k) => { focusOn(() => row.current?.querySelector(`[data-kind="${k}"]`)); setKind(null); };
  if (kind) {
    return (
      <div className="card lad-new-step">
        <span className="eyebrow" ref={head} tabIndex={-1}>{wt('ladders.edit.newStep', { kind: STEP_KINDS.find((k) => k.kind === kind).label })}</span>
        <StepEditor initial={BLANK[kind]} saveLabel={wt('ladders.edit.addStep')} busy={busy} tags={tags} campaign={campaign} problem={problem}
          onSave={async (s) => { if (await onAdd(s)) close(kind); }} onCancel={() => close(kind)} />
      </div>
    );
  }
  // The new step's name takes the keyboard's place: Tab goes on to its
  // first field (not the field itself: on a phone that would open the
  // keyboard before the step has been read).
  const add = (k) => (
    <button key={k.kind} type="button" className="btn ops-tap lad-add__btn" data-kind={k.kind} disabled={busy}
      onClick={() => { focusOn(() => head.current); setKind(k.kind); }}>
      + {k.label}
    </button>
  );
  // The other steps open as a row of their own: "Send to a web address" is
  // long, and "Stop" would be left alone on a line.
  return (
    <div className="lad-add" role="group" aria-label={wt('ladders.edit.addAStep')} ref={row}>
      {STEP_KINDS.filter((k) => !k.more).map(add)}
      {more
        ? <div className="lad-add lad-add--other">{STEP_KINDS.filter((k) => k.more).map(add)}</div>
        : (
          <button type="button" className="btn btn-quiet ops-tap"
            onClick={() => { focusOn(() => row.current?.querySelector('.lad-add--other button')); setMore(true); }}>
            {otherSteps()}
          </button>
        )}
    </div>
  );
}

// Every language a website can be read in, each in its own script; past the
// first four (as they always read), with its English name beside it.
const TRIGGER_LANGS = [['', null], ...SITE_LANGUAGES.map((l) => [l.code, ['en', 'pa', 'zh-Hans', 'zh-Hant'].includes(l.code) || l.label === l.name ? l.label : `${l.label} · ${l.name}`])];

function TriggerLine({ ladder, options, onSave, busy }) {
  const [editing, setEditing] = useState(false);
  const [t, setT] = useState({ kind: ladder.trigger.kind, ref: ladder.trigger.ref || '', lang: ladder.trigger.lang || '' });
  const [error, setError] = useState(null);
  useEffect(() => { if (!editing) setT({ kind: ladder.trigger.kind, ref: ladder.trigger.ref || '', lang: ladder.trigger.lang || '' }); }, [editing, ladder.trigger.kind, ladder.trigger.ref, ladder.trigger.lang]);
  if (!editing) {
    return (
      <div className="lad-trigger">
        <span className="ops-row__main">
          <span className="lad-label">{wt('ladders.edit.startsWhen')}</span>
          <span className="lad-trigger__line">{triggerLine(ladder.trigger)}</span>
        </span>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => setEditing(true)}>{wt('ladders.edit.change')}</button>
      </div>
    );
  }
  const submit = async (e) => {
    e.preventDefault();
    const why = triggerMissing(t);
    if (why) { setError(why); return; }
    const ok = await onSave({ kind: t.kind, ref: String(t.ref || '').trim() || null, ...(t.kind === 'web' ? { lang: t.lang || null } : {}) });
    if (ok) setEditing(false);
  };
  return (
    <form className="card lad-form" onSubmit={submit} aria-label={wt('ladders.edit.startsWhen')}>
      <TriggerPicker value={t} onChange={setT} options={options} idp="lad-trig" disabled={busy} />
      {t.kind === 'web' && (
        // The website language they used (TR): a hand-written Punjabi step, say, for Punjabi sign-ups only.
        <label className="field" htmlFor="lad-trig-lang">
          <span>{wt('ladders.edit.language')}</span>
          <select id="lad-trig-lang" className="input" value={t.lang || ''} disabled={busy} onChange={(e) => setT({ ...t, lang: e.target.value })}>
            {TRIGGER_LANGS.map(([v, l]) => <option key={v || 'any'} value={v}>{l ?? wt('ladders.edit.any')}</option>)}
          </select>
        </label>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn ops-solid ops-tap" disabled={busy}>{wt('ladders.edit.save')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => setEditing(false)}>{wt('ladders.edit.cancel')}</button>
      </div>
    </form>
  );
}

// The goal: one line ("Until they give"); Change picks one, or none.
function GoalLine({ ladder, onSave, busy }) {
  const [editing, setEditing] = useState(false);
  const [g, setG] = useState(ladder.goal?.kind || null);
  useEffect(() => { if (!editing) setG(ladder.goal?.kind || null); }, [editing, ladder.goal?.kind]);
  if (!editing) {
    const goal = goalOf(ladder.goal?.kind);
    return (
      <div className="lad-trigger lad-goal">
        <span className="ops-row__main">
          <span className="lad-label">{wt('ladders.edit.goal')}</span>
          <span className="lad-trigger__line">{goal ? goal.until : wt('ladders.edit.noGoal')}</span>
          {goal && <span className="lad-hint">{goalHint()}</span>}
        </span>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => setEditing(true)}>{goal ? wt('ladders.edit.change') : wt('ladders.edit.addGoal')}</button>
      </div>
    );
  }
  const submit = async (e) => {
    e.preventDefault();
    if (await onSave(g || null)) setEditing(false);
  };
  return (
    <form className="card lad-form" onSubmit={submit} aria-label={wt('ladders.edit.goal')}>
      <GoalPicker value={g} onChange={setG} idp="lad-goal" disabled={busy} />
      <div className="ops-actions">
        <button type="submit" className="btn ops-solid ops-tap" disabled={busy}>{wt('ladders.edit.save')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => setEditing(false)}>{wt('ladders.edit.cancel')}</button>
      </div>
    </form>
  );
}

function PersonRow({ r, open, onToggle, emailConfigured, textConfigured, onTakeOff, busy }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="ops-item" data-open={open || undefined}>
      <button type="button" className="ops-row" aria-expanded={open} onClick={onToggle}>
        <span className="ops-row__main">
          <span className="ops-row__name">{r.person.name}</span>
          <span className="ops-row__sub">{whereLine(r, emailConfigured, textConfigured)}</span>
        </span>
      </button>
      {open && (
        <div className="ops-body">
          {r.log.length > 0 ? (
            <ol className="lad-log">
              {r.log.map((e, i) => (
                <li key={i}><span>{logLine(e)}</span> <span className="lad-log__when mono">{fmtWhen(e.at)}</span></li>
              ))}
            </ol>
          ) : <p className="lad-hint">{wt('ladders.edit.starting')}</p>}
          <div className="ops-actions">
            <Link className="btn ops-tap" to={`/people/${r.person.id}`}>{wt('ladders.edit.profile')}</Link>
            {r.status !== 'done' && (confirm ? (
              <span className="ops-confirm">
                <span>{wt('ladders.edit.takeOffAsk', { name: r.person.name.split(/\s+/)[0] })}</span>
                <button type="button" className="btn ops-danger ops-tap" disabled={busy} onClick={() => onTakeOff(r)}>{wt('ladders.edit.yes')}</button>
                <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(false)}>{wt('ladders.edit.no')}</button>
              </span>
            ) : (
              <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(true)}>{wt('ladders.edit.takeOff')}</button>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

function People({ people, emailConfigured, textConfigured, onTakeOff, busy }) {
  const [openId, setOpenId] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const live = people.filter((p) => p.status !== 'done');
  const done = people.filter((p) => p.status === 'done');
  const row = (r) => (
    <PersonRow key={r.id} r={r} open={openId === r.id} onToggle={() => setOpenId(openId === r.id ? null : r.id)}
      emailConfigured={emailConfigured} textConfigured={textConfigured} onTakeOff={onTakeOff} busy={busy} />
  );
  return (
    <section className="lad-sec" aria-labelledby="lad-people-h">
      <h2 className="lad-h" id="lad-people-h">{wt('ladders.edit.people')} <span className="lad-count mono">{people.length}</span></h2>
      {people.length === 0 && <p className="ops-empty">{wt('ladders.edit.noOne')}</p>}
      {live.length > 0 && <ul className="ops-rows">{live.map(row)}</ul>}
      {done.length > 0 && (
        <>
          <button type="button" className="ops-more disclose" aria-expanded={showDone} aria-controls="lad-done"
            onClick={() => setShowDone((v) => !v)}>
            {wt('ladders.edit.finished', { count: done.length })}
          </button>
          {showDone && <ul id="lad-done" className="ops-rows ops-more-body">{done.map(row)}</ul>}
        </>
      )}
    </section>
  );
}

function LadderMore({ ladder, run, busy }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(ladder.name);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setName(ladder.name); }, [ladder.name]);
  const rename = async (e) => {
    e.preventDefault();
    if (name.trim() && name.trim() !== ladder.name) await run('ladder.update', { id: ladder.id, name: name.trim() });
  };
  const remove = async () => {
    if (await run('ladder.delete', { id: ladder.id })) navigate('/ladders');
  };
  return (
    <div className="ops-foot">
      <button type="button" className="ops-more disclose" aria-expanded={open} aria-controls="lad-more" onClick={() => setOpen((v) => !v)}>
        {wt('ladders.edit.more')}
      </button>
      {open && (
        <div id="lad-more" className="ops-more-body lad-more">
          <form className="lad-rename" onSubmit={rename}>
            <div className="field">
              <label htmlFor="lad-name">{wt('ladders.edit.name')}</label>
              <input id="lad-name" className="input lad-input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <button type="submit" className="btn ops-tap" disabled={busy || !name.trim() || name.trim() === ladder.name}>{wt('ladders.edit.rename')}</button>
          </form>
          <label className="lad-check">
            <input type="checkbox" checked={ladder.reentry} disabled={busy}
              onChange={(e) => run('ladder.update', { id: ladder.id, reentry: e.target.checked })} />
            <span>{wt('ladders.edit.again')}</span>
          </label>
          {confirm ? (
            <div className="ops-confirm">
              <span>{wt('ladders.edit.deleteAsk')}</span>
              <button type="button" className="btn ops-danger ops-tap" disabled={busy} onClick={remove}>{wt('ladders.edit.yes')}</button>
              <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(false)}>{wt('ladders.edit.no')}</button>
            </div>
          ) : (
            <button type="button" className="btn ops-danger ops-tap" onClick={() => setConfirm(true)}>{wt('ladders.edit.delete')}</button>
          )}
        </div>
      )}
    </div>
  );
}

export default function LaddersEdit() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['ladders', id], queryFn: () => apiGet(`/ladders/${id}`) });
  const [openStep, setOpenStep] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Why the steps weren't saved, and which step was being saved ({ at: its
  // place or 'add', message }): said in that step, not at the top.
  const [stepError, setStepError] = useState(null);
  const [said, setSaid] = useState(null);
  // "Authorized by …" (components/Authorized.jsx), and whether this person
  // may fill it in (Website → Settings is the Website area's).
  const auth = useAuthorized().data;
  const { me } = useOutletContext() || {};
  const mayWebsite = me?.role === 'manager' || (Array.isArray(me?.areas) && me.areas.includes('site'));

  const run = async (name, input, words, onError = setError) => {
    setBusy(true);
    setError(null);
    setStepError(null);
    setSaid(null);
    try {
      const res = await action(name, input);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ladders'] }),
        queryClient.invalidateQueries({ queryKey: ['person'] }),
      ]);
      if (words) setSaid(words(res));
      return res || true;
    } catch (e) {
      onError(e.message);
      // Refused for the line missing after its date: read it again, and the button asks.
      if (e?.body?.needsAuthorized) queryClient.invalidateQueries({ queryKey: AUTHORIZED_KEY });
      return null;
    } finally {
      setBusy(false);
    }
  };

  if (noSignal(q)) {
    return (
      <div className="ops-page lad-page">
        <LadBack />
        <NoSignal />
      </div>
    );
  }
  if (q.isPending) return <p className="muted">{wt('ladders.edit.loading')}</p>;
  if (q.isError) {
    return (
      <div className="ops-page lad-page">
        <LadBack />
        <p className="error" role="alert">{q.error.status === 404 ? wt('ladders.edit.gone') : q.error.message}</p>
      </div>
    );
  }
  const { ladder: l, people, emailConfigured, textConfigured, emailYes, options, campaign } = q.data;
  const steps = l.steps;
  // knows: the step kinds this page has words for — the server won't let a
  // page that lacks them save a Stop over such a step, or take it away.
  const saveSteps = (next, at) => run('ladder.update', { id: l.id, steps: next, knows: KNOWN_STEPS }, null, (message) => setStepError({ at, message }));
  const hasEmail = steps.some((s) => s.kind === 'email');
  const hasText = steps.some((s) => s.kind === 'text');
  const ready = doesSomething(steps);

  // The chip says On / Off; a line only when people were picked up or paused.
  // After the Authorized by line's date with none set, a ladder that sends
  // is turned on with one more tap ("Turn on without it"); once on it keeps
  // sending, and Today counts each one that went without it.
  const ask = (hasEmail || hasText) && needsAsk(auth);
  const turnOn = () => run('ladder.setActive', { id: l.id, active: true, ...(ask ? { withoutAuthorized: true } : {}) },
    (r) => (r.resumed ? wt('ladders.edit.onPicked', { count: r.resumed }) : null));
  const turnOff = () => run('ladder.setActive', { id: l.id, active: false },
    (r) => (r.paused ? wt('ladders.edit.offPaused', { count: r.paused }) : null));

  return (
    <div className="ops-page lad-page">
      <LadBack />
      <div className="ops-head">
        <h1>{l.name}</h1>
        {!l.active && (
          <button type="button" className="btn btn-primary ops-tap" disabled={busy || !ready} onClick={turnOn}>{ask ? wt('ladders.edit.turnOnWithout') : wt('ladders.edit.turnOn')}</button>
        )}
      </div>

      <div className="lad-status">
        <span className={`chip ${l.active ? 'chip-ok' : 'ops-chip-muted'}`}>{l.active ? wt('ladders.edit.on') : wt('ladders.edit.off')}</span>
        <span className="mono lad-status__n">{countsLine(l)}</span>
        {l.active && <button type="button" className="btn btn-quiet ops-tap lad-off" disabled={busy} onClick={turnOff}>{wt('ladders.edit.turnOff')}</button>}
      </div>
      {!l.active && <p className="lad-hint">{ready ? wt('ladders.edit.fromNowOn') : wt('ladders.edit.addThenOn')}</p>}
      {said && <p className="ops-done" role="status">{said}</p>}
      {(hasEmail || hasText) && <AuthorizedBanner a={auth} mayFix={mayWebsite} />}
      {hasEmail && !emailConfigured && (
        <p className="lad-note" role="status">{wt('ladders.edit.noEmail')} <Link to={CONNECT_TO}>{wt('ladders.edit.connect')}</Link></p>
      )}
      {hasText && !textConfigured && (
        <p className="lad-note" role="status">{wt('ladders.edit.noTexting')} <Link to={CONNECT_TO}>{wt('ladders.edit.connect')}</Link></p>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      <TriggerLine ladder={l} options={options} busy={busy}
        onSave={(trigger) => run('ladder.update', { id: l.id, trigger })} />
      <GoalLine ladder={l} busy={busy} onSave={(goal) => run('ladder.update', { id: l.id, goal })} />

      <section className="lad-sec" aria-labelledby="lad-steps-h">
        <h2 className="lad-h" id="lad-steps-h">{wt('ladders.edit.steps')}</h2>
        {steps.length === 0 && <p className="ops-empty">{wt('ladders.edit.noSteps')}</p>}
        {steps.length > 0 && (
          <ol className="ops-rows lad-steps">
            {steps.map((s, i) => (
              <StepCard key={`${i}-${s.kind}-${stepLine(s)}`} step={s} index={i} count={steps.length} busy={busy} tags={options.tags}
                emailYes={emailYes} campaign={campaign} problem={stepError?.at === i ? stepError : null}
                open={openStep === i} onToggle={() => setOpenStep(openStep === i ? null : i)}
                onSave={async (next) => { if (await saveSteps(steps.map((x, j) => (j === i ? next : x)), i)) setOpenStep(null); }}
                onRemove={async () => { if (await saveSteps(steps.filter((_, j) => j !== i), i)) setOpenStep(null); }}
                onMove={async (d) => {
                  const next = [...steps];
                  [next[i], next[i + d]] = [next[i + d], next[i]];
                  if (await saveSteps(next, i)) setOpenStep(i + d);
                }} />
            ))}
          </ol>
        )}
        <AddStep busy={busy} tags={options.tags} campaign={campaign} problem={stepError?.at === 'add' ? stepError : null}
          onAdd={(s) => saveSteps([...steps, s], 'add')} />
      </section>

      <People people={people} emailConfigured={emailConfigured} textConfigured={textConfigured} busy={busy}
        onTakeOff={(r) => run('ladder.stopRun', { id: r.id }, () => wt('ladders.edit.takenOff', { name: r.person.name }))} />

      <LadderMore ladder={l} run={run} busy={busy} />
    </div>
  );
}
