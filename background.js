// background.js - Service Worker for CapyPilot
// Handles side panel toggle, tab navigation, new-tab following (e.g. video sites opening links in new tabs),
// content script injection recovery, and on-demand compressed viewport screenshots.

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    // Clicking the toolbar icon activates the top Dynamic Island + Live Voice directly (no sidebar takeover)
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

// Persisted Dynamic Island state (replayed seamlessly across tab switches & navigations)
let islandVisible = false;
let islandOffsetX = 0;
let islandTopY = 4;
let islandWidth = 300;
let islandDocked = false;
let islandState = {
  liveState: "idle",
  muted: false,
  userText: "",
  statusHint: "",
  audioLevel: 0,
  modelBubble: null,
  lang: "zh"
};

function clampIslandWidth(w) {
  const n = Number(w);
  if (!Number.isFinite(n)) return 300;
  return Math.max(220, Math.min(460, Math.round(n)));
}

let offscreenCreating = null;
async function ensureOffscreenDocument() {
  if (!chrome.offscreen) return false;
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL("offscreen.html")]
    });
    if (existing && existing.length > 0) return true;
  }
  if (offscreenCreating) {
    await offscreenCreating;
    return true;
  }
  offscreenCreating = chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
      justification: "Run persistent Gemini Live bidirectional voice stream and Sound A playback across browser tabs."
    })
    .catch((err) => {
      if (!/single offscreen document/i.test(String(err || ""))) throw err;
    })
    .finally(() => {
      offscreenCreating = null;
    });
  await offscreenCreating;
  return true;
}

async function sendToOffscreen(msg) {
  await ensureOffscreenDocument();
  let lastErr = null;
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (err) {
      lastErr = err;
      const errText = String((err && err.message) || err || "");
      if (!/receiving end does not exist|message port closed/i.test(errText)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw lastErr || new Error("Offscreen host did not respond");
}

function updateActionBadge(liveState, errorText = "") {
  if (!chrome.action || !chrome.action.setBadgeText) return;
  if (liveState === "live") {
    chrome.action.setBadgeText({ text: "LIVE" }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#10B981" }).catch(() => {});
    chrome.action.setTitle?.({ title: "CapyPilot · LIVE（点击隐藏灵动岛）" }).catch?.(() => {});
  } else if (liveState === "connecting" || liveState === "reconnecting" || liveState === "working") {
    chrome.action.setBadgeText({ text: "…" }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#F59E0B" }).catch(() => {});
    chrome.action.setTitle?.({ title: "CapyPilot · 正在连接…" }).catch?.(() => {});
  } else if (liveState === "error") {
    chrome.action.setBadgeText({ text: "!" }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#EF4444" }).catch(() => {});
    const shortErr = String(errorText || "连接失败").slice(0, 120);
    chrome.action.setTitle?.({ title: `CapyPilot · ${shortErr}` }).catch?.(() => {});
  } else {
    chrome.action.setBadgeText({ text: "" }).catch(() => {});
    chrome.action.setTitle?.({ title: "CapyPilot · Live Voice" }).catch?.(() => {});
  }
}

async function pushIslandToTab(tabId, { openDrawer = false } = {}) {
  if (!tabId) return false;
  try {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !isScriptableUrl(tab.url)) return false;
    if (islandVisible) {
      await ensureContentScript(tab.id, false);
    }
    await chrome.tabs.sendMessage(
      tab.id,
      {
        type: "CONTENT_ISLAND_UPDATE",
        visible: islandVisible,
        offsetX: islandOffsetX,
        topY: islandTopY,
        width: islandWidth,
        docked: islandDocked,
        state: islandState,
        cursorPos: lastCursorPos,
        showCursor: showVirtualCursor,
        openDrawer: Boolean(openDrawer)
      },
      { frameId: 0 }
    );
    return true;
  } catch (err) {
    console.warn("[CapyPilot] pushIslandToTab failed:", err && err.message ? err.message : err);
    return false;
  }
}

async function pushIslandToActiveTab() {
  const tab = await getActiveTab();
  if (tab && tab.id != null) {
    await pushIslandToTab(tab.id);
  }
}

async function pushIslandToAllTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const t of tabs || []) {
      if (t && t.id != null && isScriptableUrl(t.url)) {
        chrome.tabs
          .sendMessage(
            t.id,
            {
              type: "CONTENT_ISLAND_UPDATE",
              visible: islandVisible,
              offsetX: islandOffsetX,
              topY: islandTopY,
              width: islandWidth,
              docked: islandDocked,
              state: islandState,
              cursorPos: lastCursorPos,
              showCursor: showVirtualCursor
            },
            { frameId: 0 }
          )
          .catch(() => {});
      }
    }
  } catch (_) {}
}

async function hideIslandEverywhere() {
  islandVisible = false;
  islandDocked = false;
  islandState = {
    ...islandState,
    liveState: "idle",
    muted: false,
    userText: "",
    statusHint: "",
    audioLevel: 0,
    modelBubble: null
  };
  updateActionBadge("idle");
  sendToOffscreen({ type: "OFFSCREEN_STOP_LIVE" }).catch(() => {});
  await pushIslandToAllTabs();
}

async function getStoredConfig() {
  try {
    const stored = await chrome.storage.local.get(["capyPilotConfig", "skydiveConfig"]);
    return stored.capyPilotConfig || stored.skydiveConfig || {};
  } catch (_) {
    return {};
  }
}

async function getStoredApiKey() {
  const cfg = await getStoredConfig();
  return String(cfg.apiKey || "").trim();
}

let actionConnectBusy = false;

// 1-click toolbar icon toggle:
// - While connecting -> ignore accidental double-click
// - When already visible & active (or visible on a scriptable webpage) -> Stop Live + Completely hide Island
// - Otherwise -> Show Dynamic Island immediately + Start Live Voice (with clear error badge/tooltip on failure)
chrome.action.onClicked.addListener(async (tab) => {
  const cfg = await getStoredConfig();
  const apiKey = String(cfg.apiKey || "").trim();
  if (!apiKey) {
    // First-time setup: open right-side Settings Panel directly (trusted user gesture!)
    if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.windowId != null) {
      chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
        chrome.runtime.openOptionsPage?.();
      });
    } else {
      chrome.runtime.openOptionsPage?.();
    }
    return;
  }

  if (actionConnectBusy || islandState.liveState === "connecting") {
    if (tab && tab.id != null && isScriptableUrl(tab.url)) {
      pushIslandToTab(tab.id);
    }
    return;
  }

  const isScriptable = Boolean(tab && isScriptableUrl(tab.url));
  const isLiveRunning =
    islandState.liveState === "live" ||
    islandState.liveState === "reconnecting" ||
    islandState.liveState === "working";

  if (islandVisible && (isLiveRunning || isScriptable)) {
    await hideIslandEverywhere();
    return;
  }

  if (cfg && Number.isFinite(Number(cfg.islandWidth))) {
    islandWidth = clampIslandWidth(cfg.islandWidth);
  }

  // Providers without native Live Voice (DeepSeek / Kimi / GLM / OpenAI): open Dynamic Island cleanly in Text-Ready mode
  const supportsLiveVoice = !cfg.provider || cfg.provider === "gemini" || cfg.provider === "qwen";
  if (!supportsLiveVoice) {
    islandVisible = true;
    islandState = {
      ...islandState,
      liveState: "idle",
      statusHint: "",
      modelBubble: null
    };
    updateActionBadge("idle");
    if (tab && tab.id != null && isScriptable) {
      await pushIslandToTab(tab.id, { openDrawer: true });
    } else if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.windowId != null) {
      chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    }
    return;
  }

  actionConnectBusy = true;
  islandVisible = true;
  islandState = {
    ...islandState,
    liveState: "connecting",
    statusHint: currentLang === "en" ? "Connecting…" : "连接中…",
    modelBubble: null
  };
  updateActionBadge("connecting");
  // Mount Dynamic Island immediately on scriptable pages BEFORE waiting for WebSocket handshake
  if (tab && tab.id != null && isScriptable) {
    await pushIslandToTab(tab.id);
  }
  try {
    const res = await sendToOffscreen({ type: "OFFSCREEN_START_LIVE", config: cfg });
    if (!res || !res.ok) {
      const errMsg =
        (res && res.error) || (currentLang === "en" ? "Failed to start Live Voice" : "启动实时语音失败");
      islandState = {
        ...islandState,
        liveState: "idle",
        statusHint: "",
        modelBubble: { text: errMsg, isFinal: true, kind: "error" }
      };
      if (!isScriptable) islandVisible = false;
      updateActionBadge("error", errMsg);
      pushIslandToActiveTab();
    } else if (tab && tab.id != null && isScriptable) {
      arriveCursorOnTab(tab.id, 540, 240);
    }
  } catch (err) {
    const errMsg = (err && err.message) || String(err);
    islandState = {
      ...islandState,
      liveState: "idle",
      statusHint: "",
      modelBubble: { text: errMsg, isFinal: true, kind: "error" }
    };
    if (!isScriptable) islandVisible = false;
    updateActionBadge("error", errMsg);
    pushIslandToActiveTab();
  } finally {
    actionConnectBusy = false;
  }
});

// Track newly opened tabs spawned by the active tab (very common on video sites like Bilibili)
let recentSpawnedTab = null;

// Track cross-origin iframe unified element IDs per tab: tabId -> Map<unifiedId, { frameId, localId }>
const tabFrameElementMaps = new Map();

// Track recently activated tab IDs (MRU order: index 0 is current active tab, index 1 is previous tab)
const recentTabIds = [];
function recordTabActivation(tabId) {
  if (tabId == null) return;
  const idx = recentTabIds.indexOf(tabId);
  if (idx !== -1) recentTabIds.splice(idx, 1);
  recentTabIds.unshift(tabId);
  if (recentTabIds.length > 20) recentTabIds.length = 20;
}

// Event-driven Live Vision watch state (active only during Live Voice call when Auto-Vision is ON)
let liveWatchActive = false;
let currentLang = "zh";

// Persisted normalized cursor state across tabs & navigations (eliminates teleporting)
let lastCursorPos = { nx: 780, ny: 760 };
let showVirtualCursor = true;
chrome.storage?.local?.get(["capyPilotConfig", "capyIslandOffsetX", "capyIslandTopY"], (res) => {
  const cfg = res && res.capyPilotConfig;
  if (cfg && typeof cfg.showVirtualCursor === "boolean") {
    showVirtualCursor = cfg.showVirtualCursor;
  }
  if (cfg && Number.isFinite(Number(cfg.islandWidth))) {
    islandWidth = clampIslandWidth(cfg.islandWidth);
  }
  if (res && Number.isFinite(res.capyIslandOffsetX)) {
    islandOffsetX = res.capyIslandOffsetX;
  }
  if (res && Number.isFinite(res.capyIslandTopY)) {
    islandTopY = Math.max(4, Math.round(res.capyIslandTopY));
  }
});

async function arriveCursorOnTab(tabId, targetNx = 520, targetNy = 220) {
  if (!showVirtualCursor || tabId == null) return;
  try {
    const res = await sendToTabWithRecovery(
      tabId,
      {
        type: "CONTENT_CURSOR_ARRIVE",
        startCursor: lastCursorPos,
        showCursor: showVirtualCursor,
        targetNx,
        targetNy
      },
      0
    );
    if (res && res.cursorPos && Number.isFinite(res.cursorPos.nx) && Number.isFinite(res.cursorPos.ny)) {
      lastCursorPos = res.cursorPos;
    }
  } catch (_) {}
}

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
  const idx = recentTabIds.indexOf(tabId);
  if (idx !== -1) recentTabIds.splice(idx, 1);
});

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const active = tabs[0] || null;
  if (active && active.id != null) {
    if (recentTabIds[0] !== active.id) recordTabActivation(active.id);
  }
  return active;
}

async function listWindowTabs() {
  const active = await getActiveTab();
  const queryOpts = active && active.windowId != null ? { windowId: active.windowId } : { lastFocusedWindow: true };
  const tabs = await chrome.tabs.query(queryOpts);
  const prevTabId = recentTabIds.find((id) => id !== (active && active.id)) ?? null;
  return (tabs || [])
    .slice(0, 25)
    .map((t) => ({
      id: t.id,
      index: t.index,
      title: (t.title || "").slice(0, 80),
      url: (t.url || "").slice(0, 160),
      active: Boolean(t.active),
      previous: Boolean(prevTabId != null && t.id === prevTabId),
      pinned: Boolean(t.pinned),
      audible: Boolean(t.audible),
      scriptable: isScriptableUrl(t.url)
    }));
}

function findMatchingTab(tabs, { tabId = null, query = "" } = {}) {
  if (!Array.isArray(tabs) || tabs.length === 0) return null;
  if (tabId != null && Number.isFinite(Number(tabId))) {
    const exact = tabs.find((t) => t.id === Number(tabId));
    if (exact) return exact;
  }
  const q = String(query || "").trim().toLowerCase();
  if (!q) return null;

  if (/^(prev|previous|last|back|刚才|上一个|刚才那个|前一个|回去)$/i.test(q)) {
    return tabs.find((t) => t.previous) || tabs.find((t) => !t.active) || null;
  }
  if (/^(current|this|当前|这个|本页)$/i.test(q)) {
    return tabs.find((t) => t.active) || null;
  }

  // Common site aliases for natural voice commands (e.g. "B站" -> bilibili)
  const aliasMap = {
    b站: "bilibili",
    哔哩哔哩: "bilibili",
    油管: "youtube",
    知乎: "zhihu",
    教务: "jwxt",
    小红书: "xiaohongshu",
    淘宝: "taobao",
    京东: "jd.com",
    百度: "baidu",
    谷歌: "google",
    微信: "weixin",
    微博: "weibo"
  };
  const expanded = [q];
  for (const [k, v] of Object.entries(aliasMap)) {
    if (q.includes(k)) expanded.push(v);
  }

  let best = null;
  let bestScore = 0;
  for (const t of tabs) {
    const hay = `${t.title || ""} ${t.url || ""}`.toLowerCase();
    let score = 0;
    for (const term of expanded) {
      if (hay.includes(term)) {
        score += 10 + term.length;
        if (t.title.toLowerCase().includes(term)) score += 4;
      }
    }
    if (score > 0 && t.previous) score += 2;
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

function isScriptableUrl(url) {
  if (!url) return false;
  return url.startsWith("http://") || url.startsWith("https://");
}

function broadcastLivePageEvent(payload) {
  if (!liveWatchActive) return;
  chrome.runtime.sendMessage({ type: "BG_LIVE_PAGE_EVENT", ...payload }).catch(() => {});
  chrome.runtime
    .sendMessage({ type: "OFFSCREEN_PAGE_EVENT", reason: payload.reason || "", payload })
    .catch(() => {});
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
  recordTabActivation(tabId);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || !isScriptableUrl(tab.url)) return;
  if (islandVisible) {
    pushIslandToTab(tab.id);
  }
  if (!liveWatchActive) return;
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
  if (!tab || !tab.active || !isScriptableUrl(tab.url)) return;
  if (changeInfo.status === "complete") {
    if (islandVisible) {
      pushIslandToTab(tabId);
    }
    if (!liveWatchActive) return;
    syncTabLiveWatch(tabId, true);
    const titlePart = (tab.title || "").slice(0, 20) || (currentLang === "en" ? "New page" : "新页面");
    broadcastLivePageEvent({
      reason: currentLang === "en" ? `Page loaded · ${titlePart}` : `页面加载完成 · ${titlePart}`,
      tabId,
      url: tab.url,
      title: tab.title || ""
    });
  } else if (changeInfo.url && liveWatchActive) {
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
  if (!msg || !msg.type || msg.type.startsWith("OFFSCREEN_")) {
    return false;
  }

  (async () => {
    try {
      if (msg && msg.lang) {
        currentLang = msg.lang === "en" ? "en" : "zh";
      }
      const isEn = currentLang === "en";

      if (msg.type === "BG_OFFSCREEN_READY") {
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_GET_CONFIG") {
        const config = await getStoredConfig();
        sendResponse({ ok: true, config });
        return;
      }

      if (msg.type === "BG_MEMORY_GET_HINTS") {
        try {
          const host = new URL(msg.url).hostname.replace(/^www\./, "");
          const stored = await chrome.storage.local.get(["capyPilotSiteMemory", "skydiveSiteMemory"]);
          const map = stored.capyPilotSiteMemory || stored.skydiveSiteMemory || {};
          const list = Array.isArray(map[host]) ? map[host].slice(0, 3) : [];
          sendResponse({ ok: true, hints: list });
        } catch (_) {
          sendResponse({ ok: true, hints: [] });
        }
        return;
      }

      if (msg.type === "BG_MEMORY_RECORD_RUN") {
        try {
          const p = msg.payload || {};
          const urlStr = p.startUrl || p.finalUrl || "";
          const host = urlStr ? new URL(urlStr).hostname.replace(/^www\./, "") : "";
          const steps = Array.isArray(p.steps) ? p.steps : [];
          if (!host || steps.length === 0 || !p.goal) {
            sendResponse({ ok: true, saved: null });
            return;
          }
          const path = steps
            .slice(0, 5)
            .map((s) => `${s.type}(${s.target || s.value || ""})`)
            .join(" -> ");
          const stored = await chrome.storage.local.get(["capyPilotSiteMemory", "skydiveSiteMemory"]);
          const map = { ...(stored.capyPilotSiteMemory || stored.skydiveSiteMemory || {}) };
          const list = Array.isArray(map[host]) ? [...map[host]] : [];
          const filtered = list.filter((item) => item.goal !== p.goal);
          filtered.unshift({ goal: String(p.goal).slice(0, 80), path, updatedAt: Date.now() });
          map[host] = filtered.slice(0, 6);
          await chrome.storage.local.set({ capyPilotSiteMemory: map });
          sendResponse({ ok: true, saved: { host, goal: p.goal, path } });
        } catch (_) {
          sendResponse({ ok: true, saved: null });
        }
        return;
      }

      if (msg.type === "BG_OFFSCREEN_STATE") {
        if (msg.state && typeof msg.state === "object") {
          islandState = { ...islandState, ...msg.state };
          if (islandState.lang) currentLang = islandState.lang === "en" ? "en" : "zh";
          if (islandState.liveState === "idle" && islandState.modelBubble && islandState.modelBubble.kind === "error") {
            updateActionBadge("error", islandState.modelBubble.text);
          } else {
            updateActionBadge(islandState.liveState);
          }
          pushIslandToActiveTab();
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_ISLAND_GET_STATE") {
        sendResponse({
          ok: true,
          visible: islandVisible,
          offsetX: islandOffsetX,
          topY: islandTopY,
          width: islandWidth,
          docked: islandDocked,
          state: islandState,
          cursorPos: lastCursorPos,
          showCursor: showVirtualCursor
        });
        return;
      }

      if (msg.type === "BG_ISLAND_TOGGLE_LIVE") {
        const active =
          islandState.liveState === "live" ||
          islandState.liveState === "connecting" ||
          islandState.liveState === "reconnecting" ||
          islandState.liveState === "working";
        if (active) {
          const res = await sendToOffscreen({ type: "OFFSCREEN_STOP_LIVE" }).catch(() => ({ ok: true }));
          sendResponse(res || { ok: true });
          return;
        }
        const cfg = await getStoredConfig();
        const apiKey = String(cfg.apiKey || "").trim();
        if (!apiKey) {
          sendResponse({ ok: false, needsApiKey: true });
          return;
        }
        if (cfg.provider && cfg.provider !== "gemini" && cfg.provider !== "qwen") {
          const msgText = isEn
            ? "Current provider is text-only. Switch to Gemini or Qwen for Live Voice."
            : "当前服务商仅支持文字模式，请切换到 Gemini 或通义千问以开启实时语音";
          islandState = {
            ...islandState,
            liveState: "idle",
            statusHint: "",
            modelBubble: { text: msgText, isFinal: true, kind: "error" }
          };
          updateActionBadge("idle");
          pushIslandToActiveTab();
          sendResponse({ ok: false, error: msgText });
          return;
        }
        islandVisible = true;
        islandState = {
          ...islandState,
          liveState: "connecting",
          statusHint: isEn ? "Connecting…" : "连接中…",
          modelBubble: null
        };
        updateActionBadge("connecting");
        pushIslandToActiveTab();
        const res = await sendToOffscreen({ type: "OFFSCREEN_START_LIVE", config: cfg }).catch((err) => ({
          ok: false,
          error: (err && err.message) || String(err)
        }));
        if (!res || !res.ok) {
          const errMsg = (res && res.error) || (isEn ? "Failed to start Live Voice" : "启动实时语音失败");
          islandState = {
            ...islandState,
            liveState: "idle",
            statusHint: "",
            modelBubble: {
              text: errMsg,
              isFinal: true,
              kind: "error"
            }
          };
          updateActionBadge("error", errMsg);
          pushIslandToActiveTab();
        }
        sendResponse(res || { ok: true });
        return;
      }

      if (msg.type === "BG_ISLAND_TOGGLE_MUTE") {
        const active =
          islandState.liveState === "live" ||
          islandState.liveState === "connecting" ||
          islandState.liveState === "reconnecting" ||
          islandState.liveState === "working";
        if (!active) {
          sendResponse({ ok: false, disabled: true });
          return;
        }
        const res = await sendToOffscreen({ type: "OFFSCREEN_TOGGLE_MUTE" }).catch(() => ({ ok: false }));
        sendResponse(res || { ok: false });
        return;
      }

      if (msg.type === "BG_ISLAND_SEND_TEXT") {
        const cfg = await getStoredConfig();
        const apiKey = String(cfg.apiKey || "").trim();
        if (!apiKey) {
          sendResponse({ ok: false, needsApiKey: true });
          return;
        }
        islandVisible = true;
        const res = await sendToOffscreen({ type: "OFFSCREEN_SEND_TEXT", text: msg.text, config: cfg }).catch((err) => ({
          ok: false,
          error: (err && err.message) || String(err)
        }));
        sendResponse(res || { ok: true });
        return;
      }

      if (msg.type === "BG_ISLAND_RESOLVE_CONFIRM") {
        const res = await sendToOffscreen({
          type: "OFFSCREEN_RESOLVE_CONFIRM",
          approved: Boolean(msg.approved)
        }).catch(() => ({ ok: false }));
        sendResponse(res || { ok: true });
        return;
      }

      if (msg.type === "BG_ISLAND_DISMISS_BUBBLE") {
        islandState = { ...islandState, modelBubble: null };
        sendToOffscreen({ type: "OFFSCREEN_DISMISS_BUBBLE" }).catch(() => {});
        pushIslandToActiveTab();
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_ISLAND_SAVE_POS") {
        const toSave = {};
        if (Number.isFinite(msg.offsetX)) {
          islandOffsetX = Math.round(msg.offsetX);
          toSave.capyIslandOffsetX = islandOffsetX;
        }
        if (Number.isFinite(msg.topY)) {
          islandTopY = Math.max(4, Math.round(msg.topY));
          toSave.capyIslandTopY = islandTopY;
        }
        if (Object.keys(toSave).length > 0) {
          chrome.storage?.local?.set(toSave).catch?.(() => {});
        }
        sendResponse({ ok: true, offsetX: islandOffsetX, topY: islandTopY });
        return;
      }

      if (msg.type === "BG_ISLAND_HIDE") {
        await hideIslandEverywhere();
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_ISLAND_SET_DOCKED") {
        islandDocked = Boolean(msg.docked);
        await pushIslandToAllTabs();
        sendResponse({ ok: true, docked: islandDocked });
        return;
      }

      if (msg.type === "BG_ISLAND_PREVIEW_WIDTH") {
        if (Number.isFinite(Number(msg.width))) {
          islandWidth = clampIslandWidth(msg.width);
          if (islandVisible) pushIslandToActiveTab();
        }
        sendResponse({ ok: true, width: islandWidth });
        return;
      }

      if (msg.type === "BG_ISLAND_OPEN_SETTINGS") {
        let openedNativeSidePanel = false;
        const winId =
          (sender && sender.tab && sender.tab.windowId != null ? sender.tab.windowId : null) ??
          ((await getActiveTab())?.windowId ?? null);
        if (chrome.sidePanel && chrome.sidePanel.open && winId != null) {
          try {
            await chrome.sidePanel.open({ windowId: winId });
            openedNativeSidePanel = true;
          } catch (_) {
            openedNativeSidePanel = false;
          }
        }
        sendResponse({ ok: true, openedNativeSidePanel });
        return;
      }

      if (msg.type === "BG_SETTINGS_SAVED") {
        const cfg = await getStoredConfig();
        if (typeof msg.showVirtualCursor === "boolean") {
          showVirtualCursor = msg.showVirtualCursor;
        }
        if (Number.isFinite(Number(msg.islandWidth))) {
          islandWidth = clampIslandWidth(msg.islandWidth);
        } else if (cfg && Number.isFinite(Number(cfg.islandWidth))) {
          islandWidth = clampIslandWidth(cfg.islandWidth);
        }
        if (msg.lang) {
          currentLang = msg.lang === "en" ? "en" : "zh";
          islandState = { ...islandState, lang: currentLang };
        }
        const tab = await getActiveTab();
        if (tab && isScriptableUrl(tab.url)) {
          chrome.tabs
            .sendMessage(tab.id, { type: "CONTENT_SET_CURSOR_CONFIG", showCursor: showVirtualCursor }, { frameId: 0 })
            .catch(() => {});
        }
        sendToOffscreen({ type: "OFFSCREEN_SYNC_CONFIG", config: cfg }).catch(() => {});
        if (islandVisible) pushIslandToAllTabs();
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_OPEN_MIC_PERM") {
        await chrome.tabs.create({ url: chrome.runtime.getURL("mic-permission.html"), active: true });
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_MIC_PERM_GRANTED") {
        islandVisible = true;
        const cfg = await getStoredConfig();
        if (String(cfg.apiKey || "").trim()) {
          sendToOffscreen({ type: "OFFSCREEN_START_LIVE", config: cfg }).catch(() => {});
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "CONTENT_LIVE_VISUAL_HINT") {
        if (liveWatchActive && sender && sender.tab && sender.tab.active) {
          broadcastLivePageEvent({
            reason: msg.reason || (isEn ? "Page changed" : "页面变化"),
            blocker: msg.blocker || null,
            tabId: sender.tab.id,
            url: sender.tab.url || "",
            title: sender.tab.title || ""
          });
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "BG_SET_CURSOR_CONFIG") {
        showVirtualCursor = msg.showCursor !== false;
        const tab = await getActiveTab();
        if (tab && isScriptableUrl(tab.url)) {
          chrome.tabs
            .sendMessage(tab.id, { type: "CONTENT_SET_CURSOR_CONFIG", showCursor: showVirtualCursor }, { frameId: 0 })
            .catch(() => {});
        }
        sendResponse({ ok: true, showCursor: showVirtualCursor });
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

      if (msg.type === "BG_LIST_TABS") {
        const tabs = await listWindowTabs();
        sendResponse({ ok: true, tabs });
        return;
      }

      if (msg.type === "BG_SWITCH_TAB") {
        const tabs = await listWindowTabs();
        const target = findMatchingTab(tabs, { tabId: msg.tabId, query: msg.query });
        if (!target) {
          sendResponse({
            ok: false,
            error: isEn
              ? `No open tab matched "${msg.query || msg.tabId || ""}".`
              : `未找到匹配的标签页「${msg.query || msg.tabId || ""}」。`,
            tabs
          });
          return;
        }
        await chrome.tabs.update(target.id, { active: true });
        recordTabActivation(target.id);
        await new Promise((r) => setTimeout(r, 280));
        if (liveWatchActive && target.scriptable) {
          syncTabLiveWatch(target.id, true);
        }
        if (target.scriptable) {
          arriveCursorOnTab(target.id, 500, 240);
        }
        const updated = await chrome.tabs.get(target.id).catch(() => target);
        sendResponse({
          ok: true,
          tab: {
            id: updated.id,
            title: updated.title || target.title,
            url: updated.url || target.url
          },
          summary: isEn
            ? `Switched to tab "${updated.title || updated.url}"`
            : `已切换到标签页「${updated.title || updated.url}」`
        });
        return;
      }

      if (msg.type === "BG_CLOSE_TAB") {
        const tabs = await listWindowTabs();
        if (tabs.length <= 1) {
          sendResponse({
            ok: false,
            error: isEn
              ? "Cannot close the last remaining browser tab."
              : "这是窗口里最后一个标签页，已阻止关闭以防退出浏览器。"
          });
          return;
        }
        const target =
          findMatchingTab(tabs, { tabId: msg.tabId, query: msg.query }) ||
          (!msg.tabId && !msg.query ? tabs.find((t) => t.active) : null);
        if (!target) {
          sendResponse({
            ok: false,
            error: isEn
              ? `No open tab matched "${msg.query || msg.tabId || ""}".`
              : `未找到要关闭的标签页「${msg.query || msg.tabId || ""}」。`,
            tabs
          });
          return;
        }
        await chrome.tabs.remove(target.id);
        await new Promise((r) => setTimeout(r, 260));
        const activeAfter = await getActiveTab();
        if (liveWatchActive && activeAfter && isScriptableUrl(activeAfter.url)) {
          syncTabLiveWatch(activeAfter.id, true);
        }
        sendResponse({
          ok: true,
          closedTab: { id: target.id, title: target.title, url: target.url },
          activeTab: activeAfter ? { id: activeAfter.id, title: activeAfter.title, url: activeAfter.url } : null,
          summary: isEn
            ? `Closed tab "${target.title || target.url}"`
            : `已关闭标签页「${target.title || target.url}」`
        });
        return;
      }

      if (msg.type === "BG_READ_TABS") {
        const tabs = await listWindowTabs();
        const requestedIds = Array.isArray(msg.tabIds)
          ? msg.tabIds.map((x) => Number(x)).filter((n) => Number.isFinite(n))
          : [];
        const requestedQueries = Array.isArray(msg.queries) ? msg.queries : [];

        const selected = [];
        const seenIds = new Set();
        const addTab = (t) => {
          if (t && !seenIds.has(t.id) && selected.length < 4) {
            seenIds.add(t.id);
            selected.push(t);
          }
        };

        for (const id of requestedIds) {
          addTab(tabs.find((t) => t.id === id));
        }
        for (const q of requestedQueries) {
          addTab(findMatchingTab(tabs, { query: q }));
        }
        // Default: active tab + up to 2 most recently visited scriptable tabs
        if (selected.length === 0) {
          const active = tabs.find((t) => t.active && t.scriptable);
          addTab(active);
          for (const rid of recentTabIds) {
            const match = tabs.find((t) => t.id === rid && t.scriptable);
            addTab(match);
            if (selected.length >= 3) break;
          }
          for (const t of tabs) {
            if (t.scriptable) addTab(t);
            if (selected.length >= 3) break;
          }
        }

        const maxCharsPerTab = selected.length <= 2 ? 1200 : 850;
        const results = await Promise.all(
          selected.map(async (t) => {
            if (!t.scriptable) {
              return {
                tabId: t.id,
                active: t.active,
                title: t.title,
                url: t.url,
                digest: isEn ? "(Browser internal page — unreadable)" : "（浏览器内置页，无法读取正文）"
              };
            }
            try {
              const res = await sendToTabWithRecovery(
                t.id,
                { type: "CONTENT_EXTRACT_DIGEST", maxChars: maxCharsPerTab },
                0
              );
              const d = (res && res.digest) || {};
              return {
                tabId: t.id,
                active: t.active,
                title: d.title || t.title,
                url: d.url || t.url,
                headings: d.headings || [],
                videoInfo: d.videoInfo || null,
                digest: d.pageDigest || ""
              };
            } catch (err) {
              return {
                tabId: t.id,
                active: t.active,
                title: t.title,
                url: t.url,
                error: (err && err.message) || (isEn ? "Failed to read tab" : "读取该标签页失败")
              };
            }
          })
        );

        sendResponse({ ok: true, tabs: results });
        return;
      }

      if (msg.type === "BG_SET_WINDOW_FULLSCREEN") {
        const targetTab = (sender && sender.tab) || (await getActiveTab());
        if (!targetTab || !targetTab.windowId) {
          sendResponse({ ok: false, error: isEn ? "No browser window found" : "未找到浏览器窗口" });
          return;
        }
        try {
          const wantFs = Boolean(msg.fullscreen);
          const win = await chrome.windows.update(targetTab.windowId, {
            state: wantFs ? "fullscreen" : "normal"
          });
          sendResponse({ ok: true, state: (win && win.state) || (wantFs ? "fullscreen" : "normal") });
        } catch (err) {
          sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
        }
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
        const normalizeHost = (raw) => {
          try {
            return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
          } catch (_) {
            return "";
          }
        };
        const currentHost = tab && tab.url && /^https?:\/\//i.test(tab.url) ? normalizeHost(tab.url) : "";
        const targetHost = normalizeHost(url);
        const shouldOpenNewTab =
          msg.newTab === true
            ? true
            : msg.newTab === false
              ? false
              : !tab || (Boolean(currentHost) && Boolean(targetHost) && currentHost !== targetHost);

        if (shouldOpenNewTab || !tab) {
          tab = await chrome.tabs.create({ url, active: true });
          recordTabActivation(tab.id);
        } else {
          await chrome.tabs.update(tab.id, { url });
        }
        const loaded = await waitForTabComplete(tab.id, 12000);
        // Brief settle delay for SPA hydration
        await new Promise((r) => setTimeout(r, 380));
        if (liveWatchActive) {
          syncTabLiveWatch(tab.id, true);
        }
        if (isScriptableUrl((loaded && loaded.url) || url)) {
          arriveCursorOnTab(tab.id, 520, 210);
        }
        sendResponse({ ok: true, tab: loaded || tab, openedNewTab: Boolean(shouldOpenNewTab) });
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

        const res = await Promise.race([
          sendToTabWithRecovery(
            tab.id,
            {
              type: "CONTENT_EXTRACT_SNAPSHOT",
              maxElements: msg.maxElements || 110,
              lang: currentLang
            },
            0
          ),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new Error(isEn ? "Timed out reading the active page" : "读取当前页面超时，请刷新网页后重试")),
              8000
            )
          )
        ]);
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
        let dispatchedAction = {
          ...(msg.action || {}),
          startCursor: lastCursorPos,
          showCursor: showVirtualCursor
        };
        if (msg.action && msg.action.element_id != null) {
          const frameMap = tabFrameElementMaps.get(beforeTabId);
          const mapped = frameMap && frameMap.get(Number(msg.action.element_id));
          if (mapped) {
            targetFrameId = mapped.frameId;
            dispatchedAction = { ...dispatchedAction, element_id: mapped.localId };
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

          if (execRes && execRes.cursorPos && Number.isFinite(execRes.cursorPos.nx) && Number.isFinite(execRes.cursorPos.ny)) {
            lastCursorPos = execRes.cursorPos;
          }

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
          if (execRes.cursorPos && Number.isFinite(execRes.cursorPos.nx) && Number.isFinite(execRes.cursorPos.ny)) {
            lastCursorPos = execRes.cursorPos;
          }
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
