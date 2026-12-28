// A list's use limits (server/ext/uselimits). A voters list comes with
// terms: in BC a candidate agrees in writing to use it only for the
// election. Three pieces say them:
//   ImportUse     People → Import: the box that takes the limits with the file
//   PersonSources a profile, under More details: the lists with limits this
//                 person came from (desk only; a volunteer never receives it)
//   UseLimitsList Data: every list with limits, the earliest day first
// Nothing here deletes anyone: a list past its day is marked, and the
// deleting is a manager's own act under Data → Imports.
import { useQuery } from '@tanstack/react-query';
import { makeT } from '@base-win/shared/i18n/t.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import english from '@base-win/shared/i18n/en/people.js';
import { apiGet } from '../api.js';
import { noSignal } from './NoSignal.jsx';
import './use-limits.css';

const t = makeT('en', { english });
const fmt = makeFormat('en');
const KINDS = ['voters_list', 'other'];
// A kind's words; one this screen does not know reads as the general one.
const kindWords = (k) => t(k === 'voters_list' ? 'people.use.kind.votersList' : 'people.use.kind.other');
export const USE_LIMIT_MAX = 300;
// A bare day (YYYY-MM-DD) as words, the same day everywhere.
const dayWords = (day) => fmt.date(`${day}T12:00:00Z`, { style: 'medium', tz: 'UTC' });

export const NO_USE = Object.freeze({ on: false, kind: 'voters_list', limit: '', until: '' });
// What the import sends: nothing while the box is unticked.
export const useBody = (u) => (u?.on && u.limit.trim() ? { use: { kind: u.kind, limit: u.limit.trim(), ...(u.until ? { until: u.until } : {}) } } : {});
export const useReady = (u) => !u?.on || Boolean(u.limit.trim());

export function ImportUse({ value, onChange, disabled }) {
  const u = value || NO_USE;
  const set = (patch) => onChange({ ...u, ...patch });
  return (
    <section className={`ul-box${u.on ? ' is-on' : ''}`} aria-labelledby="ul-box-h" data-testid="import-use">
      <label className="ul-box__toggle">
        <input type="checkbox" checked={u.on} disabled={disabled} onChange={(e) => set({ on: e.target.checked })} />
        <span id="ul-box-h"><strong>{t('people.use.toggle')}</strong></span>
      </label>
      {u.on && (
        <div className="ul-box__fields">
          <label className="field">
            <span className="label">{t('people.use.kind')}</span>
            <select className="input" value={u.kind} disabled={disabled} onChange={(e) => set({ kind: e.target.value })}>
              {KINDS.map((k) => <option key={k} value={k}>{kindWords(k)}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="label">{t('people.use.limit')}</span>
            <input className="input" value={u.limit} maxLength={USE_LIMIT_MAX} disabled={disabled} placeholder={t('people.use.limitExample')}
              aria-invalid={!u.limit.trim()} onChange={(e) => set({ limit: e.target.value })} />
          </label>
          <label className="field">
            <span className="label">{t('people.use.until')}</span>
            <input className="input" type="date" value={u.until} disabled={disabled} onChange={(e) => set({ until: e.target.value })} />
          </label>
        </div>
      )}
      <p className="ul-box__hint">{u.on ? t('people.use.hintOn') : t('people.use.hint')}</p>
      {u.on && !u.limit.trim() && <p className="error" role="alert">{t('people.use.needLimit')}</p>}
    </section>
  );
}

const Day = ({ item }) => (item.use_until
  ? <span className="ul-item__day"> · {t(item.past_due ? 'people.use.pastDue' : 'people.use.by', { when: dayWords(item.use_until) })}</span>
  : null);
const nameOf = (item) => item.file_name || t('people.use.unnamed', { when: fmt.date(item.started_at, { style: 'medium' }) });

export function PersonSources({ personId }) {
  const q = useQuery({
    queryKey: ['person', personId, 'sources'],
    queryFn: () => apiGet(`/persons/${personId}/sources`),
    enabled: Boolean(personId),
  });
  if (noSignal(q)) return <p className="ops-meta ul-line">{t('people.use.noSignal')}</p>;
  if (q.isPending) return <p className="ops-meta ul-line" role="status">{t('people.use.loading')}</p>;
  if (q.isError && !q.data) {
    return (
      <p className="ul-line ul-down" role="alert">
        <span>{t('people.use.down')}</span>
        <button type="button" className="btn" onClick={() => q.refetch()} disabled={q.isFetching}>{t('people.use.retry')}</button>
      </p>
    );
  }
  const limited = (q.data?.sources || []).filter((s) => s.use_kind);
  if (!limited.length) return null;
  return (
    <div className="ul-person" data-testid="person-sources">
      <p className="ul-person__head">{t('people.use.from')}</p>
      <ul className="ul-person__list">
        {limited.map((s) => (
          <li key={s.id} className={`ul-item${s.past_due ? ' is-due' : ''}`}>
            <span>{nameOf(s)} · {kindWords(s.use_kind)}</span>
            <span className="ul-item__meta">
              {t('people.use.only', { limit: s.use_limit })}<Day item={s} /> · {t(s.what === 'created' ? 'people.use.created' : 'people.use.filled')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function UseLimitsList({ me }) {
  const desk = ['manager', 'treasurer', 'staff'].includes(me?.role);
  const q = useQuery({ queryKey: ['imports', 'use-limits'], queryFn: () => apiGet('/imports/use-limits'), enabled: desk, retry: false });
  if (!desk || !q.data?.imports?.length) return null;
  return (
    <section className="ul-data" aria-labelledby="ul-data-h" data-testid="use-limits">
      <h2 id="ul-data-h">{t('people.use.title')}</h2>
      <p className="muted">{t('people.use.what')}</p>
      <ul className="ul-data__list">
        {q.data.imports.map((i) => {
          const owed = i.past_due && (i.still > 0 || i.still_filled > 0);
          return (
            <li key={i.id} className={`ul-item${owed ? ' is-due' : ''}`}>
              <span>{nameOf(i)} · {kindWords(i.use_kind)}{owed && <span className="ul-pill">{t('people.use.duePill')}</span>}</span>
              <span className="ul-item__meta">
                {t('people.use.only', { limit: i.use_limit })}<Day item={i} /> · {i.still > 0 ? t('people.use.still', { n: i.still }) : t('people.use.gone')}
                {i.still_filled > 0 && <> · {t('people.use.stillFilled', { n: i.still_filled })}</>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
