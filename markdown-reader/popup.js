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
