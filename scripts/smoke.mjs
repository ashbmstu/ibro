// Opt-in live check: node scripts/smoke.mjs --profile liveqa
import { createClient, parseOptions } from '../src/contract.mjs'
import { markets } from '../src/markets/index.mjs'

const options = parseOptions(process.argv.slice(2))
if (options.profile === 'default' || options.positionals.length || options.help) {
  throw new Error('Use node scripts/smoke.mjs --profile liveqa [--headless]')
}

const client = createClient(options)
try {
  for (const market of Object.keys(markets)) {
    const result = await client.run('search', { market, query: 'ноутбук', limit: 3 })
    if (!result.ok) {
      console.log(JSON.stringify({ market, error: result.error.code, message: result.error.message }))
      process.exitCode = 1
      continue
    }
    const items = result.data.items.map(({ title, price, currency }) => ({ title, price, currency }))
    console.log(JSON.stringify({ market, count: items.length, items }))
    if (items.length !== 3 || items.some(item => !item.title || !(item.price > 0) || !item.currency)) {
      process.exitCode = 1
    }
  }
} finally {
  await client.close()
}
