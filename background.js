// background.js - Service Worker for Skydive Mini
// Handles side panel toggle, tab navigation, new-tab following (e.g. video sites opening links in new tabs),
// content script injection recovery, and on-demand compressed viewport screenshots.

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

// Fallback click handler for browsers/versions where setPanelBehavior isn't supported
chrome.action.onClicked.addListener(async (tab) => {
  if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.windowId != null) {
    try {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    } catch (err) {
      console.warn("[Skydive Mini] Failed to open side panel:", err);
    }
  }
});

// Track newly opened tabs spawned by the active tab (very common on video sites like Bilibili)
let recentSpawnedTab = null;

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId != null) {
    recentSpawnedTab = {
      id: tab.id,
      openerTabId: tab.openerTabId,
      createdAt: Date.now()
    };
  }
});

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

function isScriptableUrl(url) {
  if (!url) return false;
  return url.startsWith("http://") || url.startsWith("https://");
}

async function waitForTabComplete(tabId, timeoutMs = 10000) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) return null;
  if (tab.status === "complete") return tab;

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(async () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(await chrome.tabs.get(tabId).catch(() => null));
    }, timeoutMs);

    function listener(updatedTabId, changeInfo, updatedTab) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve(updatedTab);
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function ensureContentScript(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: "SKYDIVE_PING" });
    if (ping && ping.ok) return true;
  } catch (_) {
    // Content script not yet injected; inject it now.
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
  return true;
}

async function sendToTabWithRecovery(tabId, message) {
  await ensureContentScript(tabId);
  return chrome.tabs.sendMessage(tabId, message);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "BG_GET_ACTIVE_TAB") {
        const tab = await getActiveTab();
        sendResponse({ ok: true, tab });
        return;
      }

      if (msg.type === "BG_NAVIGATE") {
        let tab = await getActiveTab();
        const url = msg.url;
        if (!url || !/^https?:\/\//i.test(url)) {
          sendResponse({ ok: false, error: "无效网址，必须以 http:// 或 https:// 开头" });
          return;
        }
        if (!tab) {
          tab = await chrome.tabs.create({ url, active: true });
        } else {
          await chrome.tabs.update(tab.id, { url });
        }
        const loaded = await waitForTabComplete(tab.id, 12000);
        // Brief settle delay for SPA hydration
        await new Promise((r) => setTimeout(r, 450));
        sendResponse({ ok: true, tab: loaded || tab });
        return;
      }

      if (msg.type === "BG_GET_SNAPSHOT") {
        // Always track the user's currently active tab so new tabs or manual tab switches stay in sync
        const tab = (await getActiveTab()) || (msg.tabId ? await chrome.tabs.get(msg.tabId).catch(() => null) : null);
        if (!tab) {
          sendResponse({ ok: false, error: "未找到当前活动标签页" });
          return;
        }
        if (!isScriptableUrl(tab.url)) {
          sendResponse({
            ok: true,
            snapshot: {
              url: tab.url || "about:blank",
              title: tab.title || "浏览器内置页",
              nonScriptable: true,
              scrollY: 0,
              viewportHeight: 0,
              scrollHeight: 0,
              elements: [],
              textPreview: "当前是浏览器新标签页或设置页，请先导航到目标网站（例如 https://www.bilibili.com 或 https://www.youtube.com）。"
            },
            tabId: tab.id
          });
          return;
        }

        const res = await sendToTabWithRecovery(tab.id, {
          type: "CONTENT_EXTRACT_SNAPSHOT",
          maxElements: msg.maxElements || 110
        });
        sendResponse({ ok: true, snapshot: res.snapshot, tabId: tab.id });
        return;
      }

      if (msg.type === "BG_EXECUTE_ACTION") {
        const tab = (await getActiveTab()) || (msg.tabId ? await chrome.tabs.get(msg.tabId).catch(() => null) : null);
        if (!tab || !isScriptableUrl(tab.url)) {
          sendResponse({ ok: false, error: "当前页面无法直接执行页面操作，请先导航到具体网站。" });
          return;
        }

        const beforeTabId = tab.id;
        const beforeUrl = tab.url;
        const startedAt = Date.now();
        recentSpawnedTab = null;

        async function detectSpawnedOrActiveTab() {
          const currentActive = await getActiveTab();
          if (currentActive && currentActive.id !== beforeTabId) {
            return currentActive;
          }
          if (
            recentSpawnedTab &&
            recentSpawnedTab.openerTabId === beforeTabId &&
            recentSpawnedTab.createdAt >= startedAt - 100
          ) {
            const spawned = await chrome.tabs.get(recentSpawnedTab.id).catch(() => null);
            if (spawned) {
              await chrome.tabs.update(spawned.id, { active: true }).catch(() => {});
              return spawned;
            }
          }
          return null;
        }

        let execRes;
        try {
          execRes = await sendToTabWithRecovery(beforeTabId, {
            type: "CONTENT_EXECUTE_ACTION",
            action: msg.action,
            safeMode: msg.safeMode !== false
          });
        } catch (err) {
          // If the click triggered an immediate full-page navigation or opened a new tab,
          // the content-script message channel can close mid-flight. Treat it as success!
          await new Promise((r) => setTimeout(r, 500));
          const switchedTab = await detectSpawnedOrActiveTab();
          if (switchedTab) {
            const loaded = await waitForTabComplete(switchedTab.id, 10000);
            await new Promise((r) => setTimeout(r, 350));
            sendResponse({
              ok: true,
              result: {
                executed: true,
                urlChanged: true,
                switchedToNewTab: true,
                newTabId: switchedTab.id,
                newUrl: (loaded && loaded.url) || switchedTab.url,
                domChanged: true,
                summary: `已自动切换到新打开的标签页：${(loaded && loaded.title) || switchedTab.url}`
              }
            });
            return;
          }
          const refreshed = await waitForTabComplete(beforeTabId, 10000);
          if (refreshed && refreshed.url !== beforeUrl) {
            sendResponse({
              ok: true,
              result: {
                executed: true,
                urlChanged: true,
                newUrl: refreshed.url,
                newTabId: beforeTabId,
                domChanged: true,
                summary: `页面已跳转到 ${refreshed.title || refreshed.url}`
              }
            });
            return;
          }
          throw err;
        }

        // Check if clicking opened a new foreground/background tab (e.g. video cards or portal links)
        if (execRes && execRes.executed) {
          await new Promise((r) => setTimeout(r, 250));
          const switchedTab = await detectSpawnedOrActiveTab();
          if (switchedTab) {
            const loaded = await waitForTabComplete(switchedTab.id, 10000);
            await new Promise((r) => setTimeout(r, 350));
            execRes.newTabId = switchedTab.id;
            execRes.switchedToNewTab = true;
            execRes.urlChanged = true;
            execRes.newUrl = (loaded && loaded.url) || switchedTab.url;
            execRes.summary = `已自动切换到新打开的标签页：${(loaded && loaded.title) || execRes.newUrl}`;
          }
        }

        sendResponse({ ok: true, result: execRes });
        return;
      }

      if (msg.type === "BG_CLEAR_OVERLAY") {
        const tab = msg.tabId
          ? await chrome.tabs.get(msg.tabId).catch(() => null)
          : await getActiveTab();
        if (tab && isScriptableUrl(tab.url)) {
          await chrome.tabs.sendMessage(tab.id, { type: "CONTENT_CLEAR_OVERLAY" }).catch(() => {});
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_CAPTURE_SCREENSHOT") {
        const tab = await getActiveTab();
        if (!tab || !isScriptableUrl(tab.url)) {
          sendResponse({ ok: false, error: "当前页面无法截图" });
          return;
        }
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
          format: "jpeg",
          quality: 55
        });
        const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, "");
        sendResponse({ ok: true, mimeType: "image/jpeg", base64 });
        return;
      }

      sendResponse({ ok: false, error: `未知消息类型: ${msg.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();

  return true; // keep async channel open
});
