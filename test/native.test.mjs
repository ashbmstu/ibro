import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { serve } from '../src/native.mjs'

const id = 'abcdefghijklmnop'.repeat(2)
const origin = `chrome-extension://${id}/`
const target = { profile: 'shopping', collection: 'ТВ Москва' }
const args = ['--extension-id', id, '--profile', target.profile, '--collection', target.collection, origin]
const status = { action: 'status' }
const page = { title: 'Телевизор' }
const capture = { action: 'capture', page }
const host = fileURLToPath(new URL('../src/native.mjs', import.meta.url))

function frame(request) {
  const body = Buffer.isBuffer(request) ? request : Buffer.from(JSON.stringify(request))
  const header = Buffer.alloc(4)
  header.writeUInt32LE(body.length)
  return Buffer.concat([header, body])
}

function response(bytes) {
  assert.equal(bytes.readUInt32LE(), bytes.length - 4)
  return JSON.parse(bytes.subarray(4))
}

test('accepts a fragmented capture and only returns counts from the configured destination', async () => {
  const chunks = [...frame(capture)].map(byte => Buffer.from([byte]))
  const reply = await serve(Readable.from(chunks), [...args, '--parent-window=0'], (profile, collection, input) => {
    assert.deepEqual({ profile, collection }, target)
    assert.deepEqual(input, page)
    return { ok: true, data: { added: 1, updated: 0, changes: [input] } }
  })
  assert.deepEqual(response(reply), { ok: true, data: { ...target, added: 1, updated: 0 } })
})

test('refuses malformed frames, unpinned origins and non-capture commands before writing', async () => {
  const bytes = frame(capture)
  const invalid = [
    Buffer.alloc(4), Buffer.from([1, 0, 16, 0]), bytes.subarray(0, 3), bytes.subarray(0, -1),
    frame(Buffer.from([0xff])), frame(Buffer.from('{')), Buffer.concat([bytes, bytes]),
    frame(null), frame({ action: 'collect' }), frame({ ...capture, profile: 'other' }),
    frame({ ...status, page }), frame({ action: 'capture', page: [] })
  ]
  const write = () => assert.fail('Unexpected capture')
  for (const input of invalid) {
    const reply = await serve(Readable.from([input]), args, write)
    assert.equal(response(reply).error.code, 'INVALID_INPUT')
  }
  for (const argv of [args.slice(0, -1), [...args.slice(0, -1), 'chrome-extension://other/'],
    [...args, '--parent-window=bad'], [...args, '--profile', 'other']]) {
    const reply = await serve(Readable.from([bytes]), argv, write)
    assert.equal(response(reply).error.code, 'UNAUTHORISED')
  }
})

test('reports library errors and hides unexpected exception details', async () => {
  const error = { ok: false, error: { code: 'NO_OFFERS', message: 'No offers.' } }
  const run = async handler => response(await serve(Readable.from([frame(capture)]), args, handler))
  assert.deepEqual(await run(() => error), error)
  const reply = await run(() => { throw new Error('private path') })
  assert.equal(reply.error.code, 'CAPTURE_FAILED')
  assert.doesNotMatch(JSON.stringify(reply), /private path/)
})

test('Windows launcher pins the origin and quotes paths and collection names', { skip: process.platform !== 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'ibro & ТВ ! '))
  t.after(() => rm(root, { recursive: true, force: true }))
  const script = fileURLToPath(new URL('../scripts/native.ps1', import.meta.url))
  const launcher = join(root, 'host.cmd')
  const entry = join(root, 'native.mjs')
  await copyFile(host, entry)
  await writeFile(join(root, 'library.mjs'), 'export function capturePage() { throw Error() }')
  const env = { ...process.env, LOCALAPPDATA: root, SCRIPT: script, LAUNCHER: launcher, ENTRY: entry, NODE: process.execPath }
  const generate = spawnSync('pwsh.exe', ['-NoProfile', '-Command', `
    . $env:SCRIPT -ExtensionId ${id} -Collection '${target.collection}'
    [IO.File]::WriteAllText($env:LAUNCHER, (New-Launcher $env:NODE $env:ENTRY))
    New-Manifest $env:LAUNCHER
  `], { env, encoding: 'utf8' })
  assert.equal(generate.status, 0, generate.stderr)
  const manifest = JSON.parse(generate.stdout)
  assert.deepEqual(manifest.allowed_origins, [origin])
  assert.equal(manifest.path, launcher)
  const result = spawnSync(process.env.ComSpec, ['/d', '/s', '/c', `""${launcher}" ${origin} --parent-window=0"`],
    { env, windowsVerbatimArguments: true, input: frame(status), timeout: 10000 })
  assert.equal(result.status, 0, result.stderr?.toString())
  assert.deepEqual(response(result.stdout), { ok: true, data: target })
})
