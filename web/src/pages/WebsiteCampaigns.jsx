// Website → Petitions and pledges (/website/petitions, /website/petitions/:id).
//   The list: each one's title, petition or pledge, open or closed, how many
//   have signed — with a bar to its goal — and "See who signed" (People,
//   filtered to the tag a signature puts on the person: "Signed: <title>").
//   One yellow "New petition or pledge".
//   One petition or pledge: which kind (fixed once someone has signed), its
//   title, what people sign (the statement), a short excerpt, more about it
//   (Markdown), a goal, its address (/act/<address>). "Save" is the yellow
//   button; Close (no more signatures) or Open again beside it; ⋯ → View
//   on the site, Delete (Undo brings it back). A section on a page shows
//   one of these (Pages → a page → Add a section → Petition or pledge).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { action } from '../api.js';
import { NoSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import { MarkdownField } from '../components/MarkdownField.jsx';
import { MoreMenu, Toast, WebsiteTabs, useToast } from '../components/site/Bits.jsx';
import { TextField, uploadSitePicture } from '../components/site/Fields.jsx';
import { useSite, useSiteCampaign, useSiteCampaigns, useSiteRefresh } from '../components/site/useSite.js';
import { rebaseForm, slugInput, slugify } from '../components/site/builder.js';
import './shifts.css';
import '../editor.css';
import './website.css';
import { t } from '../insights-words.js';

const blank = { kind: 'petition', title: '', slug: '', excerpt: '', statement: '', body: '', goal: '' };
const formOf = (c) => ({
  kind: c.kind, title: c.title || '', slug: c.slug || '', excerpt: c.excerpt || '', statement: c.statement || '',
  body: c.body || '', goal: c.goal == null ? '' : String(c.goal),
});
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const n = (x) => Number(x || 0).toLocaleString('en-CA');
const kindWord = (k) => t(k === 'pledge' ? 'website.act.kind.pledge' : 'website.act.kind.petition');
// People, filtered to who signed (the tag the form put on them). A tag with
// a comma would read as two in the filter: then the count only.
export const signersHref = (c) => (c.signers_tag && !c.signers_tag.includes(',') ? `/people?tag=${encodeURIComponent(c.signers_tag)}` : null);

export function Goal({ c }) {
  if (!c.goal) return <span className="wb-goal__n">{t('website.act.signed', { count: n(c.signatures) })}</span>;
  const pct = Math.min(100, Math.round((c.signatures / c.goal) * 100));
  return (
    <span className="wb-goal">
      <span className="wb-goal__n">{t('website.act.signedOf', { count: n(c.signatures), goal: n(c.goal) })}</span>
      <span className="wb-goal__bar" role="img" aria-label={t('website.act.pct', { pct: String(pct) })} data-full={pct >= 100 ? '' : undefined}>
        <span style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

function CampaignList({ say }) {
  const q = useSiteCampaigns();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const refresh = useSiteRefresh();
  const online = useOnline();
  const list = q.data?.campaigns || [];
  // ?new=1 (from a page's petition section): straight to a new one.
  useEffect(() => { if (params.get('new') === '1') navigate('/website/petitions/new', { replace: true }); }, [params, navigate]);
  const deleted = location.state?.deleted;
  useEffect(() => {
    if (!deleted) return;
    navigate('.', { replace: true, state: null });
    say(t('website.act.said.deleted', { title: deleted.title }), {
      undo: async () => {
        try {
          const back = await action('site.campaign.restore', { id: deleted.id });
          await refresh(['site-campaigns'], ['site']);
          say(back.campaign.slug === deleted.slug ? t('website.act.said.back', { title: deleted.title }) : t('website.act.said.backAt', { title: deleted.title, slug: back.campaign.slug }));
        } catch (e) { say(e.message); }
      },
    });
  }, [deleted, navigate, refresh, say]);
  return (
    <div className="wb-page">
      <div className="ops-head">
        <h1>{t('website.act.title')}</h1>
        {online && <button type="button" className="btn btn-primary ops-tap" onClick={() => navigate('/website/petitions/new')}>{t('website.act.new')}</button>}
      </div>
      <WebsiteTabs />
      {noSignal(q) && <NoSignal />}
      {q.isPending && !noSignal(q) && <p className="muted">{t('website.act.loading')}</p>}
      {q.isError && !noSignal(q) && <p className="error" role="alert">{q.error.message}</p>}
      {q.isSuccess && list.length === 0 && <p className="ops-empty">{t('website.act.none')}</p>}
      {list.length > 0 && (
        <ul className="wb-rows">
          {list.map((c) => {
            const who = signersHref(c);
            return (
              <li key={c.id} className="wb-row wb-row--camp">
                <div className="wb-row__main">
                  <Link className="wb-row__name" to={`/website/petitions/${c.id}`}>{c.title}</Link>
                  <span className="wb-row__sub">
                    <span className="chip">{kindWord(c.kind)}</span>
                    {c.status === 'open' ? <span className="chip chip-ok">{t('website.act.open')}</span> : <span className="chip ops-chip-muted">{t('website.act.closed')}</span>}
                    <span className="wb-row__addr">/act/{c.slug}</span>
                  </span>
                  <Goal c={c} />
                </div>
                {who && c.signatures > 0 && (
                  <Link className="btn btn-quiet wb-tap wb-row__who" to={who}>{t('website.act.who')}<span className="ws-sr">: {c.title}</span></Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function CampaignEditor({ id, say }) {
  const isNew = id === 'new';
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const refresh = useSiteRefresh();
  const online = useOnline();
  const q = useSiteCampaign(isNew ? null : id);
  const siteQ = useSite();
  const [form, setForm] = useState(isNew ? blank : null);
  const [camp, setCamp] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // The words on screen, as they are now (a slow answer is merged into them).
  const formRef = useRef(form);
  formRef.current = form;
  useEffect(() => {
    const c = q.data?.campaign;
    if (!c || q.isFetching || camp?.id === c.id) return;
    setCamp(c);
    // Just made, with words typed while it was being made: those.
    const carried = location.state?.form;
    setForm(carried && typeof carried === 'object' ? { ...formOf(c), ...carried } : formOf(c));
    if (carried) navigate('.', { replace: true, state: null });
  }, [q.data, q.isFetching, camp?.id, location.state, navigate]);
  useEffect(() => () => { if (!isNew) qc.invalidateQueries({ queryKey: ['site-campaign', id] }); }, [qc, id, isNew]);
  const dirty = useMemo(() => (form && (isNew ? Boolean(form.title.trim()) : camp && !same(form, formOf(camp)))), [form, camp, isNew]);
  useEffect(() => {
    const warn = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const signed = camp?.signatures || 0;
  const siteRoot = (siteQ.data?.urls?.site || '/site/').replace(/\/$/, '');

  // The server's copy back. sent: the words as they were when the request
  // went — whatever was typed since stays (and stays "Not saved yet").
  const done = (c, words, sent) => {
    setCamp(c);
    const next = rebaseForm(formRef.current, sent, formOf(c));
    setForm(next);
    qc.setQueryData(['site-campaign', c.id], { campaign: c });
    refresh(['site-campaigns'], ['site']);
    if (words) say(words);
    if (isNew) navigate(`/website/petitions/${c.id}`, { replace: true, state: same(next, formOf(c)) ? null : { form: next } });
  };
  const save = async () => {
    if (!form.title.trim()) { setError(t('website.act.err.title')); return; }
    const goal = form.goal === '' ? null : Math.round(Number(form.goal));
    if (goal !== null && !(goal >= 1)) { setError(t('website.act.err.goal')); return; }
    setBusy(true);
    setError(null);
    const sent = form;
    try {
      const res = await action('site.campaign.save', {
        ...(isNew ? {} : { id }), kind: sent.kind, title: sent.title.trim(), slug: sent.slug.trim() || undefined,
        excerpt: sent.excerpt, statement: sent.statement, body: sent.body, goal,
      });
      done(res.campaign, isNew ? t('website.act.said.made', { slug: res.campaign.slug }) : t('website.act.said.saved'), sent);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  // Close or open again: only that changes — words not saved yet stay as
  // they are, still to be saved.
  const openClose = async (open) => {
    setBusy(true);
    setError(null);
    const sent = formOf(camp);
    try {
      const res = await action('site.campaign.close', { id, open });
      done(res.campaign, open ? t('website.act.said.open') : t('website.act.said.closed'), sent);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await action('site.campaign.delete', { id });
      await refresh(['site-campaigns'], ['site']);
      navigate('/website/petitions', { replace: true, state: { deleted: { id, title: camp?.title || form.title, slug: camp?.slug } } });
    } catch (e) { setError(e.message); setBusy(false); }
  };

  if (!isNew && noSignal(q)) return <div className="wb-page"><NoSignal /></div>;
  if (!isNew && q.isError) {
    return (
      <div className="wb-page">
        <Link className="ops-back" to="/website/petitions">{t('website.act.back')}</Link>
        <p className="error" role="alert">{q.error.status === 404 ? t('website.act.gone') : q.error.message}</p>
      </div>
    );
  }
  if (!form) return <div className="wb-page"><p className="muted">{t('website.act.loading')}</p></div>;
  const who = camp ? signersHref(camp) : null;

  return (
    <div className="wb-page">
      <Link className="ops-back" to="/website/petitions">{t('website.act.back')}</Link>
      <div className="wb-build__head">
        <div className="wb-build__title">
          <h1>{isNew ? t(form.kind === 'pledge' ? 'website.act.newPledge' : 'website.act.newPetition') : form.title || t('website.act.untitled')}</h1>
          {camp && (
            <span className="wb-build__meta">
              <span className="chip">{kindWord(camp.kind)}</span>
              {camp.status === 'open' ? <span className="chip chip-ok">{t('website.act.open')}</span> : <span className="chip ops-chip-muted">{t('website.act.closed')}</span>}
              <Goal c={camp} />
              {who && signed > 0 && <Link to={who}>{t('website.act.who')}</Link>}
              {dirty && <span className="wb-saved" data-state="blocked">{t('website.act.notSaved')}</span>}
            </span>
          )}
        </div>
        <div className="wb-build__actions">
          {camp && (
            <button type="button" className="btn ops-tap" disabled={busy || !online} onClick={() => openClose(camp.status !== 'open')}>
              {camp.status === 'open' ? t('website.act.close') : t('website.act.reopen')}
            </button>
          )}
          <button type="button" className="btn btn-primary ops-tap" disabled={busy || !online || !dirty} onClick={save}>
            {busy ? t('website.act.saving') : isNew ? t('website.act.make') : t('website.act.save')}
          </button>
          {camp && (
            <MoreMenu label={t('website.act.more')} items={[
              { label: t('website.act.view'), href: `${siteRoot}/act/${camp.slug}`, external: true },
              { label: t('website.act.delete'), onClick: remove, danger: true },
            ]} />
          )}
        </div>
      </div>
      {error && <p className="wb-alert" role="alert">{error}</p>}
      <div className="card wb-editor">
        <fieldset className="wb-group">
          <legend>{t('website.act.which')}</legend>
          {signed > 0 ? (
            <p className="wb-fixed">{t(camp.kind === 'pledge' ? 'website.act.fixedPledge' : 'website.act.fixedPetition')}</p>
          ) : (
            <div className="ops-seg wb-kind" role="group" aria-label={t('website.act.which')}>
              {['petition', 'pledge'].map((k) => (
                <button key={k} type="button" aria-pressed={form.kind === k} onClick={() => set('kind', k)}>{kindWord(k)}</button>
              ))}
            </div>
          )}
          <p className="wb-field__hint">{t('website.act.whichHint')}</p>
        </fieldset>
        <TextField id="wb-c-title" label={t('website.act.f.title')} max={160} value={form.title} onChange={(v) => set('title', v)} />
        <TextField id="wb-c-statement" label={t('website.act.f.statement')} max={1000} multiline rows={4} value={form.statement} onChange={(v) => set('statement', v)} />
        <TextField id="wb-c-excerpt" label={t('website.act.f.excerpt')} max={400} multiline value={form.excerpt} onChange={(v) => set('excerpt', v)} />
        <div className="wb-md">
          <MarkdownField id="wb-c-body" label={t('website.act.f.body')} value={form.body} rows={10} onChange={(v) => set('body', v)} upload={uploadSitePicture} />
        </div>
        <div className="form-row">
          <div className="field wb-field wb-field--narrow">
            <label htmlFor="wb-c-goal">{t('website.act.f.goal')}</label>
            <input id="wb-c-goal" className="input" type="number" inputMode="numeric" min={1} step={1} value={form.goal}
              placeholder="5000" onChange={(e) => set('goal', e.target.value)} />
          </div>
          <div className="field wb-field">
            <label htmlFor="wb-c-slug">{t('website.act.f.address')}</label>
            <div className="wb-slug">
              <span className="wb-slug__root" aria-hidden="true">/act/</span>
              <input id="wb-c-slug" className="input" maxLength={60} autoComplete="off" spellCheck={false} value={form.slug}
                placeholder={slugify(form.title) || 'made-from-the-title'} onChange={(e) => set('slug', slugInput(e.target.value))} />
            </div>
          </div>
        </div>
        {who && signed > 0 && (
          <p className="wb-field__hint">{t('website.act.tagHint', { tag: camp.signers_tag })}</p>
        )}
      </div>
    </div>
  );
}

export default function WebsiteCampaigns() {
  const { id } = useParams();
  const { toast, say, clear } = useToast();
  return (
    <>
      {id ? <CampaignEditor key={id} id={id} say={say} /> : <CampaignList say={say} />}
      <Toast toast={toast} onClear={clear} />
    </>
  );
}
