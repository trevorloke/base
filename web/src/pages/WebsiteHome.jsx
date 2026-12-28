// Website → Overview (/website): the campaign's site at a glance.
//   Is it live (its home page published), where it lives (the app's own
//   /site/ address; the campaign's own domain once it points here — saved
//   under Settings, or SITE_HOSTS on the server), the one yellow "View site".
//   Then: sign-ups from the site this week (by kind), pages (live, with
//   changes not on the site yet), news, petitions and pledges, and whether
//   online giving is set up (donate and join need it). One row for the
//   campaign's other websites ("Other websites · 2 live").
//   Before the tiles (WEB 3b): a line for each legal piece the site still
//   lacks — no one named on the Authorized by line, no privacy policy link —
//   each to its field in Settings → Who's behind the site, gone once set;
//   and a row for the look it wears ("Look · Evergreen"), to Theme.
// The 'site' area (managers by default; App.jsx guards the route, the
// server refuses everyone else).
import { LANGUAGES as SITE_LANGUAGES } from '@base-win/shared/site/languages';
import { Link, useOutletContext } from 'react-router-dom';
import { hasFeature } from '../brand.js';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import { WebsiteTabs } from '../components/site/Bits.jsx';
import { useSite } from '../components/site/useSite.js';
import { lookOf } from '@base-win/shared/site/theme';
import { GUIDE_STATE, useSiteGuide } from '../components/site/useSiteGuide.js';
import './shifts.css';
import '../editor.css';
import './website.css';
import './website-sites.css';
import { authorizedSet } from '@base-win/shared/site/authorized';
import { dayWords, useAuthorized } from '../components/Authorized.jsx';
import { t as demoT } from '../demo.js';
import { t } from '../insights-words.js';

const counted = (key, n, more) => t(key, { n: Number(n), count: String(n), ...more });

const KINDS = ['petition', 'pledge', 'newsletter', 'volunteer', 'rsvp', 'contact', 'join', 'donate'];
const kindLine = (byKind = {}, membership = false) => Object.entries(byKind)
  .filter(([k]) => k !== 'join' || membership)
  .sort((a, b) => b[1] - a[1])
  .map(([k, n]) => (KINDS.includes(k) ? counted(`website.home.kind.${k}`, n) : `${n} ${k}`))
  .join(' · ');
const hostOf = (u) => String(u).replace(/^https?:\/\//, '').replace(/\/$/, '');

// The website in other languages (TR): "Languages · ਪੰਜਾਬੀ 简体 繁體 on".
const LANG_LABELS = Object.fromEntries(SITE_LANGUAGES.map((l) => [l.code, l.label]));

export default function WebsiteHome() {
  const { me } = useOutletContext() || {};
  const q = useSite();
  const vg = useSiteGuide();
  const d = q.data;
  const home = d?.pages?.find((p) => p.slug === 'home');
  const live = home?.status === 'published';
  const waiting = (d?.pages || []).filter((p) => p.changed && p.status === 'published');
  const drafts = (d?.pages || []).filter((p) => p.status !== 'published');
  const own = [...(d?.urls?.domains || []), ...(d?.urls?.hosts || [])];
  // Its own domain, once the server names it (BASE_SITE_DOMAIN): /site/ sends people there.
  const domain = d?.urls?.domain || null;
  const view = domain || d?.urls?.site;
  const here = domain ? hostOf(domain) : typeof window !== 'undefined' ? `${window.location.host}${d?.urls?.site || '/site/'}` : d?.urls?.site;
  const c = d?.counts || {};
  const org = d?.settings?.org || {};
  // "Authorized by …" (components/Authorized.jsx): the soft row while it
  // isn't set; red, with its date, once the date it is needed from has come.
  const auth = useAuthorized().data;
  const authDue = auth?.warn?.level === 'due';
  const missing = [
    authorizedSet(org) !== 'set' && {
      key: 'auth', red: authDue,
      words: authDue ? t(auth.warn.gap === 'missing' ? 'website.home.todo.authDueMissing' : 'website.home.todo.authDueReach', { day: dayWords(auth.warn.from) }) : t('website.home.todo.authNone'),
      to: '/website/settings#wb-s-agent', fix: t('website.home.todo.authFix'),
    },
    !org.privacyUrl && { key: 'privacy', words: t('website.home.todo.privacy'), to: '/website/settings#wb-s-priv', fix: t('website.home.todo.privacyFix') },
  ].filter(Boolean);
  const theme = d?.settings?.theme || {};
  const lookName = theme.follow ? t('website.home.look.brand') : lookOf(theme.skin)?.label || t('website.home.look.own');
  return (
    <div className="wb-page">
      <div className="ops-head">
        <h1>{t('website.ms.title')}</h1>
        {d && (
          <a className="btn btn-primary ops-tap" href={view} target="_blank" rel="noopener">
            {t('website.ms.viewSite')}<span aria-hidden="true"> ↗</span><span className="ws-sr"> {t('website.ms.newTab')}</span>
          </a>
        )}
      </div>
      <WebsiteTabs />

      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.ms.loading')}</p>}
      {q.isError && !noSignal(q) && <p className="error" role="alert">{q.error.message}</p>}

      {d && (
        <>
          <section className="card wb-live" data-live={live ? '' : undefined} aria-labelledby="wb-live-h">
            <h2 id="wb-live-h" className="wb-live__h">
              <span className="wb-dot" aria-hidden="true" />
              {live ? t('website.home.live') : t('website.home.notLive')}
            </h2>
            <p className="wb-live__line">
              {t(`website.home.${live ? 'at' : 'soon'}.${domain ? 'domain' : own.length > 0 ? 'own' : 'plain'}`, {
                link: <a key="a" href={view} target="_blank" rel="noopener" className="wb-addr">{here}<span className="ws-sr"> {t('website.ms.newTab')}</span></a>,
              })}
            </p>
            {domain ? null : own.length > 0 ? (
              <p className="wb-live__line">
                {t('website.home.ownDomain', { links: <span key="l">{own.map((u, i) => (
                  <span key={u}>{i > 0 && ', '}<a className="wb-addr" href={u} target="_blank" rel="noopener">{hostOf(u)}<span className="ws-sr"> {t('website.ms.newTab')}</span></a></span>
                ))}</span> })}
              </p>
            ) : (
              <p className="wb-live__line muted">
                {t('website.home.useOwn', { link: <Link key="l" to="/website/settings#domains">{t('website.home.settings')}</Link> })}
              </p>
            )}
            {waiting.length > 0 && (
              <p className="wb-live__line wb-warn">
                {counted('website.home.waiting', waiting.length, { pages: <span key="p">{waiting.map((p, i) => <span key={p.id}>{i > 0 && ', '}<Link to={`/website/pages/${p.id}`}>{p.title}</Link></span>)}</span> })}
              </p>
            )}
          </section>

          {missing.length > 0 && (
            <section className="card wb-todo" aria-labelledby="wb-todo-h">
              <h2 id="wb-todo-h" className="wb-todo__h">{t('website.home.todo.title')}</h2>
              <ul className="wb-todo__list">
                {missing.map((m) => (
                  <li key={m.key} className={`wb-todo__item${m.red ? ' wb-todo__item--red' : ''}`} data-todo={m.key}>
                    <span>{m.words}.</span> <Link to={m.to}>{m.fix}</Link>
                  </li>
                ))}
              </ul>
              <p className="wb-tile__sub muted">{t('website.home.todo.note')}</p>
            </section>
          )}

          <Link className="card ms-home-row" to="/website/theme">
            <span className="ms-home-row__name">{t('website.home.row.look')}</span>
            <span className="ms-home-row__n">{lookName}</span>
            <span aria-hidden="true">›</span>
          </Link>

          <Link className="card ms-home-row" to="/website/sites">
            <span className="ms-home-row__name">{t('website.home.row.sites')}</span>
            <span className="ms-home-row__n">{c.microsites ? `${t('website.home.sitesLive', { count: String(c.microsites_live ?? 0) })}${c.microsites > (c.microsites_live ?? 0) ? ` · ${counted('website.home.drafts', c.microsites - (c.microsites_live ?? 0))}` : ''}` : t('website.home.noneYet')}</span>
            <span aria-hidden="true">›</span>
          </Link>

          <Link className="card ms-home-row" to="/website/languages">
            <span className="ms-home-row__name">{t('website.home.row.languages')}</span>
            <span className="ms-home-row__n">{(d.settings?.languages?.on || []).length
              ? t('website.home.langsOn', { names: <span key="n">{d.settings.languages.on.map((c, i) => <span key={c} lang={c}>{i > 0 && ' '}{LANG_LABELS[c]}</span>)}</span> })
              : t('website.home.englishOnly')}</span>
            <span aria-hidden="true">›</span>
          </Link>

          <Link className="card ms-home-row" to="/website/guide">
            <span className="ms-home-row__name">{t('website.home.row.guide')}</span>
            <span className="ms-home-row__n">{vg.data ? GUIDE_STATE[vg.data.state] : vg.isError ? t('website.home.unavailable') : t('website.ms.loading')}</span>
            <span aria-hidden="true">›</span>
          </Link>

          <div className="wb-tiles">
            <section className="wb-tile" aria-labelledby="wb-t-week">
              <h2 id="wb-t-week" className="wb-tile__h">{t('website.home.week.title')}</h2>
              <p className="wb-tile__n">{c.actions_week ?? 0}</p>
              <p className="wb-tile__sub">{c.actions_week ? kindLine(c.actions_week_by_kind, hasFeature(me, 'membership')) : t('website.home.week.none')}</p>
              <p className="wb-tile__sub muted">{counted('website.home.week.all', c.actions ?? 0)}</p>
            </section>
            <section className="wb-tile" aria-labelledby="wb-t-pages">
              <h2 id="wb-t-pages" className="wb-tile__h">{t('website.home.pages.title')}</h2>
              <p className="wb-tile__n">{c.pages ?? 0}</p>
              <p className="wb-tile__sub">{t('website.home.pages.onSite', { count: String(c.published ?? 0) })}{drafts.length ? ` · ${counted('website.home.drafts', drafts.length)}` : ''}</p>
              {/* A typo on the home page: fixed and published in a few taps (WA). */}
              {(d.pages || []).some((p) => p.slug === 'home') && (
                <Link className="wb-tile__go" to={`/website/pages/${d.pages.find((p) => p.slug === 'home').id}`}>{t('website.home.pages.editHome')}</Link>
              )}
              <Link className="wb-tile__go" to="/website/pages">{t('website.home.pages.edit')}</Link>
            </section>
            <section className="wb-tile" aria-labelledby="wb-t-news">
              <h2 id="wb-t-news" className="wb-tile__h">{t('website.home.news.title')}</h2>
              <p className="wb-tile__n">{c.posts ?? 0}</p>
              <p className="wb-tile__sub">{c.posts ? t('website.home.news.published', { count: String(c.posts_published ?? 0) }) : t('website.home.news.none')}</p>
              <Link className="wb-tile__go" to="/website/news">{t('website.home.news.write')}</Link>
            </section>
            <section className="wb-tile" aria-labelledby="wb-t-act">
              <h2 id="wb-t-act" className="wb-tile__h">{t('website.home.act.title')}</h2>
              <p className="wb-tile__n">{c.campaigns ?? 0}</p>
              <p className="wb-tile__sub">{c.campaigns ? t('website.home.act.open', { count: String(c.campaigns_open ?? 0) }) : t('website.home.noneYet')}</p>
              <Link className="wb-tile__go" to="/website/petitions">{t('website.home.act.see')}</Link>
            </section>
            <section className="wb-tile" data-tone={d.payments?.ready ? 'ok' : 'warn'} aria-labelledby="wb-t-pay">
              <h2 id="wb-t-pay" className="wb-tile__h">{t('website.home.pay.title')}</h2>
              {d.payments?.demo ? (
                <>
                  <p className="wb-tile__state">{demoT('demo.giving.tile')}</p>
                  <p className="wb-tile__sub">{demoT('demo.giving.note')}</p>
                </>
              ) : (<>
              <p className="wb-tile__state">{d.payments?.ready ? t('website.home.pay.ready') : t('website.home.pay.notReady')}</p>
              <p className="wb-tile__sub">
                {hasFeature(me, 'membership')
                  ? (d.payments?.ready
                    ? t('website.home.pay.bothReady')
                    : t('website.home.pay.bothNot'))
                  : (d.payments?.ready
                    ? t('website.home.pay.giveReady')
                    : t('website.home.pay.giveNot'))}
              </p>
              {!d.payments?.ready && me?.role === 'manager' && <Link className="wb-tile__go" to="/settings/services">{t('website.home.pay.services')}</Link>}
              </>)}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
