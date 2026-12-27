import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createClient } from '../src/contract.mjs'

const collection = 'Платы'
const name = 'pi4'
const criteria = { query: 'Raspberry Pi 4B', minRamGb: 4, currency: 'RUB', maxPrice: 10000 }
const row = { market: 'avito', title: 'Raspberry Pi 4B 8GB', sku: '123', price: 10500, currency: 'RUB',
  url: 'https://www.avito.ru/moskva/computers/test_123' }
const file = 'ibro-share-1780000000000.json'
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'ibro-e2e-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const env = { ...process.env, LOCALAPPDATA: root, IBRO_INBOX: root }
  const mcp = new Client({ name: 'offline', version: '1' })
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: ['src/mcp.mjs','--profile','shopping'], env }))
  t.after(() => mcp.close())
  const call = async (tool, args = {}) => {
    const response = await mcp.callTool({ name: 'ibro_' + tool, arguments: args })
    const content = response.content[0]
    return content.type === 'image' ? content : JSON.parse(content.text)
  }
  return { root, call }
}

test('extension import, collection across pages, movement, saved comparison and brief monitoring output', async t => {
  const { root, call } = await setup(t)
  const page = { version: 1, market: 'avito', url: 'https://www.avito.ru/moskva', title: 'Search', items: [row] }
  await writeFile(join(root,file), JSON.stringify(page))
  assert.deepEqual((await call('shares')).data.files, [file])
  assert.equal((await call('shared',{file,collection})).data.added,1)
  assert.equal((await call('shared',{file,collection})).data.stale,1)
  const other = { ...row, title:'Case for Raspberry Pi 4B 8GB', url: row.url+'4', sku:'1234', price:300 }
  await call('collect',{collection,items:[other]})
  assert.equal((await call('collections')).data.collections[0].count,2)
  assert.equal((await call('shortlist',{collection,criteria})).data.summary.matched,0)
  assert.ok((await call('save_search',{name,collection,criteria})).ok)
  const update = await call('collect',{collection,items:[{ ...row, price:9000, deliveryCost:100, extraCost:50 }]})
  assert.equal(update.data.changes[0].changes.price.before,10500)
  assert.equal((await call('shared',{file,collection})).data.stale,1)
  const brief = await call('monitor',{name,brief:true})
  assert.equal(brief.data.offers[0].price,9000)
  assert.equal(brief.data.offers[0].deliveryCost,100)
  assert.equal(brief.data.offers[0].extraCost,50)
  assert.equal(brief.data.offers[0].knownCost,9150)
  assert.equal(brief.data.changes[0].previousPrice,10500)
  assert.deepEqual((await call('monitor',{name,since:brief.data.checkedAt})).data.changes,[])
  assert.equal((await call('history',{collection,url:row.url})).data.observations.length,2)
  const report = await call('shortlist',{collection,criteria,report:true})
  assert.equal(report.data.items[0].price,9000)
  assert.ok(report.data.items[0].lastSeen)
  assert.match(await readFile(report.data.report,'utf8'),/Raspberry Pi/)
})

test('local shares require an exact filename and matching market, PNG arrives as an MCP image', async t => {
  const { root,call } = await setup(t)
  assert.equal((await call('shared',{file:'../'+file})).ok,false)
  const page = {version:1,market:null,url:'https://example.org/',title:'Example',items:[],text:'Public text'}
  await writeFile(join(root,file),JSON.stringify(page))
  assert.equal((await call('shared',{file})).data.text,page.text)
  await writeFile(join(root,file),JSON.stringify({...page,items:[row]}))
  assert.equal((await call('shared',{file})).ok,false)
  const png = file.replace('.json','.png')
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  await writeFile(join(root,png),bytes)
  const picture = await call('shared',{file:png})
  assert.equal(picture.type,'image')
  assert.equal(picture.data,bytes.toString('base64'))
})

test('ordinary Edge captures stay opt-in, retain variants and isolate profiles', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ibro-profile-'))
  const old = process.env.LOCALAPPDATA
  process.env.LOCALAPPDATA = root
  t.after(async () => {process.env.LOCALAPPDATA = old; await rm(root,{recursive:true,force:true})})
  const {market,...noMarket} = row
  const reader = async () => ({ok:true,data:{market,items:['red','blue'].map(c=>({...noMarket,url:row.url+'?token=PRIVATE&color='+c}))}})
  const client = createClient({profile:'first'},()=>assert.fail('no browser'),undefined,reader)
  const url = 'https://www.avito.ru/moskva?q=test'
  await client.run('open_search',{url})
  assert.deepEqual((await client.run('collections',{})).data.collections,[])
  const result = await client.run('open_search',{url,collection})
  assert.equal(result.data.capture.added,2)
  const data = await client.run('shortlist',{collection})
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE/)
  assert.equal(data.data.items.length,2)
  assert.equal((await client.run('shortlist',{collection,criteria:{city:'Moscow',allowDelivery:false}})).data.items.length,2)
  const refreshed = await client.run('collect',{collection,items:[{...row,sku:undefined,url:row.url+'?color=red&token=PRIVATE',price:9999}]})
  assert.equal(refreshed.data.updated,1)
  const second = createClient({profile:'second'})
  assert.deepEqual((await second.run('collections',{})).data.collections,[])
  await client.close()
  await second.close()
})
