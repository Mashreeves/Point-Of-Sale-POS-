/**
 * IndexedDB Storage Foundation (`till_pos_db` v1).
 * Prepares object stores for catalog, batches, customers, held carts, and offline outbox queue.
 */

const DB_NAME = "till_pos_db";
const DB_VERSION = 1;

let dbPromise = null;

export function openPosDb() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains("catalog")) {
        const store = db.createObjectStore("catalog", { keyPath: "id" });
        store.createIndex("by_barcode", "barcode", { unique: false });
        store.createIndex("by_category", "category_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("batches")) {
        const store = db.createObjectStore("batches", { keyPath: "id" });
        store.createIndex("by_variant", "variant_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("customers")) {
        const store = db.createObjectStore("customers", { keyPath: "id" });
        store.createIndex("by_phone", "phone", { unique: false });
      }
      if (!db.objectStoreNames.contains("held_carts")) {
        db.createObjectStore("held_carts", { keyPath: "client_uuid" });
      }
      if (!db.objectStoreNames.contains("outbox")) {
        const outbox = db.createObjectStore("outbox", { keyPath: "seq", autoIncrement: true });
        outbox.createIndex("by_uuid", "client_uuid", { unique: true });
        outbox.createIndex("by_status", "status", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

export async function countPendingOutbox() {
  const db = await openPosDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    const tx = db.transaction("outbox", "readonly");
    const idx = tx.objectStore("outbox").index("by_status");
    const req = idx.count("PENDING");
    req.onsuccess = () => resolve(req.result || 0);
    req.onerror = () => resolve(0);
  });
}
