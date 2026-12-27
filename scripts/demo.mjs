// An offline end-to-end comparison. The two offers and their URLs are fictional.
import { createClient } from '../src/contract.mjs'

const client = createClient({ profile: 'demo' }, () => { throw Error('Offline demo cannot open Edge') })
const collection = 'Raspberry Pi 4B'
const board = { title: 'Raspberry Pi 4B 4 GB', currency: 'USD', condition: 'New', extraCost: 0 }
const items = [
  { ...board, market: 'amazon', url: 'https://www.amazon.com/dp/B0IBRODEMO',
    seller: 'Sample seller A', price: 49, deliveryCost: 8 },
  { ...board, market: 'ebay', url: 'https://www.ebay.com/itm/000000000000',
    seller: 'Sample seller B', price: 52, deliveryCost: 0 }
]
const criteria = { minRamGb: 4, currency: 'USD', maxPrice: 60 }
try {
  const saved = await client.run('collect', { collection, items })
  if (!saved.ok) throw Error(saved.error.message)
  const result = await client.run('shortlist', { collection, criteria, report: true })
  if (!result.ok) throw Error(result.error.message)
  console.log('Fictional offers in the demo profile. No websites visited.')
  console.table(result.data.items.map(({ market, price, deliveryCost, knownCost, currency }) =>
    ({ market, price, deliveryCost, knownCost, currency })))
  console.log(result.data.report)
} finally {
  await client.close()
}
