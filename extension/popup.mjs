import { readPage } from './read.mjs';
import { markets } from './markets.mjs';

const share = document.querySelector('#share');
const png = document.querySelector('#png');
const status = document.querySelector('[role=status]');
const preview = document.querySelector('section');
const include = document.querySelector('#include');
const labels = {
  priceCondition: 'Payment', condition: 'Condition', seller: 'Seller', rating: 'Rating',
  reviews: 'Reviews', location: 'Location', delivery: 'Delivery', variant: 'Variant', sku: 'SKU'
};

function show(page) {
  document.querySelector('#site').textContent = new URL(page.url).hostname;
  document.querySelector('#title').textContent = page.title;
  document.querySelector('#url').textContent = page.url;
  document.querySelector('main').hidden = false;
  if (page.market && !page.items.length) {
    preview.hidden = true;
    status.textContent = 'No listings found. Open a product or search results page.';
    return;
  }
  preview.textContent = page.text ?? '';
  preview.hidden = !page.text && !page.items.length;
  for (const item of page.items) {
    const card = document.createElement('article');
    const price = document.createElement('b');
    price.textContent = item.price === null ? 'Price unavailable' :
      item.price.toLocaleString('en-GB') + ' ' + item.currency;
    const details = document.createElement('p');
    details.textContent = Object.keys(labels).filter(key => key in item)
      .map(key => labels[key] + ' ' + item[key]).join(' · ');
    const url = document.createElement('small');
    url.textContent = item.url;
    card.append(item.title, document.createElement('br'), price, details, url);
    preview.append(card);
  }
  const count = page.items.length;
  const summary = count ? count + (count === 1 ? ' listing' : ' listings') : page.text ? 'Page text' : 'Page title';
  status.textContent = summary + ' · Saves a local JSON file.';
  share.disabled = false;
}

function save(url, type) {
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ibro-share-' + Date.now() + '.' + type;
  link.click();
  status.textContent = 'Download started. Check Downloads for ' + link.download;
}

async function initialise() {
  const [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
  if (!tab?.url?.startsWith('https://')) {
    status.textContent = 'Open an HTTPS page to share it.';
    return;
  }
  async function capture(includeText) {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: readPage, args: [{ markets, includeText }]
    });
    if (!result) throw new Error('Unsupported page');
    return { ...result, capturedAt: new Date().toISOString() };
  }
  const initial = await capture(false);
  let page = initial;
  show(page);
  if (!page.market && !page.text) {
    include.parentElement.hidden = false;
    include.onchange = async () => {
      include.disabled = true;
      share.disabled = true;
      try {
        if (include.checked) {
          const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
          if (active?.id !== tab.id || active.url !== tab.url) throw new Error('Tab changed');
          page = await capture(true);
        } else {
          page = initial;
        }
        show(page);
      } catch {
        include.checked = false;
        show(initial);
        status.textContent = 'Could not read the text. Reopen ibro on this page.';
      } finally {
        include.disabled = false;
      }
    };
  }
  share.onclick = () => {
    const json = new Blob([JSON.stringify(page)], { type: 'application/json' });
    const url = URL.createObjectURL(json);
    save(url, 'json');
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  png.disabled = false;
  png.onclick = async () => {
    png.disabled = true;
    try {
      const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
      if (active?.id !== tab.id || active.url !== tab.url) throw new Error('Tab changed');
      const image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      save(image, 'png');
    } catch {
      status.textContent = 'Could not save the screenshot. Reopen ibro on this page.';
    } finally {
      png.disabled = false;
    }
  };
}

initialise().catch(() => {
  status.textContent = 'This page is unavailable. Open a public HTTPS page and try again.';
});
