// Paris (DEMO.md 3.9): four real neighbourhoods and their real streets
// (streets/paris.js, from OpenStreetMap), with made-up people, house numbers
// none of those streets has, and every pin in the roadway (citycast.js).
// The opponents, their electoral lists and the halls are made up. No
// phones: no French number range kept for fiction was found, so the
// sample has none rather than risk a real one. The app's words are English
// only today, so the sample is in English. The rules are a sample's, made
// up: nothing here is legal advice.
import data from './streets/paris.js';
import { cityPlace, venue } from './citycast.js';

export const CAST = {
  key: 'paris',
  label: 'Paris',
  country: 'FR',
  region: 'IDF',
  city: 'Paris',
  tz: 'Europe/Paris',
  currency: 'EUR',
  locale: 'fr-FR',
  languages: ['en'],
  slates: [{ code: 'council', label: 'City council' }],
  firstNames: ['Camille', 'Louis', 'Inès', 'Hugo', 'Léa', 'Karim', 'Chloé', 'Mathis', 'Manon', 'Yanis', 'Sarah', 'Théo', 'Amina', 'Jules',
    'Zoé', 'Malik', 'Émilie', 'Nathan', 'Lina', 'Antoine', 'Clara', 'Rayan', 'Jeanne', 'Lucas', 'Fatou', 'Paul', 'Nour', 'Margaux', 'Adrien', 'Élise'],
  // Made up, so a first name and a surname together are nobody's.
  surnames: ['Valcourbet', 'Montalivert', 'Chantebrise', 'Lormeville', 'Fontanieux', 'Grisolent', 'Marbrelac', 'Roquevaillant', 'Saulnebrune', 'Tervillon',
    'Ducharmay', 'Escaubert', 'Pradelune', 'Vermontal', 'Hautebrise', 'Brumeval', 'Clairsenne', 'Ormevalle', 'Pierrelune', 'Ventadoure'],
  opponents: [
    { code: '4A', name: 'Lambrecourt', label: 'Opposed — Liste Lanterne du Canal / Odile Lambrecourt' },
    { code: '4B', name: 'Ferrandeaux', label: 'Opposed — Liste Pont-des-Hérons / Gaspard Ferrandeaux' },
    { code: '4C', name: 'Sauvignac', label: 'Opposed — Liste Cuivre et Tilleuls / Maëlle Sauvignac' },
  ],
  phone: null,
  tags: ['volunteer', 'window poster', 'donor', 'newsletter', 'renter', 'small business'],
  // A place to meet in each neighbourhood, for the other kinds' shifts
  // (server/demo/kinds/shape.js): a station or a corner, never a door.
  meet: {
    'Le Marais': 'Métro Saint-Paul',
    Batignolles: 'Métro Brochant',
    Belleville: 'Métro Belleville',
    'Butte-aux-Cailles': 'Métro Corvisart',
  },
  gifts: [1000, 2500, 2500, 5000, 10000],
  // [title, where, days from now, hour (UTC)]: evenings and weekends in
  // Paris (UTC+1 in winter). A métro station is a place to meet, not a venue.
  shifts: [
    ['Door knocking: Le Marais', 'Métro Saint-Paul', 1, 17],
    ['Phone bank', 'Campaign office', 2, 17],
    ['Door knocking: Batignolles', 'Métro Brochant', 3, 17],
    ['Leaflet crew', 'Campaign office', 4, 9],
    ['Door knocking: Belleville', 'Métro Belleville', 5, 10],
  ],
};

CAST.events = [
  {
    title: 'Spring fundraising dinner', type: 'gala', slug: 'spring-dinner', where: venue(data, 'Salle des Hirondelles', 'Rue de Bretagne'),
    days: 12, hour: 18, hours: 3, capacity: 120, table: { name: 'Table of 8', seats_per: 8, max_per_order: 2 },
    summary: 'Dinner, a few short words from the candidate, and the people who make this campaign happen.',
    guests: 16, checkedIn: 0,
  },
  {
    title: 'Town hall: getting around Belleville', type: 'town_hall', slug: 'belleville-town-hall', where: venue(data, 'Salle Ramponeau', 'Rue Ramponeau', 12),
    startsIn: -1, hours: 2.5, capacity: 80,
    summary: 'Questions and answers on buses, cycle lanes and pavements. Bring yours.',
    guests: 14, checkedIn: 8,
  },
];

export default cityPlace(CAST, data);
