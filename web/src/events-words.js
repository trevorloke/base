// Events in the app (server/ext/gatherings): the words (shared/i18n/en/
// events.js, through t()) and the few things every screen of it asks.
//
//   t                    the events' words
//   eventsOn(me)         the campaign has turned events on (Settings)
//   KINDS / kindWord(k)  the kinds of event, in the order a picker shows them
//   statusWord(s)        a place's status in words
//   goingWords(g)        "12 going" or "12 of 80 going"
//   isManager(me)        cancelling and removing are a manager's
import english from '@base-win/shared/i18n/en/events.js';
import { makeT } from '@base-win/shared/i18n/t.js';

export const t = makeT('en', { english });

export const eventsOn = (me) => me?.workspace?.settings?.gatherings === true;
export const isManager = (me) => me?.role === 'manager';

export const KINDS = ['gala', 'fundraiser', 'town_hall', 'rally', 'house_party', 'training', 'kickoff', 'online', 'other'];
// Keys are written with dashes (town_hall → events.kind.town-hall).
const dash = (v) => String(v || '').replace(/_/g, '-');
export const kindWord = (k) => (t.has(`events.kind.${dash(k)}`) ? t(`events.kind.${dash(k)}`) : t('events.kind.other'));
export const statusWord = (s) => (t.has(`events.guests.status.${dash(s)}`) ? t(`events.guests.status.${dash(s)}`) : String(s || ''));

export const goingWords = (g, prefix = 'events.list') => {
  const n = Number(g?.issued) || 0;
  return g?.capacity ? t(`${prefix}.goingOf`, { n, cap: g.capacity }) : t(prefix === 'events.list' ? 'events.list.going' : 'events.one.going', { n });
};

// Where a booking came from, in words.
export const sourceWord = (s) => ({
  website: t('events.guests.fromWebsite'),
  desk: t('events.guests.fromDesk'),
  rsvp: t('events.guests.fromShift'),
}[s] || '');
