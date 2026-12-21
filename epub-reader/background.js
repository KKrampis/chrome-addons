'use strict';

function isEpub(item) {
  const url      = (item.url      || '').toLowerCase().split('?')[0];
  const filename = (item.filename || '').toLowerCase();
  const mime     = (item.mime     || '').toLowerCase();
  return url.endsWith('.epub')
      || filename.endsWith('.epub')
      || mime === 'application/epub+zip'
      || mime === 'application/octet-stream' && url.endsWith('.epub');
}

chrome.downloads.onCreated.addListener(async (item) => {
  if (!isEpub(item)) return;

  // Cancel and erase the automatic download, then open it in the reader instead
  try { await chrome.downloads.cancel(item.id); } catch {}
  try { await chrome.downloads.erase({ id: item.id }); } catch {}

  const readerUrl = chrome.runtime.getURL('reader.html')
    + '?src=' + encodeURIComponent(item.url);
  chrome.tabs.create({ url: readerUrl });
});
