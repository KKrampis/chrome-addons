(() => {
  'use strict';

  const VN = globalThis.VIMNAV;
  if (!VN) return;
  const prev = window.__vimnav;
  if (prev) {
    if (prev.alive()) return;
    prev.teardown(); // left over from before an extension reload
  }

  const { DEFAULT_SETTINGS, COMMANDS } = VN;
  const CMD = Object.fromEntries(COMMANDS.map((c) => [c.name, c]));
  const isTop = window === window.top;
  const SEP = '\u0001';
  const TOP_ONLY = new Set([
    'openOmnibar', 'openOmnibarNewTab', 'openBookmarks', 'openBookmarksNewTab',
    'editUrl', 'editUrlNewTab', 'switchTab', 'showHelp',
  ]);
  const ARG_COMMANDS = new Set(['setMark', 'gotoMark']);

  let settings = { ...DEFAULT_SETTINGS };
  let mode = 'normal'; // normal | insert | hints | omnibar | find | visual | help
  let disabled = false;
  let passKeys = new Set();
  let keymap = new Map();
  let prefixes = new Set();
  let keyRepeat = false;
  let lastHref = location.href;

  // ---------------------------------------------------------------- messaging

  function alive() {
    try { return !!chrome.runtime?.id; } catch { return false; }
  }
  function send(type, data = {}) {
    if (!alive()) return Promise.resolve(undefined);
    try {
      return chrome.runtime.sendMessage({ type, ...data }).catch(() => undefined);
    } catch {
      return Promise.resolve(undefined);
    }
  }
  const bg = (name, data = {}) => send('cmd', { name, ...data });

  // ---------------------------------------------------------------- keys

  const SPECIAL = {
    Escape: 'esc', Enter: 'enter', Tab: 'tab', Backspace: 'bs', Delete: 'del',
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    ' ': 'space', PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end', Insert: 'insert',
  };
  const MOD_KEYS = /^(Shift|Control|Alt|AltGraph|Meta|CapsLock|OS|Hyper|Super|NumLock|ScrollLock|Fn|Dead|Unidentified|Process)$/;

  function keyName(e) {
    const k = e.key;
    if (!k || MOD_KEYS.test(k)) return null;
    let name = SPECIAL[k] || (/^F\d{1,2}$/.test(k) ? k.toLowerCase() : null);
    if (!name) {
      if (k.length !== 1) return null;
      name = k;
      // macOS turns Alt+letter into a symbol; use the physical key instead.
      if (e.altKey && /^Key[A-Z]$/.test(e.code)) {
        name = e.shiftKey ? e.code.slice(3) : e.code.slice(3).toLowerCase();
      }
    }
    const mods = [];
    if (e.ctrlKey) mods.push('c');
    if (e.altKey) mods.push('a');
    if (e.metaKey) mods.push('m');
    if (e.shiftKey && name.length > 1) mods.push('s');
    if (!mods.length && name.length === 1) return name;
    return `<${mods.map((m) => m + '-').join('')}${name}>`;
  }

  const KEY_ALIASES = { escape: 'esc', return: 'enter', cr: 'enter', backspace: 'bs', delete: 'del', lt: '<', gt: '>' };
  function normTok(t) {
    if (t.length < 3 || t[0] !== '<' || t[t.length - 1] !== '>') return t;
    const parts = t.slice(1, -1).split('-');
    let last = parts.pop();
    if (last === '' && parts.length) { parts.pop(); last = '-'; }
    const order = ['c', 'a', 'm', 's'];
    const mods = parts.map((p) => p.toLowerCase()).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (last.length > 1) last = last.toLowerCase();
    last = KEY_ALIASES[last] || last;
    if (!mods.length && last.length === 1) return last;
    return `<${mods.map((m) => m + '-').join('')}${last}>`;
  }
  const tokenize = (s) => (s.match(/<[^<>\s]+>|\S/g) || []).map(normTok);
  const seqKey = (s) => tokenize(s).join(SEP);
  const seqLabel = (k) => k.split(SEP).join('');

  function buildKeymap() {
    const m = new Map();
    for (const c of COMMANDS) for (const k of c.keys) m.set(seqKey(k), c.name);
    for (const raw of (settings.mappings || '').split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith('"')) continue;
      const [op, key, cmd] = line.split(/\s+/);
      if (op === 'unmapAll') m.clear();
      else if (op === 'map' && key && CMD[cmd]) m.set(seqKey(key), cmd);
      else if (op === 'unmap' && key) m.delete(seqKey(key));
    }
    keymap = m;
    prefixes = new Set();
    for (const k of m.keys()) {
      const parts = k.split(SEP);
      for (let i = 1; i < parts.length; i++) prefixes.add(parts.slice(0, i).join(SEP));
    }
  }

  // ---------------------------------------------------------------- settings

  function globToRegex(g) {
    return new RegExp('^' + g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
  }
  function applyExclusions() {
    disabled = false;
    passKeys = new Set();
    lastHref = location.href;
    for (const raw of (settings.excludedUrls || '').split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const [pat, ...rest] = line.split(/\s+/);
      let re;
      try { re = globToRegex(pat); } catch { continue; }
      if (!re.test(location.href)) continue;
      const keys = rest.join('');
      if (keys) passKeys = new Set(tokenize(keys));
      else disabled = true;
      return;
    }
  }
  function loadSettings() {
    if (!alive()) return;
    chrome.storage.sync.get(null).then((s) => {
      settings = { ...DEFAULT_SETTINGS, ...s };
      buildKeymap();
      applyExclusions();
    }).catch(() => {});
  }
  buildKeymap();
  loadSettings();
  try {
    chrome.storage.onChanged.addListener((_c, area) => { if (area === 'sync') loadSettings(); });
  } catch { /* context gone */ }

  // ---------------------------------------------------------------- UI root

  const UI_CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .panel {
    --bg: #ffffff; --fg: #1d1f23; --muted: #6b7280; --border: #d9dce1; --sel: #e8f0fe;
    --accent: #1a56db; --kbd: #f3f4f6; --shadow: 0 18px 50px rgba(0,0,0,.28);
    font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, sans-serif;
    color: var(--fg);
  }
  @media (prefers-color-scheme: dark) {
    .panel { --bg: #1f2228; --fg: #e5e7eb; --muted: #9aa1ac; --border: #3a3f48; --sel: #2d3644;
      --accent: #8ab4f8; --kbd: #2a2e35; --shadow: 0 18px 50px rgba(0,0,0,.6); }
  }
  [hidden] { display: none !important; }

  .hints { position: fixed; inset: 0; pointer-events: none; }
  .hint {
    position: fixed; font: 700 11px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    color: #302505; background: linear-gradient(to bottom, #fff785, #ffc542);
    border: 1px solid #c38a22; border-radius: 3px; padding: 1px 3px;
    box-shadow: 0 2px 6px rgba(0,0,0,.3); text-transform: uppercase; white-space: nowrap;
  }
  .hint .typed { color: #b9902a; }
  .flash { position: fixed; pointer-events: none; border-radius: 3px;
    outline: 2px solid #ffb000; background: rgba(255, 190, 40, .25); }

  .hud {
    position: fixed; right: 16px; bottom: 16px; max-width: min(520px, calc(100vw - 32px));
    padding: 6px 12px; border-radius: 8px; background: var(--bg); border: 1px solid var(--border);
    box-shadow: var(--shadow); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  .omni {
    position: fixed; top: 10vh; left: 50%; transform: translateX(-50%);
    width: min(780px, calc(100vw - 32px)); background: var(--bg); border: 1px solid var(--border);
    border-radius: 12px; box-shadow: var(--shadow); overflow: hidden;
  }
  .omni input {
    all: unset; box-sizing: border-box; display: block; width: 100%; padding: 14px 18px;
    font: 17px/1.3 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--fg);
    border-bottom: 1px solid var(--border);
  }
  .omni input::placeholder { color: var(--muted); }
  .omni ul { list-style: none; margin: 0; padding: 4px 0; max-height: 62vh; overflow-y: auto; }
  .omni ul:empty { display: none; }
  .omni li { display: flex; align-items: center; gap: 12px; padding: 7px 18px; cursor: pointer; }
  .omni li.sel { background: var(--sel); }
  .omni .ico { width: 16px; height: 16px; flex: none; color: var(--muted); font-size: 15px; line-height: 16px; text-align: center; }
  .omni .text { flex: 1; min-width: 0; }
  .omni .title, .omni .url { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .omni .url { color: var(--accent); font-size: 12px; }
  .omni .badge { flex: none; font-size: 10px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted);
    border: 1px solid var(--border); border-radius: 4px; padding: 0 5px; }
  .omni mark { background: none; color: inherit; font-weight: 700; }

  .findbar {
    position: fixed; left: 16px; bottom: 16px; display: flex; align-items: center; gap: 10px;
    padding: 7px 12px; border-radius: 8px; background: var(--bg); border: 1px solid var(--border); box-shadow: var(--shadow);
  }
  .findbar .slash { color: var(--muted); font-family: ui-monospace, monospace; }
  .findbar input { all: unset; width: 260px; max-width: 60vw; color: var(--fg);
    font: 14px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .findbar .count { color: var(--muted); font-size: 12px; white-space: nowrap; }

  .help-wrap { position: fixed; inset: 0; background: rgba(0,0,0,.35); display: flex; justify-content: center;
    align-items: flex-start; padding: 5vh 16px; }
  .help { background: var(--bg); width: 100%; max-width: 980px; max-height: 90vh; overflow-y: auto;
    border-radius: 14px; border: 1px solid var(--border); box-shadow: var(--shadow); padding: 20px 26px 24px; }
  .help header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; margin-bottom: 14px; }
  .help h2 { margin: 0; font-size: 18px; }
  .help header span { color: var(--muted); font-size: 12px; }
  .help button { font: inherit; font-size: 12px; color: var(--accent); background: none; border: 0; cursor: pointer; padding: 0; }
  .help .cols { columns: 2 340px; column-gap: 36px; }
  .help section { break-inside: avoid; margin-bottom: 18px; }
  .help h3 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
  .help .row { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 2px 0; }
  .help .keys { flex: none; text-align: right; }
  kbd { font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--kbd);
    border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; margin-left: 4px; }
  `;

  let uiHost = null;
  let uiRoot = null;
  function ui() {
    if (!uiHost) {
      uiHost = document.createElement('vimnav-ui');
      uiHost.setAttribute('style', 'all:initial!important;position:fixed!important;top:0!important;left:0!important;' +
        'width:0!important;height:0!important;z-index:2147483647!important;display:block!important;');
      uiRoot = uiHost.attachShadow({ mode: 'closed' });
      const st = document.createElement('style');
      st.textContent = UI_CSS;
      uiRoot.append(st);
    }
    if (!uiHost.isConnected) (document.documentElement || document.body).appendChild(uiHost);
    return uiRoot;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  const hud = {
    node: null, timer: 0,
    show(text, ms) {
      const root = ui();
      if (!this.node) { this.node = el('div', 'hud panel'); root.append(this.node); }
      this.node.textContent = text;
      this.node.hidden = false;
      clearTimeout(this.timer);
      if (ms) this.timer = setTimeout(() => this.hide(), ms);
    },
    flash(text) { this.show(text, 2200); },
    hide() { clearTimeout(this.timer); if (this.node) this.node.hidden = true; },
  };

  function flashRect(r) {
    if (!r) return;
    const d = el('div', 'flash');
    Object.assign(d.style, {
      left: r.left + 'px', top: r.top + 'px', width: (r.right - r.left) + 'px', height: (r.bottom - r.top) + 'px',
    });
    ui().append(d);
    setTimeout(() => d.remove(), 350);
  }

  function setMode(m) {
    mode = m;
    if (m === 'insert') hud.show('-- INSERT --');
    else if (m === 'normal') hud.hide();
  }

  // ---------------------------------------------------------------- DOM helpers

  function deepActiveElement() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }
  const NON_TEXT_INPUTS = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'file', 'color', 'range', 'hidden']);
  function isEditable(e) {
    if (!e || e.nodeType !== 1) return false;
    if (e.isContentEditable) return true;
    const tag = e.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') return !NON_TEXT_INPUTS.has((e.type || 'text').toLowerCase());
    const role = e.getAttribute('role');
    return role === 'textbox' || role === 'searchbox' || role === 'combobox';
  }
  function caretToEnd(e) {
    try {
      if (typeof e.value === 'string' && e.setSelectionRange) e.setSelectionRange(e.value.length, e.value.length);
    } catch { /* email/number inputs don't support selection */ }
  }
  function parentOf(e) {
    if (e.parentElement) return e.parentElement;
    const r = e.getRootNode();
    return r instanceof ShadowRoot ? r.host : null;
  }

  // ---------------------------------------------------------------- scrolling

  let lastClicked = null;
  const scrollRoot = () => document.scrollingElement || document.documentElement;

  function overflowAllows(e, axis) {
    if (e === scrollRoot()) return true;
    const ov = getComputedStyle(e)[axis === 'y' ? 'overflowY' : 'overflowX'];
    return ov === 'auto' || ov === 'scroll' || ov === 'overlay';
  }
  function hasRoom(e, axis) {
    return axis === 'y' ? e.scrollHeight - e.clientHeight > 1 : e.scrollWidth - e.clientWidth > 1;
  }
  // Nudge by a pixel and back to see if the element really scrolls.
  function canScroll(e, axis) {
    if (!e || !hasRoom(e, axis) || !overflowAllows(e, axis)) return false;
    const prop = axis === 'y' ? 'scrollTop' : 'scrollLeft';
    const dir = axis === 'y' ? 'top' : 'left';
    const before = e[prop];
    const delta = before > 0 ? -1 : 1;
    e.scrollBy({ [dir]: delta, behavior: 'instant' });
    const moved = e[prop] !== before;
    if (moved) e.scrollTo({ [dir]: before, behavior: 'instant' });
    return moved;
  }
  let largestCache = null;
  function findLargestScrollable(axis) {
    const cands = [];
    for (const e of document.body ? document.body.querySelectorAll('*') : []) {
      if (!hasRoom(e, axis) || !overflowAllows(e, axis)) continue;
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) cands.push([r.width * r.height, e]);
    }
    cands.sort((a, b) => b[0] - a[0]);
    for (const [, e] of cands.slice(0, 8)) if (canScroll(e, axis)) return e;
    return null;
  }
  function scrollTarget(axis) {
    const root = scrollRoot();
    let e = lastClicked && lastClicked.isConnected ? lastClicked : deepActiveElement();
    if (e && e.nodeType !== 1) e = e.parentElement;
    while (e && e !== root && e !== document.body && e !== document.documentElement) {
      if (canScroll(e, axis)) return e;
      e = parentOf(e);
    }
    if (canScroll(root, axis)) return root;
    if (largestCache && largestCache.isConnected && canScroll(largestCache, axis)) return largestCache;
    largestCache = findLargestScrollable(axis);
    return largestCache || root;
  }
  const behavior = () => (settings.smoothScroll && !keyRepeat ? 'smooth' : 'instant');
  const viewSize = (e, axis) => (e === scrollRoot()
    ? (axis === 'y' ? innerHeight : innerWidth)
    : (axis === 'y' ? e.clientHeight : e.clientWidth));
  function scrollAxis(axis, amount) {
    const e = scrollTarget(axis);
    e.scrollBy({ [axis === 'y' ? 'top' : 'left']: amount, behavior: behavior() });
  }
  function scrollByView(axis, fraction) {
    const e = scrollTarget(axis);
    e.scrollBy({ [axis === 'y' ? 'top' : 'left']: viewSize(e, axis) * fraction, behavior: behavior() });
  }
  function scrollToEdge(axis, end) {
    marks.saveLast();
    const e = scrollTarget(axis);
    const max = axis === 'y' ? e.scrollHeight : e.scrollWidth;
    e.scrollTo({ [axis === 'y' ? 'top' : 'left']: end ? max : 0, behavior: behavior() });
  }
  const step = () => Number(settings.scrollStep) || 60;

  // ---------------------------------------------------------------- link hints

  const ROLES = ['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'option', 'switch', 'treeitem', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton'];
  const CLICKABLE = [
    'a[href]', 'area[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select', 'summary',
    '[onclick]', '[onmousedown]', '[contenteditable]:not([contenteditable=false])',
    '[tabindex]:not([tabindex="-1"])', '[jsaction*="click"]', 'iframe', 'frame', 'label', 'img[usemap]',
    ...ROLES.map((r) => `[role="${r}"]`),
  ].join(',');

  function isReachable(e, l, t, r, b) {
    const root = e.getRootNode();
    const src = typeof root.elementFromPoint === 'function' ? root : document;
    const pts = [[(l + r) / 2, (t + b) / 2], [l + 2, t + 2], [r - 2, b - 2]];
    for (const [x, y] of pts) {
      const hit = src.elementFromPoint(x, y);
      if (!hit) continue;
      if (hit === e || e.contains(hit) || hit.contains(e)) return true;
      let h = hit;
      while (h && h.getRootNode() instanceof ShadowRoot) {
        h = h.getRootNode().host;
        if (h === e || e.contains(h)) return true;
      }
    }
    return false;
  }
  function rectInView(r) {
    const left = Math.max(0, r.left);
    const top = Math.max(0, r.top);
    const right = Math.min(innerWidth, r.right);
    const bottom = Math.min(innerHeight, r.bottom);
    return right - left >= 2 && bottom - top >= 2 ? { left, top, right, bottom } : null;
  }
  function visibleRect(e) {
    for (const r of e.getClientRects()) {
      const v = rectInView(r);
      if (v && isReachable(e, v.left, v.top, v.right, v.bottom)) return v;
    }
    // Links with zero-size boxes that wrap a floated image etc.
    if (e.tagName === 'A') {
      for (const c of e.children) {
        for (const r of c.getClientRects()) {
          const v = rectInView(r);
          if (v && isReachable(c, v.left, v.top, v.right, v.bottom)) return v;
        }
      }
    }
    return null;
  }

  function isClickableCandidate(e) {
    if (e.disabled) return false;
    if (e.matches(CLICKABLE)) {
      if (e.tagName === 'LABEL') {
        // Only hint labels that stand in for a hidden control (custom checkboxes etc.).
        const c = e.control;
        return !!c && !visibleRect(c);
      }
      if ((e.tagName === 'IFRAME' || e.tagName === 'FRAME')) {
        const r = e.getBoundingClientRect();
        return r.width > 60 && r.height > 40;
      }
      return true;
    }
    // Framework-driven clickables (React etc.) usually set cursor:pointer.
    const cs = getComputedStyle(e);
    if (cs.cursor !== 'pointer') return false;
    const p = parentOf(e);
    return !p || p.nodeType !== 1 || getComputedStyle(p).cursor !== 'pointer';
  }

  function collectHintables() {
    const found = [];
    const visit = (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let n;
      while ((n = walker.nextNode())) {
        if (n === uiHost) continue;
        if (n.shadowRoot) visit(n.shadowRoot);
        if (!isClickableCandidate(n)) continue;
        const r = visibleRect(n);
        if (r) found.push({ el: n, rect: r });
      }
    };
    visit(document);
    // Drop things nested inside links/buttons that already get a hint.
    const set = new Set(found.map((f) => f.el));
    const strong = (e) => e.matches('a[href],button,[role=button],[role=link]');
    return found.filter(({ el: e }) => {
      if (isEditable(e)) return true;
      for (let p = e.parentElement; p; p = p.parentElement) if (set.has(p) && strong(p)) return false;
      return true;
    });
  }

  function makeLabels(n, chars) {
    const out = [''];
    let offset = 0;
    while (out.length - offset < n || out.length === 1) {
      const h = out[offset++];
      for (const ch of chars) out.push(ch + h);
    }
    return out.slice(offset, offset + n).map((s) => [...s].reverse().join(''));
  }

  function linkHref(e) {
    const a = e.closest('a[href],area[href]');
    const href = a && a.href;
    return href && !/^javascript:/i.test(href) ? href : null;
  }

  function simulateClick(e, mods = {}) {
    const r = e.getBoundingClientRect();
    const base = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, ...mods,
    };
    e.dispatchEvent(new PointerEvent('pointerover', base));
    e.dispatchEvent(new MouseEvent('mouseover', base));
    e.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1 }));
    e.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
    if (typeof e.focus === 'function' && (e.tabIndex >= 0 || e.matches('a[href],button,input,select'))) {
      e.focus({ preventScroll: true });
    }
    e.dispatchEvent(new PointerEvent('pointerup', base));
    e.dispatchEvent(new MouseEvent('mouseup', base));
    e.dispatchEvent(new MouseEvent('click', base));
  }

  function activateElement(e, action) {
    if (action === 'yank') {
      const text = linkHref(e) || e.src || e.value || (e.innerText || '').trim();
      bg('copy', { text }).then((r) => hud.flash(r?.ok ? `Copied: ${text}` : 'Copy failed'));
      return;
    }
    if (action === 'tab' || action === 'tabfg') {
      const href = linkHref(e);
      if (href) bg('openUrl', { url: href, newTab: true, background: action === 'tab' });
      else simulateClick(e, /Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true });
      return;
    }
    if (e.tagName === 'IFRAME' || e.tagName === 'FRAME') {
      e.focus();
      try { e.contentWindow.focus(); } catch { /* cross-origin */ }
      return;
    }
    if (e.tagName === 'SELECT') {
      e.focus();
      try { e.showPicker(); } catch { /* not allowed */ }
      return;
    }
    if (isEditable(e)) {
      e.focus();
      caretToEnd(e);
      return;
    }
    simulateClick(e);
  }

  const hints = {
    items: [], typed: '', action: 'open', layer: null, chars: '',
    start(action) {
      let found = collectHintables();
      if (action === 'yank') found = found.filter((f) => linkHref(f.el));
      if (!found.length) { hud.flash('No links to select'); return; }
      const chars = [...new Set((settings.hintChars || DEFAULT_SETTINGS.hintChars).toLowerCase())]
        .filter((c) => /\S/.test(c)).join('');
      this.chars = chars.length >= 2 ? chars : DEFAULT_SETTINGS.hintChars;
      const labels = makeLabels(found.length, this.chars);
      this.layer = el('div', 'hints');
      this.items = found.map((f, i) => {
        const span = el('span', 'hint', labels[i]);
        span.style.left = Math.min(f.rect.left, innerWidth - 24) + 'px';
        span.style.top = Math.min(f.rect.top, innerHeight - 16) + 'px';
        this.layer.append(span);
        return { el: f.el, rect: f.rect, label: labels[i], span };
      });
      ui().append(this.layer);
      this.typed = '';
      this.action = action;
      setMode('hints');
      const label = { tab: 'Open link in background tab', tabfg: 'Open link in new tab', yank: 'Copy link URL' }[action];
      if (label) hud.show(label);
    },
    render() {
      for (const it of this.items) {
        if (!it.label.startsWith(this.typed)) { it.span.hidden = true; continue; }
        it.span.hidden = false;
        it.span.replaceChildren(el('span', 'typed', this.typed), it.label.slice(this.typed.length));
      }
    },
    handleKey(key) {
      if (key === '<esc>') return this.exit();
      if (key === '<bs>') {
        if (!this.typed) return this.exit();
        this.typed = this.typed.slice(0, -1);
        return this.render();
      }
      const ch = key.length === 1 ? key.toLowerCase() : null;
      if (!ch || !this.chars.includes(ch)) return this.exit();
      const next = this.typed + ch;
      const matches = this.items.filter((it) => it.label.startsWith(next));
      if (!matches.length) return;
      this.typed = next;
      if (matches.length === 1 && matches[0].label === next) {
        const { el: target, rect } = matches[0];
        const action = this.action;
        this.exit();
        flashRect(rect);
        activateElement(target, action);
        return;
      }
      this.render();
    },
    exit() {
      this.layer?.remove();
      this.layer = null;
      this.items = [];
      setMode('normal');
    },
  };

  // ---------------------------------------------------------------- find

  const MAX_MATCHES = 3000;
  function findRanges(q) {
    const caseSensitive = /[A-Z]/.test(q);
    const needle = caseSensitive ? q : q.toLowerCase();
    const out = [];
    const visCache = new Map();
    const visible = (p) => {
      if (!visCache.has(p)) visCache.set(p, p.checkVisibility ? p.checkVisibility({ visibilityProperty: true }) : true);
      return visCache.get(p);
    };
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA)$/.test(p.tagName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = walker.nextNode())) {
      const raw = n.nodeValue;
      if (raw.length < needle.length) continue;
      const text = caseSensitive ? raw : raw.toLowerCase();
      let i = text.indexOf(needle);
      if (i === -1 || !visible(n.parentElement)) continue;
      while (i !== -1) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + needle.length);
        out.push(r);
        if (out.length >= MAX_MATCHES) return out;
        i = text.indexOf(needle, i + needle.length);
      }
    }
    return out;
  }

  const find = {
    query: '', matches: [], index: -1, stale: true,
    run(q) {
      this.query = q;
      this.matches = q ? findRanges(q) : [];
      this.index = -1;
      this.stale = false;
    },
    paint() {
      if (!window.CSS?.highlights) return;
      CSS.highlights.delete('vimnav-match');
      CSS.highlights.delete('vimnav-current');
      if (!this.matches.length) return;
      CSS.highlights.set('vimnav-match', new Highlight(...this.matches));
      if (this.index >= 0) CSS.highlights.set('vimnav-current', new Highlight(this.matches[this.index]));
    },
    startIndex(dir) {
      const ms = this.matches;
      if (dir > 0) {
        for (let i = 0; i < ms.length; i++) if (ms[i].getBoundingClientRect().bottom > 0) return i;
        return 0;
      }
      for (let i = ms.length - 1; i >= 0; i--) if (ms[i].getBoundingClientRect().top < innerHeight) return i;
      return ms.length - 1;
    },
    reveal() {
      const r = this.matches[this.index];
      if (!r) return;
      let box = r.getBoundingClientRect();
      if (box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth) return;
      r.startContainer.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      box = r.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight) window.scrollBy({ top: box.top - innerHeight / 2, behavior: 'instant' });
    },
    // Select the match so `v` extends from it and Enter follows a matched link.
    selectCurrent() {
      const r = this.matches[this.index];
      if (!r) return;
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r.cloneRange());
      const a = r.startContainer.parentElement?.closest('a[href]');
      if (a) a.focus({ preventScroll: true });
    },
    step(n) {
      if (!this.query) { hud.flash('Nothing to find yet — press /'); return; }
      if (this.stale || !this.matches.length || !this.matches[0].startContainer.isConnected) this.run(this.query);
      const len = this.matches.length;
      if (!len) { this.paint(); hud.flash(`No matches for "${this.query}"`); return; }
      marks.saveLast();
      if (this.index < 0) this.index = this.startIndex(n);
      else this.index = (((this.index + n) % len) + len) % len;
      this.paint();
      this.reveal();
      this.selectCurrent();
      hud.flash(`/${this.query}   ${this.index + 1} of ${len}`);
    },
    clear() {
      if (window.CSS?.highlights) {
        CSS.highlights.delete('vimnav-match');
        CSS.highlights.delete('vimnav-current');
      }
      this.matches = [];
      this.index = -1;
      this.stale = true;
    },
  };

  const findbar = {
    box: null, input: null, count: null, timer: 0, prevQuery: '',
    build() {
      if (this.box) return;
      this.box = el('div', 'findbar panel');
      this.input = el('input');
      this.input.spellcheck = false;
      this.input.placeholder = 'Find on page';
      this.count = el('span', 'count');
      this.box.append(el('span', 'slash', '/'), this.input, this.count);
      this.input.addEventListener('input', () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.update(), 60);
      });
      this.input.addEventListener('blur', () => setTimeout(() => {
        if (mode === 'find' && uiRoot.activeElement !== this.input) this.close(true);
      }, 0));
      ui().append(this.box);
    },
    open() {
      ui();
      this.build();
      if (!this.box.isConnected) uiRoot.append(this.box);
      this.prevQuery = find.query;
      marks.saveLast();
      this.box.hidden = false;
      this.input.value = find.query;
      this.count.textContent = '';
      setMode('find');
      hud.hide();
      this.input.focus();
      this.input.select();
      if (find.query) this.update();
    },
    update() {
      this.timer = 0;
      const q = this.input.value;
      find.run(q);
      if (find.matches.length) {
        find.index = find.startIndex(1);
        find.reveal();
      }
      find.paint();
      this.count.textContent = !q ? '' : find.matches.length
        ? `${find.index + 1} of ${find.matches.length}${find.matches.length >= MAX_MATCHES ? '+' : ''}`
        : 'No matches';
    },
    move(n) {
      const len = find.matches.length;
      if (!len) return;
      find.index = (((find.index + n) % len) + len) % len;
      find.paint();
      find.reveal();
      this.count.textContent = `${find.index + 1} of ${len}`;
    },
    handleKey(key) {
      switch (key) {
        case '<esc>': this.close(false); return true;
        case '<enter>': this.close(true); return true;
        case '<down>': case '<c-n>': case '<c-j>': this.move(1); return true;
        case '<up>': case '<c-p>': case '<c-k>': this.move(-1); return true;
      }
      return false;
    },
    close(keep) {
      if (this.timer) { clearTimeout(this.timer); this.update(); }
      this.box.hidden = true;
      setMode('normal');
      this.input.blur();
      if (keep && find.query) {
        if (find.matches.length) find.selectCurrent();
        else hud.flash(`No matches for "${find.query}"`);
      } else {
        find.clear();
        find.query = keep ? find.query : this.prevQuery;
      }
    },
  };

  // ---------------------------------------------------------------- visual mode

  function firstVisibleText() {
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    let n;
    let budget = 20000;
    while ((n = walker.nextNode()) && budget--) {
      const i = n.nodeValue.search(/\S/);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      const box = r.getBoundingClientRect();
      if (box.width > 0 && box.top >= 0 && box.bottom <= innerHeight) {
        r.collapse(true);
        return r;
      }
    }
    return null;
  }
  function revealFocus(sel) {
    if (!sel.focusNode) return;
    const r = document.createRange();
    r.setStart(sel.focusNode, sel.focusOffset);
    r.collapse(true);
    let box = r.getBoundingClientRect();
    if (!box.height) {
      const p = sel.focusNode.nodeType === 1 ? sel.focusNode : sel.focusNode.parentElement;
      box = p ? p.getBoundingClientRect() : box;
    }
    if (box.top < 0) window.scrollBy({ top: box.top - 40, behavior: 'instant' });
    else if (box.bottom > innerHeight) window.scrollBy({ top: box.bottom - innerHeight + 40, behavior: 'instant' });
  }

  const visual = {
    line: false, count: '', g: false,
    enter(line) {
      const sel = getSelection();
      if (!sel.rangeCount || sel.isCollapsed) {
        const r = firstVisibleText();
        if (!r) { hud.flash('No text to select'); return; }
        sel.removeAllRanges();
        sel.addRange(r);
        sel.modify('extend', 'forward', 'character');
      }
      this.line = line;
      this.count = '';
      this.g = false;
      if (line) this.expandLine(sel);
      setMode('visual');
      this.showHud();
    },
    showHud() { hud.show(this.line ? '-- VISUAL LINE --' : '-- VISUAL --'); },
    expandLine(sel) {
      const r = sel.getRangeAt(0);
      const end = [r.endContainer, r.endOffset];
      sel.collapse(r.startContainer, r.startOffset);
      sel.modify('move', 'backward', 'lineboundary');
      sel.extend(...end);
      sel.modify('extend', 'forward', 'lineboundary');
    },
    handleKey(key) {
      const sel = getSelection();
      if (!sel.rangeCount) { this.exit(); return true; }
      if (/^[1-9]$/.test(key) || (key === '0' && this.count)) { this.count += key; return true; }
      const n = Math.max(1, parseInt(this.count || '1', 10));
      this.count = '';
      const ext = (dir, gran, times = n) => { for (let i = 0; i < times; i++) sel.modify('extend', dir, gran); };
      if (this.g) {
        this.g = false;
        if (key === 'g') { ext('backward', 'documentboundary', 1); revealFocus(sel); return true; }
      }
      switch (key) {
        case 'h': case '<left>': ext('backward', 'character'); break;
        case 'l': case '<right>': ext('forward', 'character'); break;
        case 'j': case '<down>': ext('forward', 'line'); if (this.line) ext('forward', 'lineboundary', 1); break;
        case 'k': case '<up>': ext('backward', 'line'); if (this.line) ext('backward', 'lineboundary', 1); break;
        case 'w': case 'e': ext('forward', 'word'); break;
        case 'b': ext('backward', 'word'); break;
        case '0': case '^': ext('backward', 'lineboundary', 1); break;
        case '$': ext('forward', 'lineboundary', 1); break;
        case ')': ext('forward', 'sentence'); break;
        case '(': ext('backward', 'sentence'); break;
        case '}': ext('forward', 'paragraph'); break;
        case '{': ext('backward', 'paragraph'); break;
        case 'G': ext('forward', 'documentboundary', 1); break;
        case 'g': this.g = true; return true;
        case 'o': {
          const { anchorNode, anchorOffset, focusNode, focusOffset } = sel;
          sel.setBaseAndExtent(focusNode, focusOffset, anchorNode, anchorOffset);
          break;
        }
        case 'y': {
          const text = sel.toString();
          this.exit();
          bg('copy', { text }).then((r) => hud.flash(r?.ok ? `Copied ${text.length} characters` : 'Copy failed'));
          return true;
        }
        case 'v':
          if (this.line) { this.line = false; this.showHud(); } else this.exit();
          return true;
        case 'V':
          if (!this.line) { this.line = true; this.expandLine(sel); this.showHud(); } else this.exit();
          return true;
        case '<esc>': this.exit(); return true;
        default:
          return !key.startsWith('<c-') && !key.startsWith('<m-');
      }
      revealFocus(sel);
      return true;
    },
    exit() {
      const sel = getSelection();
      if (sel.focusNode) sel.collapse(sel.focusNode, sel.focusOffset);
      setMode('normal');
    },
  };

  // ---------------------------------------------------------------- marks

  function scrollElTo(e, x, y) {
    const t = e && e.isConnected ? e : scrollTarget('y');
    t.scrollTo({ left: x, top: y, behavior: 'instant' });
  }
  const marks = {
    last: null,
    pos() { const e = scrollTarget('y'); return { el: e, x: e.scrollLeft, y: e.scrollTop }; },
    saveLast() { this.last = this.pos(); },
    async set(key) {
      const p = this.pos();
      if (/^[a-z]$/.test(key)) {
        const url = location.href.split('#')[0];
        const { localMarks = {} } = await chrome.storage.local.get('localMarks');
        delete localMarks[url]; // re-insert so the most recent pages stay at the end
        localMarks[url] = { ...(localMarks[url] || {}), [key]: { x: p.x, y: p.y } };
        const urls = Object.keys(localMarks);
        for (const u of urls.slice(0, Math.max(0, urls.length - 500))) delete localMarks[u];
        await chrome.storage.local.set({ localMarks });
        hud.flash(`Set mark ${key}`);
      } else if (/^[A-Z]$/.test(key)) {
        const r = await bg('setGlobalMark', { mark: key, x: p.x, y: p.y });
        hud.flash(r?.ok ? `Set global mark ${key}` : 'Could not set mark');
      } else if (key !== '<esc>') {
        hud.flash('Marks are letters: a-z (this page) or A-Z (global)');
      }
    },
    async go(key) {
      if (key === '`' || key === "'") {
        if (!this.last) return;
        const cur = this.pos();
        scrollElTo(this.last.el, this.last.x, this.last.y);
        this.last = cur;
      } else if (/^[a-z]$/.test(key)) {
        const { localMarks = {} } = await chrome.storage.local.get('localMarks');
        const m = localMarks[location.href.split('#')[0]]?.[key];
        if (!m) { hud.flash(`Mark ${key} is not set`); return; }
        this.saveLast();
        scrollElTo(null, m.x, m.y);
      } else if (/^[A-Z]$/.test(key)) {
        const r = await bg('gotoGlobalMark', { mark: key });
        if (!r?.ok) hud.flash(`Global mark ${key} is not set`);
      }
    },
  };

  // ---------------------------------------------------------------- misc commands

  const NEXT_PATTERNS = ['next', 'more', 'newer', '>', '›', '→', '»', '≫', '>>'];
  const PREV_PATTERNS = ['prev', 'previous', 'back', 'older', '<', '‹', '←', '«', '≪', '<<'];
  const labelOf = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || e.title || '').trim().toLowerCase();

  function followRel(dir) {
    const rels = dir === 'next' ? ['next'] : ['prev', 'previous'];
    for (const rel of rels) {
      const r = document.querySelector(`a[rel~="${rel}"][href],link[rel~="${rel}"][href]`);
      if (!r) continue;
      if (r.tagName === 'LINK') location.href = r.href;
      else activateElement(r, 'open');
      return;
    }
    const cands = [...document.querySelectorAll('a[href],button,[role=link],[role=button],input[type=button],input[type=submit]')]
      .filter((e) => e.getClientRects().length && (!e.checkVisibility || e.checkVisibility({ visibilityProperty: true })));
    for (const p of dir === 'next' ? NEXT_PATTERNS : PREV_PATTERNS) {
      const re = /^[a-z]+$/.test(p) ? new RegExp(`\\b${p}\\b`, 'i') : null;
      const hits = cands.filter((e) => {
        const t = labelOf(e);
        return t && t.length <= 30 && (re ? re.test(t) : t.includes(p));
      });
      if (hits.length) {
        hits.sort((a, b) => labelOf(a).length - labelOf(b).length);
        activateElement(hits[0], 'open');
        return;
      }
    }
    hud.flash(`No "${dir}" link found`);
  }

  function goUp(count) {
    const u = new URL(location.href);
    let path = u.pathname.replace(/\/$/, '');
    for (let i = 0; i < count; i++) path = path.replace(/\/[^/]*$/, '');
    u.pathname = path || '/';
    u.search = '';
    u.hash = '';
    location.href = u.href;
  }

  function focusInput(count) {
    const fields = [...document.querySelectorAll('input,textarea,[contenteditable]:not([contenteditable=false])')]
      .filter((e) => isEditable(e) && !e.disabled && !e.readOnly && visibleRect(e));
    if (!fields.length) { hud.flash('No text field on screen'); return; }
    const f = fields[Math.min(count, fields.length) - 1];
    f.focus();
    caretToEnd(f);
    flashRect(visibleRect(f));
  }

  // ---------------------------------------------------------------- omnibar

  function highlight(text, words) {
    const frag = document.createDocumentFragment();
    const lower = text.toLowerCase();
    const spans = [];
    for (const w of words) {
      let i = lower.indexOf(w);
      while (i !== -1 && w) { spans.push([i, i + w.length]); i = lower.indexOf(w, i + w.length); }
    }
    spans.sort((a, b) => a[0] - b[0]);
    let pos = 0;
    for (const [s, e] of spans) {
      if (e <= pos) continue;
      const start = Math.max(s, pos);
      frag.append(text.slice(pos, start), el('mark', null, text.slice(start, e)));
      pos = e;
    }
    frag.append(text.slice(pos));
    return frag;
  }
  const favicon = (url) => chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);

  const omnibar = {
    box: null, input: null, list: null, items: [], sel: -1, kind: 'all', newTab: false, seq: 0, timer: 0,
    build() {
      if (this.box) return;
      this.box = el('div', 'omni panel');
      this.input = el('input');
      this.input.spellcheck = false;
      this.input.autocomplete = 'off';
      this.list = el('ul');
      this.box.append(this.input, this.list);
      this.input.addEventListener('input', () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.refresh(), 40);
      });
      this.input.addEventListener('blur', () => setTimeout(() => {
        if (mode === 'omnibar' && uiRoot.activeElement !== this.input) this.close();
      }, 0));
      ui().append(this.box);
    },
    open(kind, newTab, initial = '') {
      ui();
      this.build();
      if (!this.box.isConnected) uiRoot.append(this.box);
      this.kind = kind;
      this.newTab = newTab;
      this.input.placeholder = {
        all: newTab ? 'Open in new tab: search or type a URL' : 'Search or type a URL',
        bookmarks: 'Search bookmarks',
        tabs: 'Search open tabs',
      }[kind];
      this.input.value = initial;
      this.items = [];
      this.list.replaceChildren();
      this.box.hidden = false;
      hud.hide();
      setMode('omnibar');
      window.focus();
      this.input.focus();
      if (initial) this.input.select();
      this.refresh();
    },
    close() {
      clearTimeout(this.timer);
      if (this.box) this.box.hidden = true;
      this.items = [];
      if (mode === 'omnibar') setMode('normal');
      this.input?.blur();
    },
    refresh() {
      const s = ++this.seq;
      const query = this.input.value;
      send('suggest', { kind: this.kind, query }).then((list) => {
        if (s !== this.seq || mode !== 'omnibar') return;
        this.items = Array.isArray(list) ? list : [];
        this.sel = this.items.length && (query.trim() || this.kind !== 'all') ? 0 : -1;
        this.render(query);
      });
    },
    render(query) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      this.list.replaceChildren(...this.items.map((it, i) => {
        const li = el('li', i === this.sel ? 'sel' : '');
        if (it.type === 'search') {
          li.append(el('span', 'ico', '⌕'));
        } else {
          const img = el('img', 'ico');
          img.src = favicon(it.url);
          img.alt = '';
          img.onerror = () => { img.style.visibility = 'hidden'; };
          li.append(img);
        }
        const text = el('div', 'text');
        const title = el('div', 'title');
        title.append(it.type === 'search' || it.type === 'url' ? it.title : highlight(it.title || it.url, words));
        text.append(title);
        if (it.type !== 'search') {
          const url = el('div', 'url');
          url.append(highlight(it.url, words));
          text.append(url);
        }
        li.append(text, el('span', 'badge', it.type));
        li.addEventListener('mousedown', (e) => e.preventDefault());
        li.addEventListener('click', (e) => this.choose(i, this.newTab !== (e.ctrlKey || e.metaKey || e.shiftKey)));
        return li;
      }));
    },
    move(d) {
      const n = this.items.length;
      if (!n) return;
      this.sel = this.sel < 0 ? (d > 0 ? 0 : n - 1) : (this.sel + d + n) % n;
      [...this.list.children].forEach((li, i) => li.classList.toggle('sel', i === this.sel));
      this.list.children[this.sel]?.scrollIntoView({ block: 'nearest' });
    },
    choose(i, newTab) {
      const it = this.items[i];
      const text = this.input.value.trim();
      this.close();
      if (it?.type === 'tab') bg('activateTab', { tabId: it.tabId });
      else if (it) bg('openUrl', { url: it.url, newTab });
      else if (text) bg('openUrl', { text, newTab });
    },
    handleKey(key) {
      switch (key) {
        case '<esc>': this.close(); return true;
        case '<enter>': this.choose(this.sel, this.newTab); return true;
        case '<s-enter>': case '<c-enter>': case '<m-enter>': this.choose(this.sel, !this.newTab); return true;
        case '<down>': case '<tab>': case '<c-j>': case '<c-n>': this.move(1); return true;
        case '<up>': case '<s-tab>': case '<c-k>': case '<c-p>': this.move(-1); return true;
      }
      return false;
    },
  };

  // ---------------------------------------------------------------- help

  const help = {
    wrap: null,
    toggle() { if (mode === 'help') this.close(); else this.open(); },
    open() {
      const keysByCmd = {};
      for (const [seq, name] of keymap) (keysByCmd[name] ||= []).push(seqLabel(seq));
      const groups = new Map();
      for (const c of COMMANDS) {
        if (!keysByCmd[c.name]) continue;
        if (!groups.has(c.group)) groups.set(c.group, []);
        groups.get(c.group).push(c);
      }
      this.wrap = el('div', 'help-wrap panel');
      const box = el('div', 'help');
      const header = el('header');
      const left = el('div');
      left.append(el('h2', null, 'Vimnav keyboard shortcuts'));
      const right = el('span');
      const opts = el('button', null, 'Options & custom mappings');
      opts.addEventListener('click', () => { this.close(); bg('openOptions'); });
      right.append('Esc or ? to close · ', opts);
      header.append(left, right);
      const cols = el('div', 'cols');
      for (const [group, cmds] of groups) {
        const sec = el('section');
        sec.append(el('h3', null, group));
        for (const c of cmds) {
          const row = el('div', 'row');
          const keys = el('span', 'keys');
          for (const k of keysByCmd[c.name]) keys.append(el('kbd', null, k));
          row.append(el('span', null, c.desc), keys);
          sec.append(row);
        }
        cols.append(sec);
      }
      box.append(header, cols);
      this.wrap.append(box);
      this.wrap.addEventListener('mousedown', (e) => { if (e.target === this.wrap) this.close(); });
      this.box = box;
      ui().append(this.wrap);
      setMode('help');
    },
    handleKey(key) {
      if (key === '<esc>' || key === '?' || key === 'q') { this.close(); return true; }
      const by = { j: 60, k: -60, d: 300, u: -300, '<down>': 60, '<up>': -60 }[key];
      if (by) this.box.scrollBy({ top: by });
      return !key.startsWith('<c-') && !key.startsWith('<m-');
    },
    close() {
      this.wrap?.remove();
      this.wrap = null;
      setMode('normal');
    },
  };

  // ---------------------------------------------------------------- command table

  const IMPL = {
    scrollDown: (c) => scrollAxis('y', step() * c),
    scrollUp: (c) => scrollAxis('y', -step() * c),
    scrollLeft: (c) => scrollAxis('x', -step() * c),
    scrollRight: (c) => scrollAxis('x', step() * c),
    scrollHalfDown: (c) => scrollByView('y', c / 2),
    scrollHalfUp: (c) => scrollByView('y', -c / 2),
    scrollPageDown: (c) => scrollByView('y', c),
    scrollPageUp: (c) => scrollByView('y', -c),
    scrollToTop: () => scrollToEdge('y', false),
    scrollToBottom: () => scrollToEdge('y', true),
    scrollToLeft: () => scrollToEdge('x', false),
    scrollToRight: () => scrollToEdge('x', true),
    reload: () => bg('reload'),
    hardReload: () => bg('reload', { hard: true }),
    copyUrl: () => bg('copyTabUrl').then((r) => hud.flash(r?.ok ? `Copied: ${r.text}` : 'Copy failed')),
    openClipboard: () => bg('openClipboard', { newTab: false }).then((r) => { if (!r?.ok) hud.flash('Clipboard is empty'); }),
    openClipboardNewTab: () => bg('openClipboard', { newTab: true }).then((r) => { if (!r?.ok) hud.flash('Clipboard is empty'); }),
    goUp: (c) => goUp(c),
    goRoot: () => { location.href = location.origin + '/'; },
    enterInsert: () => setMode('insert'),
    enterVisual: () => visual.enter(false),
    enterVisualLine: () => visual.enter(true),
    focusInput: (c) => focusInput(c),
    linkHints: () => hints.start('open'),
    linkHintsNewTab: () => hints.start('tab'),
    linkHintsNewTabFg: () => hints.start('tabfg'),
    yankLinkHint: () => hints.start('yank'),
    prevPage: () => followRel('prev'),
    nextPage: () => followRel('next'),
    viewSource: () => bg('viewSource'),
    setMark: (c, key) => marks.set(key),
    gotoMark: (c, key) => marks.go(key),
    zoomIn: (c) => bg('zoom', { dir: c }),
    zoomOut: (c) => bg('zoom', { dir: -c }),
    zoomReset: () => bg('zoom', { dir: 0 }),
    openOmnibar: () => omnibar.open('all', false),
    openOmnibarNewTab: () => omnibar.open('all', true),
    openBookmarks: () => omnibar.open('bookmarks', false),
    openBookmarksNewTab: () => omnibar.open('bookmarks', true),
    editUrl: () => omnibar.open('all', false, location.href),
    editUrlNewTab: () => omnibar.open('all', true, location.href),
    switchTab: () => omnibar.open('tabs', false),
    enterFind: () => findbar.open(),
    findNext: (c) => find.step(c),
    findPrev: (c) => find.step(-c),
    goBack: (c) => history.go(-c),
    goForward: (c) => history.go(c),
    newTab: () => bg('newTab'),
    prevTab: (c) => bg('prevTab', { count: c }),
    nextTab: (c) => bg('nextTab', { count: c }),
    previousTab: () => bg('previousTab'),
    firstTab: (c) => bg('firstTab', { count: c }),
    lastTab: () => bg('lastTab'),
    duplicateTab: (c) => bg('duplicateTab', { count: c }),
    closeTab: (c) => bg('closeTab', { count: c }),
    restoreTab: (c) => bg('restoreTab', { count: c }),
    moveTabToNewWindow: () => bg('moveTabToNewWindow'),
    togglePin: () => bg('togglePin'),
    toggleMute: () => bg('toggleMute').then((r) => r && hud.flash(r.muted ? 'Tab muted' : 'Tab unmuted')),
    moveTabLeft: (c) => bg('moveTab', { delta: -c }),
    moveTabRight: (c) => bg('moveTab', { delta: c }),
    closeOtherTabs: () => bg('closeOtherTabs'),
    showHelp: () => help.toggle(),
    openOptions: () => bg('openOptions'),
  };

  function run(name, count) {
    if (ARG_COMMANDS.has(name)) {
      pendingArg = { name, count };
      hud.show(name === 'setMark' ? 'Set mark: press a letter' : 'Go to mark: press a letter or `');
      return;
    }
    if (TOP_ONLY.has(name) && !isTop) {
      send('toTop', { msg: { type: 'runCommand', name, count } });
      return;
    }
    try {
      IMPL[name]?.(count);
    } catch (err) {
      console.warn('[vimnav]', name, err);
    }
  }

  // ---------------------------------------------------------------- key dispatch

  let keyBuf = [];
  let countStr = '';
  let pendingArg = null;
  const resetKeys = () => { keyBuf = []; countStr = ''; pendingArg = null; };

  function handleNormal(key) {
    if (pendingArg) {
      const { name, count } = pendingArg;
      pendingArg = null;
      hud.hide();
      if (key !== '<esc>') IMPL[name](count, key);
      return true;
    }
    if (key === '<esc>') {
      const had = keyBuf.length || countStr;
      resetKeys();
      if (find.matches.length) { find.clear(); return true; }
      return !!had;
    }
    if (!keyBuf.length && !countStr && passKeys.has(key)) return false;
    if (!keyBuf.length && /^[0-9]$/.test(key) && (countStr || key !== '0') && !keymap.has(key)) {
      countStr += key;
      return true;
    }
    const seq = [...keyBuf, key].join(SEP);
    if (keymap.has(seq)) {
      const count = Math.max(1, Math.min(999, parseInt(countStr || '1', 10)));
      keyBuf = [];
      countStr = '';
      run(keymap.get(seq), count);
      return true;
    }
    if (prefixes.has(seq)) {
      keyBuf.push(key);
      return true;
    }
    if (keyBuf.length) {
      keyBuf = [];
      return handleNormal(key);
    }
    countStr = '';
    return false;
  }

  const suppressed = new Set();
  function consume(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    suppressed.add(e.code || e.key);
  }

  function onKeydown(e) {
    if (!alive()) { teardown(); return; }
    if (!e.isTrusted || e.isComposing) return;
    const key = keyName(e);
    if (!key) return;
    keyRepeat = e.repeat;
    if (location.href !== lastHref) applyExclusions();

    switch (mode) {
      case 'hints': consume(e); hints.handleKey(key); return;
      case 'omnibar': if (omnibar.handleKey(key)) consume(e); else e.stopImmediatePropagation(); return;
      case 'find': if (findbar.handleKey(key)) consume(e); else e.stopImmediatePropagation(); return;
      case 'help': if (help.handleKey(key)) consume(e); return;
    }
    if (disabled) return;
    if (mode === 'insert') {
      if (key === '<esc>') { setMode('normal'); consume(e); }
      return;
    }
    const active = deepActiveElement();
    if (isEditable(active)) {
      if (key === '<esc>') { active.blur(); consume(e); }
      return;
    }
    if (mode === 'visual') {
      if (visual.handleKey(key)) consume(e);
      return;
    }
    if (handleNormal(key)) consume(e);
  }
  function onKeyOther(e) {
    const c = e.code || e.key;
    if (!suppressed.has(c)) return;
    if (e.type === 'keyup') suppressed.delete(c);
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  function onMousedown(e) {
    const t = e.composedPath()[0];
    if (t !== uiHost) lastClicked = t;
  }
  function onBlur(e) {
    if (e.target === window) { suppressed.clear(); keyRepeat = false; }
  }

  const LISTENERS = [
    ['keydown', onKeydown], ['keypress', onKeyOther], ['keyup', onKeyOther],
    ['mousedown', onMousedown], ['blur', onBlur],
  ];
  for (const [t, f] of LISTENERS) window.addEventListener(t, f, true);

  function onMessage(msg) {
    if (msg?.type === 'runCommand' && isTop) {
      if (mode === 'hints') hints.exit();
      run(msg.name, msg.count || 1);
    } else if (msg?.type === 'scrollTo') {
      scrollElTo(null, msg.x, msg.y);
    }
    return false;
  }
  try { chrome.runtime.onMessage.addListener(onMessage); } catch { /* context gone */ }

  function teardown() {
    for (const [t, f] of LISTENERS) window.removeEventListener(t, f, true);
    uiHost?.remove();
    if (window.__vimnav === api) delete window.__vimnav;
  }
  const api = { alive, teardown };
  window.__vimnav = api;
})();
