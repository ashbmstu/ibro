// Chrome serialises this function into the active tab's isolated world.
export function readPage({ markets, includeText = false, offset = 0 }) {
  const clean = (value, limit = 500) => value?.replace(/\s+/gu, ' ').trim().slice(0, limit) || '';
  const page = new URL(location.href);
  if (page.protocol !== 'https:' || page.username || page.password || page.port) return null;
  const privatePath = /(?:^|\/)(?:private|account|profile|settings|login|signin|sign-in|auth|checkout|cart|orders|messages|messenger|inbox|mail|password|reset|billing|admin|personal|cabinet|my|favorites?|wallet|payment|user|lk)(?:\/|$)/i;
  function publicPath(path) {
    try { return !privatePath.test(decodeURIComponent(path)); } catch { return false; }
  }
  if (!publicPath(page.pathname)) return null;
  const url = page.origin + page.pathname;
  if (url.length > 4096) return null;
  const market = Object.keys(markets).find(id => markets[id].hosts.some(host =>
    page.hostname === host || page.hostname.endsWith('.' + host))) ?? null;
  const selectors = markets[market];
  const dedicated = market === 'ozon' || market === 'avito';
  if (dedicated && !selectors.hosts.some(host => [host, 'www.' + host, 'm.' + host].includes(page.hostname))) return null;
  const restricted = [
    'form', 'input', 'textarea', 'select', 'option', 'button', 'script', 'style', 'noscript',
    '[contenteditable]', '[hidden]', '[inert]', '[aria-hidden="true"]', '[role="textbox"]',
    '[role="dialog"]', 'dialog', 'nav', 'footer', 'aside', '[data-private]', '[data-sensitive]',
    '[autocomplete]', '[class*="private" i]', '[class*="account" i]', '[class*="profile" i]',
    '[class*="contact" i]', '[class*="password" i]', '[class*="message" i]', '[class*="cart" i]',
    '[id*="private" i]', '[id*="account" i]', '[id*="profile" i]', '[id*="password" i]',
    '[id*="contact" i]', '[id*="message" i]', '[id*="cart" i]', '[role="form"]',
    'a[href^="mailto:"]', 'a[href^="tel:"]'
  ].join(',');
  function visible(node) {
    return node && !node.closest(restricted) && node.getClientRects().length &&
      node.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  }
  function content(root, range, limit = 500, exclude = '') {
    if (!root) return '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let text = '';
    while (text.length < limit && walker.nextNode()) {
      const node = walker.currentNode;
      if (range && !range.intersectsNode(node)) continue;
      if (!visible(node.parentElement) || (exclude && node.parentElement.closest(exclude))) continue;
      if (exclude) {
        let parent = node.parentElement;
        while (parent && parent !== root && !getComputedStyle(parent).textDecorationLine.includes('line-through'))
          parent = parent.parentElement;
        if (parent && getComputedStyle(parent).textDecorationLine.includes('line-through')) continue;
      }
      const start = range?.startContainer === node ? range.startOffset : 0;
      const end = range?.endContainer === node ? range.endOffset : node.length;
      const value = clean(node.data.slice(start, end), limit);
      if (value) text += (text ? ' ' : '') + value;
    }
    return clean(text, limit);
  }
  function first(root, selector) {
    if (!selector) return null;
    if (root.matches(selector) && visible(root)) return root;
    return Array.from(root.querySelectorAll(selector)).find(visible) ?? null;
  }
  const heading = content(first(document.body, 'h1'));
  const title = heading || clean(document.title) || page.hostname;
  const result = { version: 1, url, title, market, items: [] };
  if (!market) {
    const selection = window.getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
    if (!range && !includeText) return result;
    const root = range ? document.body : document.querySelector('article, main, [role="main"]') ?? document.body;
    const text = content(root, range, 4000).replace(/\S+@\S+\.\S+/g, '[email address]');
    if (text) result.text = text;
    return result;
  }

  const productPaths = {
    ozon: /^\/product\/[^/]+\/?$/i,
    wb: /^\/catalog\/\d+\/detail\.aspx$/i,
    aliexpress: /^\/item\/[^/]+\/?$/i,
    yandex: /^\/(?:product--[^/]+|card\/[^/]+)(?:\/\d+)?\/?$/i,
    dns: /^\/product\/[^/]+(?:\/[^/]+)?\/?$/i,
    citilink: /^\/product\/[^/]+\/?$/i,
    avito: /^\/[^/]+\/[^/]+\/[^/]+_\d+\/?$/i
  };
  function productUrl(link) {
    const target = URL.parse(link.href);
    if (!target || target.protocol !== 'https:' || target.username || target.password || target.port ||
        !selectors.hosts.some(host => target.hostname === host || target.hostname.endsWith('.' + host))) return null;
    if (!productPaths[market].test(target.pathname) || !publicPath(target.pathname)) return null;
    if (dedicated && !selectors.hosts.some(host => [host, 'www.' + host, 'm.' + host].includes(target.hostname))) return null;
    const href = target.origin + target.pathname;
    return href.length <= 4096 ? target : null;
  }
  function variantOf(target) {
    const keys = ['chrtid', 'color', 'colour', 'offerid', 'size', 'sku', 'sku_id', 'variant'];
    return keys.flatMap(key => {
      const values = target.searchParams.getAll(key);
      return values.length === 1 && /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,47}$/u.test(values[0])
        ? [key + '=' + values[0]] : [];
    }).join('&');
  }
  function collect(root, target, link) {
    const field = selector => content(first(root, selector));
    const itemTitle = link
      ? (dedicated && field('h2, h3, [itemprop="name"]')) || field(selectors.title)
        || field('h2, h3, [itemprop="name"]') || content(link)
        || (dedicated && clean(link.getAttribute('aria-label') || first(link, 'img')?.alt))
      : heading || field(selectors.title);
    if (!itemTitle || (dedicated && /@|https?:\/\/|(?:\d[\s()+-]*){10}|^(?:продавец|адрес|контакты|телефон)(?:[\s:]|$)/iu.test(itemTitle))) return;
    const item = { market, url: target.origin + target.pathname, title: itemTitle, price: null, currency: null };
    const sku = target.pathname.match(/(?:^|[/_-])([1-9]\d{0,31})(?:\.html|\/detail\.aspx)?\/?$/i);
    if (sku && market !== 'dns') item.sku = sku[1];
    if (dedicated) marketPrice(item, root, link);
    else genericPrice(item, root, link, itemTitle);
    for (const name of ['location', 'delivery', 'seller']) {
      const value = field(selectors[name]);
      if (value) item[name] = value;
    }
    if (market === 'avito') {
      const district = field('[data-marker*="district"], [itemprop="addressLocality"]') ||
        item.location?.match(/(?:^|,\s*)((?:р-н|район)\s+[^,]+|[^,]+ район)(?:,|$)/i)?.[1];
      if (district) item.district = district;
    }
    const condition = field('[itemprop="itemCondition"]');
    if (condition) item.condition = condition;
    const rating = field('[itemprop="ratingValue"], [class*="rating"]').match(/^[0-5](?:[.,]\d{1,2})?$/);
    if (rating && Number(rating[0].replace(',', '.')) <= 5) item.rating = Number(rating[0].replace(',', '.'));
    const reviews = field('[itemprop="reviewCount"], [class*="review-count"]').match(/^(\d[\d ]*)(?:\s*(?:отзыв\w*|reviews?))?$/iu);
    if (reviews && Number.isSafeInteger(Number(reviews[1].replaceAll(' ', '')))) {
      item.reviews = Number(reviews[1].replaceAll(' ', ''));
    }
    const variant = variantOf(target);
    if (variant) item.variant = variant;
    if (selectors.variants) {
      const chosen = Array.from(root.querySelectorAll(selectors.variants)).find(node =>
        node.matches('[aria-pressed="true"], [aria-selected="true"], .selected, .active') &&
        !node.parentElement?.closest(restricted) && node.checkVisibility());
      const selected = clean(chosen?.innerText);
      if (selected) item.variant = clean([variant, selected].filter(Boolean).join(' · '));
    }
    return item;
  }
  function genericPrice(item, root, link, itemTitle) {
    const price = first(root, link ? selectors.price : selectors.productPrice ?? selectors.price)
      ?? first(root, '[itemprop="price"], [data-price], [class*="price-current"]');
    const fallback = link ? content(root, null, 1600) : '';
    const priceText = content(price) || fallback.replace(itemTitle, '');
    const match = priceText.match(/(?:([€$₽]|USD|EUR|RUB|BYN|руб\.?)\s*(\d[\d,. ]*)|(\d[\d,. ]*)\s*([€$₽]|USD|EUR|RUB|BYN|руб\.?))/i);
    if (match) {
      const amount = (match[2] ?? match[3]).trim();
      // Only spaces between thousands groups belong to a price.
      const groups = amount.match(/(?:^| )(\d{1,3}(?: \d{3})+|\d+)([,.]\d{1,2})?$/);
      const raw = amount.includes(' ') ? groups?.[0].trim().replaceAll(' ', '') ?? '' : amount;
      const number = raw.replace(/[,.](?=\d{3}(?:[,.]|$))/g, '').replace(',', '.');
      const unit = (match[1] ?? match[4]).toUpperCase();
      if (/^\d+(?:\.\d{1,2})?$/.test(number) && Number.isFinite(Number(number))) {
        item.price = Number(number);
        item.currency = ({ '₽': 'RUB', 'РУБ': 'RUB', 'РУБ.': 'RUB', '$': 'USD', '€': 'EUR' })[unit] ?? unit;
      }
      const context = price?.parentElement === document.body ? priceText : content(price?.parentElement) || priceText;
      const condition = context.match(/с банками|(?:с|по)\s+(?:(?:ozon|wb|яндекс)\s+)?(?:карт[еой]+|кошельк[оу]м?|пэй)(?:\s+(?:ozon|wb|яндекса?))?/i);
      if (condition) item.priceCondition = condition[0];
    }
  }
  function marketPrice(item, root, link) {
    const skip = 'del, s, strike, [class*="old-price" i], [class*="oldPrice" i], [data-marker*="old-price"], ' +
      '[class*="delivery" i], [class*="installment" i], [data-marker*="delivery"], [data-widget="webDelivery"], ' +
      '[data-widget*="recommend" i], [data-widget*="similar" i], [data-marker*="similar" i]';
    const price = first(root, selectors.price + ', [itemprop="price"], [data-price], [class*="price-current"]');
    let scope = first(root, market === 'ozon' ? '[data-widget="webPrice"]' : selectors.price);
    if (!scope && price) {
      const parent = price.parentElement;
      scope = link && parent === root ? root : parent !== document.body && root.contains(parent) &&
        !parent.querySelector('a[href], article, [data-marker="item"]') ? parent : price;
    }
    if (!scope && link) scope = root;
    if (!scope && !link) {
      const next = first(root, 'h1')?.nextElementSibling;
      if (next && !next.querySelector('a[href], article, [data-marker="item"]')) scope = next;
    }
    const listing = scope?.closest('article, [data-index], [data-marker="item"]');
    if (!scope || (!link && listing && !listing.contains(first(root, 'h1')))) return;
    const value = content(scope, null, 1600, skip).replace(item.title, '');
    const amounts = [...value.matchAll(/(?:([€$₽]|USD|EUR|RUB|BYN|руб\.?)\s*(\d+(?:[., ]\d{3})*(?:[.,]\d{1,2})?)|(\d+(?:[., ]\d{3})*(?:[.,]\d{1,2})?)\s*([€$₽]|USD|EUR|RUB|BYN|руб\.?))/gi)];
    const prefixes = /(?:с банками|с (?:ozon |озон )?картой|без (?:ozon |озон )?карты|по промокоду|по акции|с купоном|обычная цена)\s*:?\s*$/i;
    const prefixLabels = prefixes.test(value.slice(0, amounts[0]?.index));
    const prices = new Map();
    for (const [index, match] of amounts.entries()) {
      const previous = amounts[index - 1];
      const before = value.slice(previous ? previous.index + previous[0].length : 0, match.index);
      const after = value.slice(match.index + match[0].length, amounts[index + 1]?.index);
      if (/доставка|рассрочк|кредит|плат[её]ж|ежемесячно|скидка\s*$/i.test(before) ||
          /^\s*(?:\/\s*мес|в месяц|за месяц|×|\s*х\s*\d)/i.test(after)) continue;
      const raw = (match[2] ?? match[3]).replaceAll(' ', '').replace(/[,.](?=\d{3}(?:[,.]|$))/g, '').replace(',', '.');
      if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || Number(raw) > 1e12) continue;
      const unit = (match[1] ?? match[4]).toUpperCase();
      const currency = ({ '₽': 'RUB', 'РУБ': 'RUB', 'РУБ.': 'RUB', '$': 'USD', '€': 'EUR' })[unit] ?? unit;
      const context = prefixLabels ? before : (index === 0 ? before : '') + ' ' + after;
      const condition = context.match(/с банками|(?:с|по)\s+(?:(?:ozon|озон|wb|яндекс)\s+)?(?:карт[еой]+|кошельк[оу]м?|пэй)(?:\s+(?:ozon|озон|wb|яндекса?))?/i)?.[0];
      const promo = context.match(/(?:по|с)\s+промокод[уом]+|по акции|с купоном/i)?.[0];
      const regular = /без (?:ozon |озон )?карт|обычная цена/i.test(context);
      const kind = condition ? 'cardPrice' : promo ? 'promoPrice' : regular ? 'regularPrice' : 'standard';
      const entry = { price: Number(raw), currency, condition: condition || promo };
      // A visible discount can disambiguate two adjacent prices even when the old price uses a CSS overlay.
      const discount = after.match(/^\s*[−–-]\s*(\d{1,2})\s*%/);
      const previousPrice = prices.get('standard');
      if (market === 'ozon' && kind === 'standard' && index === 1 && discount &&
          previousPrice?.currency === currency && previousPrice.price < entry.price &&
          Math.abs(100 * (1 - previousPrice.price / entry.price) - Number(discount[1])) < 1) continue;
      if (prices.has(kind) && prices.get(kind)?.price !== entry.price) prices.set(kind, null);
      else prices.set(kind, entry);
    }
    const chosen = prices.get('regularPrice') ?? prices.get('standard') ??
      (prices.has('standard') ? null : prices.get('promoPrice') ?? prices.get('cardPrice'));
    if (!chosen) return;
    item.price = chosen.price;
    item.currency = chosen.currency;
    if (chosen.condition) item.priceCondition = chosen.condition;
    for (const [kind, entry] of prices) {
      if (kind !== 'standard' && entry?.currency === item.currency) item[kind] = entry.price;
    }
    if (prices.size > 1 && !chosen.condition) item.regularPrice = item.price;
  }
  function readMarket() {
    const diagnostics = { detected: 0, extracted: 0, duplicates: 0, rejected: 0, missingPrice: 0, hasMore: false };
    result.diagnostics = diagnostics;
    result.filters = {};
    const challenge = /captcha|подтвердите, что вы не робот|проверка безопасности|проверка браузера|доступ (?:ограничен|запрещ[её]н)|access denied|verify you are human|проверяем, что вы не робот|слишком много запросов|too many requests/i;
    if (challenge.test(title + ' ' + clean(document.body?.innerText, 800)) ||
        document.querySelector('iframe[src*="captcha"], [id*="captcha" i], [class*="captcha" i] img')) {
      result.blocked = true;
      return result;
    }
    const query = page.searchParams.getAll(market === 'ozon' ? 'text' : 'q');
    if (query.length === 1 && clean(query[0]) && !/[\x00-\x1f\x7f�]/.test(query[0])) result.query = clean(query[0], 300);
    const filters = market === 'ozon'
      ? ['price', 'brand', 'category', 'sorting', 'page', 'currency', 'delivery', 'rating', 'discount', 'is_prepay', 'is_premium', 'is_ozon', 'is_new', 'is_discount']
      : ['p', 's', 'priceMin', 'priceMax', 'radius', 'delivery', 'owner', 'condition', 'categoryId', 'locationId', 'withImages'];
    for (const key of filters) {
      const values = page.searchParams.getAll(key);
      if (values.length === 1 && /^[\p{L}\p{N} ._,:\-]{1,100}$/u.test(values[0]) && values[0].trim()) {
        result.filters[key] = values[0].trim();
      }
    }
    const seen = new Set();
    const start = Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
    function accept(item) {
      diagnostics.detected++;
      if (!item?.sku) { diagnostics.rejected++; return; }
      const key = JSON.stringify([item.sku, item.variant, item.seller, item.price, item.currency, item.priceCondition]);
      if (seen.has(key)) { diagnostics.duplicates++; return; }
      seen.add(key);
      if (seen.size <= start) return;
      if (result.items.length === 40) { diagnostics.hasMore = true; return; }
      result.items.push(item);
      diagnostics.extracted++;
      if (item.price === null) diagnostics.missingPrice++;
    }
    if (productPaths[market].test(page.pathname)) {
      const root = first(document.body, 'h1')?.closest('[itemtype$="/Product"]') ?? document.body;
      accept(collect(root, page));
      return result;
    }
    const links = new Map();
    const selector = market === 'ozon' ? selectors.link :
      document.querySelector('[data-marker="item"]') ? '[data-marker="item"] a[href]' : 'a[href]';
    for (const link of document.querySelectorAll(selector)) {
      if (!visible(link)) continue;
      const target = productUrl(link);
      if (!target) continue;
      links.set(link, target);
    }
    const roots = new Set();
    for (const [link, target] of links) {
      const boundary = link.closest(selectors.card + ', article, li, [itemtype$="/Product"], [data-index]');
      let root = link;
      for (let depth = 0; depth < 5 && root !== boundary; depth++) {
        const parent = root.parentElement;
        if (!parent || parent.matches('main, body, section, [role="main"]')) break;
        if (Array.from(parent.querySelectorAll(selector)).some(other => links.has(other) &&
            (links.get(other).pathname !== target.pathname || variantOf(links.get(other)) !== variantOf(target)))) break;
        if (parent.querySelector('article, li, [data-index], [data-marker="item"]') && parent !== boundary) break;
        if (parent.querySelectorAll('h2, h3, [data-marker="item"]').length > 1) break;
        root = parent;
      }
      if (roots.has(root)) continue;
      roots.add(root);
      accept(collect(root, target, link));
    }
    return result;
  }
  if (dedicated) return readMarket();
  if (productPaths[market].test(page.pathname)) {
    const root = first(document.body, 'h1')?.closest('[itemtype$="/Product"]') ?? document.body;
    const item = collect(root, page);
    if (item) result.items.push(item);
  } else {
    const seen = new Set();
    for (const link of document.querySelectorAll(selectors.link)) {
      if (!visible(link)) continue;
      const target = productUrl(link);
      if (!target) continue;
      const root = link.closest(selectors.card) ?? link.closest('article, li') ?? link;
      const item = collect(root, target, link);
      if (!item) continue;
      const key = JSON.stringify([item.url, item.variant, item.seller, item.price, item.currency, item.priceCondition]);
      if (seen.has(key)) continue;
      seen.add(key);
      result.items.push(item);
      if (result.items.length === 40) break;
    }
  }
  return result;
}
