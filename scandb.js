// LIMINAL — scandb.js
// IndexedDB-backed scan history store. Extracted from index.html so it can
// be unit-tested in Node against fake-indexeddb, same pattern as
// scoring.js. index.html still owns orchestration (auto-opening the DB on
// load, wiring UI); this file is just the data layer.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LiminalScanDB = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const scanDB = {
    db: null,
    STORE: 'scans',
    DB_NAME: 'LIMINAL_SCANS',
    DB_VERSION: 3,

    async open() {
      return new Promise((res, rej) => {
        const req = indexedDB.open(this.DB_NAME, this.DB_VERSION);
        req.onupgradeneeded = e => {
          const db = e.target.result;
          let store;
          if (!db.objectStoreNames.contains(this.STORE)) {
            store = db.createObjectStore(this.STORE, { keyPath: 'id', autoIncrement: true });
            store.createIndex('timestamp', 'timestamp', { unique: false });
            store.createIndex('probability', 'probability', { unique: false });
          } else {
            store = e.target.transaction.objectStore(this.STORE);
          }
          if (!store.indexNames.contains('label')) {
            store.createIndex('label', 'label', { unique: false });
          }
        };
        req.onsuccess = e => { this.db = e.target.result; res(this.db); };
        req.onerror = () => rej(req.error);
      });
    },

    async save(record) {
      if (!this.db) await this.open();
      return new Promise((res, rej) => {
        const tx = this.db.transaction(this.STORE, 'readwrite');
        const req = tx.objectStore(this.STORE).add(record);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
    },

    async getAll() {
      if (!this.db) await this.open();
      return new Promise((res, rej) => {
        const tx = this.db.transaction(this.STORE, 'readonly');
        const req = tx.objectStore(this.STORE).index('timestamp').getAll();
        req.onsuccess = () => res(req.result.reverse()); // newest first
        req.onerror = () => rej(req.error);
      });
    },

    async clear() {
      if (!this.db) await this.open();
      return new Promise((res, rej) => {
        const tx = this.db.transaction(this.STORE, 'readwrite');
        const req = tx.objectStore(this.STORE).clear();
        req.onsuccess = () => res();
        req.onerror = () => rej(req.error);
      });
    },

    // Mark a history record as confirmed door/normal, storing the embedding
    // used for future few-shot matching. Overwrites any prior confirm on
    // the same id (per Review Focus: no duplicate bank entries).
    async confirm(id, label, embedding) {
      if (!this.db) await this.open();
      return new Promise((res, rej) => {
        const tx = this.db.transaction(this.STORE, 'readwrite');
        const store = tx.objectStore(this.STORE);
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          const record = getReq.result;
          if (!record) { rej(new Error(`scanDB.confirm: no record with id ${id}`)); return; }
          record.label = label;
          record.embedding = embedding;
          const putReq = store.put(record);
          putReq.onsuccess = () => res();
          putReq.onerror = () => rej(putReq.error);
        };
        getReq.onerror = () => rej(getReq.error);
      });
    },

    // Returns only the confirmed records (label set), as plain
    // {label, embedding} pairs for scoring.js's fewShotProbability.
    // Pre-v6 records simply lack `label` (undefined), so they're
    // naturally excluded rather than throwing.
    async getConfirmed() {
      const all = await this.getAll();
      return all
        .filter(r => r.label !== undefined && r.label !== null)
        .map(r => ({ label: r.label, embedding: r.embedding }));
    },
  };

  return { scanDB };
});
