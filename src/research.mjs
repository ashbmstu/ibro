import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { rank } from './rank.mjs'
import { renderReport } from './report.mjs'

function offer(item) {
  const { market, title, url, seller, location, district, condition, variant, searchQuery, lastSeen,
    currency, price, regularPrice, cardPrice, promoPrice, priceCondition, deliveryCost, extraCost,
    knownCost, budget, warnings } = item
  return { market, title, url, seller, location, district, condition, variant, searchQuery, lastSeen,
    currency, price, regularPrice, cardPrice, promoPrice, priceCondition, deliveryCost, extraCost,
    knownCost, budget, warnings }
}

function savedName(collection, query) {
  const name = collection + ' - ' + query
  if (name.length <= 80 && /^[\p{L}\p{N} ._-]+$/u.test(name)) return name
  const suffix = createHash('sha256').update(JSON.stringify([collection, query])).digest('hex').slice(0, 10)
  const prefix = name.replace(/[^\p{L}\p{N} ._-]/gu, ' ').slice(0, 69).replace(/[\uD800-\uDBFF]$/, '')
  return prefix.trim() + '-' + suffix
}

function compare(items, criteria, limit) {
  // Count all outcomes before applying the display limit.
  const { items: matches, excluded } = rank(items, { ...criteria, limit: undefined })
  const markets = Object.fromEntries(items.map(({ market }) =>
    [market, { matched: 0, excluded: 0, missingPrices: 0, missingDelivery: 0 }]))
  const exclusions = {}
  for (const item of excluded) {
    markets[item.market].excluded++
    exclusions[item.reason] = (exclusions[item.reason] ?? 0) + 1
  }
  const offers = []
  let missingPrices = 0
  for (const item of matches) {
    const counts = markets[item.market]
    counts.matched++
    if (item.deliveryCost == null) counts.missingDelivery++
    if (item.knownCost === null) {
      missingPrices++
      counts.missingPrices++
    } else if (offers.length < limit) {
      offers.push(offer(item))
    }
  }
  return { query: criteria.query, matched: matches.length, excluded: excluded.length,
    missingPrices, markets, exclusions, offers }
}

export async function research({ collection, queries, criteria = {}, limit = 3, report = false, save = false }, db, reportDir) {
  const items = db.latest(collection, true)
  const captures = db.captures(collection, 500)
  const results = queries.map(query => {
    const result = compare(items, { ...criteria, query }, limit)
    const evidence = captures.filter(c => c.query?.toLowerCase() === query.trim().toLowerCase())
    result.coverage = Object.fromEntries(['ozon', 'avito'].map(market => {
      const last = evidence.find(c => c.market === market)
      return [market, last ? { timestamp: last.timestamp, detected: last.diagnostics?.detected,
        filters: last.filters, hasMore: last.diagnostics?.hasMore } : null]
    }))
    return result
  })
  const data = { collection, criteria, limit, results }
  if (report) {
    data.report = join(reportDir, randomUUID() + '.html')
    await writeFile(data.report, renderReport(data), { flag: 'wx' })
  }
  if (save) {
    for (const result of results) {
      const name = savedName(collection, result.query)
      db.save(name, collection, { ...criteria, query: result.query, limit })
      result.saved = name
    }
  }
  return data
}
