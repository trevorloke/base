// The campaign's rules for what an agent helps write, held by the platform
// (ext/drafts guards), not by any agent's instructions:
//
//   · Agents never write about opponents. A draft an agent made that names
//     one the campaign listed is refused where it would be kept, and the
//     agent is told why. A person's later change to it is held to the same.
//   · Every message an agent helped write carries the AI disclosure line
//     the campaign chose, in the words the manager approves.
//
// A name matches as whole words, whatever its case or accents: "Lee" is
// found in "Vote Lee!" and not in "Leeds". List a last name by itself to
// catch it alone.
import { registerDraftGuard } from '../drafts/kinds.js';

export const DEFAULT_DISCLOSURE = 'Written with help from AI.';
export const MAX_OPPONENTS = 50;

const plain = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
export const cleanOpponents = (list) => [...new Map((list || [])
  .map((n) => String(n ?? '').trim().replace(/\s+/g, ' ').slice(0, 80))
  .filter((n) => words(n).length)
  .map((n) => [words(n).join(' '), n])).values()].slice(0, MAX_OPPONENTS);

// Every string anywhere in a draft's content.
const stringsOf = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(stringsOf) : []);
export const namedOpponent = (content, opponents) => {
  const hay = ` ${stringsOf(content).map((s) => words(s).join(' ')).join(' | ')} `;
  return (opponents || []).find((n) => { const w = words(n).join(' '); return w && hay.includes(` ${w} `); }) || null;
};

export const rulesOf = async (q, ws) => {
  const r = (await q.query('select opponents, disclosure from agent_caps where workspace_id = $1', [ws])).rows[0];
  const list = typeof r?.opponents === 'string' ? JSON.parse(r.opponents) : r?.opponents;
  return { opponents: Array.isArray(list) ? list : [], disclosure: String(r?.disclosure || '').trim() || DEFAULT_DISCLOSURE };
};

registerDraftGuard(async (q, ws, { content, def }) => {
  const rules = await rulesOf(q, ws);
  const who = namedOpponent(content, rules.opponents);
  if (who) return { wrong: `This draft names ${who}. Agents don’t write about opponents` };
  return typeof def?.disclose === 'function' ? { content: def.disclose(content, rules.disclosure) } : null;
});
