const { test } = require('node:test');
const assert = require('node:assert');
require('fake-indexeddb/auto'); // installs global indexedDB
const { scanDB } = require('../scandb.js');

// Each test gets a fresh DB name so tests don't interfere with each other's
// IndexedDB state (fake-indexeddb keeps databases in-process).
let dbCounter = 0;
function freshScanDB() {
  const db = Object.create(Object.getPrototypeOf(scanDB));
  Object.assign(db, scanDB);
  db.db = null;
  db.DB_NAME = `LIMINAL_SCANS_TEST_${dbCounter++}`;
  return db;
}

test('opening a v2 database at version 3 preserves existing records', async () => {
  const dbName = `LIMINAL_SCANS_UPGRADE_${dbCounter++}`;

  // Seed a v2-shaped database directly.
  await new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 2);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      const store = db.createObjectStore('scans', { keyPath: 'id', autoIncrement: true });
      store.createIndex('timestamp', 'timestamp', { unique: false });
      store.createIndex('probability', 'probability', { unique: false });
    };
    req.onsuccess = e => {
      const db = e.target.result;
      const tx = db.transaction('scans', 'readwrite');
      tx.objectStore('scans').add({ probability: 0.7, timestamp: 1, thumb: 'x', date: 'x' });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });

  // Now open it through scanDB at v3 and confirm the old record survives.
  const db = freshScanDB();
  db.DB_NAME = dbName;
  await db.open();
  const all = await db.getAll();
  assert.strictEqual(all.length, 1);
  assert.strictEqual(all[0].probability, 0.7);
  assert.strictEqual(all[0].label, undefined);
});

test('confirm sets label and embedding on the record, getConfirmed returns it', async () => {
  const db = freshScanDB();
  const id = await db.save({ probability: 0.5, thumb: 'x', date: 'x', timestamp: Date.now() });
  await db.confirm(id, 'door', [1, 2, 3]);
  const confirmed = await db.getConfirmed();
  assert.strictEqual(confirmed.length, 1);
  assert.strictEqual(confirmed[0].label, 'door');
  assert.deepStrictEqual(confirmed[0].embedding, [1, 2, 3]);
});

test('confirming the same id twice overwrites rather than duplicates', async () => {
  const db = freshScanDB();
  const id = await db.save({ probability: 0.5, thumb: 'x', date: 'x', timestamp: Date.now() });
  await db.confirm(id, 'door', [1, 2, 3]);
  await db.confirm(id, 'normal', [4, 5, 6]);
  const confirmed = await db.getConfirmed();
  assert.strictEqual(confirmed.length, 1);
  assert.strictEqual(confirmed[0].label, 'normal');
});

test('getConfirmed excludes unconfirmed (pre-v6-shaped) records', async () => {
  const db = freshScanDB();
  await db.save({ probability: 0.5, thumb: 'x', date: 'x', timestamp: Date.now() }); // no label
  const confirmed = await db.getConfirmed();
  assert.strictEqual(confirmed.length, 0);
});
