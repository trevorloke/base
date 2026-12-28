// Import people's words (shared/i18n/en/imports.js, through t()).
import english from '@base-win/shared/i18n/en/imports.js';
import { liveT } from './lang-store.js';

export const t = liveT(english);
