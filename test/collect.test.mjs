import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient } from '../src/contract.mjs'
import { marketOf } from '../src/markets/index.mjs'

const products = [
  ['ozon', 'www.ozon.ru/product/ssd-123/', 'RUB'],
  ['wb', 'www.wildberries.ru/catalog/123/detail.aspx', 'RUB'],
  ['aliexpress', 'aliexpress.com/item/123.html', 'USD'],
  ['yandex', 'market.yandex.ru/card/ssd/123', 'RUB'],
  ['dns', 'www.dns-shop.ru/product/abc/ssd/', 'RUB'],
  ['citilink', 'www.citilink.ru/product/ssd-123/', 'RUB'],
  ['avito', 'www.avito.ru/moskva/computers/ssd_123', 'RUB'],
  ['amazon', 'www.amazon.com/dp/B012345678', 'USD'],
  ['ebay', 'www.ebay.com/itm/123456789012', 'USD'],
  ['walmart', 'www.walmart.com/ip/ssd/123456789', 'USD'],
  ['etsy', 'www.etsy.com/listing/123456789/ssd', 'USD'],
  ['target', 'www.target.com/p/ssd/-/A-12345678', 'USD'],
  ['bestbuy', 'www.bestbuy.com/site/ssd/1234567.p', 'USD'],
  ['alibaba', 'www.alibaba.com/product-detail/ssd_123456789.html', 'USD'],
  ['temu', 'www.temu.com/ssd-g-601099123456789.html', 'USD'],
  ['shein', 'us.shein.com/ssd-p-12345678.html', 'USD'],
  ['flipkart', 'www.flipkart.com/ssd/p/itm123456789abc', 'INR'],
  ['rakuten', 'item.rakuten.co.jp/shop/ssd/', 'JPY'],
  ['mercadolibre', 'articulo.mercadolibre.com.mx/MLM-1234567890-ssd-_JM', 'MXN'],
  ['shopee', 'shopee.sg/ssd-i.123456.789012', 'SGD']
]

test('manual collect and shortlist across 20 markets', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ibro-collect-'))
  const { LOCALAPPDATA, IBRO_INBOX } = process.env
  process.env.LOCALAPPDATA = process.env.IBRO_INBOX = root
  const client = createClient({}, () => assert.fail('Unexpected browser launch'))
  t.after(async () => {
    await client.close()
    if (LOCALAPPDATA === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = LOCALAPPDATA
    if (IBRO_INBOX === undefined) delete process.env.IBRO_INBOX
    else process.env.IBRO_INBOX = IBRO_INBOX
    await rm(root, { recursive: true, force: true })
  })
  const collection = 'SSD'
  const collect = (...items) => client.run('collect', { collection, items })
  const shortlist = criteria => client.run('shortlist', { collection, criteria })
  const rows = products.map(([market, path, currency]) => ({
    market, url: 'https://' + path, currency, title: 'SSD', price: 100, deliveryCost: 5
  }))
  for (const row of rows) {
    await t.test(row.market, async () => {
      const spoof = row.url.replace(new URL(row.url).hostname, '$&.example.org')
      assert.equal((await collect({ ...row, url: spoof })).error.code, 'INVALID_INPUT')
      assert.equal((await collect({ ...row, url: row.url + '?token=private#tracking' })).data.added, 1)
      assert.equal((await collect({ ...row, price: 90 })).data.updated, 1)
      const { data } = await shortlist({ currency: row.currency, maxPrice: 95 })
      const item = data.items.find(i => i.market === row.market)
      assert.equal(item.url, row.url)
      assert.equal(item.knownCost, 95)
      assert.equal(item.budget, 'within')
      assert.ok(data.items.every(i => i.currency === row.currency))
      if (marketOf(row.url) === null) {
        assert.equal((await client.run('search', { market: row.market, query: 'SSD' })).error.code, 'INVALID_INPUT')
      }
    })
  }
  const { data } = await shortlist({ maxPrice: 1 })
  assert.equal(data.summary.matched, 20)
  assert.ok(data.items.every(i => i.budget === 'uncertain'))

  const amazon = rows.find(i => i.market === 'amazon')
  assert.equal((await collect({ ...amazon, market: 'ebay' })).error.code, 'INVALID_INPUT')
  assert.equal((await collect({ ...amazon, currency: 'EUR' })).data.added, 1)
  assert.equal((await collect({ ...amazon, currency: undefined })).data.added, 1)
  assert.equal((await collect({ ...amazon, url: amazon.url + '?color=red' })).data.added, 1)
  const other = { ...amazon, url: 'https://amazon.com/dp/B000000001' }
  assert.equal((await collect(other, { ...other, url: 'https://amazon.com/dp/B000000002' })).data.added, 2)
  assert.equal((await shortlist({ limit: 30 })).data.summary.matched, 25)
  for (const [market, key] of [['ebay', 'var'], ['flipkart', 'pid'], ['mercadolibre', 'variation'], ['etsy', 'variation_id']]) {
    const row = rows.find(i => i.market === market)
    const variants = [1, 2].map(id => ({ ...row, url: row.url + '?' + key + '=' + id }))
    assert.equal((await collect(...variants)).data.added, 2)
    const { data } = await shortlist({ limit: 40 })
    assert.equal(data.items.filter(i => i.market === market).length, 3)
    const labelled = variants.map(v => ({ ...v, variant: 'Blue', sku: 'shared-base' }))
    assert.equal((await collect(...labelled)).data.added, 2)
    assert.equal((await collect({ ...labelled[0], price: 75 })).data.updated, 1)
    const saved = (await shortlist({ limit: 50 })).data.items.filter(i => i.market === market && i.variant === 'Blue')
    assert.deepEqual(saved.map(i => [i.selectionKey, i.price]), [[key + '=1', 75], [key + '=2', 100]])
  }

  const file = 'ibro-share-1780000000000.json'
  const page = { version: 1, market: null, url: amazon.url, title: 'Public page', items: [] }
  await writeFile(join(root, file), JSON.stringify(page))
  assert.deepEqual((await client.run('shared', { file })).data, page)
  await writeFile(join(root, file), JSON.stringify({ ...page, market: 'amazon', items: [amazon] }))
  assert.equal((await client.run('shared', { file, collection })).ok, false)
})
