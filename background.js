// background.js - Service Worker for CapyPilot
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
      console.warn("[CapyPilot] Failed to open side panel:", err);
    }
  }
});

// Track newly opened tabs spawned by the active tab (very common on video sites like Bilibili)
let recentSpawnedTab = null;

// Track cross-origin iframe unified element IDs per tab: tabId -> Map<unifiedId, { frameId, localId }>
const tabFrameElementMaps = new Map();

// Event-driven Live Vision watch state (active only during Live Voice call when Auto-Vision is ON)
let liveWatchActive = false;
let currentLang = "zh";

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId != null) {
    recentSpawnedTab = {
      id: tab.id,
      openerTabId: tab.openerTabId,
      createdAt: Date.now()
    };
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabFrameElementMaps.delete(tabId);
});

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

function isScriptableUrl(url) {
  if (!url) return false;
  return url.startsWith("http://") || url.startsWith("https://");
}

function broadcastLivePageEvent(payload) {
  if (!liveWatchActive) return;
  chrome.runtime.sendMessage({ type: "BG_LIVE_PAGE_EVENT", ...payload }).catch(() => {});
}

async function syncTabLiveWatch(tabId, enabled) {
  if (!tabId) return;
  try {
    if (enabled) {
      await ensureContentScript(tabId, false);
    }
    await chrome.tabs.sendMessage(
      tabId,
      { type: "CONTENT_SET_LIVE_WATCH", enabled: Boolean(enabled), lang: currentLang },
      { frameId: 0 }
    );
  } catch (_) {
    // Non-scriptable page or closed tab
  }
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (!liveWatchActive) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !isScriptableUrl(tab.url)) return;
  syncTabLiveWatch(tab.id, true);
  const titlePart = (tab.title || "").slice(0, 20) || (currentLang === "en" ? "New tab" : "新页面");
  broadcastLivePageEvent({
    reason: currentLang === "en" ? `Switched tab · ${titlePart}` : `切换标签页 · ${titlePart}`,
    tabId: tab.id,
    url: tab.url,
    title: tab.title || ""
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!liveWatchActive || !tab || !tab.active || !isScriptableUrl(tab.url)) return;
  if (changeInfo.status === "complete") {
    syncTabLiveWatch(tabId, true);
    const titlePart = (tab.title || "").slice(0, 20) || (currentLang === "en" ? "New page" : "新页面");
    broadcastLivePageEvent({
      reason: currentLang === "en" ? `Page loaded · ${titlePart}` : `页面加载完成 · ${titlePart}`,
      tabId,
      url: tab.url,
      title: tab.title || ""
    });
  } else if (changeInfo.url) {
    broadcastLivePageEvent({
      reason: currentLang === "en" ? "URL changed" : "网址切换",
      tabId,
      url: changeInfo.url,
      title: tab.title || ""
    });
  }
});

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

async function ensureContentScript(tabId, allFrames = false) {
  if (!allFrames) {
    try {
      const ping = await chrome.tabs.sendMessage(tabId, { type: "CAPYPILOT_PING" }, { frameId: 0 });
      if (ping && ping.ok) return true;
    } catch (_) {
      // Main-frame content script not yet injected; inject it now.
    }

    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ["content.js"]
    });
    return true;
  }

  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["content.js"]
  });
  return true;
}

async function sendToTabWithRecovery(tabId, message, frameId = 0) {
  await ensureContentScript(tabId, frameId !== 0);
  return chrome.tabs.sendMessage(tabId, message, { frameId });
}

async function mergeCrossOriginFrames(tabId, mainSnapshot) {
  const frameMap = new Map();
  tabFrameElementMaps.set(tabId, frameMap);

  if (!mainSnapshot || !mainSnapshot.hasCrossOriginFrames) {
    return mainSnapshot;
  }

  try {
    await ensureContentScript(tabId, true);
    const frameResults = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => (typeof window.__capyPilotExtractChildSnapshot === "function" ? window.__capyPilotExtractChildSnapshot() : null)
    });

    if (!Array.isArray(frameResults) || frameResults.length === 0) {
      return mainSnapshot;
    }

    let nextId = (mainSnapshot.elements || []).reduce((m, e) => Math.max(m, e.id || 0), 0) + 1;
    let addedCount = 0;
    const extraDigests = [];

    for (const item of frameResults) {
      if (!item || item.frameId === 0 || !item.result) continue;
      const childSnap = item.result;
      if (childSnap.pageDigest && (!mainSnapshot.pageDigest || mainSnapshot.pageDigest.length < 180)) {
        extraDigests.push(childSnap.pageDigest);
      }
      if (!Array.isArray(childSnap.elements)) continue;
      for (const el of childSnap.elements) {
        if (addedCount >= 45) break;
        const unifiedId = nextId++;
        frameMap.set(unifiedId, { frameId: item.frameId, localId: el.id });
        mainSnapshot.elements.push({
          ...el,
          id: unifiedId,
          inIframe: true
        });
        addedCount++;
      }
    }

    if (extraDigests.length > 0) {
      mainSnapshot.pageDigest = [mainSnapshot.pageDigest, ...extraDigests]
        .filter(Boolean)
        .join(" | ")
        .slice(0, 560);
    }
  } catch (_) {
    // Graceful degradation if a sandboxed iframe refuses script injection
  }

  return mainSnapshot;
}

async function resolveCrossOriginFrameId(tabId, hitSrc) {
  try {
    await ensureContentScript(tabId, true);
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => ({ href: window.location.href, isTop: window === window.top })
    });
    const cleanTarget = String(hitSrc || "").split("#")[0];
    let fallbackFrameId = null;
    for (const r of results || []) {
      if (!r || r.frameId === 0 || !r.result || r.result.isTop) continue;
      if (fallbackFrameId == null) fallbackFrameId = r.frameId;
      const href = String(r.result.href || "").split("#")[0];
      if (cleanTarget && (href === cleanTarget || href.startsWith(cleanTarget) || cleanTarget.startsWith(href))) {
        return r.frameId;
      }
    }
    return fallbackFrameId;
  } catch (_) {
    return null;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg && msg.lang) {
        currentLang = msg.lang === "en" ? "en" : "zh";
      }
      const isEn = currentLang === "en";

      if (msg.type === "CONTENT_LIVE_VISUAL_HINT") {
        if (liveWatchActive && sender && sender.tab && sender.tab.active) {
          broadcastLivePageEvent({
            reason: msg.reason || (isEn ? "Page changed" : "页面变化"),
            tabId: sender.tab.id,
            url: sender.tab.url || "",
            title: sender.tab.title || ""
          });
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_SET_LIVE_WATCH") {
        liveWatchActive = Boolean(msg.enabled);
        const tab = await getActiveTab();
        if (tab && isScriptableUrl(tab.url)) {
          await syncTabLiveWatch(tab.id, liveWatchActive);
        }
        sendResponse({ ok: true, enabled: liveWatchActive });
        return;
      }

      if (msg.type === "BG_GET_ACTIVE_TAB") {
        const tab = await getActiveTab();
        sendResponse({ ok: true, tab });
        return;
      }

      if (msg.type === "BG_NAVIGATE") {
        let tab = await getActiveTab();
        const url = msg.url;
        if (!url || !/^https?:\/\//i.test(url)) {
          sendResponse({
            ok: false,
            error: isEn ? "Invalid URL: must start with http:// or https://" : "无效网址，必须以 http:// 或 https:// 开头"
          });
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
        if (liveWatchActive) {
          syncTabLiveWatch(tab.id, true);
        }
        sendResponse({ ok: true, tab: loaded || tab });
        return;
      }

      if (msg.type === "BG_GET_SNAPSHOT") {
        // Always track the user's currently active tab so new tabs or manual tab switches stay in sync
        const tab = (await getActiveTab()) || (msg.tabId ? await chrome.tabs.get(msg.tabId).catch(() => null) : null);
        if (!tab) {
          sendResponse({ ok: false, error: isEn ? "No active browser tab found" : "未找到当前活动标签页" });
          return;
        }
        if (!isScriptableUrl(tab.url)) {
          sendResponse({
            ok: true,
            snapshot: {
              url: tab.url || "about:blank",
              title: tab.title || (isEn ? "Browser Page" : "浏览器内置页"),
              nonScriptable: true,
              scrollY: 0,
              viewportHeight: 0,
              scrollHeight: 0,
              elements: [],
              textPreview: isEn
                ? "This is a browser internal page. Navigate to a website first (e.g. https://www.youtube.com)."
                : "当前是浏览器新标签页或设置页，请先导航到目标网站（例如 https://www.bilibili.com 或 https://www.youtube.com）。"
            },
            tabId: tab.id
          });
          return;
        }

        const res = await sendToTabWithRecovery(
          tab.id,
          {
            type: "CONTENT_EXTRACT_SNAPSHOT",
            maxElements: msg.maxElements || 110,
            lang: currentLang
          },
          0
        );
        const merged = await mergeCrossOriginFrames(tab.id, res.snapshot);
        sendResponse({ ok: true, snapshot: merged, tabId: tab.id });
        return;
      }

      if (msg.type === "BG_EXECUTE_ACTION") {
        const tab = (await getActiveTab()) || (msg.tabId ? await chrome.tabs.get(msg.tabId).catch(() => null) : null);
        if (!tab || !isScriptableUrl(tab.url)) {
          sendResponse({
            ok: false,
            error: isEn
              ? "Cannot run page actions on this tab. Navigate to a website first."
              : "当前页面无法直接执行页面操作，请先导航到具体网站。"
          });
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

        // Route action to child iframe if element_id was merged from a cross-origin iframe
        let targetFrameId = 0;
        let dispatchedAction = msg.action;
        if (msg.action && msg.action.element_id != null) {
          const frameMap = tabFrameElementMaps.get(beforeTabId);
          const mapped = frameMap && frameMap.get(Number(msg.action.element_id));
          if (mapped) {
            targetFrameId = mapped.frameId;
            dispatchedAction = { ...msg.action, element_id: mapped.localId };
          }
        }

        let execRes;
        try {
          execRes = await sendToTabWithRecovery(
            beforeTabId,
            {
              type: "CONTENT_EXECUTE_ACTION",
              action: dispatchedAction,
              safeMode: msg.safeMode !== false,
              lang: currentLang
            },
            targetFrameId
          );

          // If click_xy landed on a cross-origin iframe in the top frame, forward to that child frame!
          if (
            targetFrameId === 0 &&
            dispatchedAction &&
            dispatchedAction.type === "click_xy" &&
            execRes &&
            execRes.crossOriginFrameHit
          ) {
            const subFrameId = await resolveCrossOriginFrameId(beforeTabId, execRes.crossOriginFrameHit.src);
            if (subFrameId != null) {
              execRes = await sendToTabWithRecovery(
                beforeTabId,
                {
                  type: "CONTENT_EXECUTE_ACTION",
                  action: {
                    ...dispatchedAction,
                    x: execRes.crossOriginFrameHit.subX,
                    y: execRes.crossOriginFrameHit.subY
                  },
                  safeMode: msg.safeMode !== false,
                  lang: currentLang
                },
                subFrameId
              );
            }
          }
        } catch (err) {
          // If the click triggered an immediate full-page navigation or opened a new tab,
          // the content-script message channel can close mid-flight. Treat it as success!
          await new Promise((r) => setTimeout(r, 500));
          const switchedTab = await detectSpawnedOrActiveTab();
          if (switchedTab) {
            const loaded = await waitForTabComplete(switchedTab.id, 10000);
            await new Promise((r) => setTimeout(r, 350));
            const titleOrUrl = (loaded && loaded.title) || switchedTab.url;
            sendResponse({
              ok: true,
              result: {
                executed: true,
                urlChanged: true,
                switchedToNewTab: true,
                newTabId: switchedTab.id,
                newUrl: (loaded && loaded.url) || switchedTab.url,
                domChanged: true,
                summary: isEn ? `Switched to new tab: ${titleOrUrl}` : `已自动切换到新打开的标签页：${titleOrUrl}`
              }
            });
            return;
          }
          const refreshed = await waitForTabComplete(beforeTabId, 10000);
          if (refreshed && refreshed.url !== beforeUrl) {
            const titleOrUrl = refreshed.title || refreshed.url;
            sendResponse({
              ok: true,
              result: {
                executed: true,
                urlChanged: true,
                newUrl: refreshed.url,
                newTabId: beforeTabId,
                domChanged: true,
                summary: isEn ? `Navigated to ${titleOrUrl}` : `页面已跳转到 ${titleOrUrl}`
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
            const titleOrUrl = (loaded && loaded.title) || execRes.newUrl;
            execRes.summary = isEn ? `Switched to new tab: ${titleOrUrl}` : `已自动切换到新打开的标签页：${titleOrUrl}`;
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
          await chrome.tabs.sendMessage(tab.id, { type: "CONTENT_CLEAR_OVERLAY" }, { frameId: 0 }).catch(() => {});
          const frameMap = tabFrameElementMaps.get(tab.id);
          if (frameMap && frameMap.size > 0) {
            const uniqueFrames = new Set(Array.from(frameMap.values()).map((v) => v.frameId));
            for (const fid of uniqueFrames) {
              await chrome.tabs.sendMessage(tab.id, { type: "CONTENT_CLEAR_OVERLAY" }, { frameId: fid }).catch(() => {});
            }
          }
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_CAPTURE_SCREENSHOT") {
        const tab = await getActiveTab();
        if (!tab || !isScriptableUrl(tab.url)) {
          sendResponse({ ok: false, error: isEn ? "Cannot capture screenshot on this tab" : "当前页面无法截图" });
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

      sendResponse({ ok: false, error: isEn ? `Unknown message: ${msg.type}` : `未知消息类型: ${msg.type}` });
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();

  return true; // keep async channel open
});
