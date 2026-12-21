const themeGroup  = document.getElementById('themeGroup');
const fontGroup   = document.getElementById('fontGroup');
const fontSlider  = document.getElementById('fontSize');
const sizeVal     = document.getElementById('sizeVal');

function setActive(group, val) {
  group.querySelectorAll('.opt').forEach(b => b.classList.toggle('active', b.dataset.val === val));
}

function save(key, val) {
  chrome.storage.sync.set({ [key]: val });
}

themeGroup.querySelectorAll('.opt').forEach(btn => {
  btn.addEventListener('click', () => {
    setActive(themeGroup, btn.dataset.val);
    save('theme', btn.dataset.val);
  });
});

fontGroup.querySelectorAll('.opt').forEach(btn => {
  btn.addEventListener('click', () => {
    setActive(fontGroup, btn.dataset.val);
    save('font', btn.dataset.val);
  });
});

fontSlider.addEventListener('input', () => {
  sizeVal.textContent = fontSlider.value;
  save('fontSize', Number(fontSlider.value));
});

chrome.storage.sync.get(['theme', 'font', 'fontSize'], ({ theme = 'light', font = 'sans', fontSize = 16 }) => {
  setActive(themeGroup, theme);
  setActive(fontGroup, font);
  fontSlider.value = fontSize;
  sizeVal.textContent = fontSize;
});

// ── Recently read ──────────────────────────────────────────────────────────

function esc(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function parseEntry(entry) {
  try {
    const u = new URL(entry.url);
    const parts = u.pathname.split('/').filter(Boolean);
    const name = decodeURIComponent(parts[parts.length - 1] || entry.url);
    const dir  = parts.length > 1
      ? decodeURIComponent(parts[parts.length - 2])
      : (u.hostname || 'local');
    return { name, dir, url: entry.url };
  } catch {
    return { name: entry.title || entry.url, dir: '', url: entry.url };
  }
}

function renderRecent(recent) {
  const list = document.getElementById('recentList');
  if (!recent || recent.length === 0) {
    list.innerHTML = '<div class="recent-empty">No files read yet</div>';
    return;
  }
  list.innerHTML = recent.map(entry => {
    const { name, dir, url } = parseEntry(entry);
    return `<div class="recent-item" data-url="${esc(url)}">
      <span class="recent-name">${esc(name)}</span>
      <span class="recent-sub">${esc(dir)}</span>
    </div>`;
  }).join('');

  list.querySelectorAll('.recent-item').forEach(item => {
    item.addEventListener('click', () => {
      chrome.tabs.create({ url: item.dataset.url });
    });
  });
}

chrome.storage.local.get(['recent'], ({ recent = [] }) => renderRecent(recent));

document.getElementById('clearRecent').addEventListener('click', () => {
  chrome.storage.local.set({ recent: [] });
  renderRecent([]);
});
