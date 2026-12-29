// Website → Pages (/website/pages): every page of the site, in the menu's
// order. One yellow "New page" (what it's for, a name, then straight into its builder,
// WebsitePage.jsx). Each row: its title (opens it), its address, on the
// site or a draft (and whether it has changes not on the site yet), "In the
// menu", and ⋯ — Move up / Move down, View on the site, Duplicate, Delete
// (Undo brings it back: site.page.restore). Another website's pages
// (/website/sites/:siteId/pages) are this same screen with its site: its
// own pages, made with site.page.create { site_id }. The order: drag a row by its
// handle, or tap the handle and then "Move here" (keyboard: Enter on the
// handle, then Tab to "Move here"), or ⋯ → Move up / Move down.
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { action } from '../api.js';
import { NoSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import { useDragDrop } from '../components/useDragDrop.js';
import { Dialog, MoreMenu, Toast, WebsiteTabs, useToast } from '../components/site/Bits.jsx';
import { STARTERS, starterModules } from '@base-win/shared/site/starters';
import { StarterThumb } from '../components/site/thumbs.jsx';
import { useMicrosite, useSite, useSiteRefresh } from '../components/site/useSite.js';
import { SiteBack, SiteGone } from './WebsiteSite.jsx';
import { moveModule, newModuleId, slugInput, slugify } from '../components/site/builder.js';
import './shifts.css';
import '../editor.css';
import './website.css';
import './website-sites.css';
import '../components/site/starters.css';
import { t } from '../insights-words.js';

export const addressOf = (p) => (p.slug === 'home' ? '/' : `/${p.slug}`);
export function PageStatus({ p }) {
  if (p.status !== 'published') return <span className="chip ops-chip-muted">{t('website.pg.st.draft')}</span>;
  if (p.changed) return <span className="chip chip-warn">{t('website.pg.st.changed')}</span>;
  return <span className="chip chip-ok">{t('website.pg.st.live')}</span>;
}

// New page (WA decision 18): "What's this page for?" — a starter, a name
// and the address it will get, then straight into its builder on the first
// box still holding sample words.
function NewPageSheet({ onClose, siteId, siteKey, siteAddress, social }) {
  const navigate = useNavigate();
  const refresh = useSiteRefresh();
  const [kind, setKind] = useState(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [editSlug, setEditSlug] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const auto = slugify(title);
  const shown = slug || auto;
  const submit = async (e) => {
    e.preventDefault();
    if (!kind) { setError(t('website.pg.new.pickKind')); return; }
    if (!title.trim()) { setError(t('website.pg.new.giveName')); document.getElementById('wb-new-title')?.focus(); return; }
    setBusy(true);
    setError(null);
    try {
      const modules = starterModules(kind, { newId: newModuleId, social });
      const res = await action('site.page.create', { title: title.trim(), slug: slug.trim() || undefined, modules, ...(siteId ? { site_id: siteId } : {}) });
      await refresh(siteKey, ['site']);
      navigate(`/website/pages/${res.page.id}${modules.length ? '?start=1' : ''}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  const move = (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const i = Math.max(0, STARTERS.findIndex((s) => s.key === kind));
    const next = STARTERS[(i + d + STARTERS.length) % STARTERS.length];
    setKind(next.key);
    document.getElementById(`wb-start-${next.key}`)?.focus();
  };
  return (
    <Dialog open title={t('website.pg.new.what')} onClose={onClose} wide>
      <form className="wb-new" onSubmit={submit} aria-label={t('website.pg.newPage')}>
        <div className="wb-starts" role="radiogroup" aria-label={t('website.pg.new.what')} onKeyDown={move}>
          {STARTERS.map((s, i) => (
            <button key={s.key} id={`wb-start-${s.key}`} type="button" role="radio" aria-checked={kind === s.key}
              tabIndex={kind ? (kind === s.key ? 0 : -1) : (i === 0 ? 0 : -1)} className="wb-start" onClick={() => { setKind(s.key); setError(null); }}>
              <StarterThumb sections={s.sections} />
              <span className="wb-start__name">{s.label}</span>
              {kind === s.key && <span className="wb-start__tick" aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor="wb-new-title">{t('website.pg.new.name')}</label>
          <input id="wb-new-title" className="input" maxLength={120} autoComplete="off"
            placeholder="Transit" value={title} onChange={(e) => setTitle(e.target.value)} />
          <p className="wb-field__hint" id="wb-new-addr">
            {siteAddress.replace(/\/$/, '')}/{shown || 'transit'}{' '}
            {!editSlug && <button type="button" className="btn-link" onClick={() => setEditSlug(true)}><span aria-hidden="true">{t('website.pg.new.change')}</span><span className="ws-sr">{t('website.pg.new.changeAddress')}</span></button>}
          </p>
        </div>
        {editSlug && (
          <div className="field">
            <label htmlFor="wb-new-slug">{t('website.pg.new.address')}</label>
            <div className="wb-slug">
              <span className="wb-slug__root" aria-hidden="true">/</span>
              <input id="wb-new-slug" className="input" maxLength={60} autoComplete="off" spellCheck={false} autoFocus
                placeholder={auto || 'transit'} value={slug} onChange={(e) => setSlug(slugInput(e.target.value))} />
            </div>
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="ops-actions">
          <button type="submit" className="btn btn-primary ops-tap" disabled={busy}>{busy ? t('website.pg.new.making') : t('website.pg.new.make')}</button>
        </div>
      </form>
    </Dialog>
  );
}

export default function WebsitePages() {
  const [params, setParams] = useSearchParams();
  const showNew = params.get('new') === '1';
  const { siteId } = useParams();
  // Always read: it also says what a new section starts with here (useSite).
  const mainQ = useSite();
  const siteQ = useMicrosite(siteId);
  const q = siteId ? siteQ : mainQ;
  const key = siteId ? ['microsite', siteId] : ['site'];
  const qc = useQueryClient();
  const refresh = useSiteRefresh();
  const online = useOnline();
  const { toast, say, clear } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Another website's pages are edited only while it is there (not deleted).
  const editable = !siteId || (q.data && !q.data.deleted);
  const pages = useMemo(() => (editable ? q.data?.pages || [] : []), [q.data, editable]);
  const siteRoot = (q.data?.urls?.site || '/site/').replace(/\/$/, '');

  const run = async (name, input) => {
    setBusy(true);
    setError(null);
    try { return await action(name, input); } catch (e) { setError(e.message); return null; } finally { setBusy(false); }
  };
  // The menu's order, at once on screen; the server's answer settles it.
  const reorder = async (next, words) => {
    qc.setQueryData(key, (d) => (d ? { ...d, pages: next } : d));
    const ok = await run('site.page.reorder', { ids: next.map((p) => p.id) });
    if (ok && words) say(words);
    await refresh(key, ['site']);
  };
  const move = (from, to) => {
    if (to < 0 || to >= pages.length || from === to) return;
    const p = pages[from];
    reorder(moveModule(pages, from, to), t('website.pg.said.moved', { title: p.title, place: String(to + 1), total: String(pages.length) }));
  };
  const dnd = useDragDrop({
    enabled: online && !busy,
    onDrop: (item, key) => {
      const to = pages.findIndex((p) => `page:${p.id}` === key);
      const from = pages.findIndex((p) => p.id === item.id);
      if (from >= 0 && to >= 0) move(from, to);
    },
  });
  const picked = dnd.picked;

  const setNav = async (p, on) => {
    qc.setQueryData(key, (d) => (d ? { ...d, pages: d.pages.map((x) => (x.id === p.id ? { ...x, show_in_nav: on } : x)) } : d));
    const ok = await run('site.page.save', { id: p.id, show_in_nav: on });
    if (ok) say(t(on ? (p.status === 'published' ? 'website.pg.said.inMenu' : 'website.pg.said.inMenuLater') : 'website.pg.said.outMenu', { title: p.title }));
    await refresh(key, ['site']);
  };
  const duplicate = async (p) => {
    const res = await run('site.page.duplicate', { id: p.id });
    if (res) { say(t('website.pg.said.copied', { title: res.page.title })); await refresh(key, ['site']); }
  };
  const undoable = (p) => say(t('website.pg.said.deleted', { title: p.title }), {
    undo: async () => {
      const back = await run('site.page.restore', { id: p.id });
      if (back) {
        say(back.page.slug === p.slug ? t('website.pg.said.back', { title: p.title }) : t('website.pg.said.backAt', { title: p.title, slug: back.page.slug }));
        await refresh(key, ['site']);
      }
    },
  });
  const remove = async (p) => {
    const i = pages.findIndex((x) => x.id === p.id);
    const res = await run('site.page.delete', { id: p.id });
    if (!res) return;
    await refresh(key, ['site']);
    undoable(p);
    // Its row is gone: the next page's name takes the focus.
    setTimeout(() => {
      const names = document.querySelectorAll('.wb-row__name');
      (names[i] || names[i - 1])?.focus();
    }, 30);
  };
  // Deleted from its builder: said here, with Undo.
  const navigate = useNavigate();
  const deleted = useLocation().state?.deleted;
  useEffect(() => {
    if (!deleted) return;
    navigate('.', { replace: true, state: null });
    undoable(deleted);
  }, [deleted]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="wb-page">
      {siteId && <SiteBack d={q.data} id={siteId} />}
      <div className="ops-head">
        <h1>{siteId && q.data ? <><span aria-hidden="true">{t('website.pg.title')}</span><span className="ws-sr">{t('website.pg.titleOf', { name: q.data.microsite.name })}</span></> : t('website.pg.title')}</h1>
        {!showNew && online && editable && <button type="button" className="btn btn-primary ops-tap" onClick={() => setParams({ new: '1' })}>{t('website.pg.newPage')}</button>}
      </div>
      {siteId ? null : <WebsiteTabs />}
      {showNew && editable && (
        <NewPageSheet onClose={() => setParams({})} siteId={siteId} siteKey={key}
          siteAddress={(q.data?.urls?.domains?.[0] ? `${q.data.urls.domains[0]}/` : null) || q.data?.urls?.site || '/site/'}
          social={q.data?.settings?.social || mainQ.data?.settings?.social} />
      )}

      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.pg.loading')}</p>}
      {siteId ? <SiteGone q={q} id={siteId} /> : q.isError && !noSignal(q) && <p className="error" role="alert">{q.error.message}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {pages.length > 0 && (
        <>
          <p className="wb-help">{t('website.pg.help')}</p>
          <ol className="wb-rows" aria-label={t('website.pg.listLabel')}>
            {pages.map((p, i) => {
              const isPicked = picked?.id === p.id;
              return (
                <li key={p.id} className="wb-row" data-drop-key={`page:${p.id}`} data-over={dnd.over(`page:${p.id}`)}
                  data-picked={isPicked ? '' : undefined}>
                  <button type="button" className="wb-handle" {...dnd.itemProps({ id: p.id, title: p.title })} disabled={!online || busy}
                    aria-label={isPicked ? t('website.f.list.picked', { name: p.title }) : t('website.f.list.move', { name: p.title })}>
                    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
                  </button>
                  <div className="wb-row__main">
                    <Link className="wb-row__name" to={`/website/pages/${p.id}`}>{p.title}</Link>
                    <span className="wb-row__sub">
                      <span className="wb-row__addr">{addressOf(p)}</span>
                      <PageStatus p={p} />
                    </span>
                  </div>
                  {picked && !isPicked ? (
                    <button type="button" className="btn wb-here" onClick={() => dnd.dropPicked(`page:${p.id}`)}>{t('website.f.list.here')}</button>
                  ) : (
                    <div className="wb-row__end">
                      <span className="wb-menu-toggle">
                        <input id={`wb-nav-${p.id}`} type="checkbox" checked={p.show_in_nav} disabled={!online || busy}
                          onChange={(e) => setNav(p, e.target.checked)} />
                        <label htmlFor={`wb-nav-${p.id}`}>{t('website.pg.inMenu')}<span className="ws-sr">: {p.title}</span></label>
                      </span>
                      <MoreMenu label={t('website.f.list.more', { name: p.title })} items={[
                        i > 0 && { label: t('website.f.list.up'), onClick: () => move(i, i - 1), disabled: !online || busy },
                        i < pages.length - 1 && { label: t('website.f.list.down'), onClick: () => move(i, i + 1), disabled: !online || busy },
                        p.status === 'published' && { label: t('website.pg.view'), href: `${siteRoot}${addressOf(p)}`, external: true },
                        { label: t('website.pg.duplicate'), onClick: () => duplicate(p), disabled: !online || busy },
                        p.slug !== 'home' && { label: t('website.pg.delete'), onClick: () => remove(p), danger: true, disabled: !online || busy },
                      ]} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {picked && (
            <div className="wb-hand" role="status">
              <span>{t('website.pg.moving', { title: <b key="b">{picked.title}</b> })}</span>
              <button type="button" className="btn btn-quiet" onClick={() => dnd.setPicked(null)}>{t('website.pg.cancel')}</button>
            </div>
          )}
          <div className="wb-ghost" ref={dnd.ghostRef} hidden={!dnd.dragging} aria-hidden="true">{dnd.dragging?.title}</div>
        </>
      )}
      <Toast toast={toast} onClear={clear} />
    </div>
  );
}
