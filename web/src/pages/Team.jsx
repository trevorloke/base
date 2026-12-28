// Team (managers): one invite row (email · role · the button), then members
// as rows with a role select, then pending invites — each with "New link"
// (and "Cancel", when the server offers member.cancelInvite). One live link
// per email: a new invite (or "New link") makes the old link stop working,
// and Cancel stops it at once. What each role can do sits under "Roles".
// With email not connected the button says "Get invite link": the link it
// shows is the way in. Two-step sign-in (ext/twostep): who has it on (a
// chip), a manager's reset for someone who lost their phone, and whether
// it's required for desk roles.
import { useEffect, useId, useRef, useState } from 'react';
import { Link, Navigate, useOutletContext } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, action, fmtDate } from '../api.js';
import { NoSignal, noSignal, useOnline, NeedsSignalLine } from '../components/NoSignal.jsx';
import './outreach.css';
import '../components/two-step.css';
import '../components/google.css';
import './candidates.css';
import './reset.css';
import '../components/operator.css';
import { DeletePeopleSwitch } from '../components/DeletePeople.jsx';
import EventsSwitch from '../components/EventsSwitch.jsx';
import { OPS_INVITE } from './Enter.jsx';
import { clockText, zoneOf } from '../components/shiftTime.js';
import { fmtIn } from '@base-win/shared/dayparts';
import { t, stateWord, hoursWord } from '../support-words.js';
import { t as tt } from '../team-words.js';

// The list holds codes; a role's name and hint are read at render, in the member's language.
const role = (code) => ({ code, get label() { return tt(`team.role.${code}`); }, get hint() { return tt(`team.hint.${code}`); } });
const ROLES = [role('volunteer'), role('staff'), role('treasurer'), role('manager')];
const roleLabel = (code) => ROLES.find((r) => r.code === code)?.label || code;
// Manager-only on the server; "Cancel" appears on an invite only when
// GET /api/actions lists it (input { id }).
const CANCEL_INVITE = 'member.cancelInvite';

// "Oct 21" (with the year only when it isn't this year), like every other screen.
const fmtDay = (ts) => {
  const d = new Date(ts);
  if (!ts || Number.isNaN(d.getTime())) return fmtDate(ts);
  return d.toLocaleDateString('en-CA', {
    month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });
};
// Let a long address break after the @ rather than mid-word.
const Email = ({ value }) => {
  const at = String(value || '').indexOf('@');
  if (at < 0) return value;
  return <>{value.slice(0, at + 1)}<wbr />{value.slice(at + 1)}</>;
};

// Copy a link; with no clipboard (not https), select it so a long-press copies it.
function useCopy(text) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const ref = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
      const sel = window.getSelection?.();
      if (sel && ref.current) { const r = document.createRange(); r.selectNodeContents(ref.current); sel.removeAllRanges(); sel.addRange(r); }
    }
  };
  return { copied, copy, ref };
}

// A manager's password link (ext/passwords), once made: emailed (never
// shown), or the link to pass on with Copy.
function PasswordLinkSaid({ made }) {
  const { copied, copy, ref } = useCopy(made.link || '');
  if (made.emailed) return <p className="muted" role="status">{tt('team.pw.emailed', { name: made.name, hours: made.hours })}</p>;
  return (
    <div role="status">
      <p className="muted pw-line">{tt('team.pw.made', { name: made.name, hours: made.hours })}</p>
      <div className="pw-link">
        <code ref={ref} data-testid="password-link">{made.link}</code>
        <button type="button" className="btn ot-btn-tap" onClick={copy}>{copied ? tt('team.copied') : tt('team.copyLink')}</button>
      </div>
    </div>
  );
}

// The join link, once: who it's for, Copy link, and the link itself.
export function JoinLink({ sent, testId }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  const linkRef = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { setCopied(false); }, [sent.joinUrl]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sent.joinUrl);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2400);
    } catch {
      // No clipboard (e.g. not https): select the link so a long-press copies it.
      setCopied(false);
      const sel = window.getSelection?.();
      if (sel && linkRef.current) { const r = document.createRange(); r.selectNodeContents(linkRef.current); sel.removeAllRanges(); sel.addRange(r); }
    }
  };
  return (
    <div className="ot-result" data-status="sent" role="status">
      <div className="ot-result-head">
        <span className="ot-status-dot" data-status="sent" aria-hidden="true" />
        <strong>{sent.emailStatus === 'sent' ? tt('team.join.emailed', { email: sent.email }) : tt('team.join.send', { email: sent.email })}</strong>
        <button type="button" className="btn ot-btn-tap ot-copy" data-copied={copied ? 'true' : 'false'} onClick={copy}>
          {copied ? tt('team.copied') : tt('team.copyLink')}
        </button>
      </div>
      <code ref={linkRef} className="ot-joinlink" data-testid={testId}>{sent.joinUrl}</code>
      {sent.replaced && <div className="provider">{tt('team.join.replaced')}</div>}
    </div>
  );
}

// A pending invite: email, role, until when; "New link" makes a fresh link
// (same email, same role) and shows it right here. "Cancel" asks in place.
// `onLinkGone(email)`: that email's earlier link just stopped working, so no
// other spot on the screen may still offer it.
function InvitedRow({ inv, ids, canCancel, onChanged, onLinkGone, online = true }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);
  const [confirming, setConfirming] = useState(false);
  // Only while it is still this email's live invite: a newer invite from the
  // form above replaces it and kills this link. (`from` covers the moment
  // before the list catches up with the new id.)
  const live = !!sent && (sent.id === inv.id || sent.from === inv.id);

  const newLink = async () => {
    setBusy(true); setError(null); setConfirming(false);
    try {
      // The server expires the old link as it makes this one.
      const r = await action('member.invite', { email: inv.email, role: inv.role });
      onLinkGone(inv.email);
      setSent({ id: r.invite.id, from: inv.id, email: r.invite.email, joinUrl: r.joinUrl, emailStatus: r.email, replaced: true });
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true); setError(null);
    try {
      // Every pending link for this email stops working. One that is already
      // gone (cancelled or replaced elsewhere) is not an error.
      for (const id of ids) {
        try {
          await action(CANCEL_INVITE, { id });
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }
      onLinkGone(inv.email);
      onChanged();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <li className="ot-item">
      <div className="ot-row ot-row--static ot-row--wrap">
        <span className="ot-row__main">
          <span className="ot-row__name ot-email"><Email value={inv.email} /></span>
          <span className="ot-row__sub">
            <span>{inv.candidate_id ? (inv.candidate_office ? tt('team.candidateOffice', { office: inv.candidate_office }) : tt('team.candidate')) : roleLabel(inv.role)}</span>
            <span>{tt('team.until', { day: fmtDay(inv.expires_at) })}</span>
          </span>
        </span>
        {!confirming && (
          <span className="ot-actions ot-row__acts">
            {/* A seat's invite is made again under Candidates: a plain New link
                here would drop the seat (the server refuses it too). */}
            {inv.candidate_id ? (
              <Link className="btn ot-btn-tap" to="/settings/candidates">{tt('team.newLinkCandidates')}</Link>
            ) : (
              <button type="button" className="btn ot-btn-tap" disabled={busy || !online} onClick={newLink}>
                {busy ? tt('team.making') : tt('team.newLink')}
              </button>
            )}
            {canCancel && (
              <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy || !online}
                onClick={() => { setConfirming(true); setSent(null); }}>{tt('team.cancel')}</button>
            )}
          </span>
        )}
      </div>
      {(confirming || live || error) && (
        <div className="ot-body">
          {confirming && (
            <div className="ot-confirm ot-confirm-danger" role="group" aria-label={tt('team.cancelInvite')}>
              <span>{tt('team.cancelInviteAsk')}</span>
              <button type="button" className="btn ot-btn-tap ot-btn-danger" disabled={busy} onClick={cancel}>
                {busy ? tt('team.cancelling') : tt('team.yes')}
              </button>
              <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy} onClick={() => setConfirming(false)}>{tt('team.no')}</button>
            </div>
          )}
          {live && <JoinLink sent={sent} />}
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </li>
  );
}

// A member: role picker, and Remove (never for yourself). Removing someone
// signs them out everywhere at once; a new invite lets them back in.
function MemberRow({ m, isMe, online, onRole, onChanged, twoStep = null, onTwoStep, google = null, onGoogle, pwLink = false }) {
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  // A password link (ext/passwords): asking, then what was made.
  const [linking, setLinking] = useState(false);
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
  // Lost their phone: their two-step sign-in is cleared and they're signed
  // out; they sign in with their password (and set it up again if required).
  const reset = async () => {
    setBusy(true); setError(null);
    try {
      await action('twostep.reset', { user_id: m.id });
      setResetting(false);
      setSaid(tt('team.twoStepReset', { name: m.name }));
      onTwoStep?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  // A lost or taken-over Google account: their link goes and they're
  // signed out; they sign in with their password.
  const unlinkGoogle = async () => {
    setBusy(true); setError(null);
    try {
      await action('google.unlinkMember', { user_id: m.id });
      setUnlinking(false);
      setSaid(tt('team.googleUnlinked', { name: m.name }));
      onGoogle?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const makeLink = async () => {
    setBusy(true); setError(null);
    try {
      const r = await action('member.passwordLink', { user_id: m.id });
      setLinking(false);
      setMade({ ...r, name: m.name });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true); setError(null);
    try {
      await action('member.remove', { user_id: m.id });
      onChanged();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <li className="ot-item">
      <div className="ot-row ot-row--static ot-row--wrap">
        <span className="ot-row__main">
          <span className="ot-row__name">{m.name}{isMe ? <span className="muted"> {tt('team.you')}</span> : null}</span>
          <span className="ot-row__sub ot-row__sub--stack">
            <span className="ot-email">{m.email ? <Email value={m.email} /> : '—'}</span>
            <span>{tt('team.since', { day: fmtDay(m.created_at) })}{twoStep?.on && (twoStep.locked
              ? <span className="chip chip-warn tm-2step" title={tt('team.twoStepLockedWhy')}>{tt('team.twoStepLocked')}</span>
              : <span className="chip chip-ok tm-2step">{tt('team.twoStepOn')}</span>)}
            {google && <span className="chip tm-google">Google</span>}
            {m.support && <span className="chip op-chip">{tt('team.supportChip')}</span>}</span>
            {m.support && <span className="op-row-note">{t('support.visits.removeNote')}</span>}
          </span>
        </span>
        <span className="ot-actions ot-row__acts">
          {/* A candidate's seat (Settings → Candidates): their role stays volunteer until they're unlinked there. */}
          {m.candidate ? (
            <span className="ot-role tm-candidate">{m.candidate_office ? tt('team.candidateOffice', { office: m.candidate_office }) : tt('team.candidate')}</span>
          ) : (
            <select className="input ot-role" aria-label={tt('team.roleFor', { name: m.name })} value={m.role}
              disabled={isMe || !online || busy} onChange={(e) => onRole(m.id, e.target.value)}>
              {ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
          )}
          {/* In another campaign here too: that's reset from the server's shell. */}
          {!isMe && twoStep?.on && !twoStep.elsewhere && !confirming && !resetting && (
            <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy || !online}
              onClick={() => { setResetting(true); setSaid(null); }}>{tt('team.resetTwoStep')}</button>
          )}
          {/* In another campaign here too: they unlink it themselves on Your profile. */}
          {!isMe && google && !google.elsewhere && !confirming && !resetting && !unlinking && (
            <button type="button" className="btn btn-quiet ot-btn-tap tm-unlink-google" disabled={busy || !online}
              onClick={() => { setUnlinking(true); setSaid(null); setError(null); }}>{tt('team.unlinkGoogle')}</button>
          )}
          {/* Not for yourself or a manager (they use Forgot password); Team says when. */}
          {pwLink && !confirming && !resetting && !unlinking && !linking && (
            <button type="button" className="btn btn-quiet ot-btn-tap tm-pw-link" disabled={busy || !online}
              onClick={() => { setLinking(true); setMade(null); setSaid(null); setError(null); }}>{tt('team.passwordLink')}</button>
          )}
          {!isMe && !confirming && !resetting && !unlinking && !linking && (
            <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy || !online}
              onClick={() => setConfirming(true)}>{tt('team.remove')}</button>
          )}
        </span>
      </div>
      {(linking || made) && (
        <div className="ot-body">
          {linking && (
            <div className="ot-confirm" role="group" aria-label={tt('team.pwAskLabel', { name: m.name })}>
              <span>{tt('team.pwAsk', { name: m.name })}</span>
              <button type="button" className="btn ot-btn-tap" disabled={busy} onClick={makeLink}>
                {busy ? tt('team.making') : tt('team.yes')}
              </button>
              <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy} onClick={() => { setLinking(false); setError(null); }}>{tt('team.no')}</button>
            </div>
          )}
          {made && <PasswordLinkSaid made={made} />}
        </div>
      )}
      {(resetting || unlinking || said) && (
        <div className="ot-body">
          {unlinking && (
            <div className="ot-confirm ot-confirm-danger" role="group" aria-label={tt('team.unlinkLabel', { name: m.name })}>
              <span>{tt('team.unlinkAsk', { name: m.name })}</span>
              <button type="button" className="btn ot-btn-tap ot-btn-danger" disabled={busy} onClick={unlinkGoogle}>
                {busy ? tt('team.unlinking') : tt('team.unlink')}
              </button>
              <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy} onClick={() => { setUnlinking(false); setError(null); }}>{tt('team.cancel')}</button>
            </div>
          )}
          {resetting && (
            <div className="ot-confirm ot-confirm-danger" role="group" aria-label={tt('team.resetLabel', { name: m.name })}>
              <span>{tt('team.resetAsk', { name: m.name })}</span>
              <button type="button" className="btn ot-btn-tap ot-btn-danger" disabled={busy} onClick={reset}>
                {busy ? tt('team.resetting') : tt('team.yesReset')}
              </button>
              <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy} onClick={() => { setResetting(false); setError(null); }}>{tt('team.no')}</button>
            </div>
          )}
          {said && <p className="muted" role="status">{said}</p>}
        </div>
      )}
      {(confirming || error) && (
        <div className="ot-body">
          {confirming && (
            <div className="ot-confirm ot-confirm-danger" role="group" aria-label={tt('team.removeLabel', { name: m.name })}>
              <span>{tt('team.removeAsk', { name: m.name })}</span>
              <button type="button" className="btn ot-btn-tap ot-btn-danger" disabled={busy} onClick={remove}>
                {busy ? tt('team.removing') : tt('team.yesRemove')}
              </button>
              <button type="button" className="btn btn-quiet ot-btn-tap" disabled={busy} onClick={() => setConfirming(false)}>{tt('team.no')}</button>
            </div>
          )}
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </li>
  );
}

// Settings → Members: require two-step sign-in for managers, treasurers,
// staff and anyone given an area (Permissions). A manager's own must be on
// first (the server says so too).
function TwoStepRequirement({ data, online, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // The box shows the choice at once; the server's answer settles it.
  const [want, setWant] = useState(null);
  const hintId = useId();
  if (!data) return null;
  const required = want ?? data.required;
  const toggle = async (on) => {
    setBusy(true); setError(null); setWant(on);
    try { await action('twostep.require', { on }); await onChanged(); } catch (err) { setError(err.message); } finally { setWant(null); setBusy(false); }
  };
  return (
    <section className="tm-2step-sec" aria-labelledby="tm-2step-h">
      <h2 className="ot-sec-h" id="tm-2step-h">{tt('team.twoStep.title')}</h2>
      <label className="ot-check">
        <input type="checkbox" checked={required} disabled={busy || !online || (!required && !data.you)}
          aria-describedby={hintId} onChange={(e) => toggle(e.target.checked)} />
        <span>{tt('team.twoStep.require')}</span>
      </label>
      <p className="muted tm-2step-hint" id={hintId}>
        {!required && !data.you
          ? tt('team.twoStep.yoursFirst', { link: <Link key="link" to="/profile">{tt('team.twoStep.profile')}</Link> })
          : tt('team.twoStep.about')}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

// The first manager's invite made by base.win support on its way in
// (pages/Enter.jsx): read on the first render, forgotten once the screen
// is up (a render thrown away while a screen loads must not lose it).
const readOpsInvite = () => {
  try { return JSON.parse(sessionStorage.getItem(OPS_INVITE) || 'null'); } catch { return null; }
};
const forgetOpsInvite = () => { try { sessionStorage.removeItem(OPS_INVITE); } catch { /* private mode */ } };

// Settings → Members: base.win support's visits (server/ext/operator/
// visits.js). Off unless a manager approves one: a visit support asked for
// (its reason) is approved for the campaign's length (or declined); a visit
// on can be ended at once; every visit is listed. Hidden on the public demo;
// never changed by support.
function SupportVisits({ me, online }) {
  const queryClient = useQueryClient();
  const op = useQuery({ queryKey: ['operator'], queryFn: () => apiGet('/operator') });
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
  const hoursId = useId();
  if (op.data?.demo) return null;
  const heading = <h2 className="ot-sec-h" id="op-sec-h">{tt('team.supportChip')}</h2>;
  if (!op.data) {
    return (
      <section className="op-sec" aria-labelledby="op-sec-h">
        {heading}
        {op.isError
          ? <p className="error">{tt('team.unavailable')} <button type="button" className="btn-link" onClick={() => op.refetch()}>{tt('team.tryAgain')}</button></p>
          : <p className="muted">{tt('team.loading')}</p>}
      </section>
    );
  }
  const own = !me.operator;
  const run = async (key, name, input, done) => {
    setBusy(key); setError(null); setSaid(null);
    try {
      await action(name, input);
      await queryClient.invalidateQueries({ queryKey: ['operator'] });
      setSaid(done);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };
  const tz = zoneOf(me);
  const when = (iso) => (iso ? `${fmtIn(iso, tz, { weekday: 'short', month: 'short', day: 'numeric' })} ${clockText(iso, tz)}` : '');
  const hours = hoursWord(op.data.hours);
  const choices = Array.from({ length: op.data.maxHours }, (_, i) => i + 1);
  const off = Boolean(busy) || !online;
  const decided = (v) => {
    if (!v.decided_by) return null;
    if (v.state === 'declined') return t('support.visits.declinedBy', { name: v.decided_by });
    return v.hours ? t('support.visits.approvedFor', { name: v.decided_by, hours: hoursWord(v.hours) }) : t('support.visits.approvedBy', { name: v.decided_by });
  };
  return (
    <section className="op-sec" aria-labelledby="op-sec-h">
      {heading}
      <p className="muted op-hint">{t('support.visits.about')}</p>
      {own && (
        <p className="op-hint">
          <label htmlFor={hoursId}>{t('support.visits.lasts')} </label>
          <select id={hoursId} value={op.data.hours} disabled={off}
            onChange={(e) => run('hours', 'support.hours', { hours: Number(e.target.value) }, t('support.visits.saved'))}>
            {choices.map((h) => <option key={h} value={h}>{hoursWord(h)}</option>)}
          </select>
        </p>
      )}
      {op.data.visits.length === 0
        ? <p className="muted op-hint">{t('support.visits.none')}</p>
        : (
          <ul className="op-visit-list" aria-label={t('support.visits.list')}>
            {op.data.visits.map((v) => (
              <li key={v.id} className="op-visit">
                <strong>{stateWord(v.state)}</strong> · {t('support.visits.asked', { when: when(v.asked_at) })}
                <p className="op-visit__reason">{t('support.visits.reason', { reason: v.reason })}</p>
                {[
                  decided(v),
                  v.started_at && t('support.visits.started', { when: when(v.started_at) }),
                  v.ended_at && (v.ended_by
                    ? t('support.visits.endedBy', { when: when(v.ended_at), name: v.ended_by })
                    : t('support.visits.ended', { when: when(v.ended_at) })),
                  (v.state === 'on' || v.state === 'approved') && t('support.visits.endsBy', { when: when(v.until) }),
                ].filter(Boolean).map((line) => <span key={line} className="muted">{line} </span>)}
                {own && v.state === 'asked' && (
                  <div className="op-visit__acts">
                    <button type="button" className="btn" disabled={off}
                      onClick={() => run(v.id, 'support.approve', { id: v.id }, t('support.visits.approved', { hours }))}>
                      {t('support.visits.approve', { hours })}
                    </button>
                    <button type="button" className="btn btn-quiet" disabled={off}
                      onClick={() => run(v.id, 'support.decline', { id: v.id }, t('support.visits.declined'))}>{t('support.visits.decline')}</button>
                  </div>
                )}
                {own && (v.state === 'on' || v.state === 'approved') && (
                  <div className="op-visit__acts">
                    <button type="button" className="btn btn-quiet" disabled={off}
                      onClick={() => run(v.id, 'support.end', { id: v.id }, t('support.visits.endDone'))}>{t('support.visits.end')}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      {!own && <p className="muted op-hint">{t('support.visits.ownOnly')}</p>}
      <p className="muted op-hint">{t('support.visits.invitedStay')}</p>
      <p className="muted op-hint" aria-live="polite">{said}</p>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function RolesHelp() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="ot-more-wrap">
      <button type="button" className="ot-more disclose" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {tt('team.roles')}
      </button>
      {open && (
        <ul id={id} className="ot-roles ot-more-body">
          {ROLES.map((r) => <li key={r.code}><strong>{r.label}</strong><span className="muted">{r.hint}</span></li>)}
        </ul>
      )}
    </div>
  );
}

export default function Team({ embedded = false }) {
  const { me } = useOutletContext();
  const queryClient = useQueryClient();
  const isManager = me.role === 'manager';
  const team = useQuery({ queryKey: ['team'], queryFn: () => apiGet('/team'), enabled: isManager });
  // Who has two-step sign-in on, and whether desk roles must (ext/twostep).
  const twoStep = useQuery({ queryKey: ['two-step-team'], queryFn: () => apiGet('/two-step/team'), enabled: isManager });
  const twoStepOf = new Map((twoStep.data?.members || []).map((x) => [x.id, x]));
  const twoStepChanged = () => queryClient.invalidateQueries({ queryKey: ['two-step-team'] });
  // Who signs in with Google (ext/google); nothing when it isn't set up.
  const googleTeam = useQuery({ queryKey: ['google-members'], queryFn: () => apiGet('/google/members'), enabled: isManager });
  const googleOf = new Map((Array.isArray(googleTeam.data) ? googleTeam.data : []).map((x) => [x.user_id, x]));
  const googleChanged = () => queryClient.invalidateQueries({ queryKey: ['google-members'] });
  // Password links (ext/passwords): offered unless this is the public demo
  // or the campaign has no address to build one from (BASE_PUBLIC_URL);
  // not for someone in another campaign here too.
  const pwLinks = useQuery({ queryKey: ['password-links'], queryFn: () => apiGet('/password-links'), enabled: isManager });
  const pwElsewhere = new Set(pwLinks.data?.elsewhere || []);
  // Never for base.win support, and never while in as it (ext/operator).
  const pwLinkFor = (m) => Boolean(pwLinks.data?.on && pwLinks.data?.address) && m.id !== me.user.id && m.role !== 'manager'
    && !pwElsewhere.has(m.id) && !m.support && !me.operator;
  // Is email connected? (Same read Today and Shifts use; only that, so the
  // strip never says this screen is from Today's kept copy.)
  const brief = useQuery({ queryKey: ['brief'], queryFn: () => apiGet('/brief'), enabled: isManager, staleTime: Infinity, meta: { side: true } });
  // Which actions this login may run — "Cancel" waits for the server.
  const allowed = useQuery({ queryKey: ['actions'], queryFn: () => apiGet('/actions'), enabled: isManager, staleTime: Infinity });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('volunteer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // { email, joinUrl, emailStatus } — or the first manager's invite base.win
  // support just made from the control centre (pages/Enter.jsx), once.
  const [sent, setSent] = useState(readOpsInvite);
  useEffect(() => { forgetOpsInvite(); }, []);
  const online = useOnline();

  if (!isManager) return <Navigate to="/" replace />;

  const emailOn = brief.data?.providers?.email === true;
  const canCancel = (allowed.data?.actions ?? []).includes(CANCEL_INVITE);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['team'] });
  // A link replaced or cancelled below must not stay up here as "Send … this link".
  const linkGone = (gone) => setSent((cur) => (
    cur && cur.email.toLowerCase() === String(gone).toLowerCase() ? null : cur));

  const members = team.data?.members || [];
  // Newest first; a re-sent invite replaces the older row for that email.
  const invitesByEmail = new Map();
  for (const i of team.data?.invites || []) {
    const key = String(i.email).toLowerCase();
    const cur = invitesByEmail.get(key);
    if (cur) cur.ids.push(i.id);
    else invitesByEmail.set(key, { inv: i, ids: [i.id] });
  }
  const invites = [...invitesByEmail.values()];

  const invite = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setSent(null);
    // Already invited? The new link replaces the old one (the server expires it).
    const replaced = invitesByEmail.has(email.trim().toLowerCase());
    try {
      const r = await action('member.invite', { email: email.trim(), role });
      setSent({ email: r.invite.email, role: r.invite.role, joinUrl: r.joinUrl, emailStatus: r.email, replaced });
      setEmail('');
      refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const setMemberRole = async (userId, next) => {
    setError(null);
    try {
      await action('member.setRole', { user_id: userId, role: next });
      refresh();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="ot-page">
      {!embedded && <div className="ot-top"><h1>{tt('team.title')}</h1></div>}

      <form className="ot-invite" onSubmit={invite}>
        <label htmlFor="team-email" className="ot-sr">{tt('team.email')}</label>
        <input id="team-email" className="input ot-invite__email" type="email" required maxLength={320}
          autoCapitalize="off" spellCheck={false} placeholder={tt('team.email')}
          value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="team-role" className="ot-sr">{tt('team.role')}</label>
        <select id="team-role" className="input ot-role" value={role} onChange={(e) => setRole(e.target.value)}>
          {ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
        </select>
        <button type="submit" className="btn btn-primary ot-btn-tap" disabled={busy || !online}>
          {busy ? tt('team.inviting') : emailOn ? tt('team.sendInvite') : tt('team.getLink')}
        </button>
      </form>
      {!online && <NeedsSignalLine>{tt('team.needSignal')}</NeedsSignalLine>}
      {error && <p className="error">{error}</p>}
      {sent?.joinUrl && <JoinLink sent={sent} testId="join-url" />}
      {sent?.done && <p className="muted" role="status">{tt('team.already', { email: sent.email })}</p>}
      {sent?.error && <p className="error" role="alert">{tt('team.inviteFail', { email: sent.email, error: sent.error })}</p>}

      {/* Not loaded (no signal): say so, never "Members 0". */}
      {!team.data ? (
        noSignal(team) ? <NoSignal /> : team.isError ? <p className="error">{team.error.message}</p> : <p className="muted">{tt('team.loading')}</p>
      ) : (
      <>
      <h2 className="ot-sec-h">{tt('team.members')} <span className="ot-count">{members.length}</span></h2>
      <ul className="ot-list">
        {members.map((m) => (
          <MemberRow key={m.id} m={m} isMe={m.id === me.user.id} online={online} onRole={setMemberRole} onChanged={refresh}
            twoStep={twoStepOf.get(m.id) || null} onTwoStep={twoStepChanged}
            google={googleOf.get(m.id) || null} onGoogle={googleChanged} pwLink={pwLinkFor(m)} />
        ))}
      </ul>
      {pwLinks.data?.on && pwLinks.data?.address === false && (
        <p className="muted">{tt('team.pwNeedsAddress')}</p>
      )}

      {invites.length > 0 && (
        <>
          <h2 className="ot-sec-h">{tt('team.invited')} <span className="ot-count">{invites.length}</span></h2>
          <ul className="ot-list">
            {invites.map(({ inv, ids }) => (
              <InvitedRow key={String(inv.email).toLowerCase()} inv={inv} ids={ids} canCancel={canCancel}
                onChanged={refresh} onLinkGone={linkGone} online={online} />
            ))}
          </ul>
        </>
      )}
      </>
      )}

      <TwoStepRequirement data={twoStep.data} online={online} onChanged={twoStepChanged} />
      <SupportVisits me={me} online={online} />
      <DeletePeopleSwitch me={me} />
      <EventsSwitch me={me} />
      <RolesHelp />
    </div>
  );
}
