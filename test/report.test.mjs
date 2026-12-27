import test from 'node:test'
import assert from 'node:assert/strict'
import { renderReport } from '../src/report.mjs'
import { rank } from '../src/rank.mjs'

const listing = {
  market: 'avito', title: 'Raspberry Pi 4B 8GB + case', price: 5200, currency: 'RUB',
  url: 'https://www.avito.ru/item?id=5&offer=2', lastSeen: '2026-12-25T20:15:10.000Z',
  seller: 'Seller', deliveryCost: 100, extraCost: 50, bundleValue: 350
}

test('renders ranked evidence, the actual budget, supplied costs and dated exclusions', () => {
  const criteria = { query: 'raspberry 4 b', maxPrice: 5500, currency: 'RUB' }
  const results = rank([listing, { ...listing, title: 'Case for Raspberry Pi 4B' }], criteria)
  const html = renderReport({ collection: 'Boards', criteria, ...results })
  assert.match(html, /<html lang="en-GB">/)
  assert.match(html, /href="https:\/\/www.avito.ru\/item\?id=5&amp;offer=2"/)
  assert.match(html, /Seen 25 Dec 2026, 20:15 UTC/)
  assert.match(html, /Known total<\/span>5,350 RUB/)
  assert.match(html, /<summary>Details<\/summary>.*Other costs 50 RUB · Bundle credit 350 RUB · Effective cost 5,000 RUB/)
  assert.match(html, /8 GB RAM/)
  assert.match(html, /Within budget/)
  assert.match(html, /Excluded listings \(1\)/)
  assert.match(html, /Accessory only/)
})

test('compares offers in one table with visible prices, sellers and warnings', () => {
  const criteria = { maxPrice: 5500, currency: 'RUB' }
  const results = rank([listing, { ...listing, url: 'https://www.avito.ru/item/6', deliveryCost: null }], criteria)
  const html = renderReport({ criteria, ...results })
  assert.equal(html.match(/<table\b/g).length, 1)
  assert.equal(html.match(/<tr>/g).length, 3)
  assert.match(html, /<th scope="col" class="money total">Known total<\/th>/)
  assert.match(html, /<strong>Avito<\/strong><p class="meta">Seller<\/p>/)
  assert.match(html, /Price<\/span>5,200 RUB/)
  assert.match(html, /Delivery<\/span>100 RUB/)
  assert.match(html, /Delivery<\/span>Unknown/)
  assert.match(html, /<td class="status">.*Budget fit unconfirmed.*Delivery cost unknown/)
  assert.equal(html.match(/Budget fit unconfirmed/g).length, 1)
  assert.match(html, /2 shown · 2 matched · 0 excluded/)
})

test('escapes listing text and rejects unsafe links under a restrictive CSP', () => {
  const hostile = '<script>alert("test")</script>'
  const items = ['javascript:alert(1)', 'data:text/html,test', 'file:///test', 'https://user@example.test/'].map(url => ({
    ...listing, url, title: hostile, seller: hostile, reasons: [hostile], warnings: [hostile], currency: hostile
  }))
  const html = renderReport({ collection: hostile, items, excluded: [{ ...items[0], reason: hostile }] })
  assert.match(html, /default-src 'none'/)
  assert.match(html, /&lt;script&gt;alert\(&quot;test&quot;\)&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script|href=|<img|<iframe|<link/)
})

test('handles missing prices and dates, incomplete data and an empty shortlist', () => {
  const html = renderReport({ items: [{ title: 'Unpriced', lastSeen: 'bad date' }] })
  assert.match(html, /Price<\/span>Unknown/)
  assert.doesNotMatch(html, /<time|NaN|undefined|<details/)
  assert.match(renderReport({}), /No listings matched these criteria/)
})
