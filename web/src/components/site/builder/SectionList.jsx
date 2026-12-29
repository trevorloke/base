// The page's sections in order (WA decision 19): one card each — a drag
// handle, its drawing, its name and first words, ⋯ (Hide, Duplicate, Move
// up, Move down, Delete) — a thin + between every two and "Add a section"
// at the end. Tapping a card opens its form. An empty page: one big
// "Add your first section". The same order as the page, for keyboards and
// screen readers.
import { MODULE_BY_KIND } from '@base-win/shared/site/catalogue';
import { MoreMenu } from '../Bits.jsx';
import { Thumb } from '../thumbs.jsx';
import { summaryOf } from '../builder.js';
import { t as wt } from '../../../insights-words.js';

const GRIP = <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>;

function Plus({ at, onAdd, disabled }) {
  return (
    <li className="wb-plus" role="none">
      <button type="button" className="wb-plus__btn" onClick={() => onAdd(at)} disabled={disabled} aria-label={wt('website.bd.addHere', { place: String(at + 1) })}>
        <span aria-hidden="true">+</span>
      </button>
    </li>
  );
}

export function SectionList({ modules, problems, campaigns, dnd, locked, onOpen, onAdd, onMove, onHide, onDuplicate, onRemove }) {
  const picked = dnd.picked;
  const full = modules.length >= 60;
  if (!modules.length) {
    return (
      <div className="wb-first">
        <button type="button" className="btn wb-first__btn" onClick={() => onAdd(0)} disabled={locked}>{wt('website.bd.addFirst')}</button>
        <p className="wb-help">{wt('website.bd.pickOne')}</p>
      </div>
    );
  }
  return (
    <>
      {modules.length > 1 && <p className="wb-help">{wt('website.bd.dragHelp')}</p>}
      <ol className="wb-cards" aria-label={wt('website.bd.sectionsList')}>
        {modules.map((m, i) => {
          const def = MODULE_BY_KIND[m.kind];
          const label = def?.label || m.kind;
          const isPicked = picked?.id === m.id;
          const bad = problems.some((p) => p.id === m.id);
          const sum0 = summaryOf(m, { campaigns });
          const sum = sum0 && sum0.toLowerCase() !== label.toLowerCase() ? sum0 : '';
          return [
            i > 0 && <Plus key={`plus-${m.id}`} at={i} onAdd={onAdd} disabled={locked || full} />,
            <li key={m.id} id={`wb-sec-${m.id}`} className="wb-card" data-drop-key={`sec:${m.id}`} data-over={dnd.over(`sec:${m.id}`)}
              data-hidden={m.hidden ? '' : undefined} data-bad={bad ? '' : undefined} data-picked={isPicked ? '' : undefined} data-kind={m.kind}>
              <button type="button" className="wb-handle" {...dnd.itemProps({ id: m.id, label })} disabled={locked}
                aria-label={isPicked ? wt('website.bd.pickedUp', { section: label }) : wt('website.bd.moveSection', { place: String(i + 1), section: label })}>
                {GRIP}
              </button>
              <button type="button" className="wb-card__open" onClick={() => onOpen(m.id)}>
                <span className="wb-card__pic"><Thumb kind={m.kind} /></span>
                <span className="wb-card__words">
                  <span className="wb-card__name"><span className="ws-sr">{wt('website.bd.sectionNo', { place: String(i + 1) })}{' '}</span>{label}</span>
                  {sum && <span className="wb-card__sum">{sum}</span>}
                </span>
                {m.hidden && <span className="chip ops-chip-muted">{wt('website.bd.hidden')}</span>}
                {bad && <span className="chip chip-danger">{wt('website.bd.needsLook')}</span>}
              </button>
              {picked && !isPicked ? (
                <button type="button" className="btn wb-here" onClick={() => dnd.dropPicked(`sec:${m.id}`)}>{wt('website.bd.moveHere')}</button>
              ) : (
                <MoreMenu label={wt('website.bd.moreSection', { place: String(i + 1), section: label })} items={[
                  { label: m.hidden ? wt('website.bd.showOnPage') : wt('website.bd.hideFromPage'), onClick: () => onHide(i, !m.hidden) },
                  { label: wt('website.bd.duplicate'), onClick: () => onDuplicate(i), disabled: full },
                  i > 0 && { label: wt('website.bd.moveUp'), onClick: () => onMove(i, i - 1) },
                  i < modules.length - 1 && { label: wt('website.bd.moveDown'), onClick: () => onMove(i, i + 1) },
                  { label: wt('website.bd.delete'), onClick: () => onRemove(i), danger: true },
                ]} />
              )}
            </li>,
          ];
        })}
      </ol>
      {picked && (
        <div className="wb-hand" role="status">
          <span>{wt('website.bd.moving', { section: <b key="s">{picked.label}</b> })}</span>
          <button type="button" className="btn btn-quiet" onClick={() => dnd.setPicked(null)}>{wt('website.bd.cancel')}</button>
        </div>
      )}
      <div className="wb-ghost" ref={dnd.ghostRef} hidden={!dnd.dragging} aria-hidden="true">{dnd.dragging?.label}</div>
      <button type="button" className="btn wb-add ops-tap" onClick={() => onAdd(modules.length)} disabled={locked || full}>{wt('website.bd.addSectionPlus')}</button>
    </>
  );
}
