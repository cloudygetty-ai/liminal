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

test('opening a v2 database at the current version preserves existing records', async () => {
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

  // Now open it through scanDB at the current version and confirm the old record survives.
  const db = freshScanDB();
  db.DB_NAME = dbName;
  await db.open();
  const all = await db.getAll();
  assert.strictEqual(all.length, 1);
  assert.strictEqual(all[0].probability, 0.7);
  assert.strictEqual(all[0].confirmedLabel, undefined);
});

test('confirm sets confirmedLabel and embedding on the record, getConfirmed returns it', async () => {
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

test('getConfirmed excludes unconfirmed (no confirmedLabel) records', async () => {
  const db = freshScanDB();
  await db.save({ probability: 0.5, thumb: 'x', date: 'x', timestamp: Date.now() }); // no confirmedLabel
  const confirmed = await db.getConfirmed();
  assert.strictEqual(confirmed.length, 0);
});

// Regression test for Critical finding C1 from the whole-branch review:
// every record the real app saves already carries a `label` field (the
// session wall name, or the literal string 'SCAN') — a field that exists
// on EVERY record, confirmed or not. getConfirmed() must never treat that
// field as confirmation; it must only look at `confirmedLabel`, which is
// absent until the user explicitly confirms via the history UI.
test('getConfirmed is not fooled by the app-shaped `label` field (wall name / "SCAN")', async () => {
  const db = freshScanDB();
  await db.save({ probability: 0.5, thumb: 'x', date: 'x', timestamp: Date.now(), label: 'SCAN' });
  await db.save({ probability: 0.6, thumb: 'x', date: 'x', timestamp: Date.now(), label: 'NORTH' });
  const confirmed = await db.getConfirmed();
  assert.strictEqual(confirmed.length, 0, 'records with only the app\'s own `label` field must not count as confirmed');
});

// Regression test for Critical finding C2: the real app's save() call does
// not set `timestamp` (it never has). getAll() must not depend on the
// `timestamp` index — IndexedDB's index-based getAll() silently excludes
// any record missing the indexed property, which made every real scan
// invisible in history.
test('getAll returns records saved without a timestamp (the real app\'s save shape)', async () => {
  const db = freshScanDB();
  // No `timestamp` field at all — this is exactly what index.html's
  // scanDB.save() call passes today.
  await db.save({ probability: 0.5, findings: 2, thumb: 'x', label: 'SCAN', date: 'x' });
  const all = await db.getAll();
  assert.strictEqual(all.length, 1);
  assert.strictEqual(all[0].probability, 0.5);
});

test('getAll sorts newest first using timestamp when present, falling back to id', async () => {
  const db = freshScanDB();
  const id1 = await db.save({ probability: 0.1, thumb: 'x', date: 'x' }); // no timestamp
  const id2 = await db.save({ probability: 0.2, thumb: 'x', date: 'x' }); // no timestamp
  const all = await db.getAll();
  assert.strictEqual(all.length, 2);
  assert.strictEqual(all[0].id, id2, 'newest (higher id) should sort first when timestamps are absent');
  assert.strictEqual(all[1].id, id1);
});
