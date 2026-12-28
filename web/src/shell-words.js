// The app's frame (shared/i18n/en/common.js, through t()).
import english from '@base-win/shared/i18n/en/common.js';
import { liveT } from './lang-store.js';

export const t = liveT(english);
