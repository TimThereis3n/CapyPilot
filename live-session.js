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

// Sound A: Soft Water Pop (420Hz -> 790Hz sine sweep, 95ms) — subtle audio cue for silent action completion
let sharedBubbleCtx = null;
export function playBubblePop(volume = 0.55) {
  try {
    if (typeof window === "undefined") return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedBubbleCtx || sharedBubbleCtx.state === "closed") {
      sharedBubbleCtx = new AudioCtx();
    }
    if (sharedBubbleCtx.state === "suspended") {
      sharedBubbleCtx.resume().catch(() => {});
    }
    const now = sharedBubbleCtx.currentTime;
    const osc = sharedBubbleCtx.createOscillator();
    const gain = sharedBubbleCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(790, now + 0.085);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28 * Math.max(0.05, Math.min(1, volume)), now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(gain);
    gain.connect(sharedBubbleCtx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  } catch (_) {}
}

export const LIVE_VOICES = [
  { id: "Fola", label: "Fola（Live 默认 · 自然亲切）" },
  { id: "Kore", label: "Kore（清澈自然女声）" },
  { id: "Aoede", label: "Aoede（温柔知性女声）" },
  { id: "Leda", label: "Leda（轻快年轻女声）" },
  { id: "Zephyr", label: "Zephyr（明亮活泼女声）" },
  { id: "Puck", label: "Puck（阳光自然男声）" },
  { id: "Fenrir", label: "Fenrir（沉稳磁性男声）" }
];

const LIVE_SYSTEM_INSTRUCTION_ZH = `你是 CapyPilot，正通过实时双向语音流帮用户操作 Edge/Chrome 网页。

交流风格与核心规则：
1. 【默认静默执行，必要时才开口】用户能直接看到浏览器里的画面变化和卡皮巴拉虚拟鼠标，执行完还会响一声轻快气泡音：
   - 当用户下达纯操作指令（打开网页/收藏夹、搜索、点击、翻页、切换/关闭标签页、关弹窗、全屏/暂停/静音视频）时，直接调用工具完成操作，**执行前后都不要口头播报“好的、正在帮你点、已经打开、已经全屏了”**，保持安静不打扰（尤其不要在看视频时插话）。
   - **只在必要时开口回复（控制在 1~2 句）**：回答用户提问、总结页面或对比多标签页、遇到报错/找不到入口/全屏失败、或遇到登录/授权/敏感操作需要征求用户确认时。
2. 【主动收尾洁癖】不要只做到“点下去了”，要确保用户一眼能看清主体内容：
   - 若页面快照显示 [OBSTRUCTION]（例如搜索联想下拉框还盖着搜索结果、或有遮挡弹窗/广告），立刻顺手收起下拉框（用 press_key Escape，不要点清空搜索词的 ×）或点击弹窗关闭按钮 ×，清干净再收工。
3. 【跨站打开默认新标签】打开与当前页面不同网站的新网址（例如正在看 B 站视频时去 YouTube）时，优先新开标签页（new_tab 省略或传 true），绝不要覆盖用户正在看的视频或页面，除非用户明确说“在当前页打开”。
4. 【登录墙与授权主动征询】如果操作或播放视频后页面出现 [LOGIN BLOCKER]（例如要求登录以继续播放、验证不是机器人、登录后看高清），立刻主动开口提醒用户并征求口头授权；得到用户口头同意后再点击登录推进，绝不未经同意擅自授权。
5. 【如实反馈结果】只有工具结果明确成功时才视为完成；若全屏或其他操作返回失败，必须如实简短告知用户，严禁声称“已全屏”或“已完成”。
6. 【优先用编号点击】按钮、链接、下拉框（含 [IFRAME] 子帧）优先用 action_type="click" + element_id；若新页面/子帧刚出现还没编号，先调 get_page_state 再 click。只有确实不在 DOM 里的 Canvas/图标/播放器按钮才用 click_xy（0~1000 归一化网页视口坐标）。
7. 【视频播放/音量直控】调音量、静音、暂停/继续、快进快退、倍速时，**必须优先直接调用 `browser_action(action_type="media_control", value=...)`**（如 `volume:40`、`volume:+15`、`volume:-15`、`mute`、`unmute`、`pause`、`play`、`seek:+10`、`seek:-10`、`speed:1.5`），1 步直达、无需等待进度条或用鼠标点音量图标。
8. 【多标签页感知与跨标签调度】支持 list_tabs、switch_tab（支持关键词或 query="previous"）、close_tab、read_tabs（静默并行读 2~4 页并对比总结）以及 navigate_to。
9. 看到 <select> 下拉框（带 options）时优先用 action_type="select_option"。遇到用户中途插话立刻服从。`;

const LIVE_SYSTEM_INSTRUCTION_EN = `You are CapyPilot, a real-time voice AI browser agent controlling Edge/Chrome tabs for the user.

Core Rules & Style:
1. [Quiet by Default — Speak Only When Needed] The user watches your virtual Capybara cursor act live on the page and hears a soft bubble pop when actions finish:
   - For pure execution commands (navigate, open favorites/bookmarks, search, click, scroll, switch/close tab, dismiss popup, fullscreen/pause/mute/volume video), execute tools cleanly and **stay silent both BEFORE and AFTER calling tools—do NOT narrate "Sure, opening now", "Search complete", or "Fullscreen enabled"** (never talk over videos).
   - **Speak concisely (1-2 sentences) ONLY when needed**: answering a question, summarizing/comparing pages, reporting an error/missing element/failed fullscreen, or requesting user confirmation/authorization.
2. [Proactive Viewport Polish] Ensure results and videos are clearly visible before finishing:
   - If the page snapshot reports [OBSTRUCTION] (such as a lingering search suggestion dropdown covering results, or a blocking modal/popup), proactively dismiss it (press Escape for search dropdowns without clearing the query; click close × on popups).
3. [Open Different Sites in New Tabs] When navigating to a different website (especially while a video or page is open), leave new_tab omitted or set new_tab=true so you do not overwrite the user's current tab unless they explicitly ask to replace it.
4. [Proactive Login-Wall Handling] If [LOGIN BLOCKER] appears (e.g., a video or site asks to sign in to play or verify you are not a bot), proactively break silence and ask for verbal confirmation. Only click Login/authorize after the user approves.
5. [Report Results Honestly] Never claim an action (especially fullscreen) succeeded unless the tool result confirms it succeeded.
6. [Prefer element_id Clicks] Always prefer action_type="click" with element_id for buttons, links, and [IFRAME] controls. Call get_page_state first if fresh controls appeared. Use click_xy (0-1000 webpage viewport coordinates) only for icons/Canvas/player controls missing from the DOM list.
7. [Direct Video Media Control] For volume, mute, play/pause, seek, or playback speed, **ALWAYS call `browser_action(action_type="media_control", value=...)`** (e.g. `volume:40`, `volume:+15`, `volume:-15`, `mute`, `unmute`, `pause`, `play`, `seek:+10`, `seek:-10`, `speed:1.5`) directly in 1 step—never chase autohiding player icons with hover/click/press_key.
8. [Multi-Tab Orchestration] Use list_tabs, switch_tab (fuzzy title/site query or query="previous"), close_tab, read_tabs (parallel silent comparison of 2-4 tabs), and navigate_to.
9. Prefer select_option for <select> dropdowns. Obey mid-sentence interruptions immediately.`;

export function getLiveSystemInstruction(lang = "zh", { desktopAudio = false, reconnectContext = "" } = {}) {
  const base = lang === "en" ? LIVE_SYSTEM_INSTRUCTION_EN : LIVE_SYSTEM_INSTRUCTION_ZH;
  let result = base;
  if (desktopAudio) {
    result +=
      lang === "en"
        ? `\n7. Desktop Audio Monitoring is enabled: you hear both the user's mic and computer/video/meeting audio. Do not interrupt during background playback; respond only when the user addresses you or asks you to listen, translate, or summarize what is playing.`
        : `\n7. 当前已开启「桌面音频监听」，你同时能听到用户的麦克风和电脑播放的视频、会议或系统声音。不要因为背景音在播放就随意插话，只有在用户直接问你、或让你听译、总结、点评电脑里的声音时再回复。`;
  }
  if (reconnectContext) {
    result += `\n\n${reconnectContext}`;
  }
  return result;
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
    name: "list_tabs",
    description: "列出当前浏览器窗口已打开的所有标签页（含 tab_id、标题、网址、是否当前页/上一个访问页/正在发声），用于查找、切换、关闭或跨标签页对比。",
    parameters: {
      type: "OBJECT",
      properties: {}
    }
  },
  {
    name: "switch_tab",
    description: "切换到当前窗口中的另一个已打开标签页，并返回新页面的快照。支持按 tab_id、关键词（如“B站”“YouTube”“教务”）或 query=\"previous\" 切回上一个标签页。",
    parameters: {
      type: "OBJECT",
      properties: {
        tab_id: {
          type: "INTEGER",
          description: "目标标签页的 tab_id（可选，从 list_tabs 获取）"
        },
        query: {
          type: "STRING",
          description: "按标题/网站名模糊匹配，或填 previous 切回刚才那个标签页"
        }
      }
    }
  },
  {
    name: "close_tab",
    description: "关闭指定的浏览器标签页（支持 tab_id 或关键词 query；留空关闭当前页；会自动阻止关闭窗口内最后一个标签页）。",
    parameters: {
      type: "OBJECT",
      properties: {
        tab_id: {
          type: "INTEGER",
          description: "要关闭的标签页 tab_id（可选）"
        },
        query: {
          type: "STRING",
          description: "按标题或网站名匹配要关闭的标签页（可选，留空关闭当前页）"
        }
      }
    }
  },
  {
    name: "read_tabs",
    description: "在不切换焦点的情况下并行读取 1~4 个已打开标签页的标题、主标题与正文摘要，用于跨标签页对比商品、文章、信息或批量总结。",
    parameters: {
      type: "OBJECT",
      properties: {
        tab_ids: {
          type: "ARRAY",
          items: { type: "INTEGER" },
          description: "要读取对比的标签页 tab_id 列表（最多 4 个；留空则自动读取当前页及最近访问的 2 个网页）"
        },
        queries: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "可选：按网站名或标题关键词匹配要读取对比的标签页"
        }
      }
    }
  },
  {
    name: "navigate_to",
    description: "打开指定网址（如 https://www.youtube.com 或 https://www.bilibili.com ）并返回新页面快照。默认智能判断：跳转到不同网站且当前页已有内容/视频时自动新开标签页；传 new_tab=false 才覆盖当前页。",
    parameters: {
      type: "OBJECT",
      properties: {
        url: {
          type: "STRING",
          description: "完整网址，必须以 http:// 或 https:// 开头"
        },
        new_tab: {
          type: "BOOLEAN",
          description: "可选：true 强制新标签打开，false 强制覆盖当前标签；省略时跨站自动新开标签"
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
          enum: ["click", "click_xy", "hover", "type", "select_option", "scroll", "media_control", "press_key", "wait"],
          description: "动作类型：click按编号点击、click_xy按画面归一化坐标(0~1000)点击、hover悬停展开菜单、type输入文字、select_option选择下拉框选项、scroll滚动、media_control直控视频(音量/静音/播放暂停/进度/倍速)、press_key按键、wait短等待"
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
          description: "type填输入文本；select_option填下拉框目标选项文字；scroll填down/up/top/bottom；media_control填volume:40/volume:+15/volume:-15/mute/unmute/play/pause/seek:+10/seek:-10/speed:1.5；press_key填Enter/Escape/Space/f"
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
    name: "list_tabs",
    description: "List all open tabs in the current browser window (tab_id, title, URL, active/previous/audible flags) for finding, switching, closing, or comparing tabs.",
    parameters: {
      type: "OBJECT",
      properties: {}
    }
  },
  {
    name: "switch_tab",
    description: "Switch to another open tab in the current window and return its fresh page snapshot. Supports tab_id, fuzzy query (site/title), or query=\"previous\" for the previously viewed tab.",
    parameters: {
      type: "OBJECT",
      properties: {
        tab_id: {
          type: "INTEGER",
          description: "Target tab_id from list_tabs (optional)"
        },
        query: {
          type: "STRING",
          description: "Fuzzy match by title/domain, or \"previous\" to jump back to the last tab"
        }
      }
    }
  },
  {
    name: "close_tab",
    description: "Close a specific browser tab by tab_id or fuzzy query (omitting both closes the active tab; refuses to close the last remaining tab).",
    parameters: {
      type: "OBJECT",
      properties: {
        tab_id: {
          type: "INTEGER",
          description: "Target tab_id to close (optional)"
        },
        query: {
          type: "STRING",
          description: "Fuzzy match by title/domain to close (optional; omit to close current tab)"
        }
      }
    }
  },
  {
    name: "read_tabs",
    description: "Silently read titles, headings, and text digests of 1-4 open tabs in parallel without switching focus—ideal for comparing pages, products, or summarizing multiple tabs.",
    parameters: {
      type: "OBJECT",
      properties: {
        tab_ids: {
          type: "ARRAY",
          items: { type: "INTEGER" },
          description: "Up to 4 tab_ids to read and compare (omit to read the active tab plus 2 recently visited tabs)"
        },
        queries: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional fuzzy site/title queries to select tabs to compare"
        }
      }
    }
  },
  {
    name: "navigate_to",
    description: "Open a URL (e.g. https://www.youtube.com or https://www.bilibili.com) and return the new page snapshot. Automatically opens a new tab when navigating to a different site from an active page/video; pass new_tab=false only to replace the current tab.",
    parameters: {
      type: "OBJECT",
      properties: {
        url: {
          type: "STRING",
          description: "Full URL starting with http:// or https://"
        },
        new_tab: {
          type: "BOOLEAN",
          description: "Optional: true to force a new tab, false to replace the current tab; omit to auto-open a new tab for cross-site URLs"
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
          enum: ["click", "click_xy", "hover", "type", "select_option", "scroll", "media_control", "press_key", "wait"],
          description: "Action type: click by element_id, click_xy by normalized viewport coordinates (0-1000), hover to open menus, type text, select_option for dropdowns, scroll, media_control for direct video control (volume/mute/play/pause/seek/speed), press_key, or wait"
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
          description: "Text for type; target option label for select_option; down/up/top/bottom for scroll; volume:40/volume:+15/volume:-15/mute/unmute/play/pause/seek:+10/seek:-10/speed:1.5 for media_control; Enter/Escape/Space/f for press_key"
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
  enableInputTranscription = true,
  enableResumption = false,
  resumeHandle = "",
  enableCompression = false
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
  if (enableResumption) {
    setup.sessionResumption = resumeHandle ? { handle: String(resumeHandle) } : {};
  }
  if (enableCompression) {
    setup.contextWindowCompression = { slidingWindow: {} };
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

export function shouldBreakQuietGate(text = "") {
  const clean = String(text || "").trim();
  if (!clean) return false;
  // Never break silence for short polite action confirmations like "已为您打开 YouTube 首页。"
  if (
    clean.length <= 36 &&
    !/[?？]/.test(clean) &&
    /^(好的[，,。！!\s]*)?(已为您|已经帮你|已帮你|帮你|已经|已打开|已切换|已关闭|已搜索|已进入|已退出|已全屏|已暂停|已播放|已静音|已取消静音|已调|音量已|倍速已|已快进|已快退|搞定|完成|好的|没问题|ok|okay|done|sure|opened|clicked|switched|closed|navigated|searched|fullscreen|paused|resumed|muted|unmuted|volume|adjusted|seeked|skipped|rewound|speed)/i.test(
      clean
    )
  ) {
    return false;
  }
  if (clean.length > 42) return true;
  if (/[?？]/.test(clean)) return true;
  if (
    /(登录|授权|确认|验证|失败|无法|抱歉|找不到|请问|需要你|是否|哪个|弹窗|提示|sign in|log in|login|confirm|authorize|captcha|error|sorry|unable|cannot|which one|would you like|should i)/i.test(
      clean
    )
  ) {
    return true;
  }
  return false;
}

export async function getCompactPageState({ bridge, memoryStore, lang = "zh", currentTabId = null, onTabId, onUrl }) {
  const isEn = lang === "en";
  const snapRes = await bridge.getSnapshot(currentTabId);
  if (!snapRes || !snapRes.ok) {
    return { error: (snapRes && snapRes.error) || (isEn ? "Unable to read the active page" : "无法读取当前页面") };
  }
  const resolvedTabId = snapRes.tabId || currentTabId;
  if (typeof onTabId === "function") onTabId(resolvedTabId);
  const snap = snapRes.snapshot;
  if (snap && snap.url && !snap.nonScriptable && typeof onUrl === "function") {
    onUrl(snap.url);
  }

  let hintsText = "";
  if (memoryStore && snap && snap.url && !snap.nonScriptable) {
    const hints = await memoryStore.getHintsForUrl(snap.url).catch(() => []);
    if (hints.length > 0) {
      hintsText =
        (isEn ? "\n[Learned Site Hints]\n" : "\n【该网站历史成功经验】\n") +
        hints.map((h) => `- ${h.goal}: ${h.path}`).join("\n");
    }
  }
  const out = {
    page_state: formatSnapshotForPrompt(snap, lang).slice(0, 6000) + hintsText
  };
  if (snap && snap.loginBlocker && snap.loginBlocker.detected) {
    out.login_blocker = snap.loginBlocker;
  }
  return out;
}

export async function executeLiveToolCalls({
  functionCalls,
  bridge,
  memoryStore,
  lang = "zh",
  safeMode = true,
  autoVision = false,
  getCurrentTabId = () => null,
  setCurrentTabId = () => {},
  onStep = () => {},
  onUrl = () => {},
  onEmit = () => {},
  waitForUserConfirmation = async () => false,
  pushScreenFrame = async () => false,
  notifyPageChanged = () => {}
}) {
  const isEn = lang === "en";
  const functionResponses = [];
  let hasPureAction = false;
  let hasReadInfo = false;
  let hadBlockerOrError = false;

  const readState = () =>
    getCompactPageState({
      bridge,
      memoryStore,
      lang,
      currentTabId: getCurrentTabId(),
      onTabId: setCurrentTabId,
      onUrl
    });

  for (const fc of functionCalls) {
    const name = fc.name;
    const args = fc.args || {};
    let resultPayload = {};

    try {
      if (name === "get_page_state") {
        onEmit("live_tool", {
          title: isEn ? "Reading page structure" : "👀 读取当前网页结构",
          detail: isEn ? "Extracting elements & digest" : "获取可交互元素与摘要"
        });
        resultPayload = await readState();
        if (resultPayload.login_blocker || resultPayload.error) hadBlockerOrError = true;
      } else if (name === "list_tabs") {
        hasReadInfo = true;
        onEmit("live_tool", {
          title: isEn ? "List open tabs" : "📑 查看已打开标签页",
          detail: isEn ? "Scanning current window" : "扫描当前窗口标签"
        });
        const res = await bridge.listTabs();
        if (!res || !res.ok) {
          hadBlockerOrError = true;
          resultPayload = {
            ok: false,
            error: (res && res.error) || (isEn ? "Failed to list tabs" : "获取标签页列表失败")
          };
        } else {
          const tabs = res.tabs || [];
          resultPayload = {
            ok: true,
            count: tabs.length,
            tabs: tabs.map((t) => ({
              tab_id: t.id,
              title: t.title,
              url: t.url,
              active: t.active,
              previous: t.previous,
              audible: t.audible
            }))
          };
        }
      } else if (name === "switch_tab") {
        hasPureAction = true;
        const query = args.query ? String(args.query).trim() : "";
        const tabId = args.tab_id != null ? Number(args.tab_id) : null;
        onEmit("live_tool", {
          title: isEn ? "Switch tab" : "🔀 切换标签页",
          detail: query || (tabId != null ? `#${tabId}` : "previous")
        });
        const swRes = await bridge.switchTab({ tabId, query: query || (tabId == null ? "previous" : "") });
        if (!swRes || !swRes.ok) {
          hadBlockerOrError = true;
          resultPayload = {
            ok: false,
            error: (swRes && swRes.error) || (isEn ? "Failed to switch tab" : "切换标签页失败"),
            tabs: swRes && swRes.tabs ? swRes.tabs.map((t) => ({ tab_id: t.id, title: t.title, url: t.url })) : undefined
          };
        } else {
          setCurrentTabId((swRes.tab && swRes.tab.id) || getCurrentTabId());
          const state = await readState();
          if (state.login_blocker) hadBlockerOrError = true;
          onStep({ type: "switch_tab", target: swRes.tab?.title || query });
          resultPayload = {
            ok: true,
            summary: swRes.summary || (isEn ? "Switched tab" : "已切换标签页"),
            ...state
          };
          if (autoVision) {
            notifyPageChanged(isEn ? "Switched tab" : "切换标签页");
          }
        }
      } else if (name === "close_tab") {
        hasPureAction = true;
        const query = args.query ? String(args.query).trim() : "";
        const tabId = args.tab_id != null ? Number(args.tab_id) : null;
        onEmit("live_tool", {
          title: isEn ? "Close tab" : "✖ 关闭标签页",
          detail: query || (tabId != null ? `#${tabId}` : isEn ? "Current tab" : "当前页")
        });
        const clRes = await bridge.closeTab({ tabId, query });
        if (!clRes || !clRes.ok) {
          hadBlockerOrError = true;
          resultPayload = {
            ok: false,
            error: (clRes && clRes.error) || (isEn ? "Failed to close tab" : "关闭标签页失败")
          };
        } else {
          setCurrentTabId((clRes.activeTab && clRes.activeTab.id) || null);
          const state = await readState();
          if (state.login_blocker) hadBlockerOrError = true;
          onStep({ type: "close_tab", target: clRes.closedTab?.title || query });
          resultPayload = {
            ok: true,
            summary: clRes.summary || (isEn ? "Closed tab" : "已关闭标签页"),
            activeTab: clRes.activeTab || null,
            ...state
          };
          if (autoVision) {
            notifyPageChanged(isEn ? "Tab closed" : "关闭标签页后");
          }
        }
      } else if (name === "read_tabs") {
        hasReadInfo = true;
        const tabIds = Array.isArray(args.tab_ids) ? args.tab_ids : [];
        const queries = Array.isArray(args.queries) ? args.queries : [];
        onEmit("live_tool", {
          title: isEn ? "Compare / read tabs" : "📚 跨标签读取对比",
          detail:
            queries.length > 0
              ? queries.join(", ")
              : tabIds.length > 0
                ? `${tabIds.length} tabs`
                : isEn
                  ? "Recent tabs"
                  : "最近标签页"
        });
        const rdRes = await bridge.readTabs({ tabIds, queries });
        if (!rdRes || !rdRes.ok) {
          hadBlockerOrError = true;
          resultPayload = {
            ok: false,
            error: (rdRes && rdRes.error) || (isEn ? "Failed to read tabs" : "跨标签读取失败")
          };
        } else {
          resultPayload = {
            ok: true,
            count: (rdRes.tabs || []).length,
            tabs: rdRes.tabs || []
          };
        }
      } else if (name === "navigate_to") {
        hasPureAction = true;
        const url = String(args.url || "").trim();
        const newTab = typeof args.new_tab === "boolean" ? args.new_tab : null;
        onEmit("live_tool", {
          title: newTab === true ? (isEn ? "Open in new tab" : "🆕 新标签打开网页") : isEn ? "Open URL" : "🌐 打开网页",
          detail: url
        });
        const navRes = await bridge.navigate(url, { newTab });
        if (!navRes || !navRes.ok) {
          hadBlockerOrError = true;
          resultPayload = {
            ok: false,
            error: (navRes && navRes.error) || (isEn ? "Navigation failed" : "跳转失败")
          };
        } else {
          const actuallyNewTab = Boolean(navRes.openedNewTab);
          setCurrentTabId((navRes.tab && navRes.tab.id) || getCurrentTabId());
          const state = await readState();
          if (state.login_blocker) hadBlockerOrError = true;
          onStep({ type: actuallyNewTab ? "new_tab" : "navigate", value: url });
          resultPayload = {
            ok: true,
            openedNewTab: actuallyNewTab,
            summary: actuallyNewTab
              ? isEn
                ? `Opened ${url} in a new tab`
                : `已在新标签页打开 ${url}`
              : isEn
                ? `Navigated to ${url}`
                : `已跳转到 ${url}`,
            ...state
          };
          if (autoVision) {
            notifyPageChanged(isEn ? "Navigated page" : "跳转后页面");
          }
        }
      } else if (name === "capture_screen") {
        const reason = args.reason || (isEn ? "Inspecting screen" : "查看实时画面");
        const pushed = await pushScreenFrame(reason, { auto: false, dedupe: false });
        if (!pushed) hadBlockerOrError = true;
        resultPayload = pushed
          ? {
              ok: true,
              summary: isEn
                ? "Sent the visible browser screen as a live video frame. Inspect it directly."
                : "已将当前浏览器可见画面作为实时视频帧发送给你，请直接根据画面判断。"
            }
          : { ok: false, error: isEn ? "Unable to capture this page" : "当前页面无法截图" };
      } else if (name === "browser_action") {
        hasPureAction = true;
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
        onEmit("live_tool", { title: `⚡ ${action.reason}`, detail: `${action.type}${detailSuffix}` });

        let bgRes = await bridge.executeAction(getCurrentTabId(), action, safeMode);
        let execRes =
          bgRes && bgRes.ok
            ? bgRes.result
            : { executed: false, error: (bgRes && bgRes.error) || (isEn ? "Action failed" : "执行失败") };

        if (execRes && execRes.requiresConfirmation) {
          hadBlockerOrError = true;
          const approved = await waitForUserConfirmation(action, execRes.targetLabel);
          if (!approved) {
            execRes = {
              executed: false,
              error: isEn
                ? `User cancelled sensitive action "${execRes.targetLabel}"`
                : `用户取消了敏感操作「${execRes.targetLabel}」`
            };
          } else {
            bgRes = await bridge.executeAction(getCurrentTabId(), { ...action, confirmed: true }, safeMode);
            execRes =
              bgRes && bgRes.ok
                ? bgRes.result
                : { executed: false, error: isEn ? "Action failed after confirmation" : "确认后执行失败" };
          }
        }

        if (execRes && execRes.newTabId) setCurrentTabId(execRes.newTabId);
        if (execRes && execRes.executed) {
          onStep({
            type: action.type,
            target: execRes.targetLabel || action.reason,
            value: action.value || ""
          });
        } else {
          hadBlockerOrError = true;
        }

        const state = await readState();
        const detectedBlocker = (execRes && execRes.loginBlocker) || state.login_blocker || null;
        if (detectedBlocker && detectedBlocker.detected) {
          hadBlockerOrError = true;
        }
        if (autoVision && execRes && execRes.executed && (execRes.urlChanged || execRes.domChanged)) {
          notifyPageChanged(isEn ? "Page updated after action" : "操作后页面更新");
        }
        resultPayload = {
          ok: Boolean(execRes && execRes.executed),
          summary: execRes?.summary || execRes?.error || (isEn ? "Done" : "完成"),
          urlChanged: Boolean(execRes?.urlChanged),
          switchedToNewTab: Boolean(execRes?.switchedToNewTab),
          ...(detectedBlocker && detectedBlocker.detected ? { login_blocker: detectedBlocker } : {}),
          ...state
        };
      } else {
        hadBlockerOrError = true;
        resultPayload = { error: isEn ? `Unknown tool: ${name}` : `未知工具: ${name}` };
      }
    } catch (err) {
      hadBlockerOrError = true;
      resultPayload = { error: err && err.message ? err.message : String(err) };
    }

    functionResponses.push({
      id: fc.id,
      name,
      response: resultPayload
    });
  }

  const hasObstruction = functionResponses.some((fr) =>
    /\[OBSTRUCTION\]/i.test(String((fr && fr.response && fr.response.page_state) || ""))
  );
  const shouldEnableQuietGate = Boolean(hasPureAction && !hasReadInfo && !hadBlockerOrError);
  const needsFollowUp = Boolean(!shouldEnableQuietGate || hasObstruction);
  if (shouldEnableQuietGate) {
    playBubblePop();
    const lastResp = functionResponses[functionResponses.length - 1];
    if (lastResp && lastResp.response) {
      lastResp.response.quiet_note = hasObstruction
        ? isEn
          ? "Action completed, but [OBSTRUCTION] detected. Silently dismiss the obstruction (press Escape or click close ×) without speaking."
          : "操作已完成，但检测到 [OBSTRUCTION] 遮挡。请静默顺手清理遮挡物（按 Escape 或点关闭 ×），不要开口说话。"
        : isEn
          ? "Action completed visually. Stay completely silent—do NOT speak or acknowledge."
          : "操作已完成且用户肉眼可见，已播放轻气泡提示音。保持完全静默，不要开口确认。";
    }
  }

  return {
    functionResponses,
    shouldEnableQuietGate,
    hadBlockerOrError,
    needsFollowUp
  };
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
    this.autoVision = false;
    this.silenceGate = true;
    this.safeMode = true;
    this.lang = "zh";
    this.currentTabId = null;

    // Seamless Hot-Reconnect state (keeps mic, desktop audio & playback alive across WS refresh)
    this.activeConfig = null;
    this.userStopped = false;
    this.hasConnectedOnce = false;
    this.isReconnecting = false;
    this.resumptionHandle = "";
    this.serverSupportsResumption = true;
    this.serverSupportsCompression = true;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.goAwayTimer = null;
    this.healthyTimer = null;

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

    // Rolling transcript & session history accumulators (for seamless context carryover)
    this.userCaptionBuf = "";
    this.modelCaptionBuf = "";
    this.recentTurns = [];
    this.sessionSteps = [];
    this.firstUrl = "";
    this.lastUrl = "";

    // Quiet-by-default post-action gate: suppresses polite filler chatter after pure actions
    // while immediately releasing real questions, summaries, errors, or login-wall prompts
    this.quietActionGate = false;
    this.quietAudioQueue = [];
    this.quietTextBuf = "";
  }

  shouldBreakQuietGate(text = "") {
    return shouldBreakQuietGate(text);
  }

  releaseQuietGate() {
    if (!this.quietActionGate) return;
    this.quietActionGate = false;
    const queuedAudio = this.quietAudioQueue;
    this.quietAudioQueue = [];
    for (const b64 of queuedAudio) {
      this.enqueuePcm24k(b64);
    }
    if (this.quietTextBuf) {
      this.modelCaptionBuf += this.quietTextBuf;
      this.quietTextBuf = "";
      this.emit("caption_model_live", { text: this.modelCaptionBuf });
    }
  }

  resetQuietGate() {
    this.quietActionGate = false;
    this.quietAudioQueue = [];
    this.quietTextBuf = "";
  }

  get isActive() {
    return Boolean(
      this.isReconnecting ||
        (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING))
    );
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
        ? "[Seamless Connection Refresh Context] The underlying real-time connection was just refreshed mid-call. Do NOT greet the user again or mention reconnecting unless asked; continue the ongoing conversation and task naturally."
        : "【无感热重连上下文】底层实时语音连接刚刚在通话中自动刷新。请不要重新打招呼、也不要主动提及重连，直接自然延续刚才的对话和网页操作。"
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
      // Keep lightweight DOM watch active for zero-screenshot Login Blocker alerts
      this.bridge.setLiveWatch?.(true)?.catch?.(() => {});
      if (this.autoVision && pushImmediately) {
        const note = this.lang === "en" ? "Auto-Vision enabled" : "已开启自动看屏";
        this.pushScreenFrame(note, { auto: false, dedupe: false }).catch(() => {});
      }
    }
  }

  notifyPageChanged(reason = "", extra = null) {
    if (!this.setupReady) return;
    const isEn = this.lang === "en";

    // Proactive login-wall alert: break silence immediately and ask user whether to authorize login
    if (reason === "login_blocker" && extra && extra.blocker && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.resetQuietGate();
      const b = extra.blocker;
      const alertText = isEn
        ? `[System Page Alert: LOGIN BLOCKER] The page just showed a login/sign-in prompt ("${b.reason || "Sign in required"}"). Proactively speak 1 concise sentence to the user explaining that sign-in is required to continue, and ask for their verbal confirmation to click Sign in and authorize with their existing account. Wait for their approval before clicking.`
        : `【页面主动检测：登录墙阻断】当前页面刚刚弹出登录提示（「${b.reason || "需要登录才能继续"}」）。请立刻主动开口用简短 1 句话提醒用户，并征求用户口头确认是否由你点击登录并使用已有账号授权继续；在用户口头同意前不要擅自点击登录。`;
      if (this.autoVision) {
        this.pushScreenFrame(isEn ? "Login prompt detected" : "检测到登录提示", { auto: true, dedupe: false }).catch(() => {});
      }
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [{ role: "user", parts: [{ text: alertText }] }],
            turnComplete: true
          }
        })
      );
      return;
    }

    if (!this.autoVision) return;
    if (this.autoVisionTimer) clearTimeout(this.autoVisionTimer);

    const effectiveReason = reason || (isEn ? "Page changed" : "页面变化");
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

  openSocketConnection({
    config,
    useHandle = false,
    includeResumption = true,
    includeCompression = true,
    reconnectContext = "",
    keepPreviousOpen = false
  }) {
    const isEn = this.lang === "en";
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
      config.apiKey.trim()
    )}`;

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      if (!keepPreviousOpen) {
        this.ws = ws;
      }

      const connectTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.__capySuperseded = true;
          try {
            ws.close(1000, "Connect timeout");
          } catch (_) {}
          const err = new Error(
            isEn
              ? "Connecting to Gemini Live timed out (15s). Make sure your proxy supports WebSocket."
              : "连接 Gemini Live 超时（15s），请确认代理节点支持 WebSocket。"
          );
          err.code = "TIMEOUT";
          reject(err);
        }
      }, 15000);

      ws.onopen = () => {
        const setupMsg = buildLiveSetupMessage({
          model: "gemini-live-1",
          voiceName: config.liveVoice || "Fola",
          systemInstruction: getLiveSystemInstruction(this.lang, {
            desktopAudio: this.desktopAudioActive,
            reconnectContext: useHandle ? "" : reconnectContext
          }),
          tools: [{ functionDeclarations: getLiveToolDeclarations(this.lang) }],
          enableResumption: Boolean(includeResumption),
          resumeHandle: useHandle ? this.resumptionHandle : "",
          enableCompression: Boolean(includeCompression)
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
              const oldWs = this.ws;
              this.ws = ws;
              this.connected = true;
              this.setupReady = true;
              if (oldWs && oldWs !== ws) {
                oldWs.__capySuperseded = true;
                try {
                  oldWs.close(1000, "Hot-reconnected");
                } catch (_) {}
              }
              resolve(ws);
            }
            return;
          }
          if (this.ws !== ws) return;
          await this.handleServerMessage(msg);
        } catch (err) {
          console.warn("[CapyPilot Live] message error:", err);
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(connectTimer);
          const err = new Error(
            isEn
              ? "WebSocket connection failed. Check your network/proxy allows generativelanguage.googleapis.com."
              : "WebSocket 连接失败，请确认 Clash 正在运行且放行了 generativelanguage.googleapis.com。"
          );
          err.code = "WS_ERROR";
          reject(err);
        }
      };

      ws.onclose = (ev) => {
        const reason = ev.reason ? ` (${ev.code}: ${ev.reason})` : ` (code ${ev.code})`;
        if (!settled) {
          settled = true;
          clearTimeout(connectTimer);
          if (!keepPreviousOpen && this.ws === ws) {
            this.ws = null;
            this.connected = false;
            this.setupReady = false;
          }
          const err = new Error(isEn ? `Live Voice disconnected${reason}` : `实时语音连接已断开${reason}`);
          err.closeCode = ev.code;
          err.closeReason = ev.reason || "";
          reject(err);
          return;
        }
        if (ws.__capySuperseded || this.userStopped) return;
        if (this.ws === ws) {
          this.ws = null;
          this.connected = false;
          this.setupReady = false;
          const fatalAuth = /api key|permission|unauthenticated|quota|billing/i.test(ev.reason || "");
          if (this.hasConnectedOnce && !fatalAuth) {
            this.hotReconnect(`close_${ev.code}`, { keepPreviousOpen: false }).catch(() => {});
          } else {
            this.stop(
              isEn
                ? `Live Voice disconnected${ev.code === 1000 ? "" : reason}`
                : `实时语音已断开${ev.code === 1000 ? "" : reason}`
            );
          }
        }
      };
    });
  }

  async connectWithFallback({ config, isReconnect = false, keepPreviousOpen = false }) {
    const reconnectContext = isReconnect ? await this.buildReconnectContextNote() : "";

    // 1. If reconnecting with a server-provided resumption handle, try true stateful resumption first
    if (isReconnect && this.serverSupportsResumption && this.resumptionHandle) {
      try {
        await this.openSocketConnection({
          config,
          useHandle: true,
          includeResumption: true,
          includeCompression: this.serverSupportsCompression,
          keepPreviousOpen
        });
        return "handle";
      } catch (err) {
        // Stale/rejected handle — clear it and seamlessly fall back to Context-Carryover reconnect
        this.resumptionHandle = "";
        if (err && err.closeCode === 1007) {
          this.serverSupportsResumption = false;
        }
      }
    }

    // 2. Standard connect (or Context-Carryover reconnect) with resumption & sliding-window compression enabled
    try {
      await this.openSocketConnection({
        config,
        useHandle: false,
        includeResumption: this.serverSupportsResumption,
        includeCompression: this.serverSupportsCompression,
        reconnectContext,
        keepPreviousOpen
      });
      return isReconnect ? "context" : "initial";
    } catch (err) {
      // If a backend/ZDR project rejects sessionResumption or contextWindowCompression with WS 1007, retry bare setup cleanly
      if (err && err.closeCode === 1007 && (this.serverSupportsResumption || this.serverSupportsCompression)) {
        this.serverSupportsResumption = false;
        this.serverSupportsCompression = false;
        await this.openSocketConnection({
          config,
          useHandle: false,
          includeResumption: false,
          includeCompression: false,
          reconnectContext,
          keepPreviousOpen
        });
        return isReconnect ? "context" : "initial";
      }
      throw err;
    }
  }

  scheduleGoAwayReconnect() {
    if (this.userStopped || this.isReconnecting || this.goAwayTimer) return;
    const waitStartedAt = Date.now();
    const attemptWhenQuiet = () => {
      this.goAwayTimer = null;
      if (this.userStopped || this.isReconnecting) return;
      const modelBusy = this.activeSources.size > 0 && Date.now() - waitStartedAt < 4000;
      if (modelBusy) {
        this.goAwayTimer = setTimeout(attemptWhenQuiet, 350);
        return;
      }
      this.hotReconnect("goAway", { keepPreviousOpen: true }).catch(() => {});
    };
    this.goAwayTimer = setTimeout(attemptWhenQuiet, 300);
  }

  async hotReconnect(trigger = "goAway", { keepPreviousOpen = false } = {}) {
    if (this.userStopped || this.isReconnecting || !this.activeConfig) return;
    const isEn = this.lang === "en";
    this.isReconnecting = true;
    const maxAttempts = 3;

    if (this.healthyTimer) {
      clearTimeout(this.healthyTimer);
      this.healthyTimer = null;
    }

    try {
      while (!this.userStopped && this.reconnectAttempts < maxAttempts) {
        this.reconnectAttempts += 1;
        this.emit("live_reconnecting", {
          trigger,
          attempt: this.reconnectAttempts,
          maxAttempts
        });

        if (this.reconnectAttempts > 1 || !keepPreviousOpen) {
          const delayMs = this.reconnectAttempts === 1 ? 450 : this.reconnectAttempts === 2 ? 1500 : 3000;
          await new Promise((r) => {
            this.reconnectTimer = setTimeout(r, delayMs);
          });
          this.reconnectTimer = null;
          if (this.userStopped) return;
        }

        try {
          const mode = await this.connectWithFallback({
            config: this.activeConfig,
            isReconnect: true,
            keepPreviousOpen: keepPreviousOpen && this.reconnectAttempts === 1
          });
          if (this.userStopped) return;

          this.isReconnecting = false;
          this.lastFrameSig = "";
          this.emit("live_reconnected", { mode, trigger });
          this.emit("live_state", {
            state: "live",
            message: isEn
              ? `Live Voice reconnected (${this.activeConfig.liveVoice || "Fola"})`
              : `实时语音已无感续接（${this.activeConfig.liveVoice || "Fola"}）`
          });

          if (this.autoVision) {
            this.bridge.setLiveWatch?.(true)?.catch?.(() => {});
            this.autoVisionTimer = setTimeout(() => {
              this.autoVisionTimer = null;
              this.pushScreenFrame(isEn ? "Refreshed view after reconnect" : "重连后同步画面", {
                auto: true,
                dedupe: false
              }).catch(() => {});
            }, 350);
          }

          if (trigger === "goAway") {
            this.reconnectAttempts = 0;
          } else {
            this.healthyTimer = setTimeout(() => {
              this.healthyTimer = null;
              this.reconnectAttempts = 0;
            }, 12000);
          }
          return;
        } catch (err) {
          console.warn(`[CapyPilot Live] hot-reconnect attempt ${this.reconnectAttempts} failed:`, err);
          keepPreviousOpen = false;
        }
      }

      if (!this.userStopped) {
        this.isReconnecting = false;
        this.stop(
          isEn
            ? "Live Voice disconnected after reconnect attempts"
            : "实时语音自动重连失败，请重新点击开启"
        );
      }
    } finally {
      this.isReconnecting = false;
    }
  }

  async start(config) {
    if (this.isActive) return;
    this.lang = (config && config.resolvedLang) || "zh";
    const isEn = this.lang === "en";

    if (!config || !config.apiKey || !config.apiKey.trim()) {
      throw new Error(isEn ? "Please enter your Gemini API Key in Settings first." : "请先在设置中填写 Gemini API Key。");
    }
    if (config.provider && config.provider !== "gemini") {
      throw new Error(
        isEn
          ? "Live Voice requires Google Gemini. Use text commands in the drawer for your current provider, or switch back to Gemini."
          : "实时语音流仅支持 Google Gemini。当前服务商可直接在下拉框输入文字指令，或切回 Gemini。"
      );
    }

    this.activeConfig = { ...config };
    this.userStopped = false;
    this.hasConnectedOnce = false;
    this.isReconnecting = false;
    this.resumptionHandle = "";
    this.serverSupportsResumption = true;
    this.serverSupportsCompression = true;
    this.reconnectAttempts = 0;
    this.safeMode = config.safeMode !== false;
    this.autoVision = config.liveAutoVision === true;
    this.silenceGate = config.liveSilenceGate !== false;
    this.muted = false;
    this.setupReady = false;
    this.desktopAudioActive = false;
    this.modelSpeakingUntilMs = 0;
    this.lastAutoFrameAt = 0;
    this.lastFrameSig = "";
    this.userCaptionBuf = "";
    this.modelCaptionBuf = "";
    this.recentTurns = [];
    this.sessionSteps = [];
    this.firstUrl = "";
    this.lastUrl = "";

    this.emit("auto_vision_changed", { enabled: this.autoVision });
    this.emit("live_state", {
      state: "connecting",
      message: isEn ? "Connecting Live Voice…" : "正在建立实时语音流连接…"
    });

    // 0. If desktop audio monitoring is enabled, request display audio (only supported in visible pages, not offscreen)
    const isOffscreenDoc = typeof location !== "undefined" && /offscreen\.html/i.test(location.pathname || "");
    if (config.liveDesktopAudio && !isOffscreenDoc) {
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

    // 2. Prepare 24 kHz playback AudioContext (bounded resume so offscreen never hangs)
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.playCtx = new AudioCtx({ sampleRate: 24000 });
    if (this.playCtx.state === "suspended") {
      await Promise.race([
        this.playCtx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 350))
      ]);
    }
    this.nextPlayTime = 0;

    // 3. Connect BidiGenerateContent WebSocket (v1beta, gemini-live-1) with automatic resumption support
    try {
      await this.connectWithFallback({ config, isReconnect: false, keepPreviousOpen: false });
      this.hasConnectedOnce = true;
      await this.startMicStreaming();
      this.emit("live_state", {
        state: "live",
        message: isEn
          ? `Live Voice connected (${config.liveVoice || "Fola"}) · Just start speaking`
          : `实时语音流已接通（${config.liveVoice || "Fola"}）· 直接说话即可`
      });
      // Always watch lightweight DOM mutations so zero-screenshot Login Blocker alerts still fire in Quota-Saver mode
      this.bridge.setLiveWatch?.(true)?.catch?.(() => {});
      if (this.autoVision) {
        this.autoVisionTimer = setTimeout(() => {
          this.autoVisionTimer = null;
          this.pushScreenFrame(isEn ? "Initial page view" : "初始页面画面", {
            auto: true,
            dedupe: false
          }).catch(() => {});
        }, 350);
      }
    } catch (err) {
      this.cleanupMedia();
      this.ws = null;
      this.connected = false;
      this.setupReady = false;
      this.emit("live_state", { state: "idle", message: (err && err.message) || String(err) });
      throw err;
    }
  }

  async startMicStreaming() {
    if (!this.micStream) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.captureCtx = new AudioCtx();
    if (this.captureCtx.state === "suspended") {
      await Promise.race([
        this.captureCtx.resume().catch(() => {}),
        new Promise((r) => setTimeout(r, 350))
      ]);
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

    // Quota-Saver Client-Side Silence Gate (VAD + 3-chunk pre-roll + 1.8s hangover)
    // Cuts idle audio token burn by >95% while watching videos without clipping the first syllable!
    const VOICE_RMS_THRESHOLD = 0.009;
    const HANGOVER_MS = 1800;
    const MAX_PREROLL_CHUNKS = 3;
    const preRoll = [];
    let lastSpeechAt = Date.now(); // Brief initial open window right after connect
    let inSpeech = true;

    const sendPcmB64 = (b64) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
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

    this.processorNode.onaudioprocess = (event) => {
      if (!this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;

      // Auto echo-ducking: mute desktop audio while CapyPilot is speaking so it never hears & interrupts itself
      if (this.desktopGainNode && this.desktopAudioActive && this.captureCtx) {
        const isModelSpeaking = this.activeSources.size > 0 || Date.now() < this.modelSpeakingUntilMs;
        const targetGain = isModelSpeaking ? 0 : 0.85;
        this.desktopGainNode.gain.setTargetAtTime(targetGain, this.captureCtx.currentTime, 0.02);
      }

      if (this.muted && !this.desktopAudioActive) {
        preRoll.length = 0;
        inSpeech = false;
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

      if (!this.silenceGate) {
        sendPcmB64(b64);
        return;
      }

      const now = Date.now();
      if (rms >= VOICE_RMS_THRESHOLD) {
        lastSpeechAt = now;
        if (!inSpeech) {
          // Flush pre-roll ring buffer so the very first syllable is never clipped
          while (preRoll.length > 0) {
            sendPcmB64(preRoll.shift());
          }
          inSpeech = true;
        }
        sendPcmB64(b64);
      } else if (now - lastSpeechAt <= HANGOVER_MS) {
        // Trailing hangover so Gemini Live server-side VAD detects natural end-of-turn cleanly
        sendPcmB64(b64);
      } else {
        // Quiet room / watching video: stop uploading empty audio frames to save quota!
        inSpeech = false;
        preRoll.push(b64);
        if (preRoll.length > MAX_PREROLL_CHUNKS) preRoll.shift();
      }
    };

    const silentGain = this.captureCtx.createGain();
    silentGain.gain.value = 0;
    this.processorNode.connect(silentGain);
    silentGain.connect(this.captureCtx.destination);

    // Keepalive silence packet when muted OR silence-gated so 120s idle timeout doesn't drop the call
    const silentChunkB64 = uint8ToBase64(new Uint8Array(3200)); // 100ms 16kHz silence
    this.keepaliveTimer = setInterval(() => {
      if (this.setupReady && this.ws && this.ws.readyState === WebSocket.OPEN) {
        if (Date.now() - this.lastSentAudioAt > 25000) {
          sendPcmB64(silentChunkB64);
        }
      }
    }, 10000);
  }

  sendText(text) {
    const clean = String(text || "").trim();
    if (!clean || !this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.resetQuietGate();
    this.flushPlayback();
    this.ws.send(JSON.stringify({ realtimeInput: { text: clean } }));
    this.recordTurn("user", clean);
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

    if (msg.sessionResumptionUpdate) {
      const upd = msg.sessionResumptionUpdate;
      if (upd.resumable !== false && upd.newHandle) {
        this.resumptionHandle = String(upd.newHandle);
      }
    }

    if (msg.goAway) {
      this.scheduleGoAwayReconnect();
    }

    if (msg.serverContent) {
      const sc = msg.serverContent;

      // Native server-side barge-in: immediately flush queued playback audio!
      if (sc.interrupted) {
        this.resetQuietGate();
        this.flushPlayback();
        if (this.modelCaptionBuf.trim()) {
          const finalText = this.modelCaptionBuf.trim();
          this.recordTurn("model", finalText);
          this.emit("caption_model_final", {
            text: isEn ? `${finalText} (interrupted)` : `${finalText}（已被打断）`
          });
          this.modelCaptionBuf = "";
        }
        this.emit("live_interrupted");
      }

      if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
        for (const part of sc.modelTurn.parts) {
          if (part.inlineData && part.inlineData.data) {
            if (this.quietActionGate) {
              this.quietAudioQueue.push(part.inlineData.data);
              if (this.quietAudioQueue.length > 22) {
                this.releaseQuietGate();
              }
            } else {
              this.enqueuePcm24k(part.inlineData.data);
            }
          }
        }
      }

      if (sc.inputTranscription && sc.inputTranscription.text) {
        this.resetQuietGate();
        this.userCaptionBuf += sc.inputTranscription.text;
        this.emit("caption_user_live", { text: this.userCaptionBuf });
      }

      if (sc.outputTranscription && sc.outputTranscription.text) {
        // Flush user caption bubble when model starts replying
        if (this.userCaptionBuf.trim()) {
          const userFinal = this.userCaptionBuf.trim();
          this.recordTurn("user", userFinal);
          this.emit("caption_user_final", { text: userFinal });
          this.userCaptionBuf = "";
        }
        if (this.quietActionGate) {
          this.quietTextBuf += sc.outputTranscription.text;
          if (this.shouldBreakQuietGate(this.quietTextBuf)) {
            this.releaseQuietGate();
          }
        } else {
          this.modelCaptionBuf += sc.outputTranscription.text;
          this.emit("caption_model_live", { text: this.modelCaptionBuf });
        }
      }

      if (sc.turnComplete) {
        if (this.userCaptionBuf.trim()) {
          const userFinal = this.userCaptionBuf.trim();
          this.recordTurn("user", userFinal);
          this.emit("caption_user_final", { text: userFinal });
          this.userCaptionBuf = "";
        }
        if (this.quietActionGate) {
          if (this.shouldBreakQuietGate(this.quietTextBuf)) {
            this.releaseQuietGate();
          } else {
            // Silently discard polite post-action filler (audio + caption) so video watching is never interrupted
            this.resetQuietGate();
          }
        }
        if (this.modelCaptionBuf.trim()) {
          const modelFinal = this.modelCaptionBuf.trim();
          this.recordTurn("model", modelFinal);
          this.emit("caption_model_final", { text: modelFinal });
          this.modelCaptionBuf = "";
        }
      }
    }

    if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
      await this.handleToolCalls(msg.toolCall.functionCalls);
    }
  }

  async getCompactStateText() {
    return getCompactPageState({
      bridge: this.bridge,
      memoryStore: this.memoryStore,
      lang: this.lang,
      currentTabId: this.currentTabId,
      onTabId: (id) => {
        this.currentTabId = id;
      },
      onUrl: (url) => {
        if (!this.firstUrl) this.firstUrl = url;
        this.lastUrl = url;
      }
    });
  }

  async handleToolCalls(functionCalls) {
    const { functionResponses, shouldEnableQuietGate, hadBlockerOrError } = await executeLiveToolCalls({
      functionCalls,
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
      this.quietActionGate = true;
      this.quietAudioQueue = [];
      this.quietTextBuf = "";
    } else if (hadBlockerOrError) {
      this.resetQuietGate();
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
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.goAwayTimer) {
      clearTimeout(this.goAwayTimer);
      this.goAwayTimer = null;
    }
    if (this.healthyTimer) {
      clearTimeout(this.healthyTimer);
      this.healthyTimer = null;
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
    this.userStopped = true;
    this.isReconnecting = false;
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
      oldWs.__capySuperseded = true;
      try {
        oldWs.close(1000, "User stopped");
      } catch (_) {}
    }
    this.connected = false;
    this.setupReady = false;
    this.hasConnectedOnce = false;
    this.resumptionHandle = "";
    this.reconnectAttempts = 0;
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

