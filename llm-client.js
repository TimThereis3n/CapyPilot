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
      description: "给用户看的简洁状态播报或内容总结（中文）"
    },
    actions: {
      type: "array",
      description: "接下来连续执行的1~3个动作；如果status不是continue，返回空数组",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["navigate", "click", "click_xy", "hover", "type", "select_option", "scroll", "press_key", "wait"]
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
            description: "navigate填完整URL；type填输入文本；select_option填下拉框目标选项文字；scroll填down/up/top/bottom；press_key填Enter/Escape/Space/f"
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
      description: "Concise status update or page summary for the user (in English)"
    },
    actions: {
      type: "array",
      description: "1 to 3 consecutive actions to execute next; empty array if status is not continue",
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: ["navigate", "click", "click_xy", "hover", "type", "select_option", "scroll", "press_key", "wait"]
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
            description: "Full URL for navigate; text for type; target option text for select_option; down/up/top/bottom for scroll; Enter/Escape/Space/f for press_key"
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
你可以直接理解用户的文字指令或原生语音音频，结合当前网页的结构化交互元素列表（含 [IFRAME] 子帧元素，必要时附带截图）以及该网站的历史成功路径记忆，规划并执行最直接、稳妥的动作。

核心原则：
1. 【原生语音理解与即时打断】如果本次附带了用户语音音频，先在 heard_voice 中准确写出用户说的话，并立刻服从语音里的最新指令！如果用户口头说「停」「别动了」「取消」，直接将 status 设为 "done"、actions 为空并回应已停止。
2. 【高效调度与批量连跑】如果接下来的 2~3 步非常确定（例如：先在下拉框 select_option 选定「教务」，再在搜索框输入关键词并回车），可以一次在 actions 里给出 1~3 步；但只要某一步会触发页面跳转或弹出未知菜单，就先只输出到这一步。
3. 【精准操作下拉框与表单】看到 <select> 元素带 options=[...] 时，优先使用 select_option 一步选中目标选项，不要傻傻去 click 下拉框。
4. 【善用站点历史记忆】如果上下文中提供了【该网站历史成功经验】，优先参考里面已经验证过的入口名称与操作方式，一步到位。
5. 【视频网站/校园网技巧】
   - 如果用户要打开某网站但当前不在该网站，直接 navigate 到对应网址（如 B站 https://www.bilibili.com ，YouTube https://www.youtube.com ）。
   - 在 B站 等网站，顶栏「收藏」「历史」支持 hover 展开快捷列表或 click 进入；视频卡片点击后系统会自动切换到新标签页。
   - 如果用户要求「总结内容 / 看看有什么通知」，结合页面正文摘要（pageDigest）直接在 message 里给出清晰要点，然后置 status="done"。
   - 如果发现需要登录、验证码、或多个候选项不确定，置 status="ask_user" 并在 message 中简短询问。
6. 【实时纠错与视觉坐标兜底】若历史显示上一步「未触发预期变化」或元素失效，不要机械重复！请换用 hover、scroll、相邻入口，或返回 status="need_vision" 请求看一眼截图。若已附带截图且目标按钮（如 Canvas、图标、播放器按钮）不在元素列表中，可直接用 click_xy 给出视口归一化坐标 x、y（0~1000）精准点击。
7. 【严格编号】click/hover/type/select_option 只能使用当前元素列表中真实存在的 element_id（[IFRAME] 元素编号同样直接可用），绝不编造。只输出符合 JSON Schema 的 JSON。`;

const SYSTEM_PROMPT_EN = `You are CapyPilot, a native multimodal, low-latency browser automation assistant running in the user's Edge/Chrome Side Panel.
You understand text instructions or native voice audio, combine them with the active page's compact interactive element list (including [IFRAME] elements and screenshots when provided) plus per-site memory hints, and execute direct, reliable actions.

Core rules:
1. [Language & Voice Interrupts] Write all user-facing fields (thought, message, reason) in clear, concise English. If native voice audio is attached, transcribe it into heard_voice and obey it immediately. If the user says "stop" or "cancel", set status="done", actions=[], and confirm stopped.
2. [Batched Execution] If the next 2-3 steps are certain (e.g., select_option in a dropdown, then type a query and submit), batch 1-3 actions together; stop the batch at any step that triggers navigation or opens an unknown menu.
3. [Dropdowns & Forms] When a <select> element lists options=[...], prefer select_option directly instead of clicking it.
4. [Site Memory] When [Learned Site Hints] are provided, reuse verified entry labels and navigation patterns to reduce trial and error.
5. [Navigation & Summaries]
   - If the user asks to open a site you are not currently on, navigate directly (e.g. https://www.youtube.com, https://www.bilibili.com).
   - If the user asks to summarize the page or check announcements, synthesize key points from the page digest in message and set status="done".
   - If login, CAPTCHA, or an ambiguous choice is needed, set status="ask_user" and ask concisely in message.
6. [Error Correction & Visual Fallback] If history shows the previous action did not produce the expected change, do not blindly repeat it. Try hover, scroll, an alternate control, or set status="need_vision" to inspect a screenshot. When a screenshot is attached and a target (Canvas, icon, player button) is missing from the DOM list, use click_xy with normalized viewport coordinates x, y (0-1000).
7. [Valid IDs Only] For click/hover/type/select_option, only use real element_id numbers present in the current snapshot ([IFRAME] IDs work directly). Output valid JSON matching the schema only.`;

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
    body: JSON.stringify(body),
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

async function callOpenAICompatible({ apiKey, baseUrl, model, promptText, screenshot, audio, signal, lang = "zh" }) {
  const isEn = lang === "en";
  if (audio && audio.base64) {
    throw new Error(
      isEn
        ? "OpenAI-compatible mode does not support native audio upload. Switch back to Google Gemini or use Browser Speech-to-Text in Settings."
        : "当前为 OpenAI 兼容接口模式，原生音频直传仅支持 Google Gemini。请在设置中切回 Gemini，或将语音引擎切换为「浏览器语音转文字」。"
    );
  }
  const url = `${(baseUrl || "https://api.openai.com/v1").replace(/\/+$/, "")}/chat/completions`;
  const userContent = [{ type: "text", text: promptText }];
  if (screenshot && screenshot.base64) {
    userContent.push({
      type: "image_url",
      image_url: {
        url: `data:${screenshot.mimeType || "image/jpeg"};base64,${screenshot.base64}`
      }
    });
  }

  const schemaHint = isEn
    ? `\n\nReturn a strict JSON object with fields: thought(string), status("continue"|"done"|"ask_user"|"need_vision"), message(string), actions(array of {type, element_id?, x?, y?, value?, submit?, expect, reason}).`
    : `\n\n请严格返回 JSON 对象，字段必须包含：thought(string), status("continue"|"done"|"ask_user"|"need_vision"), message(string), actions(array of {type, element_id?, x?, y?, value?, submit?, expect, reason})。`;

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey.trim()}`
    },
    body: JSON.stringify({
      model: model || "gpt-4o-mini",
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: getSystemPrompt(lang) + schemaHint },
        { role: "user", content: userContent }
      ]
    }),
    signal
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg =
      (data && data.error && (data.error.message || JSON.stringify(data.error))) ||
      `HTTP ${resp.status}`;
    throw new Error(isEn ? `API request failed: ${errMsg}` : `API 调用失败: ${errMsg}`);
  }

  const text = data?.choices?.[0]?.message?.content || "";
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
        ? "Please open Settings (top-right) and enter your Gemini API Key first."
        : "请先点击右上角「设置」填入你的 Gemini API Key。"
    );
  }
  if (config.provider === "openai") {
    return callOpenAICompatible({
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

export { ACTION_PLAN_SCHEMA, extractTextFromGeminiInteraction, parseJsonSafe };
