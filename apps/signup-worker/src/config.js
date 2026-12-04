// Everything a developer may need to change lives here or in wrangler.toml / secrets.

export const TERMS_VERSION = "2026-12-04";
export const SETUP_FEE_CENTS = 1900; // one-time, USD
export const SITE = "https://base.win";
export const ROOT_DOMAIN = "base.win";

// Plans a visitor can choose on /start/. `stripePriceVar` names the wrangler var holding the Stripe price id.
// No price id configured => only the $19 setup fee is charged now, and the plan is billed later by hand.
export const PLANS = {
  free:          { label: "Free",                         monthly: "$0/mo" },
  starter:       { label: "Starter",                      monthly: "$19/mo",            stripePriceVar: "PRICE_STARTER",       recurring: true },
  season_small:  { label: "Season pass, under 10,000 voters",  monthly: "$149 per season", stripePriceVar: "PRICE_SEASON_SMALL", recurring: false },
  season_medium: { label: "Season pass, 10,000 to 100,000 voters", monthly: "$349 per season", stripePriceVar: "PRICE_SEASON_MEDIUM", recurring: false },
  season_large:  { label: "Season pass, over 100,000 voters", monthly: "$799 per season", stripePriceVar: "PRICE_SEASON_LARGE", recurring: false },
  season_monthly:{ label: "Season pass, monthly",         monthly: "$49/mo",            stripePriceVar: "PRICE_SEASON_MONTHLY", recurring: true },
  team:          { label: "Team",                         monthly: "$199/mo",           stripePriceVar: "PRICE_TEAM",          recurring: true },
  organization:  { label: "Organization",                 monthly: "From $299/mo, billed annually", review: true },
};

export const ORG_TYPES = {
  candidate: "Candidate",
  slate: "Civic slate or party",
  nomination: "Nomination or leadership contest",
  organization: "Union, association, advocacy group or nonprofit",
};

// Names that can never be taken as yourname.base.win
export const RESERVED = new Set([
  "www", "demo", "ops", "api", "app", "admin", "mail", "email", "smtp", "staging", "status", "help", "support",
  "docs", "blog", "start", "base", "basewin", "login", "signin", "signup", "account", "accounts", "billing",
  "pay", "payments", "static", "assets", "cdn", "dev", "test", "preview", "news", "about", "pricing", "trust",
  "guides", "features", "compare", "terms", "privacy", "security", "root", "system", "official", "election",
  "elections", "vote", "voting",
  // and every name the control centre keeps for base.win (apps/platform/campaigns.mjs)
  "hq", "hub", "platform", "door", "desk", "field", "site", "sample",
]);

// What the person sees on the progress screen, in order.
export const STEPS = [
  "Payment received",
  "Creating your private database",
  "Building your campaign app",
  "Connecting yourname.base.win",
  "Adding your campaign details",
  "Sending your sign-in link",
];
