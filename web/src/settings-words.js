// The app's own languages (shared/i18n/en/settings.js, through t()).
import english from '@base-win/shared/i18n/en/settings.js';
import { liveT } from './lang-store.js';

export const t = liveT(english);
