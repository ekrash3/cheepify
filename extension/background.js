// Opens Cheepify in the side panel and adds right-click menu items.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'cheepify-page', title: 'Read this page in Cheepify', contexts: ['page'] });
  chrome.contextMenus.create({ id: 'cheepify-sel', title: 'Read selection in Cheepify', contexts: ['selection'] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab) return;
  // Open the panel first, while the click still counts as a user gesture.
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  let pending;
  if (info.menuItemId === 'cheepify-sel') {
    pending = { title: tab.title, text: info.selectionText || '', url: tab.url };
  } else {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['vendor/Readability.js'] });
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          try {
            const a = new Readability(document.cloneNode(true)).parse();
            if (a && a.content) return { title: a.title || document.title, html: a.content };
          } catch {}
          return { title: document.title, text: document.body.innerText };
        },
      });
      pending = { ...res.result, url: tab.url };
    } catch (e) {
      return;
    }
  }
  await chrome.storage.session.set({ pending: { ...pending, at: Date.now() } });
});
