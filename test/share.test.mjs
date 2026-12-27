import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { markets } from '../extension/markets.mjs';
import { readPage } from '../extension/read.mjs';
import { markets as engine } from '../src/markets/index.mjs';

test('standalone extension uses the engine selectors and only temporary tab access', async () => {
  const manifest = JSON.parse(await readFile(new URL('../extension/manifest.json', import.meta.url)));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage', 'nativeMessaging']);
  assert.equal(manifest.background.service_worker, 'session.mjs');
  for (const key of ['host_permissions', 'optional_host_permissions', 'content_scripts']) {
    assert.equal(manifest[key], undefined);
  }
  assert.deepEqual(markets, Object.fromEntries(Object.entries(engine).map(([id, { search, specs, ...fields }]) =>
    [id, fields])));
});

test('offline Edge fixtures export only public page and listing data', async t => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const tab = await context.newPage();
  await tab.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<title>Test</title>' }));
  const fixtures = {
    ozon: ['/product/ssd-123/', '<a href="PATH"><h3>SSD</h3><span class="tsHeadline">PRICE</span></a>'],
    wb: ['/catalog/123/detail.aspx', '<article class="product-card"><a class="product-card__name" href="PATH">SSD</a><span class="mainPriceWrapper"><ins>PRICE</ins><del>700 ₽</del></span></article>'],
    aliexpress: ['/item/123.html', '<a href="PATH" class="universalSnippetLink"><div data-type="UniversalSnippet">PRICE<div data-type="PartWrap-Text" title="SSD">SSD</div></div></a>'],
    yandex: ['/card/ssd/123', '<article><a data-auto="snippet-title" href="PATH">SSD</a><span data-auto="snippet-price-current">PRICE</span></article>'],
    dns: ['/product/abc/ssd/', '<div class="catalog-product"><a class="catalog-product__name" href="PATH">SSD</a><span class="product-buy__price">PRICE</span></div>'],
    citilink: ['/product/ssd-123/', '<div class="ProductCardVertical"><a class="ProductCardVertical__name" href="PATH">SSD</a><span data-meta-price>PRICE</span></div>'],
    avito: ['/moskva/tovary/ssd_123', '<div data-marker="item"><a data-marker="item-title" href="PATH">SSD</a><span data-marker="item-price">PRICE</span></div>']
  };
  for (const [id, [path, html]] of Object.entries(fixtures)) {
    const search = new URL(engine[id].search('ssd'));
    const url = search.origin + path;
    await tab.goto(search.href + '#tracking');
    const card = html.replace('PATH', path + '?ref=private#tracking').replace('PRICE', '24 244,90 ₽');
    await tab.setContent('<h1>Search</h1>' + card + card + card.replace(path, 'https://other.example' + path));
    const page = await tab.evaluate(readPage, { markets });
    assert.equal(page.url, search.origin + search.pathname, id);
    assert.equal(page.market, id);
    assert.equal(page.items.length, 1, id);
    const item = page.items[0];
    assert.equal(item.url, url, id);
    assert.equal(item.title, 'SSD', id);
    assert.equal(item.price, 24244.90, id);
    assert.equal(item.currency, 'RUB', id);
    await tab.goto(url + '?tracking=1');
    await tab.setContent('<h1>SSD</h1><div><span itemprop="price">$1,299.99</span> с Ozon Картой</div>');
    const product = await tab.evaluate(readPage, { markets });
    assert.equal(product.items[0].price, 1299.99, id);
    assert.equal(product.items[0].priceCondition, 'с Ozon Картой', id);
  }
  await tab.goto(engine.ozon.search('ssd'));
  const listing = (query, seller, price) =>
    '<article><a href="/product/ssd-123/?' + query + '"><h3>SSD 307</h3></a>' +
    '<span data-widget="webCurrentSeller">' + seller + '</span><span>' + price + '</span></article>';
  await tab.setContent([
    listing('size=M&color=red&offerid=1&ref=private', 'Shop', '24 244 ₽'),
    listing('offerid=1&color=red&size=M&ref=other', 'Shop', '24 244 ₽'),
    listing('offerid=2&color=red&size=M', 'Shop', '24 244 ₽'),
    listing('color=blue', 'Shop', '24 244 ₽'),
    listing('color=blue', 'Another shop', '24 244 ₽'),
    listing('color=blue', 'Shop', '24 244 ₽ С банками'),
    listing('color=blue', 'Shop', '21 244 ₽'),
    listing('color=bad%40example.com&variant=foo%2Fsecret', 'Shop', '24 244 ₽')
  ].join(''));
  const offers = (await tab.evaluate(readPage, { markets })).items;
  assert.equal(offers.length, 7);
  assert.equal(offers[0].variant, 'color=red&offerid=1&size=M');
  assert.equal(offers[1].variant, 'color=red&offerid=2&size=M');
  assert.equal(offers[4].priceCondition, 'С банками');
  assert.equal(offers[6].variant, undefined);
  assert.deepEqual(offers.map(item => item.price), [24244, 24244, 24244, 24244, 24244, 21244, 24244]);
  await tab.goto('https://www.ozon.ru/product/ssd-123/?sku_id=25&sku=7&token=hidden');
  await tab.setContent('<h1>SSD 307</h1><span class="tsHeadline">24 244 ₽ С банками</span>');
  const chosen = (await tab.evaluate(readPage, { markets })).items[0];
  assert.equal(chosen.variant, 'sku=7&sku_id=25');
  assert.equal(chosen.priceCondition, 'С банками');
  await tab.goto('https://example.org/news?token=hidden#tracking');
  await tab.setContent('<title>Example</title><main><p>Public story</p><form>Private<input value="hidden"></form><div contenteditable>Private</div><div hidden>Private</div><div data-private>Private</div></main>');
  assert.deepEqual(await tab.evaluate(readPage, { markets }), {
    version: 1, market: null, title: 'Example', url: 'https://example.org/news', items: []
  });
  assert.deepEqual(await tab.evaluate(readPage, { markets, includeText: true }), {
    version: 1, market: null, title: 'Example', url: 'https://example.org/news', items: [], text: 'Public story'
  });
  await tab.evaluate(() => {
    const selection = window.getSelection();
    const text = document.querySelector('p').firstChild;
    selection.setBaseAndExtent(text, 7, text, 12);
  });
  assert.equal((await tab.evaluate(readPage, { markets })).text, 'story');
  await tab.setContent('<main>' + 'a'.repeat(5000) + '</main>');
  assert.equal((await tab.evaluate(readPage, { markets, includeText: true })).text.length, 4000);
  await tab.goto('https://example.org/account/');
  assert.equal(await tab.evaluate(readPage, { markets }), null);
  await tab.goto('http://example.org/');
  assert.equal(await tab.evaluate(readPage, { markets }), null);
});

test('the popup previews the snapshot before a click starts the local download', async t => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const tab = await context.newPage();
  const files = new Map();
  for (const name of ['popup.html', 'popup.css', 'popup.mjs', 'markets.mjs', 'read.mjs']) {
    files.set('/' + name, await readFile(new URL('../extension/' + name, import.meta.url)));
  }
  await tab.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if (!files.has(path)) return route.abort();
    const contentType = path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript';
    return route.fulfill({ body: files.get(path), contentType: contentType + '; charset=utf-8' });
  });
  const snapshot = {
    version: 1, url: 'https://example.org/', title: '<img src=x>', market: null, items: [], text: 'Public content'
  };
  await tab.addInitScript(page => {
    window.chrome.tabs = { query: async () => [{ id: 1, url: page.url }] };
    window.chrome.scripting = { executeScript: async () => [{ result: page }] };
  }, snapshot);
  await tab.goto('https://popup.invalid/popup.html');
  await tab.waitForSelector('#share:enabled');
  assert.equal(await tab.locator('h1').textContent(), snapshot.title);
  assert.equal(await tab.locator('section').textContent(), snapshot.text);
  const [download] = await Promise.all([tab.waitForEvent('download'), tab.click('#share')]);
  assert.match(download.suggestedFilename(), /^ibro-share-\d+\.json$/);
  const { capturedAt, ...saved } = JSON.parse(await readFile(await download.path()));
  assert.equal(new Date(capturedAt).toISOString(), capturedAt);
  assert.deepEqual(saved, snapshot);
});
