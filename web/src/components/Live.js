// Live (GET /api/live, server/ext/live): one stream per open tab that says
// which kinds of thing just changed, by name only. A screen showing one of
// them reads it again through its own address, so a block lit at a door is
// on the City map a moment later, and a crew's yes is on Crews.
//
//   - Held only while the tab is visible. Coming back, or reconnecting
//     after a drop, reads everything live again once (what was missed).
//   - `bye`: this person has too many streams open; this tab stops asking
//     and its screens keep their own slower refresh.
//   - No stream at all (an old browser, a proxy that buffers): the screens'
//     own refresh still runs. Nothing here is needed for a screen to work.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { at } from '../base.js';

// Topic → the screens' copies to read again (query keys, by their start).
export const LIVE_TOPICS = {
  blocks: [['blocks']],
  crews: [['crews'], ['crewAsks']],
  decide: [['drafts']],
  circle: [['circle']],
  echo: [['echo']],
  stakeholders: [['stakeholders']],
};

export function useLive(me) {
  const qc = useQueryClient();
  const id = me?.user?.id || null;
  useEffect(() => {
    if (!id || typeof EventSource === 'undefined') return undefined;
    let es = null;
    let stopped = false;
    let opened = false;
    const again = (names) => {
      for (const n of names) for (const queryKey of LIVE_TOPICS[n] || []) qc.invalidateQueries({ queryKey });
    };
    const close = () => { if (es) { es.close(); es = null; } };
    const open = () => {
      if (stopped || es || document.visibilityState !== 'visible') return;
      es = new EventSource(at('/api/live'), { withCredentials: true });
      // Every open after the first is a return: read what was missed.
      es.onopen = () => { if (opened) again(Object.keys(LIVE_TOPICS)); opened = true; };
      es.addEventListener('changed', (e) => {
        try { const names = JSON.parse(e.data); if (Array.isArray(names)) again(names); } catch { /* a bad message */ }
      });
      es.addEventListener('bye', () => { stopped = true; close(); });
    };
    const seen = () => { if (document.visibilityState === 'visible') open(); else close(); };
    document.addEventListener('visibilitychange', seen);
    open();
    return () => { stopped = true; document.removeEventListener('visibilitychange', seen); close(); };
  }, [id, qc]);
}
