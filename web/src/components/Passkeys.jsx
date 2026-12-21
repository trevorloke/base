// Passkeys (server: ext/passkeys, lib/passkeys.js, routes/auth.js): sign in
// with the device's own lock, no password and no code.
//   PasskeySignIn   the button under the sign-in form (pages/Login.jsx)
//   PasskeyCard     Your profile: the person's passkeys, add one (the
//                   password again, and a code when two-step sign-in is on),
//                   remove one
// Shown only where the browser can make and use passkeys (a secure address).
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { makeT } from '@base-win/shared/i18n/t.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import english from '@base-win/shared/i18n/en/profile.js';
import { action, apiGet, apiPost } from '../api.js';
import { NeedsSignalLine, useOnline } from './NoSignal.jsx';
import './two-step.css';

const t = makeT('en', { english });
const fmt = makeFormat('en');
// The server's words, as a sentence.
const said = (m) => { const s = String(m || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
// The device's own "no" (the person closed its sheet, or it timed out).
const cancelled = (err) => err?.name === 'NotAllowedError' || err?.name === 'AbortError';

export const passkeysHere = () => typeof window !== 'undefined' && Boolean(window.PublicKeyCredential) && window.isSecureContext;

export function PasskeySignIn({ onSignedIn, style }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const online = useOnline();
  if (!passkeysHere()) return null;
  const go = async () => {
    setBusy(true); setError(null);
    try {
      const { options, ticket } = await apiPost('/auth/passkey/start', {});
      const response = await startAuthentication({ optionsJSON: options });
      onSignedIn(await apiPost('/auth/passkey', { ticket, response }));
    } catch (err) {
      setError(cancelled(err) ? t('profile.passkey.cancelled') : err.message);
    } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className="btn" style={style} disabled={busy || !online} onClick={go}>
        {busy ? t('profile.passkey.signingIn') : t('profile.passkey.signIn')}
      </button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

export function PasskeyCard({ me }) {
  const qc = useQueryClient();
  const online = useOnline();
  const q = useQuery({ queryKey: ['passkeys'], queryFn: () => apiGet('/passkeys') });
  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  if (!passkeysHere()) return null;
  const needCode = Boolean(me?.two_step?.on);
  const list = q.data?.passkeys || [];
  const refresh = () => qc.invalidateQueries({ queryKey: ['passkeys'] });

  const add = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setNote(null);
    try {
      const { options, ticket } = await action('passkey.begin', { password, ...(needCode ? { code: code.trim() } : {}) });
      const response = await startRegistration({ optionsJSON: options });
      await action('passkey.add', { ticket, response, name: name.trim() || t('profile.passkey.defaultName') });
      setAdding(false); setPassword(''); setCode(''); setName('');
      setNote(t('profile.passkey.done'));
      await refresh();
    } catch (err) {
      setError(cancelled(err) ? t('profile.passkey.cancelled') : said(err.message));
    } finally { setBusy(false); }
  };
  const remove = async (id) => {
    setError(null); setNote(null);
    try { await action('passkey.remove', { id }); setNote(t('profile.passkey.removed')); await refresh(); } catch (err) { setError(said(err.message)); }
  };

  return (
    <section className="ts-card" aria-labelledby="pk-title">
      <div className="ts-head"><h2 className="ts-h" id="pk-title">{t('profile.passkey.title')}</h2></div>
      <p className="ts-line">{t('profile.passkey.what')}</p>
      {q.isError && <p className="error">{q.error.message}</p>}
      {q.data && !list.length && <p className="ts-line muted">{t('profile.passkey.none')}</p>}
      {list.length > 0 && (
        <ul className="pk-list">
          {list.map((k) => (
            <li key={k.id} className="pk-row">
              <span className="pk-name">{k.name}</span>
              <span className="pk-when muted">
                {k.last_used_at ? t('profile.passkey.used', { when: fmt.date(k.last_used_at) }) : t('profile.passkey.added', { when: fmt.date(k.created_at) })}
              </span>
              <button type="button" className="btn-link" aria-label={t('profile.passkey.removeLabel', { name: k.name })}
                disabled={!online} onClick={() => remove(k.id)}>{t('profile.passkey.remove')}</button>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="ts-line ts-note" role="status">{note}</p>}
      {adding ? (
        <form className="ts-form" onSubmit={add}>
          <p className="ts-line">{needCode ? t('profile.passkey.confirmCode') : t('profile.passkey.confirm')}</p>
          <div className="field">
            <label htmlFor="pk-password">{t('profile.passkey.password')}</label>
            <input id="pk-password" className="input" type="password" autoComplete="current-password" required
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {needCode && (
            <div className="field ts-field">
              <label htmlFor="pk-code">{t('profile.passkey.code')}</label>
              <input id="pk-code" className="input ts-code" autoComplete="one-time-code" inputMode="numeric" maxLength={9} required
                value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label htmlFor="pk-name">{t('profile.passkey.name')}</label>
            <input id="pk-name" className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="ts-row">
            <button type="submit" className="btn btn-primary ts-btn" disabled={busy || !online || !password}>
              {busy ? t('profile.passkey.adding') : t('profile.passkey.add')}
            </button>
            <button type="button" className="btn ts-btn" onClick={() => { setAdding(false); setError(null); }}>{t('profile.passkey.cancel')}</button>
          </div>
        </form>
      ) : (
        <>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="button" className="btn ts-main" disabled={!online} onClick={() => { setAdding(true); setNote(null); }}>{t('profile.passkey.add')}</button>
        </>
      )}
      {!online && <NeedsSignalLine>{t('profile.passkey.needsSignal')}</NeedsSignalLine>}
    </section>
  );
}
