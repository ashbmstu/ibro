import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { z } from 'zod';
import { extractSnapshot } from './extract.mjs';
import { marketOf, markets } from './markets/index.mjs';

const run = promisify(execFile);
const snapshot = z.strictObject({
  url: z.string().max(2048),
  title: z.string().max(512),
  lines: z.array(z.string().max(512)).max(500)
});
const searchSnapshot = snapshot.extend({
  links: z.array(z.strictObject({
    index: z.int().min(0).max(500),
    url: z.string().max(1024),
    name: z.string().max(512)
  })).max(150)
});
const errors = {
  NO_MATCH: 'No open Edge tab matched this request.',
  AMBIGUOUS: 'More than one Edge tab matched this request.',
  CHANGED: 'The Edge tab changed while reading the page.',
  UNAVAILABLE: 'Could not read the open Edge tab through Windows accessibility.'
};

function failure(code) {
  return { ok: false, error: { code, message: errors[code] } };
}

async function readEdge(execute, args, maxBuffer) {
  const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = fileURLToPath(new URL('./edge-card.ps1', import.meta.url));
  const { stdout } = await execute(shell, ['-NoProfile', '-NonInteractive', '-File', script, ...args], {
    windowsHide: true, timeout: 15000, maxBuffer, encoding: 'utf8'
  });
  return JSON.parse(stdout);
}

const clean = value => value.replace(/\s+/g, ' ').trim();

function canonicalSearch(url, field) {
  const queries = url.searchParams.getAll(field);
  if (queries.length !== 1 || !queries[0].trim() || /[\x00-\x1f\x7f�]/.test(queries[0])) return null;
  const query = encodeURIComponent(queries[0]).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  const canonical = url.origin + url.pathname.replace(/\/$/, '') + '?' + field + '=' + query;
  return canonical.length <= 2048 ? canonical : null;
}

export function avitoSearchUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 ||
      !/^https:\/\/(?:www\.)?avito\.ru\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)?\/?\?/i.test(value) ||
      /[\x00-\x1f\x7f]/.test(value)) return null;
  return canonicalSearch(URL.parse(value), 'q');
}

const routes = Object.entries(markets).filter(([market]) => market !== 'avito').map(([, market]) => {
  const route = new URL(market.search(''));
  return { path: route.origin + route.pathname.replace(/\/$/, ''), field: [...route.searchParams.keys()][0] };
});

export function assistedSearchUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const path = value.split('?', 1)[0].replace(/\/$/, '');
  const route = routes.find(entry => entry.path === path);
  if (!route) return avitoSearchUrl(value);
  const url = URL.parse(value);
  return url ? canonicalSearch(url, route.field) : null;
}

const cardUrls = {
  ozon: /^https:\/\/(?:www\.)?ozon\.ru\/product\/(?:[a-z0-9_-]+-)?([1-9][0-9]*)\/?(?:[?#]|$)/i,
  avito: /^https:\/\/(?:www\.)?avito\.ru\/[a-z0-9_-]+\/[a-z0-9_-]+\/[a-z0-9_.-]+_([1-9][0-9]*)\/?(?:[?#]|$)/i
};

function productUrl(value, sku, market) {
  if (cardUrls[market].exec(value)?.[1] !== sku) return null;
  const url = URL.parse(value);
  return url ? url.origin + url.pathname : null;
}

function publicTitle(value) {
  return value && !/@|https?:\/\/|(?:\d[\s()+-]*){10}|^(?:продавец|адрес|контакты|телефон)(?:[\s:]|$)/iu.test(value);
}

function avitoFields(title, lines) {
  const heading = title.replace(/\s*(?:\||[-–—])\s*(?:Авито|Avito)(?:\.ru)?$/i, '');
  const visible = lines.filter(line => line === heading ||
    (heading.startsWith(line) && /^ купить в .+/i.test(heading.slice(line.length))));
  if (visible.length !== 1) return { title: null };
  const listing = visible[0];
  if (!publicTitle(listing)) return { title: null };

  const prices = new Set();
  const start = lines.indexOf(listing) + 1;
  for (const line of lines.slice(start, start + 20)) {
    if (/^(?:похож|рекоменд|другие|смотрите|доставка|самовывоз|продавец|адрес|описание|характеристики|показать телефон|написать)/i.test(line)) break;
    const amount = line.match(/^(?:Цена:\s*)?((?:\d+|\d{1,3}(?: \d{3})+)(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|RUB))$/i);
    if (amount) prices.add(amount[1]);
  }
  return { title: listing, price: prices.size === 1 ? [...prices][0] : null };
}

function productFields(title, lines, sku) {
  const heading = title.replace(/\s*(?:\||[-–—])\s*Ozon(?:\.ru)?$/i, '').trim();
  const visibleTitle = lines.find(line => line === heading ||
    (line.length >= 12 && heading.startsWith(line) && /^ купить(?:\s|$)/i.test(heading.slice(line.length))));
  const skuIndex = lines.indexOf('Артикул: ' + sku);
  let start = visibleTitle ? lines.indexOf(visibleTitle) : skuIndex;
  const row = { title: visibleTitle ?? null };
  if (start < 0) return row;

  const longTitle = heading.match(/^(.+?) купить .+?Ozon\b.*\(([0-9]+)\)$/i);
  if (!row.title && longTitle?.[2] === sku) {
    const shortHeading = lines.findIndex((line, index) => Math.abs(index - skuIndex) <= 12 &&
      line.length >= 4 && longTitle[1].startsWith(line + ' '));
    if (shortHeading >= 0) {
      row.title = longTitle[1];
      start = shortHeading;
    }
  }

  // Only consider the card near its heading, before secondary offers and recommendations.
  const section = lines.slice(start + 1, start + 61);
  const end = section.findIndex(line => /^(?:похожие|рекоменд|с этим товаром|вам может понравиться|другие предложения|другие продавцы|вместе покупают|отзывы|вопросы|доставка|самовывоз|есть дешевле|в корзину)/i.test(line));
  if (end >= 0) section.length = end;
  const sellers = new Set();
  const prices = new Set();
  const bankPrices = new Set();
  let ordinarySection = true;
  for (const [index, line] of section.entries()) {
    if (/^(?:характеристики|описание)/i.test(line)) ordinarySection = false;
    const amount = line.match(/^(?:Цена:\s*)?((?:\d+|\d{1,3}(?: \d{3})+)(?:[.,]\d{1,2})?\s*₽)(?:\s+(с Ozon Картой|С банками))?$/i);
    if (amount && /^С банками$/i.test(amount[2])) {
      bankPrices.add(amount[1]);
      continue;
    }
    if (!ordinarySection) continue;
    const seller = line.match(/^Продавец:\s*([\p{L}\d][\p{L}\d .,&«»"'()-]{0,99})$/iu);
    if (seller) sellers.add(seller[1]);
    if (!amount) continue;
    const label = amount[2] ?? [section[index - 1], section[index + 1]].find(text => /^с Ozon Картой$/i.test(text));
    if (index > 0 && !label && !/^Цена:/i.test(line) && !/^Цена$/i.test(section[index - 1]) && !prices.size) continue;
    prices.add([amount[1], label].filter(Boolean).join(' '));
  }
  if (sellers.size === 1) row.seller = [...sellers][0];
  if (bankPrices.size === 1) {
    row.price = [...bankPrices][0];
    row.priceCondition = 'С банками';
  } else if (!bankPrices.size && prices.size === 1) {
    row.price = row.priceContext = [...prices][0];
  }
  return row;
}

// Unloaded thumbnails can leave a link unnamed. Check the visible title against the listing slug.
const russian = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
const latin = ['a', 'b', 'v', 'g', 'd', 'e', 'e', 'zh', 'z', 'i', 'y', 'k', 'l', 'm', 'n', 'o',
  'p', 'r', 's', 't', 'u', 'f', 'h', 'ts', 'ch', 'sh', 'sch', '', 'y', '', 'e', 'yu', 'ya'];

function matchesSlug(title, url) {
  const slug = new URL(url).pathname.split('/').at(-1).toLowerCase().split(/[^a-z]+/);
  const words = title.toLowerCase().match(/[a-zа-яё]{4,}/g) ?? [];
  return words.some(word => {
    const token = word.replace(/[а-яё]/g, letter => latin[russian.indexOf(letter)]);
    return token.length >= 4 && slug.includes(token);
  });
}

function avitoRows(links, lines) {
  const rows = new Map();
  for (const [i, link] of links.entries()) {
    const sku = cardUrls.avito.exec(link.url)?.[1];
    if (!sku || sku.length > 32 || rows.has(sku)) continue;
    const end = links[i + 1]?.index ?? lines.length;
    const section = lines.slice(link.index, end);
    while (/^(?:Ещё|\d+ фото)$/i.test(section[0])) section.shift();
    const [title, amount, unit] = section;
    const name = clean(link.name);
    if (!publicTitle(title)) continue;
    const candidate = unit === '₽' ? amount + ' ₽' : amount;
    const price = /^(?:\d+|\d{1,3}(?: \d{3})+)(?:[.,]\d{1,2})?\s*₽$/.test(candidate) ? candidate : null;
    const url = productUrl(link.url, sku, 'avito');
    if (name ? name !== title && !name.startsWith(title + ',') : !price || !matchesSlug(title, url)) continue;
    rows.set(sku, { url, title, price });
  }
  return [...rows.values()];
}

const productPaths = {
  ozon: /^\/product\/(?:[a-z0-9_-]+-)?([1-9]\d{0,31})\/?$/i,
  wb: /^\/catalog\/([1-9]\d{0,31})\/detail\.aspx\/?$/,
  aliexpress: /^\/item\/([1-9]\d{0,31})(?:\.html)?\/?$/,
  yandex: /^\/(?:product--[^/]+|card\/[^/]+)\/([1-9]\d{0,31})\/?$/,
  dns: /^\/product\/[a-z0-9-]+(?:\/[^/]+)?\/?$/i,
  citilink: /^\/product\/(?:[^/]+-)?([1-9]\d{0,31})\/?$/
};

function searchProduct(value, market) {
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !markets[market].hosts.includes(url.hostname.replace(/^www\./, '')) ||
      /[\x00-\x1f\x7f\\]|\/\.{1,2}\/|%2[ef]|%5c/i.test(value)) return null;
  const match = productPaths[market].exec(url.pathname);
  if (!match) return null;
  url.hash = '';
  for (const field of [...url.searchParams.keys()]) {
    if (!/^(?:sku|skuId|sku_id|variantId|offerId|chrtId)$/i.test(field) ||
        !/^\d{1,32}$/.test(url.searchParams.get(field))) url.searchParams.delete(field);
  }
  return { url: url.href, sku: match[1] ?? null };
}

const amount = /^(?:Цена:\s*)?((?:\d+|\d{1,3}(?: \d{3})+)(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|RUB|USD|\$|EUR|€|CNY|BYN|KZT|₸))(?:\s+(с Ozon Картой|С банками|с WB Кошельком|с Яндекс Пэй))?$/i;

function searchRows(market, links, lines) {
  const rows = new Map();
  for (const [index, link] of links.entries()) {
    const product = searchProduct(link.url, market);
    if (!product) continue;
    const section = lines.slice(link.index, Math.min(links[index + 1]?.index ?? lines.length, link.index + 12));
    const name = clean(link.name);
    const heading = section.findIndex(line => line && (name === line || name.startsWith(line + ',')));
    // A text-only anchor can expose its title solely through the hyperlink's accessible name.
    const title = heading < 0 && !name.includes(',') && amount.test(section[0]) ? name : section[heading];
    if (!publicTitle(title) || !/\p{L}/u.test(title) || amount.test(title)) continue;
    const prices = new Map();
    for (let i = heading + 1; i < section.length; i++) {
      const line = section[i];
      if (/^(?:доставка|самовывоз|адрес|продавец|рекоменд|похож|отзывы|в корзину)/i.test(line)) break;
      const split = /^(?:₽|руб\.?|RUB|USD|\$|EUR|€|CNY|BYN|KZT|₸)$/i.test(section[i + 1]);
      const price = amount.exec(split ? line + ' ' + section[i + 1] : line);
      if (!price) continue;
      const condition = price[2] ?? section[i + (split ? 2 : 1)]?.match(/^(?:с Ozon Картой|С банками|с WB Кошельком|с Яндекс Пэй)$/i)?.[0];
      prices.set(price[1] + (condition ?? ''), { price: price[1], priceCondition: condition ?? null });
    }
    const offer = prices.size === 1 ? [...prices.values()][0] : {};
    const previous = rows.get(product.url);
    if (!previous) rows.set(product.url, { ...product, title, ...offer });
    else if (previous.title !== title || previous.price !== offer.price || previous.priceCondition !== offer.priceCondition) {
      previous.price = previous.priceCondition = null;
    }
  }
  return rows;
}

export async function openSearch(value, limit = 10, execute = run) {
  const url = assistedSearchUrl(value);
  if (!url) return { ok: false, error: { code: 'INVALID_INPUT', message: 'Expected a supported marketplace search URL.' } };
  const market = marketOf(url);
  try {
    const encoded = Buffer.from(url).toString('base64');
    const response = await readEdge(execute, ['-Market', market, '-SearchBase64', encoded], 2 * 1024 * 1024);
    if (Object.hasOwn(errors, response?.error)) return failure(response.error);
    const page = searchSnapshot.parse(response);
    if (page.url !== url) return failure('CHANGED');
    const lines = page.lines.map(clean);
    const products = market === 'avito' ? null : searchRows(market, page.links, lines);
    const rows = products ? [...products.values()] : avitoRows(page.links, lines);
    const result = extractSnapshot({ url, title: page.title, body: lines.join('\n'), rows, scripts: [] }, { search: true, limit });
    if (!result.ok) return result;
    const items = result.data.items.map(({ url, title, price, currency }) => {
      if (!products) return { sku: cardUrls.avito.exec(url)[1], title, url, price, currency };
      const product = products.get(url);
      return { sku: product.sku, title, url, price, currency, priceCondition: product.priceCondition ?? null };
    });
    return { ok: true, data: { market, url, items } };
  } catch {
    return failure('UNAVAILABLE');
  }
}

export async function openCard(sku, execute = run, market = 'ozon') {
  try {
    const args = ['-Sku', sku];
    if (market === 'avito') args.push('-Market', 'avito');
    const response = await readEdge(execute, args, 256 * 1024);
    if (Object.hasOwn(errors, response?.error)) return failure(response.error);
    const card = snapshot.parse(response);
    const url = productUrl(card.url, sku, market);
    if (!url) return failure('CHANGED');
    const lines = card.lines.map(clean).filter(Boolean);
    const title = clean(card.title);
    const row = market === 'avito' ? avitoFields(title, lines) : productFields(title, lines, sku);
    const result = extractSnapshot({
      url, title: card.title, body: lines.join('\n'), rows: [{ url, ...row }], scripts: []
    });
    if (!result.ok) return result;
    const { price, currency, priceCondition, seller } = result.data;
    if (!row.title && price === null && !seller) {
      return { ok: false, error: { code: 'EXTRACTION_FAILED', message: 'No recognisable product details in the open tab.' } };
    }
    return { ok: true, data: {
      market, sku, url, title: row.title, price, currency, priceCondition: row.priceCondition ?? priceCondition, seller
    } };
  } catch {
    return failure('UNAVAILABLE');
  }
}
