// offscreen.js - Persistent MV3 Offscreen Host for CapyPilot v2.0
// IMPORTANT: MV3 Offscreen documents only have chrome.runtime (NO chrome.storage!).
// All config & site-memory reads go cleanly through background.js via chrome.runtime.sendMessage.

import { GeminiLiveSession, playBubblePop } from "./live-session.js";
import { QwenRealtimeSession } from "./qwen-realtime-session.js";
import { CapyPilotAgentEngine } from "./agent-engine.js";
import { TtsPlayer } from "./tts-controller.js";
import { resolveLang } from "./i18n.js";

const DEFAULT_CONFIG = {
  lang: "auto",
  provider: "gemini",
  apiKey: "",
  baseUrl: "https://api.openai.com/v1",
  model: "gemini-helium",
  qwenRealtimeModel: "qwen3.8-omni-flash-realtime",
  qwenRegion: "cn-beijing",
  qwenWorkspaceId: "",
  qwenLiveVoice: "Tina",
  visionMode: "auto",
  liveVoice: "Fola",
  liveAutoVision: false,
  liveSilenceGate: true,
  liveDesktopAudio: false,
  showVirtualCursor: true,
  voiceEngine: "native_gemini",
  ttsEnabled: false,
  ttsEngine: "edge_natural",
  edgeVoiceName: "",
  ttsRate: 1.08,
  geminiTtsVoice: "Kore",
  geminiTtsStyle: "",
  geminiCustomVoiceId: "",
  safeMode: true,
  maxTurns: 12
};

let currentConfig = { ...DEFAULT_CONFIG };
let activeLang = "zh";

const state = {
  liveState: "idle", // "idle" | "connecting" | "live" | "reconnecting" | "working"
  muted: false,
  userText: "",
  statusHint: "",
  audioLevel: 0,
  modelBubble: null, // { text, isFinal, kind: "reply" | "error" | "confirm", targetLabel?, reason? }
  lang: "zh"
};

let lastLevelPushAt = 0;
let userTextClearTimer = null;

function pushStateToBackground(force = false) {
  const now = Date.now();
  if (!force && now - lastLevelPushAt < 90) return;
  lastLevelPushAt = now;
  chrome.runtime
    .sendMessage({
      type: "BG_OFFSCREEN_STATE",
      state: { ...state }
    })
    .catch(() => {});
}

function scheduleUserTextFade(delayMs = 3000) {
  if (userTextClearTimer) clearTimeout(userTextClearTimer);
  userTextClearTimer = setTimeout(() => {
    userTextClearTimer = null;
    if ((state.liveState === "live" || state.liveState === "idle") && (state.userText || state.statusHint)) {
      state.userText = "";
      state.statusHint = "";
      pushStateToBackground(true);
    }
  }, delayMs);
}

async function loadConfig(providedConfig = null) {
  try {
    let saved = providedConfig;
    if (!saved) {
      const res = await chrome.runtime.sendMessage({ type: "BG_GET_CONFIG" }).catch(() => null);
      saved = (res && res.ok && res.config) || {};
    }
    const merged = { ...DEFAULT_CONFIG, ...saved };
    // One-time upgrade into Quota-Saver Mode unless the user explicitly saved after v2.0 Quota-Saver
    if (!saved || !saved.quotaSaverV2Applied) {
      merged.liveAutoVision = false;
      merged.liveSilenceGate = true;
    }
    currentConfig = merged;
    activeLang = resolveLang(currentConfig.lang || "auto");
    state.lang = activeLang;
  } catch (_) {}
  return { ...currentConfig, resolvedLang: activeLang };
}

const browserBridge = {
  getActiveTab() {
    return chrome.runtime.sendMessage({ type: "BG_GET_ACTIVE_TAB", lang: activeLang });
  },
  listTabs() {
    return chrome.runtime.sendMessage({ type: "BG_LIST_TABS", lang: activeLang });
  },
  switchTab({ tabId = null, query = "" } = {}) {
    return chrome.runtime.sendMessage({ type: "BG_SWITCH_TAB", tabId, query, lang: activeLang });
  },
  closeTab({ tabId = null, query = "" } = {}) {
    return chrome.runtime.sendMessage({ type: "BG_CLOSE_TAB", tabId, query, lang: activeLang });
  },
  readTabs({ tabIds = [], queries = [] } = {}) {
    return chrome.runtime.sendMessage({ type: "BG_READ_TABS", tabIds, queries, lang: activeLang });
  },
  getSnapshot(tabId) {
    return chrome.runtime.sendMessage({ type: "BG_GET_SNAPSHOT", tabId, lang: activeLang });
  },
  navigate(url, { newTab = null } = {}) {
    return chrome.runtime.sendMessage({
      type: "BG_NAVIGATE",
      url,
      newTab: typeof newTab === "boolean" ? newTab : null,
      lang: activeLang
    });
  },
  executeAction(tabId, action, safeMode) {
    return chrome.runtime.sendMessage({ type: "BG_EXECUTE_ACTION", tabId, action, safeMode, lang: activeLang });
  },
  captureScreenshot() {
    return chrome.runtime.sendMessage({ type: "BG_CAPTURE_SCREENSHOT", lang: activeLang });
  },
  clearOverlay(tabId) {
    return chrome.runtime.sendMessage({ type: "BG_CLEAR_OVERLAY", tabId, lang: activeLang });
  },
  setLiveWatch(enabled) {
    return chrome.runtime.sendMessage({ type: "BG_SET_LIVE_WATCH", enabled: Boolean(enabled), lang: activeLang });
  }
};

// Offscreen-safe site-memory proxy (delegates storage to background service worker)
const memoryStoreProxy = {
  async getHintsForUrl(url) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "BG_MEMORY_GET_HINTS", url });
      return (res && res.ok && Array.isArray(res.hints)) ? res.hints : [];
    } catch (_) {
      return [];
    }
  },
  async recordSuccessfulRun(payload) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "BG_MEMORY_RECORD_RUN", payload });
      return (res && res.ok && res.saved) || null;
    } catch (_) {
      return null;
    }
  }
};

const ttsPlayer = new TtsPlayer();

function handleLiveSessionEvent(evt) {
  const isEn = activeLang === "en";
  switch (evt.type) {
    case "live_state": {
      const wasLive = state.liveState === "live";
      state.liveState = evt.state === "live" ? "live" : evt.state === "connecting" ? "connecting" : "idle";
      state.statusHint = evt.state === "connecting" ? (isEn ? "Connecting…" : "连接中…") : "";
      if (evt.state === "live" && !wasLive) {
        // Crisp Sound A pop on initial Live connect so user immediately hears CapyPilot is listening!
        playBubblePop(0.5);
      }
      if (evt.state === "idle") {
        state.audioLevel = 0;
        state.muted = false;
        state.userText = "";
        if (state.modelBubble && state.modelBubble.kind === "confirm") {
          state.modelBubble = null;
        }
      }
      pushStateToBackground(true);
      break;
    }
    case "live_reconnecting": {
      state.liveState = "reconnecting";
      state.statusHint = isEn ? "Reconnecting…" : "重连中…";
      pushStateToBackground(true);
      break;
    }
    case "live_reconnected": {
      state.liveState = "live";
      state.statusHint = "";
      pushStateToBackground(true);
      break;
    }
    case "level": {
      state.audioLevel = Number(evt.level || 0);
      pushStateToBackground(false);
      break;
    }
    case "mute_changed": {
      state.muted = Boolean(evt.muted);
      if (state.muted) state.audioLevel = 0;
      pushStateToBackground(true);
      break;
    }
    case "caption_user_live": {
      if (userTextClearTimer) {
        clearTimeout(userTextClearTimer);
        userTextClearTimer = null;
      }
      state.statusHint = "";
      state.userText = String(evt.text || "").trim();
      if (state.modelBubble && state.modelBubble.kind === "reply") {
        state.modelBubble = null;
      }
      pushStateToBackground(true);
      break;
    }
    case "caption_user_final": {
      state.statusHint = "";
      state.userText = String(evt.text || "").trim();
      scheduleUserTextFade(3500);
      pushStateToBackground(true);
      break;
    }
    case "caption_model_live": {
      const text = String(evt.text || "").trim();
      if (text) {
        state.modelBubble = { text, isFinal: false, kind: "reply" };
        pushStateToBackground(true);
      }
      break;
    }
    case "caption_model_final": {
      const text = String(evt.text || "").trim();
      if (text) {
        state.modelBubble = { text, isFinal: true, kind: "reply" };
        pushStateToBackground(true);
      }
      break;
    }
    case "live_tool": {
      const cleanTitle = String(evt.title || "").replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "").trim();
      state.statusHint = cleanTitle.slice(0, 28);
      scheduleUserTextFade(2600);
      pushStateToBackground(true);
      break;
    }
    case "confirm_required": {
      const target = evt.targetLabel || "";
      const reason = (evt.action && evt.action.reason) || "";
      state.modelBubble = {
        kind: "confirm",
        isFinal: true,
        targetLabel: target,
        reason,
        text: isEn
          ? `Confirm clicking "${target}"${reason ? ` (${reason})` : ""}?`
          : `确认点击「${target}」${reason ? `（${reason}）` : ""}？`
      };
      pushStateToBackground(true);
      break;
    }
    case "live_interrupted": {
      if (state.modelBubble && state.modelBubble.kind === "reply") {
        state.modelBubble = null;
        pushStateToBackground(true);
      }
      break;
    }
    case "live_log": {
      if (evt.level === "warn" && evt.detail) {
        state.modelBubble = { text: String(evt.detail), isFinal: true, kind: "error" };
        pushStateToBackground(true);
      }
      break;
    }
  }
}

const sessionInit = {
  bridge: browserBridge,
  memoryStore: memoryStoreProxy,
  onNeedPermission() {
    chrome.runtime.sendMessage({ type: "BG_OPEN_MIC_PERM" }).catch(() => {});
  },
  onEvent: handleLiveSessionEvent
};

const geminiLiveSession = new GeminiLiveSession(sessionInit);
const qwenLiveSession = new QwenRealtimeSession(sessionInit);
let activeLiveSession = geminiLiveSession;

function selectLiveSessionForConfig(cfg) {
  return cfg && cfg.provider === "qwen" ? qwenLiveSession : geminiLiveSession;
}

const engine = new CapyPilotAgentEngine({
  bridge: browserBridge,
  memoryStore: memoryStoreProxy,
  onEvent(evt) {
    const isEn = activeLang === "en";
    switch (evt.type) {
      case "status": {
        if (evt.state === "running" || evt.state === "thinking") {
          if (!activeLiveSession.isActive) {
            state.liveState = "working";
          }
          state.statusHint = String(evt.message || "").slice(0, 32);
          pushStateToBackground(true);
        } else if (evt.state === "done") {
          if (!activeLiveSession.isActive) state.liveState = "idle";
          state.statusHint = "";
          const executedCount = Number((evt.metrics && evt.metrics.actionsExecuted) || 0);
          if (evt.speakReply === false && executedCount > 0) {
            playBubblePop();
            state.modelBubble = null;
            scheduleUserTextFade(2200);
          } else {
            state.modelBubble = { text: evt.message || (isEn ? "Done" : "已完成"), isFinal: true, kind: "reply" };
            ttsPlayer.speak(evt.message, { ...currentConfig, resolvedLang: activeLang });
            scheduleUserTextFade(4000);
          }
          pushStateToBackground(true);
        } else if (evt.state === "waiting_user") {
          if (!activeLiveSession.isActive) state.liveState = "idle";
          state.statusHint = "";
          state.modelBubble = { text: evt.message, isFinal: true, kind: "reply" };
          ttsPlayer.speak(evt.message, { ...currentConfig, resolvedLang: activeLang });
          pushStateToBackground(true);
        } else if (evt.state === "error") {
          if (!activeLiveSession.isActive) state.liveState = "idle";
          state.statusHint = "";
          state.modelBubble = { text: evt.message, isFinal: true, kind: "error" };
          pushStateToBackground(true);
        } else if (evt.state === "stopped") {
          if (!activeLiveSession.isActive) state.liveState = "idle";
          state.statusHint = "";
          state.modelBubble = null;
          pushStateToBackground(true);
        }
        break;
      }
      case "confirm_required": {
        const target = evt.targetLabel || "";
        const reason = (evt.action && evt.action.reason) || "";
        state.modelBubble = {
          kind: "confirm",
          isFinal: true,
          targetLabel: target,
          reason,
          text: isEn
            ? `Confirm clicking "${target}"${reason ? ` (${reason})` : ""}?`
            : `确认点击「${target}」${reason ? `（${reason}）` : ""}？`
        };
        pushStateToBackground(true);
        break;
      }
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type || !msg.type.startsWith("OFFSCREEN_")) return false;

  (async () => {
    try {
      if (msg.type === "OFFSCREEN_PING") {
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "OFFSCREEN_GET_STATE") {
        await loadConfig(msg.config || null);
        sendResponse({ ok: true, state: { ...state } });
        return;
      }

      if (msg.type === "OFFSCREEN_SYNC_CONFIG") {
        const cfg = await loadConfig(msg.config || null);
        const supportsLive = !cfg.provider || cfg.provider === "gemini" || cfg.provider === "qwen";
        for (const sess of [geminiLiveSession, qwenLiveSession]) {
          sess.silenceGate = cfg.liveSilenceGate !== false;
          if (!supportsLive && sess.isActive) {
            sess.stop(activeLang === "en" ? "Switched to text mode" : "已切换为文字模式");
            continue;
          }
          if (sess.isActive) {
            sess.setAutoVision(cfg.liveAutoVision === true, { pushImmediately: false });
            sess.lang = cfg.resolvedLang;
          } else {
            sess.autoVision = cfg.liveAutoVision === true;
          }
        }
        pushStateToBackground(true);
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "OFFSCREEN_START_LIVE") {
        const cfg = await loadConfig(msg.config || null);
        if (!cfg.apiKey) {
          sendResponse({ ok: false, needsApiKey: true, error: activeLang === "en" ? "API Key required" : "请先配置 API Key" });
          return;
        }
        if (cfg.provider && cfg.provider !== "gemini" && cfg.provider !== "qwen") {
          sendResponse({
            ok: false,
            error:
              activeLang === "en"
                ? "Current provider supports text mode only. Switch to Gemini or Qwen for Live Voice."
                : "当前服务商仅支持文字模式，请切回 Gemini 或通义千问以开启实时语音"
          });
          return;
        }
        if (engine.running) engine.stop();
        state.modelBubble = null;
        const target = selectLiveSessionForConfig(cfg);
        if (activeLiveSession !== target && activeLiveSession.isActive) {
          activeLiveSession.stop();
        }
        activeLiveSession = target;
        if (!activeLiveSession.isActive) {
          await activeLiveSession.start(cfg);
        }
        sendResponse({ ok: true, state: { ...state } });
        return;
      }

      if (msg.type === "OFFSCREEN_STOP_LIVE") {
        if (geminiLiveSession.isActive) {
          geminiLiveSession.stop(activeLang === "en" ? "Paused" : "已暂停");
        }
        if (qwenLiveSession.isActive) {
          qwenLiveSession.stop(activeLang === "en" ? "Paused" : "已暂停");
        }
        if (engine.running) {
          engine.stop();
        }
        state.liveState = "idle";
        state.audioLevel = 0;
        state.statusHint = "";
        pushStateToBackground(true);
        sendResponse({ ok: true, state: { ...state } });
        return;
      }

      if (msg.type === "OFFSCREEN_TOGGLE_MUTE") {
        if (activeLiveSession.isActive) {
          activeLiveSession.setMuted(!activeLiveSession.muted);
        }
        sendResponse({ ok: true, muted: state.muted });
        return;
      }

      if (msg.type === "OFFSCREEN_SEND_TEXT") {
        const text = String(msg.text || "").trim();
        if (!text) {
          sendResponse({ ok: false });
          return;
        }
        const cfg = await loadConfig(msg.config || null);
        if (!cfg.apiKey) {
          sendResponse({ ok: false, needsApiKey: true });
          return;
        }
        if (userTextClearTimer) {
          clearTimeout(userTextClearTimer);
          userTextClearTimer = null;
        }
        state.userText = text;
        state.modelBubble = null;
        pushStateToBackground(true);

        const supportsLive = !cfg.provider || cfg.provider === "gemini" || cfg.provider === "qwen";
        const runTextEngine = () => {
          console.info("[CapyPilot] runTextEngine", { provider: cfg.provider, model: cfg.model, running: engine.running });
          engine.run(text, cfg).catch((err) => {
            console.error("[CapyPilot] engine.run error", err);
            state.liveState = "idle";
            state.statusHint = "";
            state.modelBubble = { text: (err && err.message) || String(err), isFinal: true, kind: "error" };
            pushStateToBackground(true);
          });
        };

        if (supportsLive && activeLiveSession.isActive) {
          console.info("[CapyPilot] sendText -> activeLiveSession", { provider: cfg.provider });
          const accepted = activeLiveSession.sendText(text, runTextEngine);
          if (accepted === false) {
            runTextEngine();
          }
        } else {
          if (!supportsLive && activeLiveSession.isActive) {
            activeLiveSession.stop();
          }
          runTextEngine();
        }
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "OFFSCREEN_RESOLVE_CONFIRM") {
        const approved = Boolean(msg.approved);
        state.modelBubble = null;
        pushStateToBackground(true);
        geminiLiveSession.resolveConfirmation(approved);
        qwenLiveSession.resolveConfirmation(approved);
        engine.resolveConfirmation(approved);
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "OFFSCREEN_DISMISS_BUBBLE") {
        state.modelBubble = null;
        pushStateToBackground(true);
        sendResponse({ ok: true });
        return;
      }

      if (msg.type === "OFFSCREEN_PAGE_EVENT") {
        if (activeLiveSession.isActive) {
          activeLiveSession.notifyPageChanged(msg.reason || "", msg.payload || null);
        }
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false });
    } catch (err) {
      const errMsg = (err && err.message) || String(err);
      state.liveState = "idle";
      state.statusHint = "";
      state.modelBubble = { text: errMsg, isFinal: true, kind: "error" };
      pushStateToBackground(true);
      sendResponse({ ok: false, error: errMsg });
    }
  })();

  return true;
});

// Signal readiness to background.js once ES module imports & onMessage listener are mounted
chrome.runtime.sendMessage({ type: "BG_OFFSCREEN_READY" }).catch(() => {});
