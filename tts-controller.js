// tts-controller.js - Natural Voice Output for CapyPilot
// Mode 1: Edge/Browser Natural Neural Voices (auto-prefers Microsoft Xiaoxiao/Yunxi Natural over robotic SAPI voices)
// Mode 2: Gemini 3.8 Flash-Lite TTS (prebuilt expressive voices + turn-level style + Voice Design custom personas)
// Both modes support instant cancellation (barge-in) the moment the user speaks or stops execution.

export const GEMINI_PRESET_VOICES = [
  { id: "Kore", label: "Kore（清澈自然女声）" },
  { id: "Aoede", label: "Aoede（温柔知性女声）" },
  { id: "Leda", label: "Leda（轻快年轻女声）" },
  { id: "Zephyr", label: "Zephyr（明亮活泼女声）" },
  { id: "Puck", label: "Puck（阳光自然男声）" },
  { id: "Fenrir", label: "Fenrir（沉稳磁性男声）" }
];

export function scoreBrowserVoice(voice, uiLang = "zh") {
  if (!voice) return -1;
  const name = String(voice.name || "");
  const lang = String(voice.lang || "").toLowerCase();
  let score = 0;

  if (uiLang === "en") {
    if (lang.startsWith("en-us") || lang.startsWith("en_us")) score += 100;
    else if (lang.startsWith("en")) score += 80;
    else score += 10;

    if (/natural/i.test(name)) score += 80;
    if (/online/i.test(name)) score += 30;
    if (/aria|jenny|guy|ava|andrew|emma/i.test(name)) score += 22;
    return score;
  }

  if (lang.startsWith("zh-cn") || lang.startsWith("zh_cn") || lang === "zh") score += 100;
  else if (lang.startsWith("zh")) score += 70;
  else score += 10;

  // Strongly prefer Microsoft Edge Online Natural neural voices over legacy robotic SAPI voices
  if (/natural/i.test(name)) score += 80;
  if (/online/i.test(name)) score += 30;
  if (/xiaoxiao|晓晓/i.test(name)) score += 25;
  else if (/yunxi|云希/i.test(name)) score += 22;
  else if (/xiaoyi|晓伊|yunjian|云健|yunyang|云扬/i.test(name)) score += 18;

  // Penalize legacy robotic Windows desktop voices when natural voices exist
  if (/huihui|kangkang|yaoyao/i.test(name) && !/natural/i.test(name)) score -= 40;

  return score;
}

export function sortBrowserVoices(voices, uiLang = "zh") {
  return [...(voices || [])]
    .filter((v) => v && v.name)
    .sort((a, b) => scoreBrowserVoice(b, uiLang) - scoreBrowserVoice(a, uiLang));
}

export function extractAudioFromGeminiInteraction(data) {
  if (!data) return null;
  if (data.output_audio && data.output_audio.data) {
    return {
      data: data.output_audio.data,
      mimeType: data.output_audio.mime_type || "audio/wav"
    };
  }
  const steps = Array.isArray(data.steps) ? data.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step && step.type === "model_output" && Array.isArray(step.content)) {
      for (let j = step.content.length - 1; j >= 0; j--) {
        const item = step.content[j];
        if (item && item.type === "audio" && item.data) {
          return {
            data: item.data,
            mimeType: item.mime_type || "audio/wav"
          };
        }
      }
    }
  }
  return null;
}

export async function synthesizeGeminiTts({
  apiKey,
  text,
  voice = "Kore",
  style = "",
  model = "gemini-3.8-flash-lite-tts",
  lang = "zh",
  signal
}) {
  const isEn = lang === "en";
  if (!apiKey || !apiKey.trim()) {
    throw new Error(isEn ? "Please enter your Gemini API Key in Settings first." : "请先在设置中填写 Gemini API Key。");
  }

  const effectiveStyle =
    String(style || "").trim() ||
    (isEn ? "natural, relaxed, concise and conversational" : "自然、轻松、像朋友聊天一样简短清晰");

  const contentItem = {
    type: "text",
    text: String(text || "").slice(0, 220)
  };
  if (effectiveStyle) {
    contentItem.annotations = [
      {
        type: "speech_metadata",
        style: effectiveStyle
      }
    ];
  }

  const body = {
    model,
    input: [
      {
        type: "user_input",
        content: [contentItem]
      }
    ],
    response_format: { type: "audio" },
    generation_config: {
      speech_config: [{ voice: String(voice || "Kore").trim() }]
    }
  };

  const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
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
    throw new Error(isEn ? `Gemini TTS failed: ${errMsg}` : `Gemini TTS 失败: ${errMsg}`);
  }

  const audio = extractAudioFromGeminiInteraction(data);
  if (!audio || !audio.data) {
    throw new Error(isEn ? "Gemini TTS returned no audio data." : "Gemini TTS 未返回音频数据。");
  }
  return audio;
}

export async function createGeminiDesignedVoice({
  apiKey,
  description,
  displayName = "CapyPilot Custom Voice",
  gender = "female",
  languageCode = "zh-CN",
  model = "gemini-3.8-flash-lite-tts",
  lang = "zh"
}) {
  const isEn = lang === "en";
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      isEn ? "Please enter your Gemini API Key first to design a custom voice." : "请先填写 Gemini API Key 才能创建自定义音色。"
    );
  }
  const prompt = String(description || "").trim();
  if (!prompt) {
    throw new Error(
      isEn
        ? "Please describe the voice style you want (e.g., warm natural young female voice, clear and friendly)."
        : "请先输入你想要的声音描述（例如：温暖自然的年轻女声，中文口语流畅）。"
    );
  }

  const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/voices", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey.trim()
    },
    body: JSON.stringify({
      store: true,
      voice: {
        model,
        type: "prompted",
        display_name: displayName,
        gender,
        language_code: languageCode,
        prompted: {
          input: prompt
        }
      }
    })
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const errMsg =
      (data && data.error && (data.error.message || JSON.stringify(data.error))) ||
      `HTTP ${resp.status}`;
    throw new Error(isEn ? `Custom voice design failed: ${errMsg}` : `自定义音色生成失败: ${errMsg}`);
  }

  return {
    id: data.id,
    displayName: data.display_name || displayName,
    sampleAudio:
      data.sample_audio && data.sample_audio.data
        ? {
            data: data.sample_audio.data,
            mimeType: data.sample_audio.mime_type || "audio/wav"
          }
        : null
  };
}

export class TtsPlayer {
  constructor() {
    this.currentAudio = null;
    this.abortController = null;
  }

  stop() {
    if (this.abortController) {
      try {
        this.abortController.abort("TTS_CANCEL");
      } catch (_) {}
      this.abortController = null;
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
        this.currentAudio.src = "";
      } catch (_) {}
      this.currentAudio = null;
    }
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
  }

  playBase64Audio({ data, mimeType = "audio/wav" }) {
    this.stop();
    const audio = new Audio(`data:${mimeType};base64,${data}`);
    this.currentAudio = audio;
    audio.onended = () => {
      if (this.currentAudio === audio) this.currentAudio = null;
    };
    return audio.play();
  }

  getSortedBrowserVoices(uiLang = "zh") {
    if (typeof window === "undefined" || !window.speechSynthesis) return [];
    return sortBrowserVoices(window.speechSynthesis.getVoices(), uiLang);
  }

  speakBrowser(text, { voiceName = "", rate = 1.08, lang = "zh" } = {}) {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    this.stop();
    const utter = new SpeechSynthesisUtterance(String(text || "").slice(0, 140));
    utter.lang = lang === "en" ? "en-US" : "zh-CN";
    utter.rate = Math.max(0.7, Math.min(1.6, Number(rate || 1.08)));

    const voices = this.getSortedBrowserVoices(lang);
    let chosen = null;
    if (voiceName) {
      chosen = voices.find((v) => v.name === voiceName) || null;
    }
    if (!chosen && voices.length > 0) {
      chosen = voices[0]; // Highest-scoring Natural Neural voice for active language
    }
    if (chosen) {
      utter.voice = chosen;
      utter.lang = chosen.lang || utter.lang;
    }
    window.speechSynthesis.speak(utter);
  }

  async speak(text, config, { force = false, onError = null } = {}) {
    if (!text || (!force && !config?.ttsEnabled)) return;
    const cleanText = String(text).replace(/\s+/g, " ").trim().slice(0, 140);
    if (!cleanText) return;

    const uiLang = config?.resolvedLang || "zh";
    const mode = config?.ttsEngine || "edge_natural";
    if (mode === "gemini_tts" && config?.provider !== "openai" && config?.apiKey) {
      this.stop();
      this.abortController = new AbortController();
      try {
        const chosenVoice = (config.geminiCustomVoiceId || "").trim() || config.geminiTtsVoice || "Kore";
        const audio = await synthesizeGeminiTts({
          apiKey: config.apiKey,
          text: cleanText,
          voice: chosenVoice,
          style: config.geminiTtsStyle || "",
          model: "gemini-3.8-flash-lite-tts",
          lang: uiLang,
          signal: this.abortController.signal
        });
        this.abortController = null;
        await this.playBase64Audio(audio);
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
        if (onError) onError(err.message || String(err));
        // Graceful fallback to Edge Natural voice so user isn't left confused
      }
    }

    this.speakBrowser(cleanText, {
      voiceName: config?.edgeVoiceName || "",
      rate: config?.ttsRate || 1.08,
      lang: uiLang
    });
  }
}
