// A member's own language (Profile): shown only when the campaign offers
// one besides English (server/ext/langreview). The choice is kept in this
// browser; the Shell is keyed by the language, so every screen is drawn
// again in it.
import { useId, useState } from 'react';
import { apiGet } from '../api.js';
import { savedLanguage, setLanguage, useAppLanguage } from '../i18n.js';
import { t } from '../settings-words.js';

export default function LanguageCard({ me }) {
  const { lang, offered } = useAppLanguage(me, apiGet);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = useId();
  if (offered.length < 2) return null;
  const pick = async (e) => {
    const code = e.target.value;
    setBusy(true);
    setFailed(false);
    const got = await setLanguage(code, (c) => apiGet(`/i18n/words?lang=${encodeURIComponent(c)}`));
    setFailed(got !== code);
    setBusy(false);
  };
  return (
    <section className="card me-lang" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{t('settings.language.title')}</h2>
      <p className="muted">{t('settings.language.what')}</p>
      <label className="field" htmlFor={`${id}-pick`}>
        <span>{t('settings.language.label')}</span>
        <select id={`${id}-pick`} className="input" value={busy ? savedLanguage() : lang} disabled={busy} onChange={pick}>
          {offered.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.label}</option>)}
        </select>
      </label>
      {busy && <p className="muted" role="status">{t('settings.language.switching')}</p>}
      {failed && <p className="error" role="alert">{t('settings.language.failed')}</p>}
    </section>
  );
}
