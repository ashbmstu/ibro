import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { research } from '../src/research.mjs'

const queries = ['X96 Mini', 'X96 Air', 'TX3 Mini', 'Mi TV Stick', 'Mi Box S']

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ibro-research-'))
  const db = openStore(dir)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const offers = [
    { title: 'X96 Mini', price: 2000, regularPrice: 2000, cardPrice: 1600, promoPrice: 1500, deliveryCost: 0 },
    { title: 'X96 Mini', price: 1900, deliveryCost: 200, location: 'Москва', district: 'ЦАО' },
    { title: 'X96 Air', price: 2100 },
    { title: 'Пульт для X96 Air', price: 150 },
    { title: 'TX3 Mini', price: null },
    { title: 'TX3 Mini', price: 1700, deliveryCost: 0, extraCost: 50 },
    { title: 'Mi TV Stick', price: 2900, priceCondition: 'Ozon card' },
    { title: 'Mi TV Stick 4K', price: 3100 },
    { title: 'Mi Box S', price: 3600, searchQuery: 'TV boxes' },
    { title: 'Mi Box S', price: 750, condition: 'неисправен' }
  ]
  db.capture('TV', offers.map((offer, index) => {
    const market = index % 2 ? 'avito' : 'ozon'
    return { market, url: `https://www.${market}.ru/item/${index}`, currency: 'RUB', ...offer }
  }), 'manual', '2026-12-25T20:15:10.000Z')
  return { dir, db }
}

test('compares ten observations across five models and preserves diagnostics beyond the limit', async t => {
  const { db } = fixture(t)
  const { results, report } = await research({ collection: 'TV', queries, limit: 1 }, db)
  assert.equal(report, undefined)
  assert.equal(db.saved().length, 0)
  assert.deepEqual(results.map(r => r.offers[0]?.knownCost), [2000, 2100, 1750, undefined, 3600])
  assert.deepEqual(results[0].markets.avito, { matched: 1, excluded: 4, missingPrices: 0, missingDelivery: 0 })
  assert.equal(results[1].exclusions['Accessory only'], 1)
  assert.ok(results[1].offers[0].warnings.includes('Delivery cost unknown'))
  assert.equal(results[2].markets.ozon.missingPrices, 1)
  assert.equal(results[2].markets.ozon.missingDelivery, 1)
  assert.equal(results[3].exclusions['Conditional price: Ozon card'], 1)
  assert.equal(results[4].exclusions['Possible defect or untested item'], 1)
  assert.equal(results[4].offers[0].searchQuery, 'TV boxes')
})

test('saves filters and writes a single grouped comparison with price and location evidence', async t => {
  const { db, dir } = fixture(t)
  const criteria = { currency: 'RUB', includeConditional: true }
  const data = await research({ collection: 'TV', queries, criteria, report: true, save: true }, db, dir)
  assert.equal(db.saved().length, 5)
  assert.deepEqual(db.saved(data.results[0].saved)[0].criteria, { ...criteria, query: queries[0], limit: 3 })
  const html = readFileSync(data.report, 'utf8')
  assert.equal(html.match(/<table\b/g).length, 1)
  assert.equal(html.match(/<tbody>/g).length, 5)
  assert.match(html, /Москва · ЦАО/)
  assert.match(html, /Regular 2,000 RUB/)
  assert.match(html, /Card 1,600 RUB/)
  assert.match(html, /Promo 1,500 RUB/)
  assert.match(html, /Price requires Ozon card/)
  assert.match(html, /1 without prices/)
})

test('an unpriced match is counted without a top offer', async t => {
  const { db } = fixture(t)
  const unpriced = db.latest('TV').find(item => item.price === null)
  db.capture('Empty', [unpriced], 'manual')
  const { results } = await research({ collection: 'Empty', queries: [unpriced.title] }, db)
  assert.equal(results[0].missingPrices, 1)
  assert.deepEqual(results[0].offers, [])
})

test('long queries with punctuation produce distinct usable saved names', async t => {
  const { db } = fixture(t)
  const prefix = 'Телеприставка '.repeat(7)
  const { results } = await research({ collection: 'TV', queries: [prefix + 'A+', prefix + 'A/'], save: true }, db)
  assert.equal(db.saved().length, 2)
  for (const { saved } of results) {
    assert.match(saved, /^[\p{L}\p{N} ._-]+$/u)
    assert.ok(saved.length <= 80)
  }
})
