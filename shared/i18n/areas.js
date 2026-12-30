// Catalogue areas (shared/i18n/en/<area>.js) and the review part each
// belongs to (I18N.md §2.10). A campaign approves a language part by part;
// a word shows in a language only when its area's part is approved there.
//
//   app       the signed-out screens, the field app and the desk
//   messages  email and text product words, and the public pages people
//             reach from them (/u /bu /lu /learn /go)
//   site      the website's fixed words
export const PARTS = Object.freeze(['app', 'messages', 'site']);

export const AREAS = Object.freeze({
  common: 'app', auth: 'app', brand: 'app', profile: 'app', date: 'app', errors: 'app', server: 'app',
  today: 'app', map: 'app', door: 'app', shifts: 'app', inbox: 'app', training: 'app', vote: 'app',
  people: 'app', money: 'app', texting: 'app', ladders: 'app', website: 'app', reports: 'app',
  settings: 'app', review: 'app', search: 'app', demo: 'app', events: 'app', support: 'app',
  imports: 'app', outreach: 'app', win: 'app', banks: 'app', media: 'app', letters: 'app', decide: 'app', agents: 'app', usage: 'app',
  team: 'app',
  lists: 'app',
  membership: 'app',
  audience: 'app',
  activity: 'app',
  signs: 'app',
  city: 'app',
  crews: 'app',
  stakeholders: 'app',
  myblocks: 'app',
  echo: 'app',
  ask: 'app',
  email: 'messages', messages: 'messages',
  site: 'site',
});
// The areas the app's main chunk carries (every other area lands in the
// chunk of the screens that use it).
export const MAIN_AREAS = Object.freeze(['common', 'auth', 'brand', 'date', 'errors']);

export const partOf = (area) => (Object.hasOwn(AREAS, area) ? AREAS[area] : null);
