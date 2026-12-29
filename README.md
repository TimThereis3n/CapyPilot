<div align="center">

# CapyPilot

**A zero-build, neo-comic Side Panel AI browser agent for Chrome & Edge**  
Real-time bidirectional voice streaming (Gemini Live) · Hybrid DOM + On-Demand Vision · Per-Site Path Memory

English | [简体中文](README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/TimThereis3n/CapyPilot?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/CapyPilot/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#quick-start)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#quick-start)

</div>

![CapyPilot UI Preview](docs/preview.png)

## Demo Video (Live Voice + Auto-Vision, EN & ZH Subtitles)

[![Watch CapyPilot Demo Video](docs/demo_cover.png)](https://github.com/TimThereis3n/CapyPilot/releases/download/V1.1/CapyPilot-V1.1-demo.mp4)

> Click the cover above to watch/download the subtitled demo ([`CapyPilot-V1.1-demo.mp4`](https://github.com/TimThereis3n/CapyPilot/releases/download/V1.1/CapyPilot-V1.1-demo.mp4) · also included locally at [`docs/demo.mp4`](docs/demo.mp4)).

---

## Why CapyPilot?

Most browser automation agents take a full-screen screenshot on every single click, wait blindly with fixed sleeps, and feel like slow walkie-talkies. **CapyPilot** brings **real-time, low-latency voice + browser control** straight into your everyday Chrome or Edge Side Panel — with **no Node.js, no Python, no backend server, and zero build step**.

## Key Features

* **Real-Time Bidirectional Voice Streaming + Event-Driven Auto-Vision (Gemini Live API)**
  * Connects directly over WebSocket (`BidiGenerateContent`) to **`gemini-live-1`** — streaming 16 kHz PCM microphone audio upstream and playing gapless 24 kHz natural human voice downstream with live rolling captions.
  * **Event-Driven Continuous Screen Vision**: Zero idle bandwidth while the page is static; automatically throttles, deduplicates, and silently pushes a fresh screen frame whenever you switch tabs, navigate, scroll, or trigger major DOM updates — toggleable anytime right in the Live bar.
  * **Desktop / System Audio Monitoring (Optional)**: Enable in **Settings → Advanced** to mix computer/video/meeting audio into your Live Voice session, with automatic echo-ducking while CapyPilot speaks so it never interrupts itself.
  * **Native Instant Barge-In & Voice Audition**: Interrupt mid-sentence to instantly flush playback; one-click voice preview (`Fola`, `Kore`, `Aoede`, `Leda`, `Zephyr`, `Puck`, `Fenrir`).
* **Fast Hybrid Perception, `iframe` Piercing, Icon-Toggle Detection & Visual `click_xy` Fallback**
  * **Zero-Screenshot Fast Path**: Extracts compact interactive DOM trees (open Shadow DOM, **same-origin & cross-origin `<iframe>` aggregation**, `<select>` dropdown options, `[onclick]` & `<input type="button">` controls, **icon-only dropdown chevrons `⌄`/`☰`/`×` with contextual labels**, `[NEW]` delta markers, and readable page digests).
  * **Unified `0–1000` Coordinate `click_xy` Fallback**: All DOM coordinates and visual `click_xy` targets share the same Side-Panel-independent `0–1000` viewport coordinate space, with direct icon targeting and smooth auto-fading highlights.
  * **Event-Driven Settle Detection & Speculative Batching**: Uses `MutationObserver` (including newly loading `<iframe>`s) and automatic new-tab following instead of blind `sleep()` delays, running up to 3 predictable actions per turn with instant self-correction.
* **Full English / Chinese Bilingual Consistency**
  * Automatically follows your browser language (`en` / `zh-CN`) and lets you switch instantly between **English** and **简体中文** in Settings — updating the UI, on-page highlights, Live Voice tool traces, text-mode planning prompts, presets, voice auditions, and speech recognition together.
* **Per-Site Path Memory, Quick Tasks & Local-First Privacy**
  * Learns successful navigation paths per domain in `chrome.storage.local` and supports 1-click Quick Tasks with optional zero-turn starting URLs.
  * Built-in **Safe Mode** pauses before destructive, payment, or sign-out clicks. Works with a free **Google Gemini API Key** (with 503 auto-fallback to `gemini-helium`) or **OpenAI-compatible endpoints**.

---

## Quick Start (1 Minute)

### 1. Download the Extension
Download `CapyPilot-V1.1.zip` from the [Releases page](https://github.com/TimThereis3n/CapyPilot/releases) and unzip it, or clone directly:

```bash
git clone https://github.com/TimThereis3n/CapyPilot.git
```

### 2. Load into Chrome or Edge
* **Chrome**: Open `chrome://extensions/` → enable **Developer mode** (top right) → click **Load unpacked** → select the unzipped folder containing `manifest.json`.
* **Edge**: Open `edge://extensions/` → enable **Developer mode** (left sidebar) → click **Load unpacked** → select the unzipped folder containing `manifest.json`.

### 3. Add Your Free Gemini API Key
1. Get a free API key at [Google AI Studio](https://aistudio.google.com/apikey).
2. Click the **Capybara icon** in your browser toolbar to open the Side Panel.
3. Open **Settings (⚙) → Basic**, paste your API key (and choose `Language` if desired), and click **Save**.
4. Click **Live Voice** at the bottom-left to start talking and controlling any tab — or type a command directly!

> **Microphone permission note:** Chrome and Edge sometimes suppress permission prompts inside Side Panels. On your first voice click, the extension automatically opens a one-time helper tab (`mic-permission.html`) — click **Allow** once and it closes automatically.

---

## Architecture

```text
CapyPilot/
├── manifest.json          # Manifest V3 config (Chrome & Edge)
├── background.js          # Service Worker: side panel, multi-frame iframe routing, live page watcher, captureVisibleTab
├── content.js             # Hybrid DOM + Shadow DOM + iframe + icon-toggle extractor, 0-1000 click_xy, auto-fade overlay
├── live-session.js        # Gemini Live (gemini-live-1) 16kHz/24kHz PCM stream, desktop audio mixer, Auto-Vision & tools
├── agent-engine.js        # Multi-step speculative batch engine, expectation verification, error recovery & steering
├── llm-client.js          # Gemini Interactions API (v1, default gemini-helium + 503 fallback) & OpenAI-compatible client
├── site-memory.js         # Per-domain learned path memory & custom quick tasks store
├── i18n.js                # Lightweight English / Chinese localization (UI, presets, voice auditions & prompts)
├── voice-controller.js    # Single-shot 16kHz WAV capture & Web Speech API fallback
├── tts-controller.js      # Text-mode TTS (Browser Natural voices & Gemini 3.8 TTS / Voice Design)
├── sidepanel.html/css/js  # High-contrast neo-comic Side Panel UI
├── mic-permission.html/js # One-time bilingual microphone authorization tab
├── assets/                # Capybara mascot artwork
├── icons/                 # 16 / 48 / 128px extension icons
└── docs/                  # UI preview screenshot, demo cover & subtitled demo video (demo.mp4)
```

---

## Supported Models

| Mode | Default Model | Notes |
| :--- | :--- | :--- |
| **Live Voice Stream** | `gemini-live-1` | Real-time bidirectional audio + tools over WebSocket (`v1beta`), free tier supported |
| **Text / Quick Tasks** | `gemini-helium` | Fast, balanced default (`v1`); switchable to `gemini-3.5-flash-lite`, `gemini-4-neon`, or OpenAI-compatible APIs |
| **Voice Audition / TTS** | `gemini-3.8-flash-lite-tts` / Edge Neural | Instant preset voice preview and optional Voice Design custom personas |

---

## License

Released under the [MIT License](LICENSE).
