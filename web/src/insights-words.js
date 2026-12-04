// Website → Numbers in the app (server/ext/insights): the words
// (shared/i18n/en/website.js, through t()), numbers and dates in the
// screen's language (shared/i18n/format.js), and the few things the screen,
// the Website tabs, the nav and Today ask.
//
//   t, fmt                the words; numbers, dates and money
//   insightsOn(me)        a manager has turned Website numbers on
//   mayInsights(me)       this member sees the screen (the site_stats area,
//                         which the server gives only while it is on; a
//                         manager always, to turn it on)
//   kindWord(kind)        a form's kind in words ('ext:signup' too)
//   dayWords(day, style)  a YYYY-MM-DD day in words, never shifted by a zone
import english from '@base-win/shared/i18n/en/website.js';
import { makeT } from '@base-win/shared/i18n/t.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';

export const fmt = makeFormat('en');
export const t = makeT('en', { english, number: (n) => fmt.number(n) });

export const insightsOn = (me) => me?.workspace?.settings?.insights === true;
export const mayInsights = (me) => me?.role === 'manager'
  || (insightsOn(me) && Array.isArray(me?.areas) && me.areas.includes('site_stats'));

const KINDS = ['petition', 'pledge', 'newsletter', 'volunteer', 'rsvp', 'contact', 'join', 'donate', 'ticket', 'tickets', 'signup'];
export const kindWord = (kind) => {
  const k = String(kind || '');
  if (k.startsWith('ext:')) return t('website.insights.kind.ext', { kind: kindWord(k.slice(4)) });
  return KINDS.includes(k) ? t(`website.insights.kind.${k}`) : t('website.insights.kind.other');
};

// A calendar day, written at noon UTC so no zone moves it to the day before.
export const dayWords = (day, style = 'monthDay') => fmt.date(`${String(day).slice(0, 10)}T12:00:00Z`, { style, tz: 'UTC' });
