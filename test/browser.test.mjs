import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import dns from 'node:dns/promises'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createSession, lockProfile } from '../src/browser.mjs'

async function temporaryDirectory(t) {
  const root = await mkdtemp(join(tmpdir(), 'ibro-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('a killed owner releases the profile pipe without deleting a file', { timeout: 10000 }, async t => {
  const profile = await temporaryDirectory(t)
  const script = "import { lockProfile } from './src/browser.mjs'; await lockProfile(process.argv[1]); console.log('ready')"
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, profile], {
    cwd: new URL('..', import.meta.url)
  })
  t.after(() => child.kill())
  const exited = once(child, 'exit')
  await Promise.race([once(child.stdout, 'data'), exited.then(() => assert.fail('Lock owner exited early'))])
  await assert.rejects(lockProfile(join(profile, '.')), { code: 'PROFILE_BUSY' })
  child.kill('SIGKILL')
  await exited
  const release = await lockProfile(profile)
  await release()
})

test('a downloads junction is rejected before browser startup', async t => {
  const root = await temporaryDirectory(t)
  await symlink(await temporaryDirectory(t), join(root, 'downloads'), 'junction')
  await assert.rejects(createSession({ profileDir: join(root, 'profile'), outputDir: root }), { code: 'INVALID_STATE' })
})

for (const enabled of [false, true]) {
  test(`main-frame changes, redirects and handover with diagnostics ${enabled ? 'on' : 'off'}`, t => exerciseSession(t, enabled))
}

async function exerciseSession(t, enabled) {
  const previous = process.env.IBRO_DIAGNOSTICS
  process.env.IBRO_DIAGNOSTICS = enabled ? '1' : '0'
  t.after(() => {
    if (previous === undefined) delete process.env.IBRO_DIAGNOSTICS
    else process.env.IBRO_DIAGNOSTICS = previous
  })
  const reports = []
  t.mock.method(process.stderr, 'write', line => {
    reports.push(line)
    return true
  })
  const outputDir = await temporaryDirectory(t)
  const profileDir = join(outputDir, 'profile')
  const page = new EventEmitter()
  const cdp = new EventEmitter()
  const frame = { parentFrame: () => null, url: () => page.url() }
  const context = {
    pages: () => [page],
    setDefaultTimeout() {},
    route(pattern, handler) { this.routeHandler = handler },
    routeWebSocket() {},
    newCDPSession: async () => cdp,
    close: async () => { throw new Error('Close failed') }
  }
  t.mock.method(dns, 'lookup', async host => [{ address: host === 'cdn.example.org' ? '127.0.0.1' : '8.8.8.8' }])
  t.mock.method(chromium, 'launchPersistentContext', async () => context)
  cdp.send = async command => {
    cdp.command = command
    return { frameTree: { frame: { id: 'main' } } }
  }
  let url
  let status = 403
  const request = target => ({
    isNavigationRequest: () => true, frame: () => target, url: () => url, resourceType: () => 'document'
  })
  const navigate = target => {
    url = target
    const response = { request: () => request(frame), status: () => status }
    page.emit('response', response)
    page.emit('framenavigated', frame)
    return response
  }
  page.url = () => url
  page.mainFrame = () => frame
  page.goto = navigate
  let reads = 0
  page.evaluate = async () => {
    if (++reads === 3) {
      navigate('https://example.org/next')
      throw new Error('Document changed')
    }
    return { url, title: 'Example', body: '', rows: [], scripts: [] }
  }
  const session = await createSession({ profileDir, outputDir, allowedHosts: ['example.org'] })
  t.after(() => session.close().catch(() => {}))
  const action = await session.run('open', { url: 'https://example.org/start?query=private' })
  assert.equal(action.error.code, 'MANUAL_REQUIRED')
  assert.equal((await session.run('read')).error.code, 'MANUAL_REQUIRED')
  status = 200
  navigate(url)
  const iframe = request({ parentFrame: () => frame })
  iframe.url = () => 'http://example.org/iframe'
  let aborted = false
  await context.routeHandler({ request: () => iframe, abort: () => { aborted = true } })
  assert.ok(aborted)
  const asset = {
    isNavigationRequest: () => false,
    resourceType: () => 'image',
    url: () => 'https://cdn.example.org/private?token=secret'
  }
  for (let i = 0; i < 2; i++) {
    await context.routeHandler({ request: () => asset, abort() {} })
  }
  assert.equal((await session.run('read')).data.url, 'https://example.org/next')
  if (!enabled) {
    const product = 'https://example.org/product'
    assert.equal((await session.run('product', { url: product })).data.url, product)
    const comparison = await session.run('compare', {
      urls: [product, 'https://example.org.invalid/product', 'https://cdn.example.org/product']
    })
    assert.equal(comparison.data.items[0].url, product)
    for (const row of comparison.data.items.slice(1)) assert.equal(row.error.code, 'BLOCKED_URL')
  }
  await cdp.listeners('Fetch.requestPaused')[0]({
    requestId: '1', frameId: 'main', request: { url }, responseStatusCode: 302,
    responseHeaders: [{ name: 'Location', value: 'https://user:secret@outside.example/private' }]
  })
  assert.equal(cdp.command, 'Fetch.failRequest')
  assert.equal((await session.run('read')).error.code, 'BLOCKED_URL')
  await assert.rejects(session.close(), /Close failed/)
  const release = await lockProfile(profileDir)
  await release()
  const entries = reports.flatMap(line => JSON.parse(line).ibro)
  assert.deepEqual(entries, enabled ? [
    { category: 'http_response', resource: 'document', hostname: 'example.org', status: 403, count: 1 },
    { category: 'http_response', resource: 'document', hostname: 'example.org', status: 200, count: 2 },
    { category: 'request_url', resource: 'document', hostname: 'example.org', count: 1 },
    { category: 'request_dns', resource: 'image', hostname: 'cdn.example.org', count: 2 },
    { category: 'redirect_url', resource: 'document', hostname: 'outside.example', count: 1 }
  ] : [])
}
