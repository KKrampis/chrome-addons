'use strict';

function esc(s) {
  return (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

document.getElementById('open-btn').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') });
  window.close();
});

chrome.storage.local.get(['recentEpubs'], ({ recentEpubs = [] }) => {
  const list = document.getElementById('recent-list');
  if (!recentEpubs.length) {
    list.innerHTML = '<div class="empty">No books read yet</div>';
    return;
  }
  list.innerHTML = recentEpubs.map(e => `
    <div class="recent-item">
      <span class="recent-title">${esc(e.title)}</span>
      <span class="recent-meta">${esc(e.author || 'Unknown author')} · Ch ${(e.chapter || 0) + 1}</span>
    </div>
  `).join('');
  list.querySelectorAll('.recent-item').forEach(item => {
    item.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('reader.html') });
      window.close();
    });
  });
});
