// base.win support's visits in the app (server/ext/operator/visits.js): the
// words (shared/i18n/en/support.js, through t()).
import english from '@base-win/shared/i18n/en/support.js';
import { makeT } from '@base-win/shared/i18n/t.js';

export const t = makeT('en', { english });
export const stateWord = (s) => (t.has(`support.state.${s}`) ? t(`support.state.${s}`) : String(s || ''));
export const hoursWord = (n) => t('support.visits.hours', { n });
