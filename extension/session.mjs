import { readPage } from './read.mjs';
import { markets } from './markets.mjs';

const storage = chrome.storage.session;
const key = id => 'tab-' + id;
const active = async id => (await storage.get(key(id)))[key(id)];
const pending = new Set();
const badge = (tabId, text) => chrome.action.setBadgeText({ tabId, text }).catch(() => {});
async function stop(id, text = '') {
  await storage.remove([key(id), key(id) + '-seen']);
  await badge(id, text);
}
function search(url) {
  const avito = url.hostname.endsWith('avito.ru');
  const queries = url.searchParams.getAll(avito ? 'q' : 'text');
  return queries.length === 1 && !!queries[0].trim() &&
    (avito ? /^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?$/i.test(url.pathname) && !/_\d+\/?$/.test(url.pathname)
      : /^\/(?:search|category\/[a-z0-9_-]+(?:\/[a-z0-9_-]+-\d+)?)\/?$/i.test(url.pathname));
}
async function current(id) {
  const session = await active(id);
  if (!session) return;
  const tab = await chrome.tabs.get(id);
  const url = URL.parse(tab.url);
  if (Date.now() >= session.until || !url || url.origin !== session.origin || !search(url)) {
    await stop(id);
    return;
  }
  if (tab.active && tab.status === 'complete') return { session, tab };
}

// Runs in the extension's isolated world. No marketplace requests or page commands.
function watch(until) {
  globalThis.ibroDispose?.();
  let timer;
  function send(action) {
    chrome.runtime.sendMessage({ action, until }).then(reply => {
      if (!reply?.ok) dispose();
    }).catch(dispose);
  }
  function schedule() {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(() => send('refresh'), 1000);
  }
  function dispose() {
    clearTimeout(timer);
    clearTimeout(expiry);
    clearTimeout(late);
    window.removeEventListener('scroll', schedule, true);
    document.removeEventListener('visibilitychange', schedule);
  }
  const expiry = setTimeout(() => { dispose(); send('expire'); }, Math.max(0, until - Date.now()));
  const late = setTimeout(schedule, 3500);
  globalThis.ibroDispose = dispose;
  window.addEventListener('scroll', schedule, true);
  document.addEventListener('visibilitychange', schedule);
  schedule();
}

async function attach(id) {
  const state = await current(id);
  if (state) await chrome.scripting.executeScript({
    target: { tabId: id }, func: watch, args: [state.session.until]
  });
}

async function refresh(id, until) {
  if (pending.has(id)) return;
  pending.add(id);
  try {
    const state = await current(id);
    if (!state || state.session.until !== until) return;
    const { session, tab } = state;
    const cache = key(id) + '-seen';
    const seen = (await storage.get(cache))[cache];
    const hashes = [];
    for (let offset = 0; offset < 800; offset += 40) {
      if (offset) {
        const next = await current(id);
        if (!next || next.session.until !== until || next.tab.url !== tab.url) return;
      }
      const [{ result: page }] = await chrome.scripting.executeScript({
        target: { tabId: id }, func: readPage, args: [{ markets, offset }]
      });
      const check = await current(id);
      if (!check || check.session.until !== until || check.tab.url !== tab.url) return;
      if (!page?.query || page.blocked || page.url !== session.origin + new URL(tab.url).pathname) {
        await stop(id, '!');
        return;
      }
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(JSON.stringify(page))))).join('.');
      hashes.push(hash);
      if (seen?.until !== until || seen.hashes?.[hashes.length - 1] !== hash) {
        const latest = await current(id);
        if (!latest || latest.session.until !== until || latest.tab.url !== tab.url) return;
        const response = await chrome.runtime.sendNativeMessage('org.ibro.capture', {
          action: 'capture', page: { ...page, capturedAt: new Date().toISOString() }
        });
        if (!response?.ok) throw new Error('Host unavailable');
      }
      if (!page.diagnostics.hasMore) break;
    }
    if ((await active(id))?.until === until) {
      await storage.set({ [cache]: { until, hashes } });
      await badge(id, 'ON');
    }
  } finally { pending.delete(id); }
}

chrome.tabs.onRemoved.addListener(id => void storage.remove([key(id), key(id) + '-seen']));
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'complete' || change.url && !change.status)
    attach(id).catch(() => stop(id, '!'));
});
chrome.tabs.onActivated.addListener(({ tabId }) => attach(tabId).catch(() => stop(tabId, '!')));
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const popup = sender.url === chrome.runtime.getURL('popup.html');
  const id = popup ? message.tabId : sender.tab?.id;
  if (!Number.isInteger(id) || sender.id !== chrome.runtime.id || (!popup && sender.frameId !== 0)) return;
  (async () => {
    const { action, until } = message;
    if (!popup) {
      if ((await active(id))?.until !== until) return { ok: false };
      if (action === 'refresh') await refresh(id, until);
      if (action === 'expire' && Date.now() >= until) await stop(id);
      return { ok: !!await active(id) };
    }
    if (action === 'stop') { await stop(id); return { ok: true }; }
    const tab = await chrome.tabs.get(id);
    const url = new URL(tab.url);
    if (!tab.active || tab.url !== message.url || !/^https:\/\/(?:www\.)?(ozon|avito)\.ru$/.test(url.origin))
      return { ok: false };
    if (action === 'start' && search(url)) {
      await storage.set({ [key(id)]: { origin: url.origin, until: Date.now() + 900000 } });
      await attach(id);
      await badge(id, 'ON');
    }
    const state = await current(id);
    return { ok: true, until: state?.session.until, search: search(url) };
  })().then(reply).catch(async () => { await stop(id, '!'); reply({ ok: false }); });
  return true;
});
