/**
 * The collection's own storage, in IndexedDB, made to hold a million koi. The koi are spread over
 * BUCKETS records by a hash of their id: a capture or a level rewrites the one bucket of that koi
 * (a few koi for a small collection, about two thousand for a million), and the whole collection
 * reads back in a fraction of a second (one record per koi took eleven seconds for a million).
 * Koi are compact rows, see `KoiRow`.
 */
const DB = 'mizu', STORE = 'buckets';
export const BUCKETS = 512;

export type KoiRow = [string, number, number, number, number, number, string?];

/** which bucket a koi lives in (stable: from its id only) */
export function bucketOf(uid: string) {
  let h = 2166136261;
  for (let i = 0; i < uid.length; i++) h = Math.imul(h ^ uid.charCodeAt(i), 16777619);
  return (h >>> 0) % BUCKETS;
}

let dbp: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  return dbp ??= new Promise(resolve => {
    try {
      const req = indexedDB.open(DB, 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (d.objectStoreNames.contains('koi')) d.deleteObjectStore('koi'); // one record per koi: too slow
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}

/** every koi stored, in the order they were befriended (null: storage unavailable) */
export async function loadRows(): Promise<KoiRow[] | null> {
  const d = await db();
  if (!d) return null;
  return new Promise(resolve => {
    try {
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => {
        const rows = ([] as KoiRow[]).concat(...(req.result as KoiRow[][]));
        rows.sort((a, b) => a[4] - b[4]);
        resolve(rows);
      };
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

function tx(blocks: [number, KoiRow[]][], clear: boolean): Promise<boolean> {
  return db().then(d => new Promise<boolean>(resolve => {
    if (!d) { resolve(false); return; }
    try {
      const t = d.transaction(STORE, 'readwrite');
      const st = t.objectStore(STORE);
      if (clear) st.clear();
      for (const [b, rows] of blocks) st.put(rows, b);
      t.oncomplete = () => resolve(true);
      t.onerror = t.onabort = () => resolve(false);
    } catch { resolve(false); }
  }));
}

/** writes these buckets (a few at a time, with a breath between, so no frame is blocked for long) */
export async function putBuckets(blocks: [number, KoiRow[]][], clear = false): Promise<boolean> {
  if (!blocks.length) return clear ? tx([], true) : true;
  for (let i = 0; i < blocks.length; i += 32) {
    if (!await tx(blocks.slice(i, i + 32), clear && i === 0)) return false;
    if (i + 32 < blocks.length) await new Promise(r => setTimeout(r, 0));
  }
  return true;
}

/** forgets the collection (reset) */
export const clearBuckets = () => tx([], true);
