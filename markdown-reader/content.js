(() => {
'use strict';

// ── Detection ──────────────────────────────────────────────────────────────

function isMarkdownPage() {
  const path = window.location.pathname;
  const isRawGH = window.location.hostname === 'raw.githubusercontent.com';
  if (!/\.(md|markdown|mdx)$/i.test(path) && !isRawGH) return false;

  // Chrome displays plain text files as: <body><pre>...content...</pre></body>
  // If the page has a lot of children it's already a rendered HTML page — skip.
  const pre = document.querySelector('pre');
  const kids = document.body ? document.body.children.length : 99;
  return !!(pre || kids <= 3);
}

function getRaw() {
  const pre = document.querySelector('pre');
  return pre ? pre.textContent : (document.body ? document.body.innerText : '');
}

// ── Syntax highlighting ────────────────────────────────────────────────────

const KEYWORDS = /\b(abstract|async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|package|private|protected|public|return|static|super|switch|this|throw|try|typeof|undefined|var|void|while|with|yield|and|as|assert|def|del|elif|except|exec|False|global|is|lambda|None|nonlocal|not|or|pass|print|raise|True|func|chan|defer|fallthrough|go|map|range|select|struct|type|end|then|puts|require|attr_accessor|self)\b/g;

function escHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function highlight(code) {
  const slots = [];
  const slot = html => { const i = slots.length; slots.push(html); return `\x01${i}\x02`; };
  const wrap = (cls, raw) => slot(`<span class="sh-${cls}">${escHtml(raw)}</span>`);

  let s = code;
  s = s.replace(/\/\*[\s\S]*?\*\//g,  m => wrap('comment', m));
  s = s.replace(/\{#[\s\S]*?#\}/g,    m => wrap('comment', m));
  s = s.replace(/\/\/.*/g,            m => wrap('comment', m));
  s = s.replace(/#.*/g,               m => wrap('comment', m));
  s = s.replace(/`[^`]*`/g,           m => wrap('string', m));
  s = s.replace(/"(?:[^"\\]|\\.)*"/g, m => wrap('string', m));
  s = s.replace(/'(?:[^'\\]|\\.)*'/g, m => wrap('string', m));

  s = escHtml(s);
  s = s.replace(KEYWORDS, '<span class="sh-keyword">$1</span>');
  s = s.replace(/\b(0x[\da-fA-F]+|0b[01]+|0o[0-7]+|\d+\.?\d*(?:[eE][+-]?\d+)?)\b/g,
    '<span class="sh-number">$1</span>');
  s = s.replace(/\x01(\d+)\x02/g, (_, i) => slots[+i]);
  return s;
}

// ── marked renderer ────────────────────────────────────────────────────────

function buildRenderer() {
  const renderer = new marked.Renderer();

  // marked v9.1.6 uses the classic (pre-v10) signature: renderer methods receive
  // individual string arguments, not a token object.
  // codespan(text)       — text is already HTML-escaped by marked
  // link(href, title, text) — text is already-rendered HTML
  // code(code, lang, escaped) — code is raw, lang is the language hint

  renderer.code = (code, lang) => {
    const language = (lang || '').toLowerCase().split(/[ \t]/)[0];
    const inner = highlight(code);
    const label = language ? `<span class="code-lang">${escHtml(language)}</span>` : '';
    return `<div class="code-block">${label}<pre><code>${inner}</code></pre></div>`;
  };

  renderer.codespan = (text) => `<code>${text}</code>`;

  renderer.link = (href, title, text) => {
    const titleAttr = title ? ` title="${escHtml(title)}"` : '';
    const isExt = /^https?:/.test(href || '');
    return `<a href="${href || ''}"${titleAttr}${isExt ? ' rel="noopener noreferrer" target="_blank"' : ''}>${text}</a>`;
  };

  return renderer;
}

// ── TOC ────────────────────────────────────────────────────────────────────

function buildTOC(html) {
  const temp = document.createElement('div');
  temp.innerHTML = html;
  const headings = [...temp.querySelectorAll('h1,h2,h3,h4')];
  if (headings.length < 3) return null;

  let nav = '<nav id="mdr-toc"><div class="toc-title">Contents</div><ul>';
  headings.forEach((h, i) => {
    h.id = `mdr-h-${i}`;
    const level = parseInt(h.tagName[1]);
    nav += `<li style="padding-left:${(level - 1) * 12}px"><a href="#mdr-h-${i}">${h.textContent}</a></li>`;
  });
  nav += '</ul></nav>';

  return { nav, html: temp.innerHTML };
}

// ── Render (DOM-mutation, no document.open) ────────────────────────────────

function getFilename() {
  const parts = window.location.pathname.split('/');
  return decodeURIComponent(parts[parts.length - 1] || 'document.md');
}

async function render() {
  const raw = getRaw();
  if (!raw || raw.trim().length < 3) return;

  const { theme = 'light', font = 'sans', fontSize = 16 } =
    await chrome.storage.sync.get(['theme', 'font', 'fontSize']);

  const renderer = buildRenderer();
  let html = marked.parse(raw, { renderer, gfm: true, breaks: false });
  const tocResult = buildTOC(html);
  const tocNav  = tocResult ? tocResult.nav : '';
  if (tocResult) html = tocResult.html;

  const filename = getFilename();

  // Apply theme tokens to the root element (the manifest-injected CSS reads these)
  const root = document.documentElement;
  root.classList.add('mdr-active');
  root.dataset.theme = theme;
  root.dataset.font  = font;
  root.style.fontSize = fontSize + 'px';

  // Ensure viewport meta exists
  if (!document.querySelector('meta[name="viewport"]')) {
    const m = document.createElement('meta');
    m.name = 'viewport'; m.content = 'width=device-width,initial-scale=1';
    document.head.appendChild(m);
  }

  document.title = filename;

  // Rebuild body content without touching <head> (keeps manifest-injected CSS)
  document.body.innerHTML = `
    <div id="mdr-toolbar">
      <span id="mdr-filename" title="${escHtml(filename)}">${escHtml(filename)}</span>
      <div id="mdr-toolbar-btns">
        <button id="mdr-toc-btn" class="tbtn" title="Toggle contents">≡</button>
        <button id="mdr-theme-btn" class="tbtn" title="Cycle theme">◑</button>
        <button id="mdr-src-btn" class="tbtn" title="View source">{ }</button>
      </div>
    </div>
    <div id="mdr-layout" class="${tocNav ? 'has-toc' : ''}">
      ${tocNav}
      <main id="mdr-content">${html}</main>
    </div>
    <div id="mdr-source" hidden><pre>${escHtml(raw)}</pre></div>
  `;
  document.body.style.margin = '0';

  // Record this file in recently-read list (stored locally, max 20)
  chrome.storage.local.get(['recent'], ({ recent = [] }) => {
    const entry = { url: window.location.href, title: filename, ts: Date.now() };
    const updated = [entry, ...recent.filter(r => r.url !== entry.url)].slice(0, 20);
    chrome.storage.local.set({ recent: updated });
  });

  // Wire up controls from the content-script context (has chrome.storage access)
  const themes = ['light', 'dark', 'sepia', 'gray', 'nord'];
  const themeBtn = document.getElementById('mdr-theme-btn');
  themeBtn.dataset.ti = String(Math.max(0, themes.indexOf(theme)));

  themeBtn.addEventListener('click', () => {
    const next = (Number(themeBtn.dataset.ti) + 1) % themes.length;
    themeBtn.dataset.ti = String(next);
    root.dataset.theme = themes[next];
    chrome.storage.sync.set({ theme: themes[next] });
  });

  const toc = document.getElementById('mdr-toc');
  document.getElementById('mdr-toc-btn').addEventListener('click', () => {
    if (toc) toc.classList.toggle('toc-hidden');
  });

  let srcOn = false;
  const content = document.getElementById('mdr-content');
  const srcDiv  = document.getElementById('mdr-source');
  document.getElementById('mdr-src-btn').addEventListener('click', () => {
    srcOn = !srcOn;
    content.hidden = srcOn;
    srcDiv.hidden  = !srcOn;
  });

  document.querySelectorAll('#mdr-toc a').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      document.querySelector(a.getAttribute('href'))
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

// ── Live settings updates from popup ──────────────────────────────────────

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  const root = document.documentElement;
  if (changes.theme)    root.dataset.theme      = changes.theme.newValue;
  if (changes.font)     root.dataset.font       = changes.font.newValue;
  if (changes.fontSize) root.style.fontSize     = changes.fontSize.newValue + 'px';
  // Keep the toolbar theme-cycle button in sync
  if (changes.theme) {
    const themes = ['light', 'dark', 'sepia', 'gray', 'nord'];
    const ti = themes.indexOf(changes.theme.newValue);
    if (ti >= 0) {
      const btn = document.getElementById('mdr-theme-btn');
      if (btn) btn.dataset.ti = ti;
    }
  }
});

// ── Boot ───────────────────────────────────────────────────────────────────

function boot() { if (isMarkdownPage()) render(); }

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}

})();
