// Ladders — the words and small pieces every ladder screen shares: what a
// trigger, a goal and a step are called, where a person is on a ladder
// ("Waiting until Fri, Oct 24", "Waiting — email isn't connected", "Waiting
// for texting hours", "Reached the goal"), the trigger and goal pickers,
// the engagement chip, and the profile's Ladders section. Desk only: the
// server refuses volunteers every ladder read.
import { useState } from 'react';
import { Link, useLocation, useOutletContext } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, action } from '../api.js';
import { HOOK_STEP, UNKNOWN_STEP, hookLogLine, hookRowNote } from './LaddersWords.js';
import { hasFeature } from '../brand.js';
import { eventsOn, t as et } from '../events-words.js';
import { t as wt } from '../ladders-words.js';
import '../pages/ladders.css';

// What starts a ladder, grouped as the picker shows them (server:
// ext/ladders/shape.js TRIGGERS). ref: what the second picker names — a tag
// (typed), what was done on the website (required), a survey (optional).
// Lists hold keys; `label` and `group` read their words when asked, so they
// follow the member's language.
const trig = (kind, key, group, more = {}) => ({ kind, group, ...more, get label() { return wt(key); } });
const evTrig = (kind, key) => ({ kind, group: 'events', events: true, get label() { return et(key); } });
export const TRIGGERS = [
  trig('web', 'ladders.bits.trig.web', 'site', { ref: 'web' }),
  trig('newsletter', 'ladders.bits.trig.newsletter', 'people'),
  trig('tag', 'ladders.bits.trig.tag', 'people', { ref: 'tag' }),
  trig('rating', 'ladders.bits.trig.rating', 'people'),
  trig('survey', 'ladders.bits.trig.survey', 'people', { ref: 'survey' }),
  trig('shift_booked', 'ladders.bits.trig.shiftBooked', 'shifts'),
  trig('shift_attended', 'ladders.bits.trig.shiftAttended', 'shifts'),
  trig('shift_no_show', 'ladders.bits.trig.shiftNoShow', 'shifts'),
  trig('donation', 'ladders.bits.trig.donation', 'money'),
  trig('gift', 'ladders.bits.trig.gift', 'money'),
  trig('member', 'ladders.bits.trig.member', 'money'),
  evTrig('event_registered', 'events.ladder.registered'),
  evTrig('event_attended', 'events.ladder.attended'),
  evTrig('event_no_show', 'events.ladder.noShow'),
  evTrig('event_bought', 'events.paid.ladderBought'),
];
const TRIGGER_GROUPS = [...new Set(TRIGGERS.map((t) => t.group))];
// A membership starts or ends a ladder only for a campaign that has one (its
// sign-in says so; the server refuses it for the rest). A ladder that already
// holds it keeps its choice on screen.
const useMembership = () => hasFeature(useOutletContext()?.me, 'membership');
const offered = (list, membership, held, events = false) => list.filter((x) => (x.kind !== 'member' || membership || held === 'member')
  && (!x.events || events || held === x.kind));
const groupWord = (g, membership) => (g === 'events' ? et('events.nav') : g === 'money' ? wt(membership ? 'ladders.bits.group.moneyMembers' : 'ladders.bits.group.money') : wt(`ladders.bits.group.${g}`));
export const triggerLabel = (kind) => TRIGGERS.find((t) => t.kind === kind)?.label || kind;
// "Got a tag · host", "Did something on the website · Signed: SkyTrain to Langley".
const LANG_WORDS = { en: 'English', pa: 'ਪੰਜਾਬੀ', 'zh-Hans': '简体', 'zh-Hant': '繁體' };
export const triggerLine = (t) => {
  if (!t) return '';
  // The app's own words for a kind it knows (they follow the language); the
  // server's label only for a kind this page doesn't know yet.
  const label = TRIGGERS.find((x) => x.kind === t.kind)?.label || t.label || t.kind;
  const line = t.what ? `${label} · ${t.what}` : label;
  return t.lang && LANG_WORDS[t.lang] ? wt('ladders.bits.inLanguage', { line, language: LANG_WORDS[t.lang] }) : line;
};

// A goal: they come off the ladder as soon as they do it (shape.js GOALS).
const goal = (kind, name) => ({ kind, get label() { return wt(`ladders.bits.goal.${name}`); }, get until() { return wt(`ladders.bits.until.${name}`); } });
export const GOALS = [goal('shift_attended', 'shiftAttended'), goal('gift', 'gift'), goal('member', 'member'), goal('voted', 'voted')];
export const goalOf = (kind) => GOALS.find((g) => g.kind === kind) || null;
export const goalHint = () => wt('ladders.bits.goalHint');

const step = (kind, more) => ({ kind, ...(more ? { more: true } : {}), get label() { return kind === 'webhook' ? HOOK_STEP : wt(`ladders.bits.step.${kind}`); } });
export const STEP_KINDS = [step('wait'), step('email'), step('text'), step('tag'), step('followup'), step('webhook', true), step('untag', true), step('stop', true)];
export const otherSteps = () => wt('ladders.bits.otherSteps');
const STEP_KEYS = { wait: 'wait', email: 'email', text: 'text', tag: 'tag', untag: 'untagWord', followup: 'followup', stop: 'stop' };
// A step's one word ("Email"); nothing for a kind this page doesn't know.
const stepWord = (kind) => (kind === 'webhook' ? HOOK_STEP : STEP_KEYS[kind] ? wt(`ladders.bits.step.${STEP_KEYS[kind]}`) : '');

export { plural, stepLine } from './LaddersWords.js';

export const fmtWhen = (ts) => new Date(ts).toLocaleString('en-CA', {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});

const REASON = {
  no_email: 'noEmail', unsubscribed: 'unsubscribed', do_not_contact: 'doNotContact', do_not_email: 'doNotEmail',
  no_consent: 'noConsent', suppressed: 'suppressed', no_phone: 'noPhone', bad_number: 'badNumber', do_not_text: 'doNotText',
  opted_out: 'optedOut', asked_to_stop: 'askedToStop', no_text_consent: 'noTextConsent', in_conversation: 'inConversation',
  blocked: 'blocked',
};
const reasonWord = (r) => (REASON[r] ? wt(`ladders.bits.reason.${REASON[r]}`) : r);
const END = { finished: 'finished', stopped: 'stopped', taken_off: 'takenOff', person_removed: 'finished', goal: 'goal' };
const endWord = (r) => wt(`ladders.bits.end.${END[r] || 'finished'}`);

// Where a person is on a ladder, in one line.
export const whereLine = (run, emailConfigured, textConfigured) => {
  if (!run) return '';
  if (run.status === 'done') {
    const end = endWord(run.last?.kind === 'end' ? run.last.result : 'finished');
    const skip = (run.skipped || []).find((s) => s.kind === 'email' || s.kind === 'text');
    if (skip) return wt(skip.kind === 'email' ? 'ladders.bits.where.emailSkipped' : 'ladders.bits.where.textSkipped', { end, reason: reasonWord(skip.reason) });
    const missed = hookRowNote(run.log);
    return missed ? `${end} · ${missed}` : end;
  }
  if (run.status === 'paused') return wt('ladders.bits.where.paused', { step: run.step + 1, steps: run.steps });
  if (run.wait === 'email') return wt(emailConfigured ? 'ladders.bits.where.emailSoon' : 'ladders.bits.where.emailWaits');
  if (run.wait === 'text') return wt(textConfigured ? 'ladders.bits.where.textSoon' : 'ladders.bits.where.textWaits');
  if (run.wait === 'quiet' && run.stepKind === 'webhook') return wt('ladders.bits.where.hookQuiet');
  if (run.wait === 'quiet') return run.next_at ? wt('ladders.bits.where.quietUntil', { when: fmtWhen(run.next_at) }) : wt('ladders.bits.where.quiet');
  if (run.wait === 'retry') return wt(run.stepKind === 'webhook' ? 'ladders.bits.where.hookRetry' : 'ladders.bits.where.emailRetry');
  if (run.wait === 'sending') return wt(run.stepKind === 'text' ? 'ladders.bits.where.sendingText' : run.stepKind === 'webhook' ? 'ladders.bits.where.sendingHook' : 'ladders.bits.where.sendingEmail');
  if (run.wait === 'time' && run.next_at) return wt('ladders.bits.where.until', { when: fmtWhen(run.next_at) });
  const at = { step: Math.min(run.step + 1, run.steps), steps: run.steps };
  return stepWord(run.stepKind) ? wt('ladders.bits.where.stepKind', { ...at, kind: stepWord(run.stepKind) }) : wt('ladders.bits.where.step', at);
};

export const countsLine = (l) => {
  const line = wt(l.active ? 'ladders.bits.counts.active' : 'ladders.bits.counts.paused', { count: l.inProgress, finished: l.finished });
  return l.reached ? wt('ladders.bits.counts.reached', { line, count: l.reached }) : line;
};

// One line of a person's log on a ladder.
export const logLine = (e) => {
  const what = stepWord(e.kind);
  if (e.kind === 'end') return endWord(e.result);
  if (!what) return UNKNOWN_STEP;
  if (e.kind === 'wait') return e.until ? wt('ladders.bits.log.waitedUntil', { when: fmtWhen(e.until) }) : what;
  if (e.kind === 'webhook') return hookLogLine(e);
  if (e.result === 'skipped') return wt('ladders.bits.log.skipped', { step: what, reason: reasonWord(e.reason) });
  if (e.kind === 'email') {
    if (e.result === 'sent') return wt('ladders.bits.log.emailSent');
    if (e.result === 'sending') return wt('ladders.bits.where.sendingEmail');
    if (e.result === 'unsure') return wt('ladders.bits.log.emailUnsure');
    if (e.result === 'waiting') return wt('ladders.bits.log.emailWaiting');
    if (e.result === 'failed') return wt(e.reason === 'gave_up' ? 'ladders.bits.log.emailFailed' : 'ladders.bits.where.emailRetry');
  }
  if (e.kind === 'text') {
    if (e.result === 'sent') return wt('ladders.bits.log.textSent');
    if (e.result === 'sending') return wt('ladders.bits.where.sendingText');
    if (e.result === 'unsure') return wt('ladders.bits.log.textUnsure');
    if (e.result === 'waiting') return wt(e.reason === 'quiet_hours' ? 'ladders.bits.log.textQuiet' : 'ladders.bits.log.textWaiting');
    if (e.result === 'failed') return wt('ladders.bits.log.textFailed');
  }
  if (e.kind === 'tag' || e.kind === 'untag') return `${what} · ${e.tag}`;
  if (e.kind === 'followup') return wt('ladders.bits.log.followupAdded');
  return what;
};

export const CONNECT_TO = '/outreach/connect?connect=1';

// "← Ladders", or back to the screen that opened this one when it said who
// it is (router state, as Results does): Today's "2 follow-ups" → "← Today".
export function LadBack() {
  const from = useLocation().state?.from;
  return from?.to
    ? <Link className="ops-back" to={from.to}>{wt('ladders.bits.backTo', { label: from.label || wt('ladders.bits.back') })}</Link>
    : <Link className="ops-back" to="/ladders">{wt('ladders.bits.backTo', { label: wt('ladders.list.title') })}</Link>;
}

// ── Starts when: the trigger, and which tag / what on the website / survey ──
// The website's choices: what kind of thing, then each petition or pledge
// ("Signed: SkyTrain to Langley").
export function TriggerPicker({ value, onChange, options, idp, disabled }) {
  const t = TRIGGERS.find((x) => x.kind === value.kind) || TRIGGERS[0];
  const membership = useMembership();
  const events = eventsOn(useOutletContext()?.me);
  const triggers = offered(TRIGGERS, membership, value.kind, events);
  const tags = options?.tags ?? [];
  const web = options?.web ?? [];
  const surveys = options?.surveys ?? [];
  const kinds = web.filter((o) => !o.value.startsWith('campaign:'));
  const campaigns = web.filter((o) => o.value.startsWith('campaign:'));
  return (
    <>
      <div className="field">
        <label htmlFor={`${idp}-kind`}>{wt('ladders.edit.startsWhen')}</label>
        <select id={`${idp}-kind`} className="input lad-select" value={t.kind} disabled={disabled}
          onChange={(e) => onChange({ kind: e.target.value, ref: '' })}>
          {TRIGGER_GROUPS.filter((g) => triggers.some((x) => x.group === g)).map((g) => (
            <optgroup key={g} label={groupWord(g, membership)}>
              {triggers.filter((x) => x.group === g).map((x) => <option key={x.kind} value={x.kind}>{x.label}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      {t.ref === 'tag' && (
        <div className="field">
          <label htmlFor={`${idp}-ref`}>{wt('ladders.bits.whichTag')}</label>
          <input id={`${idp}-ref`} className="input lad-input" list={`${idp}-tags`} required maxLength={40}
            autoComplete="off" placeholder={wt('ladders.bits.tagExample')} value={value.ref || ''} disabled={disabled}
            onChange={(e) => onChange({ ...value, ref: e.target.value })} />
          <datalist id={`${idp}-tags`}>{tags.map((x) => <option key={x} value={x} />)}</datalist>
        </div>
      )}
      {t.ref === 'web' && (
        <div className="field">
          <label htmlFor={`${idp}-ref`}>{wt('ladders.bits.whatTheyDid')}</label>
          <select id={`${idp}-ref`} className="input lad-select" value={value.ref || ''} disabled={disabled}
            onChange={(e) => onChange({ ...value, ref: e.target.value })}>
            <option value="" disabled>{wt('ladders.bits.pickOne')}</option>
            {kinds.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            {campaigns.length > 0 && (
              <optgroup label={wt('ladders.bits.onePetition')}>
                {campaigns.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </optgroup>
            )}
          </select>
        </div>
      )}
      {t.ref === 'survey' && (
        <div className="field">
          <label htmlFor={`${idp}-ref`}>{wt('ladders.bits.whichSurvey')}</label>
          <select id={`${idp}-ref`} className="input lad-select" value={value.ref || ''} disabled={disabled}
            onChange={(e) => onChange({ ...value, ref: e.target.value })}>
            <option value="">{wt('ladders.bits.anySurvey')}</option>
            {surveys.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      )}
    </>
  );
}

// What a trigger still needs before it can be saved, or null.
export const triggerMissing = (t) => {
  if (t.kind === 'tag' && !String(t.ref || '').trim()) return wt('ladders.bits.needTag');
  if (t.kind === 'web' && !t.ref) return wt('ladders.bits.needWeb');
  return null;
};

// ── The goal: none, or what takes them off ──
export function GoalPicker({ value, onChange, idp, disabled }) {
  const goals = offered(GOALS, useMembership(), value);
  return (
    <div className="field">
      <label htmlFor={`${idp}-goal`}>{wt('ladders.edit.goal')}</label>
      <select id={`${idp}-goal`} className="input lad-select" value={value || ''} disabled={disabled}
        aria-describedby={`${idp}-goal-hint`} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{wt('ladders.edit.noGoal')}</option>
        {goals.map((g) => <option key={g.kind} value={g.kind}>{g.label}</option>)}
      </select>
      <p className="lad-hint" id={`${idp}-goal-hint`}>{goalHint()}</p>
    </div>
  );
}

// ── Engagement ──
export const levelHint = () => wt('ladders.bits.levelHint');
export function EngagementChip({ level }) {
  if (!level) return null;
  return (
    <span className="chip lad-level" data-level={level.code} title={wt('ladders.bits.levelOf', { step: level.step, of: level.of, hint: levelHint() })}>
      {level.label}
    </span>
  );
}

// ── The person profile (desk) ──
export const usePersonLadders = (id, desk) => useQuery({
  queryKey: ['person', id, 'ladders'],
  queryFn: () => apiGet(`/persons/${id}/ladders`),
  enabled: Boolean(desk && id),
});

export function PersonLadders({ data, name }) {
  const location = useLocation();
  // A ladder opened from here comes back here ("← Ana Souza").
  const from = { to: `${location.pathname}${location.search}`, label: name || wt('ladders.bits.back') };
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const runs = data?.runs ?? [];
  const followups = data?.followups ?? [];
  const done = async (f) => {
    setBusy(true);
    setError(null);
    try {
      await action('ladder.followupDone', { id: f.id });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['person'] }),
        queryClient.invalidateQueries({ queryKey: ['ladders'] }),
      ]);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {followups.length > 0 && (
        <ul className="list-plain lad-pf-fu">
          {followups.map((f) => (
            <li key={f.id}>
              <span>{f.text}{f.assigned_name && <span className="lad-where"> · {wt('ladders.fu.hasIt', { name: f.assigned_name })}</span>}</span>
              <button type="button" className="btn ops-tap lad-done-btn" disabled={busy} onClick={() => done(f)}>{wt('ladders.fu.done')}</button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {runs.length === 0 ? <p className="pf-empty">{wt('ladders.bits.onNone')}</p> : (
        <ul className="list-plain lad-pf-runs">
          {runs.map((r) => (
            <li key={r.id}>
              <Link to={`/ladders/${r.ladder.id}`} state={{ from }}>{r.ladder.name}</Link>
              <span className="lad-where">{r.ladder.active || r.status === 'done' ? whereLine(r, data.emailConfigured, data.textConfigured) : wt('ladders.bits.ladderOff')}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
