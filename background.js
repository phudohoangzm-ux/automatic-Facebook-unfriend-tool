// Click the extension icon → open the panel. If the content script isn't on
// the page yet (tab opened before the extension was installed), inject it.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !/^https:\/\/(www|web)\.facebook\.com\//.test(tab.url || '')) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'toggle-panel' });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    try { await chrome.tabs.sendMessage(tab.id, { type: 'toggle-panel' }); } catch {}
  }
});
