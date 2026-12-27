const normal = value => String(value ?? '').normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').trim()
const amount = value => Number.isFinite(value) && value >= 0
const money = value => Math.round(value * 100) / 100
const currency = value => ({ '₽': 'RUB', '$': 'USD', '€': 'EUR' })[value] ?? normal(value).toUpperCase()

const pi = /(?:raspberry[ -]?pi|raspberry(?=\s*\d)|rpi|малин[аы]|распберри(?:[ -]?пи)?|(?:^|\s)pi(?=\s*\d))/i
const accessory = /(?:^|[^a-z])(?:case|shell|cover|enclosure|cooler|fan|heatsink|heat sink|power supply|charger|cable|adapter|hat|mount|stand|screen|display|camera|keyboard|sd card|micro-?sd|battery|gpio|protector)s?\b|корпус|чехол|крышк|кулер|вентилятор|радиатор|охлаждени|блок питания|заряд|кабел|переходник|адаптер|экран|дисплей|камер|клавиатур|креплени|подставк|карт[аы] памяти|аккумулятор/
const defect = /(?:^|\W)(?:faulty|broken|damaged|defective|dead|as is|for parts|not working|non[- ]working|untested|repair only)\b|не\s*работа|неисправ|сломан|дефект|поврежден|на запчасти|под ремонт|на ремонт|не включа|не проверял|без проверки/
const bundle = /\b(?:bundle|starter kit|kit|set|with|includes?|plus)\b|комплект|набор|вместе с|в подарок|\+/
const capacity = /(?<![\d.])(\d{1,3})\s*(?:gb|гб|гиг(?:абайт[а-я]*)?|g\b|г\s*б)(?![a-zа-я])/g
const piModel = /^(?:(?:model\s*)?4(?:\s*(?:model\s*)?[abаб](?![a-zа-я]))?(?!\d)|compute module|cm\d*|zero|pico|400|500|[1235](?:\s*model)?\s*[ab]?)(?!\d)/
const tvModel = /\b(?:x96 mini|x96 air|tx3 mini|mi tv stick|mi box s)\b/
const remote = /\bremote(?: control)?\b|пульт[а-я]*/
const includedRemote = /(?:\b(?:with|includes?|and)|\+) (?:a |the )?(?:voice |bluetooth )?remote\b|(?:с|и|в комплекте) пульт|пульт(?: управления)? в комплекте/

function tvModelOf(text) {
  text = text.replace(/\b(x96|tx3)[- ]?(mini|air)\b/g, '$1 $2')
  const match = text.match(tvModel)
  if (!match) return null
  const name = match[0]
  const suffix = text.slice(match.index + name.length).replace(/^ (?:mini|air|stick|box s)\b/, '')
  const tail = suffix.replace(/^[\s(,–-]+/, '')
  let edition = ''
  if (name.endsWith('mini') && (suffix.startsWith('+') || /^(?:plus\b|\+$)/.test(tail))) edition = 'plus'
  if (name.startsWith('x96') && /^pro\b/.test(tail)) edition = 'pro'
  if (name === 'mi tv stick' && /^4k\b/.test(tail)) edition = '4k'
  if (name === 'mi box s' || name === 'mi tv stick') {
    const generation = tail.replace(/^hd /, '').match(/^(?:4k )?(?:([23])(?:nd|rd)? ?gen(?:eration)?\b|gen ?([23])\b|([23])(?:-?(?:е|го))? поколени[ея])/)
    edition = generation?.[1] ?? generation?.[2] ?? generation?.[3] ?? edition
  }
  return { name, edition }
}

function remoteOnly(text) {
  return remote.test(text) && !includedRemote.test(text)
}

function modelOf(text) {
  if (!pi.test(text)) return null
  const tail = text.split(pi)[1].replace(/^[\s-]+/, '').replace(capacity, ' ')
  const model = tail.match(piModel)?.[0].trim()
  if (!model) return 'Raspberry Pi'
  if (/^(?:model\s*)?4/.test(model) && model !== '400') {
    return /[aа]$/.test(model) ? 'Raspberry Pi 4A' : 'Raspberry Pi 4B'
  }
  return 'Raspberry Pi ' + model.toUpperCase()
}

function piTerms(text) {
  const [before, after = ''] = text.replace(capacity, ' ').split(pi)
  const terms = (before + ' ' + after.replace(/^[\s-]+/, '').replace(piModel, ''))
    .replace(/\b(?:shell|enclosure|cover)s?\b|корпус[а-я]*/g, 'case')
    .replace(/\b(?:bundle|kit|set)\b|комплект[а-я]*|набор[а-я]*/g, 'kit')
  return (terms.match(/[\p{L}\d]+/gu) ?? []).filter(word =>
    !/^(?:for|with|the|and|для|под|с|и|ram|озу|model|board|плата|starter)$/.test(word))
}

function memory(text) {
  const values = new Set()
  for (const match of text.matchAll(capacity)) {
    const size = Number(match[1])
    const before = text.slice(0, match.index)
    const after = text.slice(match.index + match[0].length)
    const storage = /(?:^|\s)(?:micro-?sd|sd|ssd|emmc|storage|rom|накопител[ья]|карт[аы] памяти)(?:$|\s)/
    if (!size || storage.test(before.replace(/[\s:=-]+$/, '').split(/\s+/).slice(-2).join(' ')) ||
      storage.test(after.trim().split(/\s+/).slice(0, 2).join(' '))) continue
    values.add(size)
    const alternative = before.match(/(\d+)\s*[/|]\s*$/)
    if (alternative) values.add(Number(alternative[1]))
  }
  return values
}

function conditionOf(text) {
  if (/refurb|восстановлен/.test(text)) return 'refurbished'
  if (/used|second.hand|pre.owned|б\s*\/?\s*у(?![а-я])|бывш|с пробегом|подержан/.test(text)) return 'used'
  if (/new|нов(?:ый|ая|ое|ые)|запечатан/.test(text)) return 'new'
  return null
}

function kindOf(text, selected, model) {
  if (accessory.test(selected) || /(?:без платы|без raspberry|board (?:is )?not included|no board|only case|case only|только корпус)/.test(text)) return 'accessory'
  const match = text.match(accessory)
  if (!match) return bundle.test(text) ? 'bundle' : 'product'
  const before = text.slice(0, match.index)
  if (!model && before.trim() && !/(?:для|под|for|compatible with)\s*$/.test(before)) {
    return /(?:\+|комплект|набор|bundle|kit)\s*$/.test(before) ? 'bundle' : 'product'
  }
  if (/(?:для|под|for|compatible with)\s*$/.test(before) || (model && match.index < text.search(pi))) return 'accessory'
  return bundle.test(before) || /(?:\sс|\sи|\sand)\s*$/.test(before) ? 'bundle' : 'accessory'
}

function identity(item) {
  const url = URL.parse(item.url)
  if (url) {
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_\w+|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key)
    }
  }
  const id = item.sku ? 'sku:' + item.sku : url?.href ?? item.url
  if (!id) return null
  return JSON.stringify([item.market, id, normal(item.seller), item.sellerId, item.model, item.ramGb,
    normal(item.variant), item.selectionKey, item.itemCondition, item.kind, item.currency, item.priceCondition, item.location, item.title])
}

function evaluate(source, criteria, query, requestedModel, requestedSizes, requestedTerms, requestedTv) {
  const reasons = []
  const warnings = []
  const title = normal(source.title)
  const variant = normal(source.variant)
  const text = [title, variant].filter(Boolean).join(' ')
  const model = modelOf(variant) ?? modelOf(title)
  const tv = tvModelOf(variant) ?? tvModelOf(text)
  const remoteListing = tv && remoteOnly(text)
  const requestedRemote = tv && remoteOnly(query)
  let kind = !model && accessory.test(query) ? 'product' : kindOf(text, variant, model)
  if (remoteListing || (tv && /(?:провод питания|блок питания|адаптер|кабел[ья]|зарядка|чехол|держатель|крепление|power supply|adapter|cable).{0,70}(?:для|for)\s/.test(title))) kind = 'accessory'
  const itemCondition = conditionOf(normal(source.condition)) ?? conditionOf(title)
  const specs = Object.entries(source.specifications ?? {}).filter(([key]) => /^(?:ram|озу|оперативн|объем оперативн)/i.test(normal(key)))
  const sizes = memory(variant)
  if (!sizes.size) {
    for (const [, value] of specs) {
      const spec = normal(value)
      for (const size of memory(/^\d+$/.test(spec) ? spec + 'gb' : spec)) sizes.add(size)
    }
  }
  if (!sizes.size && (model || /\bram\b|озу|оперативн/.test(text))) {
    for (const size of memory(title)) sizes.add(size)
  }
  const ramGb = sizes.size === 1 ? [...sizes][0] : null
  const conditional = Boolean(source.priceCondition)
  const unit = currency(source.currency)
  const price = amount(source.price) ? source.price : null
  const deliveryCost = amount(source.deliveryCost) ? source.deliveryCost : null
  const extraCost = amount(source.extraCost) ? source.extraCost : null
  const knownCost = price === null ? null : money(price + (deliveryCost ?? 0) + (extraCost ?? 0))
  const credit = kind === 'bundle' && amount(source.bundleValue) ? source.bundleValue : 0
  const effectiveCost = knownCost === null ? null : money(Math.max(0, knownCost - credit))
  const group = [unit || 'Unknown currency', model ?? title, ramGb ? ramGb + ' GB' : 'RAM unknown',
    kind, itemCondition ?? 'condition unknown', source.priceCondition || 'standard'].join(' / ')
  const item = { ...source, kind, model, ramGb, itemCondition, group, knownCost, effectiveCost, budget: null, reasons, warnings }
  const exclude = reason => ({ ...item, reason })

  if (!title) return exclude('Missing product title')
  if (requestedModel && (!model || (requestedModel !== 'Raspberry Pi' && requestedModel !== model))) {
    return exclude('Different or unconfirmed model')
  }
  if (requestedTv && (requestedTv.name !== tv?.name || requestedTv.edition !== tv.edition)) {
    return exclude('Different or unconfirmed model')
  }
  if (requestedRemote && !remoteListing) return exclude('Does not match the query')
  if (requestedSizes.size && !requestedSizes.has(ramGb)) return exclude('Different or unconfirmed RAM')
  if (requestedModel && requestedTerms.length) {
    const terms = piTerms(text)
    if (!requestedTerms.every(word => terms.includes(word))) return exclude('Does not match the query')
  }
  if (!requestedModel && !requestedTerms.every(word => text.includes(word))) {
    return exclude('Does not match the query')
  }
  if (model) reasons.push(model)
  if (kind === 'accessory' && !criteria.includeAccessories && !accessory.test(query) && !requestedRemote) {
    return exclude('Accessory only')
  }
  if (kind === 'bundle') reasons.push('Bundle')
  if (kind === 'accessory') warnings.push('Accessory only')
  if (defect.test(normal(text + ' ' + (source.condition ?? '')))) {
    if (!criteria.includeDefective) return exclude('Possible defect or untested item')
    warnings.push('Possible defect or untested item')
  }
  if (/outofstock|soldout|sold out|нет в наличии|нет на складе|распродано|^(?:продано|ожидается)$|уведомить о поступлении/.test(normal(source.availability))) return exclude('Out of stock')
  if (criteria.condition && (conditionOf(normal(criteria.condition)) ?? normal(criteria.condition)) !== itemCondition) {
    return exclude('Different or unconfirmed condition')
  }
  if (criteria.minRamGb && (!ramGb || ramGb < criteria.minRamGb)) return exclude('Insufficient or unconfirmed RAM')
  if (model === 'Raspberry Pi 4B' && ramGb > 8) return exclude('Unconfirmed RAM for Raspberry Pi 4B')
  if (ramGb) reasons.push(ramGb + ' GB RAM')
  else if (sizes.size > 1) warnings.push('Multiple RAM sizes, check selected variant')
  if (criteria.currency && unit !== currency(criteria.currency)) return exclude('Different or unknown currency')
  if (conditional) {
    if (!criteria.includeConditional) return exclude('Conditional price: ' + source.priceCondition)
    warnings.push('Price requires ' + source.priceCondition)
  }
  const cityName = value => normal(value).replace(/^(moscow|moskva)\b/, 'москва').replace(/^(saint petersburg|st petersburg)\b/, 'санкт-петербург')
  const city = cityName(criteria.city)
  const location = cityName(source.location)
  const delivery = normal(source.delivery)
  if (city && !location.includes(city)) {
    if (criteria.allowDelivery === false || /только самовывоз|без доставки|no delivery|pickup only|collection only|^самовывоз$/.test(delivery)) {
      return exclude('Local availability unconfirmed')
    }
    warnings.push('Confirm delivery to ' + criteria.city)
  } else if (city) reasons.push('Local listing')
  if (!unit) warnings.push('Currency unknown')
  if (price === null) warnings.push('Price unknown')
  if (deliveryCost === null) warnings.push('Delivery cost unknown')
  if (extraCost === null && source.extraCost !== undefined) warnings.push('Extra cost unknown')
  if (credit) reasons.push('Bundle credit ' + credit + (unit ? ' ' + unit : ''))
  if (amount(criteria.maxPrice) && !criteria.currency && criteria.mixedCurrencies) {
    item.budget = 'uncertain'
    warnings.push('Budget currency unspecified')
  } else if (amount(criteria.maxPrice)) {
    const uncertain = !unit || knownCost === null || conditional || deliveryCost === null || source.extraCost === null
    item.budget = knownCost > criteria.maxPrice && unit ? 'over' : uncertain ? 'uncertain' : 'within'
    if (item.budget === 'over') return exclude('Known costs exceed budget')
    if (item.budget === 'uncertain') warnings.push('Budget fit unconfirmed')
  }
  if (!source.seller) warnings.push('Seller unknown')
  if (amount(source.sellerRating) && source.sellerRating <= 5) {
    reasons.push('Seller rating ' + source.sellerRating + '/5' + (amount(source.sellerReviews) ? ' from ' + source.sellerReviews + ' reviews' : ''))
    if (source.sellerRating < 4) warnings.push('Low seller rating')
    if (!source.sellerReviews) warnings.push('Seller review count unavailable')
  }
  if (amount(source.rating) && source.rating <= 5) reasons.push('Product rating ' + source.rating + '/5' + (amount(source.reviews) ? ' from ' + source.reviews + ' reviews' : ''))
  return item
}

export function rank(items, criteria = {}) {
  const query = normal(criteria.query)
  const requestedModel = modelOf(query)
  const requestedTv = tvModelOf(query)
  const requestedSizes = requestedModel ? memory(query) : new Set()
  const terms = requestedTv?.edition === 'plus' ? query.replace(/\bmini plus\b/, 'mini') : query
  const requestedTerms = requestedModel ? piTerms(query) : terms.match(/[\p{L}\d]+/gu) ?? []
  const currencies = new Set(items.map(item => currency(item.currency)).filter(Boolean))
  const options = { ...criteria, mixedCurrencies: criteria.mixedCurrencies || currencies.size > 1 }
  const excluded = []
  const matches = []
  for (const source of items) {
    const item = evaluate(source, options, query, requestedModel, requestedSizes, requestedTerms, requestedTv)
    if (item.reason) excluded.push(item)
    else matches.push(item)
  }
  matches.sort((a, b) =>
    Number(a.effectiveCost === null) - Number(b.effectiveCost === null) ||
    Number(!a.currency) - Number(!b.currency) ||
    currency(a.currency).localeCompare(currency(b.currency)) ||
    Number(Boolean(a.priceCondition)) - Number(Boolean(b.priceCondition)) ||
    a.effectiveCost - b.effectiveCost ||
    (b.sellerRating ?? -1) - (a.sellerRating ?? -1) ||
    (b.sellerReviews ?? 0) - (a.sellerReviews ?? 0))
  const seen = new Set()
  const unique = []
  for (const item of matches) {
    const id = identity(item)
    if (id && seen.has(id)) excluded.push({ ...item, reason: 'Duplicate listing' })
    else {
      if (id) seen.add(id)
      unique.push(item)
    }
  }
  const result = unique.slice(0, criteria.limit ?? unique.length)
  return { items: result, excluded, summary: {
    input: items.length, matched: unique.length, excluded: excluded.length, returned: result.length,
    groups: [...new Set(unique.map(item => item.group))]
  } }
}
