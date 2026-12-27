import { marketOf, markets } from './markets/index.mjs'

// Runs in the page with fixed selectors. Only collect visible text and public product metadata.
function snapshot({ selectors, search, limit }) {
  const clean = value => value?.replace(/\s+/g, ' ').trim().slice(0, 500) || null
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible'
  const elements = (root, selector) => selector ? Array.from(root.querySelectorAll(selector)).filter(visible) : []
  const value = (root, selector) => clean(elements(root, selector)[0]?.innerText)
  const collect = (root, link) => {
    const field = (name, fallback) => value(root, selectors[name]) ?? value(root, fallback)
    const scoped = root !== document.body
    const specSelectors = scoped ? [selectors.specs, 'dl', 'table tr'] : [selectors.specs]
    const specs = elements(root, specSelectors.filter(Boolean).join(','))
      .flatMap(row => {
        const pairs = row.querySelectorAll('dt')
        if (pairs.length) return Array.from(pairs, key => [clean(key.innerText), clean(key.nextElementSibling?.innerText)])
        const cells = row.querySelectorAll('th, td, :scope > div, :scope > span')
        return cells.length === 2 ? [[clean(cells[0].innerText), clean(cells[1].innerText)]] : []
      }).filter(pair => pair.every(Boolean)).slice(0, 40)
    const text = scoped ? root.innerText.slice(0, 5000) : ''
    const priceSelector = link ? selectors.price : selectors.productPrice ?? selectors.price
    const price = elements(root, priceSelector)[0] ?? elements(root, '[itemprop="price"], [data-price], [class*="price-current"]')[0]
    const priceParent = price?.parentElement
    const priceContext = priceParent && priceParent !== document.body && priceParent.innerText.length <= 180
      ? priceParent.innerText : price?.innerText
    return {
      url: link?.href ?? location.href,
      title: link
        ? field('title', 'h1, h2, h3, [itemprop="name"]') ?? clean(link.title)
          ?? clean(link.innerText.split('\n').find(line => line.trim() && !/^[\d\s,.%-]+(?:₽|руб\.?|\$|€|RUB|USD|EUR)?$/i.test(line.trim())))
        : value(root, 'h1') ?? clean(document.querySelector('meta[property="og:title"]')?.content),
      price: clean(price?.innerText),
      priceContext: clean(priceContext),
      rating: field('rating', '[itemprop="ratingValue"], [class*="rating"]'),
      reviews: field('reviews', '[itemprop="reviewCount"], [class*="review-count"]'),
      seller: field('seller', '[itemprop="seller"]'),
      location: field('location', '[itemprop="address"]'),
      delivery: field('delivery', '[class*="delivery"]'),
      availability: field('availability', '[itemprop="availability"], [class*="availability"]'),
      condition: scoped ? field('condition', '[itemprop="itemCondition"]') : null,
      variants: elements(root, selectors.variants).map(node => clean(node.innerText) ?? clean(node.title)).filter(Boolean).slice(0, 20),
      specs,
      text
    }
  }
  const heading = value(document, 'h1')
  const body = document.body?.innerText.slice(0, 4000) ?? ''
  const challenge = elements(document, 'iframe[src*="captcha"], [id*="captcha"], [class*="captcha"] img').length > 0
  const scripts = Array.from(document.querySelectorAll('script[type="application/ld+json"]'))
    .slice(0, 20).map(node => node.textContent).filter(text => text.length <= 1000000)
  const rows = []
  if (search) {
    const seen = new Set()
    for (const link of elements(document, selectors.link)) {
      if (seen.has(link.href)) continue
      let card = link.closest(selectors.card) ?? link.closest('article, li')
      if (!card) {
        card = link
        for (let depth = 0; depth < 5 && card.parentElement; depth++) {
          const parent = card.parentElement
          if (parent.innerText.length > 1600 || Array.from(parent.querySelectorAll(selectors.link)).some(a => a.href !== link.href)) break
          card = parent
        }
      }
      const row = collect(card, link)
      if (!row.title) continue
      rows.push(row)
      seen.add(link.href)
      if (rows.length >= limit * 2) break
    }
  } else {
    const headingNode = elements(document, 'h1')[0]
    const root = headingNode?.closest('[itemtype$="/Product"]') ?? document.body
    const row = collect(root)
    // Generic shops often repeat the exact product heading in a compact purchase bar.
    // Only trust an adjacent, standalone price. The rest of the page can contain unrelated offers.
    if (!selectors.link && heading) {
      const lines = body.split('\n').map(clean).filter(Boolean)
      const index = lines.indexOf(heading)
      if (index !== -1) {
        const nearby = lines.slice(index + 1, index + 4)
        const unavailable = nearby.find(line => /^(?:ожидается|нет в наличии|продано|уведомить о поступлении)$/i.test(line))
        if (unavailable) row.availability = unavailable
        const adjacent = nearby[0]
        if (!row.price && !unavailable && /^\d[\d ]*(?:[.,]\d{1,2})? *(?:₽|руб\.?)(?:\/шт\.?)?$/i.test(adjacent)) {
          row.price = adjacent
        }
      }
    }
    rows.push(row)
  }
  return { url: location.href, title: heading ?? clean(document.title), body, challenge, scripts, rows }
}

const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 500) || null : null

function products(scripts) {
  const found = []
  function visit(node, depth = 0) {
    if (!node || depth > 8 || found.length >= 200) return
    if (Array.isArray(node)) {
      for (const child of node) visit(child, depth + 1)
      return
    }
    if ([node['@type']].flat().includes('Product')) found.push(node)
    for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) visit(node[key], depth + 1)
  }
  for (const script of scripts) {
    try {
      visit(JSON.parse(script))
    } catch {
      // Other metadata blocks may still be valid.
    }
  }
  return found
}

function productUrl(value, base, market) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value, base)
    if (url.protocol !== 'https:' || url.port || url.username || url.password || marketOf(url) !== market) return null
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}

const unit = /₽|руб\.?|RUB|USD|\$|EUR|€|CNY|¥|BYN|KZT|₸/i
const amount = /\d+(?:[,. ]\d+)*/
// Remove the whole negative amount so a grouped discount cannot yield a positive suffix.
const discount = new RegExp('(?:^|[\\s:(])[-−–—] *(?:' + unit.source + ' *' + amount.source +
  '|' + amount.source + ' *(?:' + unit.source + '))', 'gi')
const priced = new RegExp(
  '(?:(' + unit.source + ')\\s*(' + amount.source + ')|(?<![\\d.,-])(' + amount.source + ')\\s*(' + unit.source + '))', 'i'
)

function currency(value) {
  const code = value.toUpperCase()
  if (code === '¥') return null
  return ({ '₽': 'RUB', 'РУБ': 'RUB', 'РУБ.': 'RUB', '$': 'USD', '€': 'EUR', '₸': 'KZT' })[code] ?? code
}

function parseAmount(value) {
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value)) return Number(value.replaceAll(',', ''))
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)) return Number(value.replaceAll('.', '').replace(',', '.'))
  if (/^(?:\d+|\d{1,3}(?: \d{3})+)(?:[,.]\d{1,2})?$/.test(value)) {
    return Number(value.replaceAll(' ', '').replace(',', '.'))
  }
  return null
}

function money(row, offer) {
  for (const source of [row.price, row.priceContext, row.text]) {
    const match = source?.replace(/[^\S\n\r]+/g, ' ').replace(discount, '\n').match(priced)
    if (!match) continue
    const price = parseAmount(match[2] ?? match[3])
    if (price !== null && Number.isFinite(price)) return { price, currency: currency(match[1] ?? match[4]), source }
  }
  const raw = offer.price ?? offer.lowPrice
  const number = typeof raw === 'number' || (typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim())) ? Number(raw) : NaN
  const code = clean(offer.priceCurrency)?.toUpperCase()
  return { price: Number.isFinite(number) && number >= 0 ? number : null, currency: /^[A-Z]{3}$/.test(code) ? code : null }
}

function listing(row, product, market) {
  const offer = [product?.offers].flat()[0] ?? {}
  const text = row.text ?? ''
  const { price, currency: unit, source } = money(row, offer)
  const ratingText = row.rating ?? text.match(/(?:рейтинг|rating|★)\s*[: ]?\s*([0-5](?:[,.]\d{1,2})?)/i)?.[1] ?? ''
  const rating = Number(ratingText.match(/(?:^|\s)([0-5](?:[,.]\d{1,2})?)(?!\d)/)?.[1].replace(',', '.') ?? product?.aggregateRating?.ratingValue ?? NaN)
  const count = (row.reviews ?? text).match(/(\d[\d ]*)\s*(?:отзыв|review)/i)?.[1] ?? product?.aggregateRating?.reviewCount
  const specs = row.specs?.length ? row.specs : [product?.additionalProperty].flat().map(pair => [clean(pair?.name), clean(String(pair?.value ?? ''))]).filter(pair => pair.every(Boolean))
  const condition = row.condition ?? specs.find(([key]) => /^состояние(?: товара)?$/i.test(key))?.[1]
    ?? clean(offer.itemCondition)?.split('/').pop()
    ?? text.match(/(?:^|\n)(?:Состояние:\s*)?(Новый|Новая|Новое|Б\/у|Восстановленный)(?=\s*(?:\n|$))/i)?.[1]
  const priceText = source ? row.priceContext ?? (text.length <= 180 ? text : source) : ''
  return {
    market, url: row.url, title: row.title ?? clean(product?.name),
    price, currency: unit,
    priceCondition: priceText.match(/(?:с|по)\s+(?:(?:ozon|wb|яндекс)\s+)?(?:карт[еой]+|кошельк[оу]м?|пэй)(?:\s+(?:ozon|wb|яндекса?))?/i)?.[0] ?? null,
    condition: condition ?? null,
    rating: rating >= 0 && rating <= 5 ? rating : null,
    reviews: count != null && /^\d+$/.test(String(count).replace(/\s/g, '')) ? Number(String(count).replace(/\s/g, '')) : null,
    variants: row.variants?.length ? row.variants : null,
    specifications: specs.length ? Object.fromEntries(specs.slice(0, 40)) : null,
    delivery: row.delivery ?? text.match(/(?:Доставка|Самовывоз)[^\n]{0,100}/i)?.[0] ?? null,
    seller: row.seller ?? clean(offer.seller?.name),
    location: row.location ?? clean(offer.availableAtOrFrom?.address?.addressLocality),
    availability: row.availability ?? text.match(/(?:В наличии|Нет в наличии|Под заказ|Распродано|Нет на складе)/i)?.[0] ?? clean(offer.availability)?.split('/').pop() ?? null
  }
}

export function extractSnapshot(page, { search = false, limit = 10, status = 200 } = {}) {
  const { url, title, body, challenge, rows, scripts } = page
  const market = marketOf(url)
  const error = (code, message) => ({ ok: false, error: { code, message, url } })
  if (status === 429) return error('MANUAL_REQUIRED', 'HTTP 429. The site is limiting requests. Wait before trying again.')
  if ([401, 403].includes(status)) return error('MANUAL_REQUIRED', 'HTTP ' + status + '. Check the access restriction in Edge before using read.')
  if (challenge || /captcha|подтвердите, что вы не робот|проверка безопасности|проверка браузера|доступ ограничен|access denied|verify you are human|проверяем, что вы не робот/i.test(title + '\n' + body.slice(0, 800))) {
    return error('MANUAL_REQUIRED', 'The page shows a verification or access restriction. Check Edge, then use read.')
  }
  if (status >= 400) return error('HTTP_ERROR', 'The site returned HTTP ' + status)
  const metadata = products(scripts)
  const byUrl = new Map()
  for (const product of metadata) {
    const link = productUrl(product.url ?? product.offers?.url, url, market)
    if (link) byUrl.set(link, product)
  }
  if (!search) {
    const row = rows[0] ?? { url }
    const product = byUrl.get(url) ?? (metadata.length === 1 ? metadata[0] : null)
    const data = listing({ ...row, title: row.title ?? clean(product?.name) ?? title }, product, market)
    if (!market) data.text = body.slice(0, 4000)
    return { ok: true, data }
  }
  const items = []
  const seen = new Set()
  for (const row of [...rows, ...Array.from(byUrl.keys(), url => ({ url }))]) {
    const link = productUrl(row.url, url, market)
    if (!link || seen.has(link)) continue
    if (market === 'citilink' && /\/product\/[^/]+\/.+/.test(new URL(link).pathname)) continue
    const item = listing({ ...row, url: link }, byUrl.get(link), market)
    if (!item.title) continue
    items.push(item)
    seen.add(link)
    if (items.length >= limit) break
  }
  if (!items.length && !/ничего не найдено|ничего не нашли|не нашли товаров|нет результатов|товары не найдены|no results/i.test(body)) {
    return error('EXTRACTION_FAILED', 'No recognisable listings or explicit empty-results message.')
  }
  return { ok: true, data: { market, url, title, items } }
}

export async function extract(page, options) {
  const { search: _search, hosts: _hosts, ...selectors } = markets[marketOf(page.url())] ?? {}
  const data = await page.evaluate(snapshot, { selectors, search: options.search, limit: options.limit })
  return extractSnapshot(data, options)
}
