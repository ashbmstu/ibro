import assert from 'node:assert/strict';
import test from 'node:test';

test('tab sharing requires a popup grant and stops on denial, expiry and origin change', async t => {
  const data = {};
  const tab = { id: 2, url: 'https://www.ozon.ru/category/tv-1/?text=test', active: true, status: 'complete' };
  const popup = { id: 'extension', url: 'chrome-extension://extension/popup.html' };
  const frame = { id: popup.id, frameId: 0, tab };
  const channel = () => ({ addListener(fn) { this.fn = fn; } });
  let blocked = false;
  let sends = 0;
  globalThis.chrome = {
    storage: { session: {
      get: async key => ({ [key]: data[key] }), set: async obj => Object.assign(data, obj),
      remove: async keys => [keys].flat().forEach(key => delete data[key])
    } },
    runtime: { id: popup.id, getURL: () => popup.url, onMessage: channel(),
      async sendNativeMessage() { sends++; return { ok: true }; } },
    tabs: { get: async () => tab, onUpdated: channel(), onRemoved: channel(), onActivated: channel() },
    action: { setBadgeText: async () => {} },
    scripting: { executeScript: async () => [{ result: {
      query: 'test', url: tab.url.split('?')[0], blocked, diagnostics: { hasMore: false }
    } }] }
  };
  t.after(() => delete globalThis.chrome);
  await import('../extension/session.mjs');
  const send = (sender, action, until) => new Promise(resolve => {
    chrome.runtime.onMessage.fn({ action, tabId: 2, url: tab.url, until }, sender, resolve);
  });
  assert.equal((await send(frame, 'start')).ok, false);
  const original = tab.url;
  tab.url = 'https://www.ozon.ru/category/electronics-123/brand-456/?text=test';
  assert.ok((await send(popup, 'start')).until);
  await send(popup, 'stop');
  assert.equal(data['tab-2'], undefined);
  for (const path of ['category/tv-1/brand-123/', 'account/?text=test', 'search/?text=a&text=b']) {
    tab.url = 'https://www.ozon.ru/' + path;
    assert.equal((await send(popup, 'start')).search, false);
    assert.equal(data['tab-2'], undefined);
  }
  tab.url = original;
  const { until } = await send(popup, 'start');
  assert.ok(until > Date.now());
  await send(frame, 'refresh', until);
  await send(frame, 'refresh', until);
  assert.equal(sends, 1);
  blocked = true;
  await send(frame, 'refresh', until);
  assert.equal(data['tab-2'], undefined);
  assert.equal(sends, 1);
  blocked = false;
  await send(popup, 'start');
  data['tab-2'].until = 1;
  await send(frame, 'refresh', 1);
  assert.equal(data['tab-2'], undefined);
  const grant = await send(popup, 'start');
  tab.url = 'https://www.avito.ru/moskva?q=test';
  await send(frame, 'refresh', grant.until);
  assert.equal(data['tab-2'], undefined);
  assert.equal(sends, 1);
});
