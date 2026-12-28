// Settings → Languages (a manager; server/ext/langreview): each language
// base.win has drafted words for, with the app's words to read beside
// their English, Approve, and the switch that lets members pick it.
// Nothing shows to anyone before the approval.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { t } from '../settings-words.js';

const textOf = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).join(' · ') : '');

function Words({ code, label }) {
  const q = useQuery({ queryKey: ['i18n-language', code, 'app'], queryFn: () => apiGet(`/i18n/languages/${code}/app`) });
  if (q.isPending) return <p className="muted">{t('settings.languages.loading')}</p>;
  if (q.isError) return <p className="error" role="alert">{t('settings.languages.failed')}</p>;
  return (
    <table className="al-words">
      <thead><tr><th scope="col">{t('settings.languages.english')}</th><th scope="col">{t('settings.languages.theirs', { language: label })}</th></tr></thead>
      <tbody>
        {q.data.words.map((w) => (
          <tr key={w.key}><td lang="en">{textOf(w.english)}</td><td lang={code} dir={q.data.dir === 'rtl' ? 'rtl' : undefined}>{textOf(w.text)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function Language({ l }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState(null);
  const [err, setErr] = useState(null);
  const app = l.parts.app;
  const approved = Boolean(app.approved_at);
  const run = async (name, input, words) => {
    setBusy(true);
    setErr(null);
    try {
      await action(name, input);
      setSaid(words);
      setRead(false);
      await Promise.all([qc.invalidateQueries({ queryKey: ['i18n-languages'] }), qc.invalidateQueries({ queryKey: ['i18n-offered'] })]);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const chip = l.on ? [t('settings.languages.on'), 'chip-ok'] : approved ? [t('settings.languages.approved'), 'ops-chip-muted'] : [t('settings.languages.notApproved'), 'ops-chip-muted'];
  return (
    <li className="card al-lang">
      <div className="al-lang__top">
        <span className="al-lang__label" lang={l.code}>{l.label}</span>
        <span className="al-lang__name">{l.name}</span>
        <span className={`chip ${chip[1]}`}>{chip[0]}</span>
      </div>
      <p className="muted">
        {t('settings.languages.words', { n: app.words, total: app.of })}
        {l.dir === 'rtl' && <> · {t('settings.languages.rtl')}</>}
      </p>
      {approved && app.waiting > 0 && <p className="wb-warn" role="status">{t('settings.languages.waiting', { n: app.waiting })}</p>}
      <div className="ops-actions">
        <button type="button" className="btn btn-quiet ops-tap" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('settings.languages.hide') : t('settings.languages.read')}
        </button>
        {approved && !l.on && <button type="button" className="btn btn-primary ops-tap" disabled={busy} onClick={() => run('language.switch', { lang: l.code, on: true }, t('settings.languages.saidOn', { language: l.label }))}>{t('settings.languages.switchOn')}</button>}
        {l.on && <button type="button" className="btn ops-tap" disabled={busy} onClick={() => run('language.switch', { lang: l.code, on: false }, t('settings.languages.saidOff', { language: l.label }))}>{t('settings.languages.switchOff')}</button>}
        {approved && <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => run('language.withdraw', { lang: l.code, part: 'app' }, t('settings.languages.saidWithdrawn'))}>{t('settings.languages.withdraw')}</button>}
      </div>
      {open && <Words code={l.code} label={l.label} />}
      {open && app.words > 0 && (!approved || app.waiting > 0) && (
        <div className="al-approve">
          <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /> <span>{t('settings.languages.confirm')}</span></label>
          <button type="button" className="btn btn-primary ops-tap" disabled={busy || !read} onClick={() => run('language.approve', { lang: l.code, part: 'app' }, t('settings.languages.saidApproved'))}>
            {approved ? t('settings.languages.approveAgain') : t('settings.languages.approve')}
          </button>
        </div>
      )}
      {said && <p role="status">{said}</p>}
      {err && <p className="error" role="alert">{err}</p>}
    </li>
  );
}

export default function AppLanguages() {
  const q = useQuery({ queryKey: ['i18n-languages'], queryFn: () => apiGet('/i18n/languages') });
  return (
    <div className="al-page">
      <p className="muted">{t('settings.languages.help')}</p>
      {q.isPending && <p className="muted">{t('settings.languages.loading')}</p>}
      {q.isError && <p className="error" role="alert">{t('settings.languages.failed')}</p>}
      {q.data && !q.data.languages.length && <p className="card">{t('settings.languages.none')}</p>}
      {q.data && q.data.languages.length > 0 && <ul className="al-list">{q.data.languages.map((l) => <Language key={l.code} l={l} />)}</ul>}
    </div>
  );
}
