// The two risk labels (VISION-PIPELINE 3.7), worked out from what a merge
// changes. The release gate reads them for G-CLASS (GATE.md 2.1); a pull
// request may also carry either label by hand (a backfill or a first-run job
// that reads a client's history cannot be seen in the diff).
//
//   infra      render.yaml, .github/workflows/**, and the gate's own files
//              (release-gate.json, scripts/release-gate*.mjs, this file,
//              scripts/staging-*.mjs, scripts/commit-status.mjs): they take effect the moment they are
//              merged, not at Promote, so they merge Monday to Wednesday.
//   risk:data  start-up SQL added in the server that ALTERs users, persons,
//              events, contacts or gifts; any CREATE INDEX on a table the
//              same change does not create; any DROP. Shipped only through
//              the Tuesday lane, one a week. Not counted: tests; comment
//              lines; sample-only code that never runs on a client's server
//              (server/lib/samplecampaign.js, guarded by BASE_ENV=staging or demo);
//              and the control centre's own database (apps/platform), which
//              holds no client's people and is gated by Promote ops from W2.
//
//   node scripts/risk-class.mjs <base> <head>     prints {"infra":…,"riskData":…,"why":[…]}
import { execFileSync } from 'node:child_process';

const INFRA = [
  /^render\.yaml$/,
  /^\.github\/workflows\//,
  /^release-gate\.json$/,
  /^scripts\/release-gate(-lib)?\.mjs$/,
  /^scripts\/risk-class\.mjs$/,
  /^scripts\/staging-[a-z-]+\.mjs$/,
  /^scripts\/commit-status\.mjs$/,
];
// Where a client's start-up SQL lives: the server, never its tests, and not
// the code that runs only where the sample is held, on staging and the demo
// (base.win's own servers, never a client's).
const SQL_HOME = /^server\/.*\.(js|mjs|sql)$/;
const TEST = /(^|\/)test\//;
const STAGING_ONLY = new Set(['server/lib/samplecampaign.js']);
// A comment line (//, /*, *, --) names SQL; it does not run it.
const COMMENT = /^\s*(\/\/|\/\*|\*|--)/;
const DATA_TABLES = /\balter\s+table\s+(if\s+exists\s+)?(only\s+)?"?(users|persons|events|contacts|gifts)"?\b/i;
const DROP = /\bdrop\s+(table|index|column|constraint|schema|view|type)\b/i;
const INDEX = /\bcreate\s+(unique\s+)?index\s+(if\s+not\s+exists\s+)?(\w+\s+)?on\s+(only\s+)?"?(\w+)"?/i;
const CREATES = /\bcreate\s+table\s+(if\s+not\s+exists\s+)?"?(\w+)"?/gi;

// files: every path changed; added: [{ file, line }] for each added line.
export const classify = ({ files = [], added = [] } = {}) => {
  const why = [];
  const infraFiles = files.filter((f) => INFRA.some((re) => re.test(f)));
  if (infraFiles.length) why.push(`infra: ${infraFiles.slice(0, 5).join(', ')}${infraFiles.length > 5 ? ` and ${infraFiles.length - 5} more` : ''}`);
  const sql = added.filter((a) => SQL_HOME.test(a.file) && !TEST.test(a.file) && !STAGING_ONLY.has(a.file) && !COMMENT.test(a.line));
  const created = new Set(sql.flatMap((a) => [...a.line.matchAll(CREATES)].map((m) => m[2].toLowerCase())));
  let riskData = false;
  for (const { file, line } of sql) {
    if (DATA_TABLES.test(line)) { riskData = true; why.push(`risk:data: ${file} alters a table that holds a client's people or history`); }
    if (DROP.test(line)) { riskData = true; why.push(`risk:data: ${file} drops something`); }
    const ix = INDEX.exec(line);
    if (ix && !created.has(ix[5].toLowerCase())) { riskData = true; why.push(`risk:data: ${file} builds an index on the existing table ${ix[5]}`); }
  }
  return { infra: infraFiles.length > 0, riskData, why: [...new Set(why)] };
};

// The added lines of a diff (git diff -U0 output).
export const addedLines = (patch) => {
  const out = [];
  let file = null;
  for (const line of String(patch).split('\n')) {
    if (line.startsWith('+++ ')) { file = line.slice(4).replace(/^b\//, ''); continue; }
    if (line.startsWith('+') && file && file !== '/dev/null') out.push({ file, line: line.slice(1) });
  }
  return out;
};

export const classifyRange = (base, head, cwd = process.cwd()) => {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const files = git('diff', '--name-only', base, head).split('\n').filter(Boolean);
  const added = addedLines(git('diff', '-U0', '--no-color', base, head, '--', 'server'));
  return classify({ files, added });
};

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) { console.error('usage: node scripts/risk-class.mjs <base> <head>'); process.exit(2); }
  console.log(JSON.stringify(classifyRange(base, head)));
}
