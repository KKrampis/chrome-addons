const { DEFAULT_SETTINGS, COMMANDS } = globalThis.VIMNAV;
const FIELDS = ['scrollStep', 'hintChars', 'smoothScroll', 'searchEngine', 'searchKeywords', 'excludedUrls', 'mappings'];
const $ = (id) => document.getElementById(id);

function fillForm(s) {
  for (const k of FIELDS) {
    const el = $(k);
    if (el.type === 'checkbox') el.checked = !!s[k];
    else el.value = s[k];
  }
}
function readForm() {
  const s = {};
  for (const k of FIELDS) {
    const el = $(k);
    s[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) || DEFAULT_SETTINGS[k] : el.value;
  }
  if (s.hintChars.replace(/\s/g, '').length < 2) s.hintChars = DEFAULT_SETTINGS.hintChars;
  return s;
}
function flash(text) {
  $('status').textContent = text;
  setTimeout(() => { $('status').textContent = ''; }, 1800);
}

function renderCommands() {
  const table = $('commands');
  let group = null;
  for (const c of COMMANDS) {
    if (c.group !== group) {
      group = c.group;
      const tr = table.insertRow();
      const th = document.createElement('th');
      th.colSpan = 3;
      th.textContent = group;
      tr.append(th);
    }
    const tr = table.insertRow();
    const keys = tr.insertCell();
    for (const k of c.keys) {
      const kbd = document.createElement('kbd');
      kbd.textContent = k;
      keys.append(kbd);
    }
    tr.insertCell().textContent = c.desc;
    const code = document.createElement('code');
    code.textContent = c.name;
    tr.insertCell().append(code);
  }
}

chrome.storage.sync.get(null).then((s) => fillForm({ ...DEFAULT_SETTINGS, ...s }));
renderCommands();
$('save').addEventListener('click', async () => {
  await chrome.storage.sync.set(readForm());
  flash('Saved');
});
$('reset').addEventListener('click', async () => {
  if (!confirm('Restore all settings to their defaults?')) return;
  await chrome.storage.sync.clear();
  fillForm(DEFAULT_SETTINGS);
  flash('Defaults restored');
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); $('save').click(); }
});
