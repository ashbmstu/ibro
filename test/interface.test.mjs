import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createClient, parseOptions } from '../src/contract.mjs';

test('profile names cannot select a path or Windows device', () => {
  for (const name of ['..', '../edge', 'C:\\Edge', 'com1', 'NUL', 'a.b', 'a/b', 'x:stream']) {
    assert.throws(() => parseOptions(['--profile', name]));
  }
  assert.equal(parseOptions(['--profile', 'Shop_1']).profile, 'shop_1');
});

test('invalid actions never launch Edge', async () => {
  let launches = 0;
  const client = createClient({}, () => { launches++; });
  for (const [action, args] of [
    ['__proto__', {}], ['read', { profile: 'other' }],
    ['open', { url: 'file:///test' }], ['product', { url: 'https://user@example.org' }],
    ...['', '0', '001', '-1', ' 1', '１２', '1;exit', 123].map(sku => ['open_card', { sku }]),
    ['open_card', { market: 'wb', sku: '123' }],
    ['open_card', { market: 'avito', sku: '123', url: 'https://avito.ru/' }],
    ...['http://avito.ru/m?q=x', 'https://user@avito.ru/m?q=x', 'https://avito.ru:443/m?q=x',
      'https://avito.ru/a/b/c?q=x', 'https://avito.ru/m?q=+', 'https://avito.ru/m?q=x&q=y',
      'https://avito.ru/m#?q=x', 'https://other.avito.ru/m?q=x'].map(url => ['open_search', { url }]),
    ...[0, 41, 1.5].map(limit => ['open_search', { url: 'https://avito.ru/m?q=x', limit }]),
    ['search', { market: 'ozon', query: '  ' }],
    ['search', { market: 'wb', query: 'lamp', limit: 21 }],
    ['compare', { urls: ['https://example.org'] }]
  ]) {
    const result = await client.run(action, args);
    assert.equal(result.error.code, 'INVALID_INPUT');
  }
  await client.close();
  assert.equal(launches, 0);
});

test('open_card uses the existing tab without launching a browser', async () => {
  const client = createClient({}, () => assert.fail('Unexpected launch'),
    async (sku, execute, market = 'ozon') => ({ ok: true, data: { sku, market } }));
  assert.deepEqual((await client.run('open_card', { sku: '123' })).data, { sku: '123', market: 'ozon' });
  assert.deepEqual((await client.run('open_card', { market: 'avito', sku: '123' })).data, { sku: '123', market: 'avito' });
  await client.close();
});

test('open_search uses the existing tab without launching a browser', async () => {
  const client = createClient({}, () => assert.fail('Unexpected launch'), undefined,
    async (url, limit) => ({ ok: true, data: { url, limit } }));
  const args = { url: 'https://avito.ru/moskva?q=lamp', limit: 40 };
  assert.deepEqual((await client.run('open_search', args)).data, args);
  await client.close();
});

test('one launch, ordered handover and one close for concurrent requests', async () => {
  const events = [];
  const challenge = { ok: false, error: { code: 'MANUAL_REQUIRED', message: 'Handle in Edge', url: 'https://example.org' } };
  const client = createClient({}, async () => {
    events.push('start');
    return {
      async run(action) {
        events.push(action);
        await new Promise(resolve => setImmediate(resolve));
        events.push('done');
        return action === 'open' ? challenge : { ok: true, data: {} };
      },
      async close() { events.push('close'); }
    };
  });
  const [first, second] = await Promise.all([
    client.run('open', { url: challenge.error.url }),
    client.run('read', {}), client.close(), client.close()
  ]);
  assert.deepEqual(first, challenge);
  assert.ok(second.ok);
  assert.deepEqual(events, ['start', 'open', 'done', 'read', 'done', 'close']);
  assert.equal((await client.run('read', {})).error.code, 'CLOSED');
});

test('busy profiles can be retried in the same process', async () => {
  let attempts = 0;
  const client = createClient({}, async () => {
    if (++attempts === 1) throw Object.assign(new Error('Busy'), { code: 'PROFILE_BUSY' });
    return { run: () => ({ ok: true, data: {} }), close() {} };
  });
  assert.equal((await client.run('read', {})).error.code, 'PROFILE_BUSY');
  assert.ok((await client.run('read', {})).ok);
  await client.close();
});

test('one-shot errors exit non-zero and JSON lines recover after invalid input', () => {
  const run = (args, input) => spawnSync(process.execPath, ['src/cli.mjs', ...args], {
    encoding: 'utf8', input, timeout: 5000
  });
  const once = run(['search', 'ozon', 'lamp', '0']);
  assert.equal(once.status, 1);
  assert.equal(JSON.parse(once.stdout).error.code, 'INVALID_INPUT');
  assert.match(JSON.parse(run(['open_card', '0']).stdout).error.message, /sku/);
  assert.match(JSON.parse(run(['open_card', 'avito', '0']).stdout).error.message, /sku/);
  assert.match(JSON.parse(run(['open_search', 'https://avito.ru/m?q=x', '41']).stdout).error.message, /limit/);
  const batch = run(['session'], 'bad\n{"action":"read","extra":1}\n{"action":"quit"}\n');
  assert.equal(batch.status, 0);
  const lines = batch.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines.map(line => line.ok), [false, false, true]);
});

test('stdio advertises strict tools and returns the same validation envelope', async t => {
  const client = new Client({ name: 'interface-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/mcp.mjs'] }));
  const { tools } = await client.listTools();
  assert.equal(tools.length, 19);
  const search = tools.find(tool => tool.name === 'ibro_open_search');
  assert.equal(search.inputSchema.properties.limit.maximum, 40);
  const card = tools.find(tool => tool.name === 'ibro_open_card');
  assert.equal(card.inputSchema.properties.sku.type, 'string');
  assert.deepEqual(card.inputSchema.properties.market.enum, ['ozon', 'avito']);
  assert.ok(tools.every(tool => tool.inputSchema.additionalProperties === false));
  const result = await client.callTool({ name: 'ibro_read', arguments: { profile: 'other' } });
  assert.equal(result.isError, true);
  assert.equal(JSON.parse(result.content[0].text).error.code, 'INVALID_INPUT');
});
