// The builder's top bar (WA decision 19): ← Pages, the page's title (edited
// in place), its status, "Saved 2:14 pm", Undo and Redo, Phone / Computer,
// Preview, ⋯ and the one primary Publish.
import { Link } from 'react-router-dom';
import { MoreMenu, SaveState } from '../Bits.jsx';
import { t as wt } from '../../../insights-words.js';

export function statusOf(base, dirty) {
  if (base.status !== 'published') return { words: wt('website.bd.draft'), cls: 'ops-chip-muted' };
  if (base.changed || dirty) return { words: wt('website.bd.publishedChanged'), cls: 'chip-warn' };
  return { words: wt('website.bd.published'), cls: 'chip-ok' };
}

export function TopBar({
  pagesPath, title, onTitle, onTitleDone, base, dirty, save, onRetry, onSite,
  undo, redo, canUndo, canRedo, size, onSize, preview, onPreview, showSide, onSide, onFull,
  publishing, canPublish, nothingNew, onPublish, more,
}) {
  const st = statusOf(base, dirty);
  const live = base.status === 'published';
  const undoHint = canUndo ? wt('website.bd.undoLast') : wt('website.bd.undoNone');
  return (
    <header className="wb-top">
      <div className="wb-top__row">
        <Link className="ops-back wb-top__back" to={pagesPath}>{wt('website.bd.backPages')}</Link>
        <div className="wb-top__title">
          <h1 className="ws-sr">{title || wt('website.bd.untitled')}</h1>
          <label className="ws-sr" htmlFor="wb-title-in">{wt('website.bd.pageTitle')}</label>
          <input id="wb-title-in" className="wb-top__in" value={title} maxLength={120} autoComplete="off"
            aria-invalid={!title.trim() ? 'true' : undefined} placeholder={wt('website.bd.giveTitle')}
            onChange={(e) => onTitle(e.target.value)} onBlur={onTitleDone} />
          {onSite && <p className="wb-build__on">{wt('website.bd.onSite', { site: onSite })}</p>}
        </div>
      </div>
      <div className="wb-top__row wb-top__row--tools">
        <span className="wb-top__meta">
          <span className={`chip ${st.cls}`}>{st.words}</span>
          <SaveState state={save} onRetry={onRetry} />
        </span>
        <span className="wb-top__tools">
          <button type="button" className="btn btn-quiet wb-tap wb-undo" onClick={undo} aria-disabled={!canUndo} title={undoHint}
            aria-keyshortcuts="Control+Z Meta+Z">{wt('website.bd.undo')}</button>
          <button type="button" className="btn btn-quiet wb-tap wb-redo" onClick={redo} aria-disabled={!canRedo}
            title={canRedo ? wt('website.bd.redoHint') : wt('website.bd.redoNone')} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y">{wt('website.bd.redo')}</button>
          <span className="ops-seg wb-top__size" role="group" aria-label={wt('website.bd.showAs')}>
            <button type="button" aria-pressed={size === 'phone'} onClick={() => onSize('phone')}>{wt('website.bd.phone')}</button>
            <button type="button" aria-pressed={size === 'wide'} onClick={() => onSize('wide')}>{wt('website.bd.computer')}</button>
          </span>
          <button type="button" className="btn wb-tap wb-top__side" aria-pressed={showSide} onClick={onSide}>{showSide ? wt('website.bd.hidePreview') : wt('website.bd.showPreview')}</button>
          <button type="button" className="btn wb-tap wb-top__full" onClick={onFull}>{wt('website.bd.preview')}</button>
          {preview ? (
            <a className="btn wb-tap wb-top__tab" href={preview} target="_blank" rel="noopener" onClick={onPreview}>
              {wt('website.bd.preview')}<span aria-hidden="true"> ↗</span><span className="ws-sr"> ({wt('website.bd.newTab')})</span>
            </a>
          ) : <button type="button" className="btn wb-tap wb-top__tab" disabled>{wt('website.bd.preview')}</button>}
          <MoreMenu label={wt('website.bd.morePage')} items={more} />
          <button type="button" className="btn btn-primary wb-tap wb-publish" onClick={onPublish} disabled={!canPublish || nothingNew || publishing}>
            {publishing ? wt('website.bd.publishing') : nothingNew ? wt('website.bd.published') : live ? wt('website.bd.publishChanges') : wt('website.bd.publish')}
          </button>
        </span>
      </div>
    </header>
  );
}
