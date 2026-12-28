const { DEFAULT_SETTINGS } = globalThis.VIMNAV;
const $ = (id) => document.getElementById(id);
const globToRegex = (g) => new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  let url;
  try { url = new URL(tab?.url || ''); } catch { /* ignore */ }
  if (!url || !/^(https?|file|ftp):$/.test(url.protocol)) {
    $('host').textContent = 'Not available on this page';
    $('toggleRow').hidden = true;
    $('note').textContent = 'Chrome does not let extensions run on browser pages or the Web Store.';
    return;
  }
  $('host').textContent = url.host || url.href;
  const pattern = `*://${url.host}/*`;
  const { excludedUrls = DEFAULT_SETTINGS.excludedUrls } = await chrome.storage.sync.get('excludedUrls');
  const lines = excludedUrls.split('\n');
  const matching = (l) => {
    const pat = l.trim().split(/\s+/)[0];
    if (!pat || pat.startsWith('#')) return false;
    try { return globToRegex(pat).test(tab.url); } catch { return false; }
  };
  $('enabled').checked = !lines.some(matching);
  $('enabled').addEventListener('change', async (e) => {
    const kept = lines.filter((l) => !matching(l));
    if (!e.target.checked) kept.push(pattern);
    const next = kept.filter((l, i) => l.trim() || i < kept.length - 1).join('\n');
    lines.splice(0, lines.length, ...next.split('\n'));
    await chrome.storage.sync.set({ excludedUrls: next });
  });
}
init();
