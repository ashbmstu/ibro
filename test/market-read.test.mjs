import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { markets } from '../extension/markets.mjs';
import { readPage } from '../extension/read.mjs';

test('offline Ozon and Avito readers isolate cards, payment terms and search filters', async t => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const tab = await context.newPage();
  await tab.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<title>Test</title>' }));
  const read = (offset = 0) => tab.evaluate(readPage, { markets, offset });

  await tab.goto('https://www.ozon.ru/search/?text=SSD+1TB&price=1000%3B2000&sorting=price&ref=secret&brand=bad%40example.org');
  const tile = (id, price) => '<div data-index="' + id + '"><a href="/product/ssd-' + id + '/?ref=secret"><h3>SSD</h3></a>' + price + '</div>';
  const first = tile(1, '<span class="tsHeadline">1 200 ₽</span> с Ozon Картой <span>1 500 ₽ без Ozon Карты</span><del>2 000 ₽</del>');
  await tab.setContent('<div data-widget="tileGridDesktop">' + first + first +
    tile(2, '<span hidden>555 ₽</span><span data-widget="webDelivery">Доставка 100 ₽</span>') +
    tile(3, '1 100 ₽ по промокоду') + tile(4, '1 000 ₽ с Ozon Картой') + '</div>');
  const ozon = await read();
  assert.equal(ozon.query, 'SSD 1TB');
  assert.deepEqual(ozon.filters, { sorting: 'price' });
  assert.doesNotMatch(JSON.stringify(ozon), /secret|example\.org/);
  assert.deepEqual(ozon.diagnostics, { detected: 5, extracted: 4, duplicates: 1, rejected: 0, missingPrice: 1, hasMore: false });
  assert.deepEqual(ozon.items.map(item => item.price), [1500, null, 1100, 1000]);
  assert.equal(ozon.items[0].regularPrice, 1500);
  assert.equal(ozon.items[0].cardPrice, 1200);
  assert.equal(ozon.items[0].priceCondition, undefined);
  assert.equal(ozon.items[2].promoPrice, 1100);
  assert.equal(ozon.items[2].priceCondition, 'по промокоду');
  assert.equal(ozon.items[3].priceCondition, 'с Ozon Картой');
  await tab.setContent(tile(10, '<span>600 ₽</span><span>1 000 ₽</span> −40%') +
    tile(11, '600 ₽ 1 000 ₽ −10%') +
    tile(12, '650 ₽ <span style="text-decoration:line-through"><span>800 ₽</span></span>'));
  assert.deepEqual((await read()).items.map(item => item.price), [600, null, 650]);

  await tab.goto('https://www.ozon.ru/product/ssd-1/');
  await tab.setContent('<h1>SSD</h1><div data-widget="webPrice">С Ozon Картой <span class="tsHeadline">1 200 ₽</span>' +
    'Без Ozon Карты <span>1 400 ₽</span><span style="text-decoration: line-through">2 000 ₽</span></div>');
  const product = (await read()).items[0];
  assert.equal(product.price, 1400);
  assert.equal(product.cardPrice, 1200);
  await tab.setContent('<h1>SSD</h1><article><a href="/product/other-2/">Other</a><span class="tsHeadline">55 ₽</span></article>');
  assert.equal((await read()).items[0].price, null);

  await tab.goto('https://www.avito.ru/moskva/noutbuki?q=test&p=2&priceMin=50&context=secret');
  const listing = id => '<div data-marker="item"><a href="/moskva/noutbuki/test_' + id + '"><h2>Notebook</h2></a>' +
    '<div data-marker="item-price">24 244 <span>₽</span></div><div data-marker="item-address">Москва, р-н Арбат</div></div>';
  await tab.setContent(Array.from({ length: 42 }, (_, index) => listing(index + 1)).join(''));
  const avito = await read();
  assert.deepEqual(avito.filters, { p: '2', priceMin: '50' });
  assert.equal(avito.query, 'test');
  assert.equal(avito.items.length, 40);
  assert.equal(avito.diagnostics.hasMore, true);
  assert.equal(avito.items[0].district, 'р-н Арбат');
  assert.equal(avito.items[0].price, 24244);
  const rest = await read(40);
  assert.deepEqual(rest.items.map(item => item.sku), ['41', '42']);
  assert.equal(rest.diagnostics.hasMore, false);
  await tab.setContent('<h1>Доступ ограничен</h1>' + listing(1));
  assert.equal((await read()).blocked, true);
  assert.deepEqual((await read()).items, []);
  await tab.goto('https://www.avito.ru/%70rofile/messages');
  assert.equal(await read(), null);
});
