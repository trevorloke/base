// base.win support's visits in the app (server/ext/operator/visits.js): the
// words (shared/i18n/en/support.js, through t()).
import english from '@base-win/shared/i18n/en/support.js';
import { liveT } from './lang-store.js';

export const t = liveT(english);
export const stateWord = (s) => (t.has(`support.state.${s}`) ? t(`support.state.${s}`) : String(s || ''));
export const hoursWord = (n) => t('support.visits.hours', { n });
