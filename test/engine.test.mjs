import test from 'node:test'
import assert from 'node:assert/strict'
import { allowedURL, publicAddress } from '../src/browser.mjs'
import { extract, extractSnapshot } from '../src/extract.mjs'
import { chromium } from 'playwright-core'
import { marketOf, markets } from '../src/markets/index.mjs'

const page = {
  url: 'https://www.ozon.ru/search/?text=ssd',
  title: 'SSD', body: '', challenge: false, scripts: [], rows: []
}
const search = { search: true, limit: 20 }

test('market searches encode input and stay on the selected storefront', () => {
  for (const [id, market] of Object.entries(markets)) {
    const url = market.search('диск & #2')
    assert.equal(marketOf(url), id)
    assert.equal(allowedURL(url), true)
    assert.equal([...new URL(url).searchParams.values()][0], 'диск & #2')
  }
})

test('only authorised public HTTPS URLs are accepted', () => {
  for (const url of ['https://ozon.ru.example.org', 'https://example.org@ozon.ru', 'https://localhost',
    'http://ozon.ru', 'https://ozon.ru:1234', 'https://127.1', 'https://[::1]', 'file:///etc/passwd']) {
    assert.equal(allowedURL(url, ['localhost', '127.0.0.1', '[::1]']), false)
  }
  assert.equal(allowedURL('https://shop.example.org', ['example.org']), true)
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '100.64.0.1', '192.168.1.1',
    '172.31.4.1', '::1', '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', '2001:db8::1']) {
    assert.equal(publicAddress(ip), false, ip)
  }
  assert.equal(publicAddress('8.8.8.8'), true)
  assert.equal(publicAddress('2606:4700:4700::1111'), true)
})

test('visible prices win over metadata, payment and item conditions stay distinct', () => {
  const row = { url: '/product/ssd-123/', title: 'SSD USB 3.0', price: '1 599,90 ₽', text: 'SSD USB 3.0\nБ/у\nс Ozon Картой' }
  const product = {
    '@type': 'Product', url: row.url, offers: { price: 1900, priceCurrency: 'RUB', seller: { name: 'Shop' } },
    aggregateRating: { ratingValue: 4.8, reviewCount: 9 }
  }
  const result = extractSnapshot({
    ...page, scripts: ['{', JSON.stringify({ '@graph': [product] })],
    rows: [row, row, { url: 'https://example.org', title: 'Outside' }]
  }, search)
  assert.equal(result.data.items.length, 1)
  const item = result.data.items[0]
  assert.equal(item.price, 1599.90)
  assert.equal(item.currency, 'RUB')
  assert.equal(item.condition, 'Б/у')
  assert.equal(item.priceCondition, 'с Ozon Картой')
  assert.equal(item.rating, 4.8)
  assert.equal(item.reviews, 9)
  assert.equal(item.seller, 'Shop')
  assert.equal(item.location, null)
  assert.equal(extractSnapshot({ ...page, rows: [row] }, search).data.items[0].rating, null)
})

test('structured item lists support relative URLs, aggregate offers and limits', () => {
  const item = { '@type': 'Product', name: 'SSD', url: '/product/a/', offers: { lowPrice: 123, priceCurrency: 'RUB' } }
  const scripts = [JSON.stringify({ itemListElement: [{ item }, { item: { ...item, url: '/product/b/' } }] })]
  const result = extractSnapshot({ ...page, scripts }, { search: true, limit: 1 })
  assert.equal(result.data.items.length, 1)
  assert.equal(result.data.items[0].price, 123)
})

test('separate verification, empty searches, server errors and unrecognised results', () => {
  assert.equal(extractSnapshot({ ...page, title: 'Проверка браузера' }, {}).error.code, 'MANUAL_REQUIRED')
  assert.equal(extractSnapshot({ ...page, challenge: true }, search).error.code, 'MANUAL_REQUIRED')
  assert.equal(extractSnapshot(page, { ...search, status: 403 }).error.code, 'MANUAL_REQUIRED')
  assert.match(extractSnapshot(page, { ...search, status: 403 }).error.message, /HTTP 403/)
  assert.match(extractSnapshot(page, { ...search, status: 429 }).error.message, /HTTP 429.*Wait/)
  assert.equal(extractSnapshot(page, { ...search, status: 503 }).error.code, 'HTTP_ERROR')
  assert.deepEqual(extractSnapshot({ ...page, body: 'Ничего не найдено' }, search).data.items, [])
  assert.equal(extractSnapshot(page, search).error.code, 'EXTRACTION_FAILED')
})

test('price parsing preserves groups and decimals and ignores unrelated numbers', () => {
  const row = { url: '/product/a/', title: 'Model 307' }
  const product = { '@type': 'Product', url: row.url, offers: { price: 199, priceCurrency: 'USD' } }
  const scripts = [JSON.stringify(product)]
  for (const [price, text, expected] of [
    ['$1,299.99', '', 1299.99], ['1.299,99 €', '', 1299.99],
    [null, '21 949 ₽', 21949], [null, '37 092 ₽', 37092],
    ['-1 410 ₽', '-32%\n-1 410 ₽\n2 990 ₽\n4 400 ₽', 2990],
    ['− 1 410 ₽', '', 199], ['– 1 410 руб. 2 990 руб.', '', 2990],
    ['-$1,410.00', '$2,990.00', 2990],
    ['Model 307', '', 199], ['307', 'USB 3.0', 199], ['12%', '', 199]
  ]) {
    const result = extractSnapshot({ ...page, scripts, rows: [{ ...row, price, text }] }, search)
    assert.equal(result.data.items[0].price, expected)
  }
  const unknown = extractSnapshot({ ...page, rows: [{ ...row, price: '307' }] }, search)
  assert.equal(unknown.data.items[0].price, null)
})

test('Edge reads seven marketplace fixtures without network access', async t => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  const tab = await context.newPage()
  const fixtures = {
    ozon: '<a href="/product/a/"><h3>SSD</h3><span class="tsHeadline">24 244 ₽</span></a>',
    wb: '<article class="product-card"><a href="/catalog/123/detail.aspx" class="product-card__name">SSD</a><span class="mainPriceWrapper"><ins>24 244 ₽</ins><del>71 308 ₽</del></span></article>',
    aliexpress: '<a class="universalSnippetLink" href="/item/123.html"><div data-type="UniversalSnippet"><div>24 244 ₽</div><div>71 308 ₽</div><div data-type="PartWrap-Text" title="SSD">SSD</div></div></a>',
    yandex: '<article><a href="/card/abc/" data-auto="snippet-title">SSD</a><span data-auto="snippet-price-current">24 244 ₽</span></article>',
    dns: '<div class="catalog-product"><a class="catalog-product__name" href="/product/abc/">SSD</a><span class="product-buy__price">24 244 ₽</span></div>',
    citilink: '<div data-meta-name="ProductVerticalSnippet"><a href="/product/abc/" data-meta-name="Snippet__title">SSD</a><a href="/product/abc/otzyvy/">Reviews</a><span data-meta-price>24 244 ₽</span></div>',
    avito: '<div data-marker="item"><a data-marker="item-title" href="/abc">SSD</a><span data-marker="item-price">24 244 ₽</span></div>'
  }
  await tab.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: fixtures[marketOf(route.request().url())]
  }))
  for (const [id, market] of Object.entries(markets)) {
    await tab.goto(market.search('ssd'))
    const result = await extract(tab, search)
    assert.equal(result.ok, true, id)
    assert.equal(result.data.items.length, 1, id)
    const [item] = result.data.items
    assert.equal(item.title, 'SSD', id)
    assert.equal(item.price, 24244, id)
    assert.equal(item.currency, 'RUB', id)
  }
  await tab.setContent('<h1>SSD</h1><span itemprop="price">$1,299.99</span><aside><p>Б/у</p><p>С Ozon Картой</p></aside>')
  const { data } = await extract(tab, { search: false })
  assert.equal(data.price, 1299.99)
  assert.equal(data.condition, null)
  assert.equal(data.priceCondition, null)
  await tab.setContent('<main itemtype="https://schema.org/Product"><h1>SSD</h1><div><span itemprop="price">123 ₽</span> с Ozon Картой</div><dl><dt>Состояние</dt><dd>Б/у</dd></dl></main>')
  const product = await extract(tab, { search: false })
  assert.equal(product.data.priceCondition, 'с Ozon Картой')
  assert.equal(product.data.condition, 'Б/у')
  assert.deepEqual(product.data.specifications, { Состояние: 'Б/у' })

  await tab.goto('https://www.citilink.ru/product/acer-2197822/')
  await tab.setContent('<h2>Ноутбуки, ПК и мониторы</h2><h1>Acer Swift Air 14</h1><span data-meta-price>69 990 ₽</span>')
  const citilink = await extract(tab, { search: false })
  assert.equal(citilink.data.title, 'Acer Swift Air 14')
  assert.equal(citilink.data.price, 69990)
  await tab.setContent('<meta property="og:title" content="Acer Swift Air 14"><h2>Ноутбуки, ПК и мониторы</h2>')
  assert.equal((await extract(tab, { search: false })).data.title, 'Acer Swift Air 14')

  await tab.goto('https://aliexpress.ru/item/123.html')
  await tab.setContent('<h1>Laptop</h1><div data-testid="HazeProductPrice"><div class="HazeProductPrice__priceMain__abc">26 799 ₽</div><div>121 796 ₽</div></div>')
  const ali = await extract(tab, { search: false })
  assert.equal(ali.data.title, 'Laptop')
  assert.equal(ali.data.price, 26799)
  assert.equal(ali.data.currency, 'RUB')

  await tab.goto('https://shop.example.org/demo')
  await tab.setContent('<p>Basket 0 ₽</p><h1>Demo player</h1><div>1 590 руб./шт</div>')
  assert.equal((await extract(tab, {})).data.price, 1590)
  await tab.setContent('<h1>Demo player</h1><div>Ожидается</div><div>3 876 руб.</div>')
  assert.equal((await extract(tab, {})).data.availability, 'Ожидается')
  await tab.setContent('<h1>Demo player</h1><div>Related offers</div><div>300 ₽</div>')
  assert.equal((await extract(tab, {})).data.price, null)
})
