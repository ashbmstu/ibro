const limit = 1024 ** 2
const fail = (code, message) => ({ ok: false, error: { code, message } })
const invalid = fail('INVALID_INPUT', 'Expected one status or capture request.')

function destination(args) {
  const [idFlag, id, profileFlag, profile, collectionFlag, collection, origin, window] = args
  if (idFlag !== '--extension-id' || !/^[a-p]{32}$/.test(id) ||
      profileFlag !== '--profile' || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(profile) ||
      collectionFlag !== '--collection' || !/^[\p{L}\p{N} ._-]{1,80}$/u.test(collection) ||
      collection.trim() !== collection || origin !== `chrome-extension://${id}/` ||
      args.length > 8 || (window !== undefined && !/^--parent-window=\d+$/.test(window))) {
    return null
  }
  return { profile, collection }
}

async function readRequest(input) {
  let bytes = Buffer.alloc(4)
  let offset = 0
  let readingBody = false
  for await (const chunk of input) {
    let index = 0
    while (index < chunk.length) {
      const copied = chunk.copy(bytes, offset, index)
      index += copied
      offset += copied
      if (offset !== bytes.length) continue
      if (readingBody) {
        if (index !== chunk.length) return null
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      }
      const length = bytes.readUInt32LE()
      if (!length || length > limit) return null
      bytes = Buffer.alloc(length)
      offset = 0
      readingBody = true
    }
  }
  return null
}

async function handle(input, args, capture) {
  const target = destination(args)
  if (!target) return fail('UNAUTHORISED', 'Invalid extension origin or host configuration.')
  let request
  try {
    request = await readRequest(input)
  } catch {
    return invalid
  }
  if (!request || typeof request !== 'object' || Array.isArray(request)) return invalid
  const keys = Object.keys(request)
  if (request.action === 'status' && keys.length === 1) return { ok: true, data: target }
  if (request.action !== 'capture' || keys.length !== 2 || !request.page ||
      typeof request.page !== 'object' || Array.isArray(request.page)) return invalid
  const capturePage = capture ?? (await import('./library.mjs')).capturePage
  const result = await capturePage(target.profile, target.collection, request.page)
  if (!result.ok) return result
  const { added, updated, skipped, stale, unchanged, received } = result.data
  return { ok: true, data: { ...target, added, updated, skipped, stale, unchanged, received } }
}

export async function serve(input, args, capture) {
  const failure = fail('CAPTURE_FAILED', 'Unable to save this capture.')
  let body
  try {
    body = Buffer.from(JSON.stringify(await handle(input, args, capture)))
  } catch {
    body = Buffer.from(JSON.stringify(failure))
  }
  if (body.length > limit) body = Buffer.from(JSON.stringify(failure))
  const header = Buffer.alloc(4)
  header.writeUInt32LE(body.length)
  return Buffer.concat([header, body])
}

if (import.meta.main) {
  const response = await serve(process.stdin, process.argv.slice(2))
  process.stdin.destroy()
  process.stdout.end(response)
}
