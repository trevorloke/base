// A member's own blocks (GET /api/blocks/mine, server/ext/blocks): how many
// blocks they have had a real conversation on, how many of those they lit
// first, and how the neighbourhoods they worked in are doing. Counts only:
// no person, and never the number a neighbourhood needs. Nothing shows
// until the campaign has loaded its city's blocks.
import { useQuery } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/myblocks.js';
import { liveT } from '../lang-store.js';
import { apiGet } from '../api.js';
import './my-blocks.css';

const t = liveT(english);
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
