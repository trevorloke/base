// Get out the vote's words (shared/i18n/en/vote.js, through t()).
import english from '@base-win/shared/i18n/en/vote.js';
import { liveT } from './lang-store.js';

export const t = liveT(english);
