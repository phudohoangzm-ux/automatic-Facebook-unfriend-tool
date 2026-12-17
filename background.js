// Click the extension icon → open the panel. If the content script isn't on
// the page yet (tab opened before the extension was installed), inject it.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https:\/\/(www|web)\.facebook\.com\//.test(tab.url || '')) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'toggle-panel' });
  } catch {
    try { await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page-hook.js'], world: 'MAIN' }); } catch {}
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    try { await chrome.tabs.sendMessage(tab.id, { type: 'toggle-panel' }); } catch {}
  }
});

// Timer for content scripts in background tabs. Chrome throttles setTimeout in hidden
// tabs (down to once a minute), which froze runs when the user switched tabs. A message
// reply from here is not throttled, so the Facebook tab keeps working while hidden.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'sleep') {
    setTimeout(() => sendResponse(true), Math.min(Math.max(0, +msg.ms || 0), 25000));
    return true; // keep the channel open until we answer
  }
});
