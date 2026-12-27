import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { markets } from '../src/markets/index.mjs'

// Opt-in interactive Windows test. The reader sees only this offline Edge process.
const browser = await chromium.launch({ channel: 'msedge', headless: false, chromiumSandbox: true })
const mcp = new Client({ name: 'ibro-offline', version: '1' })
try {
  const probe = await browser.newBrowserCDPSession()
  const { processInfo } = await probe.send('SystemInfo.getProcessInfo')
  const pid = processInfo.find(p => p.type === 'browser')?.id
  await probe.detach()
  assert.ok(pid > 0)
  const env = { ...process.env, IBRO_EDGE_PID: String(pid) }
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  let requests = 0
  await context.route('**/*', route => {
    requests++
    if (route.request().url().includes('/search/?text=')) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8',
        body: '<title>Тест | Ozon</title><a href="/product/test-123/?token=REMOVE_ME">Тестовый ноутбук</a><p>24 244 ₽</p><p>PRIVATE_FIXTURE_TEXT</p>' })
    }
    if (route.request().url().includes('/moskva/noutbuki?')) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8',
        body: '<title>Тест | Авито</title><a href="/moskva/noutbuki/test_123?token=REMOVE_ME" aria-label="Тестовый ноутбук, Москва"><img alt="Тестовый ноутбук, Москва"></a><h2>Тестовый ноутбук</h2><p>24 244</p><p>₽</p><p>PRIVATE_FIXTURE_TEXT</p>' })
    }
    return route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<title>Тестовый ноутбук | ' + (route.request().url().includes('avito.ru/') ? 'Авито' : 'Ozon') +
        '</title><h1>Тестовый ноутбук</h1><p>24 244 ₽</p><p>PRIVATE_FIXTURE_TEXT</p>' })
  })
  const page = await context.newPage()
  const sku = '987654321'
  const url = 'https://www.ozon.ru/product/test-' + sku + '/'
  await page.goto(url + '?private=REMOVE_ME')
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['src/mcp.mjs'], env }))
  const baseline = requests
  const call = async sku => JSON.parse((await mcp.callTool({ name: 'ibro_open_card', arguments: { sku } })).content[0].text)
  const result = await call(sku)
  assert.ok(result.ok, result.error?.code)
  assert.equal(result.data.url, url)
  assert.match(result.data.title, /Тестовый ноутбук/)
  assert.equal(result.data.price, 24244)
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_FIXTURE_TEXT|REMOVE_ME/)
  assert.equal((await call('987654320')).error.code, 'NO_MATCH')
  const cli = await promisify(execFile)(process.execPath, ['src/cli.mjs', 'open_card', sku], { env })
  assert.deepEqual(JSON.parse(cli.stdout), result)
  assert.equal(requests, baseline)
  assert.equal(page.url(), url + '?private=REMOVE_ME')
  const listing = 'https://www.avito.ru/moskva/noutbuki/test_14.1_' + sku
  await page.goto(listing + '?private=REMOVE_ME')
  const before = requests
  assert.equal((await call(sku)).error.code, 'NO_MATCH')
  const avito = JSON.parse((await mcp.callTool({ name: 'ibro_open_card', arguments: { market: 'avito', sku } })).content[0].text)
  assert.ok(avito.ok, avito.error?.code)
  assert.equal(avito.data.market, 'avito')
  assert.equal(avito.data.url, listing)
  assert.equal(avito.data.price, 24244)
  assert.doesNotMatch(JSON.stringify(avito), /PRIVATE_FIXTURE_TEXT|REMOVE_ME/)
  const second = await promisify(execFile)(process.execPath, ['src/cli.mjs', 'open_card', 'avito', sku], { env })
  assert.deepEqual(JSON.parse(second.stdout), avito)
  assert.equal(requests, before)
  assert.equal(page.url(), listing + '?private=REMOVE_ME')
  const search = 'https://www.avito.ru/moskva/noutbuki?q=test+case'
  await page.goto(search + '&context=REMOVE_ME')
  const start = requests
  const results = async url => JSON.parse((await mcp.callTool({ name: 'ibro_open_search', arguments: { url } })).content[0].text)
  const found = await results(search)
  assert.ok(found.ok, found.error?.code)
  assert.equal(found.data.items[0].price, 24244)
  assert.doesNotMatch(JSON.stringify(found), /PRIVATE_FIXTURE_TEXT|REMOVE_ME/)
  assert.equal((await results(search + '2')).error.code, 'NO_MATCH')
  assert.equal(requests, start)
  const ozonSearch = markets.ozon.search('тест + case')
  await page.goto(ozonSearch + '&context=REMOVE_ME')
  const searchBaseline = requests
  const ozon = await results(ozonSearch)
  assert.ok(ozon.ok, ozon.error?.code)
  assert.deepEqual(ozon.data.items, [{
    title: 'Тестовый ноутбук', sku: '123', url: 'https://www.ozon.ru/product/test-123/',
    price: 24244, currency: 'RUB', priceCondition: null
  }])
  assert.doesNotMatch(JSON.stringify(ozon), /PRIVATE_FIXTURE_TEXT|REMOVE_ME/)
  assert.equal((await results(ozonSearch + '2')).error.code, 'NO_MATCH')
  assert.equal(requests, searchBaseline)
  assert.equal(page.url(), ozonSearch + '&context=REMOVE_ME')
  console.log('Offline Edge passed for Ozon and Avito cards and searches, including redaction and no extra requests.')
} finally {
  await mcp.close().catch(() => {})
  await browser.close()
}
