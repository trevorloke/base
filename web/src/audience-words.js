// The audience rules' words (shared/i18n/en/audience.js, through t()).
import english from '@base-win/shared/i18n/en/audience.js';
import { liveT } from './lang-store.js';

export const t = liveT(english);
