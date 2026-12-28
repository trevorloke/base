// What the desk says after a page is published (WebsitePage.jsx): pure, so
// a test reads it (server/test/authorized.test.js T18). "No Authorized by
// line yet" only when nothing at all is filled in (shared/site/authorized.js
// authorizedSet) — never because the old free line is empty while a
// financial agent is named.
import { authorizedSet } from '@base-win/shared/site/authorized';
import { langWord } from '@base-win/shared/site/languages';
import english from '@base-win/shared/i18n/en/website.js';
import { makeT } from '@base-win/shared/i18n/t.js';

const t = makeT('en', { english });

export const publishedWords = ({ langs = [], org = {}, older = 0 } = {}) => {
  // Each language by its own name (both Chinese scripts as 中文); past three, a count.
  const names = [...new Set(langs.map((c) => (c.startsWith('zh-') ? '中文' : langWord(c))))];
  const words = names.length > 3 ? [t('website.languages.count', { n: names.length })] : names;
  const noAuth = authorizedSet(org) === 'empty';
  const text = `Published.${words.length ? ` ${words.join(' and ')} update in about a minute.` : ''}${older ? ` ${older === 1 ? '1 older picture has' : `${older} older pictures have`} no description.` : ''}${noAuth ? ' Your site has no ‘Authorized by’ line yet.' : ''}`;
  return { text, noAuth };
};
