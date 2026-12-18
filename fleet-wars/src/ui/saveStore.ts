/**
 * Saved games in the browser's IndexedDB (spec: saves go to IndexedDB as a snapshot of the
 * simulation; milestone 11). The list and the snapshots are kept in two stores, so the start
 * screen can list saves without reading them whole. Where storage is unavailable, saving reports
 * that it failed and the game plays on.
 */
import type { SaveGame } from '../sim/world';

const DB = 'fleet-wars-saves';
const META = 'meta';
const DATA = 'data';

export type SaveMeta = Omit<SaveGame, 'snapshot'> & { id: string; year: number };

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(META);
        req.result.createObjectStore(DATA);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const done = (tx: IDBTransaction) =>
  new Promise<boolean>((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });

/** Write a save under its id (the autosave slot is overwritten). */
export async function writeSave(id: string, save: SaveGame, year: number): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  try {
    const tx = db.transaction([META, DATA], 'readwrite');
    const { snapshot, ...meta } = save;
    tx.objectStore(META).put({ ...meta, id, year } satisfies SaveMeta, id);
    tx.objectStore(DATA).put(snapshot, id);
    return await done(tx);
  } catch {
    return false;
  }
}

/** Every save, newest first. */
export async function listSaves(): Promise<SaveMeta[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(META, 'readonly').objectStore(META).getAll();
      req.onsuccess = () => resolve((req.result as SaveMeta[]).sort((a, b) => b.savedAt - a.savedAt));
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function readSave(id: string): Promise<SaveGame | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META, DATA], 'readonly');
      const m = tx.objectStore(META).get(id);
      const d = tx.objectStore(DATA).get(id);
      tx.oncomplete = () => {
        if (!m.result || !d.result) return resolve(null);
        const { id: _id, year: _year, ...meta } = m.result as SaveMeta;
        resolve({ ...meta, snapshot: d.result } as SaveGame);
      };
      tx.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteSave(id: string): Promise<boolean> {
  const db = await open();
  if (!db) return false;
  try {
    const tx = db.transaction([META, DATA], 'readwrite');
    tx.objectStore(META).delete(id);
    tx.objectStore(DATA).delete(id);
    return await done(tx);
  } catch {
    return false;
  }
}
