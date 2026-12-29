// ⋯ → Page settings (WA decision 19): the page's address, its words for
// search engines and shares, its share picture and "In the menu" — what
// used to open first as Page details, now out of the way.
import { useState } from 'react';
import { Dialog } from '../Bits.jsx';
import { ImageField, TextField, ToggleField } from '../Fields.jsx';
import { slugInput } from '../builder.js';
import { t as wt } from '../../../insights-words.js';

const SYSTEM = { home: 'website.bd.homeFixed', news: 'website.bd.newsFixed' };

export function PageSettings({ open, onClose, draft, base, change, onSlug, languagesOn }) {
  const [slug, setSlug] = useState(base.slug);
  const [err, setErr] = useState(null);
  const live = base.status === 'published';
  const submit = async (e) => {
    e.preventDefault();
    setErr(null);
    if (!slug || slug === base.slug) return;
    const r = await onSlug(slug);
    if (r?.error) setErr(r.error); else if (r?.slug) setSlug(r.slug);
  };
  return (
    <Dialog open={open} title={wt('website.bd.pageSettings')} onClose={onClose}>
      <div className="wb-details__body">
        <form className="field wb-field" onSubmit={submit}>
          <label htmlFor="wb-slug">{wt('website.bd.address')}</label>
          {SYSTEM[base.slug] ? <p className="wb-fixed">{wt(SYSTEM[base.slug])}</p> : (
            <>
              <div className="wb-slug">
                <span className="wb-slug__root" aria-hidden="true">/</span>
                <input id="wb-slug" className="input" maxLength={60} autoComplete="off" spellCheck={false} value={slug}
                  aria-invalid={err ? 'true' : undefined} aria-describedby="wb-slug-hint"
                  onChange={(e) => { setSlug(slugInput(e.target.value)); setErr(null); }} />
                <button type="submit" className="btn wb-tap" disabled={!slug || slug === base.slug}>{wt('website.bd.changeAddress')}</button>
              </div>
              <p className="wb-field__hint" id="wb-slug-hint">
                {live ? wt('website.bd.slugLive') : wt('website.bd.slugHint')}
              </p>
              {err && <p className="wb-field__err">{err}</p>}
            </>
          )}
        </form>
        <TextField id="wb-desc" label={wt('website.bd.description')} max={300} multiline value={draft.description}
          onChange={(v) => change((d) => ({ ...d, description: v }), 'description')} />
        <ImageField plain id="wb-share" label={wt('website.bd.sharePicture')} value={draft.image}
          hint={wt('website.bd.shareHint')}
          onChange={(v) => change((d) => ({ ...d, image: v }))} />
        <ToggleField id="wb-nav" label={wt('website.bd.inMenu')} value={draft.show_in_nav}
          hint={live ? null : wt('website.bd.oncePublished')} onChange={(v) => change((d) => ({ ...d, show_in_nav: v }))} />
        {languagesOn && (
          <ToggleField id="wb-check-first" label={wt('website.bd.checkFirst')} value={draft.check_first}
            hint={wt('website.bd.checkFirstHint')} onChange={(v) => change((d) => ({ ...d, check_first: v }))} />
        )}
        <div className="ops-actions"><button type="button" className="btn wb-tap" onClick={onClose}>{wt('website.bd.done')}</button></div>
      </div>
    </Dialog>
  );
}
