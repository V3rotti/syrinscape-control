/**
 * A small IndexedDB cache in the GM's browser for the Syrinscape catalog.
 * Keeping the catalog out of world settings means player clients don't download it when they join.
 */

const DB_NAME = "syrinscape-control";
const STORE = "cache";

/** @type {Promise<IDBDatabase>|null} */
let dbPromise = null;

/**
 * Open (and create, if needed) the database.
 * @returns {Promise<IDBDatabase>}
 */
function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

/**
 * Prefix keys with the world id, so different worlds don't share a cache.
 * @param {string} key
 * @returns {string}
 */
function worldKey(key) {
  return `${game.world?.id ?? "world"}.${key}`;
}

/**
 * Read a cached value.
 * @param {string} key
 * @returns {Promise<any>}    The value, or undefined if there is none or IndexedDB is unavailable.
 */
export async function cacheGet(key) {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(worldKey(key));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn("Syrinscape Controller | Could not read the local cache.", err);
    return undefined;
  }
}

/**
 * Write a cached value.
 * @param {string} key
 * @param {any} value
 * @returns {Promise<boolean>}    Whether the value was stored.
 */
export async function cacheSet(key, value) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(value, worldKey(key));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch (err) {
    console.warn("Syrinscape Controller | Could not write the local cache.", err);
    return false;
  }
}
