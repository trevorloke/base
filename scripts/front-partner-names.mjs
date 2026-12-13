// Partner names: the outside companies and products base.win connects to or
// runs on. The public website (apps/front) and its chat say what each one is
// for, by kind ("your own calendar", "a popular email list service", "our
// payment provider"), and never its name. The names are shown in the app,
// under Settings.
//   · server/test/front-no-partners.test.js holds every public page to this,
//     and lists the few disclosures where the name is the point.
//   · scripts/front-chat-grounding.mjs keeps the names out of what the chat
//     is told.
// A new connection adds its name here.

// Said only of the company or product, in any letter case.
const ANY = [
  'Google', 'Gmail', 'Gemini', 'YouTube', 'Outlook', 'Microsoft', 'Hotmail', 'iCloud', 'Stripe', 'PayPal', 'Mailchimp',
  'CallHub', 'Zapier', 'Twilio', 'SendGrid', 'Cloudflare', 'Facebook', 'Instagram', 'WhatsApp', 'TikTok', 'LinkedIn',
  'Twitter', 'OpenStreetMap', 'Nominatim', 'GitHub', 'NationBuilder', 'Action Network', 'Ecanvasser', 'Bluesky',
  'CARTO', 'GiverLever', 'Postgres', 'PostgreSQL', 'Postmark', 'Mailgun', 'Telnyx', 'Vonage', 'AWS', 'Heroku', 'Vercel',
  'Netlify', 'OpenAI', 'Anthropic', 'reCAPTCHA', 'Mapbox', 'Calendly', 'Typeform', 'Jotform', 'Squarespace', 'WordPress',
  'Webflow', 'Airtable', 'Dropbox', 'OneDrive', 'Office 365', 'ActBlue', 'WinRed', 'Eventbrite', 'Vimeo', 'Reddit',
];
// Also an everyday word in small letters ("an apple", "render", "resend"):
// the name only with its capital. Sheets and Workspace are here too: with a
// capital they are the products, wherever in a sentence they stand.
const CAPITAL = ['Apple', 'Meta', 'Render', 'Resend', 'Slack', 'Yahoo', 'Turnstile', 'Amazon', 'Stadia', 'Wix', 'Sheets', 'Workspace'];
// Also an everyday word that can open a sentence with a capital ("Drive
// turnout", "Make the next ask"): the name only with its capital inside a
// sentence (after a small letter or a comma), or standing alone (a label in a
// drawing, a cell in a table).
const INSIDE = ['Drive', 'Zoom', 'Square', 'Make', 'Excel', 'Threads'];

const alt = (words) => words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|');
const TESTS = [
  new RegExp(`\\b(?:${alt(ANY)})\\b`, 'gi'),
  new RegExp(`\\b(?:${alt(CAPITAL)})\\b`, 'g'),
  new RegExp(`(?<=[\\p{Ll},][^\\S\\n])(?:${alt(INSIDE)})\\b`, 'gu'),
  new RegExp(`^\\s*(?:${alt(INSIDE)})\\s*$`, 'gm'),
];
const NAMES = new Map([...ANY, ...CAPITAL, ...INSIDE].map((n) => [n.toLowerCase(), n]));

// A web address is where a link goes, not a name said to the reader.
const ADDRESS = /\b(?:https?:\/\/|mailto:)[^\s<>"')]+/g;

// The partner names in a text, each once, in the order they first appear.
// The text is read a line at a time, so pass one block of words per line.
export const partnersIn = (text) => {
  const words = String(text).replace(ADDRESS, ' ').replace(/[^\S\n]+/g, ' ');
  const found = [];
  for (const re of TESTS) for (const m of words.matchAll(re)) found.push([m.index, NAMES.get(m[0].trim().replace(/\s+/g, ' ').toLowerCase()) ?? m[0].trim()]);
  return [...new Set(found.sort((a, b) => a[0] - b[0]).map((f) => f[1]))];
};
