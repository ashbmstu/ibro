import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openStore } from '../src/store.mjs';

const item = {
  market: 'ozon', sku: '42', url: 'https://www.ozon.ru/product/42/?utm_source=search',
  title: 'Диск', price: 1599.90, currency: 'RUB', condition: 'Б/у',
  variants: ['Red', 'Blue'], specifications: { size: '1 TB', type: 'SSD' }
};

function temporaryStore(t, initialise) {
  const directory = mkdtempSync(join(tmpdir(), 'ibro-store-'));
  initialise?.(join(directory, 'ibro.sqlite'));
  const connections = [];
  function connect() {
    const store = openStore(directory);
    connections.push(store);
    return store;
  }
  t.after(() => {
    for (const store of connections) store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { connect, store: connect() };
}

test('pages accumulate, replay updates sightings without duplicating history', t => {
  const { store } = temporaryStore(t);
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  const initial = store.capture('disks', [item], 'extension');
  assert.equal(initial.added, 1);
  const other = { ...item, sku: '43', url: 'https://www.ozon.ru/product/43/' };
  store.capture('disks', [other], 'search');
  t.mock.timers.tick(1000);
  const replay = { ...item, url: item.url.replace('search', 'card'), specifications: { type: 'SSD', size: '1 TB' } };
  const result = store.capture('disks', [replay], 'card');
  assert.equal(result.unchanged, 1);
  assert.deepEqual(store.latest('disks'), [item, other]);
  assert.deepEqual(store.latest('disks', true), [
    { ...item, lastSeen: result.timestamp }, { ...other, lastSeen: initial.timestamp }
  ]);
  assert.deepEqual(store.collections(), [{ collection: 'disks', count: 2, timestamp: result.timestamp }]);
  assert.equal(store.history('disks').length, 2);
});

test('changed prices in the same payment tier retain prior data across connections', t => {
  const { store, connect } = temporaryStore(t);
  const second = connect();
  const tier = { ...item, priceCondition: 'С банками' };
  store.capture('disks', [tier], 'extension');
  const updated = { ...tier, price: 0 };
  const result = second.capture('disks', [updated], 'card');
  assert.equal(result.updated, 1);
  assert.deepEqual(result.changes[0].changes.price, { before: item.price, after: 0 });
  assert.deepEqual(store.latest('disks'), [updated]);
  const rows = store.history('disks', item.url.replace('utm_source=search', 'yclid=1'));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].previous, tier);
  assert.deepEqual(rows[0].item, updated);
  assert.equal(rows[0].source, 'card');
  assert.equal(result.changes[0].priceCondition, 'С банками');
  assert.equal(rows[1].previous, null);
});

test('separate sellers, currencies and payment tiers coexist for the same SKU', t => {
  const { store } = temporaryStore(t);
  const items = [item, { ...item, seller: 'Shop' }, { ...item, currency: 'USD' },
    { ...item, priceCondition: 'С банками' }];
  assert.equal(store.capture('disks', items, 'extension').added, 4);
  assert.equal(store.latest('disks').length, 4);
  assert.equal(store.capture('disks', [{ ...items[1], price: 1 }], 'card').updated, 1);
  assert.deepEqual(store.history('disks')[0].previous, items[1]);
});

test('older and duplicate previews cannot roll back prices or sightings', t => {
  const { store, connect } = temporaryStore(t);
  const second = connect();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-02T00:00:00Z') });
  const observed = '2026-01-01T10:00:00.000Z';
  const old = '2026-01-01T09:00:00Z';
  const first = store.capture('disks', [item], 'extension', observed);
  assert.equal(first.recordedAt, '2026-01-02T00:00:00.000Z');
  t.mock.timers.tick(1000);
  const replay = second.capture('disks', [{ ...item, price: 2 }], 'extension', observed.replace('.000Z', 'Z'));
  assert.equal(replay.stale, 1);
  const mixed = second.capture('disks', [{ ...item, price: 3 }, { ...item, seller: 'Shop' }], 'extension', old);
  assert.equal(mixed.stale, 1);
  assert.equal(mixed.added, 1);
  assert.equal(mixed.unchanged, 0);
  assert.deepEqual(store.latest('disks', true)[0], { ...item, lastSeen: observed });
  const rows = store.history('disks');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].recordedAt, mixed.recordedAt);
  assert.equal(rows[0].timestamp, '2026-01-01T09:00:00.000Z');
  assert.equal(rows[1].timestamp, observed);
  const seen = store.capture('disks', [item], 'extension', '2026-01-01T11:00:00Z');
  assert.equal(seen.unchanged, 1);
  assert.equal(store.capture('disks', [{ ...item, price: 4 }], 'extension', observed).stale, 1);
  assert.equal(store.latest('disks', true)[0].lastSeen, seen.timestamp);
});

test('existing database keeps current offers and historical timestamps after migration', t => {
  const timestamp = '2025-01-01T00:00:00.000Z';
  const { store, connect } = temporaryStore(t, filename => {
    const db = new DatabaseSync(filename);
    db.exec(`
      CREATE TABLE observations (id INTEGER PRIMARY KEY, collection TEXT, identity TEXT, url TEXT,
        timestamp TEXT, source TEXT, data TEXT, changes TEXT, previous INTEGER);
      CREATE TABLE current_items (collection TEXT, identity TEXT, id INTEGER, lastSeen TEXT,
        PRIMARY KEY (collection, identity));
      INSERT INTO current_items VALUES ('disks', 'legacy', 1, '2025-01-01T00:00:00.000Z');
    `);
    db.prepare("INSERT INTO observations VALUES (1, 'disks', 'legacy', ?, ?, 'card', ?, '{}', NULL)")
      .run(item.url, timestamp, JSON.stringify(item));
    db.close();
  });
  assert.equal(store.history('disks')[0].recordedAt, timestamp);
  assert.equal(connect().capture('disks', [{ ...item, price: 2 }], 'card').updated, 1);
  assert.equal(store.latest('disks').length, 1);
});

test('canonical URL, market, SKU and selected variants distinguish offers', t => {
  const { store } = temporaryStore(t);
  const plain = { ...item, sku: null, url: 'https://www.ozon.ru/product/42/?size=L' };
  const items = [
    item, { ...item, market: 'wb' }, { ...item, variant: 'red' }, { ...item, variant: 'blue' },
    { ...item, url: plain.url }, plain, { ...plain, url: plain.url.replace('L', 'S') },
    { ...plain, url: plain.url + '&utm_medium=ad#top' }
  ];
  assert.equal(store.capture('disks', items, 'search').added, 7);
  assert.equal(store.capture('disks', items, 'search').unchanged, 8);
  assert.equal(store.latest('disks').length, 7);
  assert.equal(store.history('disks').length, 7);
  assert.deepEqual(store.latest('other'), []);
});

test('saved rules are parameterised, persistent and replaceable', t => {
  const { store, connect } = temporaryStore(t);
  const name = "a' OR 1=1 --";
  store.save(name, 'old', { price: 1 });
  const rule = store.save(name, 'new', { markets: ['wb'], price: 2, conditions: { used: false } });
  store.save('other', 'new', {});
  const second = connect();
  assert.deepEqual(second.saved(name), [rule]);
  assert.equal(second.saved().length, 2);
  assert.deepEqual(second.saved('missing'), []);
});

test('invalid batches leave no partial writes', t => {
  const { store } = temporaryStore(t);
  assert.throws(() => store.capture('disks', [item, { ...item, price: NaN }], 'card'));
  assert.throws(() => store.capture('disks', Array(501).fill(item), 'card'));
  assert.throws(() => store.capture('disks', [{ ...item, title: 'x'.repeat(65536) }], 'card'));
  for (const timestamp of ['2026-02-30T00:00:00Z', '2026-01-01T00:00:00+03:00', null]) {
    assert.throws(() => store.capture('disks', [item], 'extension', timestamp));
  }
  assert.deepEqual(store.collections(), []);
});

test('the history cap never drops a current offer', t => {
  const { store } = temporaryStore(t);
  store.capture('disks', [item], 'card');
  for (let page = 0; page < 2; page++) {
    const items = Array.from({ length: 500 }, (_, i) => ({ ...item, sku: String(100 + page * 500 + i) }));
    store.capture('disks', items, 'search');
  }
  assert.equal(store.history('disks').length, 1000);
  assert.equal(store.latest('disks').length, 1001);
});
