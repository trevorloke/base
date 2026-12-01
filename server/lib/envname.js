// Which environment this server is: the one word in BASE_ENV, read exactly
// (spaces around it are dropped, capitals are not forgiven).
//   production   a client's own server: its campaign, its people
//   staging      base.win's test server, internal: every push to main
//   demo         base.win's public demo (demo.base.win), on the production
//                branch: what a visitor to base.win is shown
// Staging and demo are the two that hold the made-up sample campaign and
// never anything of a client's (SAMPLE_ENVS). What is on for them by name
// is on nowhere else: the sample and its reset (lib/samplecampaign.js), the
// frame and the sign-in with no password (lib/demo.js). Each also keeps
// staging's other rules: never a client's brand worked out from a name
// (lib/preset.js), a website search engines are told to leave alone
// (ext/site/public.js), nothing sent to a campaign's own website
// (ext/intake/website.js).
// Unset or misspelled, a hosted server is production — NODE_ENV is
// production (the Dockerfile sets it), or it runs on Render (RENDER is set on
// every service there) — so those powers stay off. Only a developer's
// machine is "local", and they are off there too.
// A leaf file (it reads the setting and nothing else), so lib/preset.js and
// lib/org.js can both read it.
import { setting } from '@base-win/shared/old-names';

export const ENV_NAMES = Object.freeze(['production', 'staging', 'demo']);
export const SAMPLE_ENVS = Object.freeze(['staging', 'demo']);

export const envName = (env = process.env) => {
  const named = String(setting('BASE_ENV', env) || '').trim();
  if (ENV_NAMES.includes(named)) return named;
  return env.NODE_ENV === 'production' || env.RENDER ? 'production' : 'local';
};
// Staging or demo, by name.
export const onSampleEnv = (env = process.env) => SAMPLE_ENVS.includes(envName(env));
