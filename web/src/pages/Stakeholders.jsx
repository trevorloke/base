// The stakeholder map (server/ext/stakeholders, build plan WP-18): the
// organizations a campaign is building a relationship with, in four
// columns by level. Each card says who leads it, when the campaign was last
// in touch and what comes next; one that has gone quiet is marked. The desk
// adds, changes and removes them here, and "We were in touch today" moves
// the date without opening a form.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/stakeholders.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import './stakeholders.css';

const t = liveT(english);
export const STAKEHOLDERS_KEY = ['stakeholders'];
const EMPTY = { id: null, organization: '', tag: '', level: 'watching', lead_user: '', next_step: '' };

const touchWords = (s) => (s.days == null ? t('stakeholders.touch.never')
  : s.days === 0 ? t('stakeholders.touch.today') : t('stakeholders.touch.days', { n: s.days }));

function Card({ s, busy, onTouch, onEdit, onRemove }) {
  // Removing asks once more, on the card itself.
  const [sure, setSure] = useState(false);
  return (
    <li className="stake-card" data-testid="stake-card" data-quiet={s.quiet ? 'yes' : undefined}>
      <div className="stake-card__head">
        <h3 className="stake-card__name">{s.organization}</h3>
        {s.tag && <span className="stake-card__tag">{s.tag}</span>}
      </div>
      <p className="stake-card__lead">{s.lead ? t('stakeholders.lead', { name: s.lead.name }) : t('stakeholders.noLead')}</p>
      <p className="stake-card__touch" data-quiet={s.quiet ? 'yes' : undefined}>
        {touchWords(s)}{s.quiet && s.days != null ? ` · ${t('stakeholders.quiet')}` : ''}
      </p>
      <p className="stake-card__next">{s.next_step ? t('stakeholders.next', { step: s.next_step }) : t('stakeholders.noNext')}</p>
      <div className="stake-card__acts">
        {s.days !== 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => onTouch(s)}>{t('stakeholders.touched')}</button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => onEdit(s)}>{t('stakeholders.edit')}</button>
        {!sure && <button type="button" className="btn" disabled={busy} onClick={() => setSure(true)}>{t('stakeholders.remove')}</button>}
      </div>
      {sure && (
        <div className="stake-card__acts" role="group" aria-label={t('stakeholders.remove.sure', { name: s.organization })}>
          <p className="stake-card__sure">{t('stakeholders.remove.sure', { name: s.organization })}</p>
          <button type="button" className="btn stake-btn-danger" data-testid="stake-remove-yes" disabled={busy} onClick={() => onRemove(s)}>{t('stakeholders.remove.yes')}</button>
          <button type="button" className="btn" onClick={() => setSure(false)}>{t('stakeholders.cancel')}</button>
        </div>
      )}
    </li>
  );
}

export default function Stakeholders() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: STAKEHOLDERS_KEY, queryFn: ({ signal }) => apiGet('/stakeholders', { signal }) });
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const formRef = useRef(null);
  const data = q.data;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  useEffect(() => { if (form.id) formRef.current?.querySelector('input')?.focus(); }, [form.id]);

  const run = async (name, input, after) => {
    setBusy(true); setError(null);
    try {
      await action(name, input);
      after?.();
      await qc.invalidateQueries({ queryKey: STAKEHOLDERS_KEY });
    } catch (e) {
      setError(noAnswer(e) ? t('stakeholders.failed') : e.message);
    }
    setBusy(false);
  };
  const save = (e) => {
    e.preventDefault();
    run('stakeholder.save', {
      id: form.id || undefined,
      organization: form.organization,
      tag: form.tag || null,
      level: form.level,
      lead_user: form.lead_user || null,
      next_step: form.next_step || null,
    }, () => setForm(EMPTY));
  };
  const edit = (s) => setForm({ id: s.id, organization: s.organization, tag: s.tag || '', level: s.level, lead_user: s.lead?.id || '', next_step: s.next_step || '' });
  const remove = (s) => run('stakeholder.remove', { id: s.id });

  return (
    <div className="page stake-page">
      <Link className="ops-back" to="/">{t('stakeholders.back')}</Link>
      <h1>{t('stakeholders.title')}</h1>
      <p className="stake-about">{t('stakeholders.about')}</p>
      {q.isPending && <p>{t('stakeholders.loading')}</p>}
      {q.isError && <p className="error" role="alert">{t('stakeholders.failed')}</p>}
      {data && data.stakeholders.length === 0 && <p data-testid="stake-empty">{t('stakeholders.empty')}</p>}
      {data && data.stakeholders.length > 0 && (
        <>
          <p className="stake-sum" data-testid="stake-sum">
            <span>{t('stakeholders.summary', { n: data.stakeholders.length })}</span>
            <span data-warn={data.quiet > 0 ? 'yes' : undefined}>
              {data.quiet > 0 ? t('stakeholders.quiet.total', { n: data.quiet, days: data.quiet_days }) : t('stakeholders.quiet.none')}
            </span>
            {data.no_lead > 0 && <span>{t('stakeholders.noLead.total', { n: data.no_lead })}</span>}
          </p>
          <div className="stake-map">
            {data.levels.map((level) => {
              const mine = data.stakeholders.filter((s) => s.level === level);
              return (
                <section key={level} className="stake-col" data-testid={`stake-col-${level}`}>
                  <h2>{t(`stakeholders.level.${level}`)} <span className="stake-col__n">{mine.length}</span></h2>
                  <p className="stake-col__what">{t(`stakeholders.level.${level}.what`)}</p>
                  {mine.length === 0 ? <p className="stake-col__none">{t('stakeholders.none')}</p> : (
                    <ul className="stake-list">
                      {mine.map((s) => (
                        <Card key={s.id} s={s} busy={busy} onEdit={edit} onRemove={remove}
                          onTouch={(x) => run('stakeholder.touch', { id: x.id })} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
      {data && (
        <form onSubmit={save} ref={formRef}>
          <fieldset className="stake-form" data-testid="stake-form">
            <legend>{form.id ? t('stakeholders.edit.h', { name: form.organization }) : t('stakeholders.add.h')}</legend>
            <label>
              {t('stakeholders.f.organization')}
              <input id="stake-organization" value={form.organization} onChange={set('organization')} maxLength={120} required />
            </label>
            <label>
              {t('stakeholders.f.tag')}
              <input id="stake-tag" value={form.tag} onChange={set('tag')} maxLength={40} aria-describedby="stake-tag-hint" />
              <span className="stake-form__hint" id="stake-tag-hint">{t('stakeholders.f.tag.hint')}</span>
            </label>
            <label>
              {t('stakeholders.f.level')}
              <select id="stake-level" value={form.level} onChange={set('level')}>
                {data.levels.map((l) => <option key={l} value={l}>{t(`stakeholders.level.${l}`)}</option>)}
              </select>
            </label>
            <label>
              {t('stakeholders.f.lead')}
              <select id="stake-lead" value={form.lead_user} onChange={set('lead_user')}>
                <option value="">{t('stakeholders.f.lead.none')}</option>
                {data.team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
            <label>
              {t('stakeholders.f.next')}
              <input id="stake-next" value={form.next_step} onChange={set('next_step')} maxLength={280} />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="stake-form__acts">
              <button type="submit" className="btn btn-primary" disabled={busy || !form.organization.trim()}>
                {busy ? t('stakeholders.saving') : form.id ? t('stakeholders.save') : t('stakeholders.add')}
              </button>
              {form.id && <button type="button" className="btn" onClick={() => setForm(EMPTY)}>{t('stakeholders.cancel')}</button>}
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
