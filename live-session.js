// live-session.js - True Real-Time Bidirectional Voice Stream Engine (Gemini Live API)
// Connects over WSS BidiGenerateContent (v1beta, model: gemini-live-1) directly to
// generativelanguage.googleapis.com so it passes cleanly through Clash HTTP Proxy & ZeroOmega.
// Features:
// - Continuous 16 kHz mono PCM mic upstream + live volume telemetry
// - Gapless 24 kHz mono PCM streaming playback + instant native barge-in flush on serverContent.interrupted
// - Real-time rolling captions for both user speech & model speech
// - Live browser tool execution (get_page_state, navigate_to, browser_action, capture_screen)

import { downsampleBuffer, uint8ToBase64 } from "./voice-controller.js";
import { formatSnapshotForPrompt } from "./agent-engine.js";

export const LIVE_VOICES = [
  { id: "Fola", label: "Fola（Live 默认 · 自然亲切）" },
  { id: "Kore", label: "Kore（清澈自然女声）" },
  { id: "Aoede", label: "Aoede（温柔知性女声）" },
  { id: "Leda", label: "Leda（轻快年轻女声）" },
  { id: "Zephyr", label: "Zephyr（明亮活泼女声）" },
  { id: "Puck", label: "Puck（阳光自然男声）" },
  { id: "Fenrir", label: "Fenrir（沉稳磁性男声）" }
];

const LIVE_SYSTEM_INSTRUCTION_ZH = `你是 CapyPilot，正通过实时双向语音流和用户边聊边操作 Edge/Chrome 网页。

交流风格与操作能力：
1. 默认用自然、简洁、口语化的中文回复，像贴心朋友一样，每次说话控制在 1~2 句以内，不要念长篇大论或代码编号。
2. 当用户让你打开网页、找入口、筛选分类、看收藏夹视频、或总结页面内容时，立刻调用工具去操作，并简短口头播报关键动作（例如“好，我帮你点进收藏夹看看”）。
3. 每次操作前如果还不了解当前页面元素编号，先调用 get_page_state（支持穿透 [IFRAME] 子帧与下拉框）；执行 browser_action 或 navigate_to 后，工具返回里已包含最新页面快照，可直接继续下一步。
4. 当用户开启自动看屏时，页面切换或滚动后系统会自动静默推给你最新实时画面，你可以直接结合看到的画面回答问题；如果要点击画面里某个不在 DOM 列表中的图标/Canvas/播放器按钮，直接调用 browser_action 的 action_type="click_xy" 并给出视口归一化坐标 x、y（0~1000）。
5. 看到 <select> 下拉框（带 options）时，优先用 browser_action 的 action_type="select_option" 一步选定。
6. 遇到需要登录、验证码、或有多个选项不确定用户要哪个时，直接开口问用户。如果用户中途插话让你停或换目标，立刻服从。`;

const LIVE_SYSTEM_INSTRUCTION_EN = `You are CapyPilot, a real-time voice AI browser agent helping the user control Edge/Chrome tabs live.

Style & Capabilities:
1. Reply naturally and concisely in English (or match the language the user speaks), keeping spoken replies to 1-2 short sentences without reading raw element IDs aloud.
2. When asked to open sites, find links, filter lists, play saved videos, or summarize a page, call tools immediately and briefly narrate key actions.
3. Call get_page_state before acting if you don't know the page's element IDs (supports [IFRAME] elements and <select> options). After navigate_to or browser_action, the updated snapshot is returned automatically.
4. When Auto-Vision is active, fresh screen frames arrive silently whenever the page changes or scrolls. If a target icon/Canvas/player button isn't in the DOM list, use browser_action with action_type="click_xy" and normalized 0-1000 viewport coordinates (x, y).
5. Prefer select_option for <select> dropdowns.
6. If login, CAPTCHA, or an ambiguous choice is required, ask the user briefly. Obey mid-sentence interruptions immediately.`;

export function getLiveSystemInstruction(lang = "zh") {
  return lang === "en" ? LIVE_SYSTEM_INSTRUCTION_EN : LIVE_SYSTEM_INSTRUCTION_ZH;
}

const LIVE_SYSTEM_INSTRUCTION = LIVE_SYSTEM_INSTRUCTION_ZH;

export const LIVE_TOOL_DECLARATIONS = [
  {
    name: "get_page_state",
    description: "获取当前活动浏览器标签页的网址、标题、正文摘要、视频状态、可交互元素编号列表（含 [IFRAME] 子帧与下拉框选项）以及该网站的历史成功经验。",
    parameters: {
      type: "OBJECT",
      properties: {}
    }
  },
  {
    name: "navigate_to",
    description: "将当前浏览器标签页直接跳转到指定网址（如 https://www.bilibili.com 或 https://www.youtube.com ），并返回新页面快照。",
    parameters: {
      type: "OBJECT",
      properties: {
        url: {
          type: "STRING",
          description: "完整网址，必须以 http:// 或 https:// 开头"
        }
      },
      required: ["url"]
    }
  },
  {
    name: "browser_action",
    description: "在当前网页执行单个操作，并返回执行结果及更新后的页面元素快照。",
    parameters: {
      type: "OBJECT",
      properties: {
        action_type: {
          type: "STRING",
          enum: ["click", "click_xy", "hover", "type", "select_option", "scroll", "press_key", "wait"],
          description: "动作类型：click按编号点击、click_xy按画面归一化坐标(0~1000)点击、hover悬停展开菜单、type输入文字、select_option选择下拉框选项、scroll滚动、press_key按键、wait短等待"
        },
        element_id: {
          type: "INTEGER",
          description: "click/hover/type/select_option 必填，对应元素列表中的数字编号（含 [IFRAME] 元素）"
        },
        x: {
          type: "INTEGER",
          description: "仅用于 click_xy：目标在当前视口的归一化横坐标（0=最左，1000=最右）"
        },
        y: {
          type: "INTEGER",
          description: "仅用于 click_xy：目标在当前视口的归一化纵坐标（0=最顶，1000=最底）"
        },
        value: {
          type: "STRING",
          description: "type填输入文本；select_option填下拉框目标选项文字；scroll填down/up/top/bottom；press_key填Enter/Escape/Space/f"
        },
        submit: {
          type: "BOOLEAN",
          description: "仅用于 type：输入后是否立即回车提交"
        },
        reason: {
          type: "STRING",
          description: "给用户看的简短中文动作说明"
        }
      },
      required: ["action_type", "reason"]
    }
  },
  {
    name: "capture_screen",
    description: "主动截取当前浏览器可见画面并作为实时视觉帧查看，用于确认复杂图标、布局或视频封面。",
    parameters: {
      type: "OBJECT",
      properties: {
        reason: {
          type: "STRING",
          description: "为什么要看屏幕截图"
        }
      }
    }
  }
];

export function float32ToInt16Pcm(float32Samples) {
  const bytes = new Uint8Array(float32Samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < float32Samples.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

export function base64ToUint8(b64) {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// Decodes 24 kHz 16-bit LE mono PCM base64 into Float32Array.
// Per Gemini Live API best practices, discards empty or <= 4-byte all-zero leading chunks.
export function pcm24kBase64ToFloat32(base64) {
  if (!base64) return null;
  const bytes = base64ToUint8(base64);
  if (bytes.length < 2) return null;
  if (bytes.length <= 4) {
    let allZero = true;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) return null;
  }
  const sampleCount = Math.floor(bytes.length / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

export function buildLiveSetupMessage({
  model = "gemini-live-1",
  voiceName = "Fola",
  systemInstruction = LIVE_SYSTEM_INSTRUCTION,
  tools = [{ functionDeclarations: LIVE_TOOL_DECLARATIONS }],
  enableInputTranscription = true
} = {}) {
  const cleanModel = model.startsWith("models/") ? model : `models/${model}`;
  const generationConfig = {
    responseModalities: ["AUDIO"]
  };
  if (voiceName && String(voiceName).trim()) {
    generationConfig.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: String(voiceName).trim()
        }
      }
    };
  }

  const setup = {
    model: cleanModel,
    generationConfig,
    systemInstruction: {
      parts: [{ text: systemInstruction }]
    },
    outputAudioTranscription: {}
  };
  if (enableInputTranscription) {
    setup.inputAudioTranscription = {};
  }
  if (Array.isArray(tools) && tools.length > 0) {
    setup.tools = tools;
  }

  return { setup };
}

export async function parseWsData(raw) {
  if (typeof raw === "string") return JSON.parse(raw);
  if (raw && typeof raw.text === "function") {
    return JSON.parse(await raw.text());
  }
  if (raw instanceof ArrayBuffer) {
    return JSON.parse(new TextDecoder("utf-8").decode(raw));
  }
  throw new Error("无法解析 WebSocket 消息格式");
}

export class GeminiLiveSession {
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

    this.ws = null;
    this.connected = false;
    this.setupReady = false;
    this.muted = false;
    this.autoVision = true;
    this.safeMode = true;
    this.currentTabId = null;

    // Event-driven Auto-Vision throttling & frame deduplication
    this.lastAutoFrameAt = 0;
    this.lastFrameSig = "";
    this.autoVisionTimer = null;
    this.inFlightFrame = false;

    // Audio capture (16 kHz upstream)
    this.micStream = null;
    this.captureCtx = null;
    this.sourceNode = null;
    this.processorNode = null;
    this.keepaliveTimer = null;
    this.lastSentAudioAt = 0;

    // Audio playback (24 kHz downstream)
    this.playCtx = null;
    this.nextPlayTime = 0;
    this.activeSources = new Set();

    // Pending confirmation gate for safe mode
    this.pendingConfirmation = null;

    // Rolling transcript accumulators
    this.userCaptionBuf = "";
    this.modelCaptionBuf = "";
    this.sessionSteps = [];
    this.firstUrl = "";
    this.lastUrl = "";
  }

  get isActive() {
    return Boolean(this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING));
  }

  emit(type, payload = {}) {
    this.onEvent({ type, ...payload });
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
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
      this.bridge.setLiveWatch?.(this.autoVision)?.catch?.(() => {});
      if (this.autoVision && pushImmediately) {
        this.pushScreenFrame("已开启自动看屏", { auto: false, dedupe: false }).catch(() => {});
      }
    }
  }

  notifyPageChanged(reason = "页面变化") {
    if (!this.setupReady || !this.autoVision) return;
    if (this.autoVisionTimer) clearTimeout(this.autoVisionTimer);

    const elapsed = Date.now() - this.lastAutoFrameAt;
    const minCooldownMs = 2600;
    const delayMs = elapsed >= minCooldownMs ? 420 : Math.max(420, minCooldownMs - elapsed);

    this.autoVisionTimer = setTimeout(() => {
      this.autoVisionTimer = null;
      this.pushScreenFrame(reason, { auto: true, dedupe: true }).catch(() => {});
    }, delayMs);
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

  async start(config) {
    if (this.isActive) return;
    if (!config || !config.apiKey || !config.apiKey.trim()) {
      throw new Error("请先在设置中填写 Gemini API Key。");
    }
    if (config.provider === "openai") {
      throw new Error("实时语音流（Gemini Live）仅支持 Google Gemini 服务商，请在设置里切回 Gemini。");
    }

    this.safeMode = config.safeMode !== false;
    this.autoVision = config.liveAutoVision !== false;
    this.muted = false;
    this.setupReady = false;
    this.lastAutoFrameAt = 0;
    this.lastFrameSig = "";
    this.userCaptionBuf = "";
    this.modelCaptionBuf = "";
    this.sessionSteps = [];
    this.firstUrl = "";
    this.lastUrl = "";

    this.emit("auto_vision_changed", { enabled: this.autoVision });
    this.emit("live_state", { state: "connecting", message: "正在建立实时语音流连接…" });

    // 1. Acquire microphone first so user grants permission before opening WS
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (err) {
      const name = (err && err.name) || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        this.onNeedPermission();
        this.emit("live_state", { state: "idle", message: "请先在授权页点击允许麦克风" });
        throw new Error("请在新打开的授权页点击「允许麦克风」，授权后再次点击「实时语音通话」。");
      }
      this.emit("live_state", { state: "idle", message: "麦克风打开失败" });
      throw new Error(`无法打开麦克风: ${(err && err.message) || name}`);
    }

    // 2. Prepare 24 kHz playback AudioContext (must be created/resumed from user gesture)
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.playCtx = new AudioCtx({ sampleRate: 24000 });
    if (this.playCtx.state === "suspended") {
      await this.playCtx.resume();
    }
    this.nextPlayTime = 0;

    // 3. Connect BidiGenerateContent WebSocket (v1beta, gemini-live-1)
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
      config.apiKey.trim()
    )}`;

    await new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const connectTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.stop("连接实时语音超时，请检查代理是否畅通");
          reject(new Error("连接 Gemini Live 超时（15s），请确认代理节点支持 WebSocket。"));
        }
      }, 15000);

      ws.onopen = () => {
        const setupMsg = buildLiveSetupMessage({
          model: "gemini-live-1",
          voiceName: config.liveVoice || "Fola",
          systemInstruction: getLiveSystemInstruction(config.resolvedLang || "zh")
        });
        ws.send(JSON.stringify(setupMsg));
      };

      ws.onmessage = async (event) => {
        try {
          const msg = await parseWsData(event.data);
          if (msg.setupComplete) {
            if (!settled) {
              settled = true;
              clearTimeout(connectTimer);
              this.connected = true;
              this.setupReady = true;
              await this.startMicStreaming();
              this.emit("live_state", {
                state: "live",
                message: `实时语音流已接通（${config.liveVoice || "Fola"}）· 直接说话即可`
              });
              if (this.autoVision) {
                this.bridge.setLiveWatch?.(true)?.catch?.(() => {});
                this.autoVisionTimer = setTimeout(() => {
                  this.autoVisionTimer = null;
                  this.pushScreenFrame("初始页面画面", { auto: true, dedupe: false }).catch(() => {});
                }, 350);
              }
              resolve();
            }
            return;
          }
          await this.handleServerMessage(msg);
        } catch (err) {
          console.warn("[CapyPilot Live] message error:", err);
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(connectTimer);
          this.stop();
          reject(new Error("WebSocket 连接失败，请确认 Clash 正在运行且放行了 generativelanguage.googleapis.com。"));
        }
      };

      ws.onclose = (ev) => {
        const reason = ev.reason ? ` (${ev.code}: ${ev.reason})` : ` (code ${ev.code})`;
        if (!settled) {
          settled = true;
          clearTimeout(connectTimer);
          this.cleanupMedia();
          this.ws = null;
          this.connected = false;
          this.setupReady = false;
          reject(new Error(`实时语音连接已断开${reason}`));
          return;
        }
        if (this.ws === ws) {
          this.stop(`实时语音已断开${ev.code === 1000 ? "" : reason}`);
        }
      };
    });
  }

  async startMicStreaming() {
    if (!this.micStream) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.captureCtx = new AudioCtx();
    if (this.captureCtx.state === "suspended") {
      await this.captureCtx.resume();
    }
    const inputRate = this.captureCtx.sampleRate || 48000;
    this.sourceNode = this.captureCtx.createMediaStreamSource(this.micStream);
    // 4096 samples @ 48kHz ≈ 85ms real-time streaming chunk
    this.processorNode = this.captureCtx.createScriptProcessor(4096, 1, 1);

    this.processorNode.onaudioprocess = (event) => {
      if (!this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const input = event.inputBuffer.getChannelData(0);

      if (this.muted) {
        this.emit("level", { level: 0 });
        return;
      }

      let sumSq = 0;
      for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
      const rms = Math.sqrt(sumSq / input.length);
      this.emit("level", { level: Math.min(1, rms / 0.12) });

      const pcm16kFloat = downsampleBuffer(input, inputRate, 16000);
      const pcmBytes = float32ToInt16Pcm(pcm16kFloat);
      const b64 = uint8ToBase64(pcmBytes);

      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: b64,
              mimeType: "audio/pcm;rate=16000"
            }
          }
        })
      );
      this.lastSentAudioAt = Date.now();
    };

    const silentGain = this.captureCtx.createGain();
    silentGain.gain.value = 0;
    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(silentGain);
    silentGain.connect(this.captureCtx.destination);

    // Keepalive silence packet when muted so BidiGenerateContent 120s idle timeout doesn't drop the call
    const silentChunkB64 = uint8ToBase64(new Uint8Array(3200)); // 100ms 16kHz silence
    this.keepaliveTimer = setInterval(() => {
      if (this.muted && this.setupReady && this.ws && this.ws.readyState === WebSocket.OPEN) {
        if (Date.now() - this.lastSentAudioAt > 25000) {
          this.ws.send(
            JSON.stringify({
              realtimeInput: {
                audio: { data: silentChunkB64, mimeType: "audio/pcm;rate=16000" }
              }
            })
          );
          this.lastSentAudioAt = Date.now();
        }
      }
    }, 10000);
  }

  sendText(text) {
    const clean = String(text || "").trim();
    if (!clean || !this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.flushPlayback();
    this.ws.send(JSON.stringify({ realtimeInput: { text: clean } }));
    this.emit("caption_user_final", { text: clean });
    return true;
  }

  computeFrameSignature(base64) {
    if (!base64) return "";
    const len = base64.length;
    const mid = Math.floor(len / 2);
    return `${len}:${base64.slice(0, 64)}:${base64.slice(mid, mid + 64)}:${base64.slice(-64)}`;
  }

  async pushScreenFrame(note = "用户推送了一张当前屏幕画面", { auto = false, dedupe = false } = {}) {
    if (!this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (this.inFlightFrame) return false;
    this.inFlightFrame = true;
    try {
      const shot = await this.bridge.captureScreenshot();
      if (!shot || !shot.ok || !shot.base64) return false;
      const sig = this.computeFrameSignature(shot.base64);
      if (dedupe && sig && sig === this.lastFrameSig) {
        return false;
      }
      this.lastFrameSig = sig;
      this.lastAutoFrameAt = Date.now();
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            video: {
              data: shot.base64,
              mimeType: shot.mimeType || "image/jpeg"
            }
          }
        })
      );
      this.emit("live_vision", { reason: note, auto: Boolean(auto) });
      return true;
    } finally {
      this.inFlightFrame = false;
    }
  }

  enqueuePcm24k(base64) {
    const samples = pcm24kBase64ToFloat32(base64);
    if (!samples || !this.playCtx) return;

    if (this.playCtx.state === "suspended") {
      this.playCtx.resume().catch(() => {});
    }

    const buffer = this.playCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const src = this.playCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.playCtx.destination);

    const now = this.playCtx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextPlayTime);
    this.nextPlayTime = startAt + buffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };
    src.start(startAt);
  }

  flushPlayback() {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch (_) {}
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;
  }

  async handleServerMessage(msg) {
    if (msg.goAway) {
      this.emit("live_log", {
        level: "warn",
        title: "⏳ 实时连接即将刷新",
        detail: "服务器提示即将到期，如需继续请重新点击开启实时语音。"
      });
    }

    if (msg.serverContent) {
      const sc = msg.serverContent;

      // Native server-side barge-in: immediately flush queued playback audio!
      if (sc.interrupted) {
        this.flushPlayback();
        if (this.modelCaptionBuf.trim()) {
          this.emit("caption_model_final", { text: `${this.modelCaptionBuf.trim()}（已被打断）` });
          this.modelCaptionBuf = "";
        }
        this.emit("live_interrupted");
      }

      if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData && part.inlineData.data) {
            this.enqueuePcm24k(part.inlineData.data);
          }
        }
      }

      if (sc.inputTranscription && sc.inputTranscription.text) {
        this.userCaptionBuf += sc.inputTranscription.text;
        this.emit("caption_user_live", { text: this.userCaptionBuf });
      }

      if (sc.outputTranscription && sc.outputTranscription.text) {
        // Flush user caption bubble when model starts replying
        if (this.userCaptionBuf.trim()) {
          this.emit("caption_user_final", { text: this.userCaptionBuf.trim() });
          this.userCaptionBuf = "";
        }
        this.modelCaptionBuf += sc.outputTranscription.text;
        this.emit("caption_model_live", { text: this.modelCaptionBuf });
      }

      if (sc.turnComplete) {
        if (this.userCaptionBuf.trim()) {
          this.emit("caption_user_final", { text: this.userCaptionBuf.trim() });
          this.userCaptionBuf = "";
        }
        if (this.modelCaptionBuf.trim()) {
          this.emit("caption_model_final", { text: this.modelCaptionBuf.trim() });
          this.modelCaptionBuf = "";
        }
      }
    }

    if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
      await this.handleToolCalls(msg.toolCall.functionCalls);
    }
  }

  async getCompactStateText() {
    const snapRes = await this.bridge.getSnapshot(this.currentTabId);
    if (!snapRes || !snapRes.ok) {
      return { error: (snapRes && snapRes.error) || "无法读取当前页面" };
    }
    this.currentTabId = snapRes.tabId || this.currentTabId;
    const snap = snapRes.snapshot;
    if (snap && snap.url && !snap.nonScriptable) {
      if (!this.firstUrl) this.firstUrl = snap.url;
      this.lastUrl = snap.url;
    }

    let hintsText = "";
    if (this.memoryStore && snap && snap.url && !snap.nonScriptable) {
      const hints = await this.memoryStore.getHintsForUrl(snap.url).catch(() => []);
      if (hints.length > 0) {
        hintsText =
          "\n【该网站历史成功经验】\n" +
          hints.map((h) => `- ${h.goal}: ${h.path}`).join("\n");
      }
    }
    return {
      page_state: formatSnapshotForPrompt(snap).slice(0, 6000) + hintsText
    };
  }

  async handleToolCalls(functionCalls) {
    const functionResponses = [];

    for (const fc of functionCalls) {
      const name = fc.name;
      const args = fc.args || {};
      let resultPayload = {};

      try {
        if (name === "get_page_state") {
          this.emit("live_tool", { title: "👀 读取当前网页结构", detail: "获取可交互元素与摘要" });
          resultPayload = await this.getCompactStateText();
        } else if (name === "navigate_to") {
          const url = String(args.url || "").trim();
          this.emit("live_tool", { title: "🌐 打开网页", detail: url });
          const navRes = await this.bridge.navigate(url);
          if (!navRes || !navRes.ok) {
            resultPayload = { ok: false, error: (navRes && navRes.error) || "跳转失败" };
          } else {
            this.currentTabId = (navRes.tab && navRes.tab.id) || this.currentTabId;
            const state = await this.getCompactStateText();
            this.sessionSteps.push({ type: "navigate", value: url });
            resultPayload = { ok: true, summary: `已跳转到 ${url}`, ...state };
            if (this.autoVision) {
              this.notifyPageChanged("跳转后页面");
            }
          }
        } else if (name === "capture_screen") {
          const reason = args.reason || "查看实时画面";
          const pushed = await this.pushScreenFrame(reason, { auto: false, dedupe: false });
          resultPayload = pushed
            ? { ok: true, summary: "已将当前浏览器可见画面作为实时视频帧发送给你，请直接根据画面判断。" }
            : { ok: false, error: "当前页面无法截图" };
        } else if (name === "browser_action") {
          const action = {
            type: args.action_type,
            element_id: args.element_id,
            x: args.x,
            y: args.y,
            value: args.value,
            submit: Boolean(args.submit),
            reason: args.reason || args.action_type
          };
          const detailSuffix =
            action.type === "click_xy"
              ? ` (${action.x},${action.y})`
              : action.element_id
                ? ` [${action.element_id}]`
                : "";
          this.emit("live_tool", { title: `⚡ ${action.reason}`, detail: `${action.type}${detailSuffix}` });

          let bgRes = await this.bridge.executeAction(this.currentTabId, action, this.safeMode);
          let execRes = bgRes && bgRes.ok ? bgRes.result : { executed: false, error: (bgRes && bgRes.error) || "执行失败" };

          if (execRes && execRes.requiresConfirmation) {
            const approved = await this.waitForUserConfirmation(action, execRes.targetLabel);
            if (!approved) {
              execRes = { executed: false, error: `用户取消了敏感操作「${execRes.targetLabel}」` };
            } else {
              bgRes = await this.bridge.executeAction(this.currentTabId, { ...action, confirmed: true }, this.safeMode);
              execRes = bgRes && bgRes.ok ? bgRes.result : { executed: false, error: "确认后执行失败" };
            }
          }

          if (execRes && execRes.newTabId) this.currentTabId = execRes.newTabId;
          if (execRes && execRes.executed) {
            this.sessionSteps.push({
              type: action.type,
              target: execRes.targetLabel || action.reason,
              value: action.value || ""
            });
          }

          const state = await this.getCompactStateText();
          if (this.autoVision && execRes && execRes.executed && (execRes.urlChanged || execRes.domChanged)) {
            this.notifyPageChanged("操作后页面更新");
          }
          resultPayload = {
            ok: Boolean(execRes && execRes.executed),
            summary: execRes?.summary || execRes?.error || "完成",
            urlChanged: Boolean(execRes?.urlChanged),
            switchedToNewTab: Boolean(execRes?.switchedToNewTab),
            ...state
          };
        } else {
          resultPayload = { error: `未知工具: ${name}` };
        }
      } catch (err) {
        resultPayload = { error: err && err.message ? err.message : String(err) };
      }

      functionResponses.push({
        id: fc.id,
        name,
        response: resultPayload
      });
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          toolResponse: {
            functionResponses
          }
        })
      );
    }
  }

  cleanupMedia() {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    if (this.autoVisionTimer) {
      clearTimeout(this.autoVisionTimer);
      this.autoVisionTimer = null;
    }
    this.flushPlayback();
    if (this.processorNode) {
      try {
        this.processorNode.disconnect();
      } catch (_) {}
      this.processorNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch (_) {}
      this.sourceNode = null;
    }
    if (this.captureCtx) {
      try {
        this.captureCtx.close();
      } catch (_) {}
      this.captureCtx = null;
    }
    if (this.playCtx) {
      try {
        this.playCtx.close();
      } catch (_) {}
      this.playCtx = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  stop(message = "已挂断实时语音流") {
    if (this.pendingConfirmation) {
      const resolve = this.pendingConfirmation.resolve;
      this.pendingConfirmation = null;
      resolve(false);
    }
    this.cleanupMedia();
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      try {
        oldWs.close(1000, "User stopped");
      } catch (_) {}
    }
    this.connected = false;
    this.setupReady = false;
    this.lastFrameSig = "";
    this.bridge.setLiveWatch?.(false)?.catch?.(() => {});
    this.bridge.clearOverlay?.().catch?.(() => {});
    this.emit("level", { level: 0 });
    this.emit("live_state", { state: "idle", message });
  }
}

// Lightweight 1-turn Gemini Live voice auditioner so users hear the exact Live voice (including Fola)
export class LiveVoicePreviewer {
  constructor() {
    this.ws = null;
    this.playCtx = null;
    this.nextPlayTime = 0;
    this.activeSources = new Set();
    this.timeoutId = null;
  }

  stop() {
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch (_) {}
    }
    this.activeSources.clear();
    this.nextPlayTime = 0;

    if (this.playCtx) {
      try {
        this.playCtx.close();
      } catch (_) {}
      this.playCtx = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close(1000, "Preview stopped");
      } catch (_) {}
    }
  }

  enqueuePcm24k(base64) {
    const samples = pcm24kBase64ToFloat32(base64);
    if (!samples || !this.playCtx) return;
    if (this.playCtx.state === "suspended") {
      this.playCtx.resume().catch(() => {});
    }
    const buffer = this.playCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);
    const src = this.playCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.playCtx.destination);
    const startAt = Math.max(this.playCtx.currentTime + 0.015, this.nextPlayTime);
    this.nextPlayTime = startAt + buffer.duration;
    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
    };
    src.start(startAt);
  }

  async preview({ apiKey, voiceName = "Fola", onStatus = () => {} }) {
    this.stop();
    if (!apiKey || !apiKey.trim()) {
      throw new Error("请先填写 Gemini API Key");
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.playCtx = new AudioCtx({ sampleRate: 24000 });
    if (this.playCtx.state === "suspended") {
      await this.playCtx.resume();
    }
    this.nextPlayTime = 0;

    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
      apiKey.trim()
    )}`;

    return new Promise((resolve, reject) => {
      let settled = false;
      let gotAudio = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      this.timeoutId = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.stop();
          if (gotAudio) resolve();
          else reject(new Error("试听连接超时"));
        }
      }, 12000);

      ws.onopen = () => {
        onStatus(`正在连接 ${voiceName}…`);
        const setupMsg = buildLiveSetupMessage({
          model: "gemini-live-1",
          voiceName,
          systemInstruction: "你正在进行声音试听，请只用自然中文简短打个招呼，不超过15个字。",
          tools: [],
          enableInputTranscription: false
        });
        ws.send(JSON.stringify(setupMsg));
      };

      ws.onmessage = async (event) => {
        try {
          const msg = await parseWsData(event.data);
          if (msg.setupComplete) {
            onStatus(`正在播放 ${voiceName}…`);
            ws.send(
              JSON.stringify({
                clientContent: {
                  turns: [
                    {
                      role: "user",
                      parts: [{ text: "你好，请用自然中文简短打个招呼，不超过15个字。" }]
                    }
                  ],
                  turnComplete: true
                }
              })
            );
            return;
          }
          if (msg.serverContent) {
            const sc = msg.serverContent;
            if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
              for (const part of sc.modelTurn.parts) {
                if (part.inlineData && part.inlineData.data) {
                  gotAudio = true;
                  this.enqueuePcm24k(part.inlineData.data);
                }
              }
            }
            if (sc.turnComplete) {
              try {
                ws.close(1000, "Preview complete");
              } catch (_) {}
              if (this.timeoutId) {
                clearTimeout(this.timeoutId);
                this.timeoutId = null;
              }
              if (!settled) {
                settled = true;
                resolve();
              }
            }
          }
        } catch (_) {}
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          this.stop();
          reject(new Error("试听连接失败，请检查代理与 API Key"));
        }
      };

      ws.onclose = (ev) => {
        if (!settled) {
          settled = true;
          if (this.timeoutId) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
          }
          if (gotAudio) resolve();
          else reject(new Error(`试听断开 (${ev.code}${ev.reason ? `: ${ev.reason}` : ""})`));
        }
      };
    });
  }
}

