// One of the campaign's other websites, at a glance (/website/sites/:siteId),
// and its domain (/website/sites/:siteId/domain). Its pages and look are
// today's screens with the website passed in (WebsitePages, WebsiteTheme).
//   Overview: its name and Live / Draft; the one yellow button — "Go live"
//   (a draft; a manager) or "View site" (live). While a draft, what going
//   live needs, each a tick or a link to fix it; "Go live" with something
//   missing says the server's words in place. Sign-ups for 7 or 30 days and
//   where they came from (counts, never people), then "See everyone from
//   this site" in People. Pages · Look · Domain. Under ⋯ (a manager):
//   Rename, Take offline, Delete (Undo in the toast) and, when an old
//   address still says "This website has closed", Release it.
//   Domain: the address (the www. is added), then the three steps in the
//   safe order — base.win first, then Render, then the registrar's DNS —
//   shown only once the address is saved, each with Copy.
// Managers decide everything but pages and looks; the server refuses
// anyone else, so for them those buttons aren't drawn.
import { LANGUAGES as SITE_LANGUAGES } from '@base-win/shared/site/languages';
import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import { action } from '../api.js';
import { NoSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import { MoreMenu, Toast, useToast } from '../components/site/Bits.jsx';
import { useMicrosite, useSiteRefresh, plural } from '../components/site/useSite.js';
import { SiteChip, Unavailable, bothHosts, useHostCheck } from './WebsiteSites.jsx';
import { t } from '../insights-words.js';
import './shifts.css';
import '../editor.css';
import './website.css';
import './website-sites.css';
import './website-languages.css';

const n = (x) => Number(x || 0).toLocaleString('en-CA');
const viewUrl = (d) => d.urls.domains[0] || d.urls.site;
const both = (list) => list.join(` ${t('website.ms.and')} `);

// "← Doug Didn't" back to the website's overview (or the list).
// The website's languages (TR), for its waiting count.
const LANG_LABELS = Object.fromEntries(SITE_LANGUAGES.map((l) => [l.code, l.label]));

export function SiteBack({ d, id, to }) {
  return to === 'list'
    ? <Link className="ops-back" to="/website/sites">{t('website.ms.back.list')}</Link>
    : <Link className="ops-back" to={`/website/sites/${id}`}>{t('website.ms.back.site', { name: d?.microsite?.name || t('website.ms.theWebsite') })}</Link>;
}

// A website's Pages, Look or Domain when its read failed or it is deleted:
// "Unavailable — Try again" (or the server's "not found"), or that it is
// deleted with the way to its overview, in place of the editing controls.
// → null while there's a site to edit (or still loading).
export function SiteGone({ q, id }) {
  if (q.isError && !noSignal(q)) return q.error?.status === 404 ? <p className="error" role="alert">{q.error.message}</p> : <Unavailable q={q} />;
  if (!q.data?.deleted) return null;
  return (
    <section className="card ms-card">
      <p>{t('website.ms.deleted')}</p>
      <Link className="btn btn-quiet ops-tap" to={`/website/sites/${id}`}>{t('website.ms.backOverview')}</Link>
    </section>
  );
}

// Yes · No in place. On a phone it would open below the fold or under the
// fixed tabs, so it scrolls into view and No takes the focus. The tabs are
// the box's scroll-margin (website-sites.css); 'nearest' ignores that margin
// when the box is already inside the window, so a box that would sit under
// them is lined up by its end instead.
function Ask({ words, yes, onYes, onNo, busy }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const under = el.getBoundingClientRect().bottom + (parseFloat(getComputedStyle(el).scrollMarginBottom) || 0) > window.innerHeight;
    el.scrollIntoView?.({ block: under ? 'end' : 'nearest' });
    el.querySelector('.ms-ask__no')?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="ms-ask" role="group" aria-label={words} ref={ref}>
      <span>{words}</span>
      <button type="button" className="btn ops-tap" disabled={busy} onClick={onYes}>{yes || t('website.ms.yes')}</button>
      <button type="button" className="btn btn-quiet ops-tap ms-ask__no" disabled={busy} onClick={onNo}>{t('website.ms.no')}</button>
    </div>
  );
}

const CHECK = {
  home: ['website.ms.check.home', (d) => (d.home ? `/website/pages/${d.home.id}` : `/website/sites/${d.microsite.id}/pages`)],
  // Straight to the field to fill (WebsiteSettings scrolls it into view and focuses it).
  authorized: ['website.ms.check.authorized', () => '/website/settings#wb-s-agent'],
  privacy: ['website.ms.check.privacy', () => '/website/settings#wb-s-priv'],
};

export default function WebsiteSite() {
  const { siteId: id } = useParams();
  const { me } = useOutletContext() || {};
  const manager = me?.role === 'manager';
  const online = useOnline();
  const q = useMicrosite(id);
  const refresh = useSiteRefresh();
  const { toast, say, clear } = useToast();
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [asking, setAsking] = useState(null); // 'offline' | 'delete' | 'release'
  const [renaming, setRenaming] = useState(null);
  const d = q.data;
  const m = d?.microsite;
  const deleted = Boolean(d?.deleted);
  const where = m ? m.domains[0] || m.name : '';
  const closedHosts = m ? [...new Set([...m.held_domains, ...(deleted ? m.domains : [])])] : [];

  const run = async (name, input, words) => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await action(name, input);
      if (words) say(typeof words === 'function' ? words(r) : words);
      await refresh(['microsite', id], ['microsites'], ['site']);
      return r;
    } catch (e) {
      setProblem(e.message);
      return null;
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };
  const restore = () => run('site.microsite.restore', { id }, (r) => t('website.ms.said.back', { name: r.microsite.name }));
  const remove = async () => {
    const ok = await run('site.microsite.delete', { id });
    if (ok) say(t('website.ms.said.deleted', { name: m.name }), { undo: restore });
  };
  const rename = async (e) => {
    e.preventDefault();
    const ok = await run('site.microsite.save', { id, name: renaming.trim() }, t('website.ms.said.renamed'));
    if (ok) setRenaming(null);
  };

  let primary = null;
  if (d && deleted && manager) {
    primary = <button type="button" className="btn btn-primary ops-tap" disabled={!online || busy} onClick={restore}>{t('website.ms.bringBack')}</button>;
  } else if (d && !deleted && m.status === 'live') {
    primary = (
      <a className="btn btn-primary ops-tap" href={viewUrl(d)} target="_blank" rel="noopener">
        {t('website.ms.viewSite')}<span aria-hidden="true"> ↗</span><span className="ws-sr"> {t('website.ms.newTab')}</span>
      </a>
    );
  } else if (d && !deleted && manager) {
    primary = (
      <button type="button" className="btn btn-primary ops-tap" disabled={!online || busy}
        onClick={() => run('site.microsite.live', { id, live: true }, t('website.ms.said.live', { name: m.name }))}>
        {busy ? t('website.ms.working') : t('website.ms.goLive')}
      </button>
    );
  }

  return (
    <div className="wb-page ms-page">
      <SiteBack to="list" />
      <div className="ops-head">
        <h1 className="ms-title">{m ? <>{m.name} <SiteChip m={{ ...m, deleted_at: deleted ? m.deleted_at : null }} /></> : t('website.ms.title')}</h1>
        {primary}
      </div>
      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.ms.loading')}</p>}
      {q.isError && !noSignal(q) && (q.error?.status === 404 ? <p className="error" role="alert">{q.error.message}</p> : <Unavailable q={q} />)}
      <p className="ms-problem" role="alert" aria-live="assertive">{problem || ''}</p>

      {d && renaming !== null && (
        <form className="card ms-rename" onSubmit={rename} aria-label={t('website.ms.rename')}>
          <div className="field">
            <label htmlFor="ms-rename">{t('website.ms.name')}</label>
            <input id="ms-rename" className="input" autoFocus maxLength={60} value={renaming} onChange={(e) => setRenaming(e.target.value)} />
          </div>
          <div className="ops-actions">
            <button type="submit" className="btn ops-tap" disabled={busy || !renaming.trim()}>{t('website.ms.saveName')}</button>
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setRenaming(null)}>{t('website.ms.cancel')}</button>
          </div>
        </form>
      )}

      {d && deleted && (
        <section className="card ms-card">
          <p>{closedHosts.length > 0 ? t('website.ms.deletedHeld', { host: closedHosts[0] }) : t('website.ms.deleted')}</p>
        </section>
      )}

      {d && !deleted && m.status !== 'live' && (
        <section className="card ms-card" aria-labelledby="ms-check-h">
          <h2 id="ms-check-h" className="wb-card-h">{t('website.ms.before')}</h2>
          <ul className="ms-checks">
            {d.checklist.map((c) => {
              const [key, to] = CHECK[c.key] || [null, () => '#'];
              const label = key ? t(key) : c.key;
              return (
                <li key={c.key} className="ms-check" data-done={c.done ? '' : undefined}>
                  <span className="ms-check__mark" aria-hidden="true">{c.done ? '✓' : '○'}</span>
                  {c.done ? <span>{label}<span className="ws-sr">{t('website.ms.check.done')}</span></span> : <Link to={to(d)}>{label}<span className="ws-sr">{t('website.ms.check.fix')}</span></Link>}
                </li>
              );
            })}
            <li className="ms-check" data-done={m.domains.length ? '' : undefined}>
              <span className="ms-check__mark" aria-hidden="true">{m.domains.length ? '✓' : '○'}</span>
              {m.domains.length ? <span>{t('website.ms.check.address', { host: m.domains[0] })}</span> : <Link to={`/website/sites/${id}/domain`}>{t('website.ms.check.addressOptional')}</Link>}
            </li>
          </ul>
          {!manager && <p className="wb-field__hint">{t('website.ms.managerLive')}</p>}
        </section>
      )}

      {d && (
        <section className="card ms-card" aria-labelledby="ms-su-h">
          <div className="ms-su__head">
            <h2 id="ms-su-h" className="wb-card-h">{t('website.ms.signups')}</h2>
            <div className="ops-seg ms-seg" role="group" aria-label={t('website.ms.howFar')}>
              {[7, 30].map((x) => (
                <button key={x} type="button" aria-pressed={days === x} onClick={() => setDays(x)}>{t('website.ms.days', { count: x })}</button>
              ))}
            </div>
          </div>
          <p className="ms-su__n" aria-live="polite">{n(days === 7 ? d.signups_7 : d.signups_30)}<span className="ws-sr"> {t('website.ms.inLast', { count: days })}</span></p>
          <h3 className="ms-su__h3">{t('website.ms.whereFrom')} <span className="muted">{t('website.ms.thirty')}</span></h3>
          {d.sources.length ? (
            <ul className="ms-sources">
              {d.sources.map((s) => (
                <li key={s.source}><span className="ms-sources__name">{s.source}</span><span className="ms-sources__n">{n(s.n)}</span></li>
              ))}
            </ul>
          ) : <p className="muted">{t('website.ms.none')}</p>}
          <Link className="ms-link" to={`/people?web=site:${id}`}>{t('website.ms.seeAll')}</Link>
          {/* The website in other languages (TR): its sentences not yet translated. */}
          {d.waiting && Object.keys(d.waiting).length > 0 && (
            <p className="wb-field__hint">
              {Object.entries(d.waiting).map(([c, k], i) => <span key={c}>{i > 0 && ' · '}<span lang={c}>{LANG_LABELS[c] || c}</span>: {k ? t('website.ms.waiting', { count: n(k) }) : t('website.ms.allTranslated')}</span>)}
            </p>
          )}
          {d.waiting && manager && !deleted && (
            <label className="lg-toggle">
              <input type="checkbox" checked={Boolean(m.check_first)} disabled={!online || busy}
                onChange={(e) => run('site.microsite.save', { id, check_first: e.target.checked }, e.target.checked ? t('website.ms.said.checkOn') : t('website.ms.said.checkOff'))} />
              <span>{t('website.ms.checkFirst')}</span>
            </label>
          )}
        </section>
      )}

      {d && !deleted && (
        <nav className="ms-links" aria-label={t('website.ms.parts', { name: m.name })}>
          <Link className="btn btn-quiet ops-tap" to={`/website/sites/${id}/pages`}>{t('website.ms.pages')}</Link>
          <Link className="btn btn-quiet ops-tap" to={`/website/sites/${id}/look`}>{t('website.ms.look')}</Link>
          <Link className="btn btn-quiet ops-tap" to={`/website/sites/${id}/domain`}>{t('website.ms.domain')}</Link>
          {manager && (
            <MoreMenu label={t('website.ms.more', { name: m.name })} className="ms-more" items={[
              { label: t('website.ms.rename'), onClick: () => setRenaming(m.name), disabled: !online || busy },
              m.status === 'live' && { label: t('website.ms.takeOffline'), onClick: () => setAsking('offline'), disabled: !online || busy },
              closedHosts.length > 0 && { label: t('website.ms.release'), onClick: () => setAsking('release'), disabled: !online || busy },
              { label: t('website.ms.delete'), onClick: () => setAsking('delete'), danger: true, disabled: !online || busy },
            ]} />
          )}
        </nav>
      )}
      {d && deleted && manager && closedHosts.length > 0 && (
        <div className="ms-links">
          <MoreMenu label={t('website.ms.more', { name: m.name })} className="ms-more" items={[
            { label: t('website.ms.release'), onClick: () => setAsking('release'), disabled: !online || busy },
          ]} />
        </div>
      )}

      {asking === 'offline' && (
        <Ask words={t('website.ms.ask.offline', { where })} busy={busy} onNo={() => setAsking(null)}
          onYes={() => run('site.microsite.live', { id, live: false }, t('website.ms.said.soon', { where }))} />
      )}
      {asking === 'delete' && <Ask words={t('website.ms.ask.delete')} busy={busy} onNo={() => setAsking(null)} onYes={remove} />}
      {asking === 'release' && (
        <>
          <p className="wb-field__hint">{t('website.ms.releaseFirst')}</p>
          <Ask words={t('website.ms.ask.release', { hosts: both(closedHosts) })} busy={busy} onNo={() => setAsking(null)}
            onYes={() => run('site.microsite.release', { id }, (r) => t('website.ms.said.released', { hosts: both(r.released) }))} />
        </>
      )}
      <Toast toast={toast} onClear={clear} />
    </div>
  );
}

function CopyLine({ text, label }) {
  const [said, setSaid] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setSaid(t('website.ms.copy.copied')); } catch { setSaid(t('website.ms.copy.select')); }
    setTimeout(() => setSaid(''), 3000);
  };
  return (
    <span className="ms-copy">
      <code>{text}</code>
      <button type="button" className="btn btn-quiet ops-tap" onClick={copy}>{t('website.ms.copy.copy')}<span className="ws-sr"> {label}</span></button>
      <span className="ms-copy__said" aria-live="polite">{said}</span>
    </span>
  );
}

export function WebsiteSiteDomain() {
  const { siteId: id } = useParams();
  const { me } = useOutletContext() || {};
  const manager = me?.role === 'manager';
  const online = useOnline();
  const q = useMicrosite(id);
  const refresh = useSiteRefresh();
  const { toast, say, clear } = useToast();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [asking, setAsking] = useState(false);
  // With an address saved, changing it is a quiet "Change it" away.
  const [changing, setChanging] = useState(false);
  const check = useHostCheck(typed, id);
  const d = q.data;
  const m = d?.microsite;
  const host = m?.domains?.find((h) => !h.startsWith('www.')) || m?.domains?.[0] || '';

  const save = async (domains, words) => {
    setBusy(true);
    setProblem(null);
    try {
      await action('site.microsite.domains', { id, domains });
      say(words);
      setTyped('');
      setAsking(false);
      setChanging(false);
      await refresh(['microsite', id], ['microsites']);
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    if (!check.host || check.why || check.checking) return;
    save(bothHosts(check.host), t('website.ms.said.saved', { host: check.host }));
  };

  return (
    <div className="wb-page ms-page">
      <SiteBack d={d} id={id} />
      <div className="ops-head"><h1>{t('website.ms.domain')}</h1></div>
      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.ms.loading')}</p>}
      <SiteGone q={q} id={id} />
      {d && !d.deleted && (
        <>
          <p className="wb-help">{t('website.ms.dom.plan')}</p>
          <section className="card ms-card" aria-labelledby="ms-dom-h">
            <h2 id="ms-dom-h" className="wb-card-h">{host ? t('website.ms.dom.its', { host }) : t('website.ms.dom.none')}</h2>
            {host && <p className="wb-field__hint ms-dom-also">{t('website.ms.dom.also', { host, link: <a key="a" href={d.urls.site} target="_blank" rel="noopener">{t('website.ms.dom.own')}<span className="ws-sr"> {t('website.ms.newTab')}</span></a> })}</p>}
            {manager && host && !changing && (
              <div className="ops-actions">
                <button type="button" className="btn btn-quiet ops-tap" disabled={!online} onClick={() => setChanging(true)}>{t('website.ms.dom.change')}</button>
                {!asking && <button type="button" className="btn btn-quiet ops-tap" disabled={!online} onClick={() => setAsking(true)}>{t('website.ms.dom.remove')}</button>}
              </div>
            )}
            {manager && host && !changing && asking && (
              <>
                <p className="wb-field__hint">{t('website.ms.dom.closedHint')}</p>
                <Ask words={t('website.ms.ask.remove', { host })} busy={busy} onNo={() => setAsking(false)} onYes={() => save([], t('website.ms.said.removed', { host }))} />
              </>
            )}
            {manager && (!host || changing) ? (
              <form onSubmit={submit} className="ms-dom-form">
                <div className="field">
                  <label htmlFor="ms-dom">{host ? t('website.ms.dom.new') : t('website.ms.dom.web')}</label>
                  <input id="ms-dom" className="input" autoFocus={changing} maxLength={300} autoComplete="off" spellCheck={false} inputMode="url"
                    placeholder="yourcampaign.ca" value={typed} aria-invalid={check.why ? 'true' : undefined}
                    aria-describedby="ms-dom-say" onChange={(e) => setTyped(e.target.value)} />
                  <p className={check.why ? 'wb-field__err' : 'wb-field__hint'} id="ms-dom-say" aria-live="polite">
                    {check.why || (host && check.host ? t('website.ms.dom.closedHint') : t('website.ms.dom.alone'))}
                  </p>
                </div>
                <div className="ops-actions">
                  {/* A change is a quiet button: the steps below stay the screen's point. */}
                  <button type="submit" className={`btn ${host ? '' : 'btn-primary '}ops-tap`} disabled={!online || busy || !check.host || Boolean(check.why) || check.checking}>
                    {busy ? t('website.ms.saving') : t('website.ms.dom.save')}
                  </button>
                  {changing && <button type="button" className="btn btn-quiet ops-tap" onClick={() => { setChanging(false); setTyped(''); }}>{t('website.ms.cancel')}</button>}
                </div>
              </form>
            ) : !manager && <p className="wb-field__hint">{t('website.ms.dom.managerSets')}</p>}
            <p className="ms-problem" role="alert">{problem || ''}</p>
          </section>

          {host && (
            <section className="card ms-card" aria-labelledby="ms-steps-h">
              <h2 id="ms-steps-h" className="wb-card-h">{t('website.ms.steps.title')}</h2>
              <ol className="ms-steps">
                <li>
                  <p>{t('website.ms.steps.buy')}</p>
                  <CopyLine text={host} label={t('website.ms.copy.domain')} />
                </li>
                <li>
                  <p>{t('website.ms.steps.render', { host: <b key="h">{host}</b>, plain: host })}</p>
                  <CopyLine text={host} label={t('website.ms.copy.render')} />
                </li>
                <li>
                  <p>{t('website.ms.steps.records', { at: <b key="at">@</b>, www: <b key="w">www</b>, target: d.render_host ? <b key="t">{d.render_host}</b> : t('website.ms.steps.yours') })}</p>
                  {d.render_host && <CopyLine text={d.render_host} label={t('website.ms.copy.renderHost')} />}
                </li>
              </ol>
              <a className="ms-link" href={`https://${host}`} target="_blank" rel="noopener">{t('website.ms.steps.open', { host })}<span className="ws-sr"> {t('website.ms.newTab')}</span></a>
            </section>
          )}
        </>
      )}
      <Toast toast={toast} onClear={clear} />
    </div>
  );
}
