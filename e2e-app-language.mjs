// The app in another language, end to end (server/ext/langreview,
// web/src/i18n.js). A manager signs up and finds no language to pick on
// Your profile; under Settings → Languages reads Français beside the
// English, approves it and switches it on; picks it on Your profile, and
// the Passkeys card and the picker itself read in French, still in French
// after a reload; then switches it off under Settings, and the app is
// English again with nothing to pick. At 1440x900 and 390x844.
//
// It starts its own server on PORT (default 5850). Build the web app first.
//
//   SHOTS=/tmp/app-language [PORT=5850] node e2e-app-language.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { bothNames } from './shared/old-names.js';

if (bothNames('BASE_BRAND').every((k) => process.env[k] === undefined)) process.env.BASE_BRAND = 'imagine-surrey';
const SHOTS = process.env.SHOTS || '/tmp/base-win-app-language';
mkdirSync(SHOTS, { recursive: true });
const PORT = Number(process.env.PORT) || 5850;
const BASE = `http://localhost:${PORT}`;
const tag = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, cond, detail = '') => { if (cond) console.log(`  ✓ ${name}`); else { failed += 1; console.log(`  ✗ ${name} ${detail}`); } };

const child = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory', PORT: String(PORT), BASE_PUBLIC_URL: BASE, BASE_BOOKCHECK: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => { log += d; });
child.stderr.on('data', (d) => { log += d; });
for (let i = 0; i < 100; i += 1) {
  if (child.exitCode !== null) break;
  try { if ((await fetch(`${BASE}/api/health`)).status < 500) break; } catch { /* starting */ }
  await sleep(200);
}

const browser = await launchChromium();
try {
  for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    console.log(label);
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const r = await page.request.post(`${BASE}/api/auth/signup`, {
      headers: { origin: BASE },
      data: { name: 'Rae Example', email: `rae.lang.${label}.${tag}@example.org`, password: 'surrey-forward-2026', workspaceName: `Languages ${label}`, jurisdiction: 'bc-municipal' },
    });
    check('signed up', r.ok(), String(r.status()));

    await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Passkeys' }).waitFor({ timeout: 15000 });
    check('nothing to pick before the campaign approves a language', await page.getByLabel('Read the app in').count() === 0);

    // Settings → Languages: read, approve, switch on.
    await page.goto(`${BASE}/admin/settings/languages`, { waitUntil: 'domcontentloaded' });
    const fr = page.locator('.al-lang', { hasText: 'Français' });
    await fr.waitFor({ timeout: 15000 });
    check('Français is listed, not approved', /Not approved/.test(await fr.innerText()), await fr.innerText());
    check('nothing can be switched on yet', await fr.getByRole('button', { name: 'Switch on for members' }).count() === 0);
    await fr.getByRole('button', { name: 'Read the words' }).click();
    await fr.locator('.al-words tbody tr').first().waitFor({ timeout: 10000 });
    const words = await fr.locator('.al-words').innerText();
    check('the words read beside their English', /Add a passkey/.test(words) && /Ajouter une clé d’accès/.test(words));
    const approve = fr.getByRole('button', { name: 'Approve these words' });
    check('Approve waits for “I’ve read these words”', await approve.isDisabled());
    await page.screenshot({ path: `${SHOTS}/${label}-1-read.png`, fullPage: true });
    await fr.getByLabel('I’ve read these words, or someone fluent has for me').check();
    await approve.click();
    await fr.getByText('Approved. Switch it on when you’re ready.').waitFor({ timeout: 10000 });
    await fr.getByRole('button', { name: 'Switch on for members' }).click();
    await fr.getByText('Français is on.').waitFor({ timeout: 10000 });
    await page.screenshot({ path: `${SHOTS}/${label}-2-on.png`, fullPage: true });

    // Your profile: pick it; the screen is drawn again in French.
    await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Read the app in').selectOption('fr');
    await page.getByRole('heading', { name: 'Clés d’accès' }).waitFor({ timeout: 10000 });
    check('the picker reads in French', await page.getByLabel('Lire l’application en').count() === 1);
    // The frame around every screen: its tabs and its account menu.
    const frame = await page.evaluate(() => [...document.querySelectorAll('nav.links a, nav.tabbar a, nav.tabbar button')].map((el) => el.textContent.trim()).join(' | '));
    check('the tabs read in French', /Aujourd’hui/.test(frame) && !/\bToday\b/.test(frame), frame);
    check('<html lang="fr">, left to right', await page.evaluate(() => document.documentElement.lang === 'fr' && !document.documentElement.hasAttribute('dir')));
    await page.screenshot({ path: `${SHOTS}/${label}-3-french.png`, fullPage: true });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Clés d’accès' }).waitFor({ timeout: 10000 });
    check('still French after a reload', true);
    const asked = await page.evaluate(async () => (await fetch('/api/i18n/words?lang=fr', { credentials: 'same-origin' })).json());
    check('the campaign’s layer names French', asked.lang === 'fr');

    // Today, the screen everyone opens first, in French.
    await page.goto(`${BASE}/admin/`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'À faire' }).waitFor({ timeout: 10000 });
    const todayText = await page.locator('.today').innerText();
    check('Today reads in French', /À venir/.test(todayText) && /Aller à/.test(todayText) && !/Needs you|Coming up/.test(todayText), todayText.slice(0, 200));
    await page.screenshot({ path: `${SHOTS}/${label}-4-today.png`, fullPage: true });

    // Search finds places by their French names and French words, and Shifts opens in French.
    await page.locator('.cmd-btn').click();
    const box = page.getByRole('combobox', { name: 'Chercher des personnes, des écrans et des tâches' });
    await box.fill('horaire');
    await page.getByRole('option', { name: /Nouveau quart/ }).waitFor({ timeout: 10000 });
    await box.fill('Quarts');
    const first = await page.locator('.cmd-opt').first().innerText();
    check('search reads in French', /^Quarts/.test(first), first);
    await box.press('Enter');
    await page.getByRole('heading', { name: 'Quarts', level: 1 }).waitFor({ timeout: 10000 });
    const shiftsText = await page.locator('.ops-page, main').first().innerText();
    check('Shifts reads in French', /Semaine|Liste|Aucun quart à venir|Nouveau quart/.test(shiftsText) && !/No shifts coming up|New shift/.test(shiftsText), shiftsText.slice(0, 200));
    await page.screenshot({ path: `${SHOTS}/${label}-5-shifts.png`, fullPage: true });

    // A shift's crew board reads in French.
    const soon = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
    const madeShift = await page.request.post(`${BASE}/api/actions/shift.create`, { headers: { origin: BASE }, data: { title: 'Porte-à-porte', starts_at: `${soon}T18:00:00.000Z`, ends_at: `${soon}T20:00:00.000Z` } });
    const madeShiftId = (await madeShift.json().catch(() => ({})))?.shift?.id;
    check('a shift to open', madeShift.ok() && Boolean(madeShiftId), `${madeShift.status()} ${(await madeShift.text().catch(() => '')).slice(0, 200)}`);
    await page.goto(`${BASE}${page.url().includes('/admin/') ? '/admin' : ''}/shifts/${madeShiftId}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Ajouter des personnes').first().waitFor({ timeout: 15000 }).catch(() => {});
    const crewText = await page.locator('.cb').first().innerText().catch(() => '');
    check('A shift’s crew board reads in French', /Équipe/.test(crewText) && /Ajouter des personnes/.test(crewText) && /Dans le quart/.test(crewText) && !/Add people|On the shift|Drag volunteers|Drop people here/.test(crewText), crewText.replace(/\n/g, ' / ').slice(0, 300));

    // The Map: its Show pill and its canvas name read in French.
    await page.goto(`${BASE}/admin/map`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('application', { name: 'Carte de porte-à-porte' }).waitFor({ timeout: 15000 });
    const pill = await page.locator('.map-filter-btn__label').first().innerText().catch(() => '');
    check('the Map reads in French', /Afficher\s*:\s*Tous/.test(pill), pill);
    await page.screenshot({ path: `${SHOTS}/${label}-6-map.png`, fullPage: true });

    // Import people: the three steps, a pasted list's columns and the check button read in French.
    await page.goto(`${BASE}/admin/people/import`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Importer des personnes', level: 1 }).waitFor({ timeout: 15000 });
    const impStart = await page.locator('.imp-page').innerText();
    check('Import people reads in French', /Choisir un fichier/.test(impStart) && /Coller du texte/.test(impStart) && /Étape 1/.test(impStart) && !/Choose a file|Paste text/.test(impStart), impStart.slice(0, 200));
    await page.getByRole('button', { name: 'Coller du texte' }).click();
    await page.getByLabel('Une personne par ligne').fill('Name,Email\nAda Example,ada@example.com\nBo Example,bo@example.com');
    await page.getByRole('button', { name: 'Utiliser ce texte' }).click();
    await page.getByRole('button', { name: 'Vérifier 2 lignes' }).waitFor({ timeout: 15000 });
    const impCols = await page.locator('.imp-page').innerText();
    check('its columns and counts read in French', /Texte collé/.test(impCols) && /2 lignes/.test(impCols) && /Nom complet/.test(impCols) && /2 colonnes sur 2/.test(impCols) && !/Match columns|Don’t import/.test(impCols), impCols.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6b-import.png`, fullPage: true });

    // Profile fields read in French.
    await page.goto(`${BASE}/admin/people/fields`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Champs de profil', level: 1 }).waitFor({ timeout: 15000 }).catch(() => {});
    const fieldsText = await page.locator('.fd-page').first().innerText().catch(() => '');
    check('Profile fields read in French', /Champs de profil/.test(fieldsText) && /Ajouter un champ/.test(fieldsText) && /← Personnes/.test(fieldsText) && !/Profile fields|Add a field|No fields yet|Add the standard fields/.test(fieldsText), fieldsText.replace(/\n/g, ' / ').slice(0, 300));

    // The walking list's chooser reads in French.
    await page.goto(`${BASE}/admin/reports/walk`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Liste de porte-à-porte', level: 1 }).waitFor({ timeout: 15000 }).catch(() => {});
    const walkText = await page.locator('.qr-page').first().innerText().catch(() => '');
    check('The walking list reads in French', /Liste de porte-à-porte/.test(walkText) && /← (Rapports|Secteurs)/.test(walkText) && !/Walking list|No turfs yet|Choose a turf/.test(walkText), walkText.replace(/\n/g, ' / ').slice(0, 300));

    // Donations: the ledger's own words read in French.
    await page.goto(`${BASE}/admin/money`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Recueilli cette année').first().waitFor({ timeout: 15000 }).catch(() => {});
    const moneyText = await page.locator('.ops-page').first().innerText().catch(() => '');
    check('Donations read in French', /Dons/.test(moneyText) && /Inscrire un don/.test(moneyText) && /Recueilli cette année/.test(moneyText) && !/Raised this year|Log a gift|No gifts yet|Donations/.test(moneyText), moneyText.replace(/\n/g, ' / ').slice(0, 300));

    // Import donations: a pasted file is read, checked and counted in French.
    await page.goto(`${BASE}/admin/money/import`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Importer des dons', level: 1 }).waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Coller du texte' }).click();
    await page.getByLabel('Un don par ligne').fill('Name,Email,Amount,Date\nAna Example,ana@example.org,50.00,2026-03-01\nBen Example,ben@example.org,20.00,2026-03-02');
    await page.getByRole('button', { name: 'Utiliser ce texte' }).click();
    await page.getByRole('button', { name: 'Vérifier 2 lignes' }).click();
    await page.getByRole('button', { name: 'Importer 2 dons' }).waitFor({ timeout: 15000 });
    const giftText = await page.locator('.imp-page').innerText();
    check('Import donations reads in French', /Donateurs trouvés/i.test(giftText) && /Déjà ici/i.test(giftText) && !/Donors found|Already here|Import 2 gifts/i.test(giftText), giftText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6d-gifts.png`, fullPage: true });

    // Get out the vote (the desk): the switch, the numbers and the tabs read in French.
    await page.goto(`${BASE}/admin/voted`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Faire sortir le vote', level: 1 }).waitFor({ timeout: 15000 });
    await page.getByRole('tab', { name: 'Réglages' }).click();
    await page.getByRole('heading', { name: 'Jours de vote' }).waitFor({ timeout: 15000 });
    const voteText = await page.locator('.gv-desk').innerText();
    check('Get out the vote reads in French', /Participation/.test(voteText) && /Lieux de vote/.test(voteText) && /À vérifier/.test(voteText) && /Heures de fermeture/.test(voteText) && !/Turnout|Voting places|To check|Closing times|Voting days/.test(voteText), voteText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6e-vote.png`, fullPage: true });

    // Path to win: the headings, the standing and the numbers read in French.
    await page.goto(`${BASE}/admin/path-to-win`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Chemin vers la victoire', level: 1 }).waitFor({ timeout: 15000 });
    const winText = await page.locator('.ptw-page').innerText();
    check('Path to win reads in French', /Sympathisants trouvés/.test(winText) && /Où nous en sommes/.test(winText) && /Semaine après semaine/.test(winText) && /Les chiffres/.test(winText) && !/Supporters found|Where we stand|Week by week|The numbers|Count again/.test(winText), winText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6f-win.png`, fullPage: true });

    // Phone banks: the list and the new-bank form read in French.
    await page.goto(`${BASE}/admin/banks/new`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Nouvelle séance d’appels', level: 1 }).waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Choisir des personnes' }).click();
    await page.getByLabel('Étiquette').waitFor({ timeout: 15000 });
    const bankText = await page.locator('.bk').innerText();
    check('Phone banks read in French', /Qui appeler/.test(bankText) && /Pas de réponse : rappeler/.test(bankText) && /Créer la séance/.test(bankText) && !/Who to call|Pick people|Make the bank|No answer/.test(bankText), bankText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6g-banks.png`, fullPage: true });

    // Media: the tabs and the add-a-contact form read in French.
    await page.goto(`${BASE}/admin/media/contacts?new=1`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Médias', level: 1 }).waitFor({ timeout: 15000 });
    await page.getByRole('heading', { name: 'Ajouter un contact' }).waitFor({ timeout: 15000 });
    const mediaText = await page.locator('.md-page').innerText();
    check('Media reads in French', /Communiqués/.test(mediaText) && /Influenceur/.test(mediaText) && /Animateurs d’émissions/.test(mediaText) && !/Releases|Add a contact|Show hosts|Influencer\b/.test(mediaText), mediaText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6h-media.png`, fullPage: true });

    // Training: the empty home and the desk's Edit read in French.
    await page.goto(`${BASE}/admin/training`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Formation', { exact: true }).first().waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Modifier', exact: true }).click();
    const trainText = await page.locator('.lu').innerText();
    check('Training reads in French', /Progression/.test(trainText) && /Ajouter un cours/.test(trainText) && /Terminer les modifications/.test(trainText) && !/Add a course|Done editing|\bProgress\b/.test(trainText), trainText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6l-training.png`, fullPage: true });

    // One ladder's page: its lines, buttons and empty states read in French.
    const lad = await page.request.post(`${BASE}/api/actions/ladder.create`, { headers: { origin: BASE }, data: { name: 'Thank new signers', trigger: { kind: 'tag', ref: 'signer' } } });
    const ladId = (await lad.json().catch(() => ({})))?.ladder?.id;
    check('a ladder to open', lad.ok() && Boolean(ladId), `${lad.status()} ${(await lad.text().catch(() => '')).slice(0, 200)}`);
    await page.goto(`${BASE}/admin/ladders/${ladId}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Commence quand').first().waitFor({ timeout: 15000 }).catch(() => {});
    const ladText = await page.locator('.lad-page').innerText();
    check('A ladder reads in French', /Commence quand/.test(ladText) && /A reçu une étiquette/.test(ladText) && /← Parcours/.test(ladText) && /0 en pause · 0 terminés/.test(ladText) && /Objectif/.test(ladText) && /Aucune étape/.test(ladText) && /Activer/.test(ladText) && !/Starts when|\bGoal\b|No steps yet|Turn on/.test(ladText), ladText.replace(/\n/g, ' / ').slice(0, 500));
    await page.screenshot({ path: `${SHOTS}/${label}-6m-ladder.png`, fullPage: true });

    // The ladders list and Follow-ups read in French.
    await page.goto(`${BASE}/admin/ladders`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Parcours', level: 1 }).waitFor({ timeout: 15000 }).catch(() => {});
    const ladsText = await page.locator('.lad-page').innerText();
    check('The ladders list reads in French', /Parcours/.test(ladsText) && /Nouveau parcours/.test(ladsText) && /Le niveau d’engagement/.test(ladsText) && !/New ladder|How involved/.test(ladsText), ladsText.slice(0, 300));
    await page.goto(`${BASE}/admin/follow-ups`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Suivis', level: 1 }).waitFor({ timeout: 15000 }).catch(() => {});
    const fuText = await page.locator('.lad-page').innerText();
    check('Follow-ups read in French', /Suivis/.test(fuText) && /à faire/.test(fuText) && /Aucun suivi à faire/.test(fuText) && !/Follow-ups|Nothing to follow up/.test(fuText), fuText.slice(0, 300));

    // Website → Languages: the list and one language's page read in French.
    await page.goto(`${BASE}/admin/website/languages`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Ce mois-ci').first().waitFor({ timeout: 15000 }).catch(() => {});
    const lgText = await page.locator('.lg-page').innerText();
    check('Website languages read in French', /Langues/.test(lgText) && /Ce mois-ci : .* caractères sur/.test(lgText) && !/This month|Change the limit/.test(lgText), lgText.replace(/\n/g, ' / ').slice(0, 400));
    await page.goto(`${BASE}/admin/website/languages/es`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Noms gardés tels quels').first().waitFor({ timeout: 15000 }).catch(() => {});
    const lgOne = await page.locator('.lg-page').innerText();
    check('One website language reads in French', /← Langues/.test(lgOne) && /Noms gardés tels quels/.test(lgOne) && /Les mots exigés par la loi/.test(lgOne) && !/Names kept as written|Words the law needs/.test(lgOne), lgOne.replace(/\n/g, ' / ').slice(0, 400));

    // The words the law needs, for that language, read in French.
    await page.goto(`${BASE}/admin/website/languages/es/legal`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Affichés exactement tels qu’approuvés').first().waitFor({ timeout: 15000 }).catch(() => {});
    const legalText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('The words the law needs read in French', /Les mots exigés par la loi/.test(legalText) && /Affichés exactement tels qu’approuvés/.test(legalText) && !/Words the law needs|Shown exactly as approved|readers see names/.test(legalText), legalText.slice(0, 300));

    // Settings → Members (the team): inviting, the members list and the two-step line read in French.
    await page.goto(`${BASE}/admin/settings`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Membres').first().waitFor({ timeout: 15000 }).catch(() => {});
    // The two-step line is asked for apart from the members (Team.jsx) and
    // is on the screen only once its own answer is in: waited for as well.
    await page.getByText('Connexion en deux étapes').first().waitFor({ timeout: 15000 }).catch(() => {});
    const teamText = await page.locator('.ot-page').innerText();
    check('The team reads in French', /Membres/.test(teamText) && /\(vous\)/.test(teamText) && /depuis le/.test(teamText) && /Connexion en deux étapes/.test(teamText) && /Rôles/.test(teamText) && !/\(you\)|Two-step sign-in|Get invite link|Send invite/.test(teamText), teamText.replace(/\n/g, ' / ').slice(0, 400));
    // The switch for deleting people, on the same screen, reads in French.
    const delSwitch = page.locator('[data-testid="delete-switch"]');
    await delSwitch.getByText('Suppression de personnes').waitFor({ timeout: 15000 }).catch(() => {});
    const delText = await delSwitch.innerText().catch(() => '');
    check('The delete switch reads in French', /Suppression de personnes/.test(delText) && /Les gestionnaires peuvent supprimer des personnes/.test(delText) && !/Managers may delete people|It cannot be undone/.test(delText), delText.replace(/\n/g, ' / ').slice(0, 400));

    // Activity, the managers' dashboard: its figures, chart, field list and latest contacts read in French.
    await page.goto(`${BASE}/admin/activity`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Interactions dans le temps').first().waitFor({ timeout: 15000 }).catch(() => {});
    const actText = await page.locator('.dash-page').innerText().catch(() => '');
    check('Activity reads in French', /Activité/.test(actText) && /Interactions dans le temps/.test(actText) && /Personnes jointes/.test(actText) && /Sur le terrain/.test(actText) && /Derniers contacts/.test(actText) && !/Interactions over time|People reached|In the field|Latest|All time/.test(actText), actText.replace(/\n/g, ' / ').slice(0, 500));

    // Signs: the desk's list and the add form read in French.
    await page.goto(`${BASE}/admin/signs?new=1`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Ajouter une pancarte').first().waitFor({ timeout: 15000 }).catch(() => {});
    const signsText = await page.locator('.ops-page').first().innerText().catch(() => '');
    check('Signs read in French', /Pancartes/.test(signsText) && /Ajouter une pancarte/.test(signsText) && /Pancarte de pelouse/.test(signsText) && /À installer/.test(signsText) && /Plus de détails/.test(signsText) && !/Add a sign|Lawn sign|To put up|More details/.test(signsText), signsText.replace(/\n/g, ' / ').slice(0, 500));

    // Website settings: the panels and their summary lines read in French.
    await page.goto(`${BASE}/admin/website/settings`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Barre de titre').first().waitFor({ timeout: 15000 }).catch(() => {});
    const wsetText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('Website settings read in French', /Paramètres du site Web/.test(wsetText) && /Barre de titre/.test(wsetText) && /Qui est derrière le site/.test(wsetText) && /Votre propre domaine/.test(wsetText) && !/Website settings|Title bar|Announcement bar|Your own domain|No button/.test(wsetText), wsetText.replace(/\n/g, ' / ').slice(0, 500));

    // The website's home reads in French.
    await page.goto(`${BASE}/admin/website`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Inscriptions cette semaine').first().waitFor({ timeout: 15000 }).catch(() => {});
    const homeText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('The website’s home reads in French', /Votre site (est|n’est pas encore) en ligne/.test(homeText) && /Inscriptions cette semaine/.test(homeText) && /Dons en ligne/.test(homeText) && /Modifier les pages/.test(homeText) && !/Sign-ups this week|Online giving|Edit pages/.test(homeText), homeText.slice(0, 300));

    // The website's Look reads in French.
    await page.goto(`${BASE}/admin/website/theme`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Changer les détails').first().waitFor({ timeout: 15000 }).catch(() => {});
    const lookText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('The website’s Look reads in French', /Utiliser cette apparence/.test(lookText) && /Changer les détails/.test(lookText) && /Tout le monde peut-il le lire/.test(lookText) && /Changer les polices/.test(lookText) && /Téléverser une (image|autre)/.test(lookText) && !/Use this look|Change the details|Can everyone read it/.test(lookText), lookText.slice(0, 300));

    // The website's Pages list reads in French.
    await page.goto(`${BASE}/admin/website/pages`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Nouvelle page').first().waitFor({ timeout: 15000 }).catch(() => {});
    const pagesText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('The website’s Pages read in French', /Nouvelle page/.test(pagesText) && /L’ordre du menu/.test(pagesText) && /Dans le menu/.test(pagesText) && !/New page|In the menu|The menu’s order/.test(pagesText), pagesText.slice(0, 300));

    // The website's News, and a new post, read in French.
    await page.goto(`${BASE}/admin/website/news`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Nouvel article').first().waitFor({ timeout: 15000 }).catch(() => {});
    const newsText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('The website’s News reads in French', /Nouvelles/.test(newsText) && /Nouvel article/.test(newsText) && !/New post|No news yet/.test(newsText), newsText.slice(0, 300));
    await page.goto(`${BASE}/admin/website/news/new`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Enregistrer le brouillon').first().waitFor({ timeout: 15000 }).catch(() => {});
    const postText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('A new post reads in French', /← Nouvelles/.test(postText) && /Enregistrer le brouillon/.test(postText) && /Publier/.test(postText) && /Court résumé/.test(postText) && !/Save draft|Short summary|The post\b/.test(postText), postText.slice(0, 300));

    // The website's petitions and pledges, and a new one, read in French.
    await page.goto(`${BASE}/admin/website/petitions/new`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Une pétition ou un engagement').first().waitFor({ timeout: 15000 }).catch(() => {});
    const petText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('A new petition reads in French', /← Pétitions et engagements/.test(petText) && /Nouvelle pétition/.test(petText) && /Une pétition ou un engagement/.test(petText) && /Objectif \(signatures\)/.test(petText) && !/A petition or a pledge|Goal \(signatures\)|Make it/.test(petText), petText.slice(0, 300));

    // A page's builder names its preview in French.
    const madePage = await page.request.post(`${BASE}/api/actions/site.page.create`, { headers: { origin: BASE }, data: { title: 'Nous joindre' } });
    const madePageId = (await madePage.json().catch(() => ({})))?.page?.id;
    check('a page to open', madePage.ok() && Boolean(madePageId), String(madePage.status()));
    await page.goto(`${BASE}/admin/website/pages/${madePageId}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Ajoutez votre première section').first().waitFor({ timeout: 15000 }).catch(() => {});
    const builderText = await page.locator('.wb-builder').first().innerText().catch(() => '');
    check('A page’s builder parts read in French', /← Pages/.test(builderText) && /Brouillon/.test(builderText) && /Publier/.test(builderText) && /Ajoutez votre première section/.test(builderText) && !/Add your first section|Publish\b|Undo|Draft/.test(builderText), builderText.replace(/\n/g, ' / ').slice(0, 300));
    await page.locator('.wb-top .wb-more__btn').first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.locator('.wb-top .wb-more__btn').first().evaluate((el) => el.click()).catch((e) => console.log('  menu click:', e.message.slice(0, 200)));
    await page.getByText('Paramètres de la page').first().waitFor({ timeout: 15000 }).catch(() => {});
    const builderMenu = await page.locator('.wb-top .wb-more__panel').first().innerText().catch(() => '');
    check('A page’s builder reads in French', /Paramètres de la page/.test(builderMenu) && /Supprimer cette page/.test(builderMenu) && !/Page settings|Delete this page/.test(builderMenu), builderMenu.slice(0, 300));

    // The list of other websites reads in French.
    await page.goto(`${BASE}/admin/website/sites`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Aucun autre site Web').first().waitFor({ timeout: 15000 }).catch(() => {});
    const sitesText = await page.locator('.wb-page').first().innerText().catch(() => '');
    check('The website tabs read in French', /Aperçu/.test(sitesText) && /Pétitions et engagements/.test(sitesText) && /Guide de l’électeur/.test(sitesText) && !/Overview|Petitions and pledges|Voter guide|Other websites/.test(sitesText), sitesText.slice(0, 300));
    check('Other websites read in French', /Autres sites Web/.test(sitesText) && /De petits sites sur leur propre domaine/.test(sitesText) && /Nouveau site Web/.test(sitesText) && !/No other websites yet|Small sites on their own/.test(sitesText), sitesText.slice(0, 300));

    // One of the other websites, and its Domain screen, read in French.
    const site = await page.request.post(`${BASE}/api/actions/site.microsite.create`, { headers: { origin: BASE }, data: { name: 'Vote Yes' } });
    const siteId = (await site.json().catch(() => ({})))?.microsite?.id;
    check('another website to open', site.ok() && Boolean(siteId), String(site.status()));
    await page.goto(`${BASE}/admin/website/sites/${siteId}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Avant la mise en ligne').first().waitFor({ timeout: 15000 }).catch(() => {});
    const siteText = await page.locator('.ms-page').first().innerText().catch(() => '');
    check('Another website reads in French', /← Autres sites Web/.test(siteText) && /Avant la mise en ligne/.test(siteText) && /Inscriptions/.test(siteText) && /Mettre en ligne/.test(siteText) && /Apparence/.test(siteText) && !/Before it goes live|Sign-ups|Go live/.test(siteText), siteText.slice(0, 300));
    await page.goto(`${BASE}/admin/website/sites/${siteId}/domain`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Aucun domaine pour l’instant').first().waitFor({ timeout: 15000 }).catch(() => {});
    const domText = await page.locator('.ms-page').first().innerText().catch(() => '');
    check('A website’s Domain screen reads in French', /Domaine/.test(domText) && /Aucun domaine pour l’instant/.test(domText) && /Enregistrer l’adresse/.test(domText) && !/No domain yet|Save the address/.test(domText), domText.slice(0, 300));

    // Lists: the list of lists and the new-list form read in French.
    await page.goto(`${BASE}/admin/lists`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Listes', level: 1 }).waitFor({ timeout: 15000 }).catch(() => {});
    const listsText = await page.locator('.ls-page').innerText();
    check('Lists read in French', /Listes/.test(listsText) && /Nouvelle liste/.test(listsText) && /Un filtre enregistré réunit/.test(listsText) && !/New list|A saved filter/.test(listsText), listsText.replace(/\n/g, ' / ').slice(0, 400));
    await page.goto(`${BASE}/admin/lists/new`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Type de liste').first().waitFor({ timeout: 15000 }).catch(() => {});
    const newListText = await page.locator('.ls-page').innerText();
    check('A new list reads in French', /← Listes/.test(newListText) && /Un filtre enregistré/.test(newListText) && /Choisie à la main/.test(newListText) && /Enregistrer la liste/.test(newListText) && !/Hand-picked|Save list|Volunteer role/.test(newListText), newListText.replace(/\n/g, ' / ').slice(0, 500));
    // The audience rules under "More rules" read in French too (shared with People, Outreach and phone banks).
    await page.getByRole('button', { name: /Plus de règles/ }).first().click({ timeout: 15000 }).catch(() => {});
    await page.getByText('Sur une autre liste').first().waitFor({ timeout: 15000 }).catch(() => {});
    const rulesText = await page.locator('.au-rules').first().innerText().catch(() => '');
    check('The audience rules read in French', /Plus de règles/.test(rulesText) && /Sur une autre liste/.test(rulesText) && /Ajouté depuis/.test(rulesText) && /Quarts/.test(rulesText) && !/More rules|On another list|Added since|Anyone/.test(rulesText), rulesText.replace(/\n/g, ' / ').slice(0, 500));

    // A person's profile: its header, its sections and the contact card read in French.
    const made = await page.request.post(`${BASE}/api/actions/person.create`, { headers: { origin: BASE }, data: { name: 'Ada Example', phone: '604-555-0142' } });
    const adaId = (await made.json().catch(() => ({})))?.person?.id;
    check('a person to open', made.ok() && Boolean(adaId), String(made.status()));
    await page.goto(`${BASE}/admin/people/${adaId}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Ada Example', level: 1 }).waitFor({ timeout: 15000 });
    // The name is the same in every language: wait for a French word, which comes once the words load.
    await page.getByText('Non évalué').first().waitFor({ timeout: 15000 }).catch(() => {});
    const profileText = await page.locator('.pf-page').innerText();
    check('A profile reads in French', /Non évalué/.test(profileText) && /Joint par/.test(profileText) && /Détails/.test(profileText) && /Pancartes/.test(profileText) && !/Not rated|Reached by|\bDetails\b|\bSigns\b/.test(profileText), profileText.slice(0, 400));
    await page.screenshot({ path: `${SHOTS}/${label}-6k-profile.png`, fullPage: true });

    // A volunteer's own letters: the write screen reads in French.
    await page.goto(`${BASE}/letters/new`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Écrire une lettre', level: 1 }).waitFor({ timeout: 15000 });
    const writeText = await page.locator('.lt-page').innerText();
    check('Write a letter reads in French', /Envoyer à la campagne/.test(writeText) && /Tribune libre/.test(writeText) && /Idée de titre/.test(writeText) && !/Send to the campaign|Op-ed|Headline idea|More details/.test(writeText), writeText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6j-letters.png`, fullPage: true });

    // Outlets: the add-an-outlet form reads in French.
    await page.goto(`${BASE}/admin/media/outlets?new=1`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Ajouter un média', level: 2 }).waitFor({ timeout: 15000 });
    const outletText = await page.locator('.lt-outlet-sheet').innerText();
    check('Outlets read in French', /Courriel pour les lettres/.test(outletText) && /Règles que voient les auteurs/.test(outletText) && /Plus de détails/.test(outletText) && !/Letters email|Asks for|Rules writers see|More details/.test(outletText), outletText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6i-outlets.png`, fullPage: true });

    // Outreach: its tabs, its one yellow button and the compose form read in French.
    await page.goto(`${BASE}/admin/outreach/email`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Communications', level: 1 }).waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Écrire un courriel' }).click();
    await page.getByLabel('Objet').waitFor({ timeout: 15000 });
    const outText = await page.locator('.ot-page').innerText();
    check('Outreach reads in French', /Textos/.test(outText) && /Abonnés à l’infolettre/.test(outText) && /Joindre un fichier/.test(outText) && /Annuler/.test(outText) && !/Write an email|Attach a file|Newsletter subscribers/.test(outText), outText.slice(0, 300));
    await page.screenshot({ path: `${SHOTS}/${label}-6c-outreach.png`, fullPage: true });

    // Switched off: English again, nothing to pick.
    await page.goto(`${BASE}/admin/settings/languages`, { waitUntil: 'domcontentloaded' });
    const frOn = page.locator('.al-lang', { hasText: 'Français' });
    await frOn.getByRole('button', { name: /Désactiver|Switch off/ }).click();
    await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Passkeys' }).waitFor({ timeout: 10000 });
    check('switched off: English, and nothing to pick', await page.getByLabel('Read the app in').count() === 0
      && await page.evaluate(() => document.documentElement.lang === 'en'));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check('no sideways scroll', !wide);

    // A second language, written right to left: the same gate, then the page turns around.
    await page.goto(`${BASE}/admin/settings/languages`, { waitUntil: 'domcontentloaded' });
    const ar = page.locator('.al-lang', { hasText: 'العربية' });
    await ar.waitFor({ timeout: 15000 });
    await ar.getByRole('button', { name: 'Read the words' }).click();
    await ar.locator('.al-words tbody tr').first().waitFor({ timeout: 10000 });
    await ar.getByLabel('I’ve read these words, or someone fluent has for me').check();
    await ar.getByRole('button', { name: 'Approve these words' }).click();
    await ar.getByText('Approved. Switch it on when you’re ready.').waitFor({ timeout: 10000 });
    await ar.getByRole('button', { name: 'Switch on for members' }).click();
    await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Read the app in').selectOption('ar');
    await page.waitForFunction(() => document.documentElement.lang === 'ar', null, { timeout: 10000 });
    check('<html lang="ar" dir="rtl">', await page.evaluate(() => document.documentElement.dir === 'rtl'));
    const arFrame = await page.evaluate(() => [...document.querySelectorAll('nav.links a, nav.tabbar a, nav.tabbar button')].map((el) => el.textContent.trim()).join(' | '));
    check('the tabs read in Arabic', /اليوم/.test(arFrame) && /الخريطة/.test(arFrame) && !/\bToday\b/.test(arFrame), arFrame);
    await page.goto(`${BASE}/admin/`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'بحاجة إليك' }).waitFor({ timeout: 10000 });
    const arToday = await page.locator('.today').innerText();
    check('Today reads in Arabic', /انتقل إلى/.test(arToday) && !/Needs you|Coming up/.test(arToday), arToday.slice(0, 200));
    await page.screenshot({ path: `${SHOTS}/${label}-7-arabic.png`, fullPage: true });
    check('no sideways scroll, right to left', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)));
    check('no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
} finally {
  await browser.close();
  child.kill('SIGTERM');
}
if (failed) { console.log(`${failed} failed\n${log.slice(-1500)}`); process.exit(1); }
console.log('app language: all passed');
