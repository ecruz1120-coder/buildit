/**
 * Keeps the player profile between games in the browser's IndexedDB (spec: the profile is recorded
 * from the first launch, across every playthrough). Where storage is unavailable the game plays on
 * with a fresh profile each time.
 */
import { emptyProfile, readProfile, type ProfileRecord } from '../sim/profile';

const DB = 'fleet-wars';
const STORE = 'profile';
const KEY = 'player';

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let cached: ProfileRecord | null = null;

/** The stored profile (read once per page), or a fresh one. */
export async function loadProfile(): Promise<ProfileRecord> {
  if (cached) return cached;
  const db = await open();
  if (!db) return (cached = emptyProfile());
  cached = await new Promise<ProfileRecord>((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(readProfile(req.result));
      req.onerror = () => resolve(emptyProfile());
    } catch {
      resolve(emptyProfile());
    }
  });
  return cached;
}

/** The profile as it stands now, if it has been read. */
export function currentProfile(): ProfileRecord | null {
  return cached;
}

export async function saveProfile(p: ProfileRecord): Promise<void> {
  cached = p;
  const db = await open();
  if (!db) return;
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(JSON.parse(JSON.stringify(p)), KEY);
  } catch {
    /* storage refused: the profile lives for this page only */
  }
}
