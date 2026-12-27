// The app's language (server/ext/langreview): English, or a language the
// campaign has approved and switched on and this member picked.
//
//   (lang-store.js holds the language and the t() that follows it)
//   setLanguage(code)      loads the language's words (its chunk, built by
//                          vite-i18n.js, and the campaign's layer from the
//                          server), then switches; English needs neither
//   useAppLanguage(me)     keeps the app in the member's saved choice while
//                          the campaign still offers it; the Shell is keyed
//                          by its answer, so a switch draws every screen again
//
// A member's choice is kept in this browser. A language the campaign stops
// offering, or one whose words can't be loaded, is English: never half a
// language, never a blank screen.
import { useEffect, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { APP_CODES } from '@base-win/shared/i18n/languages.js';
import { appLang, showLanguage, subscribe } from './lang-store.js';

// One line per language: the build makes each a chunk of its own.
const CHUNKS = {
  es: () => import('virtual:i18n/es'), de: () => import('virtual:i18n/de'), ja: () => import('virtual:i18n/ja'),
  pt: () => import('virtual:i18n/pt'), it: () => import('virtual:i18n/it'), sw: () => import('virtual:i18n/sw'),
  ar: () => import('virtual:i18n/ar'), he: () => import('virtual:i18n/he'), fr: () => import('virtual:i18n/fr'),
  pa: () => import('virtual:i18n/pa'), 'zh-Hans': () => import('virtual:i18n/zh-Hans'), 'zh-Hant': () => import('virtual:i18n/zh-Hant'),
  hi: () => import('virtual:i18n/hi'), tl: () => import('virtual:i18n/tl'), ko: () => import('virtual:i18n/ko'), ur: () => import('virtual:i18n/ur'),
};

const KEY = 'base.lang';
export const savedLanguage = () => { try { return localStorage.getItem(KEY) || 'en'; } catch { return 'en'; } };
const save = (code) => { try { if (code === 'en') localStorage.removeItem(KEY); else localStorage.setItem(KEY, code); } catch { /* private mode */ } };

// fetchWords(code) → { lang, words, english }: the campaign's layer (api.js
// passes its own apiGet, so this file imports nothing that imports it).
export const setLanguage = async (code, fetchWords) => {
  if (code === 'en' || !APP_CODES.includes(code) || !CHUNKS[code]) { save('en'); showLanguage(); return 'en'; }
  try {
    const [chunk, layer] = await Promise.all([CHUNKS[code](), fetchWords(code)]);
    if (layer?.lang !== code) { showLanguage(); return 'en'; }
    save(code);
    showLanguage({ lang: code, shipped: chunk.default || {}, campaign: { words: layer.words || {}, english: layer.english || [] } });
    return code;
  } catch {
    showLanguage();
    return 'en';
  }
};

// The languages this member may pick, and the app kept in their choice.
export const useAppLanguage = (me, apiGet) => {
  const lang = useSyncExternalStore(subscribe, appLang, appLang);
  const signedIn = Boolean(me?.user?.id);
  const offered = useQuery({ queryKey: ['i18n-offered'], queryFn: () => apiGet('/i18n/offered'), enabled: signedIn, staleTime: 5 * 60_000 });
  const codes = offered.data?.offered?.map((l) => l.code);
  const want = savedLanguage();
  const key = codes ? codes.join() : null;
  useEffect(() => {
    if (!key) return;
    const ok = key.split(',');
    if (want !== 'en' && ok.includes(want)) { if (appLang() !== want) setLanguage(want, (c) => apiGet(`/i18n/words?lang=${encodeURIComponent(c)}`)); }
    else if (appLang() !== 'en') showLanguage();
  }, [key, want, apiGet]);
  return { lang, offered: offered.data?.offered || [] };
};
