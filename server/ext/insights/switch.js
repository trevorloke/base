// The switch and the settings (index.js).
//
//   settings.insights on the workspace: missing means off, as Events'
//   (ext/gatherings/switch.js). While off nothing is counted, no tag loads,
//   no banner shows, the website hosted elsewhere is refused (404) and
//   the numbers' read says { on: false }.
//
//   workspace.insights { on }   managers only; base.win support may turn it
//                               off, never on. Turned off, the day's marks
//                               and salts go at once (the numbers stay).
//   site.insights.save { ga4?, gtm?, meta_pixel?, origins?, weekly_email? }
//                               the Website area (managers by default):
//                               the campaign's own analytics tags (tags.js),
//                               the other addresses its script may count
//                               from, the Monday email. A save draws the
//                               website's pages again (their Content
//                               Security Policy names the tags' hosts).
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { cacheClear } from '../site/cache.js';
import { siteAction } from '../site/actions.js';
import { ID_FORMATS, cleanOrigin } from './rules.js';
import { W } from './words.js';
import { purgeMarks, queueDaily } from './jobs.js';
import { today } from './count.js';

export const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };
export const insightsOn = (settings) => parseJ(settings, {})?.insights === true;

export const MAX_ORIGINS = 5;
// site_settings.insights as kept, each part checked again on the way out.
export const tagsOf = (raw) => {
  const s = parseJ(raw, {}) || {};
  const id = (k) => (typeof s[k] === 'string' && ID_FORMATS[k].test(s[k]) ? s[k] : '');
  return {
    ga4: id('ga4'),
    gtm: id('gtm'),
    meta_pixel: id('meta_pixel'),
    origins: (Array.isArray(s.origins) ? s.origins : []).map(cleanOrigin).filter(Boolean).slice(0, MAX_ORIGINS),
    weekly_email: s.weekly_email === true,
  };
};
// Whether any outside tag is set (then the banner, and the hosts in the CSP).
export const anyTag = (t) => Boolean(t.ga4 || t.gtm || t.meta_pixel);

const NAMES = { ga4: 'Google Analytics', gtm: 'Google Tag Manager', meta_pixel: 'Meta Pixel' };
const idIn = z.string().trim().max(40).optional();

export const actions = {
  'workspace.insights': {
    roles: ['manager'],
    input: z.object({ on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (ctx.role !== 'manager') throw httpError(403, W.managersOnly);
      if (ctx.entry && input.on) throw httpError(403, W.managerTurnsOn);
      const row = (await tx.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0];
      const cur = parseJ(row?.settings, {}) || {};
      const was = cur.insights === true;
      cur.insights = input.on;
      await tx.query('update workspaces set settings = $2 where id = $1', [ctx.workspaceId, JSON.stringify(cur)]);
      emit('workspace', ctx.workspaceId, 'update', { insights: input.on });
      if (input.on && !was) await queueDaily(tx, ctx.workspaceId, today({ settings: cur }));
      if (!input.on && was) await purgeMarks(tx, ctx.workspaceId);
      return { on: input.on };
    },
    // Pages are drawn again: the tags and the banner come or go.
    after: async (db, ctx, result) => { cacheClear(ctx.workspaceId); return { result }; },
  },
  'site.insights.save': siteAction(z.object({
    ga4: idIn, gtm: idIn, meta_pixel: idIn,
    origins: z.array(z.string().trim().max(200)).max(MAX_ORIGINS * 2).optional(),
    weekly_email: z.boolean().optional(),
  }), async (tx, ctx, input, emit) => {
    const row = (await tx.query('select insights from site_settings where workspace_id = $1', [ctx.workspaceId])).rows[0];
    const cur = tagsOf(row?.insights);
    const next = { ...cur };
    for (const k of ['ga4', 'gtm', 'meta_pixel']) {
      if (input[k] === undefined) continue;
      const v = k === 'meta_pixel' ? input[k].replace(/\s+/g, '') : input[k].toUpperCase();
      if (v && !ID_FORMATS[k].test(v)) throw httpError(400, W.badId(NAMES[k]));
      next[k] = v;
    }
    if (input.origins !== undefined) {
      const list = input.origins.filter((o) => o.trim());
      const clean = list.map(cleanOrigin);
      if (clean.some((o) => !o)) throw httpError(400, W.badOrigin);
      const unique = [...new Set(clean)];
      if (unique.length > MAX_ORIGINS) throw httpError(400, W.tooManyOrigins);
      next.origins = unique;
    }
    if (input.weekly_email !== undefined) next.weekly_email = input.weekly_email;
    await tx.query('update site_settings set insights = $2, updated_at = now() where workspace_id = $1', [ctx.workspaceId, JSON.stringify(next)]);
    // The ids are public anyway (they are in the page); what changed is logged.
    emit('site_settings', ctx.workspaceId, 'update', { insights: next });
    return next;
  }),
};
