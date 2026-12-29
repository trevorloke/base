// A member's own blocks (GET /api/blocks/mine, server/ext/blocks): how many
// blocks they have had a real conversation on, how many of those they lit
// first, and how the neighbourhoods they worked in are doing. Counts only:
// no person, and never the number a neighbourhood needs. Nothing shows
// until the campaign has loaded its city's blocks.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import english from '@base-win/shared/i18n/en/myblocks.js';
import { liveT, liveFormat } from '../lang-store.js';
import { apiGet } from '../api.js';
import './my-blocks.css';

const t = liveT(english);
const fmt = liveFormat();
export const MY_BLOCKS_KEY = ['blocks', 'mine'];

export default function MyBlocks() {
  const q = useQuery({ queryKey: MY_BLOCKS_KEY, queryFn: ({ signal }) => apiGet('/blocks/mine', { signal }), refetchInterval: 60_000, retry: 0 });
  const d = q.data;
  if (!d?.loaded) return null;
  return (
    <section className="my-blocks" aria-labelledby="my-blocks-h" data-testid="my-blocks">
      <h2 className="today-h" id="my-blocks-h">{t('myblocks.h')}</h2>
      {d.lit === 0 ? (
        <p className="my-blocks__line">{t('myblocks.none')}</p>
      ) : (
        <p className="my-blocks__line">
          <strong>{t('myblocks.lit', { n: d.lit })}</strong>
          {d.first > 0 && <> {d.lit === 1 ? t('myblocks.firstOnly') : t('myblocks.first', { n: d.first })}</>}
        </p>
      )}
      {d.neighbourhoods.length > 0 && (
        <ul className="my-blocks__hoods">
          {d.neighbourhoods.map((n) => {
            const name = n.name ? t('myblocks.hood', { name: n.name }) : t('myblocks.hoodNoName');
            return (
              <li key={n.name} className="my-blocks__hood">
                <span className="my-blocks__name">{name}</span>
                <span className="my-blocks__count">{t('myblocks.progress', { lit: n.lit, blocks: n.blocks })}</span>
                <span className="my-blocks__bar" role="img" aria-label={t('myblocks.progressLabel', { name, lit: n.lit, blocks: n.blocks })}>
                  <span style={{ inlineSize: `${n.blocks ? Math.min(100, Math.round((n.lit * 100) / n.blocks)) : 0}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// The shift wrap (GET /api/blocks/wrap): the shift they just finished, with
// the doors and conversations they logged on it and the blocks they talked
// on. Shown for 18 hours after it ends, and only when they logged something.
export const WRAP_KEY = ['blocks', 'wrap'];
export function ShiftWrap() {
  const q = useQuery({ queryKey: WRAP_KEY, queryFn: ({ signal }) => apiGet('/blocks/wrap', { signal }), refetchInterval: 5 * 60_000, retry: 0 });
  const d = q.data;
  if (!d?.shift || !(d.doors > 0 || d.conversations > 0)) return null;
  return (
    <section className="my-blocks my-blocks--wrap" aria-labelledby="shift-wrap-h" data-testid="shift-wrap">
      <h2 className="today-h" id="shift-wrap-h">{t('myblocks.wrap.h', { title: d.shift.title })}</h2>
      <p className="my-blocks__nums">
        <span><strong>{t('myblocks.wrap.doors', { n: d.doors })}</strong></span>
        <span><strong>{t('myblocks.wrap.talks', { n: d.conversations })}</strong></span>
      </p>
      {d.loaded && d.blocks > 0 && (
        <p className="my-blocks__line">
          {t('myblocks.wrap.blocks', { n: d.blocks })}
          {d.first > 0 && <> {t('myblocks.wrap.first', { n: d.first })}</>}
        </p>
      )}
      <p className="my-blocks__thanks">{t('myblocks.wrap.thanks')}</p>
    </section>
  );
}

// A captain's own turfs (GET /api/blocks/captain): the crew by name, how
// much of the turf is lit, and the blocks still dark. Nothing shows for
// anyone who is not a captain.
export const MY_TURF_KEY = ['blocks', 'captain'];
export function MyTurf() {
  const q = useQuery({ queryKey: MY_TURF_KEY, queryFn: ({ signal }) => apiGet('/blocks/captain', { signal }), refetchInterval: 60_000, retry: 0 });
  const turfs = q.data?.turfs || [];
  if (!turfs.length) return null;
  return turfs.map((x) => {
    const hid = `my-turf-${x.id}`;
    const others = x.crew.length > 1;
    return (
      <section key={x.id} className="my-blocks my-blocks--turf" aria-labelledby={hid} data-testid="my-turf">
        <h2 className="today-h" id={hid}>{t('myblocks.turf.h', { name: x.name })}</h2>
        <p className="my-blocks__line">{t('myblocks.turf.captain')}</p>
        {x.blocks > 0 ? (
          <div className="my-blocks__hood">
            <span className="my-blocks__count">{t('myblocks.turf.lit', { lit: x.lit, blocks: x.blocks })}</span>
            <span className="my-blocks__bar" role="img" aria-label={t('myblocks.turf.litLabel', { name: x.name, lit: x.lit, blocks: x.blocks })}>
              <span style={{ inlineSize: `${Math.min(100, Math.round((x.lit * 100) / x.blocks))}%` }} />
            </span>
          </div>
        ) : <p className="my-blocks__line">{t('myblocks.turf.noBlocks')}</p>}
        <p className="my-blocks__line">{others ? t('myblocks.turf.crew', { names: fmt.list(x.crew) }) : t('myblocks.turf.alone')}</p>
        <p className="my-blocks__line" data-testid="my-turf-brought">
          {x.brought > 0 ? t('myblocks.turf.brought', { n: x.brought }) : t('myblocks.turf.broughtNone')}{' '}
          <Link to="/share">{t('myblocks.turf.shareLink')}</Link>
        </p>
        {x.blocks > 0 && (x.dark.length > 0 ? (
          <>
            <h3 className="my-blocks__sub">{t('myblocks.turf.darkH')}</h3>
            <ul className="my-blocks__dark">
              {x.dark.map((name, i) => <li key={`${name}-${i}`}>{name}</li>)}
              {x.dark_more > 0 && <li className="my-blocks__more">{t('myblocks.turf.darkMore', { n: x.dark_more })}</li>}
            </ul>
          </>
        ) : <p className="my-blocks__line">{t('myblocks.turf.allLit')}</p>)}
      </section>
    );
  });
}
