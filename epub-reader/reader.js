'use strict';

// ── State ──────────────────────────────────────────────────────────────────

let book = null;
let chapterIdx = 0;

const THEMES = ['light', 'dark', 'sepia', 'gray', 'nord', 'mocha'];
let settings = { theme: 'dark', font: 'sans', fontSize: 16 };
let themeIdx = 1;

// ── EPUB: container → OPF path ─────────────────────────────────────────────

function parseContainer(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return doc.querySelector('rootfile')?.getAttribute('full-path') || 'OEBPS/content.opf';
}

// ── EPUB: OPF → metadata, manifest, spine ──────────────────────────────────

function parseOpf(xml, opfDir) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');

  const title  = doc.querySelector('metadata title,  metadata *|title')?.textContent?.trim()   || 'Unknown Title';
  const author = doc.querySelector('metadata creator, metadata *|creator')?.textContent?.trim() || '';

  const manifest = {};
  doc.querySelectorAll('manifest item').forEach(item => {
    const id   = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    manifest[id] = {
      href,
      type:  item.getAttribute('media-type') || '',
      path:  resolvePath(opfDir, href),
      props: item.getAttribute('properties') || '',
    };
  });

  const spine = [...doc.querySelectorAll('spine itemref')]
    .map(ref => manifest[ref.getAttribute('idref')])
    .filter(Boolean);

  return { metadata: { title, author }, manifest, spine };
}

// ── EPUB: TOC (EPUB3 nav.xhtml or EPUB2 toc.ncx) ──────────────────────────

async function parseToc(zip, manifest, opfDir) {
  // EPUB 3: item with properties="nav"
  const navItem = Object.values(manifest).find(m => m.props.split(/\s+/).includes('nav'));
  if (navItem) {
    const f = zip.file(navItem.path);
    if (f) {
      const html = await f.async('text');
      const navDir = navItem.path.includes('/') ? navItem.path.split('/').slice(0,-1).join('/') : '';
      return parseNavDoc(html, navDir);
    }
  }

  // EPUB 2: toc.ncx
  const ncxItem = Object.values(manifest).find(m =>
    m.type === 'application/x-dtbncx+xml' || m.href.endsWith('.ncx'));
  if (ncxItem) {
    const f = zip.file(ncxItem.path);
    if (f) {
      const xml = await f.async('text');
      return parseNcx(xml, opfDir);
    }
  }

  return [];
}

function parseNavDoc(html, navDir) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const nav = doc.querySelector(
    'nav[epub\\:type~="toc"], nav[epub\\:type="toc"], nav[role="doc-toc"], nav#toc, nav');
  if (!nav) return [];

  const items = [];
  function walk(list, depth) {
    if (!list) return;
    for (const li of list.children) {
      const a = li.querySelector(':scope > a, :scope > span > a');
      if (a) {
        const src = a.getAttribute('href') || '';
        const cleanSrc = src.split('#')[0];
        const anchor   = src.split('#')[1] || '';
        items.push({
          label: a.textContent.trim(),
          path: cleanSrc ? resolvePath(navDir, cleanSrc) : '',
          anchor,
          depth,
        });
      }
      walk(li.querySelector(':scope > ol'), depth + 1);
    }
  }
  walk(nav.querySelector('ol'), 0);
  return items;
}

function parseNcx(xml, opfDir) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const items = [];

  function walk(points, depth) {
    for (const np of points) {
      const label = np.querySelector('navLabel text')?.textContent?.trim() || '';
      const src   = np.querySelector('content')?.getAttribute('src') || '';
      if (label && src) {
        const cleanSrc = src.split('#')[0];
        items.push({
          label,
          path:   resolvePath(opfDir, cleanSrc),
          anchor: src.split('#')[1] || '',
          depth,
        });
      }
      walk([...np.querySelectorAll(':scope > navPoint')], depth + 1);
    }
  }
  walk([...doc.querySelectorAll('navMap > navPoint')], 0);
  return items;
}

// ── Path helpers ───────────────────────────────────────────────────────────

function resolvePath(base, rel) {
  if (!rel) return base || '';
  if (rel.startsWith('/')) return rel.replace(/^\/+/, '');
  const parts = (base || '').split('/').filter(Boolean);
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

// ── Theme CSS injected into each chapter iframe ────────────────────────────

const PALETTES = {
  light: { bg: '#fafafa', text: '#1a1a1a', link: '#0969da', code: '#f0f0f0', quote: '#57606a' },
  dark:  { bg: '#0d1117', text: '#e6edf3', link: '#58a6ff', code: '#161b22', quote: '#8b949e' },
  sepia: { bg: '#f8f4e9', text: '#3d2b1f', link: '#7c4f1e', code: '#ede8da', quote: '#7a5c3d' },
  gray:  { bg: '#22272e', text: '#adbac7', link: '#539bf5', code: '#2d333b', quote: '#768390' },
  nord:  { bg: '#2e3440', text: '#d8dee9', link: '#88c0d0', code: '#3b4252', quote: '#81a1c1' },
  mocha: { bg: '#1e1e2e', text: '#cdd6f4', link: '#89b4fa', code: '#181825', quote: '#a6adc8' },
};

const FONT_STACKS = {
  sans:  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif",
  serif: "Georgia, 'Times New Roman', Palatino, serif",
  mono:  "'JetBrains Mono', 'Fira Code', Consolas, 'Courier New', monospace",
};

function buildThemeCss(theme, font, fontSize) {
  const p = PALETTES[theme] || PALETTES.dark;
  const f = FONT_STACKS[font] || FONT_STACKS.sans;
  return `
html { scroll-behavior: smooth; }
body {
  background: ${p.bg} !important;
  color: ${p.text} !important;
  font-family: ${f} !important;
  font-size: ${fontSize}px !important;
  line-height: 1.8 !important;
  max-width: 68ch !important;
  margin: 0 auto !important;
  padding: 32px 24px 80px !important;
  word-wrap: break-word !important;
}
h1,h2,h3,h4,h5,h6 { color: ${p.text} !important; line-height: 1.3 !important; margin: 1.5em 0 0.5em !important; }
p  { margin-bottom: 1em !important; }
a  { color: ${p.link} !important; text-decoration: none !important; }
a:hover { text-decoration: underline !important; }
code, kbd, samp { background: ${p.code} !important; color: ${p.text} !important;
  font-family: 'JetBrains Mono', Consolas, monospace !important;
  border-radius: 4px !important; padding: .15em .4em !important; font-size: .9em !important; }
pre  { background: ${p.code} !important; padding: 1em !important; border-radius: 6px !important;
  overflow-x: auto !important; }
pre code { padding: 0 !important; }
blockquote { border-left: 3px solid ${p.link} !important; margin: 1em 0 !important;
  padding: .4em 1em !important; color: ${p.quote} !important; }
blockquote > p { margin: 0 !important; }
img  { max-width: 100% !important; height: auto !important; border-radius: 4px !important; display: block !important; margin: 1em auto !important; }
hr   { border: none !important; border-top: 1px solid ${p.text}33 !important; margin: 2em 0 !important; }
table { border-collapse: collapse !important; width: 100% !important; margin: 1em 0 !important; }
th,td { border: 1px solid ${p.text}33 !important; padding: .5em .8em !important; color: ${p.text} !important; text-align: left !important; }
th { background: ${p.code} !important; font-weight: 600 !important; }
ul,ol { padding-left: 1.6em !important; margin-bottom: 1em !important; }
li { margin-bottom: .2em !important; color: ${p.text} !important; }
span, div, section, article, aside, main, header, footer, nav {
  color: inherit !important;
  background: transparent !important;
}
`;
}

// ── Blob URL cache (revoked on chapter change) ─────────────────────────────

let _chapterBlobs = [];

function revokeChapterBlobs() {
  _chapterBlobs.forEach(u => URL.revokeObjectURL(u));
  _chapterBlobs = [];
}

// ── Chapter building: inline CSS, use blob URLs for images ─────────────────

async function buildChapterHtml(zip, path) {
  revokeChapterBlobs();

  const file = zip.file(path);
  if (!file) return `<html><body><p style="color:red">Chapter not found: ${path}</p></body></html>`;

  const raw = await file.async('text');
  const chDir = path.includes('/') ? path.split('/').slice(0,-1).join('/') : '';

  const isXhtml = /xhtml|xml/.test(path.split('.').pop());
  const doc = new DOMParser().parseFromString(raw, isXhtml ? 'application/xhtml+xml' : 'text/html');

  // Replace image sources with blob: URLs — process all images in parallel
  const imgEls = [...doc.querySelectorAll('img, image')].filter(img => {
    const src = img.getAttribute('src')
      || img.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
      || img.getAttribute('href') || '';
    return src && !src.startsWith('data:') && !src.startsWith('blob:');
  });

  await Promise.all(imgEls.map(async img => {
    const src = img.getAttribute('src')
      || img.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
      || img.getAttribute('href') || '';
    const resolved = resolvePath(chDir, src.split('?')[0].split('#')[0]);
    const f = zip.file(resolved);
    if (f) {
      const bytes = await f.async('uint8array');
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: imgMime(resolved) }));
      _chapterBlobs.push(blobUrl);
      img.setAttribute('src', blobUrl);
    }
  }));

  // Inline stylesheets
  for (const link of [...doc.querySelectorAll('link[rel="stylesheet"]')]) {
    const href = link.getAttribute('href') || '';
    if (href && !href.startsWith('data:') && !href.startsWith('http')) {
      const cssPath = resolvePath(chDir, href);
      const f = zip.file(cssPath);
      if (f) {
        const css = await f.async('text');
        const style = doc.createElement('style');
        style.textContent = css;
        link.replaceWith(style);
      }
    }
  }

  // Inject theme CSS as last style (wins specificity via !important)
  const themeStyle = doc.createElement('style');
  themeStyle.textContent = buildThemeCss(settings.theme, settings.font, settings.fontSize);
  doc.head.appendChild(themeStyle);

  return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
}

function imgMime(path) {
  const ext = path.split('.').pop().toLowerCase();
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
           svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' }[ext] || 'image/png';
}

// ── Load EPUB ──────────────────────────────────────────────────────────────

async function loadEpub(file) {
  const zip = await Promise.race([
    JSZip.loadAsync(file),
    new Promise((_, rej) => setTimeout(() =>
      rej(new Error('Timed out reading ZIP — file may be too large or corrupt')), 30000)),
  ]);

  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) throw new Error('Not a valid EPUB (missing META-INF/container.xml)');
  const opfPath = parseContainer(await containerFile.async('text'));
  const opfDir  = opfPath.includes('/') ? opfPath.split('/').slice(0,-1).join('/') : '';

  const opfFile = zip.file(opfPath);
  if (!opfFile) throw new Error('OPF file not found: ' + opfPath);
  const { metadata, manifest, spine } = parseOpf(await opfFile.async('text'), opfDir);

  if (!spine.length) throw new Error('EPUB spine is empty — no readable content found');

  const toc = await parseToc(zip, manifest, opfDir);

  return { zip, metadata, manifest, spine, toc };
}

// ── TOC panel ─────────────────────────────────────────────────────────────

function buildTocPanel() {
  const list = document.getElementById('toc-list');
  list.innerHTML = '';

  const entries = book.toc.length
    ? book.toc
    : book.spine.map((_, i) => ({ label: 'Chapter ' + (i + 1), path: book.spine[i].path, anchor: '', depth: 0 }));

  entries.forEach((item, i) => {
    const li = document.createElement('li');
    const a  = document.createElement('a');
    a.href = '#';
    a.textContent = item.label;
    a.style.paddingLeft = (item.depth * 10 + 8) + 'px';
    a.dataset.ti = i;
    a.addEventListener('click', e => {
      e.preventDefault();
      navigateToTocItem(item);
    });
    li.appendChild(a);
    list.appendChild(li);
  });
}

function navigateToTocItem(item) {
  if (!item.path) return;
  const idx = findSpineIdx(item.path);
  if (idx >= 0) goToChapter(idx, item.anchor);
}

function findSpineIdx(path) {
  const norm = p => p.replace(/^\/+/, '').toLowerCase();
  const target = norm(path);
  return book.spine.findIndex(s => norm(s.path) === target || norm(s.path).endsWith('/' + target.split('/').pop()));
}

function highlightToc() {
  const curPath = (book?.spine[chapterIdx]?.path || '').toLowerCase();
  document.querySelectorAll('#toc-list a').forEach(a => {
    const item = book.toc.length
      ? book.toc[Number(a.dataset.ti)]
      : { path: book.spine[Number(a.dataset.ti)]?.path || '' };
    if (!item) return;
    const match = item.path && curPath.endsWith(item.path.toLowerCase().split('/').pop());
    a.classList.toggle('active', match);
    if (match) a.scrollIntoView({ block: 'nearest' });
  });
}

// ── Chapter navigation ─────────────────────────────────────────────────────

async function goToChapter(idx, anchor) {
  if (!book || idx < 0 || idx >= book.spine.length) return;
  chapterIdx = idx;

  const frame    = document.getElementById('chapter-frame');
  const dropZone = document.getElementById('drop-zone');
  const loading  = document.getElementById('loading');

  dropZone.hidden = true;
  loading.hidden  = false;
  frame.hidden    = true;

  updateToolbar();
  highlightToc();

  const timeout = setTimeout(() => {
    if (!loading.hidden) {
      loading.hidden = true;
      frame.srcdoc = `<html><body style="font-family:sans-serif;padding:2em;color:red"><b>Timed out</b> loading chapter ${idx + 1}. Try the next chapter.</body></html>`;
      frame.hidden = false;
    }
  }, 30000);

  try {
    const html = await buildChapterHtml(book.zip, book.spine[idx].path);
    clearTimeout(timeout);
    frame.srcdoc = html;
    frame.hidden = false;
    loading.hidden = true;

    // Wire up click interception and anchor scroll after iframe loads
    frame.addEventListener('load', () => {
      scrollToAnchor(frame, anchor);
      wireIframeClicks(frame);
    }, { once: true });

  } catch (e) {
    clearTimeout(timeout);
    loading.hidden = true;
    frame.srcdoc = `<html><body style="font-family:sans-serif;padding:2em;color:red"><b>Error loading chapter:</b> ${e.message}</body></html>`;
    frame.hidden = false;
  }

  savePosition();
}

function scrollToAnchor(frame, anchor) {
  if (!anchor) return;
  try {
    const el = frame.contentDocument?.getElementById(anchor)
            || frame.contentDocument?.querySelector(`[name="${anchor}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch {}
}

function wireIframeClicks(frame) {
  try {
    frame.contentDocument?.addEventListener('click', e => {
      const a = e.target.closest('a');
      if (!a) return;
      const href = a.getAttribute('href');
      if (!href || href.startsWith('javascript:')) return;

      if (href.startsWith('#')) {
        e.preventDefault();
        scrollToAnchor(frame, href.slice(1));
        return;
      }

      e.preventDefault();
      const curPath = book.spine[chapterIdx]?.path || '';
      const curDir  = curPath.includes('/') ? curPath.split('/').slice(0,-1).join('/') : '';
      const resolved = resolvePath(curDir, href.split('#')[0]);
      const targetIdx = findSpineIdx(resolved);
      if (targetIdx >= 0) goToChapter(targetIdx, href.split('#')[1] || '');
    });
  } catch {}
}

// ── Open book ──────────────────────────────────────────────────────────────

function setLoadingText(msg) {
  const el = document.querySelector('.loading-text');
  if (el) el.textContent = msg;
}

async function openBook(file) {
  const loading  = document.getElementById('loading');
  const dropZone = document.getElementById('drop-zone');
  loading.hidden  = false;
  dropZone.hidden = true;
  setLoadingText('Parsing EPUB…');

  try {
    book = await loadEpub(file);
  } catch (e) {
    loading.hidden  = true;
    dropZone.hidden = false;
    document.querySelector('.drop-title').textContent = 'Could not open file';
    document.querySelector('.drop-hint').textContent = e.message;
    return;
  }

  document.getElementById('book-title').textContent = book.metadata.title;
  document.title = book.metadata.title + ' — EPUB Reader';
  buildTocPanel();

  try {
    // Race getSavedChapter against a 3-second timeout so a stalled storage
    // callback can't leave the spinner up forever.
    const saved = await Promise.race([
      getSavedChapter(book.metadata.title, book.metadata.author),
      new Promise(r => setTimeout(() => r(0), 3000)),
    ]);
    chapterIdx = Math.min(saved, book.spine.length - 1);
    setLoadingText(`Loading chapter ${chapterIdx + 1} of ${book.spine.length}…`);
    await goToChapter(chapterIdx);
  } catch (e) {
    console.error('[epub-reader] openBook post-load error:', e);
    loading.hidden  = true;
    dropZone.hidden = false;
    document.querySelector('.drop-title').textContent = 'Could not render chapter';
    document.querySelector('.drop-hint').textContent  = String(e?.message || e);
    return;
  }

  saveRecent(book.metadata, file.name, chapterIdx);
}

// ── Toolbar update ─────────────────────────────────────────────────────────

function updateToolbar() {
  const total = book?.spine.length || 0;
  document.getElementById('ch-info').textContent = total ? `${chapterIdx + 1} / ${total}` : '—';
  document.getElementById('prev-btn').disabled = !book || chapterIdx <= 0;
  document.getElementById('next-btn').disabled = !book || chapterIdx >= book.spine.length - 1;
}

// ── Settings ───────────────────────────────────────────────────────────────

function applySettingsToChrome() {
  document.documentElement.dataset.theme = settings.theme;
  themeIdx = THEMES.indexOf(settings.theme);
  if (themeIdx < 0) themeIdx = 0;
}

// ── Position persistence ───────────────────────────────────────────────────

function posKey(title, author) {
  return 'pos_' + btoa(encodeURIComponent(`${title}|${author}`)).replace(/[+/=]/g,'').slice(0, 32);
}

function getSavedChapter(title, author) {
  return new Promise(r => {
    chrome.storage.local.get([posKey(title, author)], data => r(data[posKey(title, author)] || 0));
  });
}

function savePosition() {
  if (!book) return;
  chrome.storage.local.set({ [posKey(book.metadata.title, book.metadata.author)]: chapterIdx });
}

// ── Recent books ───────────────────────────────────────────────────────────

function saveRecent(metadata, fileName, chapter) {
  chrome.storage.local.get(['recentEpubs'], ({ recentEpubs = [] }) => {
    const entry = { title: metadata.title, author: metadata.author, fileName, chapter, ts: Date.now() };
    const updated = [entry, ...recentEpubs.filter(r => r.title !== entry.title)].slice(0, 15);
    chrome.storage.local.set({ recentEpubs: updated });
  });
}

// ── Event wiring ───────────────────────────────────────────────────────────

document.getElementById('pick-btn').addEventListener('click', () => {
  document.getElementById('file-input').click();
});

document.getElementById('file-input').addEventListener('change', e => {
  if (e.target.files[0]) openBook(e.target.files[0]);
  e.target.value = '';
});

const dropZone = document.getElementById('drop-zone');
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = [...e.dataTransfer.files].find(f => f.name.toLowerCase().endsWith('.epub'));
  if (file) openBook(file);
});

document.getElementById('prev-btn').addEventListener('click', () => goToChapter(chapterIdx - 1));
document.getElementById('next-btn').addEventListener('click', () => goToChapter(chapterIdx + 1));

document.getElementById('toc-btn').addEventListener('click', () => {
  document.getElementById('toc-panel').classList.toggle('toc-hidden');
});

document.getElementById('theme-btn').addEventListener('click', () => {
  themeIdx = (themeIdx + 1) % THEMES.length;
  settings.theme = THEMES[themeIdx];
  chrome.storage.sync.set({ theme: settings.theme });
  applySettingsToChrome();
  if (book) goToChapter(chapterIdx); // reload chapter with new theme
});

document.getElementById('font-sel').addEventListener('change', e => {
  settings.font = e.target.value;
  chrome.storage.sync.set({ font: settings.font });
  if (book) goToChapter(chapterIdx);
});

document.getElementById('size-down').addEventListener('click', () => {
  if (settings.fontSize <= 12) return;
  settings.fontSize--;
  document.getElementById('size-label').textContent = settings.fontSize;
  chrome.storage.sync.set({ fontSize: settings.fontSize });
  if (book) goToChapter(chapterIdx);
});

document.getElementById('size-up').addEventListener('click', () => {
  if (settings.fontSize >= 28) return;
  settings.fontSize++;
  document.getElementById('size-label').textContent = settings.fontSize;
  chrome.storage.sync.set({ fontSize: settings.fontSize });
  if (book) goToChapter(chapterIdx);
});

// ── IndexedDB helpers (shared with background service worker) ─────────────

function openDb() {
  return new Promise((res, rej) => {
    const req = indexedDB.open('epub-reader-db', 1);
    req.onupgradeneeded = e => e.target.result.createObjectStore('pending');
    req.onsuccess = e => res(e.target.result);
    req.onerror   = () => rej(req.error);
  });
}

// ── Load book fetched by background service worker ─────────────────────────

async function loadFromBookKey(key) {
  const loading  = document.getElementById('loading');
  const dropZone = document.getElementById('drop-zone');
  loading.hidden  = false;
  dropZone.hidden = true;

  try {
    const db = await openDb();
    const data = await new Promise((res, rej) => {
      const tx  = db.transaction('pending', 'readwrite');
      const req = tx.objectStore('pending').get(key);
      req.onsuccess = e => {
        tx.objectStore('pending').delete(key); // consume immediately
        res(e.target.result);
      };
      req.onerror = () => rej(req.error);
    });

    if (!data?.buffer) throw new Error('Book data missing — try re-opening the file.');
    const filename = decodeURIComponent((data.url || '').split('/').pop().split('?')[0]) || 'book.epub';
    await openBook(new File([data.buffer], filename, { type: 'application/epub+zip' }));

  } catch (e) {
    loading.hidden  = true;
    dropZone.hidden = false;
    document.querySelector('.drop-title').textContent = 'Could not load book';
    document.querySelector('.drop-hint').innerHTML =
      'Drag the <code>.epub</code> file here to open it manually.';
  }
}

// ── Init ───────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.sync.get(['theme', 'font', 'fontSize'], prefs => {
    if (prefs.theme && THEMES.includes(prefs.theme)) settings.theme = prefs.theme;
    if (prefs.font)     settings.font     = prefs.font;
    if (prefs.fontSize) settings.fontSize = Number(prefs.fontSize);

    applySettingsToChrome();
    document.getElementById('size-label').textContent = settings.fontSize;
    document.getElementById('font-sel').value = settings.font;
    updateToolbar();

    const params  = new URLSearchParams(location.search);
    const bookKey = params.get('bookKey');
    const hint    = params.get('hint');

    if (bookKey) {
      loadFromBookKey(bookKey);
    } else if (hint) {
      // Local file — service workers can't fetch file:// URLs; ask user to drop it
      document.querySelector('.drop-title').textContent = 'Drop the file to open it';
      document.querySelector('.drop-hint').innerHTML =
        `Drag <code>${hint}</code> here, or click Choose file…`;
    }
  });
});
