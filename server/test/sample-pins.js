// How far a sample person's pin is from their street's piece of centreline
// (server/lib/samplecast.js SEGMENTS), in metres (not a test). The sample
// puts each dot on that piece, in the roadway and never on somebody's lot
// (lib/samplecampaign.js pinFor); the sample's own tests hold it there
// exactly (samplecampaign.test.js, staging-walk.test.js), and the daily
// staging check (scripts/staging-check.mjs) reads the deployed pins back
// and fails on one more than PIN_METRES off.
import { SEGMENTS } from '../lib/samplecast.js';

export const PIN_METRES = 5;

// Metres per degree near Vancouver: plenty for a few metres' tolerance.
const M_LAT = 110540;
const mLng = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

// → the distance from the pin to the nearest point of the piece (past its
// ends counts); Infinity for a sample address with no pin; null for an
// address that is not "99xx <one of the sample's streets>".
export const metresOffStreet = (p) => {
  const m = /^99\d\d (.+)$/.exec(String(p?.address || ''));
  const seg = m && Object.hasOwn(SEGMENTS, m[1]) ? SEGMENTS[m[1]] : null;
  if (!seg) return null;
  const lat = p.lat == null ? NaN : Number(p.lat);
  const lng = p.lng == null ? NaN : Number(p.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Infinity;
  const [[y1, x1], [y2, x2]] = seg;
  const k = mLng(y1);
  // The piece as metres from its first end, and the pin likewise.
  const bx = (x2 - x1) * k; const by = (y2 - y1) * M_LAT;
  const px = (lng - x1) * k; const py = (lat - y1) * M_LAT;
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by)));
  return Math.hypot(px - t * bx, py - t * by);
};
