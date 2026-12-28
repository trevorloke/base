// Settings → Usage (managers): what the campaign has used of the services
// billed by use, and what that costs it (server/ext/usage). Only the
// campaign's own figure is ever sent here.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { liveT } from '../lang-store.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import english from '@base-win/shared/i18n/en/usage.js';
import { action, apiGet, fmtMoney, noAnswer } from '../api.js';
import { NoSignal, noSignal } from './NoSignal.jsx';
import './agents-settings.css';

export const usageT = liveT(english);
const t = usageT;
const fmt = makeFormat('en');
const KIND = { received: 'usage.kind.received', essential: 'usage.kind.essential', notice: 'usage.kind.notice', person: 'usage.kind.toPerson', caller: 'usage.kind.toCaller' };

// A unit's price to the campaign, from millionths of a dollar: cents where
// that says it, more places for a fraction of a cent, and by the thousand
// where one unit is too small to price.
const PER = { translate: 1000, map: 1000 };
const priceWords = (p) => {
  const dollars = (p.charge_micros * (PER[p.service] || 1)) / 1e6;
  const price = `$${fmt.number(dollars, { minimumFractionDigits: 2, maximumFractionDigits: dollars >= 1 ? 2 : 4 })}`;
  return t(`usage.price.${p.service}`, { price });
};

function Switches({ switches, estimate }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = async (service, on) => {
    setBusy(true);
    setError(null);
    try {
      await action('service.switch', { service, on });
      setAsking(null);
    } catch (e) {
      setError(noAnswer(e) ? t('usage.failed') : e.message);
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ['usage'] });
    }
  };
  return (
    <>
      <h3 className="ag__h3">{t('usage.switches')}</h3>
      <p className="ag__p">{t('usage.switchesAbout')}</p>
      {estimate && <p className="ag__p ag__p--quiet">{t('usage.estimate')}</p>}
      <ul className="us__switches">
        {switches.map((s) => {
          const name = t(`usage.switch.${s.service}`);
          return (
            <li key={s.service} className="ag__box us__switch" data-on={s.on ? 'yes' : 'no'} data-testid={`switch-${s.service}`}>
              <p className="ag__state"><strong>{name}</strong> · {t(s.on ? 'usage.on' : 'usage.off')}</p>
              <ul className="us__prices">{s.prices.map((p) => <li key={p.service}>{priceWords(p)}</li>)}</ul>
              {s.service === 'email' && <p className="ag__p ag__p--quiet">{t('usage.switch.emailNote')}</p>}
              {s.on && <button type="button" className="btn" disabled={busy} onClick={() => set(s.service, false)}>{t('usage.turnOff')}</button>}
              {!s.on && asking !== s.service && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setAsking(s.service)}>{t('usage.turnOn')}</button>}
              {!s.on && asking === s.service && (
                <div className="ag__ask" role="group" aria-label={t('usage.turnOn')}>
                  <p className="ag__p">{t('usage.turnOnAsk', { name })}</p>
                  <div className="ag__acts">
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => set(s.service, true)}>{busy ? t('usage.working') : t('usage.turnOnYes')}</button>
                    <button type="button" className="btn" disabled={busy} onClick={() => setAsking(null)}>{t('usage.cancel')}</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

export default function UsageSettings() {
  const q = useQuery({ queryKey: ['usage'], queryFn: () => apiGet('/usage') });
  if (noSignal(q)) return <NoSignal />;
  if (q.isError) return <p className="error" role="alert">{t('usage.failed')}</p>;
  if (!q.data) return null;
  // No amounts until base.win bills this campaign for use (server/ext/usage).
  const { rows, days, priced, estimate, switches, total_cents: total } = q.data;
  const cost = (r) => (r.kind === 'essential' ? t('usage.noCharge') : r.charge_cents == null ? '' : fmtMoney(r.charge_cents));
  const amounts = priced || rows.some((r) => r.charge_cents != null);
  return (
    <section className="ag" aria-labelledby="us-h" data-testid="usage-settings">
      <h2 id="us-h" className="ag__h">{t('usage.title')}</h2>
      <p className="ag__p">{t(priced ? 'usage.about' : 'usage.aboutCounts', { days })}</p>
      {switches && <Switches switches={switches} estimate={estimate} />}
      {switches && <h3 className="ag__h3">{t('usage.title')}</h3>}
      {rows.length === 0 ? <p className="ag__p ag__p--quiet">{t('usage.none')}</p> : (
        <table className="us__table">
          <thead>
            <tr><th scope="col">{t('usage.col.what')}</th><th scope="col">{t('usage.col.used')}</th>{amounts && <th scope="col" className="us__num">{t('usage.col.cost')}</th>}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.service}/${r.kind}`}>
                <th scope="row">
                  {t(`usage.service.${r.service}`)}
                  {KIND[r.kind] ? <span className="us__kind"> · {t(KIND[r.kind])}</span> : null}
                </th>
                <td>{t(`usage.unit.${r.unit}`, { n: fmt.number(r.units) })}</td>
                {amounts && <td className="us__num">{cost(r)}</td>}
              </tr>
            ))}
          </tbody>
          {priced && <tfoot>
            <tr><th scope="row">{t('usage.total')}</th><td /><td className="us__num">{fmtMoney(total)}</td></tr>
          </tfoot>}
        </table>
      )}
    </section>
  );
}
