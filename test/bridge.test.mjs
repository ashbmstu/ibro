import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { readPage } from '../extension/read.mjs';
import { markets } from '../extension/markets.mjs';

test('ten offline searches pass through Edge, native framing, SQLite and CLI research', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ibro-bridge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { ...process.env, LOCALAPPDATA: dir };
  const browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
  t.after(() => browser.close());
  const tab = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await tab.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Fixture</title>' }));
  const id = 'a'.repeat(32);
  const queries = ['X96 Mini', 'X96 Air', 'Tanix TX3 Mini', 'Xiaomi Mi TV Stick', 'Xiaomi Mi Box S'];
  for (const [i, query] of queries.entries()) {
    for (const market of ['ozon', 'avito']) {
      const ozon = market === 'ozon';
      const url = ozon ? 'https://www.ozon.ru/search/?text=' : 'https://www.avito.ru/moskva?q=';
      await tab.goto(url + encodeURIComponent(query));
      await tab.setContent(ozon ?
        '<div data-index="1"><a href="/product/test-' + (100 + i) + '/"><h3>' + query +
        '</h3></a><span class="tsHeadline">2 200 ₽</span></div>' :
        '<div data-marker="item"><a href="/moskva/tv/test_' + (100 + i) + '"><h2>' + query +
        '</h2></a><div data-marker="item-price">2 000 ₽</div></div>');
      const page = await tab.evaluate(readPage, { markets });
      page.capturedAt = new Date().toISOString();
      const data = Buffer.from(JSON.stringify({ action: 'capture', page }));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(data.length);
      const { stdout } = spawnSync(process.execPath, ['src/native.mjs', '--extension-id', id,
        '--profile', 'test', '--collection', 'TV', 'chrome-extension://' + id + '/'],
        { env, input: Buffer.concat([header, data]) });
      assert.equal(stdout.readUInt32LE(), stdout.length - 4);
      const response = JSON.parse(stdout.subarray(4));
      assert.equal(response.data?.added, 1, JSON.stringify({ response, page }));
    }
  }
  const cli = (...args) => JSON.parse(spawnSync(process.execPath,
    ['src/cli.mjs', '--profile', 'test', ...args], { env }).stdout).data;
  assert.equal(cli('captures', 'TV').captures.length, 10);
  const { results } = cli('research', 'TV', ...queries);
  assert.equal(results.length, 5);
  for (const result of results) assert.deepEqual(result.offers.map(o => o.price), [2000, 2200]);
});
