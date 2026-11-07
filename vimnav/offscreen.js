// Clipboard access for the service worker (which has no DOM).
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false;
  const ta = document.getElementById('ta');
  if (msg.type === 'copy') {
    ta.value = msg.text;
    ta.select();
    sendResponse({ ok: document.execCommand('copy') });
  } else if (msg.type === 'paste') {
    ta.value = '';
    ta.focus();
    document.execCommand('paste');
    sendResponse({ text: ta.value });
  }
  return false;
});
