(() => {
'use strict';

// ── Detection ──────────────────────────────────────────────────────────────

function isMarkdownPage() {
  const path = window.location.pathname;
  const isRawGH = window.location.hostname === 'raw.githubusercontent.com';
  if (!/\.(md|markdown|mdx)$/i.test(path) && !isRawGH) return false;
  // Don't transform already-rendered HTML pages (body has many children)
  const kids = document.body ? document.body.children.length : 0;
  return kids <= 3;
}

function getRaw() {
  const pre = document.querySelector('pre');
  return pre ? pre.textContent : document.body.innerText;
}

// ── Syntax highlighting ────────────────────────────────────────────────────

const KEYWORDS = /\b(abstract|async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|null|of|package|private|protected|public|return|static|super|switch|this|throw|try|typeof|undefined|var|void|while|with|yield|and|as|assert|def|del|elif|except|exec|False|finally|global|is|lambda|None|nonlocal|not|or|pass|print|raise|True|with|func|chan|defer|fallthrough|go|map|range|select|struct|type|end|then|do|puts|require|attr_accessor|self)\b/g;

function escHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function highlight(code, lang) {
  // Slot-based highlighter: protect strings/comments first, then apply keywords
  const slots = [];
  const slot = html => { const i = slots.length; slots.push(html); return `\x01${i}\x02`; };
  const wrap = (cls, raw) => slot(`<span class="sh-${cls}">${escHtml(raw)}</span>`);

  let s = code;

  // Block comments
  s = s.replace(/\/\*[\s\S]*?\*\//g,  m => wrap('comment', m));
  // Jinja/template {# ... #}
  s = s.replace(/\{#[\s\S]*?#\}/g,    m => wrap('comment', m));
  // Line comments (// and #)
  s = s.replace(/\/\/.*/g,            m => wrap('comment', m));
  s = s.replace(/#.*/g,               m => wrap('comment', m));
  // Template literals
  s = s.replace(/`[^`]*`/g,           m => wrap('string', m));
  // Double-quoted strings (single-line)
  s = s.replace(/"(?:[^"\\]|\\.)*"/g, m => wrap('string', m));
  // Single-quoted strings (single-line)
  s = s.replace(/'(?:[^'\\]|\\.)*'/g, m => wrap('string', m));

  // HTML-escape the remaining (non-slot) code
  s = escHtml(s);

  // Keywords
  s = s.replace(KEYWORDS, '<span class="sh-keyword">$1</span>');

  // Numbers (after escaping)
  s = s.replace(/\b(0x[\da-fA-F]+|0b[01]+|0o[0-7]+|\d+\.?\d*(?:[eE][+-]?\d+)?)\b/g,
    '<span class="sh-number">$1</span>');

  // Restore slots
  s = s.replace(/\x01(\d+)\x02/g, (_, i) => slots[+i]);

  return s;
}

// ── marked renderer ────────────────────────────────────────────────────────

function buildRenderer() {
  const renderer = new marked.Renderer();

  renderer.code = ({ text, lang }) => {
    const language = (lang || '').toLowerCase().split(/[ \t]/)[0];
    const inner = highlight(text, language);
    const label = language ? `<span class="code-lang">${escHtml(language)}</span>` : '';
    return `<div class="code-block">${label}<pre><code>${inner}</code></pre></div>`;
  };

  renderer.codespan = ({ text }) =>
    `<code>${escHtml(text)}</code>`;

  renderer.link = ({ href, title, tokens }) => {
    const text = tokens.map(t => t.raw || t.text || '').join('');
    const titleAttr = title ? ` title="${escHtml(title)}"` : '';
    const isExt = /^https?:/.test(href);
    const rel = isExt ? ' rel="noopener noreferrer" target="_blank"' : '';
    return `<a href="${href}"${titleAttr}${rel}>${text}</a>`;
  };

  return renderer;
}

// ── TOC ────────────────────────────────────────────────────────────────────

function buildTOC(html) {
  const temp = document.createElement('div');
  temp.innerHTML = html;
  const headings = [...temp.querySelectorAll('h1,h2,h3,h4')];
  if (headings.length < 3) return '';

  let nav = '<nav id="mdr-toc"><div class="toc-title">Contents</div><ul>';
  headings.forEach((h, i) => {
    const id = `mdr-h-${i}`;
    h.id = id;
    const level = parseInt(h.tagName[1]);
    const indent = `style="padding-left:${(level - 1) * 12}px"`;
    nav += `<li ${indent}><a href="#${id}">${h.textContent}</a></li>`;
  });
  nav += '</ul></nav>';

  // Patch IDs back into html
  let patchedHtml = temp.innerHTML;
  return { nav, html: patchedHtml };
}

// ── Render ─────────────────────────────────────────────────────────────────

function getFilename() {
  const parts = window.location.pathname.split('/');
  return decodeURIComponent(parts[parts.length - 1] || 'untitled.md');
}

async function render() {
  const raw = getRaw();
  if (!raw || raw.trim().length < 3) return;

  const { theme = 'light', font = 'sans', fontSize = 16 } =
    await chrome.storage.sync.get(['theme', 'font', 'fontSize']);

  marked.setOptions({ breaks: false, gfm: true });
  const renderer = buildRenderer();

  let html = marked.parse(raw, { renderer });
  const tocResult = buildTOC(html);
  const tocNav = tocResult ? tocResult.nav : '';
  if (tocResult) html = tocResult.html;

  const filename = getFilename();

  document.open();
  document.write(`<!doctype html>
<html data-theme="${theme}" data-font="${font}" style="font-size:${fontSize}px">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(filename)}</title>
<link rel="stylesheet" href="${chrome.runtime.getURL('content.css')}">
</head>
<body>
<div id="mdr-toolbar">
  <span id="mdr-filename" title="${escHtml(filename)}">${escHtml(filename)}</span>
  <div id="mdr-toolbar-btns">
    <button id="mdr-toc-btn" class="tbtn" title="Toggle table of contents">≡</button>
    <button id="mdr-theme-btn" class="tbtn" title="Cycle theme">◑</button>
    <button id="mdr-src-btn" class="tbtn" title="View source">{ }</button>
  </div>
</div>
<div id="mdr-layout" class="${tocNav ? 'has-toc' : ''}">
  ${tocNav}
  <main id="mdr-content">${html}</main>
</div>
<div id="mdr-source" hidden><pre>${escHtml(raw)}</pre></div>
<script>
(function(){
  const themes = ['light','dark','sepia'];
  let ti = themes.indexOf(document.documentElement.dataset.theme);
  if (ti < 0) ti = 0;

  document.getElementById('mdr-theme-btn').addEventListener('click', () => {
    ti = (ti + 1) % themes.length;
    document.documentElement.dataset.theme = themes[ti];
    chrome.storage.sync.set({ theme: themes[ti] });
  });

  const toc = document.getElementById('mdr-toc');
  document.getElementById('mdr-toc-btn').addEventListener('click', () => {
    if (toc) toc.classList.toggle('toc-hidden');
  });

  let srcVisible = false;
  const content = document.getElementById('mdr-content');
  const source  = document.getElementById('mdr-source');
  document.getElementById('mdr-src-btn').addEventListener('click', () => {
    srcVisible = !srcVisible;
    content.hidden = srcVisible;
    source.hidden = !srcVisible;
  });

  // Smooth scroll for TOC links
  document.querySelectorAll('#mdr-toc a').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      const target = document.querySelector(a.getAttribute('href'));
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
})();
<\/script>
</body></html>`);
  document.close();
}

// ── Boot ───────────────────────────────────────────────────────────────────

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { if (isMarkdownPage()) render(); });
} else {
  if (isMarkdownPage()) render();
}

})();
