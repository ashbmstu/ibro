import { createHash, randomUUID } from 'node:crypto'
import dns from 'node:dns/promises'
import { lstat, mkdir, open, readdir, realpath, stat } from 'node:fs/promises'
import { BlockList, createServer, isIP } from 'node:net'
import { extname, join } from 'node:path'
import { extract } from './extract.mjs'
import { marketOf, markets, matchesHost } from './markets/index.mjs'

const blocked = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
]) blocked.addSubnet(address, prefix)
const globalIPv6 = new BlockList()
globalIPv6.addSubnet('2000::', 3, 'ipv6')
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blocked.addSubnet(address, prefix, 'ipv6')
}

export function publicAddress(address) {
  const family = isIP(address)
  if (family === 4) return !blocked.check(address)
  return family === 6 && globalIPv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
}

function publicResolver() {
  const cache = new Map()
  return async host => {
    const entry = cache.get(host)
    if (entry?.expires > Date.now()) return entry.result
    if (cache.size >= 256) cache.delete(cache.keys().next().value)
    const result = new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 3500)
      dns.lookup(host, { all: true }).then(addresses => {
        resolve(addresses.length > 0 && addresses.every(record => publicAddress(record.address)))
      }, () => resolve(false)).finally(() => clearTimeout(timer))
    })
    cache.set(host, { result, expires: Date.now() + 15000 })
    return result
  }
}

export function allowedURL(value, allowedHosts = [], top = true) {
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password) return false
  const host = url.hostname
  if (!host.includes('.') || isIP(host) || /(?:^|\.)(?:localhost|local|internal|home|lan|onion|arpa)$/.test(host)) return false
  return !top || Boolean(marketOf(url)) || matchesHost(host, allowedHosts)
}

const failure = (code, message, url) => ({ ok: false, error: { code, message, url } })
const denied = url => failure('BLOCKED_URL', 'Only authorised public HTTPS destinations are allowed.', url)
const success = data => ({ ok: true, data })

function diagnostics() {
  const counts = new Map()
  const types = new Set(['document', 'stylesheet', 'image', 'media', 'font', 'script', 'xhr', 'fetch',
    'eventsource', 'websocket', 'manifest', 'texttrack', 'other'])
  function record(category, resource, value, status) {
    const host = URL.parse(value)?.hostname
    const hostname = host && /^[a-z0-9.-]+$/.test(host) && host.includes('.') && !isIP(host) ? host : undefined
    const key = JSON.stringify({ category, resource: types.has(resource) ? resource : 'other', hostname, status })
    const bucket = counts.size < 64 || counts.has(key) ? key : '{"category":"overflow"}'
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1)
  }
  function flush() {
    if (!counts.size) return
    const entries = Array.from(counts, ([key, count]) => ({ ...JSON.parse(key), count }))
    counts.clear()
    process.stderr.write(JSON.stringify({ ibro: entries }) + '\n')
  }
  return { record, flush }
}

const signatures = {
  '.pdf': Buffer.from('%PDF-'),
  '.png': Buffer.from('89504e470d0a1a0a', 'hex'),
  '.jpg': Buffer.from('ffd8ff', 'hex'),
  '.jpeg': Buffer.from('ffd8ff', 'hex')
}

async function checkDirectory(path) {
  if (!(await lstat(path)).isDirectory()) {
    throw Object.assign(new Error('Expected a local directory without links.'), { code: 'INVALID_STATE' })
  }
}

async function capture(download, outputDir) {
  const extension = extname(download.suggestedFilename()).toLowerCase()
  const signature = signatures[extension]
  if (!signature || !allowedURL(download.url(), [], false)) return download.cancel()
  const source = await download.path()
  if (!source || (await stat(source)).size > 50 * 1024 * 1024) return
  const file = await open(source, 'r')
  const header = Buffer.alloc(signature.length)
  try {
    await file.read(header)
  } finally {
    await file.close()
  }
  if (header.equals(signature)) {
    await checkDirectory(outputDir)
    await download.saveAs(join(outputDir, randomUUID() + extension))
  }
}

async function downloads(outputDir) {
  await checkDirectory(outputDir)
  const items = []
  for (const file of await readdir(outputDir, { withFileTypes: true })) {
    if (!file.isFile() || !/^[\da-f-]{36}\.(pdf|png|jpg|jpeg)$/.test(file.name)) continue
    const path = join(outputDir, file.name)
    items.push({ path, bytes: (await stat(path)).size })
  }
  return success({ items })
}

export async function lockProfile(profileDir) {
  const canonical = await realpath(profileDir)
  const windows = process.platform === 'win32'
  const key = createHash('sha256').update(windows ? canonical.toLowerCase() : canonical).digest('hex')
  // The OS releases the pipe even if the MCP client kills this process.
  const path = (windows ? '\\\\.\\pipe\\' : '\0') + 'ibro-' + key
  const lock = createServer(socket => socket.destroy())
  try {
    await new Promise((resolve, reject) => {
      lock.once('error', reject)
      lock.listen({ path, exclusive: true }, resolve)
    })
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error
    throw Object.assign(new Error('This profile is already locked by an ibro session.'), { code: 'PROFILE_BUSY' })
  }
  return () => new Promise((resolve, reject) => lock.close(error => error ? reject(error) : resolve()))
}

async function bounded(task, ms) {
  let timer
  try {
    await Promise.race([task, new Promise(resolve => { timer = setTimeout(resolve, ms) })])
  } finally {
    clearTimeout(timer)
  }
}

// Playwright routes only the initial request of an HTTP redirect chain.
// Check document redirects before Chromium follows the Location header.
async function guardRedirects(context, page, permitted, deny) {
  const cdp = await context.newCDPSession(page)
  const { frameTree } = await cdp.send('Page.getFrameTree')
  cdp.on('Fetch.requestPaused', async event => {
    const { requestId, responseStatusCode, responseHeaders, request, frameId } = event
    const top = frameId === frameTree.frame.id
    const redirect = [301, 302, 303, 307, 308].includes(responseStatusCode)
    const location = redirect && responseHeaders?.find(header => header.name.toLowerCase() === 'location')
    const target = location && URL.parse(location.value, request.url)?.href
    if (location && !await permitted(target, top, 'redirect')) {
      if (top) deny(target ?? location.value)
      await cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {})
    } else {
      await cdp.send('Fetch.continueRequest', { requestId }).catch(() => {})
    }
  })
  await cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Response' }] })
}

export async function createSession({ profileDir, outputDir, allowedHosts = [], headless = false }) {
  const { chromium } = await import('playwright-core')
  const downloadDir = join(outputDir, 'downloads')
  await mkdir(downloadDir, { recursive: true })
  await checkDirectory(downloadDir)
  await mkdir(profileDir, { recursive: true })
  const unlock = await lockProfile(profileDir)
  const resolvePublic = publicResolver()
  const trace = process.env.IBRO_DIAGNOSTICS === '1' ? diagnostics() : undefined
  const permitted = async (value, top = true, source = 'navigation', resource = 'document') => {
    if (!value || !allowedURL(value, allowedHosts, top)) {
      trace?.record(source + '_url', resource, value)
      return false
    }
    if (await resolvePublic(new URL(value).hostname)) return true
    trace?.record(source + '_dns', resource, value)
    return false
  }
  let context
  let page
  let blockedUrl
  let navigation = 0
  let options
  let queue = Promise.resolve()
  let closing
  const pending = new Set()
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      channel: 'msedge', chromiumSandbox: true, headless, serviceWorkers: 'block',
      acceptDownloads: true, timeout: 30000
    })
    context.setDefaultTimeout(10000)
    await context.route('**/*', async route => {
      const request = route.request()
      const url = request.url()
      let frame
      if (request.isNavigationRequest()) {
        try { frame = request.frame() } catch { /* Initial popup requests can precede frame creation. */ }
      }
      const top = request.isNavigationRequest() && !frame?.parentFrame()
      if (await permitted(url, top, 'request', trace && request.resourceType())) return route.continue()
      if (frame && frame === page?.mainFrame()) blockedUrl = url
      await route.abort('blockedbyclient')
    })
    await context.routeWebSocket('**/*', async socket => {
      const url = socket.url().replace(/^wss:/, 'https:')
      if (await permitted(url, true, 'request', 'websocket')) socket.connectToServer()
      else await socket.close()
    })
    page = context.pages()[0] ?? await context.newPage()
    await guardRedirects(context, page, permitted, url => { blockedUrl = url })
    page.on('response', response => {
      const request = response.request()
      if (options && request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        options.status = response.status()
        trace?.record('http_response', 'document', request.url(), options.status)
      }
    })
    page.on('framenavigated', frame => {
      if (frame !== page.mainFrame()) return
      navigation++
      blockedUrl = allowedURL(frame.url(), allowedHosts) ? undefined : frame.url()
      if (blockedUrl) trace?.record('frame_url', 'document', blockedUrl)
    })
    page.on('download', download => {
      const job = capture(download, downloadDir).catch(() => {}).finally(() => pending.delete(job))
      pending.add(job)
    })
  } catch (error) {
    try {
      await bounded(context?.close(), 5000)
    } finally {
      await unlock()
    }
    throw error
  }

  async function read() {
    if (!options || page.url() === 'about:blank') return failure('NO_PAGE', 'Open a page first.')
    for (let attempt = 0; attempt < 2; attempt++) {
      const url = page.url()
      const version = navigation
      if (blockedUrl || !await permitted(url)) return denied(blockedUrl ?? url)
      let result
      try {
        result = await extract(page, options)
      } catch (error) {
        if (page.url() === url && version === navigation) throw error
      }
      if (blockedUrl) return denied(blockedUrl)
      if (page.url() === url && version === navigation) return result
    }
    const url = page.url()
    if (!await permitted(url)) return denied(url)
    return failure('NAVIGATION_CHANGED', 'The page changed during extraction. Use read again.', url)
  }

  async function visit(url, search = false, limit = 10) {
    if (!await permitted(url)) return denied(url)
    blockedUrl = undefined
    options = { search, limit }
    let response
    try {
      response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
    } catch (error) {
      if (blockedUrl) return denied(blockedUrl)
      if (pending.size) return failure('DOWNLOAD_STARTED', 'Use downloads to list captured files.', url)
      return failure(error.name === 'TimeoutError' ? 'TIMEOUT' : 'NAVIGATION_FAILED', 'Unable to load the page.', url)
    }
    options.status ??= response?.status() ?? 200
    if (options.status < 400 && search && marketOf(page.url()) === marketOf(url)) {
      const selector = markets[marketOf(url)].link
      await page.locator(selector).first().waitFor({ state: 'visible', timeout: 7000 }).catch(() => {})
    } else if (options.status < 400 && marketOf(page.url())) {
      const market = markets[marketOf(page.url())]
      const selector = market.productPrice ?? 'h1, [itemprop="price"]'
      await page.locator(selector).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
    }
    return read()
  }

  async function execute(action, args) {
    if (action === 'downloads') {
      await Promise.all(pending)
      return downloads(downloadDir)
    }
    if (action === 'read') return read()
    if (action === 'screenshot') {
      if (!options) return failure('NO_PAGE', 'Open a page first.')
      const url = page.url()
      if (blockedUrl || !await permitted(url)) return denied(blockedUrl ?? url)
      const path = join(outputDir, randomUUID() + '.png')
      await page.screenshot({ path })
      return success({ path, url })
    }
    if (action === 'search') {
      const { market, query, limit = 10 } = args
      if (!Object.hasOwn(markets, market) || !query?.trim() || !Number.isInteger(limit) || limit < 1 || limit > 20) {
        return failure('INVALID_INPUT', 'Use a supported market, a query and a limit of 1–20.')
      }
      return visit(markets[market].search(query), true, limit)
    }
    if (action === 'open') return visit(args.url)
    if (action === 'product' || action === 'compare') {
      const urls = action === 'product' ? [args.url] : args.urls
      if (action === 'compare' && (!Array.isArray(urls) || urls.length < 2 || urls.length > 5)) {
        return failure('INVALID_INPUT', 'Provide two to five URLs.')
      }
      const items = []
      for (const url of urls) {
        const allowed = allowedURL(url)
        if (!allowed) trace?.record('navigation_url', 'document', url)
        const result = allowed ? await visit(url) : denied(url)
        if (action === 'product' || result.error?.code === 'MANUAL_REQUIRED') return result
        items.push(result.ok ? result.data : { url, error: result.error })
      }
      return success({ items })
    }
    return failure('INVALID_INPUT', 'Unknown action.')
  }

  function run(action, args = {}) {
    if (closing) return Promise.resolve(failure('CLOSED', 'The session is closed.'))
    queue = queue.then(() => execute(action, args)).finally(() => trace?.flush())
      .catch(() => failure('BROWSER_ERROR', 'The browser operation failed.'))
    return queue
  }

  function close() {
    closing ??= (async () => {
      try {
        await bounded(queue.then(() => Promise.all(pending)), 5000)
        await bounded(context.close(), 5000)
      } finally {
        trace?.flush()
        await unlock()
      }
    })()
    return closing
  }

  return { run, close }
}
