// voice-controller.js - CapyPilot Native Multimodal Audio + Local VAD Controller
// Records 16kHz mono PCM WAV directly in-browser (universally accepted by Gemini Interactions v1),
// with a 450ms pre-roll ring buffer so the first syllable is never clipped,
// plus optional Web Speech API fallback and cancellable TTS readout.

export function downsampleBuffer(float32Buffer, inputSampleRate, targetSampleRate = 16000) {
  if (targetSampleRate >= inputSampleRate) {
    return float32Buffer;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(float32Buffer.length / ratio));
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.min(float32Buffer.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += float32Buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function encodeWav16k(float32Samples, sampleRate = 16000) {
  const numSamples = float32Samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  function writeStr(offset, str) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, float32Samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function uint8ToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

export function mergeFloat32Chunks(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export function speakShort(text, enabled = false) {
  if (!enabled || !text || typeof window === "undefined" || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(text).slice(0, 80));
    utter.lang = "zh-CN";
    utter.rate = 1.15;
    window.speechSynthesis.speak(utter);
  } catch (_) {}
}

export function stopSpeaking() {
  if (typeof window !== "undefined" && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
  }
}

export class VoiceController {
  constructor({
    onLevel = () => {},
    onStateChange = () => {},
    onSpeechStart = () => {},
    onAudioReady = () => {},
    onTextReady = () => {},
    onInterimText = () => {},
    onNeedPermission = () => {},
    onError = () => {}
  } = {}) {
    this.onLevel = onLevel;
    this.onStateChange = onStateChange;
    this.onSpeechStart = onSpeechStart;
    this.onAudioReady = onAudioReady;
    this.onTextReady = onTextReady;
    this.onInterimText = onInterimText;
    this.onNeedPermission = onNeedPermission;
    this.onError = onError;

    this.mode = "idle"; // "idle" | "ptt" | "vad_listening" | "vad_speaking"
    this.engine = "native_gemini"; // "native_gemini" | "web_speech"
    this.lang = "zh";

    this.stream = null;
    this.audioCtx = null;
    this.sourceNode = null;
    this.processorNode = null;
    this.recognition = null;

    // Recording & VAD buffers
    this.sampleRate = 48000;
    this.preRollChunks = [];
    this.recordedChunks = [];
    this.isCapturingSpeech = false;
    this.speechStartAt = 0;
    this.lastVoiceAt = 0;
    this.consecutiveVoiceFrames = 0;
    this.noiseFloor = 0.012;
  }

  get isActive() {
    return this.mode !== "idle";
  }

  get isHandsFree() {
    return this.mode === "vad_listening" || this.mode === "vad_speaking";
  }

  async ensureMicStream() {
    if (this.stream && this.stream.active) return this.stream;
    const isEn = this.lang === "en";
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      return this.stream;
    } catch (err) {
      const name = (err && err.name) || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
        this.onNeedPermission();
        throw new Error(
          isEn
            ? "Please click Allow Microphone in the opened permission tab to enable voice control."
            : "请在新打开的授权页点击「允许麦克风」，授权后即可语音控制。"
        );
      }
      throw new Error(
        isEn
          ? `Unable to open microphone: ${(err && err.message) || name || "unknown error"}`
          : `无法打开麦克风: ${(err && err.message) || name || "未知错误"}`
      );
    }
  }

  async startAudioPipeline() {
    const stream = await this.ensureMicStream();
    if (this.audioCtx) return;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume();
    }
    this.sampleRate = this.audioCtx.sampleRate || 48000;
    this.sourceNode = this.audioCtx.createMediaStreamSource(stream);
    // ScriptProcessorNode is universally supported inside Chrome/Edge extension side panels with zero worker setup
    this.processorNode = this.audioCtx.createScriptProcessor(2048, 1, 1);

    this.processorNode.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.handleAudioFrame(copy);
    };

    // Connect through a zero-gain node so mic audio isn't echoed back to speakers
    const silentGain = this.audioCtx.createGain();
    silentGain.gain.value = 0;
    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(silentGain);
    silentGain.connect(this.audioCtx.destination);
  }

  handleAudioFrame(frame) {
    let sumSq = 0;
    for (let i = 0; i < frame.length; i++) {
      sumSq += frame[i] * frame[i];
    }
    const rms = Math.sqrt(sumSq / frame.length);
    const normalizedLevel = Math.min(1, rms / 0.14);
    this.onLevel(normalizedLevel);

    const now = Date.now();

    if (this.mode === "ptt") {
      this.recordedChunks.push(frame);
      if (rms > 0.022) {
        this.lastVoiceAt = now;
      }
      const elapsed = now - this.speechStartAt;
      // Auto-finish PTT after 1.1s silence (once at least 0.7s recorded) or max 12s
      if ((elapsed > 700 && this.lastVoiceAt > 0 && now - this.lastVoiceAt > 1100) || elapsed > 12000) {
        this.finishPushToTalk();
      }
      return;
    }

    if (this.mode === "vad_listening" || this.mode === "vad_speaking") {
      // Maintain ~450ms pre-roll buffer
      const maxPreRollFrames = Math.max(4, Math.ceil((0.45 * this.sampleRate) / frame.length));
      this.preRollChunks.push(frame);
      if (this.preRollChunks.length > maxPreRollFrames) {
        this.preRollChunks.shift();
      }

      const speechThreshold = Math.max(0.026, this.noiseFloor * 2.6);

      if (!this.isCapturingSpeech) {
        // Slowly adapt ambient noise floor when idle
        if (rms < speechThreshold) {
          this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04;
          this.consecutiveVoiceFrames = 0;
        } else {
          this.consecutiveVoiceFrames += 1;
          // ~150-200ms continuous voice triggers instant barge-in!
          if (this.consecutiveVoiceFrames >= 3) {
            this.isCapturingSpeech = true;
            this.mode = "vad_speaking";
            this.speechStartAt = now;
            this.lastVoiceAt = now;
            this.recordedChunks = [...this.preRollChunks];
            this.preRollChunks = [];
            stopSpeaking();
            this.onStateChange("vad_speaking");
            this.onSpeechStart();
          }
        }
      } else {
        this.recordedChunks.push(frame);
        if (rms > speechThreshold * 0.78) {
          this.lastVoiceAt = now;
        }
        const elapsed = now - this.speechStartAt;
        const silenceMs = now - this.lastVoiceAt;
        if ((elapsed > 450 && silenceMs > 850) || elapsed > 12000) {
          this.finalizeVadUtterance();
        }
      }
    }
  }

  emitEncodedAudio(chunks) {
    if (!chunks || chunks.length === 0) return false;
    const merged = mergeFloat32Chunks(chunks);
    const downsampled = downsampleBuffer(merged, this.sampleRate, 16000);
    // Ignore tiny <0.25s accidental clicks/blips
    if (downsampled.length < 4000) return false;
    const wavBytes = encodeWav16k(downsampled, 16000);
    const base64 = uint8ToBase64(wavBytes);
    const durationMs = Math.round((downsampled.length / 16000) * 1000);
    this.onAudioReady({ mimeType: "audio/wav", base64, durationMs });
    return true;
  }

  async startPushToTalk(engine = "native_gemini", lang = "zh") {
    this.engine = engine;
    this.lang = lang || "zh";
    stopSpeaking();

    if (engine === "web_speech") {
      return this.startWebSpeech(false);
    }

    if (this.mode === "ptt") {
      this.finishPushToTalk();
      return;
    }
    this.stop();

    try {
      await this.startAudioPipeline();
      this.mode = "ptt";
      this.recordedChunks = [];
      this.speechStartAt = Date.now();
      this.lastVoiceAt = 0;
      this.onStateChange("ptt");
      this.onSpeechStart();
    } catch (err) {
      this.stop();
      this.onError(err.message || String(err));
    }
  }

  finishPushToTalk() {
    if (this.mode !== "ptt") return;
    const chunks = this.recordedChunks;
    this.recordedChunks = [];
    this.stop();
    const sent = this.emitEncodedAudio(chunks);
    if (!sent) {
      this.onError(
        this.lang === "en"
          ? "Recording was too short. Please try speaking again."
          : "说话时间太短，没有录到有效语音，请重试。"
      );
    }
  }

  async toggleHandsFree(engine = "native_gemini", lang = "zh") {
    this.engine = engine;
    this.lang = lang || "zh";
    if (this.isHandsFree) {
      this.stop();
      return false;
    }
    this.stop();

    if (engine === "web_speech") {
      await this.startWebSpeech(true);
      return this.isHandsFree;
    }

    try {
      await this.startAudioPipeline();
      this.mode = "vad_listening";
      this.isCapturingSpeech = false;
      this.preRollChunks = [];
      this.recordedChunks = [];
      this.consecutiveVoiceFrames = 0;
      this.onStateChange("vad_listening");
      return true;
    } catch (err) {
      this.stop();
      this.onError(err.message || String(err));
      return false;
    }
  }

  finalizeVadUtterance() {
    const chunks = this.recordedChunks;
    this.recordedChunks = [];
    this.isCapturingSpeech = false;
    this.consecutiveVoiceFrames = 0;
    this.mode = "vad_listening";
    this.onStateChange("vad_listening");
    this.emitEncodedAudio(chunks);
  }

  async startWebSpeech(continuous) {
    const isEn = this.lang === "en";
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      this.onError(
        isEn
          ? "Web Speech API is not supported in this browser. Switch back to Gemini Native Audio."
          : "当前浏览器不支持 Web Speech API，请切回「原生多模态语音（推荐）」。"
      );
      return;
    }
    try {
      // Ensure permission first
      const s = await this.ensureMicStream();
      s.getTracks().forEach((t) => t.stop());
      this.stream = null;
    } catch (err) {
      this.onError(err.message || String(err));
      return;
    }

    const rec = new SpeechRec();
    rec.lang = isEn ? "en-US" : "zh-CN";
    rec.continuous = continuous;
    rec.interimResults = true;
    this.recognition = rec;
    this.mode = continuous ? "vad_listening" : "ptt";
    this.onStateChange(this.mode);

    rec.onspeechstart = () => {
      stopSpeaking();
      if (continuous) {
        this.mode = "vad_speaking";
        this.onStateChange("vad_speaking");
      }
      this.onSpeechStart();
    };

    rec.onresult = (event) => {
      let interim = "";
      let finalText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      if (interim) this.onInterimText(interim);
      if (finalText.trim()) {
        this.onInterimText("");
        this.onTextReady(finalText.trim());
        if (continuous) {
          this.mode = "vad_listening";
          this.onStateChange("vad_listening");
        }
      }
    };

    rec.onerror = (e) => {
      if (e.error === "not-allowed") {
        this.onNeedPermission();
        this.stop();
      } else if (e.error === "network") {
        this.onError(
          isEn
            ? "Browser speech service is unreachable. Switch to Gemini Native Audio in Settings."
            : "浏览器内置语音服务连不通（校园网/代理环境常见），建议在设置里使用「原生多模态语音（推荐）」。"
        );
        this.stop();
      } else if (e.error !== "no-speech" && e.error !== "aborted") {
        this.onError(isEn ? `Speech recognition error: ${e.error}` : `语音识别错误: ${e.error}`);
      }
    };

    rec.onend = () => {
      if (continuous && this.recognition === rec && this.isHandsFree) {
        try {
          rec.start();
        } catch (_) {}
      } else if (this.recognition === rec) {
        this.stop();
      }
    };

    rec.start();
  }

  stop() {
    if (this.recognition) {
      const r = this.recognition;
      this.recognition = null;
      try {
        r.abort();
      } catch (_) {}
    }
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
    if (this.audioCtx) {
      try {
        this.audioCtx.close();
      } catch (_) {}
      this.audioCtx = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.mode = "idle";
    this.isCapturingSpeech = false;
    this.preRollChunks = [];
    this.recordedChunks = [];
    this.onLevel(0);
    this.onStateChange("idle");
  }
}
