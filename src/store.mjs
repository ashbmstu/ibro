import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tracking = /^(?:utm_.*|gclid|fbclid|yclid|ysclid|msclkid|ref|referrer|spm|scm|clickid|from|sh|oos_search_false|avtc|avte|avts)$/i;
const selection = /^(?:sku|sku_id|skuid|variant|variant_id|variantid|size|colour|color|offerid|offer_id|chrtid|option|model|configuration)$/i;

function label(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 300 || value.includes('\0')) {
    throw new TypeError('Expected a non-empty name of up to 300 characters.');
  }
  return value;
}

function productUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) throw new TypeError('Invalid product URL.');
  const url = URL.parse(value);
  if (url?.protocol !== 'https:' || url.username || url.password) throw new TypeError('Invalid product URL.');
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) {
    if (tracking.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url;
}

function canonical(value) {
  return JSON.stringify(value, (_, field) => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) return field;
    return Object.fromEntries(Object.entries(field).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
}

function serialise(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected an object.');
  const json = JSON.stringify(value, (_, field) => {
    if (typeof field === 'number' && !Number.isFinite(field)) throw new TypeError('Expected finite numbers.');
    return field;
  });
  if (Buffer.byteLength(json) > 65536) throw new RangeError('Object exceeds 64 KiB.');
  return json;
}

function observation(input) {
  const data = serialise(input);
  const item = JSON.parse(data);
  const url = productUrl(item.url);
  const sku = item.sku == null ? '' : String(item.sku).trim();
  const options = [...url.searchParams].filter(([name]) => selection.test(name));
  const key = canonical([label(item.market), sku ? ['sku', sku, options] : ['url', url.href],
    item.selectionKey ? [item.variant, item.selectionKey] : (item.variant ?? item.variantId ?? null),
    item.seller ?? null, item.currency ?? null, item.priceCondition ?? null]);
  return { key, data, url: url.href, item };
}

function difference(previous, item) {
  const fields = new Set([...Object.keys(previous), ...Object.keys(item)]);
  const changes = [];
  for (const field of fields) {
    const before = previous[field];
    const after = item[field];
    if (field === 'url' && productUrl(before).href === productUrl(after).href) continue;
    if (canonical(before) !== canonical(after)) changes.push([field, { before, after }]);
  }
  return Object.fromEntries(changes);
}

function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function captureTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
    throw new TypeError('Expected an ISO UTC capture timestamp.');
  }
  const date = new Date(value);
  const expected = value.replace(/(?:\.(\d+))?Z$/, (_, digits = '') => '.' + digits.padEnd(3, '0') + 'Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== expected) {
    throw new TypeError('Invalid capture timestamp.');
  }
  return expected;
}

function migrate(db) {
  transaction(db, () => {
    if (db.prepare('PRAGMA table_info(observations)').all().some(column => column.name === 'recordedAt')) return;
    // Before imports carried their own timestamps, observation time was also recording time.
    db.exec('ALTER TABLE observations ADD COLUMN recordedAt TEXT');
    db.exec('UPDATE observations SET recordedAt = timestamp');
    const update = db.prepare('UPDATE current_items SET identity = ? WHERE id = ?');
    const rows = db.prepare('SELECT o.id, o.data FROM current_items c JOIN observations o ON o.id = c.id');
    for (const row of rows.all()) update.run(observation(JSON.parse(row.data)).key, row.id);
  });
}

export function openStore(directory) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'ibro.sqlite'), { timeout: 5000 });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA journal_mode = WAL');
    db.exec(`
      CREATE TABLE IF NOT EXISTS observations (
        id INTEGER PRIMARY KEY,
        collection TEXT NOT NULL,
        identity TEXT NOT NULL,
        url TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        recordedAt TEXT NOT NULL,
        source TEXT NOT NULL,
        data TEXT NOT NULL,
        changes TEXT NOT NULL,
        previous INTEGER REFERENCES observations(id)
      );
      CREATE INDEX IF NOT EXISTS by_collection ON observations(collection, id);
      CREATE INDEX IF NOT EXISTS by_url ON observations(collection, url, id);
      CREATE TABLE IF NOT EXISTS captures (
        id INTEGER PRIMARY KEY, collection TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS by_capture ON captures(collection, id);
      CREATE TABLE IF NOT EXISTS current_items (
        collection TEXT NOT NULL,
        identity TEXT NOT NULL,
        id INTEGER NOT NULL REFERENCES observations(id),
        lastSeen TEXT NOT NULL,
        PRIMARY KEY (collection, identity)
      );
      CREATE TABLE IF NOT EXISTS searches (
        name TEXT PRIMARY KEY,
        collection TEXT NOT NULL,
        criteria TEXT NOT NULL
      );
    `);
    migrate(db);

    const current = db.prepare(`
      SELECT o.id, o.data, c.lastSeen FROM current_items c JOIN observations o ON o.id = c.id
      WHERE c.collection = ? AND c.identity = ?
    `);
    const insert = db.prepare(`
      INSERT INTO observations (collection, identity, url, timestamp, recordedAt, source, data, changes, previous)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const point = db.prepare(`
      INSERT INTO current_items (collection, identity, id, lastSeen) VALUES (?, ?, ?, ?)
      ON CONFLICT(collection, identity) DO UPDATE SET id = excluded.id, lastSeen = excluded.lastSeen
    `);
    const count = db.prepare('SELECT count(*) AS count FROM current_items WHERE collection = ?');
    const list = db.prepare(`
      SELECT o.data, c.lastSeen FROM current_items c JOIN observations o ON o.id = c.id
      WHERE c.collection = ? ORDER BY c.lastSeen DESC, o.id DESC
    `);
    const log = `
      SELECT o.timestamp, o.recordedAt, o.source, o.data, o.changes, p.data AS previous
      FROM observations o LEFT JOIN observations p ON p.id = o.previous
      WHERE o.collection = ?
    `;
    const recent = db.prepare(log + ' ORDER BY o.recordedAt DESC, o.id DESC LIMIT 1000');
    const byUrl = db.prepare(log + ' AND o.url = ? ORDER BY o.recordedAt DESC, o.id DESC LIMIT 1000');
    const summaries = db.prepare(`
      SELECT collection, count(*) AS count, max(lastSeen) AS timestamp
      FROM current_items GROUP BY collection ORDER BY timestamp DESC, collection
    `);
    const upsert = db.prepare(`
      INSERT INTO searches (name, collection, criteria) VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET collection = excluded.collection, criteria = excluded.criteria
    `);
    const searches = db.prepare('SELECT * FROM searches ORDER BY name');
    const search = db.prepare('SELECT * FROM searches WHERE name = ?');

    function capture(collection, items, source, capturedAt, context) {
      label(collection);
      label(source);
      const observedAt = capturedAt === undefined ? undefined : captureTime(capturedAt);
      if (!Array.isArray(items) || items.length > 500) throw new RangeError('Expected up to 500 items.');
      // Keep the last observation of each offer within a page, including on replay.
      const batch = new Map();
      for (const input of items) {
        const entry = observation(input);
        batch.set(entry.key, entry);
      }
      return transaction(db, () => {
        const recordedAt = new Date().toISOString();
        const timestamp = observedAt ?? recordedAt;
        const result = {
          collection, source, timestamp, recordedAt, received: items.length, added: 0, updated: 0, stale: 0, changes: []
        };
        for (const { key, data, url, item } of batch.values()) {
          const prior = current.get(collection, key);
          if (prior && (timestamp < prior.lastSeen || (observedAt && timestamp === prior.lastSeen))) {
            result.stale++;
            continue;
          }
          const changes = prior ? difference(JSON.parse(prior.data), item) : {};
          if (prior && !Object.keys(changes).length) {
            point.run(collection, key, prior.id, timestamp);
            continue;
          }
          if (prior) {
            result.updated++;
            const { market, sku, variant, seller, currency, priceCondition } = item;
            result.changes.push({ market, url: item.url, sku, variant, seller, currency, priceCondition, changes });
          } else {
            result.added++;
          }
          const { lastInsertRowid } = insert.run(collection, key, url, timestamp, recordedAt, source, data,
            JSON.stringify(changes), prior?.id ?? null);
          point.run(collection, key, lastInsertRowid, timestamp);
        }
        if (count.get(collection).count > 10000) throw new RangeError('Collection exceeds 10,000 items.');
        result.unchanged = result.received - result.added - result.updated - result.stale;
        if (context) {
          const { changes, ...counts } = result;
          db.prepare('INSERT INTO captures(collection,data) VALUES (?,?)').run(collection, serialise({ ...context, ...counts }));
          db.prepare('DELETE FROM captures WHERE collection=? AND id < (SELECT id FROM captures WHERE collection=? ORDER BY id DESC LIMIT 1 OFFSET 499)').run(collection, collection);
        }
        return result;
      });
    }

    return {
      capture,
      captures(collection, limit) {
        return db.prepare('SELECT data FROM captures WHERE collection=? ORDER BY id DESC LIMIT ?')
          .all(label(collection), limit).map(row => JSON.parse(row.data));
      },
      latest(collection, includeLastSeen = false) {
        return list.all(label(collection)).map(row => {
          const item = JSON.parse(row.data);
          return includeLastSeen ? { ...item, lastSeen: row.lastSeen } : item;
        });
      },
      history(collection, url) {
        label(collection);
        const rows = url === undefined ? recent.all(collection) : byUrl.all(collection, productUrl(url).href);
        return rows.map(row => ({
          timestamp: row.timestamp, recordedAt: row.recordedAt, source: row.source, item: JSON.parse(row.data),
          changes: JSON.parse(row.changes), previous: JSON.parse(row.previous)
        }));
      },
      collections() {
        return summaries.all().map(row => ({ ...row }));
      },
      save(name, collection, criteria) {
        const json = serialise(criteria);
        upsert.run(label(name), label(collection), json);
        return { name, collection, criteria: JSON.parse(json) };
      },
      saved(name) {
        const rows = name === undefined ? searches.all() : search.all(label(name));
        return rows.map(row => ({ ...row, criteria: JSON.parse(row.criteria) }));
      },
      close() {
        db.close();
      }
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
