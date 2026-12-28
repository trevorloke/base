// Outreach — two modules, one job each.
//   email    (like Mailchimp) Write an email — to the newsletter's
//            subscribers or to any list (a saved filter or hand-picked) —
//            with two subject lines to test, a test send, files; then what
//            went out: waiting, testing, the last send, opens and clicks.
//            More: past sends, the subscribers (add, remove), automations.
//   texting  (like CallHub) Write a text to a list; the Inbox of replies;
//            phone banks and Calls; texting settings (quiet hours).
// The header holds the module's one yellow action. Older addresses still
// work: /outreach/newsletter and /eblast open Email; /press opens Media; /texts opens
// Texting; /outreach/connect is where email and texting stand (and the
// campaign's website address), linked from the screens that need them.
// An open compose form is ?new=1. Every write invalidates and confirms.
import { useEffect, useId, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiGet, action } from '../api.js';
import {
  AB_MIN, AbFields, OpensNote, SendStats, TestingList, abAsk, abPlan, abPlanLine, abState, hasLinks,
  useBlastStat, useBlastStats,
} from '../components/AbTests.jsx';
import { DeliveryStats } from '../components/MailDelivery.jsx';
import LaddersLink from '../components/LaddersLink.jsx';
import { useTextingStatus } from '../components/TextingStatus.js';
import { NeedsSignal, useOnline } from '../components/NoSignal.jsx';
import { useDriveAttach } from '../components/DriveAttach.jsx';
import { loading, Unavailable, fmt, useListCounts, useListNames } from '../components/AudienceBits.jsx';
import { MarkdownField, toDataUrl, uploadImage } from '../components/MarkdownField.jsx';
import SharingTab from './SharingTab.jsx';
import SenderPick, { fromChoices, useSenders } from '../components/SenderPick.jsx';
import {
  FootBlock, SaveAsTemplate, StartFrom, TemplatesRow, TemplatesScreen, loadTemplate, useOf, useTemplates,
} from '../components/EmailTemplates.jsx';
import { EMAIL_FILLS, NO_ADDRESS, placeholders, toCodes, toWords } from '@base-win/shared/email/words';
import { emailProblem, stillToFill } from '@base-win/shared/email/check';
import { useSendScope } from '../components/SendScope.js';
import { AUTHORIZED_KEY, AuthorizedBanner, authLine, needsAsk, useAuthorized } from '../components/Authorized.jsx';
import './outreach.css';
import { BRAND } from '../brand.js';
import { t as wt } from '../outreach-words.js';

const TABS = [
  { key: 'email',   get label() { return wt('outreach.tab.email'); } },
  { key: 'texting', get label() { return wt('outreach.tab.texting'); } },
  { key: 'sharing', get label() { return wt('outreach.tab.sharing'); } },
];
// The one yellow button in the header, per module.
const PRIMARY = {
  get email() { return wt('outreach.primary.email'); },
  get texting() { return wt('outreach.primary.texting'); },
  get sharing() { return wt('outreach.primary.sharing'); },
};
// Older addresses → the module that has them now.
const MOVED = { newsletter: 'email', eblast: 'email', press: '/media', texts: 'texting' };
// The email kinds a send can be (press releases sent before stay in the record).
const EMAIL_KINDS = ['newsletter', 'eblast', 'press'];
const kindIs = (k, want) => (Array.isArray(want) ? want.includes(k) : k === want);
const DESK_ROLES = ['manager', 'treasurer', 'staff'];
// Volunteers get 403 on /api/subscriptions, /api/blasts and signature lists,
// so they only see the tabs whose reads they're allowed.
const VOLUNTEER_TABS = new Set([]);

// Tab icons (24×24, stroke = currentColor), same hand as the phone tab bar.
const TAB_ICONS = {
  email: <><rect x="3.5" y="5.5" width="17" height="13" rx="1.5" /><path d="m4 7 8 6 8-6" /></>,
  texting: <><path d="M4 5.5h16v10H9l-4 3.5z" /><path d="M8 9h8M8 12h5" /></>,
  sharing: <><circle cx="17" cy="6" r="2.5" /><circle cx="7" cy="12" r="2.5" /><circle cx="17" cy="18" r="2.5" /><path d="m9.2 10.8 5.6-3.4M9.2 13.2l5.6 3.4" /></>,
  newsletter: <><rect x="3.5" y="5.5" width="17" height="13" rx="1.5" /><path d="m4 7 8 6 8-6" /></>,
  eblast: <><rect x="3.5" y="5.5" width="17" height="13" rx="1.5" /><path d="m4 7 8 6 8-6" /><path d="M7 15.5h4" /></>,
  texts: <><path d="M4 5.5h16v10H9l-4 3.5z" /><path d="M8 9h8M8 12h5" /></>,
  press: <><path d="M4 5.5h12v13H6a2 2 0 0 1-2-2z" /><path d="M16 9h3.5v7.5a2 2 0 0 1-2 2H16" /><path d="M7 9h6M7 12h6M7 15h4" /></>,
  connect: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.6 3.6 5.4 3.6 8.5s-1.2 5.9-3.6 8.5c-2.4-2.6-3.6-5.4-3.6-8.5S9.6 6.1 12 3.5z" /></>,
};
const TabIcon = ({ name }) => (
  <svg className="ot-tab-svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {TAB_ICONS[name]}
  </svg>
);

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────
const origin = () => (typeof window !== 'undefined' ? window.location.origin : '');
const plural = (n, one, many) => (n === 1 ? one : many);

export const fmtWhen = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString('en-CA', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const fmtDay = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
};

const slugify = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');

// Lighter normalizer for hand-typed slugs: keeps a trailing dash while typing.
const slugInput = (v) =>
  String(v || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').slice(0, 60);

// Where a subscriber came from, in plain words.
const sourceLabel = (s) => {
  if (!s) return null;
  if (s === 'signup-page') return wt('outreach.source.signupPage');
  return s.replace(/[-_:]+/g, ' ');
};
const KINDS = ['newsletter', 'press', 'eblast', 'text'];
const kindLabel = (kind) => (KINDS.includes(kind) ? wt(`outreach.kind.${kind}`) : kind);
// The texting rules a blast follows (server: ext/texting/rules.js).
const TEXT_MAX = 1000;
const TEXT_FOOTER = 'Reply STOP to opt out';
// Kept in state where a past email couldn't be read for want of signal; said through t().
const NEEDS_SIGNAL = 'Needs signal';
// Files with a send (server: ext/abtests/attach.js — the same limits).
const ATTACH_MAX = 5 * 1024 * 1024;
const ATTACH_COUNT = 5;
const ATTACH_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.gif,.docx,.pptx,.xlsx,.txt,.csv,.ics';
const fmtBytes = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// A picture in a message (blast.picture, or media.picture on the Media tab),
// so every mail app can fetch it from /media/<id>.
const uploadMessagePicture = (file, name = 'blast.picture') => uploadImage(file, name);
// Run an action with busy/error state; `onDone` gets the result.
export function useAction(onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (name, input) => {
    setBusy(true);
    setError(null);
    try {
      const res = await action(name, input);
      await onDone?.(res, name, input);
      return res;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, clearError: () => setError(null) };
}

// One toast at a time, auto-dismisses.
export function useToast() {
  const [msg, setMsg] = useState(null);
  const timer = useRef(null);
  const show = (text, ms = 3500) => {
    clearTimeout(timer.current);
    setMsg(text);
    timer.current = setTimeout(() => setMsg(null), ms);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return { msg, show, clear: () => { clearTimeout(timer.current); setMsg(null); } };
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function CopyButton({ text, label = 'Copy', what, onCopied, className = '' }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const go = async () => {
    const ok = await copyText(text);
    if (!ok) { onCopied?.(false); return; }
    setCopied(true);
    onCopied?.(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button
      type="button"
      className={`btn ot-copy ot-btn-tap ${className}`.trim()}
      data-copied={copied ? 'true' : 'false'}
      aria-label={what ? `${label} ${what}` : undefined}
      aria-live="polite"
      onClick={go}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

// "More" — a quiet toggle; what it reveals is only rendered when open.
export function More({ label = 'More', defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="ot-more-wrap">
      <button type="button" className="ot-more disclose" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        {label}
      </button>
      {open && <div id={id} className="ot-more-body">{children}</div>}
    </div>
  );
}

// A big number with a short label: "5 subscribers" — or, while its read is
// on its way or failed (q), "Loading…" or "Unavailable — Try again": never a
// 0 that isn't one.
// `word`: the label already in the reader's language (its plural picked by the caller).
export function Big({ n, one, many, word, q = null }) {
  if (n == null) {
    return <p className="ot-big"><span className="lbl" role="status">{q?.isError ? <Unavailable onRetry={() => q.refetch()} /> : loading()}</span></p>;
  }
  return (
    <p className="ot-big">
      <span className="n">{fmt(n)}</span>
      <span className="lbl">{word ?? plural(n, one, many)}</span>
    </p>
  );
}

// A public page as a row: its name (opens it) and a Copy button.

export function StatusChip({ status, label }) {
  const cls = status === 'sent' || status === 'subscribed' || status === 'active' ? 'chip chip-ok'
    : status === 'queued' ? 'chip ot-chip-queued'
    : status === 'failed' ? 'chip chip-danger'
    : 'chip ot-chip-ghost';
  return <span className={cls}>{label || status}</span>;
}

// ── What happened to a send, counted per recipient ──
// GET /api/blasts rows carry sent_count, failed_count and queued_count
// ('queued': saved while email wasn't connected — for a newsletter only the
// addresses still subscribed, the ones Send now would email). blast.send and
// blast.resend answer { blast, counts: { total, sent, failed, queued } }.
// An older server has neither, so the status says what it can: everyone
// sent → 'sent'; everyone failed → 'failed'; 'queued' with the no-provider
// note → nothing went out; any other 'queued' → partly sent (how many is
// unknown). Nothing saved sends by itself: once email is connected a person
// sends it — "Send now" for a saved one, "Try again" for the ones that
// failed (blast.resend retries both, never a 'sent' one). A send with a big
// list goes on in the background after the tap: going_count (counts.going)
// are on their way — "Sending · 40 of 340" — never "not sent", never tried
// again, and the list is read again every 2 s until they've gone.
const noProviderNote = (note) => /no (email|SMS) provider/i.test(note || '');
// What a send goes by: texts by texting, everything else by email.
const wayOf = (b) => (b?.kind === 'text' ? 'texting' : 'email');
const wayWord = (b) => wt(`outreach.way.${wayOf(b)}`);
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const countsOf = (b) => {
  if (!b) return null;
  // sending: no answer on record for these (the email service never
  // answered, or the server stopped mid-send) — not sure they went.
  if (b.counts) {
    return {
      total: num(b.counts.total) ?? 0, sent: num(b.counts.sent) ?? 0,
      failed: num(b.counts.failed) ?? 0, queued: num(b.counts.queued) ?? 0, sending: num(b.counts.sending) ?? 0,
      going: num(b.counts.going) ?? 0,
    };
  }
  const total = num(b.audience_count) ?? 0;
  if (num(b.sent_count) != null) {
    return {
      total, sent: num(b.sent_count), failed: num(b.failed_count) ?? 0, queued: num(b.queued_count) ?? 0,
      sending: num(b.sending_count) ?? 0, retry: num(b.retry_count), going: num(b.going_count) ?? 0,
      // Of the ones a retry would reach: how many may get a second copy (a
      // sender that can't drop a repeat — server/ext/abtests send.js).
      repeat: num(b.repeat_count) ?? 0,
    };
  }
  if (b.status === 'sent') return { total, sent: total, failed: 0, queued: 0 };
  if (b.status === 'failed') return { total, sent: 0, failed: total, queued: 0 };
  if (b.status === 'queued' && noProviderNote(b.provider_note)) return { total, sent: 0, failed: 0, queued: total };
  return { total, sent: null, failed: null, queued: 0 };
};
// Saved, and never went out: it waits on the first look under "Not sent".
const isWaiting = (b) => {
  const c = countsOf(b);
  return b?.status !== 'sent' && c.sent === 0 && c.failed === 0 && !c.sending && !c.going && c.queued > 0;
};
// The send list, read again every 2 s while a send is on its way (and the
// open/click stats once it has gone, so they match).
// The Media tab reads its own list (components/SendScope.js).
export const useBlastList = () => {
  const qc = useQueryClient();
  const scope = useSendScope();
  const anyGoing = (d) => (scope.rows(d) || []).some((b) => Number(b.going_count) > 0);
  return useQuery({
    queryKey: scope.listKey,
    queryFn: async () => {
      const prev = qc.getQueryData(scope.listKey);
      const next = await apiGet(scope.listPath);
      if (anyGoing(prev) && !anyGoing(next)) qc.invalidateQueries({ queryKey: scope.statsKey });
      return next;
    },
    refetchInterval: (q) => (anyGoing(q.state.data) ? 2000 : false),
  });
};
// Who a retry would reach: the failed ones (and any still saved) — for a
// newsletter the server leaves out anyone who unsubscribed since, and any
// address that bounced or reported spam since (retry_count; it also counts
// the not-sure ones once the server offers them).
const retryCount = (c) => (c && c.sent != null ? (c.retry ?? c.failed + c.queued) : 0);
// Trying again may send some a second copy: said beside the button and
// again where the person says yes.
const repeatWords = (c) => (c?.repeat > 0 ? wt('outreach.repeat', { n: c.repeat, count: c.repeat }) : null);
// What isn't settled, in a few words: "1 failed · 2 not sent · 1 not sure".
const restWords = (c) => [
  c.failed ? wt('outreach.rest.failed', { count: c.failed }) : null, c.queued ? wt('outreach.rest.queued', { count: c.queued }) : null, c.sending ? wt('outreach.rest.sending', { count: c.sending }) : null,
].filter(Boolean).join(' · ');
// A/B: the rest a test holds for its winner, or that its winner is sending
// now — neither is "not sent", and neither is tried again.
const heldOf = (ab, fallback = 0) => (ab?.status === 'testing' ? (ab.rest?.held ?? fallback) : (ab?.rest?.going || 0));
// Why some didn't go out, in plain words — never the provider's raw reply.
const plainReason = (note) => {
  const said = String(note || '');
  if (/no SMS provider/i.test(said)) return wt('outreach.why.noTexting');
  if (noProviderNote(said)) return wt('outreach.why.noEmail');
  if (/quiet hours/i.test(said)) return said;
  if (/unsubscribed|no one left/i.test(said)) return wt('outreach.why.noOneLeft');
  const code = Number((/provider (\d{3})/i.exec(said) || [])[1]) || 0;
  if (code === 429) return wt('outreach.why.busy');
  if (code === 401 || code === 403) return wt('outreach.why.refused');
  if (code >= 500) return wt('outreach.why.down');
  if (code >= 400) return wt('outreach.why.turnedDown');
  return wt('outreach.why.unreachable');
};
const nounFor = (kind, n) => wt(`outreach.noun.${KINDS.includes(kind) ? kind : 'other'}`, { n });
const audienceWords = (kind, n) => wt('outreach.who', { count: n, noun: nounFor(kind, n) });
// Where "Connect" goes: the Links tab, with its More open on Email & texting.
const CONNECT_TO = '/outreach/connect?connect=1';
const ConnectLink = () => <Link className="ot-connect" to={CONNECT_TO}>{wt('outreach.connect')}</Link>;
// A send's result as an object the screen can show: the blast plus its
// counts (and `resent` after a Send now / Try again: { sent, failed, skipped }).
const resultOf = (res) => (res?.blast ? { ...res.blast, counts: res.counts, resent: res.resent } : null);

// "Send to 3 subscribers now? Yes, send · No" — the quiet way to send a saved
// one (Send now) or the ones that failed (Try again). blast.resend sends only
// those, never anyone already sent.
export function ResendButton({ b, n, label, ask, onDone, plainLabel = false }) {
  const queryClient = useQueryClient();
  const scope = useSendScope();
  const [confirming, setConfirming] = useState(false);
  const act = useAction(() => {
    queryClient.invalidateQueries({ queryKey: scope.listKey });
  });
  const online = useOnline();
  const go = async () => {
    const res = await act.run(scope.resend, { id: b.id });
    setConfirming(false);
    if (res) onDone?.(resultOf(res));
  };
  return (
    <>
      {!confirming ? (
        <button type="button" className="btn btn-quiet ot-btn-tap" onClick={() => { setConfirming(true); act.clearError(); }}>
          {plainLabel ? label : `${label} · ${n}`}
        </button>
      ) : (
        <div className="ot-confirm" role="group" aria-label={wt('outreach.resend.aria')}>
          <span>{ask || wt('outreach.resend.ask', { count: <strong key="count">{n}</strong>, noun: nounFor(b.kind, n) })}</span>
          <button type="button" className="btn ot-solid ot-btn-tap" disabled={act.busy || !online} onClick={go}>
            {act.busy ? wt('outreach.resend.sending') : wt('outreach.resend.yes')}
          </button>
          <button type="button" className="btn btn-quiet ot-btn-tap" disabled={act.busy} onClick={() => setConfirming(false)}>{wt('outreach.no')}</button>
          {!online && <NeedsSignal className="ot-confirm-note" />}
        </div>
      )}
      {act.error && <p className="error">{act.error}</p>}
    </>
  );
}

// The one place a send's outcome is said, counted per recipient:
// "Sent to 2 subscribers." · "Sent to 1 of 2 subscribers — 1 failed." ·
// "Failed — 2 subscribers not reached." · "Saved for 2 subscribers — not sent."
export function BlastResult({ blast: answered, emailConfigured, canWrite, onDismiss, onRetried }) {
  const stat = useBlastStat(answered?.id);
  const scope = useSendScope();
  // Still going when the tap answered: the send as the list has it now.
  const list = useBlastList();
  const row = answered && scope.rows(list.data)?.find((b) => b.id === answered.id);
  const blast = row && (num(answered.counts?.going) > 0 || num(row.going_count) > 0)
    ? { ...answered, ...row, counts: null } : answered;
  if (!blast) return null;
  const c = countsOf(blast);
  const who = (n) => audienceWords(blast.kind, n);
  const gone = blast.resent?.skipped || 0;
  // Addresses that bounced or reported spam since the send was saved: left off.
  const stopped = blast.resent?.suppressed || 0;
  let line;
  let tone;
  if (c.total === 0) { line = wt('outreach.result.noOneLeft'); tone = 'failed'; }
  else if (c.sent == null) { line = wt('outreach.result.partly', { who: who(c.total) }); tone = 'queued'; }
  else if (c.sent === c.total) { line = wt('outreach.result.sent', { who: who(c.total) }); tone = 'sent'; }
  else if (c.sent > 0) {
    const rest = restWords(c);
    line = rest ? wt('outreach.result.sentOfRest', { sent: c.sent, who: who(c.total), rest }) : wt('outreach.result.sentOf', { sent: c.sent, who: who(c.total) });
    tone = 'queued';
  } else if (c.failed > 0) { line = wt('outreach.result.failed', { who: who(c.failed) }); tone = 'failed'; }
  else if (c.sending > 0) { line = wt('outreach.result.notSure', { who: who(c.sending) }); tone = 'queued'; }
  else { line = wt('outreach.result.saved', { who: who(c.total) }); tone = 'queued'; }
  // A/B (components/AbTests.jsx): a started test says where it stands; the
  // rest it holds for the winner are not "not sent" and not retried.
  const ab = stat?.ab || blast.ab || null;
  const abNow = abState(ab, stat, c);
  if (abNow) { line = /\.$/.test(abNow.line) ? abNow.line : `${abNow.line}.`; tone = abNow.tone; }
  const held = heldOf(stat?.ab || ab, Math.max(0, c.queued - c.going));
  // On its way (the rest of a big list): how many have gone so far.
  const going = c.going > 0;
  if (going) { line = wt('outreach.result.going', { sent: c.sent, who: who(c.total - (ab?.status === 'testing' ? held : 0)) }); tone = 'queued'; }
  const unsent = c.total > 0 && c.sent === 0 && c.failed === 0 && !c.sending && !going;
  const saved = ab?.status === 'saved';
  const retry = retryCount(c) - held;
  const canRetry = canWrite && emailConfigured === true && !unsent && !going && retry > 0 && !!blast.id;
  return (
    <div className="ot-result" data-status={tone} role="status">
      <div className="ot-result-head">
        <span className="ot-status-dot" data-status={tone} aria-hidden="true" />
        <strong>
          {line}
          {gone > 0 && c.total > 0 && <span className="ot-result-next"> {wt('outreach.result.unsubscribedFirst', { count: gone })}</span>}
          {stopped > 0 && c.total > 0 && <span className="ot-result-next"> {wt('outreach.result.leftOff', { count: stopped })}</span>}
          {unsent && emailConfigured !== true && (
            <span className="ot-result-next"> {wt(saved ? 'outreach.result.connectThenTest' : 'outreach.result.connectThenSend', { link: <Link key="link" to={CONNECT_TO}>{wt('outreach.connectWay', { way: wayWord(blast) })}</Link> })}</span>
          )}
        </strong>
        {onDismiss && <button type="button" className="btn btn-quiet ot-btn-tap" onClick={onDismiss}>{wt('outreach.ok')}</button>}
      </div>
      {ab?.status === 'testing' && !going && <div className="ot-result-why">{wt('outreach.result.abWent', { sent: c.sent, who: who(c.total) })}</div>}
      {saved && <div className="ot-result-why">{abPlanLine(abPlan(c.total, ab.pct), ab.wait_hours)}</div>}
      {c.sending > 0 && !going && <div className="ot-result-why">{wt('outreach.result.dontKnow', { count: c.sending })}</div>}
      {!unsent && !going && (c.failed > 0 || c.sent == null) && c.total > 0 && (
        <div className="ot-result-why">
          {plainReason(blast.provider_note)}
          {emailConfigured === false && <> {wt('outreach.result.connectRetry', { link: <Link key="link" to={CONNECT_TO}>{wt('outreach.connectWay', { way: wayWord(blast) })}</Link> })}</>}
        </div>
      )}
      {canRetry && (
        <div className="ot-result-acts">
          <ResendButton b={blast} n={retry} label={wt('outreach.tryAgain')} onDone={onRetried} />
        </div>
      )}
    </div>
  );
}

// Compose shared by newsletter + press: subject, message, Send. The
// message is Markdown with the editor's toolbar (bold, italic,
// heading, link, list, picture, "Link to…" the campaign's pages) and a
// Preview that is the email's layout; files can go with it (5 at most,
// 5 MB each); "Send me a test" emails the writer a copy first. Sending asks
// once, in one line ("Send to 5 subscribers? Yes, send · No"). The server
// refuses an empty audience, so Send waits until there is someone to send to.
// Whatever happens the send is kept (sent, failed or saved), so the form
// closes and the result is said once under the tabs — a failed one is tried
// again from there, never sent a second time as a new copy.
// On the Media tab (pages/Media.jsx) it sends under Media's own names:
//   actions   { send, test, attach, unattach, picture, attachDrive, linkDrive } (default blast.*)
//   listKey   the list it reads for a lost answer and refreshes after a send
//   extra     merged into the send (Media's To: { to: { kinds } })
//   senderUse 'email' | 'press': the From line (components/SenderPick.jsx)
//   sendLabel the button's word; filesHint the line under Attach a file;
//   confirmFrom the confirm names the address ("… from media@…?")
const BLAST_ACTIONS = {
  send: 'blast.send', test: 'blast.test', attach: 'blast.attach', unattach: 'blast.unattach', picture: 'blast.picture',
  attachDrive: 'blast.attach.drive', linkDrive: 'blast.link.drive',
};
export function ComposeCard({
  kind, slug, audience, audienceCount, audienceNoun, emptyReason, emailConfigured, onSent, onCancel, campaign,
  actions: names, listKey, extra, senderUse, sendLabel, filesHint, confirmFrom = false,
}) {
  const queryClient = useQueryClient();
  const scope = useSendScope();
  const { me } = useOutletContext() || {};
  const [params, setParams] = useSearchParams();
  const acts = { ...BLAST_ACTIONS, ...names };
  const key = listKey || scope.listKey;
  const isText = kind === 'text';
  // The From the desk picked (undefined: the kind's default, said by the
  // server; null: the campaign's own address).
  const [senderId, setSenderId] = useState(undefined);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [discarding, setDiscarding] = useState(false); // "Discard this email?" in place of the buttons
  const [confirming, setConfirming] = useState(false);
  // Files uploaded for this send: [{ id, filename, bytes }], bound on Send.
  const [files, setFiles] = useState([]);
  const [fileNote, setFileNote] = useState(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  // "Send me a test": what happened, in a line.
  const [test, setTest] = useState(null);
  // Two subject lines (components/AbTests.jsx): null = one; a list under 50 sends normally.
  const [ab, setAb] = useState(null);
  // Templates (components/EmailTemplates.jsx): what it was started from
  // ({ ref, name, mine, version, placeholders } — its placeholders stop a
  // send), the select's value, a pick waiting on "Replace?", and whether
  // Send or a test was tried (the "still to fill in" line shows from then).
  const use = useOf(kind);
  const tq = useTemplates(use, !isText);
  const [startedFrom, setStartedFrom] = useState(null);
  const [startRef, setStartRef] = useState('');
  const [pending, setPending] = useState(null);
  const [startNote, setStartNote] = useState(null);
  const [tried, setTried] = useState(false);
  const act = useAction(() => {
    queryClient.invalidateQueries({ queryKey: key });
  });
  const from = senderId !== undefined ? { sender_id: senderId } : {};
  const senders = useSenders(!!(confirmFrom && senderUse));
  const { current: fromNow, choices: fromAll } = fromChoices(senders.data, senderUse);
  const fromAddr = (senderId !== undefined && fromAll.find((c) => c.id === senderId)) || fromNow;
  const confirmWho = confirmFrom && fromAddr?.email ? ` ${wt('outreach.compose.fromWho', { email: fromAddr.email })}` : '';

  const testing = ab != null && audienceCount != null && audienceCount >= AB_MIN;
  // Winner by clicks needs a link in the message; without one it's by opens.
  const links = hasLinks(body);
  const plan = testing ? abPlan(audienceCount, ab.pct) : null;
  // "Authorized by …" (components/Authorized.jsx): a text counts it, as it
  // goes before the STOP line; after its date with none set, Send asks.
  const auth = useAuthorized().data;
  const ask = needsAsk(auth);
  const textAuth = isText ? authLine(auth) : '';
  const textLen = body.trim().length + (body.trim() ? TEXT_FOOTER.length + 1 + (textAuth && !body.includes(textAuth) ? textAuth.length + 1 : 0) : 0);
  const textOk = !isText || (textLen <= TEXT_MAX && (!campaign || body.toLowerCase().includes(String(campaign).toLowerCase())));
  const ready = (isText || subject.trim().length > 0) && body.trim().length > 0 && textOk
    && (ab == null || audienceCount != null) && (!testing || ab.subject_b.trim().length > 0) && (!audience || audienceCount != null);
  const empty = audienceCount === 0;
  // A caller names its people by a plural word of this area (key), or by its own two words.
  const noun = (n) => (audienceNoun.key ? wt(audienceNoun.key, { n }) : plural(n, audienceNoun.one, audienceNoun.many));

  // Put a template's (or a past send's) words in; files, From and To stay.
  const fillWith = (t, from) => {
    setSubject(toWords(t.subject || ''));
    setBody(toWords(t.body || '').slice(0, 50000));
    if (ab) setAb({ ...ab, subject_b: '' });
    setStartedFrom(from);
    setConfirming(false);
    setTried(false);
  };
  // A pick's words land only if it is still the last pick and nothing was
  // typed while they were on their way; typed words get the question again.
  const picks = useRef(0);
  const typed = useRef({ subject, body });
  typed.current = { subject, body };
  const startFrom = async (ref) => {
    const n = (picks.current += 1);
    setPending(null);
    setStartNote(null);
    if (!ref) { fillWith({}, null); setStartRef(''); return; }
    const was = typed.current;
    try {
      const t = await loadTemplate(queryClient, ref);
      if (n !== picks.current) return;
      const now = typed.current;
      if (now.subject !== was.subject || now.body !== was.body) {
        if (now.subject.trim() || now.body.trim()) { setPending(ref); return; }
      }
      fillWith(t, { ref, name: t.name, mine: !ref.startsWith('starter:'), version: t.version, placeholders: t.placeholders || [] });
      setStartRef(ref);
    } catch (err) {
      if (n === picks.current) setStartNote(err.message);
    }
  };
  const pickStart = (ref) => {
    if (subject.trim() || body.trim()) { picks.current += 1; setPending(ref); } else startFrom(ref);
  };
  // Yes on "Replace?": a template's ref is read again; a past send's words
  // (held while the question was asked) go straight in.
  const replaceWith = () => {
    if (typeof pending === 'string') { startFrom(pending); return; }
    picks.current += 1;
    setPending(null);
    fillWith(pending.again, null);
    setStartRef('');
  };
  // ?template=<ref> (the Templates screen) or ?again=<send> ("Use again"):
  // filled once on open, then dropped from the address. A past send's words
  // get the same guard as a pick: dropped if Start from changed meanwhile,
  // asked about if words were typed meanwhile. With no signal the send is
  // kept (againLater) and read again when signal comes back.
  const seeded = useRef(false);
  const againLater = useRef(null);
  const loadAgain = (again, was) => {
    const n = (picks.current += 1);
    againLater.current = null;
    (kind === 'press' ? apiGet(`/media/releases/${encodeURIComponent(again)}`).then((r) => r.release) : apiGet(`/blasts/${encodeURIComponent(again)}/message`))
      .then((m) => {
        if (n !== picks.current) return;
        setStartNote((x) => (x === NEEDS_SIGNAL ? null : x));
        const now = typed.current;
        if ((now.subject !== was.subject || now.body !== was.body) && (now.subject.trim() || now.body.trim())) {
          setPending({ again: m });
          return;
        }
        fillWith(m, null);
      })
      .catch((err) => {
        if (n !== picks.current) return;
        if (!(err instanceof ApiError)) againLater.current = { again, n };
        setStartNote(err instanceof ApiError ? err.message : NEEDS_SIGNAL);
      });
  };
  useEffect(() => {
    if (isText || seeded.current) return;
    const tpl = params.get('template');
    const again = params.get('again');
    if (!tpl && !again) return;
    seeded.current = true;
    setParams((p) => { const n = new URLSearchParams(p); n.delete('template'); n.delete('again'); return n; }, { replace: true });
    if (tpl) { startFrom(tpl); return; }
    loadAgain(again, typed.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on open
  }, []);
  // What still stops it (the server says the same), and the writer's own
  // brackets ("[sic]"), which only get a question.
  const codesSubject = toCodes(`${subject.trim()}${testing && ab?.subject_b ? `\n${ab.subject_b.trim()}` : ''}`);
  const codesBody = toCodes(body.trim());
  const fromList = startedFrom?.placeholders || [];
  const problem = isText ? null : emailProblem(codesSubject, codesBody, { from: fromList });
  const left = isText ? [] : stillToFill(codesSubject, codesBody, { from: fromList });
  const own = isText ? [] : placeholders(`${codesSubject}\n${codesBody}`).filter((p) => !p.startsWith(NO_ADDRESS) && !left.includes(p));
  const named = (list) => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ' …' : ''}`;
  const foot = tq.data?.foot;
  const mayWebsite = me?.role === 'manager' || (Array.isArray(me?.areas) && me.areas.includes('site'));
  let warn = null;
  if ((startedFrom || tried) && left.length) {
    warn = wt('outreach.compose.toFill', { n: left.length, count: <strong key="count">{fmt(left.length)}</strong>, names: named(left) });
  } else if ((startedFrom || tried) && problem) {
    warn = problem;
  } else if (!isText && foot?.missing?.includes('address')) {
    warn = <>{wt('outreach.compose.noAddress', { lead: <strong key="lead">{wt('outreach.compose.noAddressLead')}</strong> })}{' '}
      {mayWebsite ? <Link to="/website/settings#org">{wt('outreach.compose.addIt')}</Link> : wt('outreach.compose.askManager')}</>;
  }
  // Without email connected nothing goes out — say so before, not after.
  const offline = emailConfigured === false;
  // No signal: nothing can go now (or be saved) — Yes is off, and says so.
  const online = useOnline();
  // Signal back: a past email that didn't load is read again (unless Start
  // from changed since; any words in the form are asked about, never
  // replaced); otherwise the "Needs signal" line under Start from just goes.
  useEffect(() => {
    if (!online) return;
    const later = againLater.current;
    if (later && later.n === picks.current) { loadAgain(later.again, { subject: null, body: null }); return; }
    againLater.current = null;
    setStartNote((n) => (n === NEEDS_SIGNAL ? null : n));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- on signal only
  }, [online]);

  // A tap that got no answer (the server went down mid-send) may still be on
  // record, partly sent: look for it — a new send of this kind and subject —
  // and show it as it stands, so the next tap is its Try again (same people,
  // same keys), never a second copy. `before`: the sends known at the first
  // tap since a send last answered.
  const before = useRef(null);
  const unanswered = useRef(false);
  const onRecord = async () => {
    if (!before.current) return null;
    const list = await apiGet(scope.listPath).catch(() => null);
    return scope.rows(list)?.find((b) => b.kind === kind && b.subject === subject.trim() && !before.current.has(b.id)) || null;
  };
  const send = async () => {
    const known = scope.rows(queryClient.getQueryData(key));
    if (!before.current && known) before.current = new Set(known.map((b) => b.id));
    const kept = unanswered.current ? await onRecord() : null;
    if (kept) { setConfirming(false); onSent?.(kept); return; }
    const res = await act.run(acts.send, {
      kind, subject: isText ? '' : subject.trim(), body: body.trim(),
      ...(!isText && fromList.length ? { placeholders_from: fromList } : {}),
      ...(audience ? { audience } : {}),
      ...(extra || {}), ...(isText ? {} : from),
      ...(testing && !isText ? { ab: { ...ab, subject_b: ab.subject_b.trim(), metric: links ? ab.metric : 'opens' } } : {}),
      ...(files.length && !isText ? { attachment_ids: files.map((f) => f.id) } : {}),
      ...(ask ? { withoutAuthorized: true } : {}),
    });
    setConfirming(false);
    // Refused because the line is missing after its date (a screen read
    // before it was due): the answer again, and the confirm asks.
    if (!res) queryClient.invalidateQueries({ queryKey: AUTHORIZED_KEY });
    if (!res) {
      unanswered.current = true;
      const late = await onRecord();
      if (late) onSent?.(late);
      return;
    }
    before.current = null;
    unanswered.current = false;
    onSent?.(resultOf(res));
  };

  // Files: each goes up as it is picked (blast.attach) and is listed by
  // name; Remove takes it back. Too big or not a kind the server takes is
  // said here, the rest kept.
  const pickFiles = async (e) => {
    const picked = [...(e.target.files || [])];
    e.target.value = '';
    if (!picked.length) return;
    setFileNote(null);
    setUploading(true);
    const added = [];
    try {
      for (const f of picked) {
        if (files.length + added.length >= ATTACH_COUNT) throw new Error(wt('outreach.compose.filesMax', { max: ATTACH_COUNT }));
        if (f.size > ATTACH_MAX) throw new Error(wt('outreach.compose.fileTooBig', { name: f.name, size: fmtBytes(ATTACH_MAX) }));
        const r = await action(acts.attach, { data: await toDataUrl(f), name: f.name });
        added.push(r.attachment);
      }
    } catch (err) {
      setFileNote(err.message);
    } finally {
      if (added.length) setFiles((cur) => [...cur, ...added]);
      setUploading(false);
    }
  };
  // From Google Drive (components/DriveAttach.jsx): added like an uploaded
  // file; one too big gets "Add a link instead", the link going at the end.
  const drive = useDriveAttach({
    acts, count: files.length, max: ATTACH_COUNT, online, busy: uploading,
    onAdded: (a) => setFiles((cur) => [...cur, a]),
    onLink: (md) => { setBody((b) => `${b.replace(/\s+$/, '')}${b.trim() ? '\n\n' : ''}${md}`.slice(0, 50000)); setConfirming(false); },
    onNote: setFileNote,
  });
  const dropFile = (a) => {
    setFiles((cur) => cur.filter((x) => x.id !== a.id));
    action(acts.unattach, { id: a.id }).catch(() => {});
  };
  const sendTest = async () => {
    setTest({ busy: true });
    setTried(true);
    try {
      const r = await action(acts.test, {
        kind, subject: subject.trim(), body: body.trim(), ...(fromList.length ? { placeholders_from: fromList } : {}),
        ...(files.length ? { attachment_ids: files.map((f) => f.id) } : {}), ...from,
        ...(ask ? { withoutAuthorized: true } : {}),
      });
      const parts = Number(r.placeholders) || 0;
      setTest(r.sent
        ? { ok: true, line: parts ? wt('outreach.compose.testSentParts', { n: parts, to: r.to, count: fmt(parts) }) : wt('outreach.compose.testSent', { to: r.to }) }
        : { line: r.detail || wt('outreach.compose.testFailed') });
    } catch (err) {
      setTest({ line: err.message });
    }
  };

  return (
    <form className="card ot-compose" onSubmit={(e) => { e.preventDefault(); setTried(true); if (ready && !empty && !confirming) setConfirming(true); }}>
      {!isText && <StartFrom kind={kind} value={typeof pending === 'string' ? pending : startRef} onChange={pickStart} />}
      {pending != null && (
        <p className="tp-ask ot-note" role="group" aria-label={wt('outreach.compose.replaceAria')}>
          {wt('outreach.compose.replaceAsk')}
          <button type="button" className="btn btn-quiet ot-btn-tap" onClick={replaceWith}>{wt('outreach.yes')}</button>
          <button type="button" className="btn btn-quiet ot-btn-tap" onClick={() => setPending(null)}>{wt('outreach.no')}</button>
        </p>
      )}
      {startNote && <p className="error" role="alert">{startNote === NEEDS_SIGNAL ? wt('outreach.compose.needsSignal') : startNote}</p>}
      {!isText && senderUse && <SenderPick use={senderUse} value={senderId} onChange={(v) => { setSenderId(v); setConfirming(false); }} />}
      {isText ? (
        <div className="field">
          <label htmlFor="text-body">{wt('outreach.compose.message')}</label>
          <textarea id="text-body" className="input ot-textbody" rows={5} value={body} maxLength={TEXT_MAX}
            onChange={(e) => { setBody(e.target.value); setConfirming(false); }}
            placeholder={`${wt('outreach.compose.textPlaceholder', { campaign: campaign || wt('outreach.compose.theCampaign') })} `} />
          <span className="ops-meta">
            <span className={`mono${textLen > TEXT_MAX ? ' error' : ''}`}>{textLen}/{TEXT_MAX}</span> · {textAuth ? wt('outreach.compose.footerBoth', { auth: textAuth, footer: TEXT_FOOTER }) : wt('outreach.compose.footerOne', { footer: TEXT_FOOTER })}
            {campaign && !body.toLowerCase().includes(String(campaign).toLowerCase()) && body.trim() && <> {wt('outreach.compose.sayCampaign', { campaign })}</>}
          </span>
        </div>
      ) : (
      <div className="field">
        <label htmlFor={`${kind}-subject`}>{testing ? wt('outreach.compose.subjectA') : wt('outreach.compose.subject')}</label>
        <input id={`${kind}-subject`} className="input" value={subject} maxLength={300} autoFocus
          onChange={(e) => { setSubject(e.target.value); setConfirming(false); }}
          placeholder={kind === 'press' ? wt('outreach.compose.subjectPress') : wt('outreach.compose.subjectOther')} />
      </div>
      )}
      {!isText && <AbFields idPrefix={kind} audienceCount={audienceCount} noun={noun} value={ab} links={links}
        onChange={(v) => { setAb(v); setConfirming(false); }} />}
      {!isText && <MarkdownField id={`${kind}-body`} label={wt('outreach.compose.message')} value={body} rows={10}
        onChange={(v) => { setBody(v.slice(0, 50000)); setConfirming(false); }}
        upload={(file) => uploadMessagePicture(file, acts.picture)}
        fills={EMAIL_FILLS} links={tq.data?.links} footer={<FootBlock foot={foot} kind={kind} />}
        placeholder={kind === 'press' ? wt('outreach.compose.bodyPress') : wt('outreach.compose.bodyOther')} />}
      {warn && <p className="tp-warn" role="status">{warn}</p>}
      <AuthorizedBanner a={auth} mayFix={mayWebsite} />
      {!isText && <div className="ot-attach">
        <input ref={fileRef} type="file" multiple hidden accept={ATTACH_ACCEPT} onChange={pickFiles} />
        {files.length > 0 && (
          <ul className="ot-files" aria-label={wt('outreach.compose.filesAria')}>
            {files.map((a) => (
              <li key={a.id} className="ot-file">
                <span className="ot-file__name">{a.filename}</span>
                <span className="ot-file__size">{fmtBytes(a.bytes)}</span>
                <button type="button" className="btn btn-quiet" onClick={() => dropFile(a)} aria-label={wt('outreach.compose.removeFile', { name: a.filename })}>✕</button>
              </li>
            ))}
          </ul>
        )}
        {drive.rows}
        <div className="ot-attach__row">
          <button type="button" className="btn btn-quiet ot-btn-tap" disabled={uploading || Boolean(drive.adding) || files.length >= ATTACH_COUNT || !online}
            onClick={() => fileRef.current?.click()}>
            {uploading ? wt('outreach.compose.uploading') : wt('outreach.compose.attach')}
          </button>
          {drive.button}
          <span className="ot-attach__hint" aria-live="polite">{drive.adding ? wt('outreach.compose.adding', { name: drive.adding }) : (
            <>{filesHint || wt('outreach.compose.filesHint', { size: fmtBytes(ATTACH_MAX), max: ATTACH_COUNT })}{drive.on && `${filesHint ? ' ' : '. '}${wt('outreach.compose.drivePdf')}`}</>
          )}</span>
        </div>
        {drive.error && <p className="error" role="alert">{drive.error}</p>}
        {fileNote && <p className="error" role="alert">{fileNote}</p>}
      </div>}
      {!isText && <SaveAsTemplate kind={kind} subject={subject} body={body} startedFrom={startedFrom}
        onUpdated={(version) => setStartedFrom((s) => (s ? { ...s, version } : s))} />}
      {act.error && <p className="error">{act.error}</p>}
      {empty && emptyReason && <p className="ot-note">{emptyReason}</p>}
      <div className="ot-foot">
        {discarding ? (
          // Cancel with words written: asked first, in place — nothing keeps a draft.
          <div className="ot-confirm" role="group" aria-label={wt('outreach.compose.discardAria')}>
            <span>{isText ? wt('outreach.compose.discardText') : wt('outreach.compose.discardEmail')}</span>
            <button type="button" className="btn ot-btn-tap" onClick={onCancel}>{wt('outreach.compose.yesDiscard')}</button>
            <button type="button" className="btn btn-quiet ot-btn-tap" autoFocus onClick={() => setDiscarding(false)}>{wt('outreach.no')}</button>
          </div>
        ) : confirming ? (
          <div className="ot-confirm" role="group" aria-label={wt('outreach.resend.aria')}>
            {own.length > 0 && <span className="tp-own">{wt('outreach.compose.stillHas', { names: named(own) })}</span>}
            <span>{testing && !offline ? abAsk(plan, ab.wait_hours)
              : wt(offline ? 'outreach.compose.saveFor' : 'outreach.compose.sendTo', { count: <strong key="count">{audienceCount}</strong>, noun: noun(audienceCount), who: confirmWho || '' })}</span>
            <button type="button" className="btn btn-primary ot-btn-tap" disabled={act.busy || !online} onClick={send}>
              {act.busy ? (offline ? wt('outreach.compose.saving') : wt('outreach.resend.sending')) : offline ? (ask ? wt('outreach.compose.saveWithout') : wt('outreach.compose.yesSave')) : ask ? wt('outreach.compose.sendWithout') : wt('outreach.resend.yes')}
            </button>
            {ask && mayWebsite && <Link className="btn btn-quiet ot-btn-tap" to="/website/settings#wb-s-agent">{wt('outreach.compose.addFirst')}</Link>}
            <button type="button" className="btn btn-quiet ot-btn-tap" disabled={act.busy} onClick={() => setConfirming(false)}>{wt('outreach.no')}</button>
            {/* No Connect link here: leaving would drop the draft. */}
            {offline && online && <span className="ot-confirm-note">{isText ? wt('outreach.compose.noTexting') : wt('outreach.compose.noEmail')}</span>}
            {!online && <NeedsSignal className="ot-confirm-note" />}
          </div>
        ) : (
          <>
            <button type="submit" className="btn btn-primary ot-btn-tap" disabled={!ready || empty || act.busy}>
              {offline ? wt('outreach.compose.saveNotSent') : sendLabel || wt('outreach.compose.send')}
            </button>
            <span className="ot-audience">
              {audienceCount == null ? '…' : wt('outreach.who', { count: audienceCount, noun: noun(audienceCount) })}
            </span>
            {!offline && !isText && (
              <button type="button" className="btn btn-quiet ot-btn-tap" disabled={!ready || test?.busy || uploading || !online} onClick={sendTest}>
                {test?.busy ? wt('outreach.resend.sending') : ask ? wt('outreach.compose.testWithout') : wt('outreach.compose.test')}
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="btn btn-quiet ot-btn-tap"
              onClick={() => (subject.trim() || body.trim() ? setDiscarding(true) : onCancel())}>{wt('outreach.cancel')}</button>
          </>
        )}
      </div>
      {test?.line && <p className={test.ok ? 'ot-test-note' : 'error'} role="status">{test.line}</p>}
    </form>
  );
}

// ── Past sends: one row each, "1 of 2 reached" ──
// The row says how many it reached; one that didn't reach everyone offers a
// quiet "Try again · N" once email is connected, and says the outcome right
// there (this list lives under More, far from the top).
function PastRow({ b, showKind, emailConfigured, canWrite, linkTo }) {
  const [result, setResult] = useState(null);
  const stat = useBlastStat(b.id);
  const c = countsOf(b);
  const allSent = b.status === 'sent' || (c.sent != null && c.total > 0 && c.sent === c.total);
  let reach;
  let chip;
  if (c.sent == null) { reach = audienceWords(b.kind, c.total); chip = { status: 'queued', label: wt('outreach.chip.partly') }; }
  else if (allSent) { reach = audienceWords(b.kind, c.total); chip = { status: 'sent', label: wt('outreach.chip.sent') }; }
  else if (c.sent === 0 && c.failed === 0 && !c.sending) { reach = c.total > 0 ? wt('outreach.past.savedFor', { who: audienceWords(b.kind, c.total) }) : wt('outreach.past.saved'); chip = { status: 'ghost', label: wt('outreach.chip.notSent') }; }
  else { reach = wt('outreach.past.reached', { sent: c.sent, total: c.total }); chip = c.sent > 0 || c.sending > 0 ? { status: 'queued', label: wt('outreach.chip.partly') } : { status: 'failed', label: wt('outreach.chip.failed') }; }
  // A/B: a running test holds the rest for the winner, and a picked winner
  // is sent to them by itself — neither is "partly sent", neither is retried.
  const ab = stat?.ab || null;
  const abNow = abState(ab, stat, c);
  const held = heldOf(ab);
  if (ab?.status === 'testing') { reach = audienceWords(b.kind, c.total); chip = { status: 'queued', label: wt('outreach.chip.testing') }; }
  else if (held > 0) { reach = audienceWords(b.kind, c.total); chip = { status: 'queued', label: wt('outreach.chip.sending') }; }
  // On its way (the rest of a big list): how many have gone so far.
  const going = c.going > 0;
  if (going) { reach = wt('outreach.past.soFar', { sent: c.sent, total: c.total }); chip = { status: 'queued', label: wt('outreach.chip.sending') }; }
  const retry = retryCount(c) - held;
  // "Use again": a newsletter's or list email's words in a new compose.
  const again = canWrite && (b.kind === 'newsletter' || b.kind === 'eblast');
  const canRetry = canWrite && emailConfigured === true && !allSent && !going && retry > 0 && !result;
  let why = null;
  if (going) why = null;
  else if (!allSent && c.failed > 0) why = plainReason(b.provider_note);
  else if (!allSent && c.sending > 0 && !held) why = `${wt('outreach.result.dontKnow', { count: c.sending })}${canRetry && repeatWords(c) ? ` ${wt('outreach.past.secondCopy')}` : ''}`;
  else if (!allSent && c.sent === 0 && c.failed === 0) why = wt('outreach.why.noOneLeft');
  return (
    <li className="ot-item">
      <div className="ot-row ot-row--static ot-row--wrap">
        <span className="ot-row__main">
          <span className="ot-row__name">{linkTo ? <Link to={linkTo(b)}>{b.subject}</Link> : b.subject}</span>
          <span className="ot-row__sub">
            {showKind && <span>{kindLabel(b.kind)}</span>}
            <span>{reach}</span>
            <span>{fmtWhen(b.sent_at || b.created_at)}</span>
            {b.attachments?.length > 0 && (
              <span className="ot-row__files" title={b.attachments.map((a) => a.filename).join(', ')}>
                {b.attachments.length === 1 ? b.attachments[0].filename : wt('outreach.past.files', { count: b.attachments.length })}
              </span>
            )}
          </span>
          {ab && <span className="ab-b">B · {ab.subject_b}</span>}
          {abNow && <span className="ab-line" data-tone={abNow.tone}>{abNow.line}</span>}
          <SendStats stat={stat} />
          <DeliveryStats stat={stat} />
          {why && <span className="ot-row-note">{why}</span>}
        </span>
        <StatusChip status={chip.status} label={chip.label} />
      </div>
      {again && (
        <div className="ot-body tp-again">
          <Link className="btn btn-quiet ot-btn-tap" to={`/outreach/email?new=1&again=${b.id}`}>{wt('outreach.past.useAgain')}</Link>
        </div>
      )}
      {(canRetry || result) && (
        <div className="ot-body">
          {canRetry && (
            <ResendButton b={b} n={retry} label={wt('outreach.tryAgain')} onDone={setResult}
              ask={repeatWords(c) ? <>{wt('outreach.resend.ask', { count: <strong key="count">{retry}</strong>, noun: nounFor(b.kind, retry) })} {repeatWords(c)}</> : undefined} />
          )}
          {result && (
            <BlastResult blast={result} emailConfigured={emailConfigured} canWrite={canWrite}
              onDismiss={() => setResult(null)} onRetried={setResult} />
          )}
        </div>
      )}
    </li>
  );
}

// Past newsletters and press releases, newest first. Saves that never went
// out are not here: they sit on the first look under "Not sent".
export function PastList({ blasts, loading, kindFilter, emailConfigured, canWrite, linkTo }) {
  const rows = (blasts || []).filter((b) => (!kindFilter || kindIs(b.kind, kindFilter)) && !isWaiting(b));
  if (loading) return <p className="ot-note">{wt('outreach.past.loading')}</p>;
  if (rows.length === 0) return <p className="ot-empty">{wt('outreach.past.none')}</p>;
  return (
    <ul className="ot-list">
      {rows.map((b) => (
        <PastRow key={b.id} b={b} showKind={!kindFilter || Array.isArray(kindFilter)} emailConfigured={emailConfigured} canWrite={canWrite} linkTo={linkTo} />
      ))}
    </ul>
  );
}

// Went to no one at all (every address failed): on the first look, so a
// release that didn't go is never mistaken for one that did. Each row keeps
// its quiet "Try again · N".
const didntGo = (b) => {
  const c = countsOf(b);
  return c.sent === 0 && c.failed > 0 && !c.going && !c.sending;
};
export function FailedList({ blasts, kind, emailConfigured, canWrite, linkTo, skip }) {
  const rows = (blasts || []).filter((b) => kindIs(b.kind, kind) && b.id !== skip && didntGo(b));
  if (rows.length === 0) return null;
  return (
    <section className="ot-sec" aria-label={wt('outreach.past.didntGo')}>
      <h2 className="ot-sec-h">{wt('outreach.past.didntGo')} <span className="ot-count">{rows.length}</span></h2>
      <ul className="ot-list">
        {rows.map((b) => <PastRow key={b.id} b={b} emailConfigured={emailConfigured} canWrite={canWrite} linkTo={linkTo} />)}
      </ul>
    </section>
  );
}

// The latest send that went out, on the tab's first look: one row with how
// it did ("Opened 18% · Clicked 8%"). A test still running has its own
// section; a send whose result is on screen isn't said twice.
export function LastSent({ blasts, kind, skip, emailConfigured, canWrite }) {
  const stats = useBlastStats();
  if (!stats.data) return null;
  const testing = (id) => stats.data.stats?.find((s) => s.id === id)?.ab?.status === 'testing';
  const b = (blasts || []).find((x) => kindIs(x.kind, kind) && !isWaiting(x) && !testing(x.id));
  if (!b || b.id === skip) return null;
  return (
    <section className="ot-sec" aria-label={wt('outreach.past.lastSent')}>
      <h2 className="ot-sec-h">{wt('outreach.past.lastSent')}</h2>
      <ul className="ot-list">
        <PastRow b={b} emailConfigured={emailConfigured} canWrite={canWrite} />
      </ul>
    </section>
  );
}

// Saved while email wasn't connected: nothing went out, and nothing goes out
// by itself. Once email is connected each row offers a quiet "Send now · N"
// (N: the ones it would email now — a newsletter subscriber who unsubscribed
// since is left off), asked once in place.
function UnsentRow({ b, emailConfigured, canWrite, onResent }) {
  const n = countsOf(b).queued;
  const canSend = canWrite && emailConfigured === true;
  const [open, setOpen] = useState(false);
  // A saved A/B send: Send now starts the test — A and B now, the winner later.
  const stat = useBlastStat(b.id);
  const ab = stat?.ab?.status === 'saved' ? stat.ab : null;
  const notSent = emailConfigured ? wt('outreach.chip.notSent') : wt(wayOf(b) === 'texting' ? 'outreach.past.notSentTexting' : 'outreach.past.notSentEmail');
  // The plan, before anyone taps: who gets A, who gets B, who gets the winner.
  const plan = ab ? { a: ab.a.total, b: ab.b.total, rest: ab.rest.total } : null;
  return (
    <li className="ot-item" data-open={ab && open ? '' : undefined}>
      {ab ? (
        // Two subject lines: the subject, the plan and where it stands; Subject
        // B and when it was saved one tap away.
        <button type="button" className="ot-row" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="ot-row__main">
            <span className="ot-row__name">{b.subject}</span>
            <span className="ab-line" data-testid="ab-plan">{abPlanLine(plan, ab.wait_hours)}</span>
            {!emailConfigured && <span className="ot-row-note">{notSent}</span>}
          </span>
          {emailConfigured && <StatusChip status="ghost" label={wt('outreach.chip.notSent')} />}
        </button>
      ) : (
        <div className="ot-row ot-row--static ot-row--wrap">
          <span className="ot-row__main">
            <span className="ot-row__name">{b.subject}</span>
            <span className="ot-row__sub">
              <span>{audienceWords(b.kind, n)}</span>
              <span>{wt('outreach.past.savedWhen', { when: fmtWhen(b.created_at) })}</span>
            </span>
            <span className="ot-row-note">{notSent}</span>
          </span>
        </div>
      )}
      {ab && open && (
        <div className="ot-body" data-testid="ab-saved-more">
          <span className="ab-b">B · {ab.subject_b}</span>
          <span className="ab-b">{wt('outreach.past.whoSaved', { who: audienceWords(b.kind, n), when: fmtWhen(b.created_at) })}</span>
        </div>
      )}
      {canSend && (
        <div className="ot-body">
          {ab ? (
            <ResendButton b={b} label={wt('outreach.past.startTest')} plainLabel onDone={onResent} ask={abAsk(plan, ab.wait_hours)} />
          ) : <ResendButton b={b} n={n} label={wt('outreach.past.sendNow')} onDone={onResent} />}
        </div>
      )}
    </li>
  );
}

export function UnsentList({ blasts, kind, emailConfigured, canWrite, onResent }) {
  const rows = (blasts || []).filter((b) => kindIs(b.kind, kind) && isWaiting(b));
  if (rows.length === 0) return null;
  return (
    <section className="ot-sec" aria-label={wt('outreach.chip.notSent')}>
      <h2 className="ot-sec-h">{wt('outreach.chip.notSent')} <span className="ot-count">{rows.length}</span></h2>
      <ul className="ot-list">
        {rows.map((b) => (
          <UnsentRow key={b.id} b={b} emailConfigured={emailConfigured} canWrite={canWrite} onResent={onResent} />
        ))}
      </ul>
    </section>
  );
}

// Provider status, said once (lives under More).
function EmailStatus({ configured }) {
  if (configured == null) return null;
  return (
    <p className="ot-pay">
      <span className="ot-status-dot" data-status={configured ? 'sent' : 'queued'} aria-hidden="true" />
      {configured ? wt('outreach.status.email') : wt('outreach.status.noEmail', { link: <ConnectLink key="link" /> })}
    </p>
  );
}

function TextStatus({ configured, quiet }) {
  if (configured == null) return null;
  return (
    <p className="ot-pay">
      <span className="ot-status-dot" data-status={configured ? 'sent' : 'queued'} aria-hidden="true" />
      {configured ? (quiet ? wt('outreach.status.textingQuiet', { hours: quiet.label, weekends: quiet.weekends }) : wt('outreach.status.texting')) : wt('outreach.status.noTexting', { link: <ConnectLink key="link" /> })}
    </p>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// EMAIL BLAST · TEXTS — to a list (Lists: a saved filter or a hand-picked list)
// ─────────────────────────────────────────────────────────────────────────────
function ListBlastTab({ kind, me, canWrite, creating, onClose }) {
  const blastKind = kind === 'texts' ? 'text' : 'eblast';
  const reach = blastKind === 'text' ? 'with_phone' : 'with_email';
  const [params] = useSearchParams();
  // Every list's name at once; its numbers as they're counted (the chosen one first).
  const lists = useListNames();
  const blasts = useBlastList();
  const texting = useQuery({ queryKey: ['texting', 'settings'], queryFn: () => apiGet('/texting/settings'), enabled: blastKind === 'text' });
  const [listId, setListId] = useState(params.get('list') || '');
  const [result, setResult] = useState(null);
  const composing = canWrite && creating;
  const all = lists.data?.lists ?? [];
  const counts = useListCounts(composing ? all : [], listId);
  const chosen = all.find((l) => l.id === listId) || null;
  const configured = blastKind === 'text' ? blasts.data?.textConfigured : blasts.data?.emailConfigured;
  const count = chosen ? (counts.get(chosen.id)?.counts?.[reach] ?? null) : (lists.isSuccess && !listId ? 0 : null);
  const noun = { key: blastKind === 'text' ? 'outreach.noun.text' : 'outreach.noun.eblast' };
  const quiet = texting.data?.quiet;
  const howMany = (l) => {
    const c = counts.get(l.id);
    return c?.counts ? wt('outreach.who', { count: fmt(c.counts[reach]), noun: wt(noun.key, { n: c.counts[reach] }) }) : c?.isError ? wt('outreach.unavailable') : loading();
  };

  return (
    <>
      {composing && (
        <div className="card ot-audience">
          <div className="field">
            <label htmlFor={`${kind}-list`}>{wt('outreach.to.label')}</label>
            <select id={`${kind}-list`} className="input" value={listId} onChange={(e) => setListId(e.target.value)}>
              <option value="">{lists.isPending ? loading() : wt('outreach.to.choose')}</option>
              {all.map((l) => <option key={l.id} value={l.id}>{l.name} — {howMany(l)}</option>)}
            </select>
            {lists.isError && <span className="error" role="alert"><Unavailable onRetry={() => lists.refetch()} /></span>}
            {chosen && counts.get(chosen.id)?.isError && <span className="error" role="alert"><Unavailable onRetry={counts.get(chosen.id).refetch} /></span>}
            <span className="ops-meta">
              {lists.isSuccess && !all.length ? <>{wt('outreach.to.noLists')} </> : null}
              {wt('outreach.to.listsHint', { link: <Link key="link" to="/lists">{wt('outreach.lists')}</Link> })}
              {` ${blastKind === 'text' ? wt('outreach.to.leftOutText') : wt('outreach.to.leftOutEmail')}`}
            </span>
          </div>
          {blastKind === 'text' && quiet?.now && <p className="ot-note">{wt('outreach.to.quietNow', { opens: quiet.opens })}</p>}
        </div>
      )}
      {composing && (
        <ComposeCard
          kind={blastKind}
          slug={me.workspace.slug}
          campaign={me.workspace.name}
          audience={listId ? { list_id: listId } : null}
          audienceCount={listId ? count : null}
          audienceNoun={noun}
          emptyReason={listId ? (blastKind === 'text' ? wt('outreach.to.emptyText') : wt('outreach.to.emptyEmail')) : wt('outreach.to.chooseFirst')}
          emailConfigured={configured}
          onCancel={onClose}
          onSent={(b) => { setResult(b); onClose(); }}
        />
      )}
      <BlastResult blast={result} emailConfigured={configured} canWrite={canWrite}
        onDismiss={() => setResult(null)} onRetried={setResult} />
      {!composing && (
        <>
          <Big n={lists.data ? all.length : null} q={lists} word={wt('outreach.listsWord', { n: all.length })} />
          <ul className="ot-list">
            <li className="ot-item"><Link className="ot-row" to="/lists"><span className="ot-row__main"><span className="ot-row__name">{wt('outreach.lists')}</span><span className="ot-row__sub"><span>{wt('outreach.lists.whoTo')}</span></span></span></Link></li>
          </ul>
          <UnsentList blasts={blasts.data?.blasts} kind={blastKind} emailConfigured={configured} canWrite={canWrite} onResent={setResult} />
          {blastKind === 'eblast' && <TestingList blasts={blasts.data?.blasts} kind={blastKind} skip={result?.id} />}
          <LastSent blasts={blasts.data?.blasts} kind={blastKind} skip={result?.id} emailConfigured={configured} canWrite={canWrite} />
        </>
      )}
      {!composing && <More>
        {blastKind === 'text' ? <TextStatus configured={configured} quiet={quiet} /> : <EmailStatus configured={configured} />}
        <section className="ot-sec" aria-label={wt('outreach.past.title')}>
          <h2 className="ot-sec-h">{wt('outreach.past.title')}</h2>
          {blasts.isError && <p className="error">{blasts.error.message}</p>}
          <PastList blasts={blasts.data?.blasts} loading={blasts.isPending} kindFilter={blastKind}
            emailConfigured={configured} canWrite={canWrite} />
          {blastKind === 'eblast' && <OpensNote />}
        </section>
      </More>}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// EMAIL — the newsletter's subscribers or any list; what went out
// ─────────────────────────────────────────────────────────────────────────────
function EmailTab({ me, canWrite, creating, onClose, toast }) {
  const [params] = useSearchParams();
  const subs = useQuery({ queryKey: ['subscriptions'], queryFn: () => apiGet('/subscriptions') });
  // Every list's name at once; its numbers as they're counted (the chosen one first).
  const lists = useListNames();
  const blasts = useBlastList();
  // Who it goes to: 'newsletter' (the subscribers) or a list's id.
  const [to, setTo] = useState(params.get('list') || 'newsletter');
  const [result, setResult] = useState(null);
  const composing = canWrite && creating;
  const all = lists.data?.lists ?? [];
  const isNews = to === 'newsletter';
  const counts = useListCounts(composing ? all : [], isNews ? null : to);
  const chosen = isNews ? null : all.find((l) => l.id === to) || null;
  const subscribed = subs.data?.subscribed ?? null;
  // Who a newsletter reaches: the subscribed, less any address that bounced
  // for good or reported spam (an older server has only the first number).
  const emailable = subs.data?.emailable ?? subscribed;
  const emailConfigured = blasts.data?.emailConfigured;
  const count = isNews ? emailable : chosen ? (counts.get(chosen.id)?.counts?.with_email ?? null) : null;
  const howMany = (l) => {
    const c = counts.get(l.id);
    return c?.counts ? wt('outreach.who', { count: fmt(c.counts.with_email), noun: wt('outreach.noun.eblast', { n: c.counts.with_email }) }) : c?.isError ? wt('outreach.unavailable') : loading();
  };

  return (
    <>
      {composing && (
        <div className="card ot-audience">
          <div className="field">
            <label htmlFor="em-to">{wt('outreach.to.label')}</label>
            <select id="em-to" className="input" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="newsletter">{wt('outreach.to.newsletter', { count: emailable != null ? fmt(emailable) : subs.isError ? wt('outreach.unavailable') : loading() })}</option>
              {all.map((l) => <option key={l.id} value={l.id}>{l.name} — {howMany(l)}</option>)}
            </select>
            {/* Where the senders' rules differ (server lib/reach.js), said where the choice is made. */}
            {!isNews && <span className="au-rule">{wt('outreach.to.rule')}</span>}
            {!isNews && chosen && counts.get(chosen.id)?.isError && <span className="error" role="alert"><Unavailable onRetry={counts.get(chosen.id).refetch} /></span>}
            {isNews && subs.isError && subscribed == null && <span className="error" role="alert"><Unavailable onRetry={() => subs.refetch()} /></span>}
            <span className="ops-meta">
              {wt('outreach.to.emailHint', { link: <Link key="link" to="/lists">{wt('outreach.lists')}</Link> })}
            </span>
          </div>
        </div>
      )}
      {composing && (
        <ComposeCard
          kind={isNews ? 'newsletter' : 'eblast'}
          slug={me.workspace.slug}
          campaign={me.workspace.name}
          audience={isNews ? undefined : { list_id: to }}
          audienceCount={count}
          audienceNoun={{ key: isNews ? 'outreach.noun.newsletter' : 'outreach.noun.eblast' }}
          emptyReason={isNews ? wt('outreach.to.noSubscribers') : wt('outreach.to.emptyEmail')}
          emailConfigured={emailConfigured}
          senderUse="email"
          onCancel={onClose}
          onSent={(b) => { setResult(b); onClose(); }}
        />
      )}
      <BlastResult blast={result} emailConfigured={emailConfigured} canWrite={canWrite}
        onDismiss={() => setResult(null)} onRetried={setResult} />
      {!composing && (
        <>
          <Big n={subscribed} q={subs} word={wt('outreach.noun.newsletter', { n: subscribed || 0 })} />
          <ul className="ot-list">
            <li className="ot-item"><Link className="ot-row" to="/lists"><span className="ot-row__main"><span className="ot-row__name">{wt('outreach.lists')}</span><span className="ot-row__sub"><span>{wt('outreach.lists.whoElse', { count: lists.data ? wt('outreach.who', { count: fmt(all.length), noun: wt('outreach.listsWord', { n: all.length }) }) : lists.isError ? wt('outreach.unavailable') : loading() })}</span></span></span></Link></li>
            <TemplatesRow />
          </ul>
          <UnsentList blasts={blasts.data?.blasts} kind={EMAIL_KINDS} emailConfigured={emailConfigured} canWrite={canWrite} onResent={setResult} />
          <TestingList blasts={blasts.data?.blasts} kind={EMAIL_KINDS} skip={result?.id} />
          <LastSent blasts={blasts.data?.blasts} kind={EMAIL_KINDS} skip={result?.id} emailConfigured={emailConfigured} canWrite={canWrite} />
        </>
      )}
      {!composing && <More>
        <EmailStatus configured={emailConfigured} />
        <section className="ot-sec" aria-label={wt('outreach.past.title')}>
          <h2 className="ot-sec-h">{wt('outreach.past.title')}</h2>
          {blasts.isError && <p className="error">{blasts.error.message}</p>}
          <PastList blasts={blasts.data?.blasts} loading={blasts.isPending} kindFilter={EMAIL_KINDS}
            emailConfigured={emailConfigured} canWrite={canWrite} />
          <OpensNote />
        </section>
        <Subscribers subs={subs} canWrite={canWrite} toast={toast} />
      </More>}
    </>
  );
}

// The newsletter's subscribers: who, from where; add one; remove one.
function Subscribers({ subs, canWrite, toast }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [removing, setRemoving] = useState(null);
  const act = useAction(() => {
    queryClient.invalidateQueries({ queryKey: ['subscriptions'] });
    queryClient.invalidateQueries({ queryKey: ['brief'] });
  });

  const list = subs.data?.subscriptions ?? [];
  const subscribed = subs.data?.subscribed ?? null;
  const unsubscribed = subs.data?.unsubscribed ?? 0;
  // Subscribed, but the address bounced for good or reported spam: nothing emails it.
  const stopped = subs.data?.emailable != null && subscribed != null ? subscribed - subs.data.emailable : 0;
  const visible = showAll ? list : list.slice(0, 50);

  const add = async (e) => {
    e.preventDefault();
    const res = await act.run('subscription.add', { email: email.trim(), name: name.trim() || undefined });
    if (!res) return;
    toast(`Added ${email.trim()}`);
    setEmail(''); setName('');
  };
  // Off the list is for good from here: only they can rejoin (signup page),
  // so Remove asks first and there is no Re-subscribe.
  const remove = async (s) => {
    const res = await act.run('subscription.remove', { id: s.id });
    setRemoving(null);
    if (res) toast(`Unsubscribed ${s.email}`);
  };

  return (
        <section className="ot-sec" aria-label={wt('outreach.subs.title')}>
          <h2 className="ot-sec-h">{wt('outreach.subs.title')} <span className="ot-count">{subs.isPending ? loading() : subscribed == null ? '' : fmt(subscribed)}{stopped > 0 && ` · ${wt('outreach.subs.cantEmailCount', { count: fmt(stopped) })}`}{unsubscribed > 0 && ` · ${wt('outreach.subs.unsubscribedCount', { count: fmt(unsubscribed) })}`}</span></h2>
          {subs.isError && <p className="error" role="alert"><Unavailable onRetry={() => subs.refetch()} /></p>}
          {list.length === 0 && subs.isSuccess && <p className="ot-empty">{wt('outreach.subs.none')}</p>}
          {list.length > 0 && (
            <ul className="ot-list">
              {visible.map((s) => (
                <li key={s.id} className="ot-item" data-tone={s.status !== 'subscribed' ? 'past' : undefined}>
                  <div className="ot-row ot-row--static">
                    <span className="ot-row__main">
                      <span className="ot-row__name ot-email">{s.email}</span>
                      <span className="ot-row__sub">
                        {s.name && <span>{s.name}</span>}
                        {sourceLabel(s.source) && <span>{sourceLabel(s.source)}</span>}
                        <span>{s.status === 'subscribed' || !s.unsubscribed_at ? fmtDay(s.created_at) : wt('outreach.subs.left', { day: fmtDay(s.unsubscribed_at) })}</span>
                        {/* Still on the list, but the address bounced for good or reported spam: nothing emails it. */}
                        {s.status === 'subscribed' && s.can_email === false && <StatusChip status="failed" label={wt('outreach.subs.cantEmail')} />}
                      </span>
                    </span>
                    {s.status !== 'subscribed' && <StatusChip status={s.status} />}
                    {canWrite && s.status === 'subscribed' && removing !== s.id && (
                      <button type="button" className="btn btn-quiet ot-btn-tap" disabled={act.busy} onClick={() => setRemoving(s.id)}>{wt('outreach.subs.remove')}</button>
                    )}
                  </div>
                  {removing === s.id && (
                    <div className="ot-confirm" role="group" aria-label={wt('outreach.subs.confirmAria')}>
                      <span>{wt('outreach.subs.confirm')}</span>
                      <button type="button" className="btn btn-quiet ot-btn-tap" disabled={act.busy} onClick={() => remove(s)}>{wt('outreach.yes')}</button>
                      <button type="button" className="btn btn-quiet ot-btn-tap" onClick={() => setRemoving(null)}>{wt('outreach.no')}</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {list.length > 50 && !showAll && (
            <button type="button" className="btn btn-quiet ot-btn-tap" onClick={() => setShowAll(true)}>{wt('outreach.subs.showAll', { count: list.length })}</button>
          )}
          {canWrite && (
            <form className="ot-inline-add" onSubmit={add}>
              <div className="field">
                <label htmlFor="sub-email">{wt('outreach.subs.addEmail')}</label>
                <input id="sub-email" className="input" type="email" required maxLength={320} autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.org" />
              </div>
              <div className="field">
                <label htmlFor="sub-name">{wt('outreach.subs.name')}</label>
                <input id="sub-name" className="input" maxLength={300} value={name} onChange={(e) => setName(e.target.value)} placeholder={wt('outreach.subs.optional')} />
              </div>
              <button type="submit" className="btn ot-solid ot-btn-tap" disabled={act.busy || !email.trim()}>{wt('outreach.subs.add')}</button>
              {act.error && <span className="error">{act.error}</span>}
            </form>
          )}
        </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TEXTING — texts to a list, the replies, phone banks
// ─────────────────────────────────────────────────────────────────────────────
function TextingTab(props) {
  const unread = Number(useTextingStatus(props.me).data?.unread) || 0;
  return (
    <>
      {!props.creating && (
        <ul className="ot-list ot-texting-links">
          <li className="ot-item"><Link className="ot-row" to="/inbox"><span className="ot-row__main"><span className="ot-row__name">{unread > 0 ? wt('outreach.texting.inboxNew', { count: <strong key="count" className="mono">{unread}</strong> }) : wt('outreach.texting.inbox')}</span><span className="ot-row__sub"><span>{wt('outreach.texting.inboxSub')}</span></span></span></Link></li>
          <li className="ot-item"><Link className="ot-row" to="/banks"><span className="ot-row__main"><span className="ot-row__name">{wt('outreach.texting.banks')}</span><span className="ot-row__sub"><span>{wt('outreach.texting.banksSub')}</span></span></span></Link></li>
          <li className="ot-item"><Link className="ot-row" to="/calls?channel=text"><span className="ot-row__main"><span className="ot-row__name">{wt('outreach.texting.oneByOne')}</span><span className="ot-row__sub"><span>{wt('outreach.texting.oneByOneSub')}</span></span></span></Link></li>
          <li className="ot-item"><Link className="ot-row" to="/inbox/settings"><span className="ot-row__main"><span className="ot-row__name">{wt('outreach.texting.settings')}</span><span className="ot-row__sub"><span>{wt('outreach.texting.settingsSub')}</span></span></span></Link></li>
        </ul>
      )}
      <ListBlastTab kind="texts" {...props} />
    </>
  );
}

// Email & texting: on or off, said once. They're switched on where base.win
// is hosted, not here — so the line says who to ask.
function Connections({ focus, isManager }) {
  // A side read of Today's brief (its time isn't this screen's, KeptCopies.js).
  const brief = useQuery({ queryKey: ['brief'], queryFn: () => apiGet('/brief'), staleTime: Infinity, meta: { side: true } });
  const p = brief.data?.providers;
  const ref = useRef(null);
  // Arriving from a "Connect" link: bring this section into view.
  useEffect(() => {
    if (focus && p && ref.current?.scrollIntoView) ref.current.scrollIntoView({ block: 'center' });
  }, [focus, p]);
  if (!p) return null;
  return (
    <section ref={ref} className="ot-sec" aria-label={wt('outreach.connectPage.aria')} id="connect">
      <h2 className="ot-sec-h">{wt('outreach.connectPage.title')}</h2>
      <p className="ot-pay">
        <span className="ot-status-dot" data-status={p.email ? 'sent' : 'queued'} aria-hidden="true" />
        {p.email ? wt('outreach.status.email') : wt('outreach.connectPage.noEmail')}
      </p>
      <p className="ot-pay">
        <span className="ot-status-dot" data-status={p.text ? 'sent' : 'queued'} aria-hidden="true" />
        {p.text ? wt('outreach.status.texting') : wt('outreach.connectPage.noTexting')}
      </p>
      {(!p.email || !p.text) && <p className="ot-note">{isManager ? wt('outreach.connectPage.setUp', { link: <Link key="link" to="/settings/services">{wt('outreach.connectPage.services')}</Link> }) : wt('outreach.connectPage.askOwner')}</p>}
    </section>
  );
}

// The campaign's own site: public pages link back to it. Managers set it.
function SiteSettings({ toast, current }) {
  const queryClient = useQueryClient();
  const [site, setSite] = useState(current);
  const act = useAction(() => queryClient.invalidateQueries({ queryKey: ['me'] }));
  useEffect(() => { setSite(current); }, [current]);
  // Accept a bare domain ("imaginesurrey.ca") and store a real link.
  const normalized = (() => {
    const v = site.trim();
    return v && !/^https?:\/\//i.test(v) ? `https://${v}` : v;
  })();
  const save = async (e) => {
    e.preventDefault();
    const v = normalized;
    const res = await act.run('workspace.update', { website: v });
    if (!res) return;
    setSite(v);
    toast(v ? wt('outreach.site.saved') : wt('outreach.site.cleared'));
  };
  return (
    <form className="ot-inline-add ot-sec" onSubmit={save}>
      <div className="field">
        <label htmlFor="ws-site">{wt('outreach.site.label')}</label>
        <input id="ws-site" className="input mono" type="text" inputMode="url" autoComplete="url"
          autoCapitalize="none" spellCheck={false} value={site} maxLength={500}
          onChange={(e) => setSite(e.target.value)} placeholder={BRAND.sitePlaceholder} />
      </div>
      <button type="submit" className="btn ot-solid ot-btn-tap" disabled={act.busy || normalized === current}>
        {act.busy ? wt('outreach.compose.saving') : wt('outreach.site.save')}
      </button>
      {act.error && <span className="error">{act.error}</span>}
    </form>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CONNECTIONS — email & texting, and the campaign's website address
// ─────────────────────────────────────────────────────────────────────────────
function ConnectTab({ me, canWrite, toast }) {
  const isManager = me.role === 'manager';
  const [params] = useSearchParams();
  const connect = params.get('connect') === '1';
  const site = me.workspace.settings?.website || '';
  return (
    <>
      <Connections focus={connect} isManager={isManager} />
      {canWrite && isManager && <SiteSettings toast={toast} current={site} />}
      {canWrite && !isManager && !site && <p className="ot-note">{wt('outreach.site.none')}</p>}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The screen
// ─────────────────────────────────────────────────────────────────────────────
export default function Outreach() {
  const { me } = useOutletContext();
  const { tab } = useParams();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const canWrite = DESK_ROLES.includes(me.role);
  // A volunteer or candidate granted Outreach writes posts to share (the
  // server lets them: share.kit.*); email and texting stay the desk's here.
  const sharer = canWrite || (Array.isArray(me.areas) && me.areas.includes('outreach'));
  const tabs = canWrite ? TABS : TABS.filter((t) => VOLUNTEER_TABS.has(t.key) || (sharer && t.key === 'sharing'));
  const home = canWrite ? '/outreach/email' : sharer ? '/outreach/sharing' : '/outreach/connect';
  const mayMake = canWrite || (sharer && tab === 'sharing');
  const creating = mayMake && params.get('new') === '1';
  // Sharing's header button only when a post can be made and none is open:
  // while the website isn't set up, "Set it up" is the one thing to do, and
  // an open post's Save is the screen's one primary (SharingTab.jsx).
  const kits = useQuery({ queryKey: ['share', 'kits'], queryFn: () => apiGet('/share/kits'), enabled: tab === 'sharing' && mayMake });
  const sharingBusy = tab === 'sharing' && (kits.data?.ready !== true || Boolean(params.get('kit')));
  const openNew = () => setParams({ new: '1' });
  const closeNew = () => setParams({}, { replace: true });

  if (!tab) return <Navigate to={home} replace />;
  if (MOVED[tab]) {
    const to = MOVED[tab].startsWith('/') ? MOVED[tab] : `/outreach/${MOVED[tab]}`;
    return <Navigate to={`${to}${params.toString() ? `?${params}` : ''}`} replace />;
  }
  // Where email and texting stand (and the website address): not a tab,
  // but where "Connect" links land.
  if (tab === 'connect') {
    return (
      <div className="ot-page">
        <div className="ot-top"><h1>{wt('outreach.connectPage.title')}</h1></div>
        {canWrite && <p className="ot-note"><Link to="/outreach/email">{wt('outreach.back')}</Link></p>}
        <ConnectTab me={me} canWrite={canWrite} toast={toast.show} />
      </div>
    );
  }
  // The campaign's email templates: their own page, like connect.
  if (tab === 'templates') {
    if (!canWrite) return <Navigate to={home} replace />;
    return <TemplatesScreen use="email" />;
  }
  if (!tabs.some((t) => t.key === tab)) return <Navigate to={home} replace />;

  const primary = mayMake && !creating && !sharingBusy ? PRIMARY[tab] : null;
  const tabProps = { me, canWrite, creating, onClose: closeNew, toast: toast.show };

  return (
    <div className="ot-page">
      <div className="ot-top">
        <h1>{wt('outreach.title')}</h1>
        {primary && (
          <button type="button" className="btn btn-primary ot-btn-tap" onClick={openNew}>{primary}</button>
        )}
      </div>

      <nav className="ot-tabs" aria-label={wt('outreach.tabsAria')} style={{ '--ot-tabs': tabs.length }}>
        {tabs.map((t) => (
          <Link key={t.key} to={`/outreach/${t.key}`} className={`ot-tab${tab === t.key ? ' active' : ''}`}
            aria-current={tab === t.key ? 'page' : undefined}>
            <span className="ot-tab-icon"><TabIcon name={t.key} /></span>
            <span className="ot-tab-label">{t.label}</span>
          </Link>
        ))}
      </nav>

      {tab === 'email' && <EmailTab {...tabProps} />}
      {tab === 'texting' && <TextingTab {...tabProps} />}
      {tab === 'sharing' && <SharingTab {...tabProps} />}
      {canWrite && !creating && tab === 'email' && <LaddersLink />}

      {toast.msg && (
        <div className="toast ot-toast" role="status">
          <span>{toast.msg}</span>
          <button type="button" className="btn ot-btn-tap" onClick={toast.clear}>{wt('outreach.ok')}</button>
        </div>
      )}
    </div>
  );
}
