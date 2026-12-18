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
    // v4: fixes two bugs found in whole-branch review of v3 —
    //  1. getAll() used to read via the `timestamp` index, which silently
    //     excludes any record missing that property. The real app's save()
    //     has never set `timestamp`, so every real scan was invisible.
    //     getAll() now reads the full store and sorts in memory, falling
    //     back to `id` when `timestamp` is absent.
    //  2. The v3 `label` index collided with the app's own pre-existing
    //     `label` field (the session wall name, or the literal "SCAN"),
    //     which every saved record already carries — so every record
    //     looked "confirmed". Confirmation now lives in a separate
    //     `confirmedLabel` field/index that only confirm() ever sets.
    DB_VERSION: 4,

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
          if (!store.indexNames.contains('confirmedLabel')) {
            store.createIndex('confirmedLabel', 'confirmedLabel', { unique: false });
          }
        };
        // If another tab/window still holds an older-version connection
        // open, this request blocks indefinitely instead of resolving or
        // rejecting — leaving an `await scanDB.open()` caller (e.g.
        // capture()) hung forever. Reject explicitly instead.
        req.onblocked = () => rej(new Error('scanDB.open: blocked by another open LIMINAL tab — close it and retry'));
        req.onsuccess = e => {
          const db = e.target.result;
          // Let a future version upgrade (from another tab) proceed
          // instead of blocking it forever.
          db.onversionchange = () => db.close();
          this.db = db;
          res(this.db);
        };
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
        const req = tx.objectStore(this.STORE).getAll();
        req.onsuccess = () => {
          // Newest first. Legacy/incomplete records may lack `timestamp`
          // entirely (see DB_VERSION note above) — fall back to `id`,
          // which is monotonically increasing under autoIncrement.
          const sorted = req.result.slice().sort((a, b) => (b.timestamp ?? b.id) - (a.timestamp ?? a.id));
          res(sorted);
        };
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
    //
    // Stored under `confirmedLabel`, deliberately NOT `label` — every
    // record the app saves already has a `label` field (the session wall
    // name, or "SCAN"), so reusing that name would make every scan look
    // confirmed (see DB_VERSION note above).
    async confirm(id, confirmedLabel, embedding) {
      if (!this.db) await this.open();
      return new Promise((res, rej) => {
        const tx = this.db.transaction(this.STORE, 'readwrite');
        const store = tx.objectStore(this.STORE);
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          const record = getReq.result;
          if (!record) { rej(new Error(`scanDB.confirm: no record with id ${id}`)); return; }
          record.confirmedLabel = confirmedLabel;
          record.embedding = embedding;
          const putReq = store.put(record);
          putReq.onsuccess = () => res();
          putReq.onerror = () => rej(putReq.error);
        };
        getReq.onerror = () => rej(getReq.error);
      });
    },

    // Returns only the confirmed records (confirmedLabel set to 'door' or
    // 'normal'), as plain {label, embedding} pairs for scoring.js's
    // fewShotProbability. Every record — confirmed or not — carries the
    // app's own unrelated `label` field (wall name / "SCAN"), so this
    // deliberately checks `confirmedLabel`, not `label`.
    async getConfirmed() {
      const all = await this.getAll();
      return all
        .filter(r => r.confirmedLabel === 'door' || r.confirmedLabel === 'normal')
        .map(r => ({ label: r.confirmedLabel, embedding: r.embedding }));
    },
  };

  return { scanDB };
});
