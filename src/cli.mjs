#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient, failure, parseOptions } from './contract.mjs';

const usage = 'ibro [--profile NAME] [--headless] open URL | product URL | open_card [ozon|avito] SKU | open_search URL [LIMIT] | search MARKET QUERY [LIMIT] | compare URL URL ... | screenshot | downloads | read | shares | shared FILE [COLLECTION] | collections | captures COLLECTION | research COLLECTION QUERY [QUERY ...] | shortlist COLLECTION | history COLLECTION | monitor NAME | watch NAME [SECONDS] | json REQUEST | session | mcp';

function write(result) {
  process.stdout.write(JSON.stringify(result) + '\n');
}

function oneShot(client, action, args) {
  if (action === 'json' && args.length === 1) {
    const { action: method, ...input } = JSON.parse(args[0]);
    return client.run(method, input);
  }
  if (action === 'shared' && args.length <= 2) return client.run(action, { file: args[0], collection: args[1] });
  if (action === 'research' && args.length > 1) return client.run(action, { collection: args[0], queries: args.slice(1), report: true });
  if (['shortlist', 'history', 'captures'].includes(action) && args.length === 1) return client.run(action, { collection: args[0] });
  if (action === 'monitor' && args.length === 1) return client.run(action, { name: args[0] });
  if (action === 'compare') return client.run(action, { urls: args });
  if (action === 'open_card' && args.length === 1) return client.run(action, { sku: args[0] });
  if (action === 'open_card' && args.length === 2) return client.run(action, { market: args[0], sku: args[1] });
  if (action === 'open_search' && args.length <= 2) {
    const [url, limit] = args;
    return client.run(action, { url, limit: limit === undefined ? undefined : Number(limit) });
  }
  if (action === 'search' && args.length <= 3) {
    const [market, query, limit] = args;
    return client.run(action, { market, query, limit: limit === undefined ? undefined : Number(limit) });
  }
  if (['open', 'product'].includes(action) && args.length === 1) {
    return client.run(action, { url: args[0] });
  }
  if (args.length === 0) return client.run(action, {});
  return failure('INVALID_INPUT', usage);
}

async function interactive(client, lines) {
  for await (const line of lines) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      write(failure('INVALID_INPUT', 'Expected one JSON object per line.'));
      continue;
    }
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      write(failure('INVALID_INPUT', 'Expected a JSON object.'));
      continue;
    }
    const { action, ...args } = request;
    if (action === 'quit' && !Object.keys(args).length) {
      await client.close();
      write({ ok: true, data: {} });
      break;
    }
    write(await client.run(action, args));
  }
}

let mcp = false;
async function main() {
  const options = parseOptions(process.argv.slice(2));
  const [action, ...args] = options.positionals;
  if (options.help) return write({ ok: true, data: { usage } });
  if (action === 'mcp' && !args.length) {
    mcp = true;
    const { serve } = await import('./mcp.mjs');
    return serve(options);
  }
  const client = createClient(options);
  const controller = new AbortController();
  const lines = action === 'session' && !args.length
    ? createInterface({ input: process.stdin, crlfDelay: Infinity })
    : undefined;
  function stop() {
    controller.abort();
    lines?.close();
    process.stdin.pause();
    void client.close().catch(() => { process.exitCode = 1; });
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.stdout.on('error', stop);
  try {
    if (lines) return await interactive(client, lines);
    if (action === 'watch' && args.length >= 1 && args.length <= 2) {
      const seconds = Number(args[1] ?? 60);
      if (!Number.isInteger(seconds) || seconds < 5 || seconds > 86400) throw new Error('Use 5–86400 seconds.');
      let since;
      while (!controller.signal.aborted) {
        const result = await client.run('monitor', { name: args[0], since, brief: true });
        if (!result.ok || !since || result.data.changes.length) write(result);
        if (!result.ok) { process.exitCode = 1; break; }
        since = result.data.checkedAt;
        await delay(seconds * 1000, undefined, { signal: controller.signal }).catch(error => {
          if (error.name !== 'AbortError') throw error;
        });
      }
      return;
    }
    const result = await oneShot(client, action, args);
    await client.close();
    write(result);
    if (!result.ok) process.exitCode = 1;
  } finally {
    lines?.close();
    await client.close();
  }
}

try {
  await main();
} catch (error) {
  if (mcp) {
    process.stderr.write(error.message + '\n');
  } else {
    write(failure('CLI_ERROR', error.message));
  }
  process.exitCode = 1;
}
