// Settings → Usage (managers): what the campaign has used of the services
// billed by use, and what that costs it (server/ext/usage). Only the
// campaign's own figure is ever sent here.
import { useQuery } from '@tanstack/react-query';
import { makeT } from '@base-win/shared/i18n/t.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import english from '@base-win/shared/i18n/en/usage.js';
import { apiGet, fmtMoney } from '../api.js';
import { NoSignal, noSignal } from './NoSignal.jsx';
import './agents-settings.css';

export const usageT = makeT('en', { english });
const t = usageT;
const fmt = makeFormat('en');
const KIND = { essential: 'usage.kind.essential', notice: 'usage.kind.notice', person: 'usage.kind.toPerson', caller: 'usage.kind.toCaller' };

export default function UsageSettings() {
  const q = useQuery({ queryKey: ['usage'], queryFn: () => apiGet('/usage') });
  if (noSignal(q)) return <NoSignal />;
  if (q.isError) return <p className="error" role="alert">{t('usage.failed')}</p>;
  if (!q.data) return null;
  const { rows, days, total_cents: total } = q.data;
  return (
    <section className="ag" aria-labelledby="us-h" data-testid="usage-settings">
      <h2 id="us-h" className="ag__h">{t('usage.title')}</h2>
      <p className="ag__p">{t('usage.about', { days })}</p>
      {rows.length === 0 ? <p className="ag__p ag__p--quiet">{t('usage.none')}</p> : (
        <table className="us__table">
          <thead>
            <tr><th scope="col">{t('usage.col.what')}</th><th scope="col">{t('usage.col.used')}</th><th scope="col" className="us__num">{t('usage.col.cost')}</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.service}/${r.kind}`}>
                <th scope="row">
                  {t(`usage.service.${r.service}`)}
                  {KIND[r.kind] ? <span className="us__kind"> · {t(KIND[r.kind])}</span> : null}
                </th>
                <td>{t(`usage.unit.${r.unit}`, { n: fmt.number(r.units) })}</td>
                <td className="us__num">{r.kind === 'essential' ? t('usage.noCharge') : fmtMoney(r.charge_cents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row">{t('usage.total')}</th><td /><td className="us__num">{fmtMoney(total)}</td></tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
