'use strict';

function isEpub(item) {
  const url  = (item.url      || '').toLowerCase().split('?')[0];
  const name = (item.filename || '').toLowerCase();
  const mime = (item.mime     || '').toLowerCase();
  return url.endsWith('.epub') || name.endsWith('.epub') || mime === 'application/epub+zip';
}

// ── Shared IndexedDB (also readable by reader.html) ────────────────────────

function openDb() {
  return new Promise((res, rej) => {
    const req = indexedDB.open('epub-reader-db', 1);
    req.onupgradeneeded = e => e.target.result.createObjectStore('pending');
    req.onsuccess = e => res(e.target.result);
    req.onerror   = () => rej(req.error);
  });
}

async function storeBuffer(key, buffer, url) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const tx = db.transaction('pending', 'readwrite');
    tx.objectStore('pending').put({ buffer, url }, key);
    tx.oncomplete = res;
    tx.onerror    = () => rej(tx.error);
  });
}

// ── Intercept EPUB downloads ───────────────────────────────────────────────

chrome.downloads.onCreated.addListener(async (item) => {
  if (!isEpub(item)) return;

  // Stop the automatic download
  try { await chrome.downloads.cancel(item.id); } catch {}
  try { await chrome.downloads.erase({ id: item.id }); } catch {}

  // Service workers cannot fetch file:// URLs — open the drop zone directly
  if (item.url.startsWith('file://')) {
    const filename = item.url.split('/').pop().split('?')[0];
    chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') + '?hint=' + encodeURIComponent(decodeURIComponent(filename)) });
    return;
  }

  const key = 'epub_' + Date.now() + '_' + item.id;

  try {
    const resp = await fetch(item.url);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const buffer = await resp.arrayBuffer();
    await storeBuffer(key, buffer, item.url);
    chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') + '?bookKey=' + key });
  } catch {
    // Fetch failed — open reader for manual drop
    chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') });
  }
});
