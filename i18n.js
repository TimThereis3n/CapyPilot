// i18n.js - Lightweight Chinese / English localization for CapyPilot

export function resolveLang(pref = "auto") {
  if (pref === "zh" || pref === "en") return pref;
  const nav =
    (typeof navigator !== "undefined" && (navigator.language || navigator.userLanguage)) || "en";
  return /^zh\b/i.test(String(nav)) ? "zh" : "en";
}

export const MESSAGES = {
  zh: {
    status_ready: "就绪",
    status_need_key: "待配置 Key",
    status_enter_key: "请先填写 API Key",
    status_live: "实时语音中",
    status_connecting: "连接中…",
    status_listening: "正在聆听…",
    status_hangup: "已挂断",
    status_cleared: "已清空",
    status_saved: "已保存",

    header_library_title: "快捷任务与站点记忆",
    header_clear_title: "清空会话",
    header_settings_title: "设置",

    tab_tasks: "快捷任务",
    tab_memory: "站点记忆",
    btn_new: "新建",
    btn_current_page: "当前页",
    btn_cancel: "取消",
    btn_save: "保存",
    btn_clear_all: "清空全部",
    ph_task_title: "名称，例如：查教务通知",
    ph_task_prompt: "指令，例如：筛选教务类，总结最新通知",
    ph_task_url: "起始网址（选填）",
    empty_tasks: "暂无快捷任务，点右上角「新建」或消息旁的「存为快捷」。",
    empty_memory: "暂无记忆。完成网页操作后会自动记录常用入口路径。",
    memory_count: "{n} 条路径",
    err_task_empty: "请先填写指令内容",

    tab_basic: "常用",
    tab_voice: "语音",
    tab_advanced: "高级",
    lbl_language: "界面语言 / Language",
    opt_lang_auto: "跟随浏览器",
    opt_lang_zh: "简体中文",
    opt_lang_en: "English",
    lbl_api_key: "API Key",
    ph_api_key_gemini: "粘贴 API Key",
    ph_api_key_openai: "粘贴 API Key",
    lbl_text_model: "文字模式模型",
    opt_model_default: "gemini-helium",
    ph_openai_model: "输入或选择模型名",
    lbl_live_voice: "实时语音人声",
    btn_preview: "试听",
    lbl_island_width: "灵动岛长度",
    lbl_safe_mode: "敏感操作前确认",
    lbl_silence_gate: "省额静默门控",
    lbl_auto_vision: "页面变化自动截屏",
    hint_quota_saver: "默认仅在需要识别画面或图标时按需截屏，不说话时暂停上传空白音频。",
    lbl_voice_engine: "单句录音方式",
    opt_voice_native: "Gemini 原生音频",
    opt_voice_web: "浏览器语音识别",
    lbl_tts_enable: "文字模式下语音播报结果",
    lbl_tts_engine: "播报引擎",
    opt_tts_edge: "Edge 微软语音",
    opt_tts_gemini: "Gemini TTS",
    lbl_tts_rate: "语速",
    ph_tts_style: "语气风格，例如：自然、简短",
    lbl_custom_voice: "自定义音色",
    ph_voice_desc: "描述想要的声音特征",
    opt_female: "女声",
    opt_male: "男声",
    btn_design_voice: "生成并试听",
    ph_voice_id: "音色 ID",
    btn_reset: "重置",
    btn_mic_perm: "重新授权麦克风",
    lbl_provider: "模型服务商",
    opt_provider_gemini: "Google Gemini",
    opt_provider_deepseek: "DeepSeek",
    opt_provider_kimi: "Kimi / Moonshot",
    opt_provider_qwen: "通义千问 Qwen",
    opt_provider_zhipu: "智谱 GLM",
    opt_provider_openai: "OpenAI / 自定义兼容",
    lbl_base_url: "Base URL",
    lbl_qwen_rt_model: "实时语音模型",
    lbl_qwen_region: "百炼地域",
    opt_region_beijing: "北京",
    opt_region_singapore: "新加坡",
    lbl_qwen_workspace: "Workspace ID",
    lbl_vision_mode: "屏幕视觉策略",
    opt_vision_auto: "按需截屏",
    opt_vision_always: "每步截屏",
    opt_vision_off: "关闭截屏",
    lbl_desktop_audio: "实时语音监听电脑桌面音频",
    hint_desktop_audio: "开启实时语音时勾选共享系统音频即可监听电脑声音，助手回复时自动防回声。",
    lbl_virtual_cursor: "显示卡皮巴拉虚拟鼠标",
    hint_virtual_cursor: "在网页上平滑移动并展示点击波纹，看视频时自动隐藏。",
    link_free_key: "获取 API Key",
    btn_save_settings: "保存设置",

    confirm_default: "确认点击敏感按钮？",
    confirm_desc: "确认点击「{target}」（{reason}）？",
    btn_skip: "跳过",
    btn_continue_click: "继续点击",

    empty_title: "边聊边操控当前网页",
    empty_sub: "点左下角开启实时语音，或者直接选个快捷任务出发。",
    live_label_active: "通话中 · {voice}",
    live_label_connecting: "正在连接…",
    live_label_reconnecting: "热重连中…",
    live_mute_title: "静音或取消静音",
    live_vision_on_title: "自动看屏：已开启（点击暂停）",
    live_vision_off_title: "自动看屏：已关闭（点击开启并推送画面）",
    btn_hangup: "挂断",
    ptt_recording: "正在录音…",
    ph_prompt_idle: "输入网页指令，或点左下角开启实时语音…",
    ph_prompt_running: "执行中：直接发送新指令即可中途改道…",
    ph_prompt_live: "通话中可随时开口，或输入网址/文字补充…",
    btn_live_call: "实时语音",
    btn_live_call_title: "开启 Gemini Live 双向实时语音流",
    btn_ptt_title: "单句语音发送",
    btn_stop_title: "停止执行",
    btn_send_title: "发送（Enter）",

    msg_you_voice: "你 · 语音",
    msg_voice_cmd: "语音指令",
    msg_need_confirm: "需要确认",
    btn_save_quick: "存为快捷",
    btn_saved_quick: "已收藏",
    status_page_changed: "页面变化",
    status_reconnecting: "热重连中…",
    trace_stopped: "已停止执行",
    trace_interrupted: "已打断，正在听你说话",
    trace_reconnecting: "连接波动/即将到期，正在后台无感热重连（第 {attempt} 次）…",
    trace_reconnected: "实时语音已无感续接（已保留上下文）",
    trace_vision_pushed: "已推送实时画面 · {reason}",
    trace_auto_vision_on: "自动看屏已开启",
    trace_auto_vision_off: "自动看屏已暂停",
    trace_desktop_audio_on: "已接入电脑桌面音频监听（已启用防回声）",
    trace_desktop_audio_cancelled: "未共享桌面音频，本次仅使用麦克风",
    trace_desktop_audio_no_track: "未勾选「共享系统音频」，本次仅使用麦克风",
    trace_desktop_audio_ended: "桌面音频共享已结束，已切回仅麦克风",
    trace_memory_saved: "已记住 {host} 的常用路径",
    trace_vision_fallback: "按需看图纠错 · {reason}",
    trace_correction: "纠错 · {reason}（{detail}）",
    trace_steer: "中途改道 · {text}",
    trace_tts_fallback: "播报已回退为浏览器语音 · {msg}",
    trace_audio_sent: "已发送 {sec}s 语音指令",
    ptt_pause_to_send: "录音中，停顿 1 秒自动发送",
    stats_live: "Live 语音流 · {voice} · {actions} 动作 · {shots} 画面{auto}{desktop}",
    stats_live_auto_tag: " · 自动看屏",
    stats_live_desktop_tag: " · 桌面音频",
    stats_turns: "{calls} 轮",
    stats_actions: "{actions} 动作",
    stats_shots: "{shots} 截图",

    preview_loading: "正在试听 {voice}…",
    preview_playing: "正在播放 {voice}",
    preview_tts_loading: "正在生成试听…",
    preview_tts_playing: "试听播放中",
    preview_design_loading: "正在生成专属音色…",
    preview_design_saved: "已保存音色 {id}",
    preview_design_reset: "已切回预设音色",
    preview_phrase_live: "你好，我是 CapyPilot，随时可以帮你操作网页。",
    preview_phrase_edge: "你好，我是 CapyPilot，已经准备好帮你操作网页。",
    preview_phrase_gemini: "你好，我是 CapyPilot，现在这个声音听起来是不是自然多了？",
    tts_style_default: "自然、轻松、像朋友聊天一样简短清晰",

    voice_auto_voice: "自动优先（推荐自然语音）",
    voice_rec_native: "录音中 · 再次点击发送",
    voice_rec_web: "语音识别中…",
    voice_listening_status: "聆听中…",
    voice_sent_audio: "（原生语音指令，已发送）"
  },

  en: {
    status_ready: "Ready",
    status_need_key: "Add API Key",
    status_enter_key: "Enter API Key first",
    status_live: "Live Voice",
    status_connecting: "Connecting…",
    status_listening: "Listening…",
    status_hangup: "Call ended",
    status_cleared: "Cleared",
    status_saved: "Saved",

    header_library_title: "Quick Tasks & Site Memory",
    header_clear_title: "Clear chat",
    header_settings_title: "Settings",

    tab_tasks: "Quick Tasks",
    tab_memory: "Site Memory",
    btn_new: "New",
    btn_current_page: "This URL",
    btn_cancel: "Cancel",
    btn_save: "Save",
    btn_clear_all: "Clear all",
    ph_task_title: "Name, e.g. Check notices",
    ph_task_prompt: "Instruction, e.g. Open latest updates and summarize",
    ph_task_url: "Start URL (optional)",
    empty_tasks: "No quick tasks yet. Click New or Save beside any prompt.",
    empty_memory: "No site memory yet. Successful paths are learned automatically.",
    memory_count: "{n} paths",
    err_task_empty: "Please enter an instruction",

    tab_basic: "Basic",
    tab_voice: "Voice",
    tab_advanced: "Advanced",
    lbl_language: "Language / 界面语言",
    opt_lang_auto: "Auto",
    opt_lang_zh: "简体中文",
    opt_lang_en: "English",
    lbl_api_key: "API Key",
    ph_api_key_gemini: "Paste API Key",
    ph_api_key_openai: "Paste API Key",
    lbl_text_model: "Text Mode Model",
    opt_model_default: "gemini-helium",
    ph_openai_model: "Type or pick model ID",
    lbl_live_voice: "Live Voice",
    btn_preview: "Preview",
    lbl_island_width: "Dynamic Island Width",
    lbl_safe_mode: "Confirm sensitive actions",
    lbl_silence_gate: "Silence Gate",
    lbl_auto_vision: "Auto-Capture Screen",
    hint_quota_saver: "Captures screenshots only when needed and pauses silent audio upload.",
    lbl_voice_engine: "Push-to-Talk Input",
    opt_voice_native: "Gemini Native Audio",
    opt_voice_web: "Browser Speech API",
    lbl_tts_enable: "Read results aloud in text mode",
    lbl_tts_engine: "TTS Engine",
    opt_tts_edge: "Browser Natural Voice",
    opt_tts_gemini: "Gemini TTS",
    lbl_tts_rate: "Speed",
    ph_tts_style: "Tone, e.g. natural and concise",
    lbl_custom_voice: "Custom Voice Design",
    ph_voice_desc: "Describe the voice style you want",
    opt_female: "Female",
    opt_male: "Male",
    btn_design_voice: "Create & Preview",
    ph_voice_id: "Voice ID",
    btn_reset: "Reset",
    btn_mic_perm: "Re-authorize Microphone",
    lbl_provider: "Provider",
    opt_provider_gemini: "Google Gemini",
    opt_provider_deepseek: "DeepSeek",
    opt_provider_kimi: "Kimi / Moonshot",
    opt_provider_qwen: "Qwen",
    opt_provider_zhipu: "Zhipu GLM",
    opt_provider_openai: "OpenAI / Custom",
    lbl_base_url: "Base URL",
    lbl_qwen_rt_model: "Realtime Voice Model",
    lbl_qwen_region: "Region",
    opt_region_beijing: "Beijing",
    opt_region_singapore: "Singapore",
    lbl_qwen_workspace: "Workspace ID",
    lbl_vision_mode: "Screen Vision Mode",
    opt_vision_auto: "On-demand",
    opt_vision_always: "Every step",
    opt_vision_off: "Off",
    lbl_desktop_audio: "Monitor desktop / system audio in Live Voice",
    hint_desktop_audio: "Check \"Share system audio\" when starting Live Voice; auto-muted during replies.",
    lbl_virtual_cursor: "Show Capybara virtual cursor",
    hint_virtual_cursor: "Glides and ripples during actions; auto-hides during video playback.",
    link_free_key: "Get API Key",
    btn_save_settings: "Save",

    confirm_default: "Confirm sensitive action?",
    confirm_desc: "Confirm clicking \"{target}\" ({reason})?",
    btn_skip: "Skip",
    btn_continue_click: "Continue",

    empty_title: "Talk to control this tab",
    empty_sub: "Start Live Voice below, or pick a quick task to launch.",
    live_label_active: "Live · {voice}",
    live_label_connecting: "Connecting…",
    live_label_reconnecting: "Reconnecting…",
    live_mute_title: "Mute or unmute microphone",
    live_vision_on_title: "Auto-Vision: ON (click to pause)",
    live_vision_off_title: "Auto-Vision: OFF (click to enable & push screen)",
    btn_hangup: "End",
    ptt_recording: "Recording…",
    ph_prompt_idle: "Type a browser task, or tap Live Voice…",
    ph_prompt_running: "Running: send a message anytime to steer…",
    ph_prompt_live: "Live call active: speak anytime or type a URL/note…",
    btn_live_call: "Live Voice",
    btn_live_call_title: "Start Gemini Live real-time bidirectional voice stream",
    btn_ptt_title: "Single-shot voice command",
    btn_stop_title: "Stop",
    btn_send_title: "Send (Enter)",

    msg_you_voice: "You · Voice",
    msg_voice_cmd: "Voice command",
    msg_need_confirm: "Input needed",
    btn_save_quick: "Save",
    btn_saved_quick: "Saved",
    status_page_changed: "Page changed",
    status_reconnecting: "Reconnecting…",
    trace_stopped: "Execution stopped",
    trace_interrupted: "Interrupted — listening to you",
    trace_reconnecting: "Refreshing Live session seamlessly (attempt {attempt})…",
    trace_reconnected: "Live Voice seamlessly reconnected (context preserved)",
    trace_vision_pushed: "Screen frame sent · {reason}",
    trace_auto_vision_on: "Auto-Vision enabled",
    trace_auto_vision_off: "Auto-Vision paused",
    trace_desktop_audio_on: "Desktop audio monitoring active (auto echo-guard on)",
    trace_desktop_audio_cancelled: "Desktop audio share skipped — using mic only",
    trace_desktop_audio_no_track: "No audio track shared (check \"Share system audio\") — using mic only",
    trace_desktop_audio_ended: "Desktop audio sharing ended — mic still active",
    trace_memory_saved: "Learned path on {host}",
    trace_vision_fallback: "Vision check · {reason}",
    trace_correction: "Correction · {reason} ({detail})",
    trace_steer: "Steered · {text}",
    trace_tts_fallback: "Fell back to browser voice · {msg}",
    trace_audio_sent: "Sent {sec}s voice command",
    ptt_pause_to_send: "Recording — pause 1s to auto-send",
    stats_live: "Live · {voice} · {actions} actions · {shots} frames{auto}{desktop}",
    stats_live_auto_tag: " · Auto-Vision",
    stats_live_desktop_tag: " · Desktop Audio",
    stats_turns: "{calls} turns",
    stats_actions: "{actions} actions",
    stats_shots: "{shots} shots",

    preview_loading: "Previewing {voice}…",
    preview_playing: "Playing {voice}",
    preview_tts_loading: "Generating preview…",
    preview_tts_playing: "Playing preview",
    preview_design_loading: "Designing custom voice…",
    preview_design_saved: "Saved voice {id}",
    preview_design_reset: "Switched back to preset voice",
    preview_phrase_live: "Hi, I'm CapyPilot, ready to help you browse.",
    preview_phrase_edge: "Hi, I'm CapyPilot, ready to help control your browser.",
    preview_phrase_gemini: "Hi, I'm CapyPilot. How does this voice sound?",
    tts_style_default: "natural, relaxed, concise and conversational",

    voice_auto_voice: "Auto (Best natural voice)",
    voice_rec_native: "Recording · tap again to send",
    voice_rec_web: "Listening…",
    voice_listening_status: "Listening…",
    voice_sent_audio: "(Voice command sent)"
  }
};

export function t(lang, key, vars = {}) {
  const dict = MESSAGES[lang] || MESSAGES.en;
  let str = dict[key] ?? MESSAGES.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, String(v ?? ""));
  }
  return str;
}

export function applyStaticI18n(root, lang) {
  if (!root) return;
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  }
  root.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(lang, key);
  });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    if (key) el.setAttribute("placeholder", t(lang, key));
  });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const key = el.getAttribute("data-i18n-title");
    if (key) el.setAttribute("title", t(lang, key));
  });
  root.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    const key = el.getAttribute("data-i18n-aria");
    if (key) el.setAttribute("aria-label", t(lang, key));
  });
}

export function getDefaultQuickTasksForLang(lang) {
  if (lang === "en") {
    return [
      {
        id: "preset-yt-wl",
        title: "Play YouTube Watch Later",
        prompt: "Open my Watch Later or saved playlist and play the first video",
        startUrl: "https://www.youtube.com"
      },
      {
        id: "preset-current-entry",
        title: "Find main links on this page",
        prompt: "Find the main navigation, favorites, or key entry on this page and open it",
        startUrl: ""
      },
      {
        id: "preset-bili-fav",
        title: "Bilibili Favorites Latest Video",
        prompt: "Open my Bilibili favorites and play the latest saved video",
        startUrl: "https://www.bilibili.com"
      }
    ];
  }
  return [
    {
      id: "preset-bili-fav",
      title: "B站收藏夹看最新视频",
      prompt: "进入我的收藏夹，点开最新收藏的第一个视频开始播放",
      startUrl: "https://www.bilibili.com"
    },
    {
      id: "preset-yt-wl",
      title: "YouTube 稍后观看",
      prompt: "进入收藏的播放列表或稍后观看，播放第一个视频",
      startUrl: "https://www.youtube.com"
    },
    {
      id: "preset-current-entry",
      title: "当前网页找主要入口",
      prompt: "在当前网页里帮我找到收藏夹、个人中心或主要栏目入口并点进去",
      startUrl: ""
    }
  ];
}
