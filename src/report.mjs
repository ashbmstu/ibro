const style = `
  :root { color: #173636; background: #fbfcfa; font: 14px/1.4 system-ui, sans-serif }
  body { margin: 0; overflow-wrap: anywhere }
  main { max-width: 96rem; margin: auto; padding: clamp(1rem, 2vw, 2rem) }
  header { display: flex; flex-wrap: wrap; align-items: baseline; gap: .3rem 1rem; margin-bottom: 1rem }
  h1, p, ul { margin: 0 }
  h1 { font-size: 1.6rem; line-height: 1.2; letter-spacing: -.03em }
  .summary { margin-left: auto; font-weight: 600 }
  a { color: #00675e; text-underline-offset: .2em }
  a:hover, summary:hover { color: #003f39 }
  a:focus-visible, summary:focus-visible { outline: 2px solid #b85305; outline-offset: 2px }
  .meta, time, summary, .status, .filters { color: #4b6463; font-size: .9rem }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums }
  th, td { text-align: left; vertical-align: top; padding: .55rem .65rem; border-bottom: 1px solid #d5e1de }
  thead { background: #e3efeb; border-top: 2px solid #1c5754; font-size: .9rem }
  th:first-child { width: 14% }
  th:last-child { width: 20% }
  th.money { width: 10% }
  th.total { width: 12% }
  tbody tr:hover { background: #f0f7f4 }
  tbody th[scope="rowgroup"] { background: #eaf3f0; width: auto }
  tbody th p { font-weight: 400 }
  .group th { grid-column: 1 / -1 }
  .money { text-align: right }
  .total { color: #00594f; font-weight: 700 }
  td.total { font-size: 1.1rem; line-height: 1.28 }
  .mobile { display: none }
  .budget { font-weight: 600; color: #00675e }
  .warning { color: #89430c }
  ul { padding-left: 1.1rem }
  .status ul { padding: 0; list-style: none }
  summary { cursor: pointer; width: fit-content; font-weight: 550; padding-top: .15rem }
  details[open] summary { margin-bottom: .4rem }
  .excluded { margin-top: 1rem }
  .excluded li { padding: .5rem 0; border-bottom: 1px solid #d5e1de }
  @media screen and (max-width: 54rem) {
    .summary { margin-left: 0 }
    table, tbody { display: block }
    thead { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden }
    tbody { border-top: 2px solid #1c5754 }
    tbody tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .25rem .5rem;
      padding: .7rem 0; border-bottom: 1px solid #b8cfca }
    td { padding: 0; border: 0; grid-column: 1 / -1 }
    .market p, .status li { display: inline }
    .market p::before, .status li + li::before { content: ' · ' }
    .money { grid-column: auto; text-align: left; margin: .25rem 0 }
    .mobile { display: block; font-size: .85rem; font-weight: 500; color: #4b6463; margin-bottom: .12rem }
    summary { padding: .25rem 0 }
  }
  @media print { :root { background: white } tr { break-inside: avoid } }
`

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const number = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
const budgetLabels = { within: 'Within budget', over: 'Over budget', uncertain: 'Budget fit unconfirmed' }
const markets = { ozon: 'Ozon', wb: 'Wildberries', avito: 'Avito', aliexpress: 'AliExpress', yandex: 'Yandex Market', dns: 'DNS', citilink: 'Citilink',
  amazon: 'Amazon', ebay: 'eBay', walmart: 'Walmart', etsy: 'Etsy', target: 'Target', bestbuy: 'Best Buy',
  alibaba: 'Alibaba', temu: 'Temu', shein: 'SHEIN', flipkart: 'Flipkart', rakuten: 'Rakuten',
  mercadolibre: 'Mercado Libre', shopee: 'Shopee' }

function amount(value, unit) {
  if (!Number.isFinite(value) || value < 0) return 'Unknown'
  return number.format(value) + (unit ? ' ' + escape(unit) : '')
}

function link(item) {
  const title = escape(item.title || 'Untitled listing')
  const url = URL.parse(item.url)
  if (url?.protocol !== 'https:' || url.username || url.password || url.port) return title
  return `<a href="${escape(url.href)}" rel="noreferrer">${title}</a>`
}

function observation(item) {
  const seen = Date.parse(item.lastSeen ?? item.observedAt)
  if (!Number.isFinite(seen)) return ''
  return `<time datetime="${new Date(seen).toISOString()}">Seen ${date.format(seen)} UTC</time>`
}

function details(item) {
  const info = [item.location, item.district, item.itemCondition ?? item.condition, item.variant,
    item.selectionKey !== item.variant && item.selectionKey].filter(Boolean)
  const costs = []
  if (item.extraCost !== undefined) costs.push('Other costs ' + amount(item.extraCost, item.currency))
  if (item.kind === 'bundle' && item.bundleValue > 0) {
    costs.push('Bundle credit ' + amount(item.bundleValue, item.currency))
    costs.push('Effective cost ' + amount(item.effectiveCost, item.currency))
  }
  const content = [
    info.length && `<p>${info.map(escape).join(' · ')}</p>`,
    item.delivery && `<p>${escape(item.delivery)}</p>`,
    costs.length && `<p>${costs.join(' · ')}</p>`,
    observation(item),
    evidence(item.reasons)
  ].filter(Boolean).join('')
  return content ? `<details class="meta"><summary>Details</summary>${content}</details>` : ''
}

function evidence(values, warning = false) {
  if (!values?.length) return ''
  const entries = values.map(value => `<li>${escape(value)}</li>`).join('')
  return `<ul aria-label="${warning ? 'Warnings' : 'Listing details'}"${warning ? ' class="warning"' : ''}>${entries}</ul>`
}

function listing(item, query) {
  const market = Object.hasOwn(markets, item.market) ? markets[item.market] : item.market
  const budget = Object.hasOwn(budgetLabels, item.budget) ? budgetLabels[item.budget] : ''
  const warnings = (item.warnings ?? []).filter(value => value !== budget)
  const cost = (label, value, total = false, extra = '') =>
    `<td class="money${total ? ' total' : ''}"><span class="mobile" aria-hidden="true">${label}</span>${amount(value, item.currency)}${extra}</td>`
  const prices = [['Regular', item.regularPrice], ['Card', item.cardPrice], ['Promo', item.promoPrice]]
    .filter(([, value]) => Number.isFinite(value))
    .map(([label, value]) => `<p class="meta">${label} ${amount(value, item.currency)}</p>`).join('')
  const info = [item.location, item.district, item.condition, item.variant,
    item.searchQuery !== query && item.searchQuery].filter(Boolean)
  const description = query ? `<p class="meta">${info.map(escape).join(' · ')}</p>${observation(item)}` : details(item)
  return `<tr>
    <td class="market"><strong>${escape(market || 'Marketplace')}</strong>${item.seller ? `<p class="meta">${escape(item.seller)}</p>` : ''}</td>
    <td>${link(item)}${description}</td>
    ${cost('Price', item.price, false, prices)}
    ${cost('Delivery', item.deliveryCost)}
    ${cost('Known total', item.knownCost, true, query && item.extraCost != null
      ? `<p class="meta">Other costs ${amount(item.extraCost, item.currency)}</p>` : '')}
    <td class="status">${budget ? `<p class="budget${item.budget === 'within' ? '' : ' warning'}">${budget}</p>` : ''}${evidence(warnings, true)}</td>
  </tr>`
}

function group({ query, markets: counts, exclusions, offers, matched, missingPrices, excluded, coverage: evidence }) {
  const coverage = Object.entries(counts).map(([market, values]) =>
    `${escape(markets[market] ?? market)} ${values.matched} matched, ${values.excluded} excluded, ${values.missingPrices} unpriced, ${values.missingDelivery} with unknown delivery cost`)
  const reasons = Object.entries(exclusions).map(([reason, count]) => `${escape(reason)} (${count})`)
  const checks = Object.entries(evidence ?? {}).map(([market, capture]) =>
    escape(markets[market] ?? market) + (capture ? ' · ' + escape(capture.timestamp) +
      (capture.hasMore ? ' · partial' : '') : ' · no recent search capture'))
  return `<tbody><tr class="group"><th scope="rowgroup" colspan="6">
    ${escape(query)} · ${offers.length} shown · ${matched} matched · ${missingPrices} without prices · ${excluded} excluded
    <p class="meta">${coverage.join(' · ')}</p>
    ${checks.length ? `<p class="meta">${checks.join(' · ')}</p>` : ''}
    ${reasons.length ? `<p class="meta">${reasons.join(' · ')}</p>` : ''}
  </th></tr>${offers.map(item => listing(item, query)).join('')}</tbody>`
}

export function renderReport({ collection, criteria = {}, items = [], excluded = [], summary = {}, results }) {
  const heading = collection?.name || collection || criteria.query || 'Shopping shortlist'
  const filters = [
    criteria.query && criteria.query !== heading && escape(criteria.query),
    criteria.minRamGb && 'At least ' + escape(criteria.minRamGb) + ' GB RAM',
    criteria.maxPrice != null && 'Budget ' + amount(criteria.maxPrice, criteria.currency),
    criteria.maxPrice == null && escape(criteria.currency),
    criteria.condition && escape(criteria.condition),
    criteria.city && escape(criteria.city) + (criteria.allowDelivery === false ? ' only' : '')
  ].filter(Boolean)
  const matches = summary.matched ?? items.length
  const exclusions = excluded.map(item => `<li>${link(item)}
    <p class="meta">${escape(markets[item.market] ?? item.market)} · ${amount(item.price, item.currency)} · ${escape(item.reason)}</p>
    ${observation(item)}</li>`).join('')
  return `<!doctype html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <meta name="referrer" content="no-referrer">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(heading)} · Shopping comparison</title>
  <style>${style}</style>
</head>
<body><main>
  <header>
    <h1>${escape(heading)}</h1>
    ${filters.length ? `<p class="filters">${filters.join(' · ')}</p>` : ''}
    <p class="summary">${results ? results.length + ' queries' :
      `${items.length} shown · ${escape(matches)} matched · ${excluded.length} excluded`}</p>
  </header>
  ${results?.length || items.length ? `<table aria-label="Shopping comparison">
    <thead><tr>
      <th scope="col">Market / seller</th>
      <th scope="col">Listing</th>
      <th scope="col" class="money">Price</th>
      <th scope="col" class="money">Delivery</th>
      <th scope="col" class="money total">Known total</th>
      <th scope="col">Budget / warnings</th>
    </tr></thead>
    ${results ? results.map(group).join('') : `<tbody>${items.map(item => listing(item)).join('')}</tbody>`}
  </table>` : '<p>No listings matched these criteria.</p>'}
  ${excluded.length ? `<details class="excluded"><summary>Excluded listings (${excluded.length})</summary><ul>${exclusions}</ul></details>` : ''}
</main></body>
</html>`
}
