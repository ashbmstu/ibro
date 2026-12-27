import test from 'node:test'
import assert from 'node:assert/strict'
import { rank } from '../src/rank.mjs'

const board = { market: 'avito', title: 'Raspberry Pi 4 Model B 4GB', price: 5000, currency: 'RUB' }
const criteria = { query: 'Raspberry Pi 4B', minRamGb: 4 }

test('separates TV box power leads from boxes supplied with a lead', () => {
  const titles = ['Провод питания (адаптер) для X96mini', 'X96 Mini с блоком питания']
  const result = rank(titles.map(title => ({ ...board, title })), { query: 'X96 Mini' })
  assert.deepEqual(result.items.map(item => item.title), [titles[1]])
  assert.equal(result.excluded[0].reason, 'Accessory only')
})

test('separates 4B boards from other models, accessories, defects and ambiguous RAM', () => {
  const titles = [
    'Raspberry Pi 4B 8GB + корпус', 'RPi 4 4 ГБ', 'Raspberry Pi 400 4GB', 'Raspberry Pi 5 8GB',
    'Raspberry Pi 4B 2 GB', 'Raspberry Pi 4B 2/4GB 8GB', 'Корпус для Raspberry Pi 4B 4GB',
    'Raspberry Pi 4B 4GB case', 'Raspberry Pi 4B 4GB не работает', 'Raspberry Pi 4B 4GB for parts'
  ]
  const result = rank(titles.map(title => ({ ...board, title })), criteria)
  assert.deepEqual(result.items.map(i => i.kind), ['bundle', 'product'])
  assert.equal(result.excluded.length, 8)
  assert.equal(result.items[0].ramGb, 8)
})

test('uses selected RAM and explicit specifications, ignoring storage and unselected options', () => {
  const result = rank([
    { ...board, title: 'Raspberry Pi 4B 2GB / 8GB', variant: '8 GB' },
    { ...board, title: 'Raspberry Pi 4B', specifications: { 'Объём оперативной памяти': '4' } },
    { ...board, title: 'Raspberry Pi 4B 64GB microSD', variants: ['4GB', '8GB'] }
  ], criteria)
  assert.deepEqual(result.items.map(i => i.ramGb), [8, 4])
  assert.equal(result.excluded[0].ramGb, null)
})

test('ranks supplied costs and credits, with budget based on actual spend', () => {
  const input = [
    { ...board, title: board.title + ' с корпусом', deliveryCost: 200, extraCost: 50, bundleValue: 700 },
    { ...board, price: 4800, deliveryCost: 0, bundleValue: 1000 },
    { ...board, price: 5100, bundleValue: 1000, title: board.title + ' kit', deliveryCost: 500 },
    { ...board, price: null }, { ...board, price: 5100 }
  ]
  const original = structuredClone(input)
  const result = rank(input, { ...criteria, maxPrice: 5300, currency: 'RUB' })
  assert.deepEqual(input, original)
  assert.deepEqual(result.items.map(i => i.effectiveCost), [4550, 4800, 5100, null])
  assert.deepEqual(result.items.map(i => i.budget), ['within', 'within', 'uncertain', 'uncertain'])
  assert.equal(result.excluded[0].budget, 'over')
})

test('keeps different sellers and selected variants, removes repeated tracking links before limiting', () => {
  const listing = { ...board, seller: 'Shop', url: 'https://example.test/a?offer=1' }
  const result = rank([
    listing, { ...listing, url: listing.url + '&utm_source=x#card' },
    { ...listing, seller: 'Other' }, { ...listing, variant: '8GB' }, { ...listing, url: listing.url + '&variant=2' }
  ], { ...criteria, limit: 2 })
  assert.equal(result.summary.matched, 4)
  assert.equal(result.summary.returned, 2)
  assert.equal(result.summary.groups.length, 2)
  assert.equal(result.excluded[0].reason, 'Duplicate listing')
})

test('distinguishes payment restrictions, quality and location', () => {
  const card = { ...board, priceCondition: 'с Ozon Картой', condition: 'Б/у', location: 'Казань' }
  assert.equal(rank([card], criteria).items.length, 0)
  const options = { ...criteria, includeConditional: true, condition: 'used', city: 'Москва' }
  assert.equal(rank([card], { ...options, allowDelivery: false }).items.length, 0)
  const { items } = rank([card, { ...card, delivery: 'Только самовывоз' }], options)
  assert.equal(items.length, 1)
  assert.ok(items[0].warnings.some(w => w.includes('Москва')))
  assert.ok(items[0].warnings.some(w => w.includes('Ozon')))
})

test('keeps separate currency groups and uses seller evidence for equal prices', () => {
  const result = rank([
    { ...board, sellerRating: 3.8, rating: 5 }, { ...board, sellerRating: 4.9, sellerReviews: 43 },
    { ...board, price: 50, currency: 'USD' }, { ...board, price: null }
  ], criteria)
  assert.equal(result.items[0].sellerRating, 4.9)
  assert.ok(result.items[1].warnings.includes('Low seller rating'))
  assert.equal(result.items.at(-1).price, null)
  assert.equal(result.summary.groups.length, 2)
})

test('does not assume a budget currency or silently select among RAM options', () => {
  const result = rank([
    { ...board, price: 100, currency: 'USD' }, { ...board, deliveryCost: 0 },
    { ...board, title: 'Raspberry Pi 4B 2/4GB' }, { ...board, title: 'Raspberry Pi 4B 8GB', variant: 'RPi 5 8GB' }
  ], { ...criteria, maxPrice: 1000 })
  assert.deepEqual(result.items.map(i => i.budget), ['uncertain', 'uncertain'])
  assert.equal(result.excluded.length, 2)
})

test('retains requested accessories and defective listings with warnings', () => {
  const result = rank([
    { ...board, title: 'Чехол для Raspberry Pi 4B 4ГБ' },
    { ...board, title: 'Raspberry Pi 4B 8GB неисправная' }
  ], { ...criteria, includeAccessories: true, includeDefective: true })
  assert.ok(result.items[0].warnings.includes('Accessory only'))
  assert.ok(result.items[1].warnings.includes('Possible defect or untested item'))
})

test('accepts a shortened Raspberry query and preserves unrelated product groups', () => {
  assert.equal(rank([board], { query: 'raspberry 4 b' }).items.length, 1)
  const result = rank([
    { ...board, title: 'Laptop 15 inch screen, 500 GB SSD' },
    { ...board, title: 'Phone 128 GB аккумулятор 5000 mAh' },
    { ...board, title: 'SSD 512 GB' }
  ])
  assert.equal(result.summary.groups.length, 3)
  assert.deepEqual(result.items.map(i => i.ramGb), [null, null, null])
})

test('requires the named accessory and additional terms in Pi queries', () => {
  const input = [board, { ...board, title: 'Корпус для Raspberry Pi 4B' },
    { ...board, title: 'Raspberry Pi 4B aluminium case' }, { ...board, title: 'Pi 4B fan' }]
  assert.deepEqual(rank(input, { query: 'Raspberry Pi 4B case' }).items.map(item => item.title),
    [input[1].title, input[2].title])
  assert.deepEqual(rank(input, { query: 'aluminium case for RPi 4' }).items.map(item => item.title),
    [input[2].title])
})

test('distinguishes requested RAM capacity from model numbers', () => {
  const input = [board, { ...board, title: 'Raspberry Pi 4B 2GB' }, { ...board, title: 'RPi 4 8 ГБ' },
    { ...board, title: 'Raspberry Pi 4GB' }, { ...board, title: 'Raspberry Pi 5 4GB' }]
  assert.deepEqual(rank(input, { query: 'Raspberry Pi 4B 8GB' }).items.map(item => item.title), [input[2].title])
  assert.deepEqual(rank(input, { query: 'Raspberry Pi 4GB' }).items.map(item => item.title),
    [input[0].title, input[3].title, input[4].title])
  assert.equal(rank([input[3]], { query: 'Raspberry Pi 4B' }).items.length, 0)
})

test('honours a mixed-currency context even for a single listing', () => {
  const result = rank([board], { maxPrice: 1000, mixedCurrencies: true })
  assert.equal(result.items[0].budget, 'uncertain')
})

test('separates streaming devices from similarly named models and accepts explicit variants', () => {
  const cases = [
    ['X96 Mini', 'Plus', 'Pro'],
    ['X96 Air', 'Pro'],
    ['Tanix TX3 Mini', 'Plus'],
    ['Xiaomi Mi TV Stick', '4K', 'HD 2nd Gen'],
    ['Xiaomi Mi Box S', '2nd Gen', '3rd Gen', '2nd Generation', '2 поколения', '3-го поколения']
  ]
  for (const [base, ...editions] of cases) {
    const items = [{ title: base }, ...editions.map(edition => ({ title: base + ' ' + edition }))]
    if (base.endsWith('Mini')) items.push({ title: base + '+' }, { title: base + 'ature' }, { title: base + '+ Android' })
    assert.deepEqual(rank(items, { query: base }).items.map(i => i.title), [base])
    for (const edition of editions) {
      const query = base + ' ' + edition
      assert.ok(rank(items, { query }).items.some(i => i.title === query))
    }
    if (base.endsWith('Mini')) {
      assert.deepEqual(rank(items, { query: base + '+' }).items.map(i => i.title),
        [base + ' Plus', base + '+', base + '+ Android'])
    }
  }
})

test('uses the selected TV model and keeps unrelated 4K and remote queries intact', () => {
  const items = [
    { title: 'X96 Mini', variant: 'Mini Plus' },
    { title: 'X96 Mini 4K + кабель' },
    { title: 'X96 Mini', variant: 'X96 Mini Pro' },
    { title: 'Xiaomi Mi TV Stick', variant: '4K' }
  ]
  assert.deepEqual(rank(items, { query: 'X96 Mini' }).items.map(i => i.title), ['X96 Mini 4K + кабель'])
  assert.equal(rank(items, { query: 'Xiaomi Mi TV Stick' }).items.length, 0)
  assert.equal(rank([{ title: 'Remote control for a camera' }], { query: 'remote control' }).items.length, 1)
})

test('distinguishes standalone TV remotes from devices supplied with a remote', () => {
  const device = 'Xiaomi Mi TV Stick'
  const titles = ['Пульт для ' + device, 'Replacement remote control for ' + device,
    device + ' с пультом', device + ' with remote control']
  const items = titles.map(title => ({ title }))
  const result = rank(items, { query: device })
  assert.deepEqual(result.items.map(i => i.title), titles.slice(2))
  assert.deepEqual(result.excluded.map(i => i.kind), ['accessory', 'accessory'])
  for (const query of ['пульт для ' + device, 'replacement remote for ' + device]) {
    assert.deepEqual(rank(items, { query }).items.map(i => i.title), [titles[query.startsWith('пульт') ? 0 : 1]])
  }
  assert.equal(rank(items, { query: device, includeAccessories: true }).items.length, 4)
})

test('TV offers keep hyphenated names and reject sold or restock-only listings', () => {
  const items = ['В наличии', 'Продано', 'Уведомить о поступлении'].map(availability => ({
    title: 'X96-mini 2/16', availability
  }))
  const results = rank(items, { query: 'X96 Mini' })
  assert.deepEqual(results.items.map(i => i.availability), ['В наличии'])
  assert.deepEqual(results.excluded.map(i => i.reason), ['Out of stock', 'Out of stock'])
})
