// Today's line for the campaign's website (brief.site from
// server/ext/insights/api.js briefSite): "Website · 1,240 visitors this
// week · up 12% · 31 forms sent", to Website → Numbers. The brief sends it
// only while Website numbers are on, to whoever has the area, and only once
// anything was counted. Row is Today's own LinkRow.
import { t } from '../insights-words.js';
import { changeOf } from '../pages/insightsMath.js';

export default function SiteRow({ site, Row, state }) {
  const c = changeOf(site.visitors, site.prev);
  const change = c.dir === 'up' || c.dir === 'down' ? t(`website.insights.today.${c.dir}`, { pct: c.pct })
    : c.dir === 'same' ? t('website.insights.today.same') : null;
  const sent = Number(site.conversions) || 0;
  return (
    <Row to="/website/insights" state={state}
      main={(
        <span data-testid="today-site">
          {t('website.insights.today.line', { n: Number(site.visitors) || 0 })}
          {change && <span className="muted">{' · '}{change}</span>}
          {sent > 0 && <span className="muted">{' · '}{t('website.insights.today.sent', { n: sent })}</span>}
        </span>
      )} />
  );
}
