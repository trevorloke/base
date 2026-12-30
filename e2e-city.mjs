// City (web/src/pages/City.jsx, server/ext/blocks): a fresh in-memory
// campaign.
//
// With no blocks, a manager is offered the loader. Picking a made-up city's
// GeoJSON file (four blocks, two of them placed in a neighbourhood by a
// second file of shapes) draws four blocks, none lit, and says where to set
// a win number. A conversation logged with someone living on a block lights
// it; a knock nobody answered does not. With a number in Path to win the
// meter reads as the count made by hand. Staff see the city and no loader.
// Measured at 1360 and 390: nothing runs off the side of the screen.
//
//   BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5753 node server/index.js &
//   BASE=http://127.0.0.1:5753 SHOTS=/tmp/city node e2e-city.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:3200';
const ADMIN = `${BASE}/admin`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-city';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 260) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = Math.random().toString(36).slice(2, 8);
const browser = await launchChromium();
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'America/Vancouver' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
const apiOf = (c) => async (path, body) => {
  const r = body === undefined ? await c.request.get(`${BASE}/api${path}`) : await c.request.post(`${BASE}/api${path}`, { data: body });
  return { status: r.status(), json: await r.json().catch(() => null) };
};
const api = apiOf(ctx);
const fits = async () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

const LAT = 49.19; const LNG = -122.85; const D = 0.001;
const square = (lat, lng, props = {}, size = D) => ({
  type: 'Feature', properties: props,
  geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]]] },
});
const blocksFile = { type: 'FeatureCollection', features: [
  square(LAT, LNG, { name: 'E1 <b>', hood: 'East' }), square(LAT, LNG + 0.002, { name: 'E2', hood: 'East' }),
  square(LAT, LNG + 0.004, { name: 'W1' }), square(LAT, LNG + 0.006, { name: 'W2' }),
  { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [LNG, LAT] } },
] };
const hoodsFile = { type: 'FeatureCollection', features: [square(LAT - D, LNG + 0.0035, { name: 'West' }, 0.004)] };
const asFile = (name, obj) => ({ name, mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(obj)) });

await page.goto(`${BASE}/signup`);
await page.fill('#su-name', 'Marco Manager');
if (await page.locator('#su-org').count()) await page.fill('#su-org', 'Imagine Surrey');
await page.fill('#su-email', `marco+${tag}@city.example`);
await page.fill('#su-password', 'surrey-forward-2026');
await page.click('button[type="submit"]');
await page.waitForURL(/\/admin\/?$/, { timeout: 15000 });

// ── No blocks: the loader ──
await page.goto(`${ADMIN}/city`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.city-empty', { timeout: 15000 });
const go = page.locator('.city-load button[type="submit"]');
check('with no blocks a manager is offered the loader, and can’t load nothing', /No blocks yet/.test(await page.locator('.city-empty').innerText()) && await go.isDisabled());
await page.screenshot({ path: `${SHOTS}/01-empty-1360.png` });
const files = page.locator('.city-load input[type="file"]');
await files.nth(0).setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('not json at all') });
await go.click();
await page.waitForSelector('.city-load [role="alert"]', { timeout: 10000 });
check('a file that isn’t GeoJSON is refused in plain words', /isn’t GeoJSON/.test(await page.locator('.city-load [role="alert"]').innerText()));
await files.nth(0).setInputFiles(asFile('blocks.geojson', blocksFile));
await files.nth(1).setInputFiles(asFile('neighbourhoods.geojson', hoodsFile));
await go.click();
await page.waitForSelector('.city-map path.city-block', { state: 'attached', timeout: 15000 });
await sleep(400);
check('four blocks are drawn, none lit', await page.locator('.city-map path.city-block').count() === 4 && await page.locator('.city-map path.city-block--lit').count() === 0);
check('the count says so', /0 blocks lit of 4/.test(await page.locator('[data-testid="city-lit"]').innerText()), await page.locator('[data-testid="city-lit"]').innerText());
check('with no win number the screen says where to set one', /Set a win number in Path to win/.test(await page.locator('.city-meter').innerText()) && await page.locator('.city-meter a[href$="/path-to-win"]').count() === 1);
const table = () => page.locator('.city-table tbody tr').allInnerTexts().then((r) => r.map((x) => x.replace(/\s+/g, ' ').trim()));
check('the neighbourhoods: two blocks placed by the file, two by the shapes', JSON.stringify(await table()) === JSON.stringify(['East 0 2', 'West 0 2']), JSON.stringify(await table()));

// ── People on the blocks, and conversations ──
const person = async (name, lat, lng) => (await api('/actions/person.create', { name, lat, lng })).json.person;
const e1a = await person('Ana Example', LAT + 0.0005, LNG + 0.0005);
const e1b = await person('Ben Example', LAT + 0.0002, LNG + 0.0008);
const e2 = await person('Cara Example', LAT + 0.0005, LNG + 0.0025);
const w1 = await person('Dev Example', LAT + 0.0005, LNG + 0.0045);
await api('/actions/contact.log', { person_id: e1a.id, channel: 'door', outcome: 'no_answer' });
await api('/actions/contact.log', { person_id: e1b.id, channel: 'door', outcome: 'contacted' });
await api('/actions/contact.log', { person_id: e2.id, channel: 'phone', outcome: 'contacted' });
check('the win number is saved', (await api('/actions/pathtowin.save', { races: { council: { how: 'direct', votes: 2 } } })).status === 200);
await api('/blocks?fresh=1');
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.city-map path.city-block--lit', { timeout: 15000 });
await sleep(400);
check('two blocks are lit: a knock nobody answered lit nothing', await page.locator('.city-map path.city-block--lit').count() === 2 && await page.locator('.city-map path.city-block--empty').count() === 1);
const meter = await page.locator('.city-meter').innerText();
// 2 supporters needed of 4 people is half. East needs 1 of 2 and has 2 lit (counts 1); West needs 1 of its 1 block with anyone and has none.
check('the meter is the count made by hand: 1 of 2 blocks, 50%', /50%/.test(meter) && /1 of 2 blocks/.test(meter) && /2 supporters needed of 4 people/.test(meter), meter);
const bar = page.locator('.city-meter [role="progressbar"]');
check('the meter says its numbers to a screen reader', await bar.getAttribute('aria-valuenow') === '1' && await bar.getAttribute('aria-valuemax') === '2' && /1 of 2 blocks, 50%/.test(await bar.getAttribute('aria-valuetext')));
check('the neighbourhoods show lit against needed', JSON.stringify(await table()) === JSON.stringify(['East 2 1 2', 'West 0 1 2']), JSON.stringify(await table()));
await page.locator('.city-map path.city-block--lit').first().hover();
await sleep(300);
const tip = await page.locator('.ptw-tt').first().innerHTML().catch(() => '');
check('a block’s name from the file is shown as text, never as markup', /E1 &lt;b&gt;|E2/.test(tip) && !/<b>/.test(tip), tip);
await page.screenshot({ path: `${SHOTS}/02-lit-1360.png` });
check('1360: City fits', await fits());
await page.setViewportSize({ width: 390, height: 844 });
await sleep(400);
check('390: City fits', await fits());
await page.screenshot({ path: `${SHOTS}/03-lit-390.png`, fullPage: true });
await page.setViewportSize({ width: 1360, height: 900 });

// ── The last block needed lights the meter to 100% without a reload ──
// Nothing nudges the screen: the live stream (components/Live.js) tells it.
await sleep(2200);
const litAt = Date.now();
await api('/actions/contact.log', { person_id: w1.id, channel: 'text', outcome: 'contacted' });
await page.waitForFunction(() => /100%/.test(document.querySelector('.city-meter')?.innerText || ''), null, { timeout: 10000, polling: 50 }).catch(() => {});
const litIn = Date.now() - litAt;
check('it is on this screen within two seconds, told by the live stream', /100%/.test(await page.locator('.city-meter').innerText()) && litIn < 2000, `${litIn} ms`);
check('a new conversation lights its block on this screen without a reload', /100%/.test(await page.locator('.city-meter').innerText()) && await page.locator('.city-map path.city-block--lit').count() === 3,
  await page.locator('.city-meter').innerText());

// ── Turfs: a lit block in its turf's colour, and the crew beside it ──
check('with no turf the screen says where to draw one', /Draw turfs on the Map/.test(await page.locator('.city-turfs').innerText()));
const turf = (await api('/actions/turf.create', { name: 'East side', color: '#7a3cff',
  polygon: [[LAT - 0.0005, LNG - 0.0005], [LAT - 0.0005, LNG + 0.0032], [LAT + 0.0015, LNG + 0.0032], [LAT + 0.0015, LNG - 0.0005]] })).json.turf;
const meUser = (await api('/auth/me')).json.user;
await api('/actions/turf.assign', { turf_id: turf.id, user_id: meUser.id });
await api('/blocks?fresh=1');
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="city-turf"]', { timeout: 15000 });
await sleep(400);
const trow = (await page.locator('[data-testid="city-turf"]').evaluate((r) => [r.cells[0], r.cells[2], r.cells[3], r.cells[4]].map((c) => c.textContent.trim()).join(' '))).replace(/\s+/g, ' ');
check('the turf is listed with its crew and its blocks', trow === 'East side Marco Manager 2 2', trow);
// Its captain: nobody until the desk names one of its crew.
const captain = page.getByLabel('Captain of East side');
check('a turf starts with no captain, and offers its crew', await captain.inputValue() === '' && (await captain.locator('option').allInnerTexts()).join('|') === 'No captain|Marco Manager');
await captain.selectOption({ label: 'Marco Manager' });
await page.waitForFunction(() => document.querySelector('.city-captain')?.selectedOptions[0]?.textContent === 'Marco Manager' && !document.querySelector('.city-captain').disabled, null, { timeout: 10000 });
const kept = (await api('/blocks?fresh=1'))?.json?.turfs?.[0];
check('the captain the desk names is kept', Boolean(kept?.captain) && kept.captain === kept.members[0].id, JSON.stringify(kept).slice(0, 200));
const fills = await page.locator('.city-map path.city-block--lit').evaluateAll((els) => els.map((e) => e.getAttribute('fill')).sort());
check('its two lit blocks are in its colour; the lit block on no turf is not', fills.filter((f) => f === '#7a3cff').length === 2 && fills.length === 3, JSON.stringify(fills));
await page.locator('.city-map path.city-block--lit[fill="#7a3cff"]').first().hover();
await sleep(300);
check('the tooltip names the turf, so colour is never the only sign', /Turf: East side/.test(await page.locator('.ptw-tt').first().innerText().catch(() => '')));
await page.screenshot({ path: `${SHOTS}/04-turfs-1360.png`, fullPage: true });
await page.setViewportSize({ width: 390, height: 844 });
await sleep(400);
check('390: City with turfs fits', await fits());
await page.setViewportSize({ width: 1360, height: 900 });

// ── Play Saturday: what the coming Saturday's shifts could light ──
await page.waitForSelector('[data-testid="city-play"]', { timeout: 15000 });
check('with no shift on Saturday, Play Saturday says to add one', /No shifts on Saturday, .+ yet/.test(await page.locator('[data-testid="city-play"]').innerText()),
  await page.locator('[data-testid="city-play"]').innerText());
// A dark block with someone on file, on a turf, and a Saturday shift that carries the turf.
const before = (await api('/blocks?fresh=1')).json.blocks;
// W2 has nobody on file yet.
const target = before.find((b) => b.name === 'W2');
const mid = [target.polygon.reduce((a2, c) => a2 + c[0], 0) / target.polygon.length, target.polygon.reduce((a2, c) => a2 + c[1], 0) / target.polygon.length];
const dara = (await api('/actions/person.create', { name: 'Dara Dark', lat: mid[0], lng: mid[1] })).json.person;
const satTurf = (await api('/actions/turf.create', { name: 'Saturday side', color: '#c2410c',
  polygon: [[mid[0] - 0.0007, mid[1] - 0.0007], [mid[0] - 0.0007, mid[1] + 0.0007], [mid[0] + 0.0007, mid[1] + 0.0007], [mid[0] + 0.0007, mid[1] - 0.0007]] })).json.turf;
const owner = satTurf.id;
const dayIn = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
const satDay = Array.from({ length: 7 }, (_, i) => dayIn(Date.now() + i * 86_400_000)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 6);
// 11:50 pm in Vancouver, so the shift is still ahead when the suite runs on a Saturday.
const satShift = (await api('/actions/shift.create', { title: 'Saturday canvass', starts_at: `${satDay}T23:50:00-08:00` })).json.shift;
await api('/actions/shift.turfs.set', { shift_id: satShift.id, turf_ids: [owner] });
const walker = (await api('/actions/person.create', { name: 'Sat Walker', email: `sat+${tag}@city.example` })).json.person;
await api('/actions/shift.assign', { shift_id: satShift.id, person_id: walker.id });
const plan = (await api('/blocks/saturday?fresh=1')).json;
check('the plan counts the dark blocks on Saturday’s turfs', plan.available && plan.day === satDay && plan.at_most.blocks === 1 && plan.blocks[0] === target.id && plan.people === 1,
  JSON.stringify({ ...plan, blocks: plan.blocks?.length }).slice(0, 300));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="city-play-most"]', { timeout: 15000 });
const playText = (await page.locator('[data-testid="city-play"]').innerText()).replace(/\s+/g, ' ');
check('the card says the day, the shift, the places and what could light',
  playText.includes('1 shift, 1 place filled') && playText.includes('If every crew finishes its turf: 1 more block lit.') && /The meter would (stay at|go from)/.test(playText), playText);
check('with no shift held yet, it gives no pace and says why', plan.at_pace === null && /No pace yet/.test(playText), playText);
check('nothing is in play on the map until asked', await page.locator('.city-map path.city-block--play').count() === 0);
await page.getByRole('button', { name: 'Play Saturday' }).click();
await page.waitForSelector('.city-map path.city-block--play', { timeout: 10000 });
check('Play shows exactly those blocks, dashed', await page.locator('.city-map path.city-block--play').count() === plan.at_most.blocks
  && await page.getByRole('button', { name: 'Stop' }).getAttribute('aria-pressed') === 'true');
await page.locator('.city-map path.city-block--play').first().hover();
await sleep(300);
check('a block in play says so in words', /In play on Saturday/.test(await page.locator('.ptw-tt').first().innerText().catch(() => '')));
await page.screenshot({ path: `${SHOTS}/07-play-saturday-1360.png`, fullPage: true });
await page.setViewportSize({ width: 390, height: 844 });
await sleep(400);
check('390: City with Play Saturday fits', await fits());
await page.setViewportSize({ width: 1360, height: 900 });
await page.getByRole('button', { name: 'Stop' }).click();
await sleep(300);
check('Stop puts the map back', await page.locator('.city-map path.city-block--play').count() === 0);
const afterPlay = (await api('/blocks?fresh=1')).json;
check('playing saved nothing: the block is still dark', afterPlay.blocks.find((b) => b.id === target.id).lit === false);
// The plan's props are taken away again (the walker stays on file, with no place), so the rest of this suite sees the city as it was.
await api('/actions/shift.delete', { id: satShift.id });
await api('/actions/turf.delete', { id: satTurf.id });
// Deleting a person takes a manager's typed yes; Dara is moved off the block instead.
await api('/actions/person.update', { id: dara.id, lat: LAT + 0.5, lng: LNG });
const tidy = (await api('/blocks?fresh=1')).json;
check('tidied: one turf, and W2 with nobody on file again', tidy.turfs.length === 1 && tidy.blocks.find((b) => b.id === target.id).people === 0, JSON.stringify(tidy.turfs.map((x) => x.name)));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="city-turf"]', { timeout: 15000 });

// ── Staff: the city, no loader ──
const inv = (await api('/actions/member.invite', { email: `sam+${tag}@city.example`, role: 'staff' })).json;
const sctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'America/Vancouver' });
const spage = await sctx.newPage();
spage.on('pageerror', (e) => errors.push(e.message));
const sapi = apiOf(sctx);
await sapi('/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Staff', password: 'join-pass-123' });
await spage.goto(`${ADMIN}/city`, { waitUntil: 'domcontentloaded' });
await spage.waitForSelector('.city-map path.city-block', { timeout: 15000 });
check('staff see the city and are offered no loader', await spage.locator('.city-load').count() === 0 && await spage.locator('.city-again').count() === 0);
check('the server refuses a staff load too', (await sapi('/actions/blocks.load', { geojson: blocksFile })).status === 403);

// ── A volunteer's own blocks, on their phone ──
const vinv = (await api('/actions/member.invite', { email: `vi+${tag}@city.example`, role: 'volunteer' })).json;
const vctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Vancouver' });
const vpage = await vctx.newPage();
vpage.on('pageerror', (e) => errors.push(e.message));
const vapi = apiOf(vctx);
await vapi('/auth/join', { token: vinv.joinUrl.split('/join/')[1], name: 'Vi Volunteer', password: 'join-pass-123' });
await vpage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await vpage.waitForSelector('[data-testid="my-blocks"]', { timeout: 15000 });
const mineText = async () => (await vpage.locator('[data-testid="my-blocks"]').innerText()).replace(/\s+/g, ' ');
check('a volunteer who has talked to nobody is told what lights a block', /Your blocks/.test(await mineText()) && /first real conversation lights a block/.test(await mineText()), await mineText());
check('the city itself stays with the desk', (await vapi('/blocks')).status === 403);
// ── A captain's own turf on their phone ──
check('a volunteer who captains nothing sees no turf card', await vpage.locator('[data-testid="my-turf"]').count() === 0);
const viUser = (await vapi('/auth/me')).json.user;
await api('/actions/turf.assign', { turf_id: kept.id, user_id: viUser.id });
const made = await api('/actions/turf.captain', { turf_id: kept.id, user_id: viUser.id });
check('the desk makes the volunteer the turf’s captain', made.status === 200, JSON.stringify(made.json).slice(0, 200));
await api('/blocks?fresh=1');
await vpage.reload({ waitUntil: 'domcontentloaded' });
await vpage.waitForSelector('[data-testid="my-turf"]', { timeout: 15000 });
const turfText = (await vpage.locator('[data-testid="my-turf"]').innerText()).replace(/\s+/g, ' ');
check('the captain sees their turf: its crew, its lit blocks, and that none are dark',
  /Your turf: East side/.test(turfText) && /2 of 2 blocks lit/.test(turfText) && /Crew: Marco Manager and Vi Volunteer/.test(turfText) && /Nobody has signed up through your crew’s share links yet\. Get your link/.test(turfText) && /Every block with someone on file is lit/.test(turfText), turfText);
check('390: Today with the turf card fits', await vpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await vpage.locator('[data-testid="my-turf"]').scrollIntoViewIfNeeded();
await vpage.screenshot({ path: `${SHOTS}/08-my-turf-390.png` });
// ── Your circle: the crew's week, and a thank-you in the captain's words ──
await vpage.waitForSelector('[data-testid="circle"]', { timeout: 15000 });
const circleApi = (await vapi('/circle')).json.circles[0].members;
const circleText = (await vpage.locator('[data-testid="circle"]').innerText()).replace(/\s+/g, ' ');
check('the captain sees their crew by name with each one’s week, and is not in the list themselves',
  circleApi.length === 1 && circleApi[0].name === 'Marco Manager' && /Your circle/.test(circleText) && circleText.includes('Marco Manager')
  && circleText.includes(`${circleApi[0].doors} door`) && circleText.includes(`${circleApi[0].conversations} conversation`) && !/Vi Volunteer/.test(circleText), circleText);
await vpage.locator('[data-testid="circle-member"]').getByRole('button', { name: 'Say thanks' }).click();
const thanksWords = `Marco, thank you for the doors on 72 Ave. ${tag}`;
await vpage.getByLabel('Your thanks to Marco Manager').fill(thanksWords);
check('390: Today with the thank-you box fits', await vpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await vpage.locator('[data-testid="circle"]').scrollIntoViewIfNeeded();
await vpage.screenshot({ path: `${SHOTS}/11-circle-390.png` });
await vpage.getByRole('button', { name: 'Send thanks' }).click();
await vpage.waitForFunction(() => /Sent\. Marco Manager will see it on their Today/.test(document.querySelector('[data-testid="circle"]')?.innerText || ''), null, { timeout: 15000 });
check('the thank-you is sent, and the card says where it shows', true);
check('a second one the same day is refused', (await vapi('/actions/circle.thank', { turf_id: kept.id, user_id: meUser.id, words: 'again' })).status === 409);

// Where the circle talks: the captain's own group, in their own app.
const groupCard = vpage.locator('[data-testid="circle-group"]');
check('a circle not set up yet says so', /Tell your crew where you talk/.test(await groupCard.innerText()));
await groupCard.getByRole('button', { name: 'Set up your circle' }).click();
await vpage.getByLabel('Name of your circle').fill('East side walkers');
await vpage.getByLabel('Where it talks').selectOption('whatsapp');
await vpage.getByLabel('Invite link').fill('https://example.org/not-whatsapp');
await vpage.getByLabel('Topics').fill('Saturday walks, Lawn signs');
await groupCard.getByRole('button', { name: 'Save' }).click();
await groupCard.locator('[role="alert"]').waitFor({ timeout: 15000 });
check('a link that is not the app’s own is refused, in words', /invite link from the group itself/.test(await groupCard.locator('[role="alert"]').innerText()));
await vpage.getByLabel('Invite link').fill(`https://chat.whatsapp.com/Invite${tag}`);
check('390: Today with the circle form fits', await vpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await groupCard.scrollIntoViewIfNeeded();
await vpage.screenshot({ path: `${SHOTS}/11b-circle-setup-390.png` });
await groupCard.getByRole('button', { name: 'Save' }).click();
await vpage.waitForFunction(() => /East side walkers, on WhatsApp/.test(document.querySelector('[data-testid="circle-group"]')?.innerText || ''), null, { timeout: 15000 });
check('saved: the captain sees the name, the app and the topics', /Talking about: Saturday walks, Lawn signs/.test(await groupCard.innerText()) && /Your crew see it on their Today/.test(await groupCard.innerText()), await groupCard.innerText());

await page.goto(`${ADMIN}/`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="circle-thanks"]', { timeout: 15000 });
await page.waitForSelector('[data-testid="crew-group"]', { timeout: 15000 });
const crewGroup = page.locator('[data-testid="crew-group"]');
const crewGroupText = (await crewGroup.innerText()).replace(/\s+/g, ' ');
const way = crewGroup.getByRole('link', { name: 'Open the group' });
check('the crew member sees where their crew talks, who runs it and the way in',
  /East side walkers, on WhatsApp/.test(crewGroupText) && /Run by Vi Volunteer, captain of East side/.test(crewGroupText)
  && await way.getAttribute('href') === `https://chat.whatsapp.com/Invite${tag}` && /noopener/.test(await way.getAttribute('rel')), crewGroupText);
await crewGroup.scrollIntoViewIfNeeded();
await page.screenshot({ path: `${SHOTS}/12b-crew-group-1360.png` });
const thanksText = (await page.locator('[data-testid="circle-thanks"]').innerText()).replace(/\s+/g, ' ');
check('the crew member reads it on their own Today, in the captain’s words', thanksText.includes(thanksWords) && /From Vi Volunteer, captain of East side/.test(thanksText), thanksText);
await page.screenshot({ path: `${SHOTS}/12-thanks-1360.png` });
await page.goto(`${ADMIN}/city`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="city-turf"]', { timeout: 15000 });

// ── The captain asks their own crew to a short shift ──
check('with no shift short, the captain is offered nothing to ask', await vpage.locator('[data-testid="captain-ask"]').count() === 0);
const winv = (await api('/actions/member.invite', { email: `wes+${tag}@city.example`, role: 'volunteer' })).json;
const wctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Vancouver' });
const wapi = apiOf(wctx);
await wapi('/auth/join', { token: winv.joinUrl.split('/join/')[1], name: 'Wes Walker', password: 'join-pass-123' });
await api('/actions/person.create', { name: 'Wes Walker', email: `wes+${tag}@city.example`, tags: ['volunteer'] });
await api('/actions/turf.assign', { turf_id: kept.id, user_id: (await wapi('/auth/me')).json.user.id });
const sat = (await api('/actions/shift.create', { title: 'Saturday canvass', starts_at: new Date(Date.now() + 48 * 3600_000).toISOString(), ends_at: new Date(Date.now() + 51 * 3600_000).toISOString(), capacity: 3 })).json.shift;
await vpage.reload({ waitUntil: 'domcontentloaded' });
await vpage.waitForSelector('[data-testid="captain-ask-shift"]', { timeout: 15000 });
const askText = async () => (await vpage.locator('[data-testid="captain-ask"]').innerText()).replace(/\s+/g, ' ');
check('the captain sees the short shift and how many of their crew could be asked', /Shifts that need your crew/.test(await askText()) && /Saturday canvass/.test(await askText()) && /3 seats open/.test(await askText()) && /Ask 1 of your crew/.test(await askText()), await askText());
check('who is free is not named', !/Wes/.test(await askText()));
await vpage.locator('[data-testid="captain-ask"]').scrollIntoViewIfNeeded();
await vpage.screenshot({ path: `${SHOTS}/09-captain-ask-390.png` });
await vpage.locator('[data-testid="captain-ask-shift"] button').click();
await vpage.waitForSelector('[data-testid="captain-ask"] [role="status"]', { timeout: 15000 });
await vpage.waitForFunction(() => /Everyone free on your crew has been asked/.test(document.querySelector('[data-testid="captain-ask"]')?.innerText || ''), null, { timeout: 15000 });
check('the card counts the answers so far', /Asked so far: 0 yes, 0 no, 1 waiting/.test(await askText()), await askText());
check('one tap asks them, and says so', /Asked 1 person\. They answer on their own phone\./.test(await askText()), await askText());
const wesAsks = (await wapi('/crews/asks')).json.asks;
check('the crew member finds the ask on their own Today', wesAsks.length === 1 && wesAsks[0].shift_id === sat.id, JSON.stringify(wesAsks).slice(0, 200));
check('390: Today with the ask card fits', await vpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await wctx.close();
// ── Crew colours on the volunteer's own map ──
const litRead = (await vapi('/blocks/lit')).json.blocks;
check('a crew member is given the lit blocks of their own turf, and nothing else about them', litRead.length === 2 && litRead.every((b) => b.turf_id === kept.id && Object.keys(b).sort().join() === 'color,id,polygon,turf_id'), JSON.stringify(litRead).slice(0, 200));
await vpage.goto(`${BASE}/map`, { waitUntil: 'domcontentloaded' });
await vpage.waitForSelector('path.map-lit-block', { state: 'attached', timeout: 20000 });
const litDrawn = await vpage.evaluate(() => [...document.querySelectorAll('path.map-lit-block')].map((p) => p.getAttribute('fill')));
check('their map draws those blocks in the turf’s colour', litDrawn.length === 2 && new Set(litDrawn).size === 1 && /^#[0-9a-f]{6}$/i.test(litDrawn[0]), JSON.stringify(litDrawn));
await sleep(1200);
await vpage.screenshot({ path: `${SHOTS}/10-map-crew-colours-390.png` });
await vpage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
const w2 = await person('Eli Example', LAT + 0.0005, LNG + 0.0065);
// A shift she is on that ends in a few seconds, so its wrap can show.
await api('/actions/person.create', { name: 'Vi Volunteer', email: `vi+${tag}@city.example`, tags: ['volunteer'] });
const ending = new Date(Date.now() + 8000);
const wrapShift = (await api('/actions/shift.create', { title: 'Evening canvass', starts_at: new Date(Date.now() - 3600_000).toISOString(), ends_at: ending.toISOString(), capacity: 4 })).json.shift;
const joined = await vapi('/actions/shift.join', { shift_id: wrapShift.id });
check('the volunteer is on a shift that is about to end', joined.status === 200, JSON.stringify(joined.json).slice(0, 200));
const logged = await vapi('/actions/contact.log', { person_id: w2.id, channel: 'door', outcome: 'contacted' });
check('the volunteer logs a conversation on a dark block', logged.status === 200, JSON.stringify(logged.json).slice(0, 200));
await api('/blocks?fresh=1');
await vpage.reload({ waitUntil: 'domcontentloaded' });
await vpage.waitForSelector('.my-blocks__hood', { timeout: 15000 });
check('their Today says they lit it, and how the neighbourhood is doing', /conversation on 1 block/.test(await mineText()) && /first to light it/.test(await mineText()) && /West 2 of 2 blocks lit/.test(await mineText()), await mineText());
check('no win number and nobody by name', !/needed|Example/.test(await mineText()));
check('390: Today with the card fits', await vpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await sleep(Math.max(0, ending.getTime() - Date.now()) + 1200);
await vpage.reload({ waitUntil: 'domcontentloaded' });
await vpage.waitForSelector('[data-testid="shift-wrap"]', { timeout: 15000 });
const wrapText = (await vpage.locator('[data-testid="shift-wrap"]').innerText()).replace(/\s+/g, ' ');
check('once the shift ends, its wrap: doors, conversations, and the block she lit', /Your shift: Evening canvass/.test(wrapText) && /1 door/.test(wrapText) && /1 conversation/.test(wrapText) && /on 1 block/.test(wrapText) && /1 of them was dark until you got there/.test(wrapText), wrapText);
check('390: Today with the wrap fits', await vpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await vpage.locator('[data-testid="shift-wrap"]').scrollIntoViewIfNeeded();
await vpage.screenshot({ path: `${SHOTS}/06-shift-wrap-390.png` });
await vpage.locator('[data-testid="my-blocks"]').scrollIntoViewIfNeeded();
await vpage.screenshot({ path: `${SHOTS}/05-my-blocks-390.png` });

// ── The same screen for a whole province: ridings by region ──
await page.setViewportSize({ width: 1360, height: 900 });
await page.goto(`${ADMIN}/city`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="city-scope"]', { state: 'attached', timeout: 15000 });
await page.locator('.city-again summary', { hasText: 'What this map covers' }).click();
const scopeForm = page.locator('[data-testid="city-scope"]');
check('a manager is asked what the map covers, and a city is the start', await scopeForm.locator('input[value="city"]').isChecked() && await scopeForm.locator('.city-scope__pct').count() === 0);
await scopeForm.locator('input[value="province"]').check();
check('a province asks what share of a riding lights it, starting at 1 in 100', await scopeForm.locator('.city-scope__pct').inputValue() === '1');
await scopeForm.locator('.city-scope__pct').fill('half');
await scopeForm.locator('button[type="submit"]').click();
check('a share that is not a number is refused in plain words', /whole number from 0 to 100/.test(await scopeForm.locator('[role="alert"]').innerText()));
await scopeForm.locator('.city-scope__pct').fill('50');
await scopeForm.locator('button[type="submit"]').click();
await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Province', null, { timeout: 15000 });
const sq = (lat, lng, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + 0.01, lat], [lng + 0.01, lat + 0.01], [lng, lat + 0.01], [lng, lat]]] } });
// Two ridings that cover the same people as the blocks above (each a little wider than the made-up city), named the way Elections BC names them.
const ridingsFile = { type: 'FeatureCollection', features: [
  sq(49.185, -122.855, { ED_NAME: 'Riding One', region: 'South Coast' }), sq(49.185, -122.845, { ED_NAME: 'Riding Two', region: 'South Coast' }),
  sq(54.0, -125.0, { ED_NAME: 'Riding Three', region: 'North' }),
] };
// Loaded through the screen's own loader, which now asks for ridings.
await page.evaluate(() => document.querySelectorAll('details.city-again').forEach((d) => { d.open = true; }));
const loadText = (await page.locator('.city-load').innerText()).replace(/\s+/g, ' ');
check('the loader asks for a ridings file and region shapes', /Ridings file \(GeoJSON\)/.test(loadText) && /Region shapes/.test(loadText) && /Load ridings/.test(loadText), loadText.slice(0, 300));
await files.nth(0).setInputFiles(asFile('ridings.geojson', ridingsFile));
await go.click();
await page.waitForFunction(() => /Loaded 3 ridings/.test(document.querySelector('.city-load')?.textContent || ''), null, { timeout: 15000 });
check('a ridings file loads by its own names and regions', true);
await sleep(600);
const ptext = (await page.locator('.ops-page, main').first().innerText()).replace(/\s+/g, ' ');
check('the screen speaks of ridings and regions, and says the rule', /Province/.test(ptext) && /50% of the people on file/.test(ptext) && /ridings? lit of 3/.test(ptext) && /Regions/.test(ptext) && !/Neighbourhoods|blocks lit/.test(ptext), ptext.slice(0, 1200));
check('turfs stay with maps of blocks', await page.locator('.city-turfs').count() === 0);
const regions = await page.locator('.city-table tbody tr').evaluateAll((rows) => rows.map((r) => r.cells[0].textContent.trim()));
check('ridings are counted by region', JSON.stringify(regions) === JSON.stringify(['North', 'South Coast']), JSON.stringify(regions));
check('1360: a province fits', await fits());
await page.screenshot({ path: `${SHOTS}/07-province-1360.png`, fullPage: true });
await page.setViewportSize({ width: 390, height: 844 });
await sleep(300);
check('390: a province fits', await fits());
check('a volunteer’s own blocks leave their Today on a map of ridings', (await vapi('/blocks/mine')).json.loaded === false);

// ── A ward city: the same screen counts wards, and one ward is worked like a riding ──
await page.setViewportSize({ width: 1360, height: 900 });
await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
check('the form offers one ward and a city ward by ward', await scopeForm.locator('input[value="ward"]').count() === 1 && await scopeForm.locator('input[value="wards"]').count() === 1);
await scopeForm.locator('input[value="wards"]').check();
const pctLabel = (await scopeForm.innerText()).replace(/\s+/g, ' ');
check('a city of wards asks what share of a ward lights it', /A ward lights when this share/.test(pctLabel) && await scopeForm.locator('.city-scope__pct').inputValue() === '1', pctLabel.slice(0, 300));
await scopeForm.locator('.city-scope__pct').fill('50');
await scopeForm.locator('button[type="submit"]').click();
await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'City wards', null, { timeout: 15000 });
const wardsFile = { type: 'FeatureCollection', features: [
  sq(49.185, -122.855, { WARD_NAME: 'Ward 1' }), sq(49.185, -122.845, { WARD_NAME: 'Ward 2' }), sq(54.0, -125.0, { WARD_NAME: 'Ward 3' }),
] };
await page.evaluate(() => document.querySelectorAll('details.city-again').forEach((d) => { d.open = true; }));
const wloadText = (await page.locator('.city-load').innerText()).replace(/\s+/g, ' ');
check('the loader asks for a wards file', /Wards file \(GeoJSON\)/.test(wloadText) && /Load wards/.test(wloadText) && !/Ridings/.test(wloadText), wloadText.slice(0, 300));
await files.nth(0).setInputFiles(asFile('wards.geojson', wardsFile));
await go.click();
await page.waitForFunction(() => /Loaded 3 wards/.test(document.querySelector('.city-load')?.textContent || ''), null, { timeout: 15000 });
await sleep(600);
const wtext = (await page.locator('.ops-page, main').first().innerText()).replace(/\s+/g, ' ');
check('the screen speaks of wards and says the rule', /City wards/.test(wtext) && /A ward lights up once 50% of the people on file/.test(wtext) && /wards? lit of 3/.test(wtext) && !/ridings? lit|Regions|blocks lit/i.test(wtext), wtext.slice(0, 1200));
check('1360: a city of wards fits', await fits());
await page.screenshot({ path: `${SHOTS}/11-wards-1360.png`, fullPage: true });
await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
await scopeForm.locator('input[value="ward"]').check();
check('one ward lights like a block map: no share is asked', await scopeForm.locator('.city-scope__pct').count() === 0);
await scopeForm.locator('button[type="submit"]').click();
await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Ward', null, { timeout: 15000 });
check('one ward is titled Ward and counts blocks again', true);

check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
