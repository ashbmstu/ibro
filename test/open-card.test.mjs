import assert from 'node:assert/strict';
import { basename, isAbsolute } from 'node:path';
import test from 'node:test';
import { assistedSearchUrl, openCard, openSearch } from '../src/open-card.mjs';
import { markets } from '../src/markets/index.mjs';

const url = 'https://www.ozon.ru/product/laptop-123/';
const title = 'Тестовый ноутбук';
const card = { url, title: title + ' | Ozon', lines: [title, '24 244 ₽'] };
const read = response => openCard('123', async () => ({ stdout: JSON.stringify(response) }));

const listingUrl = 'https://www.avito.ru/moskva/noutbuki/macbook_13.3_123';
const listing = { ...card, url: listingUrl, title: title + ' | Авито' };
const readListing = response => openCard('123', async () => ({ stdout: JSON.stringify(response) }), 'avito');

const searchUrl = 'https://avito.ru/moskva/noutbuki?q=Raspberry%20Pi';
const search = {
  url: searchUrl, title: 'Поиск',
  lines: ['Ещё', '1 фото', title, '10 500', '₽', 'private', 'Pi 4', '1 200 ₽', 'private'],
  links: [
    { index: 0, url: listingUrl + '?private=1', name: title + ', Москва, private' },
    { index: 6, url: listingUrl + '4', name: 'Pi 4, Москва, Pi 4' }
  ]
};
const readSearch = (response, limit) => openSearch(searchUrl, limit, async () => ({ stdout: JSON.stringify(response) }));

const products = {
  ozon: '/product/notebook-123/',
  wb: '/catalog/123/detail.aspx',
  aliexpress: '/item/123.html',
  yandex: '/card/notebook/123',
  dns: '/product/abcd1234/notebook/',
  citilink: '/product/notebook-123/'
};

for (const [market, path] of Object.entries(products)) {
  test(market + ' search matches exactly and returns public fields only', async () => {
    const input = markets[market].search('тест + Pi');
    const canonical = input.replace('/?', '?');
    const product = new URL(path, input).href;
    const page = {
      url: canonical, title: 'Поиск', lines: [title, '1 500', '₽', 'private'],
      links: [{ index: 0, url: product + '?private=1#session', name: title }]
    };
    const result = await openSearch(input.replace('%20', '+') + '&private=1', 10, async (shell, args) => {
      assert.deepEqual(args.slice(4), ['-Market', market, '-SearchBase64', Buffer.from(canonical).toString('base64')]);
      return { stdout: JSON.stringify(page) };
    });
    assert.deepEqual(result.data, { market, url: canonical, items: [
      { sku: market === 'dns' ? null : '123', title, url: product, price: 1500, currency: 'RUB', priceCondition: null }
    ] });
    for (const bad of [
      input.replace('https:', 'http:'), input.replace('https://', 'https://other.'),
      input.replace('?', 'extra?'), input.replace('?', '/reviews?'), input + '&' + input.split('?')[1],
      input.replace('=', '=   &extra='), input.replace('=', '=%00')
    ]) assert.equal(assistedSearchUrl(bad), null);
  });
}

test('search accepts accessible link titles, preserves variants and rejects uncertain prices', async () => {
  const url = assistedSearchUrl(markets.ozon.search('test'));
  const page = {
    url, title: 'Поиск', lines: ['1 500 ₽ с Ozon Картой', title, '100 ₽', '120 ₽', 'private'],
    links: [
      { index: 0, url: card.url + '?sku=1&private=1', name: title },
      { index: 1, url: card.url + '?sku=2', name: title },
      { index: 4, url: listingUrl, name: 'private' }
    ]
  };
  const read = response => openSearch(url, 10, async () => ({ stdout: JSON.stringify(response) }));
  const result = await read(page);
  assert.equal(result.data.items.length, 2);
  assert.equal(result.data.items[0].priceCondition, 'с Ozon Картой');
  assert.equal(result.data.items[1].price, null);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.equal((await read({ ...page, url: url + '2' })).error.code, 'CHANGED');
  assert.equal((await read({ error: 'AMBIGUOUS' })).error.code, 'AMBIGUOUS');
  assert.equal((await read({ ...page, title: 'Проверка безопасности' })).error.code, 'MANUAL_REQUIRED');
});

test('Avito search sends only the canonical query and returns compact listings', async () => {
  const result = await openSearch('https://avito.ru/moskva/noutbuki/?private=1&q=Raspberry+Pi#session', undefined,
    async (shell, args, options) => {
      assert.deepEqual(args.slice(4), ['-Market', 'avito', '-SearchBase64', Buffer.from(searchUrl).toString('base64')]);
      assert.equal(options.maxBuffer, 2 * 1024 * 1024);
      return { stdout: JSON.stringify(search) };
    });
  assert.deepEqual(result.data, { market: 'avito', url: searchUrl, items: [
    { sku: '123', title, url: listingUrl, price: 10500, currency: 'RUB' },
    { sku: '1234', title: 'Pi 4', url: listingUrl + '4', price: 1200, currency: 'RUB' }
  ] });
  assert.equal((await readSearch(search, 1)).data.items.length, 1);
});

test('Unnamed Avito links require an immediate price and a matching slug word', async () => {
  const link = { index: 0, url: 'https://avito.ru/moskva/elektronika/raspberry_pi_4_123', name: '' };
  const lines = ['Raspberry Pi 4 Model B', '10 500', '₽'];
  const read = (lines, url = link.url) => readSearch({ ...search, lines, links: [{ ...link, url }] });
  assert.equal((await read(lines)).data.items[0].price, 10500);
  assert.equal((await read([title, '12 ₽'], listingUrl.replace('macbook', 'noutbuk'))).data.items[0].title, title);
  for (const invalid of [
    ['Pi 4', '10 500', '₽'], ['Raspberry', 'private', '10 500 ₽'], ['Raspberry +7 999 999 99 99', '10 500 ₽']
  ]) {
    assert.equal((await read(invalid)).error.code, 'EXTRACTION_FAILED');
  }
});

test('Avito search rejects changed pages, challenges and unrelated links', async () => {
  assert.equal((await readSearch({ ...search, url: searchUrl + '2' })).error.code, 'CHANGED');
  assert.equal((await readSearch({ ...search, title: 'Проверка безопасности' })).error.code, 'MANUAL_REQUIRED');
  const links = [{ ...search.links[0], name: 'private' }, { ...search.links[1], url }];
  const result = await readSearch({ ...search, links });
  assert.equal(result.error.code, 'EXTRACTION_FAILED');
  assert.doesNotMatch(JSON.stringify(result), /private/);
  const duplicate = { ...search.links[1], url: listingUrl };
  assert.equal((await readSearch({ ...search, links: [search.links[0], duplicate] })).data.items.length, 1);
  const unpriced = await readSearch({ ...search, lines: [title, 'private', '20 ₽'], links: [search.links[0]] });
  assert.equal(unpriced.data.items[0].price, null);
});

test('Avito uses the market switch and returns only listing details', async () => {
  const result = await openCard('123', async (shell, args) => {
    assert.deepEqual(args.slice(4), ['-Sku', '123', '-Market', 'avito']);
    return { stdout: JSON.stringify({
      ...listing, url: listingUrl + '?private=1#session',
      lines: [title, 'Цена: 24 244 ₽', 'Продавец: Иван', 'Адрес: улица', '+7 999 999 99 99']
    }) };
  }, 'avito');
  assert.deepEqual(result, { ok: true, data: {
    market: 'avito', sku: '123', url: listingUrl, title, price: 24244, currency: 'RUB', priceCondition: null, seller: null
  } });
  const bare = await readListing({ ...listing, url: listingUrl.replace('www.', '') + '/', title: title + ' купить в Москве | Авито' });
  assert.equal(bare.data.title, title);
});

test('Avito rejects non-listings, wrong IDs and foreign hosts', async () => {
  for (const url of [
    listingUrl + '4', listingUrl + '/reviews', listingUrl.replace('https:', 'http:'),
    listingUrl.replace('www.', 'user:pass@'), listingUrl.replace('www.', 'other.'),
    listingUrl.replace('avito.ru', 'avito.ru:443'), listingUrl.replace('/moskva/', '/moskva/../'),
    'https://avito.ru/moskva/noutbuki?q=123', card.url
  ]) {
    assert.equal((await readListing({ ...listing, url })).error.code, 'CHANGED');
  }
});

test('Avito requires a visible heading and ignores ambiguous or secondary prices', async () => {
  for (const lines of [[title, '1 ₽', '2 ₽'], [title, 'Доставка', '1 ₽'], [title, 'Похожие объявления', '2 ₽']]) {
    const result = await readListing({ ...listing, lines });
    assert.equal(result.data.price, null);
    assert.equal(result.data.currency, null);
  }
  for (const lines of [['private', '1 ₽'], [title, title, '1 ₽']]) {
    assert.equal((await readListing({ ...listing, lines })).error.code, 'EXTRACTION_FAILED');
  }
  const challenge = await readListing({ ...listing, lines: ['Доступ ограничен', 'private'] });
  assert.equal(challenge.error.code, 'MANUAL_REQUIRED');
  assert.doesNotMatch(JSON.stringify(challenge), /private/);
});

test('bounded PowerShell invocation returns only public product fields', async () => {
  const result = await openCard('123', async (shell, args, options) => {
    assert.equal(basename(shell), 'powershell.exe');
    assert.ok(isAbsolute(shell));
    assert.equal(basename(args[3]), 'edge-card.ps1');
    assert.deepEqual(args, ['-NoProfile', '-NonInteractive', '-File', args[3], '-Sku', '123']);
    assert.ok(options.windowsHide && options.timeout > 0 && options.maxBuffer > 0);
    return { stdout: JSON.stringify({
      ...card, url: url + '?private=1#session', lines: [
        'private', title, '24 244 ₽', 'Продавец: Магазин', 'Похожие товары', 'Цена: 9 ₽'
      ]
    }) };
  });
  assert.deepEqual(result, { ok: true, data: {
    market: 'ozon', sku: '123', url, title, price: 24244, currency: 'RUB', priceCondition: null, seller: 'Магазин'
  } });
});

test('only an exact Ozon product URL and SKU qualify', async () => {
  assert.equal((await read({ ...card, url: 'https://ozon.ru/product/123/' })).data.price, 24244);
  for (const bad of [
    'https://www.ozon.ru/product/1234/', 'https://ozon.ru/product/123/reviews/',
    'https://user:pass@ozon.ru/product/123/', 'http://ozon.ru/product/123/',
    'https://ozon.ru.example/product/123/', 'https://ozon.ru:444/product/123/',
    'https://ozon.ru/search/?sku=123', 'https://ozon.ru/product/x/../123/'
  ]) {
    assert.equal((await read({ ...card, url: bad })).error.code, 'CHANGED');
  }
});

test('conditional prices, competing offers and unrelated amounts', async () => {
  const offer = await read({ ...card, lines: [title, '1 500,90 ₽', 'с Ozon Картой'] });
  assert.equal(offer.data.price, 1500.90);
  assert.equal(offer.data.priceCondition, 'с Ozon Картой');
  for (const lines of [
    [title, 'Цена: 24 ₽', 'Цена: 25 ₽'], [title, 'Доставка', 'Цена: 1 ₽'],
    [title, 'Рекомендации', 'Цена: 1 ₽'], [title, '24 ₽', '25 ₽']
  ]) {
    const result = await read({ ...card, lines });
    assert.equal(result.data.price, null);
    assert.equal(result.data.currency, null);
    assert.equal(result.data.seller, null);
  }
});

test('long Ozon titles require a specific visible heading and empty pages fail', async () => {
  const longTitle = title + ' купить по низкой цене в интернет-магазине OZON (123)';
  const result = await read({ ...card, title: longTitle });
  assert.equal(result.data.title, title);
  assert.equal(result.data.price, 24244);
  for (const lines of [[], ['private', '100 ₽'], ['Тестовый', '100 ₽']]) {
    const failed = await read({ ...card, title: longTitle, lines });
    assert.equal(failed.error.code, 'EXTRACTION_FAILED');
    assert.ok(!JSON.stringify(failed).includes('private'));
  }
});

test('SKU and short heading corroborate a long title and identify the labelled bank offer', async () => {
  const product = 'Кроссовки Мужской, Женский размер 37';
  const longTitle = product + ' купить c доставкой на OZON по низкой цене (123)';
  const lines = [
    'Артикул: 123', 'Похожие', 'Кроссовки', 'Характеристики', ...Array(20).fill('Размер 37'),
    '4 156 ₽ С банками', '4 600 ₽', '23 000 ₽', 'От 838 ₽ в мес', 'Есть дешевле от 3 342 ₽ 6',
    'Рекомендации', '99 ₽ С банками'
  ];
  const result = await read({ ...card, title: longTitle, lines });
  assert.deepEqual(result.data, {
    market: 'ozon', sku: '123', url, title: product, price: 4156, currency: 'RUB',
    priceCondition: 'С банками', seller: null
  });
  const noBank = await read({ ...card, title: longTitle, lines: lines.filter(line => !line.startsWith('4 156')) });
  assert.equal(noBank.data.price, null);
  const conflicting = await read({ ...card, title: longTitle, lines: [...lines.slice(0, 3), '8 ₽ С банками', ...lines.slice(3)] });
  assert.equal(conflicting.data.price, null);
  const mismatch = await read({ ...card, title: longTitle.replace('(123)', '(1234)'), lines });
  assert.equal(mismatch.error.code, 'EXTRACTION_FAILED');
});

test('adapter errors, malformed output and challenges never expose raw text', async () => {
  for (const error of ['NO_MATCH', 'AMBIGUOUS', 'CHANGED', 'UNAVAILABLE']) {
    assert.equal((await read({ error })).error.code, error);
  }
  const challenge = await read({ ...card, lines: ['Проверка безопасности', 'private'] });
  assert.equal(challenge.error.code, 'MANUAL_REQUIRED');
  assert.ok(!JSON.stringify(challenge).includes('private'));
  for (const execute of [
    async () => { throw new Error('private'); },
    async () => ({ stdout: 'private' }),
    async () => ({ stdout: JSON.stringify({ ...card, lines: ['private', 123] }) })
  ]) {
    const result = await openCard('123', execute);
    assert.equal(result.error.code, 'UNAVAILABLE');
    assert.ok(!JSON.stringify(result).includes('private'));
  }
});
