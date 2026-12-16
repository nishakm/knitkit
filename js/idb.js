// Tiny IndexedDB wrapper for storing pattern files (images/PDFs) as Blobs.
const DB = "knit-helper-files";
const STORE = "patterns";

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

export const putFile = (id, blob) => run("readwrite", (s) => s.put(blob, id));
export const getFile = (id) => run("readonly", (s) => s.get(id));
export const deleteFile = (id) => run("readwrite", (s) => s.delete(id));
