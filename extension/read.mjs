// Chrome serialises this function into the active tab's isolated world.
export function readPage({ markets, includeText = false }) {
  const clean = (value, limit = 500) => value?.replace(/\s+/gu, ' ').trim().slice(0, limit) || '';
  const page = new URL(location.href);
  if (page.protocol !== 'https:' || page.username || page.password || page.port) return null;
  if (/(?:^|\/)(?:private|account|profile|settings|login|signin|sign-in|auth|checkout|cart|orders|messages|inbox|mail|password|reset|billing|admin|personal|cabinet|my)(?:\/|$)/i.test(page.pathname)) return null;
  const url = page.origin + page.pathname;
  if (url.length > 4096) return null;
  const market = Object.keys(markets).find(id => markets[id].hosts.some(host =>
    page.hostname === host || page.hostname.endsWith('.' + host))) ?? null;
  const selectors = markets[market];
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
  function content(root, range, limit = 500) {
    if (!root) return '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let text = '';
    while (text.length < limit && walker.nextNode()) {
      const node = walker.currentNode;
      if (range && !range.intersectsNode(node)) continue;
      if (!visible(node.parentElement)) continue;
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
    if (!productPaths[market].test(target.pathname)) return null;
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
      ? field(selectors.title) || field('h2, h3, [itemprop="name"]') || content(link)
      : heading || field(selectors.title);
    if (!itemTitle) return;
    const item = { market, url: target.origin + target.pathname, title: itemTitle, price: null, currency: null };
    const sku = target.pathname.match(/(?:^|[/_-])([1-9]\d{0,31})(?:\.html|\/detail\.aspx)?\/?$/i);
    if (sku && market !== 'dns') item.sku = sku[1];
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
    for (const name of ['location', 'delivery', 'seller']) {
      const value = field(selectors[name]);
      if (value) item[name] = value;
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
