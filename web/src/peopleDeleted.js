// When this campaign last deleted people (server/ext/deletepeople), as this
// browser last heard it. Every signed-in answer carries it
// (X-People-Deleted-At): a phone whose kept copies are older drops them
// all and loads fresh, so a deleted person's name does not sit in a copy.
// A phone that stays offline keeps what it had until it next has signal,
// or a day passes: nothing can reach it, and the delete screen says so.
import { NS } from './base.js';
import { forgetPeopleCopies } from './components/OfflineCache.js';

const KEY = `${NS}people-deleted:v1`;
export const PEOPLE_DELETED_EVENT = 'basewin:people-deleted';
// Queued changes that were for someone since deleted (offline.js drops them).
export const DELETED_WRITES_EVENT = 'basewin:deleted-writes';
// A change that named several people went on without the ones since deleted
// (the server says how many: X-Deleted-Left-Out).
export const sawLeftOut = (count) => {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(DELETED_WRITES_EVENT, { detail: { n, leftOut: true } }));
};

const read = () => { try { return globalThis.localStorage?.getItem(KEY) || null; } catch { return null; } };

export const sawPeopleDeleted = (stamp) => {
  if (!stamp || Number.isNaN(Date.parse(stamp))) return false;
  const prev = read();
  if (prev && Date.parse(prev) >= Date.parse(stamp)) return false;
  try { globalThis.localStorage?.setItem(KEY, stamp); } catch { /* storage blocked: drop each time, which is safe */ }
  forgetPeopleCopies();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(PEOPLE_DELETED_EVENT));
  return true;
};
