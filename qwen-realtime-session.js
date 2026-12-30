// qwen-realtime-session.js - Native WebRTC Bidirectional Voice Stream Engine for Alibaba Qwen Omni Realtime
// Connects directly over WebRTC (SDP POST + RTP Audio/Video + DataChannel oai-events/txt) to Model Studio
// (Qwen3.8-Omni-Flash-Realtime, Qwen3.5-Omni-Flash-Realtime, Qwen3.5-Omni-Plus-Realtime) with zero backend.

import {
  getLiveSystemInstruction,
  getLiveToolDeclarations,
  shouldBreakQuietGate,
  executeLiveToolCalls
} from "./live-session.js";

export const QWEN_REALTIME_MODELS = [
  "qwen3.8-omni-flash-realtime",
  "qwen3.5-omni-flash-realtime",
  "qwen3.5-omni-plus-realtime"
];

export const QWEN_REGIONS = [
  { id: "cn-beijing", labelZh: "北京", labelEn: "China (Beijing)" },
  { id: "ap-southeast-1", labelZh: "新加坡", labelEn: "Singapore" }
];

export const QWEN_LIVE_VOICES = [
  "Tina",
  "Cindy",
  "Mia",
  "Serena",
  "Maia",
  "Cici",
  "Qiao",
  "Raymond",
  "Zane",
  "Ryan",
  "Katerina",
  "Jennifer",
  "Aiden"
];

const QWEN_38_ONLY_VOICES = new Set(["Cici", "Zane"]);

export function getQwenLiveVoicesForModel(model = "qwen3.8-omni-flash-realtime") {
  const cleanModel = String(model || "").trim();
  if (/^qwen3\.5/i.test(cleanModel)) {
    return QWEN_LIVE_VOICES.filter((v) => !QWEN_38_ONLY_VOICES.has(v));
  }
  return [...QWEN_LIVE_VOICES];
}

function makeEventId() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `event_${crypto.randomUUID()}`;
    }
  } catch (_) {}
  return `event_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeSdp(sdp) {
  const clean = String(sdp || "").trim().replace(/\r?\n/g, "\r\n");
  return clean ? `${clean}\r\n` : "";
}

function convertSchemaType(schema) {
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "type" && typeof v === "string") {
      out.type = v.toLowerCase();
    } else if (k === "properties" && v && typeof v === "object") {
      const props = {};
      for (const [pk, pv] of Object.entries(v)) {
        props[pk] = convertSchemaType(pv);
      }
      out.properties = props;
    } else if (k === "items" && v && typeof v === "object") {
      out.items = convertSchemaType(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function convertGeminiToolsToQwen(declarations = []) {
  return (declarations || []).map((decl) => {
    const fn = {
      name: decl.name,
      description: decl.description || ""
    };
    const hasProps =
      decl.parameters &&
      decl.parameters.properties &&
      Object.keys(decl.parameters.properties).length > 0;
    if (hasProps) {
      fn.parameters = convertSchemaType(decl.parameters);
    }
    return {
      type: "function",
      function: fn
    };
  });
}

export function extractWorkspaceFromUrl(rawUrl = "") {
  const s = String(rawUrl || "").trim();
  if (!s) return null;
  const match = s.match(/([a-zA-Z0-9-]+)\.(cn-beijing|ap-southeast-1|cn-hongkong)\.maas\.aliyuncs\.com/i);
  if (!match) return null;
  return {
    workspaceId: match[1],
    region: match[2].toLowerCase()
  };
}

export function resolveQwenRealtimeEndpoint({
  workspaceId = "",
  region = "cn-beijing",
  baseUrl = "",
  model = "qwen3.8-omni-flash-realtime",
  lang = "zh"
} = {}) {
  const isEn = lang === "en";
  const cleanModel = String(model || "qwen3.8-omni-flash-realtime").trim() || "qwen3.8-omni-flash-realtime";
  let cleanRegion = String(region || "cn-beijing").trim().toLowerCase();
  if (cleanRegion !== "ap-southeast-1" && cleanRegion !== "cn-hongkong") {
    cleanRegion = "cn-beijing";
  }

  let wsInput = String(workspaceId || "").trim();
  // Allow users to paste either a bare Workspace ID ("llm-xxx") or a full maas URL/host
  if (wsInput) {
    const fromWsInput = extractWorkspaceFromUrl(wsInput);
    if (fromWsInput) {
      return `https://${fromWsInput.workspaceId}.${fromWsInput.region}.maas.aliyuncs.com/api/v1/webrtc/realtime?model=${encodeURIComponent(
        cleanModel
      )}`;
    }
    wsInput = wsInput.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").trim();
    if (wsInput) {
      const host = wsInput.includes(".") ? wsInput : `${wsInput}.${cleanRegion}.maas.aliyuncs.com`;
      return `https://${host}/api/v1/webrtc/realtime?model=${encodeURIComponent(cleanModel)}`;
    }
  }

  // Fallback: auto-extract workspace from Base URL if user configured a maas workspace domain there
  const fromBase = extractWorkspaceFromUrl(baseUrl);
  if (fromBase) {
    return `https://${fromBase.workspaceId}.${fromBase.region}.maas.aliyuncs.com/api/v1/webrtc/realtime?model=${encodeURIComponent(
      cleanModel
    )}`;
  }

  if (/^qwen3\.8/i.test(cleanModel)) {
    throw new Error(
      isEn
        ? "Workspace ID required for qwen3.8-omni-flash-realtime (copy it from Model Studio Workspace Details, e.g. llm-xxxx)"
        : "qwen3.8-omni-flash-realtime 需要填写百炼 Workspace ID（例如 llm-xxxx，在百炼控制台「业务空间详情」中复制）"
    );
  }

  const legacyHost = cleanRegion === "ap-southeast-1" ? "dashscope-intl.aliyuncs.com" : "dashscope.aliyuncs.com";
  return `https://${legacyHost}/api/v1/webrtc/realtime?model=${encodeURIComponent(cleanModel)}`;
}

function waitForIceComplete(pc, signal, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (pc.iceGatheringState === "complete") {
      resolve();
      return;
    }
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onState);
      if (signal) signal.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const onAbort = () => finish(new Error("Session ended"));
    const timer = setTimeout(() => {
      // If we already gathered at least one candidate, proceed instead of failing on slow STUN/mDNS
      if (pc.localDescription && /a=candidate:/i.test(pc.localDescription.sdp || "")) {
        finish();
      } else {
        finish(new Error("ICE gathering timed out"));
      }
    }, timeoutMs);

    pc.addEventListener("icegatheringstatechange", onState);
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function parseSdpErrorText(rawText, status, lang = "zh") {
  const isEn = lang === "en";
  let detail = String(rawText || "").trim();
  try {
    const parsed = JSON.parse(detail);
    detail =
      parsed?.error?.message ||
      parsed?.message ||
      parsed?.code ||
      detail;
  } catch (_) {}
  detail = detail.slice(0, 180);
  if (status === 401 || status === 403) {
    return isEn
      ? `Qwen Realtime auth failed (HTTP ${status}): check API Key, Region, and Workspace ID.${detail ? ` ${detail}` : ""}`
      : `通义千问鉴权失败（HTTP ${status}）：请核对 API Key、地域与 Workspace ID 是否匹配。${detail ? ` ${detail}` : ""}`;
  }
  return isEn
    ? `Qwen WebRTC SDP failed (HTTP ${status})${detail ? `: ${detail}` : ""}`
    : `通义千问 WebRTC 建连失败（HTTP ${status}）${detail ? `：${detail}` : ""}`;
}

export class QwenRealtimeSession {
  constructor({
    bridge,
    memoryStore = null,
    onEvent = () => {},
    onNeedPermission = () => {}
  }) {
    this.bridge = bridge;
    this.memoryStore = memoryStore;
    this.onEvent = onEvent;
    this.onNeedPermission = onNeedPermission;

    this.pc = null;
    this.channels = new Set();
    this.eventChannel = null;
    this.audioSender = null;
    this.videoSender = null;
    this.remoteAudioEl = null;
    this.remoteAudioStream = null;
    this.abortController = null;

    this.connected = false;
    this.sessionCreated = false;
    this.updateSent = false;
    this.setupReady = false;
    this.mediaStarted = false;
    this.audioStartedAt = 0;

    this.muted = false;
    this.autoVision = false;
    this.silenceGate = true;
    this.safeMode = true;
    this.lang = "zh";
    this.currentTabId = null;

    // Hot-reconnect state
    this.activeConfig = null;
    this.userStopped = false;
    this.hasConnectedOnce = false;
    this.isReconnecting = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.healthyTimer = null;

    // Local audio capture & mixer (mic + optional desktop audio -> MediaStreamDestination -> WebRTC audio track)
    this.micStream = null;
    this.desktopStream = null;
    this.desktopAudioActive = false;
    this.captureCtx = null;
    this.micSourceNode = null;
    this.micGainNode = null;
    this.desktopSourceNode = null;
    this.desktopGainNode = null;
    this.gateGainNode = null;
    this.analyserNode = null;
    this.mixerDestNode = null;
    this.upstreamAudioTrack = null;
    this.meterTimer = null;
    this.lastVoiceDetectedAt = 0;
    this.gateOpenUntilMs = 0;

    // Event-driven Auto-Vision throttling & deduplication
    this.lastAutoFrameAt = 0;
    this.lastFrameSig = "";
    this.autoVisionTimer = null;
    this.inFlightFrame = false;

    // Pending confirmation gate
    this.pendingConfirmation = null;

    // Captions & turn history
    this.userCaptionBuf = "";
    this.modelCaptionBuf = "";
    this.recentTurns = [];
    this.sessionSteps = [];
    this.firstUrl = "";
    this.lastUrl = "";

    // Tool call accumulator for current response
    this.callMetaById = new Map();
    this.callArgsById = new Map();
    this.pendingToolCalls = [];
    this.handledCallIds = new Set();
    this.toolExecBusy = false;
    this.pendingSendTextFallback = null;

    // Quiet-by-default post-action gate
    this.quietActionGate = false;
    this.quietTextBuf = "";
    this.quietUnmuteTimer = null;
    this.modelSpeaking = false;
  }

  get isActive() {
    if (this.isReconnecting) return true;
    if (!this.pc) return false;
    const st = this.pc.connectionState;
    return st !== "closed" && st !== "failed";
  }

  emit(type, payload = {}) {
    this.onEvent({ type, ...payload });
  }

  recordTurn(role, text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return;
    this.recentTurns.push({ role, text: clean.slice(0, 220) });
    if (this.recentTurns.length > 8) {
      this.recentTurns.splice(0, this.recentTurns.length - 8);
    }
  }

  async buildReconnectContextNote() {
    const isEn = this.lang === "en";
    const parts = [];
    parts.push(
      isEn
        ? "[Seamless Connection Refresh Context] The real-time voice link just refreshed mid-call. Do NOT greet again; continue the conversation naturally."
        : "【无感热重连上下文】底层实时语音连接刚刚在通话中自动刷新。请不要重新打招呼，直接自然延续刚才的对话和网页操作。"
    );
    try {
      const tabRes = await this.bridge.getActiveTab?.();
      const tab = tabRes && tabRes.tab;
      if (tab && (tab.title || tab.url)) {
        parts.push(
          isEn
            ? `Active tab: "${tab.title || ""}" (${tab.url || ""})`
            : `当前活动标签页：「${tab.title || ""}」（${tab.url || ""}）`
        );
      }
    } catch (_) {}
    if (this.sessionSteps.length > 0) {
      const recentSteps = this.sessionSteps
        .slice(-6)
        .map((s) => `${s.type}(${s.target || s.value || ""})`)
        .join(" -> ");
      parts.push(isEn ? `Recent browser actions: ${recentSteps}` : `刚才执行过的操作：${recentSteps}`);
    }
    if (this.recentTurns.length > 0) {
      const lines = this.recentTurns.map((t) =>
        isEn
          ? `${t.role === "user" ? "User" : "CapyPilot"}: ${t.text}`
          : `${t.role === "user" ? "用户" : "CapyPilot"}：${t.text}`
      );
      parts.push((isEn ? "Recent conversation:\n" : "最近几轮对话：\n") + lines.join("\n"));
    }
    return parts.join("\n");
  }

  applyRemoteAudioMute() {
    if (!this.remoteAudioEl) return;
    this.remoteAudioEl.muted = Boolean(this.quietActionGate);
  }

  clearQuietUnmuteTimer() {
    if (this.quietUnmuteTimer) {
      clearTimeout(this.quietUnmuteTimer);
      this.quietUnmuteTimer = null;
    }
  }

  scheduleQuietUnmute(delayMs = 1800) {
    this.clearQuietUnmuteTimer();
    this.quietTextBuf = "";
    this.quietUnmuteTimer = setTimeout(() => {
      this.quietUnmuteTimer = null;
      this.quietActionGate = false;
      this.applyRemoteAudioMute();
    }, delayMs);
  }

  releaseQuietGate() {
    this.clearQuietUnmuteTimer();
    if (!this.quietActionGate) return;
    this.quietActionGate = false;
    this.applyRemoteAudioMute();
    if (this.quietTextBuf) {
      this.modelCaptionBuf += this.quietTextBuf;
      this.quietTextBuf = "";
      this.emit("caption_model_live", { text: this.modelCaptionBuf });
    }
  }

  resetQuietGate() {
    this.clearQuietUnmuteTimer();
    this.quietActionGate = false;
    this.quietTextBuf = "";
    this.applyRemoteAudioMute();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.micGainNode && this.captureCtx) {
      this.micGainNode.gain.setTargetAtTime(this.muted ? 0 : 1, this.captureCtx.currentTime, 0.015);
    }
    if (this.muted) {
      this.emit("level", { level: 0 });
    }
    this.emit("mute_changed", { muted: this.muted });
  }

  setAutoVision(enabled, { pushImmediately = true } = {}) {
    this.autoVision = Boolean(enabled);
    if (this.autoVisionTimer) {
      clearTimeout(this.autoVisionTimer);
      this.autoVisionTimer = null;
    }
    this.emit("auto_vision_changed", { enabled: this.autoVision });
    if (this.setupReady) {
      this.bridge.setLiveWatch?.(true)?.catch?.(() => {});
      if (this.autoVision && pushImmediately) {
        const note = this.lang === "en" ? "Auto-Vision enabled" : "已开启自动看屏";
        this.pushScreenFrame(note, { auto: false, dedupe: false }).catch(() => {});
      }
    }
  }

  resolveConfirmation(approved) {
    if (this.pendingConfirmation) {
      const resolve = this.pendingConfirmation.resolve;
      this.pendingConfirmation = null;
      resolve(Boolean(approved));
    }
  }

  waitForUserConfirmation(action, targetLabel) {
    return new Promise((resolve) => {
      this.pendingConfirmation = { resolve };
      this.emit("confirm_required", { action, targetLabel });
    });
  }

  sendModelEvent(event, channel = this.eventChannel) {
    if (!channel || channel.readyState !== "open") return false;
    try {
      channel.send(JSON.stringify(event));
      return true;
    } catch (_) {
      return false;
    }
  }

  sendText(text, onUnsupportedFallback = null) {
    const clean = String(text || "").trim();
    if (!clean || !this.setupReady || !this.eventChannel || this.eventChannel.readyState !== "open") {
      return false;
    }
    this.resetQuietGate();
    this.recordTurn("user", clean);
    this.emit("caption_user_final", { text: clean });
    this.pendingSendTextFallback = typeof onUnsupportedFallback === "function" ? onUnsupportedFallback : null;

    const promptInst =
      this.lang === "en"
        ? `The user just typed a new instruction: "${clean}". Execute the appropriate browser tools immediately or answer concisely.`
        : `用户刚刚通过文字输入了新指令：「${clean}」。请立即调用合适的浏览器工具执行，或简短回答。`;
    return this.sendModelEvent({
      event_id: makeEventId(),
      type: "response.create",
      response: {
        modalities: ["text", "audio"],
        instructions: promptInst
      }
    });
  }

  notifyPageChanged(reason = "", extra = null) {
    if (!this.setupReady) return;
    const isEn = this.lang === "en";

    if (reason === "login_blocker" && extra && extra.blocker) {
      this.resetQuietGate();
      const b = extra.blocker;
      const alertText = isEn
        ? `[System Page Alert: LOGIN BLOCKER] The page just showed a sign-in prompt ("${b.reason || "Sign in required"}"). Proactively speak 1 concise sentence to the user and ask for verbal confirmation to click Sign in.`
        : `【页面主动检测：登录墙阻断】当前页面刚刚弹出登录提示（「${b.reason || "需要登录才能继续"}」）。请立刻主动开口用简短 1 句话提醒用户，并征求口头确认是否点击登录继续。`;
      if (this.autoVision) {
        this.pushScreenFrame(isEn ? "Login prompt detected" : "检测到登录提示", { auto: true, dedupe: false }).catch(
          () => {}
        );
      }
      this.sendModelEvent({
        event_id: makeEventId(),
        type: "response.create",
        response: {
          modalities: ["text", "audio"],
          instructions: alertText
        }
      });
      return;
    }

    if (!this.autoVision) return;
    if (this.autoVisionTimer) clearTimeout(this.autoVisionTimer);
    const effectiveReason = reason || (isEn ? "Page changed" : "页面变化");
    const elapsed = Date.now() - this.lastAutoFrameAt;
    const minCooldownMs = 2800;
    const delayMs = elapsed >= minCooldownMs ? 450 : Math.max(450, minCooldownMs - elapsed);
    this.autoVisionTimer = setTimeout(() => {
      this.autoVisionTimer = null;
      this.pushScreenFrame(effectiveReason, { auto: true, dedupe: true }).catch(() => {});
    }, delayMs);
  }

  async pushScreenFrame(note = "", { auto = false, dedupe = false } = {}) {
    if (!this.setupReady || !this.videoSender || this.inFlightFrame) return false;
    // Qwen WebRTC requires audio to be flowing before sending video frames
    if (!this.audioStartedAt || Date.now() - this.audioStartedAt < 350) return false;
    if (typeof document === "undefined") return false;

    this.inFlightFrame = true;
    try {
      const effectiveNote = note || (this.lang === "en" ? "Current page" : "当前画面");
      const shot = await this.bridge.captureScreenshot();
      if (!shot || !shot.ok || !shot.base64) return false;

      const b64 = shot.base64;
      const sig = `${b64.length}:${b64.slice(0, 64)}:${b64.slice(-64)}`;
      if (dedupe && sig === this.lastFrameSig) return false;
      this.lastFrameSig = sig;
      this.lastAutoFrameAt = Date.now();

      const mime = shot.mimeType || "image/jpeg";
      const dataUrl = `data:${mime};base64,${b64}`;
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Failed to decode screenshot"));
        el.src = dataUrl;
      });

      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx || typeof canvas.captureStream !== "function") return false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const stream = canvas.captureStream(2);
      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) return false;

      // Burst 2 frames over ~900ms, then immediately detach video track to keep idle video token burn at 0
      await this.videoSender.replaceTrack(videoTrack);
      await new Promise((r) => setTimeout(r, 420));
      if (this.setupReady && !this.userStopped) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        await new Promise((r) => setTimeout(r, 450));
      }
      try {
        if (this.videoSender) await this.videoSender.replaceTrack(null);
      } catch (_) {}
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (_) {}
      });

      this.emit("live_vision", { reason: effectiveNote, auto: Boolean(auto) });
      return true;
    } catch (_) {
      return false;
    } finally {
      this.inFlightFrame = false;
    }
  }

  stopDesktopAudioTracks(emitEnded = false) {
    if (this.desktopSourceNode) {
      try {
        this.desktopSourceNode.disconnect();
      } catch (_) {}
      this.desktopSourceNode = null;
    }
    if (this.desktopGainNode) {
      try {
        this.desktopGainNode.disconnect();
      } catch (_) {}
      this.desktopGainNode = null;
    }
    if (this.desktopStream) {
      this.desktopStream.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch (_) {}
      });
      this.desktopStream = null;
    }
    const wasActive = this.desktopAudioActive;
    this.desktopAudioActive = false;
    if (emitEnded && wasActive) {
      this.emit("desktop_audio_status", { active: false, reason: "ended" });
    }
  }

  async acquireDesktopAudioStream() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
      this.emit("desktop_audio_status", { active: false, reason: "cancelled" });
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 1 },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        systemAudio: "include",
        preferCurrentTab: false
      });
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        this.emit("desktop_audio_status", { active: false, reason: "no_audio_track" });
        return null;
      }
      stream.getVideoTracks().forEach((t) => {
        try {
          t.stop();
        } catch (_) {}
      });
      this.desktopStream = new MediaStream(audioTracks);
      this.desktopAudioActive = true;
      audioTracks[0].onended = () => this.stopDesktopAudioTracks(true);
      this.emit("desktop_audio_status", { active: true });
      return this.desktopStream;
    } catch (_) {
      this.emit("desktop_audio_status", { active: false, reason: "cancelled" });
      return null;
    }
  }

  async ensureLocalAudioPipeline(wantDesktopAudio = false) {
    if (!this.micStream) {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
      } catch (err) {
        const msg = String((err && err.name) || (err && err.message) || err || "");
        if (/NotAllowedError|PermissionDenied|dismissed/i.test(msg)) {
          this.onNeedPermission();
          throw new Error(
            this.lang === "en"
              ? "Microphone permission required. Please allow microphone access in the opened tab."
              : "需要麦克风权限，请在新打开的页面点击允许后重试"
          );
        }
        throw err;
      }
    }

    if (wantDesktopAudio && !this.desktopStream) {
      await this.acquireDesktopAudioStream();
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!this.captureCtx || this.captureCtx.state === "closed") {
      this.captureCtx = new AudioCtx();
    }
    if (this.captureCtx.state === "suspended") {
      await Promise.race([
        this.captureCtx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 350))
      ]);
    }

    if (!this.mixerDestNode) {
      this.micSourceNode = this.captureCtx.createMediaStreamSource(this.micStream);
      this.micGainNode = this.captureCtx.createGain();
      this.micGainNode.gain.value = this.muted ? 0 : 1;

      this.gateGainNode = this.captureCtx.createGain();
      this.gateGainNode.gain.value = 1;

      this.analyserNode = this.captureCtx.createAnalyser();
      this.analyserNode.fftSize = 512;

      this.mixerDestNode = this.captureCtx.createMediaStreamDestination();

      this.micSourceNode.connect(this.micGainNode);
      this.micGainNode.connect(this.analyserNode);
      this.micGainNode.connect(this.gateGainNode);
      this.gateGainNode.connect(this.mixerDestNode);

      if (this.desktopStream && this.desktopAudioActive) {
        this.desktopSourceNode = this.captureCtx.createMediaStreamSource(this.desktopStream);
        this.desktopGainNode = this.captureCtx.createGain();
        this.desktopGainNode.gain.value = 0.85;
        this.desktopSourceNode.connect(this.desktopGainNode);
        this.desktopGainNode.connect(this.gateGainNode);
      }

      this.upstreamAudioTrack = this.mixerDestNode.stream.getAudioTracks()[0] || null;
    }

    // Lightweight 45ms RMS meter + client-side Silence Gate
    if (!this.meterTimer && this.analyserNode) {
      const timeDomain = new Float32Array(this.analyserNode.fftSize);
      const VOICE_RMS_THRESHOLD = 0.011;
      const HANGOVER_MS = 1600;
      this.meterTimer = setInterval(() => {
        if (!this.analyserNode || !this.captureCtx) return;
        if (this.muted) {
          if (this.gateGainNode) {
            this.gateGainNode.gain.setTargetAtTime(0, this.captureCtx.currentTime, 0.015);
          }
          return;
        }
        this.analyserNode.getFloatTimeDomainData(timeDomain);
        let sum = 0;
        for (let i = 0; i < timeDomain.length; i++) {
          sum += timeDomain[i] * timeDomain[i];
        }
        const rms = Math.sqrt(sum / timeDomain.length);
        const normLevel = Math.min(1, rms * 8.5);
        this.emit("level", { level: normLevel });

        const now = Date.now();
        if (rms >= VOICE_RMS_THRESHOLD) {
          this.lastVoiceDetectedAt = now;
        }

        // Echo-guard desktop audio when model is actively speaking
        if (this.desktopGainNode && this.desktopAudioActive) {
          const desktopTarget = this.modelSpeaking ? 0 : 0.85;
          this.desktopGainNode.gain.setTargetAtTime(desktopTarget, this.captureCtx.currentTime, 0.02);
        }

        if (this.gateGainNode) {
          const keepOpen =
            !this.silenceGate ||
            this.desktopAudioActive ||
            now < this.gateOpenUntilMs ||
            now - this.lastVoiceDetectedAt <= HANGOVER_MS;
          this.gateGainNode.gain.setTargetAtTime(keepOpen ? 1 : 0, this.captureCtx.currentTime, 0.02);
        }
      }, 45);
    }
  }

  closePeerConnection() {
    this.clearQuietUnmuteTimer();
    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch (_) {}
      this.abortController = null;
    }
    this.channels.forEach((ch) => {
      try {
        ch.onopen = null;
        ch.onmessage = null;
        ch.onerror = null;
        ch.onclose = null;
        ch.close();
      } catch (_) {}
    });
    this.channels.clear();
    this.eventChannel = null;

    if (this.pc) {
      const oldPc = this.pc;
      this.pc = null;
      oldPc.__capySuperseded = true;
      try {
        oldPc.onconnectionstatechange = null;
        oldPc.ondatachannel = null;
        oldPc.ontrack = null;
        oldPc.close();
      } catch (_) {}
    }
    this.audioSender = null;
    this.videoSender = null;

    if (this.remoteAudioStream) {
      this.remoteAudioStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (_) {}
      });
      this.remoteAudioStream = null;
    }
    if (this.remoteAudioEl) {
      try {
        this.remoteAudioEl.pause();
        this.remoteAudioEl.srcObject = null;
        this.remoteAudioEl.remove();
      } catch (_) {}
      this.remoteAudioEl = null;
    }
    this.connected = false;
    this.sessionCreated = false;
    this.updateSent = false;
    this.setupReady = false;
    this.mediaStarted = false;
    this.audioStartedAt = 0;
  }

  cleanupMedia() {
    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    if (this.autoVisionTimer) {
      clearTimeout(this.autoVisionTimer);
      this.autoVisionTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.healthyTimer) {
      clearTimeout(this.healthyTimer);
      this.healthyTimer = null;
    }
    this.stopDesktopAudioTracks(false);
    if (this.micSourceNode) {
      try {
        this.micSourceNode.disconnect();
      } catch (_) {}
      this.micSourceNode = null;
    }
    if (this.micGainNode) {
      try {
        this.micGainNode.disconnect();
      } catch (_) {}
      this.micGainNode = null;
    }
    if (this.gateGainNode) {
      try {
        this.gateGainNode.disconnect();
      } catch (_) {}
      this.gateGainNode = null;
    }
    if (this.analyserNode) {
      try {
        this.analyserNode.disconnect();
      } catch (_) {}
      this.analyserNode = null;
    }
    if (this.mixerDestNode) {
      try {
        this.mixerDestNode.stream.getTracks().forEach((t) => t.stop());
      } catch (_) {}
      this.mixerDestNode = null;
    }
    this.upstreamAudioTrack = null;
    if (this.captureCtx) {
      try {
        this.captureCtx.close();
      } catch (_) {}
      this.captureCtx = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  async start(config) {
    this.stop();
    this.userStopped = false;
    this.activeConfig = { ...(config || {}) };
    this.lang = config.resolvedLang === "en" ? "en" : "zh";
    this.safeMode = config.safeMode !== false;
    this.autoVision = config.liveAutoVision === true;
    this.silenceGate = config.liveSilenceGate !== false;
    this.muted = false;
    this.hasConnectedOnce = false;
    this.isReconnecting = false;
    this.reconnectAttempts = 0;
    this.recentTurns = [];
    this.sessionSteps = [];
    this.firstUrl = "";
    this.lastUrl = "";
    this.resetQuietGate();

    const apiKey = String(config.apiKey || "").trim();
    if (!apiKey) {
      throw new Error(this.lang === "en" ? "Please enter your Qwen API Key first" : "请先配置通义千问 API Key");
    }

    // Validate endpoint / Workspace ID BEFORE requesting mic permission
    const model = String(config.qwenRealtimeModel || "qwen3.8-omni-flash-realtime").trim();
    resolveQwenRealtimeEndpoint({
      workspaceId: config.qwenWorkspaceId,
      region: config.qwenRegion,
      baseUrl: config.baseUrl,
      model,
      lang: this.lang
    });

    this.emit("live_state", {
      state: "connecting",
      message: this.lang === "en" ? "Connecting Qwen Realtime…" : "正在连接通义千问实时语音…"
    });

    try {
      await this.ensureLocalAudioPipeline(Boolean(config.liveDesktopAudio));
      await this.openPeerConnection({ isReconnect: false });
    } catch (err) {
      this.stop(err && err.message ? err.message : String(err));
      throw err;
    }
  }

  async openPeerConnection({ isReconnect = false } = {}) {
    const config = this.activeConfig || {};
    const apiKey = String(config.apiKey || "").trim();
    const model = String(config.qwenRealtimeModel || "qwen3.8-omni-flash-realtime").trim() || "qwen3.8-omni-flash-realtime";
    const voice = String(config.qwenLiveVoice || config.liveVoice || "Tina").trim() || "Tina";
    const validVoices = getQwenLiveVoicesForModel(model);
    const effectiveVoice = validVoices.includes(voice) ? voice : "Tina";
    const endpoint = resolveQwenRealtimeEndpoint({
      workspaceId: config.qwenWorkspaceId,
      region: config.qwenRegion,
      baseUrl: config.baseUrl,
      model,
      lang: this.lang
    });

    const reconnectContext = isReconnect ? await this.buildReconnectContextNote() : "";
    const systemInstruction = getLiveSystemInstruction(this.lang, {
      desktopAudio: this.desktopAudioActive,
      reconnectContext
    });
    const tools = convertGeminiToolsToQwen(getLiveToolDeclarations(this.lang));

    this.closePeerConnection();
    this.callMetaById.clear();
    this.callArgsById.clear();
    this.pendingToolCalls = [];
    this.handledCallIds.clear();
    this.userCaptionBuf = "";
    this.modelCaptionBuf = "";

    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;
    this.abortController = new AbortController();

    // Hidden remote audio playback element
    const remoteStream = new MediaStream();
    this.remoteAudioStream = remoteStream;
    const audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    audioEl.muted = Boolean(this.quietActionGate);
    document.body?.appendChild(audioEl);
    this.remoteAudioEl = audioEl;

    pc.ontrack = ({ track }) => {
      if (pc.__capySuperseded || this.userStopped) return;
      if (track.kind === "audio") {
        remoteStream.addTrack(track);
        audioEl.srcObject = remoteStream;
        audioEl.play().catch(() => {});
      }
    };

    // Reserve audio (sendrecv) and video (sendonly) without attaching upstream tracks until session.updated
    const audioTransceiver = pc.addTransceiver("audio", { direction: "sendrecv" });
    this.audioSender = audioTransceiver.sender;
    const videoTransceiver = pc.addTransceiver("video", { direction: "sendonly" });
    this.videoSender = videoTransceiver.sender;

    return new Promise(async (resolve, reject) => {
      let settled = false;
      const failConnect = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(handshakeTimer);
        reject(err instanceof Error ? err : new Error(String(err || "Connection failed")));
      };
      const succeedConnect = () => {
        if (settled) return;
        settled = true;
        clearTimeout(handshakeTimer);
        resolve();
      };

      const handshakeTimer = setTimeout(() => {
        failConnect(
          new Error(
            this.lang === "en"
              ? "Qwen WebRTC handshake timed out"
              : "通义千问 WebRTC 握手超时，请检查网络或地域配置"
          )
        );
      }, 18000);

      const trySendSessionUpdate = () => {
        if (
          pc.__capySuperseded ||
          this.userStopped ||
          this.updateSent ||
          !this.sessionCreated ||
          !this.eventChannel ||
          this.eventChannel.readyState !== "open"
        ) {
          return;
        }
        const sessionPayload = {
          modalities: ["text", "audio"],
          voice: effectiveVoice,
          audio: {
            output: {
              voice: effectiveVoice
            }
          },
          input_audio_transcription: {
            model: "qwen3-asr-flash-realtime"
          },
          instructions: systemInstruction,
          turn_detection: {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 400,
            silence_duration_ms: 750
          },
          enable_search: false,
          tools
        };
        if (/^qwen3\.8/i.test(model)) {
          sessionPayload.video = {
            input: {
              representation_compact: "normal"
            }
          };
        }
        const sent = this.sendModelEvent(
          {
            event_id: makeEventId(),
            type: "session.update",
            session: sessionPayload
          },
          this.eventChannel
        );
        if (sent) this.updateSent = true;
      };

      const attachUpstreamAudio = async () => {
        if (pc.__capySuperseded || this.userStopped || this.mediaStarted || !this.setupReady) return;
        this.mediaStarted = true;
        this.audioStartedAt = Date.now();
        // Keep Silence Gate open briefly after connect so initial audio frames flow cleanly
        this.gateOpenUntilMs = Date.now() + 650;
        if (this.audioSender && this.upstreamAudioTrack) {
          await this.audioSender.replaceTrack(this.upstreamAudioTrack);
        }
      };

      const handleServerEvent = async (evt, channel) => {
        if (pc.__capySuperseded || this.userStopped) return;
        const type = evt && evt.type;
        if (!type) return;

        if (type === "session.created") {
          this.sessionCreated = true;
          this.eventChannel = channel;
          trySendSessionUpdate();
          return;
        }

        if (type === "session.updated") {
          this.setupReady = true;
          this.connected = true;
          this.hasConnectedOnce = true;
          this.isReconnecting = false;
          try {
            await attachUpstreamAudio();
          } catch (_) {}
          this.bridge.setLiveWatch?.(true)?.catch?.(() => {});
          if (this.healthyTimer) clearTimeout(this.healthyTimer);
          this.healthyTimer = setTimeout(() => {
            this.reconnectAttempts = 0;
          }, 12000);
          if (isReconnect) {
            this.emit("live_reconnected", { resumed: true });
          } else {
            this.emit("live_state", {
              state: "live",
              message: this.lang === "en" ? "Qwen Live connected" : "通义千问实时语音已接通"
            });
          }
          succeedConnect();
          return;
        }

        if (type === "error") {
          const errObj = evt.error || {};
          const errMsg = errObj.message || errObj.code || "Qwen Realtime error";
          // Graceful fallback if server rejects client-injected text message item
          if (
            this.pendingSendTextFallback &&
            /item|message|input_text|invalid_value|unsupported/i.test(`${errObj.code || ""} ${errObj.param || ""} ${errMsg}`)
          ) {
            const cb = this.pendingSendTextFallback;
            this.pendingSendTextFallback = null;
            try {
              cb(errMsg);
            } catch (_) {}
            return;
          }
          if (!settled) {
            failConnect(new Error(errMsg));
            return;
          }
          this.emit("live_log", { title: "Qwen Realtime", detail: errMsg, level: "warn" });
          return;
        }

        if (type === "input_audio_buffer.speech_started") {
          this.resetQuietGate();
          this.modelSpeaking = false;
          if (this.modelCaptionBuf.trim()) {
            const prev = this.modelCaptionBuf.trim();
            this.recordTurn("model", prev);
            this.emit("caption_model_final", {
              text: this.lang === "en" ? `${prev} (interrupted)` : `${prev}（已被打断）`
            });
            this.modelCaptionBuf = "";
          }
          this.emit("live_interrupted");
          return;
        }

        if (type === "conversation.item.input_audio_transcription.delta") {
          this.resetQuietGate();
          const liveText = `${evt.text || ""}${evt.stash || ""}`.trim();
          if (liveText) {
            this.userCaptionBuf = liveText;
            this.emit("caption_user_live", { text: liveText });
          }
          return;
        }

        if (type === "conversation.item.input_audio_transcription.completed") {
          const finalText = String(evt.transcript || this.userCaptionBuf || "").trim();
          this.userCaptionBuf = "";
          if (finalText) {
            this.recordTurn("user", finalText);
            this.emit("caption_user_final", { text: finalText });
          }
          return;
        }

        if (type === "response.created") {
          this.pendingSendTextFallback = null;
          this.modelSpeaking = true;
          return;
        }

        if (type === "response.audio_transcript.delta" || type === "response.text.delta") {
          const delta = String(evt.delta || "");
          if (!delta) return;
          if (this.userCaptionBuf.trim()) {
            const uf = this.userCaptionBuf.trim();
            this.recordTurn("user", uf);
            this.emit("caption_user_final", { text: uf });
            this.userCaptionBuf = "";
          }
          if (this.quietActionGate) {
            this.quietTextBuf += delta;
            if (shouldBreakQuietGate(this.quietTextBuf)) {
              this.releaseQuietGate();
            }
          } else {
            this.modelCaptionBuf += delta;
            this.emit("caption_model_live", { text: this.modelCaptionBuf });
          }
          return;
        }

        if (type === "response.audio_transcript.done" || type === "response.text.done") {
          const full = String(evt.transcript || evt.text || "").trim();
          if (this.quietActionGate) {
            if (full) this.quietTextBuf = full;
            if (shouldBreakQuietGate(this.quietTextBuf)) {
              this.releaseQuietGate();
            }
          } else if (full) {
            this.modelCaptionBuf = full;
          }
          return;
        }

        if (type === "response.output_item.added" || type === "conversation.item.created") {
          const item = evt.item;
          if (item && item.type === "function_call") {
            const key = item.call_id || item.id;
            if (key) {
              this.callMetaById.set(key, {
                call_id: item.call_id || key,
                name: item.name || ""
              });
              if (item.id && item.call_id && item.id !== item.call_id) {
                this.callMetaById.set(item.id, {
                  call_id: item.call_id,
                  name: item.name || ""
                });
              }
            }
          }
          return;
        }

        if (type === "response.function_call_arguments.delta") {
          const key = evt.call_id || evt.item_id;
          if (key) {
            this.callArgsById.set(key, (this.callArgsById.get(key) || "") + String(evt.delta || ""));
          }
          return;
        }

        if (type === "response.function_call_arguments.done") {
          const meta = this.callMetaById.get(evt.call_id) || this.callMetaById.get(evt.item_id) || {};
          const callId = evt.call_id || meta.call_id || evt.item_id || makeEventId();
          const name = evt.name || meta.name || "";
          const rawArgs =
            typeof evt.arguments === "string"
              ? evt.arguments
              : this.callArgsById.get(callId) || this.callArgsById.get(evt.item_id) || "{}";
          if (name && !this.handledCallIds.has(callId)) {
            this.handledCallIds.add(callId);
            let parsedArgs = {};
            try {
              parsedArgs = rawArgs ? JSON.parse(rawArgs) : {};
            } catch (_) {
              parsedArgs = {};
            }
            this.pendingToolCalls.push({ id: callId, name, args: parsedArgs });
          }
          return;
        }

        if (type === "response.output_item.done") {
          const item = evt.item;
          if (item && item.type === "function_call" && item.name) {
            const callId = item.call_id || item.id || makeEventId();
            if (!this.handledCallIds.has(callId)) {
              this.handledCallIds.add(callId);
              let parsedArgs = {};
              try {
                parsedArgs = item.arguments ? JSON.parse(item.arguments) : {};
              } catch (_) {
                parsedArgs = {};
              }
              this.pendingToolCalls.push({ id: callId, name: item.name, args: parsedArgs });
            }
          }
          return;
        }

        if (type === "response.done") {
          this.modelSpeaking = false;
          if (this.quietActionGate) {
            if (shouldBreakQuietGate(this.quietTextBuf)) {
              this.releaseQuietGate();
            } else {
              // Keep remote <audio> muted briefly so buffered WebRTC RTP audio frames drain silently
              this.scheduleQuietUnmute(1800);
            }
          }
          if (this.modelCaptionBuf.trim()) {
            const mf = this.modelCaptionBuf.trim();
            this.recordTurn("model", mf);
            this.emit("caption_model_final", { text: mf });
            this.modelCaptionBuf = "";
          }
          if (this.pendingToolCalls.length > 0 && !this.toolExecBusy) {
            await this.flushPendingToolCalls();
          }
        }
      };

      const bindDataChannel = (channel) => {
        if (!channel) return;
        this.channels.add(channel);
        channel.onopen = () => {
          if (pc.__capySuperseded || this.userStopped) return;
          if (!this.eventChannel) this.eventChannel = channel;
          trySendSessionUpdate();
        };
        channel.onmessage = ({ data }) => {
          if (pc.__capySuperseded || this.userStopped) return;
          let evt = null;
          try {
            evt = typeof data === "string" ? JSON.parse(data) : null;
          } catch (_) {
            return;
          }
          if (!evt || typeof evt !== "object") return;
          handleServerEvent(evt, channel).catch((err) => {
            if (!settled) failConnect(err);
          });
        };
        channel.onclose = () => {
          this.channels.delete(channel);
          if (channel === this.eventChannel && !pc.__capySuperseded && !this.userStopped) {
            this.handleUnexpectedDisconnect();
          }
        };
        if (channel.readyState === "open") {
          channel.onopen();
        }
      };

      pc.ondatachannel = ({ channel }) => bindDataChannel(channel);
      const clientChannel = pc.createDataChannel("oai-events");
      bindDataChannel(clientChannel);

      pc.onconnectionstatechange = () => {
        if (pc.__capySuperseded || this.userStopped) return;
        if (pc.connectionState === "connected") {
          trySendSessionUpdate();
        } else if (pc.connectionState === "failed" || pc.connectionState === "disconnected" || pc.connectionState === "closed") {
          if (!settled) {
            failConnect(
              new Error(
                this.lang === "en"
                  ? `WebRTC connection ${pc.connectionState}`
                  : `WebRTC 连接中断（${pc.connectionState}）`
              )
            );
          } else {
            this.handleUnexpectedDisconnect();
          }
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceComplete(pc, this.abortController.signal, 10000);
        if (pc.__capySuperseded || this.userStopped) return;

        const resp = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/sdp"
          },
          body: pc.localDescription.sdp,
          signal: this.abortController.signal
        });

        const respText = await resp.text();
        if (!resp.ok) {
          throw new Error(parseSdpErrorText(respText, resp.status, this.lang));
        }

        const answerSdp = normalizeSdp(respText);
        if (!answerSdp.startsWith("v=")) {
          throw new Error(parseSdpErrorText(respText, resp.status, this.lang));
        }
        if (pc.__capySuperseded || this.userStopped) return;
        await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      } catch (err) {
        failConnect(err);
      }
    });
  }

  async flushPendingToolCalls() {
    if (this.toolExecBusy || this.pendingToolCalls.length === 0) return;
    this.toolExecBusy = true;
    const batch = this.pendingToolCalls.splice(0, this.pendingToolCalls.length);
    try {
      const { functionResponses, shouldEnableQuietGate, hadBlockerOrError, needsFollowUp } = await executeLiveToolCalls({
        functionCalls: batch,
        bridge: this.bridge,
        memoryStore: this.memoryStore,
        lang: this.lang,
        safeMode: this.safeMode,
        autoVision: this.autoVision,
        getCurrentTabId: () => this.currentTabId,
        setCurrentTabId: (id) => {
          this.currentTabId = id;
        },
        onStep: (step) => this.sessionSteps.push(step),
        onUrl: (url) => {
          if (!this.firstUrl) this.firstUrl = url;
          this.lastUrl = url;
        },
        onEmit: (type, payload) => this.emit(type, payload),
        waitForUserConfirmation: (action, label) => this.waitForUserConfirmation(action, label),
        pushScreenFrame: (reason, opts) => this.pushScreenFrame(reason, opts),
        notifyPageChanged: (reason) => this.notifyPageChanged(reason)
      });

      if (shouldEnableQuietGate) {
        this.clearQuietUnmuteTimer();
        this.quietActionGate = true;
        this.quietTextBuf = "";
        this.applyRemoteAudioMute();
      } else if (hadBlockerOrError) {
        this.resetQuietGate();
      }

      if (this.setupReady && this.eventChannel && this.eventChannel.readyState === "open") {
        for (const fr of functionResponses) {
          this.sendModelEvent({
            event_id: makeEventId(),
            type: "conversation.item.create",
            item: {
              type: "function_call_output",
              call_id: fr.id,
              output: JSON.stringify(fr.response || {})
            }
          });
        }
        // Only ask the model to generate a follow-up turn when needed (read info, error, login blocker, or [OBSTRUCTION])
        if (needsFollowUp) {
          this.sendModelEvent({
            event_id: makeEventId(),
            type: "response.create"
          });
        } else if (shouldEnableQuietGate) {
          this.scheduleQuietUnmute(1800);
        }
      }
    } finally {
      this.toolExecBusy = false;
      if (this.pendingToolCalls.length > 0 && this.setupReady) {
        this.flushPendingToolCalls().catch(() => {});
      }
    }
  }

  handleUnexpectedDisconnect() {
    if (this.userStopped || this.isReconnecting) return;
    if (!this.hasConnectedOnce || this.reconnectAttempts >= 3) {
      this.stop(this.lang === "en" ? "Qwen Realtime disconnected" : "通义千问实时语音已断开");
      return;
    }
    this.isReconnecting = true;
    this.reconnectAttempts += 1;
    this.closePeerConnection();
    this.emit("live_reconnecting", { attempt: this.reconnectAttempts });
    const backoff = Math.min(2500, 600 * this.reconnectAttempts);
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.userStopped) return;
      try {
        await this.openPeerConnection({ isReconnect: true });
      } catch (_) {
        this.isReconnecting = false;
        this.handleUnexpectedDisconnect();
      }
    }, backoff);
  }

  stop(message = "") {
    this.userStopped = true;
    this.isReconnecting = false;
    const finalMessage = message || (this.lang === "en" ? "Live Voice ended" : "已挂断实时语音流");
    if (this.pendingConfirmation) {
      const resolve = this.pendingConfirmation.resolve;
      this.pendingConfirmation = null;
      resolve(false);
    }
    this.closePeerConnection();
    this.cleanupMedia();
    this.hasConnectedOnce = false;
    this.reconnectAttempts = 0;
    this.lastFrameSig = "";
    this.bridge.setLiveWatch?.(false)?.catch?.(() => {});
    this.bridge.clearOverlay?.().catch?.(() => {});
    this.emit("level", { level: 0 });
    this.emit("live_state", { state: "idle", message: finalMessage });
  }
}

// Lightweight 1-turn Qwen Omni Realtime voice auditioner (recvonly audio — no mic permission required)
export class QwenVoicePreviewer {
  constructor() {
    this.pc = null;
    this.channels = new Set();
    this.audioEl = null;
    this.remoteStream = null;
    this.abortController = null;
    this.timeoutId = null;
    this.closeTimer = null;
    this.cancelActive = null;
    this.runId = 0;
  }

  stop() {
    this.runId += 1;
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    if (this.closeTimer) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch (_) {}
      this.abortController = null;
    }
    this.channels.forEach((ch) => {
      try {
        ch.onopen = null;
        ch.onmessage = null;
        ch.onerror = null;
        ch.onclose = null;
        ch.close();
      } catch (_) {}
    });
    this.channels.clear();
    if (this.pc) {
      const oldPc = this.pc;
      this.pc = null;
      try {
        oldPc.onconnectionstatechange = null;
        oldPc.ondatachannel = null;
        oldPc.ontrack = null;
        oldPc.close();
      } catch (_) {}
    }
    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch (_) {}
      });
      this.remoteStream = null;
    }
    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.srcObject = null;
        this.audioEl.remove();
      } catch (_) {}
      this.audioEl = null;
    }
    if (this.cancelActive) {
      const cancel = this.cancelActive;
      this.cancelActive = null;
      cancel();
    }
  }

  async preview({
    apiKey,
    workspaceId = "",
    region = "cn-beijing",
    baseUrl = "",
    model = "qwen3.8-omni-flash-realtime",
    voiceName = "Tina",
    lang = "zh",
    onStatus = () => {}
  }) {
    this.stop();
    const runId = this.runId;
    const isEn = lang === "en";
    if (!apiKey || !apiKey.trim()) {
      throw new Error(isEn ? "Please enter your Qwen API Key first" : "请先填写通义千问 API Key");
    }

    const endpoint = resolveQwenRealtimeEndpoint({ workspaceId, region, baseUrl, model, lang });
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;
    this.abortController = new AbortController();

    const remoteStream = new MediaStream();
    this.remoteStream = remoteStream;
    const audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    document.body?.appendChild(audioEl);
    this.audioEl = audioEl;

    pc.addTransceiver("audio", { direction: "recvonly" });

    return new Promise(async (resolve, reject) => {
      let settled = false;
      let sessionCreated = false;
      let eventChannel = null;
      let updateSent = false;
      let gotAudio = false;

      const isStale = () => this.runId !== runId;

      const done = (err, { cancelled = false } = {}) => {
        if (settled) return;
        settled = true;
        if (this.runId === runId) {
          this.cancelActive = null;
          if (this.timeoutId) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
          }
        }
        if (cancelled) {
          resolve({ cancelled: true });
          return;
        }
        if (err) {
          if (this.runId === runId) this.stop();
          reject(err instanceof Error ? err : new Error(String(err)));
        } else {
          // Keep audio playing briefly so user hears full greeting before closing peer connection
          if (this.runId === runId) {
            if (this.closeTimer) clearTimeout(this.closeTimer);
            this.closeTimer = setTimeout(() => {
              if (this.runId === runId) this.stop();
            }, 3600);
          }
          resolve({ cancelled: false });
        }
      };

      this.cancelActive = () => done(null, { cancelled: true });

      this.timeoutId = setTimeout(() => {
        if (isStale()) return;
        if (gotAudio) done();
        else done(new Error(isEn ? "Voice preview timed out" : "试听连接超时"));
      }, 14000);

      pc.ontrack = ({ track }) => {
        if (isStale()) return;
        if (track.kind === "audio") {
          gotAudio = true;
          remoteStream.addTrack(track);
          audioEl.srcObject = remoteStream;
          audioEl.play().catch(() => {});
        }
      };

      pc.onconnectionstatechange = () => {
        if (isStale() || settled) return;
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          if (gotAudio) done();
          else {
            done(
              new Error(
                isEn
                  ? `Voice preview connection ${pc.connectionState}`
                  : `试听连接中断（${pc.connectionState}）`
              )
            );
          }
        }
      };

      const trySendSessionUpdate = () => {
        if (
          isStale() ||
          settled ||
          updateSent ||
          !sessionCreated ||
          !eventChannel ||
          eventChannel.readyState !== "open"
        ) {
          return;
        }
        updateSent = true;
        onStatus(isEn ? `Connecting ${voiceName}…` : `正在连接 ${voiceName}…`);
        eventChannel.send(
          JSON.stringify({
            event_id: makeEventId(),
            type: "session.update",
            session: {
              modalities: ["text", "audio"],
              voice: voiceName,
              audio: { output: { voice: voiceName } },
              instructions: isEn
                ? "You are doing a brief voice preview. Say a short, warm English greeting under 12 words."
                : "你正在进行声音试听，请只用自然中文简短打个招呼，不超过15个字。",
              turn_detection: { type: "server_vad" },
              enable_search: false
            }
          })
        );
      };

      const bindDc = (ch) => {
        if (!ch) return;
        this.channels.add(ch);
        ch.onopen = () => {
          if (isStale() || settled) return;
          if (!eventChannel) eventChannel = ch;
          trySendSessionUpdate();
        };
        ch.onmessage = ({ data }) => {
          if (isStale() || settled) return;
          let evt;
          try {
            evt = JSON.parse(data);
          } catch (_) {
            return;
          }
          if (!evt || !evt.type) return;
          if (evt.type === "session.created") {
            sessionCreated = true;
            eventChannel = ch;
            trySendSessionUpdate();
          } else if (evt.type === "session.updated" && ch.readyState === "open") {
            onStatus(isEn ? `Playing ${voiceName}…` : `正在播放 ${voiceName}…`);
            ch.send(
              JSON.stringify({
                event_id: makeEventId(),
                type: "response.create",
                response: {
                  modalities: ["text", "audio"],
                  instructions: isEn
                    ? "Say a brief, natural English greeting introducing yourself as CapyPilot in under 12 words."
                    : "请用自然亲切的中文简短打个招呼，说你是 CapyPilot，不超过15个字。"
                }
              })
            );
          } else if (evt.type === "response.done") {
            done();
          } else if (evt.type === "error") {
            done(new Error(evt.error?.message || evt.error?.code || "Preview error"));
          }
        };
        ch.onerror = () => {
          if (isStale() || settled) return;
          if (ch === eventChannel) {
            if (gotAudio) done();
            else done(new Error(isEn ? "Voice preview channel error" : "试听数据通道异常"));
          }
        };
        ch.onclose = () => {
          this.channels.delete(ch);
          if (isStale() || settled) return;
          if (ch === eventChannel) {
            if (gotAudio) done();
            else done(new Error(isEn ? "Voice preview connection closed" : "试听连接已关闭"));
          }
        };
        if (ch.readyState === "open") {
          ch.onopen();
        }
      };

      pc.ondatachannel = ({ channel }) => {
        if (isStale()) return;
        bindDc(channel);
      };
      bindDc(pc.createDataChannel("oai-events"));

      try {
        onStatus(isEn ? `Connecting ${voiceName}…` : `正在连接 ${voiceName}…`);
        const offer = await pc.createOffer();
        if (isStale()) return;
        await pc.setLocalDescription(offer);
        if (isStale()) return;
        await waitForIceComplete(pc, this.abortController.signal, 9000);
        if (isStale()) return;
        const resp = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey.trim()}`,
            "Content-Type": "application/sdp"
          },
          body: pc.localDescription.sdp,
          signal: this.abortController.signal
        });
        const text = await resp.text();
        if (isStale()) return;
        if (!resp.ok) {
          throw new Error(parseSdpErrorText(text, resp.status, lang));
        }
        const answer = normalizeSdp(text);
        if (!answer.startsWith("v=")) {
          throw new Error(parseSdpErrorText(text, resp.status, lang));
        }
        if (isStale()) return;
        await pc.setRemoteDescription({ type: "answer", sdp: answer });
      } catch (err) {
        if (isStale()) return;
        done(err);
      }
    });
  }
}
