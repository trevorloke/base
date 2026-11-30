// Which commit this process runs, and since when (GATE.md 3.1).
//   commit     the first 7 characters of RENDER_GIT_COMMIT (or GIT_COMMIT), as
//              /api/health has always said; the ops poller and the staging
//              check read it.
//   sha        the full commit (40 hex characters), or null when none is set
//              or it is not a full commit. The release gate compares it with
//              the commit it would promote.
//   startedAt  when this process started (ISO), fixed once at load. A restart
//              on the same commit gives a new startedAt; the gate reads it
//              only as a correction to its own record (GATE.md 2.3).
// The repository is public, so both are already public; nothing here is about
// people. Used by server/index.js (/api/health). (ops.base.win's /healthz
// gets it with GATE G5, once ops has its staging copy: VISION-PIPELINE W2.)
export const STARTED_AT = new Date().toISOString();

export const running = (env = process.env) => {
  const raw = String(env.RENDER_GIT_COMMIT || env.GIT_COMMIT || '').trim();
  const sha = /^[0-9a-f]{40}$/i.test(raw) ? raw.toLowerCase() : null;
  return { commit: raw.slice(0, 7) || null, sha, startedAt: STARTED_AT };
};
