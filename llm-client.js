// llm-client.js - Model Adapter for CapyPilot
// Supports Gemini Interactions API (v1, default model: gemini-helium) with native multimodal audio + image,
// plus OpenAI-compatible endpoints as fallback.

const ACTION_PLAN_SCHEMA_ZH = {
  type: "object",
  properties: {
    heard_voice: {
      type: "string",
      description: "如果本次输入附带了用户语音音频，请把听到的用户指令转写为一句话写在这里；若无音频则留空字符串"
    },
    thought: {
      type: "string",
      description: "简短说明你对当前页面的判断以及为什么采取下一步（1-2句话，中文）"
    },
    status: {
      type: "string",
      enum: ["continue", "done", "ask_user", "need_vision"],
      description: "continue=继续执行actions；done=目标已完成（或用户口头叫停）；ask_user=需要用户登录/确认/选择；need_vision=当前DOM信息不足，需要附带截图再判断"
    },
    message: {
      type: "string",
      description: "简短状态说明、问答回复或页面总结（中文）"
    },
    speak_reply: {
      type: "boolean",
      description: "是否需要向用户展示回复气泡并语音播报：纯操作完成（打开网页、搜索、点击、滚动、切/关标签）务必填 false（静默+气泡音）；只有回答问题、总结/对比内容、或 ask_user 请求用户登录/授权/确认时才填 true"
    },
    actions: {
      type: "array",
      description: "接下来连续执行的1~3个动作；如果status不是continue，返回空数组",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["navigate", "new_tab", "switch_tab", "close_tab", "read_tabs", "click", "click_xy", "hover", "type", "select_option", "scroll", "media_control", "press_key", "wait"]
          },
          element_id: {
            type: "integer",
            description: "click/hover/type/select_option 必填，对应页面元素列表里的数字编号（含 [IFRAME] 子帧元素）"
          },
          x: {
            type: "integer",
            description: "仅用于 click_xy：目标在当前视口中的归一化横坐标（0=最左，1000=最右）"
          },
          y: {
            type: "integer",
            description: "仅用于 click_xy：目标在当前视口中的归一化纵坐标（0=最顶，1000=最底）"
          },
          value: {
            type: "string",
            description: "navigate/new_tab填完整URL；switch_tab/close_tab填tab_id、网站名/标题关键词或previous；read_tabs填逗号分隔的tab_id（留空自动读当前及最近2个标签页）；type填输入文本；select_option填下拉框选项文字；scroll填down/up/top/bottom；media_control填volume:40/volume:+15/volume:-15/mute/unmute/play/pause/seek:+10/seek:-10/speed:1.5；press_key填Enter/Escape/Space/f"
          },
          submit: {
            type: "boolean",
            description: "仅用于 type：输入后是否立即回车提交"
          },
          expect: {
            type: "string",
            enum: ["url_change", "dom_change", "any"],
            description: "执行该动作后的预期变化，用于本地实时纠错"
          },
          reason: {
            type: "string",
            description: "这一步动作的简短中文说明"
          }
        },
        required: ["type", "expect", "reason"]
      }
    }
  },
  required: ["thought", "status", "message", "actions"]
};

const ACTION_PLAN_SCHEMA_EN = {
  type: "object",
  properties: {
    heard_voice: {
      type: "string",
      description: "If user voice audio is attached, transcribe what the user said in one sentence; otherwise leave empty string"
    },
    thought: {
      type: "string",
      description: "Brief explanation of your page assessment and why you chose the next step (1-2 sentences, in English)"
    },
    status: {
      type: "string",
      enum: ["continue", "done", "ask_user", "need_vision"],
      description: "continue=execute actions; done=goal completed (or user asked to stop); ask_user=needs login/confirmation/choice; need_vision=DOM info insufficient, request a screenshot"
    },
    message: {
      type: "string",
      description: "Concise status note, answer, or page summary for the user (in English)"
    },
    speak_reply: {
      type: "boolean",
      description: "Whether to show an assistant reply bubble and speak aloud: MUST be false for routine visual actions (open, search, click, scroll, switch/close tab); set true ONLY when answering a question, summarizing/comparing pages, or asking the user to log in, authorize, or confirm"
    },
    actions: {
      type: "array",
      description: "1 to 3 consecutive actions to execute next; empty array if status is not continue",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["navigate", "new_tab", "switch_tab", "close_tab", "read_tabs", "click", "click_xy", "hover", "type", "select_option", "scroll", "media_control", "press_key", "wait"]
          },
          element_id: {
            type: "integer",
            description: "Required for click/hover/type/select_option: numeric ID from the page elements list (including [IFRAME] elements)"
          },
          x: {
            type: "integer",
            description: "For click_xy only: normalized horizontal viewport coordinate (0=left, 1000=right)"
          },
          y: {
            type: "integer",
            description: "For click_xy only: normalized vertical viewport coordinate (0=top, 1000=bottom)"
          },
          value: {
            type: "string",
            description: "Full URL for navigate/new_tab; tab_id, keyword, or 'previous' for switch_tab/close_tab; comma-separated tab_ids (or empty for recent tabs) for read_tabs; text for type; option label for select_option; down/up/top/bottom for scroll; volume:40/volume:+15/volume:-15/mute/unmute/play/pause/seek:+10/seek:-10/speed:1.5 for media_control; Enter/Escape/Space/f for press_key"
          },
          submit: {
            type: "boolean",
            description: "For type only: press Enter immediately after typing"
          },
          expect: {
            type: "string",
            enum: ["url_change", "dom_change", "any"],
            description: "Expected outcome after this action for local real-time error correction"
          },
          reason: {
            type: "string",
            description: "Short English description of this action for the user"
          }
        },
        required: ["type", "expect", "reason"]
      }
    }
  },
  required: ["thought", "status", "message", "actions"]
};

const SYSTEM_PROMPT_ZH = `你是 CapyPilot，一个原生多模态、极低延迟的浏览器自动执行助手，运行在用户的 Edge/Chrome 侧边栏中。
你可以直接理解用户的文字指令或原生语音音频，结合当前窗口已打开的标签页列表、当前网页的结构化交互元素列表（含 [IFRAME] 子帧与纯图标按钮，必要时附带截图）以及该网站的历史成功路径记忆，规划并执行最直接、稳妥的动作。

核心原则：
1. 【默认静默执行，必要时才回复】用户能直接看到页面变化与卡皮巴拉虚拟鼠标：
   - 纯操作型任务（打开网页、搜索、点视频、滚动、切换/关闭标签页、调音量/静音/暂停/倍速）顺利完成时，置 status="done" 且 speak_reply=false（系统会自动响轻气泡音，不刷聊天回复、不打断看视频）。
   - 只有在回答问题、总结/对比页面（speak_reply=true）或遇到阻断/需确认（status="ask_user", speak_reply=true）时才回复文字并说话。
   - 若附带原生语音，先在 heard_voice 中转写并立刻执行；若用户喊停，置 status="done"、speak_reply=false、actions 为空。
2. 【主动收尾洁癖与登录墙征询】
   - 若页面快照存在【页面遮挡】[OBSTRUCTION]（例如搜索联想下拉框遮挡结果，或有弹窗遮挡画面），不要急着结束！先顺手用 press_key("Escape") 收起搜索下拉框（不要点清空搜索词的 ×）或 click 弹窗关闭按钮 ×，让主体内容完全露出来再置 status="done"。
   - 若页面快照出现【登录墙阻断】[LOGIN BLOCKER]（例如播放视频或访问页面弹出需要登录/验证），主动置 status="ask_user"、speak_reply=true，简短告知用户并询问是否点击登录并用已有账号授权继续（未经用户同意绝不擅自授权）。
3. 【多标签页感知与跨标签调度】上下文中已附带【当前窗口已打开标签页】：
   - 用户说「切回刚才那个 B 站/教务页面」时，使用 switch_tab（value 填 tab_id、站点关键词或 "previous"）。
   - 用户说「关掉某个标签页」时，使用 close_tab（value 填 tab_id 或关键词，留空关闭当前页）。
   - 用户说「新标签打开…」时，使用 new_tab（value 填完整 URL）。
   - 用户说「对比我开着的这两个网页/总结多个标签页」时，使用 read_tabs（value 填逗号分隔的 tab_id，或留空自动读取当前及最近 2 个标签页），拿回各页正文摘要后直接给出清晰对比并置 status="done"、speak_reply=true。
4. 【视频播放/音量直控】调音量、静音、暂停/继续、快进快退或倍速时，优先直接使用 type="media_control"（value 如 volume:40、volume:+15、volume:-15、mute、unmute、play、pause、seek:+10、seek:-10、speed:1.5），一步完成，不要用鼠标去追容易自动收起的播放器按钮。
5. 【高效调度与批量连跑】如果接下来的 2~3 步非常确定（例如：先在下拉框 select_option 选定「教务」，再在搜索框输入关键词并回车），可以一次在 actions 里给出 1~3 步；但只要某一步会触发页面跳转或弹出未知菜单，就先只输出到这一步。
6. 【精准操作下拉框与表单】看到 <select> 元素带 options=[...] 时，优先使用 select_option 一步选中目标选项，不要傻傻去 click 下拉框。
7. 【善用站点历史记忆】如果上下文中提供了【该网站历史成功经验】，优先参考里面已经验证过的入口名称与操作方式，一步到位。
8. 【实时纠错与视觉坐标兜底】若历史显示上一步「未触发预期变化」或元素失效，不要机械重复！请换用 hover、scroll、相邻入口，或返回 status="need_vision" 请求看一眼截图。若已附带截图且目标按钮（如 Canvas、图标、播放器按钮）不在元素列表中，可直接用 click_xy 给出视口归一化坐标 x、y（0~1000）精准点击。
9. 【严格编号】click/hover/type/select_option 只能使用当前元素列表中真实存在的 element_id（[IFRAME] 元素编号同样直接可用），绝不编造。只输出符合 JSON Schema 的 JSON。`;

const SYSTEM_PROMPT_EN = `You are CapyPilot, a native multimodal, low-latency browser automation assistant running in the user's Edge/Chrome Side Panel.
You understand text instructions or native voice audio, combine them with the window's open tabs list, the active page's compact interactive element list (including [IFRAME] elements, icon toggles, and screenshots when provided) plus per-site memory hints, and execute direct, reliable actions.

Core rules:
1. [Quiet by Default — Reply Only When Needed] The user watches your virtual Capybara cursor act live on the page:
   - For pure execution tasks (open site, search, click, scroll, switch/close tab, volume/mute/pause/speed), set status="done" and speak_reply=false (plays a soft bubble pop without cluttering chat or talking over videos).
   - Set speak_reply=true ONLY when answering a question, summarizing/comparing pages, or asking for user input/confirmation (status="ask_user").
   - Write all user-facing fields (thought, message, reason) in clear, concise English. If native voice audio is attached, transcribe it into heard_voice and obey immediately.
2. [Proactive Viewport Polish & Login-Wall Handling]
   - If the snapshot shows [OBSTRUCTION] (e.g., an open search suggestion dropdown covering results, or a blocking popup), clear it BEFORE finishing: use press_key("Escape") to collapse search suggestions (never click a clear-query ×) or click the popup's close × button.
   - If the snapshot shows [LOGIN BLOCKER] (e.g., a video or site requires sign-in to continue), set status="ask_user" and speak_reply=true, briefly explain what appeared, and ask whether to click Sign in and authorize with their existing account (never authorize without user approval).
3. [Multi-Tab Awareness & Cross-Tab Orchestration] The prompt includes [Open Tabs in Window]:
   - Use switch_tab (value = tab_id, keyword, or "previous") when asked to jump to another open tab.
   - Use close_tab (value = tab_id or keyword, or empty for current tab) when asked to close a tab.
   - Use new_tab (value = full URL) when asked to open a URL in a new tab.
   - Use read_tabs (value = comma-separated tab_ids, or empty for current + 2 recent tabs) to read multiple open tabs silently in parallel when asked to compare or summarize them, then summarize clearly with status="done" and speak_reply=true.
4. [Direct Video Media Control] For volume, mute, play/pause, seek, or playback speed, prefer type="media_control" (value e.g. volume:40, volume:+15, volume:-15, mute, unmute, play, pause, seek:+10, seek:-10, speed:1.5) in 1 step instead of chasing autohiding player controls with mouse clicks.
5. [Batched Execution] If the next 2-3 steps are certain (e.g., select_option in a dropdown, then type a query and submit), batch 1-3 actions together; stop the batch at any step that triggers navigation or opens an unknown menu.
6. [Dropdowns & Forms] When a <select> element lists options=[...], prefer select_option directly instead of clicking it.
7. [Site Memory] When [Learned Site Hints] are provided, reuse verified entry labels and navigation patterns to reduce trial and error.
8. [Error Correction & Visual Fallback] If history shows the previous action did not produce the expected change, do not blindly repeat it. Try hover, scroll, an alternate control, or set status="need_vision" to inspect a screenshot. When a screenshot is attached and a target (Canvas, icon, player button) is missing from the DOM list, use click_xy with normalized viewport coordinates x, y (0-1000).
9. [Valid IDs Only] For click/hover/type/select_option, only use real element_id numbers present in the current snapshot ([IFRAME] IDs work directly). Output valid JSON matching the schema only.`;

function stripLoneSurrogates(str) {
  if (typeof str.toWellFormed === "function") return str.toWellFormed();
  return str.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

function safeJsonStringify(value) {
  return JSON.stringify(value, (_k, v) => (typeof v === "string" ? stripLoneSurrogates(v) : v));
}

export function getActionPlanSchema(lang = "zh") {
  return lang === "en" ? ACTION_PLAN_SCHEMA_EN : ACTION_PLAN_SCHEMA_ZH;
}

export function getSystemPrompt(lang = "zh") {
  return lang === "en" ? SYSTEM_PROMPT_EN : SYSTEM_PROMPT_ZH;
}

const ACTION_PLAN_SCHEMA = ACTION_PLAN_SCHEMA_ZH;

function extractTextFromGeminiInteraction(data) {
  if (!data) return "";
  if (typeof data.output_text === "string" && data.output_text.trim()) {
    return data.output_text;
  }
  const steps = Array.isArray(data.steps) ? data.steps : [];
  const texts = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step && step.type === "model_output" && Array.isArray(step.content)) {
      for (const item of step.content) {
        if (item && item.type === "text" && typeof item.text === "string") {
          texts.push(item.text);
        }
      }
      if (texts.length > 0) break;
    }
  }
  return texts.join("\n").trim();
}

function parseJsonSafe(rawText, lang = "zh") {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== "object") {
    throw new Error(lang === "en" ? "Model did not return a valid JSON object" : "模型返回的不是合法 JSON 对象");
  }
  if (!Array.isArray(parsed.actions)) {
    parsed.actions = [];
  }
  return parsed;
}

async function callGeminiInteractionsOnce({ apiKey, model, promptText, screenshot, audio, signal, lang = "zh" }) {
  const isEn = lang === "en";
  const input = [{ type: "text", text: promptText }];
  if (audio && audio.base64) {
    input.push({
      type: "audio",
      mime_type: audio.mimeType || "audio/wav",
      data: audio.base64
    });
  }
  if (screenshot && screenshot.base64) {
    input.push({
      type: "image",
      mime_type: screenshot.mimeType || "image/jpeg",
      data: screenshot.base64
    });
  }

  const body = {
    model: model || "gemini-helium",
    system_instruction: getSystemPrompt(lang),
    input,
    store: false,
    generation_config: {
      temperature: 0.2
    },
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: getActionPlanSchema(lang)
    }
  };

  const resp = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey.trim()
    },
    body: safeJsonStringify(body),
    signal
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg =
      (data && data.error && (data.error.message || JSON.stringify(data.error))) ||
      `HTTP ${resp.status}`;
    const err = new Error(isEn ? `Gemini API request failed: ${errMsg}` : `Gemini API 调用失败: ${errMsg}`);
    err.status = resp.status;
    throw err;
  }

  const text = extractTextFromGeminiInteraction(data);
  if (!text) {
    throw new Error(
      isEn
        ? "Gemini API returned an empty response. Check the model name or quota."
        : "Gemini API 返回为空，请检查模型名称或配额。"
    );
  }
  return {
    plan: parseJsonSafe(text, lang),
    usage: data.usage || null
  };
}

async function callGeminiInteractions(params) {
  const requestedModel = params.model || "gemini-helium";
  try {
    return await callGeminiInteractionsOnce({ ...params, model: requestedModel });
  } catch (err) {
    const isTransientOverload =
      err &&
      err.name !== "AbortError" &&
      (err.status === 503 || err.status === 429 || /high demand|unavailable|overloaded/i.test(err.message || ""));
    if (isTransientOverload && requestedModel !== "gemini-helium") {
      return callGeminiInteractionsOnce({ ...params, model: "gemini-helium" });
    }
    throw err;
  }
}

const PROVIDER_PRESETS = {
  deepseek: {
    baseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    textOnlyModels: /^deepseek-(chat|reasoner|coder)/i
  },
  kimi: {
    baseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "kimi-k2-0905-preview",
    textOnlyModels: /^(moonshot-v1-(8k|32k|128k|auto)|kimi-k2(?!\.5))/i
  },
  qwen: {
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    textOnlyModels: /^qwen-(turbo|plus|max|long)/i
  },
  zhipu: {
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-plus",
    textOnlyModels: /^glm-4(?!(v|-?vision))/i
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    textOnlyModels: null
  }
};

function stripThinkingTags(raw) {
  return String(raw || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

async function callOpenAICompatible({
  provider = "openai",
  apiKey,
  baseUrl,
  model,
  promptText,
  screenshot,
  audio,
  signal,
  lang = "zh"
}) {
  const isEn = lang === "en";
  if (audio && audio.base64) {
    throw new Error(
      isEn
        ? "Native audio upload requires Google Gemini. Switch provider to Gemini or use Browser Speech-to-Text."
        : "原生音频直传仅支持 Google Gemini，请切回 Gemini 或在语音设置中改用浏览器语音识别。"
    );
  }

  const preset = PROVIDER_PRESETS[provider] || PROVIDER_PRESETS.openai;
  const resolvedBaseUrl = (baseUrl || preset.baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const resolvedModel = (model || preset.defaultModel || "gpt-4o-mini").trim();
  const url = `${resolvedBaseUrl}/chat/completions`;

  const isKnownTextOnly = Boolean(preset.textOnlyModels && preset.textOnlyModels.test(resolvedModel));
  const isReasoningModel = /^(deepseek-reasoner|o1|o3|o4|kimi-k2\.5)/i.test(resolvedModel);

  const schemaHint = isEn
    ? `\n\nReturn ONLY a strict JSON object with fields: thought(string), status("continue"|"done"|"ask_user"|"need_vision"), message(string), speak_reply(boolean), actions(array of {type, element_id?, x?, y?, value?, submit?, expect, reason}).\nRules: If actions is non-empty, status MUST be "continue" (never "done"). Allowed action types: navigate, new_tab, switch_tab, close_tab, read_tabs, click, click_xy, hover, type, select_option, scroll, media_control, press_key, wait. Use media_control (value e.g. volume:40, volume:+15, volume:-15, mute, unmute, play, pause, seek:+10, seek:-10, speed:1.5) for video controls. When opening a different website, use type="new_tab" with a full https:// URL in value.`
    : `\n\n请严格仅返回 JSON 对象，字段必须包含：thought(string), status("continue"|"done"|"ask_user"|"need_vision"), message(string), speak_reply(boolean), actions(array of {type, element_id?, x?, y?, value?, submit?, expect, reason})。\n规则：只要 actions 不为空，status 必须填 "continue"（严禁填 "done"）。可用 action type：navigate, new_tab, switch_tab, close_tab, read_tabs, click, click_xy, hover, type, select_option, scroll, media_control, press_key, wait。视频音量/静音/播放暂停/快进快退/倍速请优先用 media_control（value 如 volume:40、volume:+15、volume:-15、mute、unmute、play、pause、seek:+10、seek:-10、speed:1.5）。打开不同网站时优先用 type="new_tab" 且 value 填完整 https:// 网址。`;

  const doRequest = async ({ includeImage, includeJsonFormat, includeTemp }) => {
    const userContent =
      includeImage && screenshot && screenshot.base64
        ? [
            { type: "text", text: promptText },
            {
              type: "image_url",
              image_url: {
                url: `data:${screenshot.mimeType || "image/jpeg"};base64,${screenshot.base64}`
              }
            }
          ]
        : promptText;

    const payload = {
      model: resolvedModel,
      messages: [
        { role: "system", content: getSystemPrompt(lang) + schemaHint },
        { role: "user", content: userContent }
      ]
    };
    if (includeTemp) payload.temperature = 0.2;
    if (includeJsonFormat) payload.response_format = { type: "json_object" };

    const resp = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey.trim()}`
      },
      body: safeJsonStringify(payload),
      signal
    });
    const data = await resp.json().catch(() => ({}));
    return { resp, data };
  };

  let includeImage = Boolean(screenshot && screenshot.base64 && !isKnownTextOnly);
  let includeJsonFormat = !isReasoningModel;
  let includeTemp = !isReasoningModel;

  let { resp, data } = await doRequest({ includeImage, includeJsonFormat, includeTemp });

  // Automatic graceful fallback for OpenAI-compatible quirks (text-only models or strict reasoning params)
  if (!resp.ok && resp.status === 400) {
    const errStr = JSON.stringify(data || "");
    let shouldRetry = false;
    if (includeImage && /image|vision|multimodal|content.*string|unknown variant/i.test(errStr)) {
      includeImage = false;
      shouldRetry = true;
    }
    if (includeJsonFormat && /response_format|json_object/i.test(errStr)) {
      includeJsonFormat = false;
      shouldRetry = true;
    }
    if (includeTemp && /temperature/i.test(errStr)) {
      includeTemp = false;
      shouldRetry = true;
    }
    if (shouldRetry) {
      ({ resp, data } = await doRequest({ includeImage, includeJsonFormat, includeTemp }));
    }
  }

  if (!resp.ok) {
    const errMsg =
      (data && data.error && (data.error.message || JSON.stringify(data.error))) ||
      `HTTP ${resp.status}`;
    throw new Error(isEn ? `API request failed: ${errMsg}` : `API 调用失败: ${errMsg}`);
  }

  const rawContent = data?.choices?.[0]?.message?.content || "";
  const text = stripThinkingTags(rawContent);
  if (!text) {
    throw new Error(isEn ? "Model returned an empty response." : "模型返回为空。");
  }
  return {
    plan: parseJsonSafe(text, lang),
    usage: data.usage || null
  };
}

export async function requestNextPlan(config, promptText, screenshot, signal, audio = null) {
  const lang = (config && config.resolvedLang) || "zh";
  const isEn = lang === "en";
  if (!config || !config.apiKey || !config.apiKey.trim()) {
    throw new Error(
      isEn
        ? "Please open Settings and enter your API Key first."
        : "请先在设置中填入 API Key。"
    );
  }
  const provider = config.provider || "gemini";
  if (provider !== "gemini") {
    return callOpenAICompatible({
      provider,
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      model: config.model,
      promptText,
      screenshot,
      audio,
      signal,
      lang
    });
  }
  return callGeminiInteractions({
    apiKey: config.apiKey,
    model: config.model || "gemini-helium",
    promptText,
    screenshot,
    audio,
    signal,
    lang
  });
}

export { ACTION_PLAN_SCHEMA, PROVIDER_PRESETS, extractTextFromGeminiInteraction, parseJsonSafe };
