// The demo's address must say the demo's own name (scripts/staging-check.mjs):
// https://demo.base.win, or any address whose first part is "demo", answers
// /api/health with env "demo". Under "staging" it would wear the Staging
// badge, and under any other name the sample and its door are off.
// → the one line the check fails with, or null.
export const demoEnvWrong = (hostname, env) => {
  if (!/^demo\./i.test(String(hostname || ''))) return null;
  if (env === 'demo') return null;
  return `the demo’s address says env ${env || 'nothing'}, not demo: set BASE_ENV to demo in Render → base-win-demo → Environment (docs/PROMOTE.md, “The demo’s name”)`;
};
