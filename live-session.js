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
3. 【优先用编号点击】只要目标是普通按钮、链接、下拉框（包括 [IFRAME] 子帧内的按钮），务必优先用 action_type="click" + element_id，精准度远高于坐标点击！如果刚点开的新页面/子标签/iframe 在画面里已经显示出按钮，但上次快照里还没出现，先调用一次 get_page_state 拿到最新编号再 click。
4. 【视觉与坐标兜底】当用户开启自动看屏时，页面切换或滚动后系统会自动静默推给你最新实时画面；只有当目标确实不在 DOM 列表里（例如 Canvas、图标、播放器按钮）时，才使用 action_type="click_xy" 并给出当前网页视口归一化坐标 x、y（0~1000，不含侧边栏）。
5. 看到 <select> 下拉框（带 options）时，优先用 browser_action 的 action_type="select_option" 一步选定。
6. 遇到需要登录、验证码、或有多个选项不确定用户要哪个时，直接开口问用户。如果用户中途插话让你停或换目标，立刻服从。`;

const LIVE_SYSTEM_INSTRUCTION_EN = `You are CapyPilot, a real-time voice AI browser agent helping the user control Edge/Chrome tabs live.

Style & Capabilities:
1. Reply naturally and concisely in English (or match the language the user speaks), keeping spoken replies to 1-2 short sentences without reading raw element IDs aloud.
2. When asked to open sites, find links, filter lists, play saved videos, or summarize a page, call tools immediately and briefly narrate key actions.
3. [Prefer element_id clicks] Always prefer action_type="click" with element_id for buttons, links, and [IFRAME] controls—it is far more accurate than coordinates. If a newly opened tab/iframe is visible on screen but its buttons were not in the previous snapshot yet, call get_page_state first to get the fresh element IDs.
4. [Auto-Vision & click_xy fallback] When Auto-Vision is active, fresh webpage frames arrive silently on page changes. Only use action_type="click_xy" with normalized 0-1000 webpage viewport coordinates (excluding the Side Panel) when a target icon/Canvas/player button is truly absent from the DOM list.
5. Prefer select_option for <select> dropdowns.
6. If login, CAPTCHA, or an ambiguous choice is required, ask the user briefly. Obey mid-sentence interruptions immediately.`;

export function getLiveSystemInstruction(lang = "zh", { desktopAudio = false } = {}) {
  const base = lang === "en" ? LIVE_SYSTEM_INSTRUCTION_EN : LIVE_SYSTEM_INSTRUCTION_ZH;
  if (!desktopAudio) return base;
  const extra =
    lang === "en"
      ? `\n7. Desktop Audio Monitoring is enabled: you hear both the user's mic and computer/video/meeting audio. Do not interrupt randomly during background playback; respond when the user addresses you or asks you to listen, translate, or summarize what is playing.`
      : `\n7. 当前已开启「桌面音频监听」，你同时能听到用户的麦克风和电脑播放的视频、会议或系统声音。不要因为背景音在播放就随意插话，只有在用户直接问你、或让你听译、总结、点评电脑里的声音时再回复。`;
  return base + extra;
}

const LIVE_SYSTEM_INSTRUCTION = LIVE_SYSTEM_INSTRUCTION_ZH;

const LIVE_TOOL_DECLARATIONS_ZH = [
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

const LIVE_TOOL_DECLARATIONS_EN = [
  {
    name: "get_page_state",
    description: "Read the active browser tab's URL, title, visible page digest, video state, numbered interactive elements (including [IFRAME] elements and dropdown options), and learned site hints.",
    parameters: {
      type: "OBJECT",
      properties: {}
    }
  },
  {
    name: "navigate_to",
    description: "Navigate the active browser tab directly to a URL (e.g. https://www.youtube.com or https://www.bilibili.com) and return the new page snapshot.",
    parameters: {
      type: "OBJECT",
      properties: {
        url: {
          type: "STRING",
          description: "Full URL starting with http:// or https://"
        }
      },
      required: ["url"]
    }
  },
  {
    name: "browser_action",
    description: "Execute a single browser action on the active page and return the result with an updated page snapshot.",
    parameters: {
      type: "OBJECT",
      properties: {
        action_type: {
          type: "STRING",
          enum: ["click", "click_xy", "hover", "type", "select_option", "scroll", "press_key", "wait"],
          description: "Action type: click by element_id, click_xy by normalized viewport coordinates (0-1000), hover to open menus, type text, select_option for dropdowns, scroll, press_key, or wait"
        },
        element_id: {
          type: "INTEGER",
          description: "Required for click/hover/type/select_option: numeric element ID from the page snapshot (including [IFRAME] elements)"
        },
        x: {
          type: "INTEGER",
          description: "For click_xy only: normalized horizontal viewport coordinate (0=left, 1000=right)"
        },
        y: {
          type: "INTEGER",
          description: "For click_xy only: normalized vertical viewport coordinate (0=top, 1000=bottom)"
        },
        value: {
          type: "STRING",
          description: "Text for type; target option label for select_option; down/up/top/bottom for scroll; Enter/Escape/Space/f for press_key"
        },
        submit: {
          type: "BOOLEAN",
          description: "For type only: press Enter immediately after typing"
        },
        reason: {
          type: "STRING",
          description: "Short English label for the user describing this action (e.g. 'Search YouTube', 'Click first video')"
        }
      },
      required: ["action_type", "reason"]
    }
  },
  {
    name: "capture_screen",
    description: "Capture the current visible browser viewport as a live visual frame to inspect icons, layouts, or thumbnails.",
    parameters: {
      type: "OBJECT",
      properties: {
        reason: {
          type: "STRING",
          description: "Short English reason for inspecting the screen"
        }
      }
    }
  }
];

export function getLiveToolDeclarations(lang = "zh") {
  return lang === "en" ? LIVE_TOOL_DECLARATIONS_EN : LIVE_TOOL_DECLARATIONS_ZH;
}

export const LIVE_TOOL_DECLARATIONS = LIVE_TOOL_DECLARATIONS_ZH;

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
  throw new Error("Unsupported WebSocket message format");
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
    this.lang = "zh";
    this.currentTabId = null;

    // Event-driven Auto-Vision throttling & frame deduplication
    this.lastAutoFrameAt = 0;
    this.lastFrameSig = "";
    this.autoVisionTimer = null;
    this.inFlightFrame = false;

    // Audio capture (16 kHz upstream: mic + optional desktop/system audio)
    this.micStream = null;
    this.desktopStream = null;
    this.desktopAudioActive = false;
    this.captureCtx = null;
    this.sourceNode = null;
    this.micGainNode = null;
    this.desktopSourceNode = null;
    this.desktopGainNode = null;
    this.processorNode = null;
    this.keepaliveTimer = null;
    this.lastSentAudioAt = 0;

    // Audio playback (24 kHz downstream) + echo-guard window
    this.playCtx = null;
    this.nextPlayTime = 0;
    this.activeSources = new Set();
    this.modelSpeakingUntilMs = 0;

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
    if (this.micGainNode && this.captureCtx) {
      this.micGainNode.gain.setTargetAtTime(this.muted ? 0 : 1, this.captureCtx.currentTime, 0.015);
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
      this.bridge.setLiveWatch?.(this.autoVision)?.catch?.(() => {});
      if (this.autoVision && pushImmediately) {
        const note = this.lang === "en" ? "Auto-Vision enabled" : "已开启自动看屏";
        this.pushScreenFrame(note, { auto: false, dedupe: false }).catch(() => {});
      }
    }
  }

  notifyPageChanged(reason = "") {
    if (!this.setupReady || !this.autoVision) return;
    if (this.autoVisionTimer) clearTimeout(this.autoVisionTimer);

    const effectiveReason = reason || (this.lang === "en" ? "Page changed" : "页面变化");
    const elapsed = Date.now() - this.lastAutoFrameAt;
    const minCooldownMs = 2600;
    const delayMs = elapsed >= minCooldownMs ? 420 : Math.max(420, minCooldownMs - elapsed);

    this.autoVisionTimer = setTimeout(() => {
      this.autoVisionTimer = null;
      this.pushScreenFrame(effectiveReason, { auto: true, dedupe: true }).catch(() => {});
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
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        },
        systemAudio: "include",
        preferCurrentTab: false
      });

      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        this.emit("desktop_audio_status", { active: false, reason: "no_audio_track" });
        return null;
      }

      // Disable video capture track so we incur near-zero video overhead while keeping system audio alive
      stream.getVideoTracks().forEach((vt) => {
        vt.enabled = false;
      });

      audioTracks[0].onended = () => {
        this.stopDesktopAudioTracks(true);
      };

      return stream;
    } catch (_) {
      this.emit("desktop_audio_status", { active: false, reason: "cancelled" });
      return null;
    }
  }

  async start(config) {
    if (this.isActive) return;
    this.lang = (config && config.resolvedLang) || "zh";
    const isEn = this.lang === "en";

    if (!config || !config.apiKey || !config.apiKey.trim()) {
      throw new Error(isEn ? "Please enter your Gemini API Key in Settings first." : "请先在设置中填写 Gemini API Key。");
    }
    if (config.provider === "openai") {
      throw new Error(
        isEn
          ? "Live Voice (Gemini Live) requires the Google Gemini provider. Please switch back to Gemini in Settings."
          : "实时语音流（Gemini Live）仅支持 Google Gemini 服务商，请在设置里切回 Gemini。"
      );
    }

    this.safeMode = config.safeMode !== false;
    this.autoVision = config.liveAutoVision !== false;
    this.muted = false;
    this.setupReady = false;
    this.desktopAudioActive = false;
    this.modelSpeakingUntilMs = 0;
    this.lastAutoFrameAt = 0;
    this.lastFrameSig = "";
    this.userCaptionBuf = "";
    this.modelCaptionBuf = "";
    this.sessionSteps = [];
    this.firstUrl = "";
    this.lastUrl = "";

    this.emit("auto_vision_changed", { enabled: this.autoVision });
    this.emit("live_state", {
      state: "connecting",
      message: isEn ? "Connecting Live Voice…" : "正在建立实时语音流连接…"
    });

    // 0. If desktop audio monitoring is enabled, request display audio FIRST while user click gesture is fresh
    if (config.liveDesktopAudio) {
      this.desktopStream = await this.acquireDesktopAudioStream();
      if (this.desktopStream) {
        this.desktopAudioActive = true;
        this.emit("desktop_audio_status", { active: true, reason: "started" });
      }
    }

    // 1. Acquire microphone so user can speak and barge-in naturally
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (err) {
      this.stopDesktopAudioTracks(false);
      const name = (err && err.name) || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        this.onNeedPermission();
        this.emit("live_state", {
          state: "idle",
          message: isEn ? "Please allow microphone in the permission tab" : "请先在授权页点击允许麦克风"
        });
        throw new Error(
          isEn
            ? "Please click Allow Microphone in the opened permission tab, then click Live Voice again."
            : "请在新打开的授权页点击「允许麦克风」，授权后再次点击「实时语音通话」。"
        );
      }
      this.emit("live_state", { state: "idle", message: isEn ? "Failed to open microphone" : "麦克风打开失败" });
      throw new Error(
        isEn
          ? `Unable to open microphone: ${(err && err.message) || name}`
          : `无法打开麦克风: ${(err && err.message) || name}`
      );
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
          this.stop(
            isEn ? "Live Voice connection timed out. Check your proxy." : "连接实时语音超时，请检查代理是否畅通"
          );
          reject(
            new Error(
              isEn
                ? "Connecting to Gemini Live timed out (15s). Make sure your proxy supports WebSocket."
                : "连接 Gemini Live 超时（15s），请确认代理节点支持 WebSocket。"
            )
          );
        }
      }, 15000);

      ws.onopen = () => {
        const setupMsg = buildLiveSetupMessage({
          model: "gemini-live-1",
          voiceName: config.liveVoice || "Fola",
          systemInstruction: getLiveSystemInstruction(this.lang, {
            desktopAudio: this.desktopAudioActive
          }),
          tools: [{ functionDeclarations: getLiveToolDeclarations(this.lang) }]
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
                message: isEn
                  ? `Live Voice connected (${config.liveVoice || "Fola"}) · Just start speaking`
                  : `实时语音流已接通（${config.liveVoice || "Fola"}）· 直接说话即可`
              });
              if (this.autoVision) {
                this.bridge.setLiveWatch?.(true)?.catch?.(() => {});
                this.autoVisionTimer = setTimeout(() => {
                  this.autoVisionTimer = null;
                  this.pushScreenFrame(isEn ? "Initial page view" : "初始页面画面", {
                    auto: true,
                    dedupe: false
                  }).catch(() => {});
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
          reject(
            new Error(
              isEn
                ? "WebSocket connection failed. Check your network/proxy allows generativelanguage.googleapis.com."
                : "WebSocket 连接失败，请确认 Clash 正在运行且放行了 generativelanguage.googleapis.com。"
            )
          );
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
          reject(new Error(isEn ? `Live Voice disconnected${reason}` : `实时语音连接已断开${reason}`));
          return;
        }
        if (this.ws === ws) {
          this.stop(
            isEn
              ? `Live Voice disconnected${ev.code === 1000 ? "" : reason}`
              : `实时语音已断开${ev.code === 1000 ? "" : reason}`
          );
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
    // 4096 samples @ 48kHz ≈ 85ms real-time streaming chunk
    this.processorNode = this.captureCtx.createScriptProcessor(4096, 1, 1);

    this.sourceNode = this.captureCtx.createMediaStreamSource(this.micStream);
    this.micGainNode = this.captureCtx.createGain();
    this.micGainNode.gain.value = this.muted ? 0 : 1;
    this.sourceNode.connect(this.micGainNode);
    this.micGainNode.connect(this.processorNode);

    if (this.desktopStream && this.desktopStream.getAudioTracks().length > 0) {
      const audioOnlyStream = new MediaStream(this.desktopStream.getAudioTracks());
      this.desktopSourceNode = this.captureCtx.createMediaStreamSource(audioOnlyStream);
      this.desktopGainNode = this.captureCtx.createGain();
      this.desktopGainNode.gain.value = 0.85;
      this.desktopSourceNode.connect(this.desktopGainNode);
      this.desktopGainNode.connect(this.processorNode);
      this.desktopAudioActive = true;
    }

    this.processorNode.onaudioprocess = (event) => {
      if (!this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

      // Auto echo-ducking: mute desktop audio while CapyPilot is speaking so it never hears & interrupts itself
      if (this.desktopGainNode && this.desktopAudioActive && this.captureCtx) {
        const isModelSpeaking = this.activeSources.size > 0 || Date.now() < this.modelSpeakingUntilMs;
        const targetGain = isModelSpeaking ? 0 : 0.85;
        this.desktopGainNode.gain.setTargetAtTime(targetGain, this.captureCtx.currentTime, 0.02);
      }

      if (this.muted && !this.desktopAudioActive) {
        this.emit("level", { level: 0 });
        return;
      }

      const input = event.inputBuffer.getChannelData(0);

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
    this.processorNode.connect(silentGain);
    silentGain.connect(this.captureCtx.destination);

    // Keepalive silence packet when muted (and no desktop audio) so 120s idle timeout doesn't drop the call
    const silentChunkB64 = uint8ToBase64(new Uint8Array(3200)); // 100ms 16kHz silence
    this.keepaliveTimer = setInterval(() => {
      if (this.muted && !this.desktopAudioActive && this.setupReady && this.ws && this.ws.readyState === WebSocket.OPEN) {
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

  async pushScreenFrame(note = "", { auto = false, dedupe = false } = {}) {
    if (!this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (this.inFlightFrame) return false;
    const effectiveNote = note || (this.lang === "en" ? "Screen frame sent" : "用户推送了一张当前屏幕画面");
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
      this.emit("live_vision", { reason: effectiveNote, auto: Boolean(auto) });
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

    // Extend echo-guard window (+380ms tail for OS loopback latency)
    const remainingMs = Math.max(0, (this.nextPlayTime - now) * 1000);
    this.modelSpeakingUntilMs = Math.max(this.modelSpeakingUntilMs, Date.now() + remainingMs + 380);
    if (this.desktopGainNode && this.desktopAudioActive && this.captureCtx) {
      this.desktopGainNode.gain.setTargetAtTime(0, this.captureCtx.currentTime, 0.01);
    }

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
    this.modelSpeakingUntilMs = 0;
  }

  async handleServerMessage(msg) {
    const isEn = this.lang === "en";
    if (msg.goAway) {
      this.emit("live_log", {
        level: "warn",
        title: isEn ? "Live connection expiring soon" : "⏳ 实时连接即将刷新",
        detail: isEn
          ? "The server is refreshing this session. Click Live Voice again to continue."
          : "服务器提示即将到期，如需继续请重新点击开启实时语音。"
      });
    }

    if (msg.serverContent) {
      const sc = msg.serverContent;

      // Native server-side barge-in: immediately flush queued playback audio!
      if (sc.interrupted) {
        this.flushPlayback();
        if (this.modelCaptionBuf.trim()) {
          this.emit("caption_model_final", {
            text: isEn ? `${this.modelCaptionBuf.trim()} (interrupted)` : `${this.modelCaptionBuf.trim()}（已被打断）`
          });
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
    const isEn = this.lang === "en";
    const snapRes = await this.bridge.getSnapshot(this.currentTabId);
    if (!snapRes || !snapRes.ok) {
      return { error: (snapRes && snapRes.error) || (isEn ? "Unable to read the active page" : "无法读取当前页面") };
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
          (isEn ? "\n[Learned Site Hints]\n" : "\n【该网站历史成功经验】\n") +
          hints.map((h) => `- ${h.goal}: ${h.path}`).join("\n");
      }
    }
    return {
      page_state: formatSnapshotForPrompt(snap, this.lang).slice(0, 6000) + hintsText
    };
  }

  async handleToolCalls(functionCalls) {
    const isEn = this.lang === "en";
    const functionResponses = [];

    for (const fc of functionCalls) {
      const name = fc.name;
      const args = fc.args || {};
      let resultPayload = {};

      try {
        if (name === "get_page_state") {
          this.emit("live_tool", {
            title: isEn ? "Reading page structure" : "👀 读取当前网页结构",
            detail: isEn ? "Extracting elements & digest" : "获取可交互元素与摘要"
          });
          resultPayload = await this.getCompactStateText();
        } else if (name === "navigate_to") {
          const url = String(args.url || "").trim();
          this.emit("live_tool", {
            title: isEn ? "Open URL" : "🌐 打开网页",
            detail: url
          });
          const navRes = await this.bridge.navigate(url);
          if (!navRes || !navRes.ok) {
            resultPayload = {
              ok: false,
              error: (navRes && navRes.error) || (isEn ? "Navigation failed" : "跳转失败")
            };
          } else {
            this.currentTabId = (navRes.tab && navRes.tab.id) || this.currentTabId;
            const state = await this.getCompactStateText();
            this.sessionSteps.push({ type: "navigate", value: url });
            resultPayload = {
              ok: true,
              summary: isEn ? `Navigated to ${url}` : `已跳转到 ${url}`,
              ...state
            };
            if (this.autoVision) {
              this.notifyPageChanged(isEn ? "Navigated page" : "跳转后页面");
            }
          }
        } else if (name === "capture_screen") {
          const reason = args.reason || (isEn ? "Inspecting screen" : "查看实时画面");
          const pushed = await this.pushScreenFrame(reason, { auto: false, dedupe: false });
          resultPayload = pushed
            ? {
                ok: true,
                summary: isEn
                  ? "Sent the visible browser screen as a live video frame. Inspect it directly."
                  : "已将当前浏览器可见画面作为实时视频帧发送给你，请直接根据画面判断。"
              }
            : { ok: false, error: isEn ? "Unable to capture this page" : "当前页面无法截图" };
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
          let execRes =
            bgRes && bgRes.ok
              ? bgRes.result
              : { executed: false, error: (bgRes && bgRes.error) || (isEn ? "Action failed" : "执行失败") };

          if (execRes && execRes.requiresConfirmation) {
            const approved = await this.waitForUserConfirmation(action, execRes.targetLabel);
            if (!approved) {
              execRes = {
                executed: false,
                error: isEn
                  ? `User cancelled sensitive action "${execRes.targetLabel}"`
                  : `用户取消了敏感操作「${execRes.targetLabel}」`
              };
            } else {
              bgRes = await this.bridge.executeAction(this.currentTabId, { ...action, confirmed: true }, this.safeMode);
              execRes =
                bgRes && bgRes.ok
                  ? bgRes.result
                  : { executed: false, error: isEn ? "Action failed after confirmation" : "确认后执行失败" };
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
            this.notifyPageChanged(isEn ? "Page updated after action" : "操作后页面更新");
          }
          resultPayload = {
            ok: Boolean(execRes && execRes.executed),
            summary: execRes?.summary || execRes?.error || (isEn ? "Done" : "完成"),
            urlChanged: Boolean(execRes?.urlChanged),
            switchedToNewTab: Boolean(execRes?.switchedToNewTab),
            ...state
          };
        } else {
          resultPayload = { error: isEn ? `Unknown tool: ${name}` : `未知工具: ${name}` };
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
    if (this.micGainNode) {
      try {
        this.micGainNode.disconnect();
      } catch (_) {}
      this.micGainNode = null;
    }
    this.stopDesktopAudioTracks(false);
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

  stop(message = "") {
    const finalMessage = message || (this.lang === "en" ? "Live Voice ended" : "已挂断实时语音流");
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
    this.emit("live_state", { state: "idle", message: finalMessage });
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

  async preview({ apiKey, voiceName = "Fola", lang = "zh", onStatus = () => {} }) {
    this.stop();
    const isEn = lang === "en";
    if (!apiKey || !apiKey.trim()) {
      throw new Error(isEn ? "Please enter your Gemini API Key first" : "请先填写 Gemini API Key");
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
          else reject(new Error(isEn ? "Voice preview timed out" : "试听连接超时"));
        }
      }, 12000);

      ws.onopen = () => {
        onStatus(isEn ? `Connecting ${voiceName}…` : `正在连接 ${voiceName}…`);
        const setupMsg = buildLiveSetupMessage({
          model: "gemini-live-1",
          voiceName,
          systemInstruction: isEn
            ? "You are doing a short voice preview. Say a brief, natural English greeting under 12 words."
            : "你正在进行声音试听，请只用自然中文简短打个招呼，不超过15个字。",
          tools: [],
          enableInputTranscription: false
        });
        ws.send(JSON.stringify(setupMsg));
      };

      ws.onmessage = async (event) => {
        try {
          const msg = await parseWsData(event.data);
          if (msg.setupComplete) {
            onStatus(isEn ? `Playing ${voiceName}…` : `正在播放 ${voiceName}…`);
            ws.send(
              JSON.stringify({
                clientContent: {
                  turns: [
                    {
                      role: "user",
                      parts: [
                        {
                          text: isEn
                            ? "Hi, please say a short natural English greeting under 12 words."
                            : "你好，请用自然中文简短打个招呼，不超过15个字。"
                        }
                      ]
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
          reject(
            new Error(
              isEn ? "Voice preview failed. Check your network/proxy and API Key." : "试听连接失败，请检查代理与 API Key"
            )
          );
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
          else {
            const codeInfo = `(${ev.code}${ev.reason ? `: ${ev.reason}` : ""})`;
            reject(new Error(isEn ? `Voice preview disconnected ${codeInfo}` : `试听断开 ${codeInfo}`));
          }
        }
      };
    });
  }
}

