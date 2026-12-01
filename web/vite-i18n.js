// The app's language chunks (I18N.md §2.2): one lazy chunk per language
// other than English, built from shared/i18n/locales/<code>/*.json.
//
//   import('virtual:i18n/pa')  →  export default { 'door.knockAt': '…', … }
//
// Only current words go in (made from today's English and passing the
// catalogue's checks); metadata (source_hash, origin, check, notes) stays
// out. Nothing generated is committed. English is never a chunk: each
// screen imports its own area's English. The website's islands never
// import this (they get their words in their props).
//
// Wired into vite.config.js with the provider (I18N.md §7, S1):
//   import { i18nLocales } from './vite-i18n.js';  plugins: [..., i18nLocales()]
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { englishCatalogue, readLocaleDir, localeModuleSource } from '../shared/i18n/catalogue.js';
import { isLang } from '../shared/i18n/languages.js';

const PREFIX = 'virtual:i18n/';
const HIDDEN = `\0${PREFIX}`;

export function i18nLocales({ dir = fileURLToPath(new URL('../shared/i18n/', import.meta.url)) } = {}) {
  const english = async () => {
    const areas = {};
    const en = join(dir, 'en');
    for (const f of readdirSync(en).filter((n) => n.endsWith('.js')).sort()) {
      areas[f.slice(0, -3)] = (await import(pathToFileURL(join(en, f)).href)).default;
    }
    return englishCatalogue(areas).words;
  };
  return {
    name: 'base-win-i18n',
    resolveId(id) {
      if (!id.startsWith(PREFIX)) return null;
      const code = id.slice(PREFIX.length);
      if (!isLang(code) || code === 'en') throw new Error(`i18n: no language chunk for "${code}"`);
      return `${HIDDEN}${code}`;
    },
    async load(id) {
      if (!id.startsWith(HIDDEN)) return null;
      const code = id.slice(HIDDEN.length);
      const folder = join(dir, 'locales', code);
      if (existsSync(folder) && this?.addWatchFile) this.addWatchFile(folder);
      return localeModuleSource(code, readLocaleDir(folder), await english());
    },
  };
}
