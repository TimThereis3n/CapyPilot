// sidepanel.js - UI Controller for CapyPilot v1.1 (Bilingual + Event-Driven Live Vision + iframe/click_xy)
// Connects Side Panel UI, Gemini Live Bidirectional Voice Stream, Push-to-Talk,
// Edge Natural & Gemini 3.8 TTS, Quick Tasks, Site Memory, i18n, and CapyPilotAgentEngine.

import { CapyPilotAgentEngine } from "./agent-engine.js";
import { SiteMemoryStore } from "./site-memory.js";
import { VoiceController } from "./voice-controller.js";
import { TtsPlayer, createGeminiDesignedVoice } from "./tts-controller.js";
import { GeminiLiveSession, LiveVoicePreviewer, playBubblePop } from "./live-session.js";
import {
  QwenRealtimeSession,
  QwenVoicePreviewer,
  QWEN_LIVE_VOICES,
  getQwenLiveVoicesForModel
} from "./qwen-realtime-session.js";
import { resolveLang, t, applyStaticI18n } from "./i18n.js";

const GEMINI_LIVE_VOICES = ["Fola", "Kore", "Aoede", "Leda", "Zephyr", "Puck", "Fenrir"];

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
  islandWidth: 300,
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

// Header & Inline Stats
const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const statsStrip = document.getElementById("statsStrip");
const statsText = document.getElementById("statsText");

// Sheets & Header Buttons
const libraryToggleBtn = document.getElementById("libraryToggleBtn");
const libraryPanel = document.getElementById("libraryPanel");
const settingsToggleBtn = document.getElementById("settingsToggleBtn");
const settingsPanel = document.getElementById("settingsPanel");
const clearBtn = document.getElementById("clearBtn");

// Quick Tasks & Memory elements
const showAddTaskBtn = document.getElementById("showAddTaskBtn");
const addTaskForm = document.getElementById("addTaskForm");
const taskTitleInput = document.getElementById("taskTitleInput");
const taskPromptInput = document.getElementById("taskPromptInput");
const taskUrlInput = document.getElementById("taskUrlInput");
const fillCurrentUrlBtn = document.getElementById("fillCurrentUrlBtn");
const cancelAddTaskBtn = document.getElementById("cancelAddTaskBtn");
const saveAddTaskBtn = document.getElementById("saveAddTaskBtn");
const quickTasksList = document.getElementById("quickTasksList");
const memoryList = document.getElementById("memoryList");
const clearMemoryBtn = document.getElementById("clearMemoryBtn");

// Settings elements
const languageSelect = document.getElementById("languageSelect");
const islandWidthRange = document.getElementById("islandWidthRange");
const islandWidthVal = document.getElementById("islandWidthVal");
const providerSelect = document.getElementById("providerSelect");
const apiKeyInput = document.getElementById("apiKeyInput");
const baseUrlField = document.getElementById("baseUrlField");
const baseUrlInput = document.getElementById("baseUrlInput");
const geminiModelSelect = document.getElementById("geminiModelSelect");
const openaiModelInput = document.getElementById("openaiModelInput");
const qwenRealtimeFields = document.getElementById("qwenRealtimeFields");
const qwenRealtimeModelSelect = document.getElementById("qwenRealtimeModelSelect");
const qwenRegionSelect = document.getElementById("qwenRegionSelect");
const qwenWorkspaceIdInput = document.getElementById("qwenWorkspaceIdInput");
const visionModeSelect = document.getElementById("visionModeSelect");
const liveVoiceSelect = document.getElementById("liveVoiceSelect");
const previewLiveVoiceBtn = document.getElementById("previewLiveVoiceBtn");
const liveVoiceStatus = document.getElementById("liveVoiceStatus");
const liveSilenceGateCheckbox = document.getElementById("liveSilenceGateCheckbox");
const liveAutoVisionCheckbox = document.getElementById("liveAutoVisionCheckbox");
const liveDesktopAudioCheckbox = document.getElementById("liveDesktopAudioCheckbox");
const showVirtualCursorCheckbox = document.getElementById("showVirtualCursorCheckbox");
const voiceEngineSelect = document.getElementById("voiceEngineSelect");
const ttsCheckbox = document.getElementById("ttsCheckbox");
const ttsConfigBox = document.getElementById("ttsConfigBox");
const ttsEngineSelect = document.getElementById("ttsEngineSelect");
const edgeTtsFields = document.getElementById("edgeTtsFields");
const edgeVoiceSelect = document.getElementById("edgeVoiceSelect");
const previewTtsBtn = document.getElementById("previewTtsBtn");
const ttsRateSelect = document.getElementById("ttsRateSelect");
const geminiTtsFields = document.getElementById("geminiTtsFields");
const geminiTtsVoiceSelect = document.getElementById("geminiTtsVoiceSelect");
const previewGeminiTtsBtn = document.getElementById("previewGeminiTtsBtn");
const geminiTtsStyleInput = document.getElementById("geminiTtsStyleInput");
const voiceDesignPromptInput = document.getElementById("voiceDesignPromptInput");
const voiceDesignGenderSelect = document.getElementById("voiceDesignGenderSelect");
const designVoiceBtn = document.getElementById("designVoiceBtn");
const geminiCustomVoiceIdInput = document.getElementById("geminiCustomVoiceIdInput");
const clearCustomVoiceBtn = document.getElementById("clearCustomVoiceBtn");
const voiceDesignStatus = document.getElementById("voiceDesignStatus");
const safeModeCheckbox = document.getElementById("safeModeCheckbox");
const openMicPermBtn = document.getElementById("openMicPermBtn");
const getFreeKeyLink = document.getElementById("getFreeKeyLink");
const saveSettingsBtn = document.getElementById("saveSettingsBtn");

// Live Strip & Confirmation
const liveBar = document.getElementById("liveBar");
const livePill = document.getElementById("livePill");
const liveMuteBtn = document.getElementById("liveMuteBtn");
const liveVisionBtn = document.getElementById("liveVisionBtn");
const liveHangupBtn = document.getElementById("liveHangupBtn");
const liveMeterBar = document.getElementById("liveMeterBar");

const confirmCard = document.getElementById("confirmCard");
const confirmDesc = document.getElementById("confirmDesc");
const confirmYesBtn = document.getElementById("confirmYesBtn");
const confirmNoBtn = document.getElementById("confirmNoBtn");

// Timeline & Dock Composer
const timeline = document.getElementById("timeline");
const emptyState = document.getElementById("emptyState");
const emptyPresets = document.getElementById("emptyPresets");
const voiceMeterWrap = document.getElementById("voiceMeterWrap");
const voiceStatusLabel = document.getElementById("voiceStatusLabel");
const voiceMeterBar = document.getElementById("voiceMeterBar");
const promptInput = document.getElementById("promptInput");
const liveCallBtn = document.getElementById("liveCallBtn");
const liveCallText = document.getElementById("liveCallText");
const pttBtn = document.getElementById("pttBtn");
const sendBtn = document.getElementById("sendBtn");
const stopBtn = document.getElementById("stopBtn");

let currentConfig = { ...DEFAULT_CONFIG };
let activeLang = resolveLang("auto");
let currentUiState = "idle";
const memoryStore = new SiteMemoryStore();
const ttsPlayer = new TtsPlayer();
const livePreviewer = new LiveVoicePreviewer();
const qwenPreviewer = new QwenVoicePreviewer();
let livePreviewSeq = 0;

function stopLiveVoicePreview({ clearStatus = false } = {}) {
  livePreviewSeq += 1;
  livePreviewer.stop();
  qwenPreviewer.stop();
  if (previewLiveVoiceBtn) previewLiveVoiceBtn.disabled = false;
  if (clearStatus && liveVoiceStatus) {
    liveVoiceStatus.className = "vd-status";
    liveVoiceStatus.textContent = "";
  }
}

function getActiveLiveVoiceName(cfg = currentConfig) {
  if (cfg && cfg.provider === "qwen") {
    return cfg.qwenLiveVoice || "Tina";
  }
  return (cfg && cfg.liveVoice) || "Fola";
}

let activeUserCaption = null;
let activeModelCaption = null;
let liveActionCount = 0;
let liveShotCount = 0;

function tr(key, vars = {}) {
  return t(activeLang, key, vars);
}

function getRuntimeConfig(base = currentConfig) {
  const LEGACY_ZH_STYLE = "自然、轻松、像朋友聊天一样简短清晰";
  const rawStyle = (base && base.geminiTtsStyle) || "";
  const effectiveStyle =
    activeLang === "en" && rawStyle === LEGACY_ZH_STYLE ? "" : rawStyle;
  return {
    ...base,
    geminiTtsStyle: effectiveStyle,
    resolvedLang: activeLang
  };
}

function syncVisionToggleUI(enabled) {
  liveVisionBtn.classList.toggle("vision-on", Boolean(enabled));
  liveVisionBtn.title = enabled ? tr("live_vision_on_title") : tr("live_vision_off_title");
}

function applyLanguage(pref) {
  activeLang = resolveLang(pref);
  applyStaticI18n(document, activeLang);
  syncProviderUI();
  syncVisionToggleUI(liveSession.autoVision);
  if (liveSession.isActive) {
    livePill.textContent = tr("live_label_active", { voice: getActiveLiveVoiceName() });
    updateLiveStats();
  } else {
    setStatus(currentUiState, currentUiState === "waiting_user" && !currentConfig.apiKey ? tr("status_need_key") : tr("status_ready"));
  }
  populateEdgeVoices();
  renderLibrary();
}

const SVG_ARROW_RIGHT = `<svg class="preset-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;
const SVG_CLOSE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const SVG_MIC = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>`;
const SVG_MIC_OFF = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/></svg>`;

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
  },
  setCursorConfig(showCursor) {
    return chrome.runtime.sendMessage({ type: "BG_SET_CURSOR_CONFIG", showCursor: showCursor !== false, lang: activeLang });
  }
};

function renderStatsStrip(text) {
  if (!text) {
    statsStrip.classList.add("hidden");
    statsText.textContent = "";
    return;
  }
  statsText.textContent = text;
  statsStrip.classList.remove("hidden");
}

function updateMetrics(metrics) {
  if (!metrics) return;
  const calls = metrics.modelCalls || 0;
  const actions = metrics.actionsExecuted || 0;
  const shots = metrics.screenshotsUsed || 0;
  const ms = metrics.lastLatencyMs || 0;
  if (calls === 0 && actions === 0 && shots === 0) {
    renderStatsStrip("");
    return;
  }
  const parts = [];
  if (ms > 0) parts.push(`${(ms / 1000).toFixed(1)}s`);
  parts.push(tr("stats_turns", { calls }));
  parts.push(tr("stats_actions", { actions }));
  parts.push(tr("stats_shots", { shots }));
  renderStatsStrip(parts.join(" · "));
}

function updateLiveStats() {
  renderStatsStrip(
    tr("stats_live", {
      voice: getActiveLiveVoiceName(),
      actions: liveActionCount,
      shots: liveShotCount,
      auto: liveSession.autoVision ? tr("stats_live_auto_tag") : "",
      desktop: liveSession.desktopAudioActive ? tr("stats_live_desktop_tag") : ""
    })
  );
}

function setStatus(state, message) {
  currentUiState = state || "idle";
  statusText.textContent = message || tr("status_ready");
  statusDot.className = "status-dot";
  if (state === "live") {
    statusDot.classList.add("listening");
    stopBtn.classList.add("hidden");
    promptInput.placeholder = tr("ph_prompt_live");
  } else if (state === "running" || state === "thinking") {
    statusDot.classList.add("running");
    stopBtn.classList.remove("hidden");
    promptInput.placeholder = tr("ph_prompt_running");
  } else if (state === "listening") {
    statusDot.classList.add("listening");
    stopBtn.classList.remove("hidden");
  } else {
    if (state === "error") statusDot.classList.add("error");
    if (state === "waiting_user" || state === "confirm") statusDot.classList.add("warn");
    stopBtn.classList.add("hidden");
    promptInput.placeholder = tr("ph_prompt_idle");
  }
}

function appendMessage({ role = "assistant", label = "", text = "", savePrompt = "" }) {
  emptyState.classList.add("hidden");
  const el = document.createElement("div");
  el.className = `msg ${role}`;

  const isBot = role === "assistant" || role === "done";
  const displayLabel = label || (role === "done" ? "CapyPilot" : "");

  if (displayLabel || savePrompt) {
    const head = document.createElement("div");
    head.className = "msg-head";
    const who = document.createElement("span");
    who.className = "msg-who";
    if (isBot) {
      const img = document.createElement("img");
      img.src = "assets/capybara.png";
      img.alt = "";
      img.className = "msg-avatar";
      who.appendChild(img);
    }
    const lbl = document.createElement("span");
    lbl.textContent = displayLabel;
    who.appendChild(lbl);
    head.appendChild(who);

    if (savePrompt) {
      const saveBtn = document.createElement("button");
      saveBtn.className = "save-quick-link";
      saveBtn.type = "button";
      saveBtn.textContent = tr("btn_save_quick");
      saveBtn.addEventListener("click", async () => {
        const tabRes = await browserBridge.getActiveTab().catch(() => null);
        const url = tabRes?.tab?.url && /^https?:\/\//i.test(tabRes.tab.url) ? tabRes.tab.url : "";
        await memoryStore.addQuickTask({
          title: savePrompt.slice(0, 18),
          prompt: savePrompt,
          startUrl: url,
          lang: activeLang
        });
        saveBtn.textContent = tr("btn_saved_quick");
        saveBtn.disabled = true;
        await renderLibrary();
      });
      head.appendChild(saveBtn);
    }
    el.appendChild(head);
  }

  const body = document.createElement("div");
  body.textContent = text;
  el.appendChild(body);

  timeline.appendChild(el);
  timeline.scrollTop = timeline.scrollHeight;
  return { el, body };
}

function appendTrace(text, variant = "") {
  emptyState.classList.add("hidden");
  const row = document.createElement("div");
  row.className = `trace-row ${variant}`.trim();

  const dot = document.createElement("span");
  dot.className = "trace-dot";

  const span = document.createElement("span");
  span.className = "trace-text";
  span.textContent = text;
  span.title = text;

  row.appendChild(dot);
  row.appendChild(span);
  timeline.appendChild(row);
  timeline.scrollTop = timeline.scrollHeight;
}

function updateLiveCaption(kind, text, finalize = false) {
  const isUser = kind === "user";
  let holder = isUser ? activeUserCaption : activeModelCaption;
  if (!holder) {
    holder = appendMessage({
      role: isUser ? "user" : "assistant",
      label: isUser ? tr("msg_you_voice") : `CapyPilot · ${getActiveLiveVoiceName()}`,
      text
    });
    if (isUser) activeUserCaption = holder;
    else activeModelCaption = holder;
  } else {
    holder.body.textContent = text;
    timeline.scrollTop = timeline.scrollHeight;
  }

  if (finalize) {
    if (isUser) activeUserCaption = null;
    else activeModelCaption = null;
  }
}

function autoResizeInput() {
  promptInput.style.height = "auto";
  promptInput.style.height = `${Math.min(84, promptInput.scrollHeight)}px`;
}

function openMicPermissionTab() {
  chrome.tabs.create({ url: chrome.runtime.getURL("mic-permission.html") });
}

// --- Segmented Tabs Switching ---
function bindSegmentedTabs(attrName, panelMap, onSwitch = null) {
  const buttons = document.querySelectorAll(`[data-${attrName}]`);
  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute(`data-${attrName}`);
      buttons.forEach((b) => b.classList.toggle("active", b === btn));
      Object.entries(panelMap).forEach(([key, panelId]) => {
        const panel = document.getElementById(panelId);
        if (panel) panel.classList.toggle("hidden", key !== target);
      });
      if (onSwitch) onSwitch(target);
    });
  });
}

bindSegmentedTabs("lib-tab", { tasks: "libTabTasks", memory: "libTabMemory" });
bindSegmentedTabs(
  "set-tab",
  { basic: "setTabBasic", voice: "setTabVoice", advanced: "setTabAdvanced" },
  (target) => {
    if (getFreeKeyLink) {
      getFreeKeyLink.classList.toggle("hidden", target !== "basic");
    }
  }
);

// --- True Bidirectional Live Voice Stream (Gemini Live + Qwen Omni WebRTC) ---
function handleSidepanelLiveEvent(evt) {
  switch (evt.type) {
    case "live_state": {
      const isLive = evt.state === "live";
      const isConnecting = evt.state === "connecting";
      liveBar.classList.toggle("hidden", !isLive && !isConnecting);
      liveCallBtn.classList.toggle("hidden", isLive);
      pttBtn.classList.toggle("hidden", isLive);
      liveCallBtn.classList.toggle("active", isConnecting);
      liveCallText.textContent = isConnecting ? tr("status_connecting") : tr("btn_live_call");
      livePill.textContent = isLive
        ? tr("live_label_active", { voice: getActiveLiveVoiceName() })
        : tr("live_label_connecting");
      setStatus(isLive ? "live" : isConnecting ? "thinking" : "idle", isLive ? tr("status_live") : evt.message);
      if (isConnecting) {
        liveActionCount = 0;
        liveShotCount = 0;
        updateLiveStats();
      } else if (isLive) {
        updateLiveStats();
      }
      if (evt.state === "idle") {
        activeUserCaption = null;
        activeModelCaption = null;
        confirmCard.classList.add("hidden");
      }
      break;
    }
    case "live_reconnecting": {
      liveBar.classList.remove("hidden");
      livePill.textContent = tr("live_label_reconnecting");
      setStatus("thinking", tr("status_reconnecting"));
      appendTrace(tr("trace_reconnecting", { attempt: evt.attempt || 1 }), "warn");
      break;
    }
    case "live_reconnected": {
      livePill.textContent = tr("live_label_active", { voice: getActiveLiveVoiceName() });
      setStatus("live", tr("status_live"));
      appendTrace(tr("trace_reconnected"));
      updateLiveStats();
      break;
    }
    case "auto_vision_changed":
      syncVisionToggleUI(evt.enabled);
      if (liveSession.isActive) updateLiveStats();
      break;
    case "desktop_audio_status":
      if (evt.active) {
        appendTrace(tr("trace_desktop_audio_on"));
      } else if (evt.reason === "no_audio_track") {
        appendTrace(tr("trace_desktop_audio_no_track"), "warn");
      } else if (evt.reason === "cancelled") {
        appendTrace(tr("trace_desktop_audio_cancelled"), "warn");
      } else if (evt.reason === "ended") {
        appendTrace(tr("trace_desktop_audio_ended"), "warn");
      }
      if (liveSession.isActive) updateLiveStats();
      break;
    case "level":
      liveMeterBar.style.width = `${Math.round((evt.level || 0) * 100)}%`;
      break;
    case "mute_changed":
      liveMuteBtn.classList.toggle("muted", evt.muted);
      liveMuteBtn.innerHTML = evt.muted ? SVG_MIC_OFF : SVG_MIC;
      break;
    case "caption_user_live":
      updateLiveCaption("user", evt.text, false);
      break;
    case "caption_user_final":
      updateLiveCaption("user", evt.text, true);
      break;
    case "caption_model_live":
      updateLiveCaption("model", evt.text, false);
      break;
    case "caption_model_final":
      updateLiveCaption("model", evt.text, true);
      break;
    case "live_interrupted":
      appendTrace(tr("trace_interrupted"), "steer");
      break;
    case "live_tool":
      liveActionCount += 1;
      updateLiveStats();
      appendTrace(`${evt.title.replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "")}${evt.detail ? ` · ${evt.detail}` : ""}`);
      break;
    case "live_vision":
      liveShotCount += 1;
      updateLiveStats();
      if (!evt.auto) {
        appendTrace(tr("trace_vision_pushed", { reason: evt.reason }), "warn");
      }
      break;
    case "confirm_required":
      confirmDesc.textContent = tr("confirm_desc", { target: evt.targetLabel, reason: evt.action.reason });
      confirmCard.classList.remove("hidden");
      break;
    case "live_log":
      appendTrace(`${evt.title} · ${evt.detail}`, evt.level || "");
      break;
  }
}

const sideSessionInit = {
  bridge: browserBridge,
  memoryStore,
  onNeedPermission: openMicPermissionTab,
  onEvent: handleSidepanelLiveEvent
};

const geminiSideSession = new GeminiLiveSession(sideSessionInit);
const qwenSideSession = new QwenRealtimeSession(sideSessionInit);
let activeSideSession = geminiSideSession;

const liveSession = {
  get isActive() {
    return activeSideSession.isActive;
  },
  get muted() {
    return activeSideSession.muted;
  },
  get autoVision() {
    return activeSideSession.autoVision;
  },
  set autoVision(v) {
    geminiSideSession.autoVision = Boolean(v);
    qwenSideSession.autoVision = Boolean(v);
  },
  get silenceGate() {
    return activeSideSession.silenceGate;
  },
  set silenceGate(v) {
    geminiSideSession.silenceGate = Boolean(v);
    qwenSideSession.silenceGate = Boolean(v);
  },
  get desktopAudioActive() {
    return activeSideSession.desktopAudioActive;
  },
  async start(cfg) {
    const target = cfg && cfg.provider === "qwen" ? qwenSideSession : geminiSideSession;
    if (activeSideSession !== target && activeSideSession.isActive) {
      activeSideSession.stop();
    }
    activeSideSession = target;
    return activeSideSession.start(cfg);
  },
  stop(msg) {
    if (geminiSideSession.isActive) geminiSideSession.stop(msg);
    if (qwenSideSession.isActive) qwenSideSession.stop(msg);
  },
  setMuted(m) {
    activeSideSession.setMuted(m);
  },
  setAutoVision(enabled, opts) {
    activeSideSession.setAutoVision(enabled, opts);
  },
  sendText(text, fallback) {
    return activeSideSession.sendText(text, fallback);
  },
  resolveConfirmation(approved) {
    geminiSideSession.resolveConfirmation(approved);
    qwenSideSession.resolveConfirmation(approved);
  },
  notifyPageChanged(reason, extra) {
    if (activeSideSession.isActive) activeSideSession.notifyPageChanged(reason, extra);
  }
};

// Listen for event-driven page/tab changes broadcast by background.js during Live calls
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "BG_LIVE_PAGE_EVENT") {
    liveSession.notifyPageChanged(msg.reason || tr("status_page_changed"), msg);
  }
});

// --- Classic Multi-Step Agent Engine ---
const engine = new CapyPilotAgentEngine({
  bridge: browserBridge,
  memoryStore,
  onEvent(evt) {
    updateMetrics(evt.metrics);

    switch (evt.type) {
      case "status":
        setStatus(evt.state, evt.message);
        if (evt.state === "done") {
          confirmCard.classList.add("hidden");
          if (evt.speakReply === false) {
            playBubblePop();
          } else {
            appendMessage({ role: "done", text: evt.message });
            ttsPlayer.speak(evt.message, getRuntimeConfig(), {
              onError: (msg) => appendTrace(tr("trace_tts_fallback", { msg }), "warn")
            });
          }
        } else if (evt.state === "waiting_user") {
          confirmCard.classList.add("hidden");
          appendMessage({ role: "assistant", label: tr("msg_need_confirm"), text: evt.message });
          ttsPlayer.speak(evt.message, getRuntimeConfig());
        } else if (evt.state === "error") {
          confirmCard.classList.add("hidden");
          appendMessage({ role: "error", text: evt.message });
        } else if (evt.state === "stopped") {
          confirmCard.classList.add("hidden");
          appendTrace(tr("trace_stopped"), "warn");
        }
        break;

      case "voice_heard":
        appendMessage({ role: "user", label: tr("msg_voice_cmd"), text: evt.text, savePrompt: evt.text });
        break;

      case "memory_saved":
        appendTrace(tr("trace_memory_saved", { host: evt.host }));
        renderLibrary();
        break;

      case "vision_triggered":
        appendTrace(tr("trace_vision_fallback", { reason: evt.reason }), "warn");
        break;

      case "plan":
        if (evt.status === "continue" && evt.message) {
          appendTrace(evt.message);
        }
        break;

      case "action_done": {
        const ok = evt.expectationMet;
        const summary = ok
          ? (evt.result && evt.result.summary) || evt.action.reason
          : tr("trace_correction", { reason: evt.action.reason, detail: evt.checkReason });
        appendTrace(summary, ok ? "" : "warn");
        break;
      }

      case "steer_received":
        appendTrace(tr("trace_steer", { text: evt.text }), "steer");
        break;

      case "confirm_required":
        confirmDesc.textContent = tr("confirm_desc", { target: evt.targetLabel, reason: evt.action.reason });
        confirmCard.classList.remove("hidden");
        break;

      case "log":
        appendTrace(`${evt.title.replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "")} · ${evt.detail}`, evt.level || "");
        break;
    }
  }
});

// --- Single-Shot Push-to-Talk ---
const voice = new VoiceController({
  onLevel(level) {
    voiceMeterBar.style.width = `${Math.round(level * 100)}%`;
  },
  onStateChange(mode) {
    pttBtn.classList.toggle("recording", mode === "ptt");
    voiceMeterWrap.classList.toggle("hidden", mode !== "ptt");
    if (mode === "ptt") {
      voiceStatusLabel.textContent = tr("ptt_pause_to_send");
    }
  },
  onSpeechStart() {
    ttsPlayer.stop();
    if (engine.running) engine.pauseForVoiceInterrupt();
  },
  onInterimText(text) {
    if (text) voiceStatusLabel.textContent = text;
  },
  onAudioReady(audioObj) {
    if (!currentConfig.apiKey) {
      openSettingsSheet();
      setStatus("waiting_user", tr("status_enter_key"));
      engine.resumeFromVoicePause();
      return;
    }
    if (engine.running) {
      engine.steer("", audioObj);
    } else {
      appendTrace(tr("trace_audio_sent", { sec: (audioObj.durationMs / 1000).toFixed(1) }));
      engine.run("", getRuntimeConfig(), { audio: audioObj });
    }
  },
  onTextReady(text) {
    submitPrompt(text);
  },
  onNeedPermission: openMicPermissionTab,
  onError(msg) {
    engine.resumeFromVoicePause();
    appendTrace(msg, "warn");
  }
});

// --- Edge Natural Voices Population ---
function populateEdgeVoices() {
  const voices = ttsPlayer.getSortedBrowserVoices(activeLang);
  const prevValue = edgeVoiceSelect.value || currentConfig.edgeVoiceName || "";
  edgeVoiceSelect.innerHTML = "";

  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  const best = voices[0];
  autoOpt.textContent = best
    ? `${tr("voice_auto_voice")} (${best.name.replace(/^Microsoft\s+/i, "").slice(0, 22)})`
    : tr("voice_auto_voice");
  edgeVoiceSelect.appendChild(autoOpt);

  const langPrefix = activeLang === "en" ? /^en/i : /^zh/i;
  const preferredVoices = voices.filter((v) => langPrefix.test(v.lang || "")).slice(0, 25);
  const displayList = preferredVoices.length > 0 ? preferredVoices : voices.slice(0, 15);
  displayList.forEach((v) => {
    const opt = document.createElement("option");
    opt.value = v.name;
    const isNatural = /natural/i.test(v.name);
    const shortName = v.name.replace(/^Microsoft\s+/i, "").replace(/\s*-\s*(Chinese|English).*$/i, "");
    opt.textContent = `${shortName}${isNatural ? (activeLang === "en" ? " · Natural" : " · 自然") : ""} (${v.lang})`;
    edgeVoiceSelect.appendChild(opt);
  });

  if (prevValue && Array.from(edgeVoiceSelect.options).some((o) => o.value === prevValue)) {
    edgeVoiceSelect.value = prevValue;
  }
}

if (typeof window !== "undefined" && window.speechSynthesis) {
  window.speechSynthesis.onvoiceschanged = populateEdgeVoices;
  populateEdgeVoices();
}

// --- Quick Tasks & Site Memory ---
async function renderLibrary() {
  const tasks = await memoryStore.getQuickTasks(activeLang);
  const memories = await memoryStore.getAllMemories();

  // Minimal empty-state task rows
  emptyPresets.innerHTML = "";
  tasks.slice(0, 4).forEach((task) => {
    const btn = document.createElement("button");
    btn.className = "preset-row";
    btn.type = "button";
    const span = document.createElement("span");
    span.textContent = task.title.replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\s]+/u, "") || task.title;
    btn.appendChild(span);
    btn.insertAdjacentHTML("beforeend", SVG_ARROW_RIGHT);
    btn.title = task.prompt;
    btn.addEventListener("click", () => runQuickTask(task));
    emptyPresets.appendChild(btn);
  });

  // Quick tasks sheet list
  quickTasksList.innerHTML = "";
  if (tasks.length === 0) {
    quickTasksList.innerHTML = `<div class="empty-mini">${tr("empty_tasks")}</div>`;
  } else {
    tasks.forEach((task) => {
      const row = document.createElement("div");
      row.className = "list-item";

      const main = document.createElement("div");
      main.className = "list-item-main";
      main.innerHTML = `<div class="list-item-title"></div><div class="list-item-sub"></div>`;
      main.querySelector(".list-item-title").textContent = task.title.replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\s]+/u, "") || task.title;
      main.querySelector(".list-item-sub").textContent = `${task.startUrl ? `${task.startUrl} · ` : ""}${task.prompt}`;
      main.addEventListener("click", () => {
        closeSheets();
        runQuickTask(task);
      });

      const del = document.createElement("button");
      del.className = "del-btn";
      del.type = "button";
      del.innerHTML = SVG_CLOSE;
      del.title = activeLang === "en" ? "Delete" : "删除";
      del.addEventListener("click", async () => {
        await memoryStore.deleteQuickTask(task.id);
        await renderLibrary();
      });

      row.appendChild(main);
      row.appendChild(del);
      quickTasksList.appendChild(row);
    });
  }

  // Site memory sheet list
  memoryList.innerHTML = "";
  const hosts = Object.keys(memories);
  if (hosts.length === 0) {
    memoryList.innerHTML = `<div class="empty-mini">${tr("empty_memory")}</div>`;
  } else {
    hosts.forEach((host) => {
      const items = Array.isArray(memories[host]) ? memories[host] : [];
      if (items.length === 0) return;

      const row = document.createElement("div");
      row.className = "list-item";

      const main = document.createElement("div");
      main.className = "list-item-main";
      const title = document.createElement("div");
      title.className = "list-item-title";
      title.textContent = `${host} (${tr("memory_count", { n: items.length })})`;
      main.appendChild(title);

      items.slice(0, 2).forEach((it) => {
        const sub = document.createElement("div");
        sub.className = "list-item-sub";
        sub.textContent = `${it.goal} · ${it.path}`;
        main.appendChild(sub);
      });

      const del = document.createElement("button");
      del.className = "del-btn";
      del.type = "button";
      del.innerHTML = SVG_CLOSE;
      del.title = activeLang === "en" ? `Clear ${host}` : `清除 ${host}`;
      del.addEventListener("click", async () => {
        await memoryStore.deleteHostMemory(host);
        await renderLibrary();
      });

      row.appendChild(main);
      row.appendChild(del);
      memoryList.appendChild(row);
    });
  }
}

function closeSheets() {
  stopLiveVoicePreview();
  libraryPanel.classList.add("hidden");
  settingsPanel.classList.add("hidden");
  libraryToggleBtn.classList.remove("active");
  settingsToggleBtn.classList.remove("active");
}

function openSettingsSheet() {
  libraryPanel.classList.add("hidden");
  libraryToggleBtn.classList.remove("active");
  settingsPanel.classList.remove("hidden");
  settingsToggleBtn.classList.add("active");
  populateEdgeVoices();
}

function runQuickTask(task) {
  if (!currentConfig.apiKey) {
    openSettingsSheet();
    apiKeyInput.focus();
    setStatus("waiting_user", tr("status_enter_key"));
    return;
  }
  if (liveSession.isActive) {
    const msg = task.startUrl
      ? activeLang === "en"
        ? `Open ${task.startUrl}, then ${task.prompt}`
        : `请先打开 ${task.startUrl}，然后${task.prompt}`
      : task.prompt;
    liveSession.sendText(msg);
    return;
  }
  ttsPlayer.stop();
  appendMessage({ role: "user", text: task.prompt });
  engine.run(task.prompt, getRuntimeConfig(), { startUrl: task.startUrl || "" });
}

// --- Settings Management ---
const PROVIDER_UI_PRESETS = {
  gemini: {
    baseUrl: "",
    defaultModel: "gemini-helium",
    models: ["gemini-helium", "gemini-3.5-flash-lite", "gemini-4-neon"],
    keyUrl: "https://aistudio.google.com/apikey"
  },
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    keyUrl: "https://platform.deepseek.com/api_keys"
  },
  kimi: {
    baseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "kimi-k2-0905-preview",
    models: ["kimi-k2-0905-preview", "kimi-k2.5", "moonshot-v1-auto", "moonshot-v1-8k"],
    keyUrl: "https://platform.moonshot.cn/console/api-keys"
  },
  qwen: {
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    models: ["qwen-plus", "qwen3.5-plus", "qwen-turbo", "qwen-max", "qwen-vl-max"],
    keyUrl: "https://bailian.console.aliyun.com/?apiKey=1"
  },
  zhipu: {
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-plus",
    models: ["glm-4-plus", "glm-4-flash", "glm-4v-flash"],
    keyUrl: "https://open.bigmodel.cn/usercenter/apikeys"
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
    keyUrl: "https://platform.openai.com/api-keys"
  }
};

const providerModelList = document.getElementById("providerModelList");
const liveVoiceField = document.getElementById("liveVoiceField");
let activeProviderDraft = "gemini";

function populateLiveVoiceSelect(provider, preferredVoice = "") {
  if (!liveVoiceSelect) return;
  const isQwen = provider === "qwen";
  const qwenModel = qwenRealtimeModelSelect?.value || currentConfig.qwenRealtimeModel || "qwen3.8-omni-flash-realtime";
  const voices = isQwen ? getQwenLiveVoicesForModel(qwenModel) : GEMINI_LIVE_VOICES;
  const fallback = isQwen ? "Tina" : "Fola";
  liveVoiceSelect.innerHTML = voices.map((v) => `<option value="${v}">${v}</option>`).join("");
  liveVoiceSelect.value = voices.includes(preferredVoice) ? preferredVoice : fallback;
}

function stashCurrentProviderProfile(providerId) {
  if (!providerId) return;
  if (!currentConfig.providerProfiles || typeof currentConfig.providerProfiles !== "object") {
    currentConfig.providerProfiles = {};
  }
  const isGemini = providerId === "gemini";
  const isQwen = providerId === "qwen";
  const profile = {
    apiKey: apiKeyInput.value.trim(),
    baseUrl: isGemini ? "" : baseUrlInput.value.trim(),
    model: isGemini ? geminiModelSelect.value : openaiModelInput.value.trim()
  };
  if (isGemini && liveVoiceSelect && GEMINI_LIVE_VOICES.includes(liveVoiceSelect.value)) {
    profile.liveVoice = liveVoiceSelect.value;
    currentConfig.liveVoice = liveVoiceSelect.value;
  }
  if (isQwen) {
    profile.qwenRealtimeModel = qwenRealtimeModelSelect?.value || "qwen3.8-omni-flash-realtime";
    profile.qwenRegion = qwenRegionSelect?.value || "cn-beijing";
    profile.qwenWorkspaceId = qwenWorkspaceIdInput?.value.trim() || "";
    if (liveVoiceSelect && QWEN_LIVE_VOICES.includes(liveVoiceSelect.value)) {
      profile.qwenLiveVoice = liveVoiceSelect.value;
      currentConfig.qwenLiveVoice = liveVoiceSelect.value;
    }
  }
  currentConfig.providerProfiles[providerId] = profile;
}

function syncProviderUI({ fromChange = false } = {}) {
  const prevProvider = activeProviderDraft;
  const provider = providerSelect.value || "gemini";
  const preset = PROVIDER_UI_PRESETS[provider] || PROVIDER_UI_PRESETS.openai;
  const isGemini = provider === "gemini";
  const isQwen = provider === "qwen";
  const supportsLive = isGemini || isQwen;

  if (fromChange && prevProvider && prevProvider !== provider) {
    stashCurrentProviderProfile(prevProvider);
    const savedProfile =
      (currentConfig.providerProfiles && currentConfig.providerProfiles[provider]) || null;
    apiKeyInput.value = (savedProfile && savedProfile.apiKey) || "";
    if (isGemini) {
      geminiModelSelect.value = (savedProfile && savedProfile.model) || preset.defaultModel;
    } else {
      baseUrlInput.value = (savedProfile && savedProfile.baseUrl) || preset.baseUrl;
      openaiModelInput.value = (savedProfile && savedProfile.model) || preset.defaultModel;
    }
    if (isQwen) {
      if (qwenRealtimeModelSelect) {
        qwenRealtimeModelSelect.value =
          (savedProfile && savedProfile.qwenRealtimeModel) ||
          currentConfig.qwenRealtimeModel ||
          "qwen3.8-omni-flash-realtime";
      }
      if (qwenRegionSelect) {
        qwenRegionSelect.value =
          (savedProfile && savedProfile.qwenRegion) || currentConfig.qwenRegion || "cn-beijing";
      }
      if (qwenWorkspaceIdInput) {
        qwenWorkspaceIdInput.value =
          (savedProfile && savedProfile.qwenWorkspaceId) || currentConfig.qwenWorkspaceId || "";
      }
    }
  }
  activeProviderDraft = provider;

  baseUrlField.classList.toggle("hidden", isGemini);
  geminiModelSelect.classList.toggle("hidden", !isGemini);
  openaiModelInput.classList.toggle("hidden", isGemini);
  if (qwenRealtimeFields) qwenRealtimeFields.classList.toggle("hidden", !isQwen);
  if (liveVoiceField) liveVoiceField.classList.toggle("hidden", !supportsLive);
  if (supportsLive) {
    const savedProfile = (currentConfig.providerProfiles && currentConfig.providerProfiles[provider]) || null;
    const preferredVoice = isQwen
      ? (savedProfile && savedProfile.qwenLiveVoice) || currentConfig.qwenLiveVoice || "Tina"
      : (savedProfile && savedProfile.liveVoice) || currentConfig.liveVoice || "Fola";
    populateLiveVoiceSelect(provider, preferredVoice);
  }
  if (liveVoiceStatus) liveVoiceStatus.textContent = "";

  apiKeyInput.placeholder = isGemini ? tr("ph_api_key_gemini") : tr("ph_api_key_openai");
  if (!isGemini) {
    baseUrlInput.placeholder = preset.baseUrl;
    openaiModelInput.placeholder = preset.defaultModel;
    if (providerModelList) {
      providerModelList.innerHTML = (preset.models || [])
        .map((m) => `<option value="${m}"></option>`)
        .join("");
    }
  }
  if (getFreeKeyLink && preset.keyUrl) {
    getFreeKeyLink.href = preset.keyUrl;
  }
}

function syncTtsUI() {
  const enabled = ttsCheckbox.checked;
  ttsConfigBox.classList.toggle("hidden", !enabled);
  const isGeminiTts = ttsEngineSelect.value === "gemini_tts";
  edgeTtsFields.classList.toggle("hidden", isGeminiTts);
  geminiTtsFields.classList.toggle("hidden", !isGeminiTts);
}

function collectDraftConfig() {
  const provider = providerSelect.value || "gemini";
  const preset = PROVIDER_UI_PRESETS[provider] || PROVIDER_UI_PRESETS.openai;
  const isGemini = provider === "gemini";
  const isQwen = provider === "qwen";
  stashCurrentProviderProfile(provider);
  const geminiVoice = isGemini
    ? liveVoiceSelect.value || "Fola"
    : currentConfig.liveVoice || "Fola";
  const qwenVoice = isQwen
    ? liveVoiceSelect.value || "Tina"
    : currentConfig.qwenLiveVoice || "Tina";
  return {
    ...currentConfig,
    lang: languageSelect.value || "auto",
    provider,
    apiKey: apiKeyInput.value.trim(),
    baseUrl: isGemini ? "" : baseUrlInput.value.trim() || preset.baseUrl,
    model: isGemini
      ? geminiModelSelect.value || "gemini-helium"
      : openaiModelInput.value.trim() || preset.defaultModel,
    qwenRealtimeModel: isQwen
      ? qwenRealtimeModelSelect?.value || "qwen3.8-omni-flash-realtime"
      : currentConfig.qwenRealtimeModel || "qwen3.8-omni-flash-realtime",
    qwenRegion: isQwen
      ? qwenRegionSelect?.value || "cn-beijing"
      : currentConfig.qwenRegion || "cn-beijing",
    qwenWorkspaceId: isQwen
      ? qwenWorkspaceIdInput?.value.trim() || ""
      : currentConfig.qwenWorkspaceId || "",
    qwenLiveVoice: qwenVoice,
    providerProfiles: { ...(currentConfig.providerProfiles || {}) },
    visionMode: visionModeSelect.value,
    liveVoice: geminiVoice,
    liveSilenceGate: liveSilenceGateCheckbox ? liveSilenceGateCheckbox.checked : true,
    liveAutoVision: liveAutoVisionCheckbox.checked,
    quotaSaverV2Applied: true,
    liveDesktopAudio: liveDesktopAudioCheckbox.checked,
    showVirtualCursor: showVirtualCursorCheckbox.checked,
    islandWidth: Number(islandWidthRange?.value || currentConfig.islandWidth || 300),
    voiceEngine: voiceEngineSelect.value,
    ttsEnabled: ttsCheckbox.checked,
    ttsEngine: ttsEngineSelect.value,
    edgeVoiceName: edgeVoiceSelect.value,
    ttsRate: Number(ttsRateSelect.value || 1.08),
    geminiTtsVoice: geminiTtsVoiceSelect.value || "Kore",
    geminiTtsStyle: geminiTtsStyleInput.value.trim(),
    geminiCustomVoiceId: geminiCustomVoiceIdInput.value.trim(),
    safeMode: safeModeCheckbox.checked
  };
}

const CONFIG_KEY = "capyPilotConfig";
const LEGACY_CONFIG_KEY = "skydiveConfig";

async function loadSettings() {
  const stored = await chrome.storage.local.get([CONFIG_KEY, LEGACY_CONFIG_KEY]);
  let savedConfig = stored[CONFIG_KEY];
  if (!savedConfig && stored[LEGACY_CONFIG_KEY]) {
    savedConfig = stored[LEGACY_CONFIG_KEY];
    await chrome.storage.local.set({ [CONFIG_KEY]: savedConfig });
  }
  currentConfig = { ...DEFAULT_CONFIG, ...(savedConfig || {}) };
  if (!savedConfig || !savedConfig.quotaSaverV2Applied) {
    currentConfig.liveAutoVision = false;
    currentConfig.liveSilenceGate = true;
  }
  if (!currentConfig.providerProfiles || typeof currentConfig.providerProfiles !== "object") {
    currentConfig.providerProfiles = {};
  }
  const initProvider = currentConfig.provider || "gemini";
  if (currentConfig.apiKey && !currentConfig.providerProfiles[initProvider]) {
    currentConfig.providerProfiles[initProvider] = {
      apiKey: currentConfig.apiKey,
      baseUrl: currentConfig.baseUrl || "",
      model: currentConfig.model || ""
    };
  }
  activeProviderDraft = initProvider;

  languageSelect.value = currentConfig.lang || "auto";
  const initWidth = Math.max(220, Math.min(460, Math.round(Number(currentConfig.islandWidth || 300))));
  if (islandWidthRange) islandWidthRange.value = String(initWidth);
  if (islandWidthVal) islandWidthVal.textContent = `${initWidth} px`;
  providerSelect.value = initProvider;
  const initPreset = PROVIDER_UI_PRESETS[initProvider] || PROVIDER_UI_PRESETS.openai;
  apiKeyInput.value = currentConfig.apiKey || "";
  baseUrlInput.value = currentConfig.baseUrl || initPreset.baseUrl || "";
  if (qwenRealtimeModelSelect) {
    qwenRealtimeModelSelect.value = currentConfig.qwenRealtimeModel || "qwen3.8-omni-flash-realtime";
  }
  if (qwenRegionSelect) {
    qwenRegionSelect.value = currentConfig.qwenRegion || "cn-beijing";
  }
  if (qwenWorkspaceIdInput) {
    qwenWorkspaceIdInput.value = currentConfig.qwenWorkspaceId || "";
  }
  visionModeSelect.value = currentConfig.visionMode || "auto";
  populateLiveVoiceSelect(
    initProvider,
    initProvider === "qwen" ? currentConfig.qwenLiveVoice || "Tina" : currentConfig.liveVoice || "Fola"
  );
  if (liveSilenceGateCheckbox) liveSilenceGateCheckbox.checked = currentConfig.liveSilenceGate !== false;
  liveAutoVisionCheckbox.checked = currentConfig.liveAutoVision === true;
  liveDesktopAudioCheckbox.checked = Boolean(currentConfig.liveDesktopAudio);
  showVirtualCursorCheckbox.checked = currentConfig.showVirtualCursor !== false;
  voiceEngineSelect.value = currentConfig.voiceEngine || "native_gemini";
  ttsCheckbox.checked = Boolean(currentConfig.ttsEnabled);
  ttsEngineSelect.value = currentConfig.ttsEngine || "edge_natural";
  ttsRateSelect.value = String(currentConfig.ttsRate || 1.08);
  geminiTtsVoiceSelect.value = currentConfig.geminiTtsVoice || "Kore";
  const resolvedInitLang = resolveLang(currentConfig.lang || "auto");
  const LEGACY_ZH_STYLE = "自然、轻松、像朋友聊天一样简短清晰";
  geminiTtsStyleInput.value =
    resolvedInitLang === "en" && currentConfig.geminiTtsStyle === LEGACY_ZH_STYLE
      ? ""
      : currentConfig.geminiTtsStyle || "";
  geminiCustomVoiceIdInput.value = currentConfig.geminiCustomVoiceId || "";
  safeModeCheckbox.checked = currentConfig.safeMode !== false;

  if (initProvider !== "gemini") {
    openaiModelInput.value = currentConfig.model || initPreset.defaultModel;
  } else {
    geminiModelSelect.value = currentConfig.model || "gemini-helium";
  }

  liveSession.autoVision = currentConfig.liveAutoVision === true;
  liveSession.silenceGate = currentConfig.liveSilenceGate !== false;
  browserBridge.setCursorConfig(currentConfig.showVirtualCursor !== false).catch(() => {});
  applyLanguage(currentConfig.lang || "auto");
  syncProviderUI({ fromChange: false });
  syncTtsUI();

  if (islandWidthRange) {
    islandWidthRange.oninput = () => {
      const w = Number(islandWidthRange.value || 300);
      if (islandWidthVal) islandWidthVal.textContent = `${w} px`;
      chrome.runtime.sendMessage({ type: "BG_ISLAND_PREVIEW_WIDTH", width: w }).catch(() => {});
    };
  }

  const isEmbedded = new URLSearchParams(window.location.search).get("embedded") === "1";
  const closeEmbeddedBtn = document.getElementById("closeEmbeddedBtn");
  if (isEmbedded && closeEmbeddedBtn) {
    closeEmbeddedBtn.classList.remove("hidden");
    closeEmbeddedBtn.onclick = () => {
      window.parent?.postMessage({ type: "CAPYPILOT_CLOSE_SETTINGS_DRAWER" }, "*");
    };
  }

  openSettingsSheet();
  if (!currentConfig.apiKey) {
    setStatus("waiting_user", tr("status_need_key"));
  }
}

async function saveSettings() {
  currentConfig = collectDraftConfig();
  await chrome.storage.local.set({ [CONFIG_KEY]: currentConfig });
  const resolved = resolveLang(currentConfig.lang || "auto");
  chrome.runtime
    .sendMessage({
      type: "BG_SETTINGS_SAVED",
      showVirtualCursor: currentConfig.showVirtualCursor !== false,
      islandWidth: currentConfig.islandWidth,
      lang: resolved
    })
    .catch(() => {});
  applyLanguage(currentConfig.lang || "auto");
  liveSession.silenceGate = currentConfig.liveSilenceGate !== false;
  if (liveSession.isActive) {
    liveSession.setAutoVision(currentConfig.liveAutoVision === true, { pushImmediately: false });
  } else {
    liveSession.autoVision = currentConfig.liveAutoVision === true;
    syncVisionToggleUI(liveSession.autoVision);
  }
  setStatus("idle", currentConfig.apiKey ? tr("status_saved") : tr("status_need_key"));
  const isEmbedded = new URLSearchParams(window.location.search).get("embedded") === "1";
  if (isEmbedded) {
    setTimeout(() => {
      window.parent?.postMessage({ type: "CAPYPILOT_CLOSE_SETTINGS_DRAWER" }, "*");
    }, 320);
  }
}

function submitPrompt(overrideText) {
  const text = (overrideText ?? promptInput.value).trim();
  if (!text) return;

  if (!currentConfig.apiKey) {
    openSettingsSheet();
    apiKeyInput.focus();
    setStatus("waiting_user", tr("status_enter_key"));
    return;
  }

  promptInput.value = "";
  autoResizeInput();

  if (liveSession.isActive) {
    liveSession.sendText(text);
    return;
  }

  ttsPlayer.stop();

  if (engine.running) {
    engine.steer(text);
    return;
  }

  appendMessage({ role: "user", text, savePrompt: text });
  engine.run(text, getRuntimeConfig());
}

// --- Event Bindings ---
promptInput.addEventListener("input", autoResizeInput);

languageSelect.addEventListener("change", () => {
  applyLanguage(languageSelect.value);
});

liveCallBtn.addEventListener("click", async () => {
  if (liveSession.isActive) {
    liveSession.stop(tr("status_hangup"));
    return;
  }
  if (!currentConfig.apiKey) {
    openSettingsSheet();
    apiKeyInput.focus();
    setStatus("waiting_user", tr("status_enter_key"));
    return;
  }
  closeSheets();
  if (engine.running) engine.stop();
  voice.stop();
  ttsPlayer.stop();
  stopLiveVoicePreview();
  try {
    await liveSession.start(getRuntimeConfig());
  } catch (err) {
    appendMessage({ role: "error", text: err.message || String(err) });
  }
});

liveMuteBtn.addEventListener("click", () => {
  liveSession.setMuted(!liveSession.muted);
});

liveVisionBtn.addEventListener("click", () => {
  const next = !liveSession.autoVision;
  liveSession.setAutoVision(next, { pushImmediately: next });
  currentConfig.liveAutoVision = next;
  liveAutoVisionCheckbox.checked = next;
  appendTrace(next ? tr("trace_auto_vision_on") : tr("trace_auto_vision_off"), next ? "" : "warn");
});

liveHangupBtn.addEventListener("click", () => {
  liveSession.stop(tr("status_hangup"));
});

providerSelect.addEventListener("change", () => {
  ttsPlayer.stop();
  stopLiveVoicePreview({ clearStatus: true });
  syncProviderUI({ fromChange: true });
});
if (qwenRealtimeModelSelect) {
  qwenRealtimeModelSelect.addEventListener("change", () => {
    if (providerSelect.value !== "qwen") return;
    stopLiveVoicePreview({ clearStatus: true });
    populateLiveVoiceSelect("qwen", liveVoiceSelect?.value || currentConfig.qwenLiveVoice || "Tina");
  });
}
if (liveVoiceSelect) {
  liveVoiceSelect.addEventListener("change", () => {
    ttsPlayer.stop();
    stopLiveVoicePreview({ clearStatus: true });
  });
}
if (qwenRegionSelect) {
  qwenRegionSelect.addEventListener("change", () => {
    if (providerSelect.value !== "qwen") return;
    const curUrl = baseUrlInput.value.trim();
    const isDefaultDashscope =
      !curUrl ||
      /^https:\/\/dashscope(-intl)?\.aliyuncs\.com\/compatible-mode\/v1\/?$/i.test(curUrl);
    if (isDefaultDashscope) {
      baseUrlInput.value =
        qwenRegionSelect.value === "ap-southeast-1"
          ? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"
          : "https://dashscope.aliyuncs.com/compatible-mode/v1";
    }
  });
}
ttsCheckbox.addEventListener("change", syncTtsUI);
ttsEngineSelect.addEventListener("change", syncTtsUI);

previewLiveVoiceBtn.addEventListener("click", async () => {
  const draft = getRuntimeConfig(collectDraftConfig());
  const isQwen = draft.provider === "qwen";
  const voiceName = isQwen ? draft.qwenLiveVoice || "Tina" : draft.liveVoice || "Fola";
  ttsPlayer.stop();
  stopLiveVoicePreview();
  const seq = livePreviewSeq;
  liveVoiceStatus.className = "vd-status";
  liveVoiceStatus.textContent = tr("preview_loading", { voice: voiceName });
  previewLiveVoiceBtn.disabled = true;
  try {
    if (isQwen) {
      const result = await qwenPreviewer.preview({
        apiKey: draft.apiKey,
        workspaceId: draft.qwenWorkspaceId,
        region: draft.qwenRegion,
        baseUrl: draft.baseUrl,
        model: draft.qwenRealtimeModel,
        voiceName,
        lang: activeLang,
        onStatus: (msg) => {
          if (seq !== livePreviewSeq) return;
          liveVoiceStatus.textContent = msg;
        }
      });
      if (seq !== livePreviewSeq || (result && result.cancelled)) return;
      liveVoiceStatus.textContent = tr("preview_playing", { voice: voiceName });
      return;
    }

    // Primary path: lightweight REST TTS (same preset voice catalog, no Live WS quota burn, no WS 1011)
    try {
      await ttsPlayer.speak(
        tr("preview_phrase_live"),
        {
          ...draft,
          ttsEngine: "gemini_tts",
          geminiTtsVoice: voiceName,
          geminiCustomVoiceId: "",
          geminiTtsStyle: tr("tts_style_default")
        },
        {
          force: true,
          onError: (msg) => {
            throw new Error(msg);
          }
        }
      );
      if (seq !== livePreviewSeq) return;
      liveVoiceStatus.textContent = tr("preview_playing", { voice: voiceName });
      return;
    } catch (_) {
      if (seq !== livePreviewSeq) return;
      // Fallback: direct 1-turn Gemini Live WebSocket audition
      await livePreviewer.preview({
        apiKey: draft.apiKey,
        voiceName,
        lang: activeLang,
        onStatus: (msg) => {
          if (seq !== livePreviewSeq) return;
          liveVoiceStatus.textContent = msg;
        }
      });
      if (seq !== livePreviewSeq) return;
      liveVoiceStatus.textContent = tr("preview_playing", { voice: voiceName });
    }
  } catch (err) {
    if (seq !== livePreviewSeq) return;
    liveVoiceStatus.className = "vd-status err";
    liveVoiceStatus.textContent = err.message || String(err);
  } finally {
    if (seq === livePreviewSeq) {
      previewLiveVoiceBtn.disabled = false;
    }
  }
});

previewTtsBtn.addEventListener("click", () => {
  const draft = collectDraftConfig();
  ttsPlayer.speakBrowser(tr("preview_phrase_edge"), {
    voiceName: draft.edgeVoiceName,
    rate: draft.ttsRate,
    lang: activeLang
  });
});

previewGeminiTtsBtn.addEventListener("click", async () => {
  const draft = getRuntimeConfig(collectDraftConfig());
  voiceDesignStatus.className = "vd-status";
  voiceDesignStatus.textContent = tr("preview_tts_loading");
  previewGeminiTtsBtn.disabled = true;
  try {
    await ttsPlayer.speak(tr("preview_phrase_gemini"), { ...draft, ttsEngine: "gemini_tts" }, {
      force: true,
      onError: (msg) => {
        throw new Error(msg);
      }
    });
    voiceDesignStatus.textContent = tr("preview_tts_playing");
  } catch (err) {
    voiceDesignStatus.className = "vd-status err";
    voiceDesignStatus.textContent = err.message || String(err);
  } finally {
    previewGeminiTtsBtn.disabled = false;
  }
});

designVoiceBtn.addEventListener("click", async () => {
  const draft = collectDraftConfig();
  const desc = voiceDesignPromptInput.value.trim();
  voiceDesignStatus.className = "vd-status";
  voiceDesignStatus.textContent = tr("preview_design_loading");
  designVoiceBtn.disabled = true;
  try {
    const created = await createGeminiDesignedVoice({
      apiKey: draft.apiKey,
      description: desc,
      gender: voiceDesignGenderSelect.value || "female",
      languageCode: activeLang === "en" ? "en-US" : "zh-CN",
      lang: activeLang
    });
    geminiCustomVoiceIdInput.value = created.id || "";
    currentConfig = collectDraftConfig();
    await chrome.storage.local.set({ [CONFIG_KEY]: currentConfig });
    voiceDesignStatus.textContent = tr("preview_design_saved", { id: created.id });
    if (created.sampleAudio) {
      await ttsPlayer.playBase64Audio(created.sampleAudio);
    }
  } catch (err) {
    voiceDesignStatus.className = "vd-status err";
    voiceDesignStatus.textContent = err.message || String(err);
  } finally {
    designVoiceBtn.disabled = false;
  }
});

clearCustomVoiceBtn.addEventListener("click", () => {
  geminiCustomVoiceIdInput.value = "";
  voiceDesignStatus.className = "vd-status";
  voiceDesignStatus.textContent = tr("preview_design_reset");
});

settingsToggleBtn.addEventListener("click", () => {
  const wasOpen = !settingsPanel.classList.contains("hidden");
  closeSheets();
  if (!wasOpen) openSettingsSheet();
});

libraryToggleBtn.addEventListener("click", async () => {
  const wasOpen = !libraryPanel.classList.contains("hidden");
  closeSheets();
  if (!wasOpen) {
    libraryPanel.classList.remove("hidden");
    libraryToggleBtn.classList.add("active");
    await renderLibrary();
  } else if (document.body.classList.contains("settings-only")) {
    openSettingsSheet();
  }
});

saveSettingsBtn.addEventListener("click", saveSettings);
openMicPermBtn.addEventListener("click", openMicPermissionTab);

showAddTaskBtn.addEventListener("click", () => {
  addTaskForm.classList.toggle("hidden");
  if (!addTaskForm.classList.contains("hidden")) taskTitleInput.focus();
});

cancelAddTaskBtn.addEventListener("click", () => {
  addTaskForm.classList.add("hidden");
});

fillCurrentUrlBtn.addEventListener("click", async () => {
  const res = await browserBridge.getActiveTab().catch(() => null);
  if (res?.tab?.url && /^https?:\/\//i.test(res.tab.url)) {
    taskUrlInput.value = res.tab.url;
  }
});

saveAddTaskBtn.addEventListener("click", async () => {
  const prompt = taskPromptInput.value.trim();
  if (!prompt) {
    taskPromptInput.focus();
    return;
  }
  await memoryStore.addQuickTask({
    title: taskTitleInput.value.trim(),
    prompt,
    startUrl: taskUrlInput.value.trim(),
    lang: activeLang
  });
  taskTitleInput.value = "";
  taskPromptInput.value = "";
  taskUrlInput.value = "";
  addTaskForm.classList.add("hidden");
  await renderLibrary();
});

clearMemoryBtn.addEventListener("click", async () => {
  await memoryStore.clearAllMemories();
  await renderLibrary();
});

clearBtn.addEventListener("click", () => {
  if (engine.running) engine.stop();
  ttsPlayer.stop();
  activeUserCaption = null;
  activeModelCaption = null;
  timeline.innerHTML = "";
  timeline.appendChild(emptyState);
  emptyState.classList.remove("hidden");
  confirmCard.classList.add("hidden");
  if (!liveSession.isActive) {
    renderStatsStrip("");
    setStatus("idle", tr("status_ready"));
  }
});

sendBtn.addEventListener("click", () => submitPrompt());
stopBtn.addEventListener("click", () => {
  ttsPlayer.stop();
  engine.stop();
});

pttBtn.addEventListener("click", () => {
  if (liveSession.isActive) liveSession.stop(tr("status_hangup"));
  ttsPlayer.stop();
  voice.startPushToTalk(currentConfig.voiceEngine || "native_gemini", activeLang);
});

promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submitPrompt();
  }
});

confirmYesBtn.addEventListener("click", () => {
  confirmCard.classList.add("hidden");
  engine.resolveConfirmation(true);
  liveSession.resolveConfirmation(true);
});

confirmNoBtn.addEventListener("click", () => {
  confirmCard.classList.add("hidden");
  engine.resolveConfirmation(false);
  liveSession.resolveConfirmation(false);
});

loadSettings().then(renderLibrary);
