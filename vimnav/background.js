importScripts('commands.js');

const { DEFAULT_SETTINGS } = globalThis.VIMNAV;

async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await chrome.storage.sync.get(null)) };
}

// Inject into tabs that were already open, so the extension works without reloading them.
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (!/^(https?|file|ftp):/.test(t.url || '')) continue;
    const target = { tabId: t.id, allFrames: true };
    chrome.scripting.insertCSS({ target, files: ['content.css'] }).catch(() => {});
    chrome.scripting.executeScript({ target, files: ['commands.js', 'content.js'] }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;
  handle(msg, sender).then(
    (r) => sendResponse(r ?? null),
    (e) => { console.warn('[vimnav]', msg, e); sendResponse({ error: String(e?.message || e) }); },
  );
  return true;
});

async function handle(msg, sender) {
  const tab = sender.tab;
  switch (msg.type) {
    case 'suggest': return suggest(msg.kind, msg.query || '', tab);
    case 'toTop':
      if (tab) await chrome.tabs.sendMessage(tab.id, msg.msg, { frameId: 0 });
      return null;
    case 'cmd': return runCommand(msg.name, msg, tab);
  }
  return null;
}

// ------------------------------------------------------------------ URLs & search

function parseKeywords(text) {
  const out = {};
  for (const raw of (text || '').split('\n')) {
    const m = raw.trim().match(/^(\S+?):\s+(\S+)(?:\s+(.+))?$/);
    if (m) out[m[1]] = { url: m[2], name: m[3] || m[1] };
  }
  return out;
}
const fill = (tpl, q) => (tpl.includes('%s') ? tpl.replace(/%s/g, encodeURIComponent(q)) : tpl + encodeURIComponent(q));
const engineName = (tpl) => {
  try { return new URL(tpl.replace(/%s/g, 'x')).hostname.replace(/^www\./, ''); } catch { return 'web'; }
};

function looksLikeUrl(text) {
  if (/\s/.test(text)) return null;
  if (/^[a-z][\w+.-]*:\/\//i.test(text) || /^(about|chrome|data|file|view-source|mailto):/i.test(text)) return text;
  if (/^localhost(:\d+)?(\/|$)/i.test(text) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(text)) return 'http://' + text;
  if (/^[^\s/:]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(text)) return 'https://' + text;
  return null;
}

// Returns { url, title, type } for whatever was typed into the omnibar.
function resolveInput(text, s) {
  text = (text || '').trim();
  if (!text) return null;
  const url = looksLikeUrl(text);
  if (url) return { url, title: `Open ${url}`, type: 'url' };
  const [first, ...rest] = text.split(/\s+/);
  const kw = parseKeywords(s.searchKeywords)[first];
  if (kw && rest.length) {
    const q = rest.join(' ');
    return { url: fill(kw.url, q), title: `Search ${kw.name}: ${q}`, type: 'search' };
  }
  const tpl = s.searchEngine || DEFAULT_SETTINGS.searchEngine;
  return { url: fill(tpl, text), title: `Search ${engineName(tpl)}: ${text}`, type: 'search' };
}

// ------------------------------------------------------------------ suggestions

function score(words, title = '', url = '') {
  if (!words.length) return 1;
  const t = title.toLowerCase();
  const u = url.toLowerCase();
  let sc = 0;
  for (const w of words) {
    const ti = t.indexOf(w);
    const ui = u.indexOf(w);
    if (ti < 0 && ui < 0) return 0;
    if (ti >= 0) sc += 2 + (ti === 0 || /\W/.test(t[ti - 1]) ? 1 : 0);
    if (ui >= 0) sc += 1 + (ui < 30 ? 0.5 : 0);
  }
  return sc;
}

async function allBookmarks() {
  const out = [];
  const walk = (nodes, path) => {
    for (const n of nodes) {
      if (n.url) out.push({ title: n.title, url: n.url, path, added: n.dateAdded || 0 });
      if (n.children) walk(n.children, n.title ? [...path, n.title] : path);
    }
  };
  walk(await chrome.bookmarks.getTree(), []);
  return out;
}

async function suggest(kind, query, tab) {
  const s = await getSettings();
  const q = query.trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);

  if (kind === 'tabs') {
    const tabs = await chrome.tabs.query({});
    tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    const cur = tabs.findIndex((t) => t.id === tab?.id);
    if (cur >= 0) tabs.push(tabs.splice(cur, 1)[0]); // current tab last
    const scored = tabs.map((t) => ({ t, sc: score(words, t.title, t.url) })).filter((x) => x.sc > 0);
    if (words.length) scored.sort((a, b) => b.sc - a.sc);
    return scored.slice(0, 30).map(({ t }) => ({ type: 'tab', title: t.title, url: t.url, tabId: t.id }));
  }

  const bookmarks = (await allBookmarks())
    .map((b) => ({ b, sc: score(words, `${b.title} ${b.path.join(' ')}`, b.url) }))
    .filter((x) => x.sc > 0);
  if (words.length) bookmarks.sort((a, b) => b.sc - a.sc);
  else bookmarks.sort((a, b) => b.b.added - a.b.added);

  if (kind === 'bookmarks') {
    return bookmarks.slice(0, 30).map(({ b }) => ({ type: 'bookmark', title: b.title, url: b.url }));
  }

  // kind === 'all'
  const out = [];
  const seen = new Set();
  const push = (it) => {
    if (!it.url || seen.has(it.url)) return;
    seen.add(it.url);
    out.push(it);
  };
  if (q) {
    const r = resolveInput(q, s);
    out.push(r);
    seen.add(r.url);
    const tabs = (await chrome.tabs.query({}))
      .filter((t) => t.id !== tab?.id)
      .map((t) => ({ t, sc: score(words, t.title, t.url) }))
      .filter((x) => x.sc > 0)
      .sort((a, b) => b.sc - a.sc);
    for (const { t } of tabs.slice(0, 3)) push({ type: 'tab', title: t.title, url: t.url, tabId: t.id });
    for (const { b } of bookmarks.slice(0, 4)) push({ type: 'bookmark', title: b.title, url: b.url });
  }
  const hist = await chrome.history.search({ text: q, maxResults: q ? 200 : 15, startTime: 0 });
  const now = Date.now();
  const ranked = hist
    .map((h) => {
      const sc = score(words, h.title, h.url);
      const recency = now - (h.lastVisitTime || 0) < 7 * 864e5 ? 1 : 0;
      return { h, sc: sc && sc + Math.log1p(h.visitCount || 0) * 0.6 + recency };
    })
    .filter((x) => x.sc > 0);
  if (q) ranked.sort((a, b) => b.sc - a.sc);
  for (const { h } of ranked) {
    if (out.length >= 14) break;
    push({ type: 'history', title: h.title || h.url, url: h.url });
  }
  return out;
}

// ------------------------------------------------------------------ clipboard (via offscreen document)

let creatingOffscreen = null;
async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (ctx.length) return;
  creatingOffscreen ||= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['CLIPBOARD'],
    justification: 'Copy and paste for the yank and paste commands',
  }).finally(() => { creatingOffscreen = null; });
  await creatingOffscreen;
}
async function clipboardWrite(text) {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'copy', text: String(text ?? '') });
  return !!r?.ok;
}
async function clipboardRead() {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'paste' });
  return r?.text || '';
}

// ------------------------------------------------------------------ tab commands

const ZOOM_LEVELS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const windowTabs = (tab) => chrome.tabs.query({ windowId: tab.windowId });

async function activate(tabId) {
  const t = await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
}

async function selectRelative(tab, delta) {
  const tabs = await windowTabs(tab);
  const i = tabs.findIndex((t) => t.id === tab.id);
  const n = tabs.length;
  await chrome.tabs.update(tabs[(((i + delta) % n) + n) % n].id, { active: true });
}

async function openUrl(url, { newTab, background } = {}, tab) {
  if (!url || /^javascript:/i.test(url)) return;
  if (newTab || !tab) {
    await chrome.tabs.create({ url, active: !background, openerTabId: tab?.id, windowId: tab?.windowId });
  } else {
    await chrome.tabs.update(tab.id, { url });
  }
}

function scrollWhenLoaded(tabId, x, y) {
  const send = () => chrome.tabs.sendMessage(tabId, { type: 'scrollTo', x, y }, { frameId: 0 }).catch(() => {});
  const listener = (id, info) => {
    if (id !== tabId || info.status !== 'complete') return;
    chrome.tabs.onUpdated.removeListener(listener);
    send();
  };
  chrome.tabs.onUpdated.addListener(listener);
}

async function runCommand(name, a, tab) {
  const count = Math.max(1, a.count || 1);
  switch (name) {
    case 'nextTab': return selectRelative(tab, count);
    case 'prevTab': return selectRelative(tab, -count);
    case 'firstTab': {
      const tabs = await windowTabs(tab);
      return chrome.tabs.update(tabs[Math.min(count, tabs.length) - 1].id, { active: true });
    }
    case 'lastTab': {
      const tabs = await windowTabs(tab);
      return chrome.tabs.update(tabs[tabs.length - 1].id, { active: true });
    }
    case 'previousTab': {
      const tabs = (await windowTabs(tab)).filter((t) => t.id !== tab.id);
      tabs.sort((x, y) => (y.lastAccessed || 0) - (x.lastAccessed || 0));
      if (tabs[0]) await chrome.tabs.update(tabs[0].id, { active: true });
      return null;
    }
    case 'newTab': return chrome.tabs.create({ index: tab.index + 1, openerTabId: tab.id });
    case 'closeTab': {
      const tabs = await windowTabs(tab);
      const i = tabs.findIndex((t) => t.id === tab.id);
      return chrome.tabs.remove(tabs.slice(i, i + count).map((t) => t.id));
    }
    case 'closeOtherTabs': {
      const tabs = await windowTabs(tab);
      return chrome.tabs.remove(tabs.filter((t) => t.id !== tab.id && !t.pinned).map((t) => t.id));
    }
    case 'restoreTab':
      for (let i = 0; i < count; i++) await chrome.sessions.restore().catch(() => {});
      return null;
    case 'duplicateTab':
      for (let i = 0; i < count; i++) await chrome.tabs.duplicate(tab.id);
      return null;
    case 'moveTab': {
      const tabs = await windowTabs(tab);
      const index = Math.max(0, Math.min(tabs.length - 1, tab.index + (a.delta || 0)));
      return chrome.tabs.move(tab.id, { index }).catch(() => {});
    }
    case 'moveTabToNewWindow': return chrome.windows.create({ tabId: tab.id });
    case 'togglePin': return chrome.tabs.update(tab.id, { pinned: !tab.pinned });
    case 'toggleMute': {
      const muted = !tab.mutedInfo?.muted;
      await chrome.tabs.update(tab.id, { muted });
      return { muted };
    }
    case 'reload': return chrome.tabs.reload(tab.id, { bypassCache: !!a.hard });
    case 'zoom': {
      let z = await chrome.tabs.getZoom(tab.id);
      if (!a.dir) z = 1;
      for (let i = 0; i < Math.abs(a.dir || 0); i++) {
        z = a.dir > 0
          ? ZOOM_LEVELS.find((l) => l > z + 0.01) ?? ZOOM_LEVELS.at(-1)
          : [...ZOOM_LEVELS].reverse().find((l) => l < z - 0.01) ?? ZOOM_LEVELS[0];
      }
      return chrome.tabs.setZoom(tab.id, z);
    }
    case 'viewSource':
      return chrome.tabs.create({ url: 'view-source:' + tab.url, index: tab.index + 1, openerTabId: tab.id });
    case 'openOptions': return chrome.runtime.openOptionsPage();
    case 'activateTab': return activate(a.tabId);
    case 'openUrl': {
      const url = a.url || resolveInput(a.text, await getSettings())?.url;
      return openUrl(url, a, tab);
    }
    case 'copy': return { ok: await clipboardWrite(a.text) };
    case 'copyTabUrl': return { ok: await clipboardWrite(tab.url), text: tab.url };
    case 'openClipboard': {
      const lines = (await clipboardRead()).split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return { ok: false };
      const s = await getSettings();
      for (const [i, line] of lines.entries()) {
        const url = resolveInput(line, s)?.url;
        await openUrl(url, { newTab: a.newTab || i > 0, background: i > 0 }, tab);
      }
      return { ok: true };
    }
    case 'setGlobalMark': {
      const { globalMarks = {} } = await chrome.storage.local.get('globalMarks');
      globalMarks[a.mark] = { url: tab.url, x: a.x, y: a.y };
      await chrome.storage.local.set({ globalMarks });
      return { ok: true };
    }
    case 'gotoGlobalMark': {
      const { globalMarks = {} } = await chrome.storage.local.get('globalMarks');
      const m = globalMarks[a.mark];
      if (!m) return { ok: false };
      const base = m.url.split('#')[0];
      const existing = (await chrome.tabs.query({})).find((t) => (t.url || '').split('#')[0] === base);
      if (existing) {
        await activate(existing.id);
        chrome.tabs.sendMessage(existing.id, { type: 'scrollTo', x: m.x, y: m.y }, { frameId: 0 }).catch(() => {});
      } else {
        const t = await chrome.tabs.create({ url: m.url, openerTabId: tab.id });
        scrollWhenLoaded(t.id, m.x, m.y);
      }
      return { ok: true };
    }
  }
  return null;
}
