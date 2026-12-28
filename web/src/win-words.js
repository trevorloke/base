// Path to win's words (shared/i18n/en/win.js, through t()).
import english from '@base-win/shared/i18n/en/win.js';
import { liveT } from './lang-store.js';

export const t = liveT(english);
