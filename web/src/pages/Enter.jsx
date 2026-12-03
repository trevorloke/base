// base.win support's way in from the control centre (ops.base.win): the
// desk's /enter#t=<token>. The token is read from the fragment and dropped
// from the address before anything is asked (it stays out of history and
// never reaches a server log); it goes to the server by POST only, from this
// same origin (server/routes/auth.js /operator). A campaign with a manager
// of its own lets support in only on a visit a manager approved
// (server/ext/operator/visits.js): with none, the answer is 'ask', and this
// page asks why, then sends the reason with the same token while it's still
// good — a manager of the campaign approves it. Then — for a first manager's
// invite — the invite, as support, and a full load of the desk, so nothing
// an earlier sign-in kept on this browser is read as this one's (main.jsx).
import { useEffect, useId, useRef, useState } from 'react';
import { apiPost, action, ApiError, noAnswer } from '../api.js';
import { adminHref, fieldHref, mayAdmin } from '../mode.js';
import AuthPage from '../components/AuthPage.jsx';
import '../components/operator.css';
import { t } from '../support-words.js';

export const OPS_INVITE = 'opsInvite';
const WORDS = {
  entry: 'That link has run out. Open the desk again from the control centre.',
  off: 'This campaign has turned off base.win sign-in. A manager can turn it on in Settings → Members.',
  'email-taken': 'An account with your email is here but isn’t on the team. A manager can invite it again.',
  'not-ready': 'base.win sign-in isn’t set up on this server yet.',
};
const NOTHING = 'Nothing to open here.';
const REASON_MAX = 500;
const VOLUNTEER = 'You’re in as a volunteer here. A manager can change your role in Settings → Members.';

// Once, before anything is asked: the token, and the address without it.
const takeToken = () => {
  if (typeof window === 'undefined') return '';
  const m = /(?:^#|&)t=(bw-entry\.v1\.[A-Za-z0-9_.-]+)(?:&|$)/.exec(window.location.hash || '');
  window.history.replaceState(null, '', window.location.pathname);
  return m ? m[1] : '';
};

export default function Enter() {
  const tokenRef = useRef(null);
  if (tokenRef.current === null) tokenRef.current = takeToken();
  const [state, setState] = useState(tokenRef.current ? { busy: true } : { error: NOTHING });
  const asked = useRef(false);

  useEffect(() => {
    const token = tokenRef.current;
    if (!token || asked.current) return;
    asked.current = true;
    (async () => {
      let me;
      try {
        me = await apiPost('/auth/operator', { token });
      } catch (err) {
        const code = err instanceof ApiError ? err.body?.code : null;
        if (code === 'ask') { setState({ ask: true }); return; }
        setState({ error: WORDS[code] || (err instanceof ApiError && !noAnswer(err) ? err.message : 'base.win isn’t answering right now. Open the desk again in a minute.') });
        return;
      }
      if (!mayAdmin(me)) { setState({ volunteer: true }); return; }
      if (me.invite?.email) {
        let said;
        try {
          const r = await action('member.invite', { email: me.invite.email, role: 'manager' });
          said = { email: r.invite.email, role: r.invite.role, joinUrl: r.joinUrl, emailStatus: r.email };
        } catch (err) {
          // Already on the team counts as done; anything else is said on Members.
          said = err instanceof ApiError && err.status === 409 ? { email: me.invite.email, done: true } : { email: me.invite.email, error: err.message };
        }
        try { sessionStorage.setItem(OPS_INVITE, JSON.stringify(said)); } catch { /* private mode: Members lists the invite anyway */ }
      }
      window.location.replace(adminHref(me.go === '/desk/settings/members' ? '/settings/members' : '/'));
    })();
  }, []);

  const send = async (reason) => {
    setState({ ask: true, sending: true, reason });
    try {
      await apiPost('/auth/operator', { token: tokenRef.current, reason });
      setState({ asked: true });
    } catch (err) {
      const code = err instanceof ApiError ? err.body?.code : null;
      if (code === 'reason') { setState({ ask: true, reason, error: err.message }); return; }
      setState({ error: WORDS[code] || (err instanceof ApiError && !noAnswer(err) ? err.message : 'base.win isn’t answering right now. Open the desk again in a minute.') });
    }
  };

  let body;
  if (state.busy) body = <p className="op-enter-line" role="status">Opening the desk…</p>;
  else if (state.volunteer) {
    body = (
      <>
        <p className="op-enter-line" role="status">{VOLUNTEER}</p>
        <p><a className="op-quiet" href={fieldHref('/')}>Open the field app</a></p>
      </>
    );
  } else if (state.ask) {
    body = <AskVisit state={state} onSend={send} />;
  } else if (state.asked) {
    body = <p className="op-enter-line" role="status">{t('support.ask.asked')}</p>;
  } else {
    body = (
      <>
        <p className="op-enter-line" role="alert">{state.error}</p>
        <p><a className="op-quiet" href={adminHref('/login')}>Sign in another way</a></p>
      </>
    );
  }
  return (
    <AuthPage>
      <h1>base.win support</h1>
      <div aria-live="polite">{body}</div>
    </AuthPage>
  );
}

// Why support needs a visit: sent with the token the page was handed (it
// lasts a minute or so; if it runs out, the control centre makes another).
function AskVisit({ state, onSend }) {
  const [reason, setReason] = useState(state.reason || '');
  const id = useId();
  const typed = reason.trim();
  return (
    <form className="op-ask" onSubmit={(e) => { e.preventDefault(); if (typed) onSend(typed); }}>
      <p className="op-enter-line" id={`${id}-why`}>{t('support.ask.why')}</p>
      <label htmlFor={id}>{t('support.ask.label')}</label>
      <textarea id={id} className="op-reason" rows={3} maxLength={REASON_MAX} value={reason} required
        aria-describedby={`${id}-why`} onChange={(e) => setReason(e.target.value)} disabled={state.sending} />
      {state.error && <p className="error" role="alert">{state.error}</p>}
      <p><button type="submit" className="btn" disabled={!typed || state.sending}>{state.sending ? t('support.ask.sending') : t('support.ask.send')}</button></p>
    </form>
  );
}
