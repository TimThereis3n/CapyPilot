<div align="center">

# Capybara Browser Agent

**A zero-build, neo-comic Side Panel browser automation agent for Chrome & Edge**  
Real-time bidirectional voice streaming (Gemini Live) · Hybrid DOM + On-Demand Vision · Per-Site Path Memory

English | [简体中文](README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/TimThereis3n/capybara-browser-agent?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/capybara-browser-agent/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#quick-start)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#quick-start)

</div>

![Capybara Browser Agent UI Preview](docs/preview.png)

---

## Why Capybara Browser Agent?

Most browser automation agents take a full-screen screenshot on every single click, wait blindly with fixed sleeps, and feel like slow walkie-talkies. **Capybara Browser Agent** brings **real-time, low-latency voice + browser control** straight into your everyday Chrome or Edge Side Panel — with **no Node.js, no Python, no backend server, and zero build step**.

## Key Features

* **Real-Time Bidirectional Voice Streaming (Gemini Live API)**
  * Connects directly over WebSocket (`BidiGenerateContent`) to **`gemini-live-1`** — streaming 16 kHz PCM microphone audio upstream and playing gapless 24 kHz natural human voice downstream with live rolling captions.
  * **Native Instant Barge-In**: Speak at any time while the agent is talking or acting — the server emits `interrupted`, instantly flushing buffered playback so you can redirect tasks mid-sentence.
  * **Live Voice Audition & Tools**: Built-in one-click voice preview (`Fola`, `Kore`, `Aoede`, `Leda`, `Zephyr`, `Puck`, `Fenrir`) and live browser tools (`get_page_state`, `navigate_to`, `browser_action`, `capture_screen`).
* **Fast Hybrid Perception & Low-Latency Execution**
  * **Zero-Screenshot Fast Path**: Extracts compact interactive DOM trees (including open Shadow DOM for sites like YouTube, full `<select>` dropdown options, `[NEW]` delta markers, and readable page digests). Captures compressed viewport screenshots **only on demand** when visual disambiguation or error recovery is needed.
  * **Event-Driven Settle Detection**: Uses `MutationObserver` and automatic new-tab following instead of blind `sleep()` delays.
  * **Speculative Multi-Step Batching & Self-Correction**: Runs up to 3 predictable actions per turn locally; aborts immediately and triggers on-demand vision recovery if an expectation isn't met.
* **Per-Site Path Memory & Zero-Turn Quick Tasks**
  * Automatically records successful navigation paths per domain in local storage and injects learned hints on future visits to cut down trial-and-error.
  * Save any workflow as a 1-click Quick Task with an optional starting URL to jump directly to the site without spending Turn 1 on navigation.
* **Local-First Privacy & Safety Guard**
  * 100% client-side Manifest V3 extension. Your API keys, memories, and quick tasks stay exclusively in your browser's `chrome.storage.local`.
  * Built-in **Safe Mode** automatically pauses and asks for confirmation before clicking destructive, payment, or logout actions.
  * Works with a free **Google Gemini API Key** out of the box (with automatic 503 overload fallback to `gemini-helium`), plus **OpenAI-compatible endpoints** for text mode.

---

## Quick Start (1 Minute)

### 1. Download the Extension
Download `Source code (zip)` from the [Releases page](https://github.com/TimThereis3n/capybara-browser-agent/releases) and unzip it, or clone directly:

```bash
git clone https://github.com/TimThereis3n/capybara-browser-agent.git
```

### 2. Load into Chrome or Edge
* **Chrome**: Open `chrome://extensions/` → enable **Developer mode** (top right) → click **Load unpacked** → select the unzipped folder containing `manifest.json`.
* **Edge**: Open `edge://extensions/` → enable **Developer mode** (left sidebar) → click **Load unpacked** → select the unzipped folder containing `manifest.json`.

### 3. Add Your Free Gemini API Key
1. Get a free API key at [Google AI Studio](https://aistudio.google.com/apikey).
2. Click the **Capybara icon** in your browser toolbar to open the Side Panel.
3. Open **Settings (⚙) → Basic**, paste your API key, and click **Save**.
4. Click **Live Voice** at the bottom-left to start talking and controlling any tab — or type a command directly!

> **Microphone permission note:** Chrome and Edge sometimes suppress permission prompts inside Side Panels. On your first voice click, the extension automatically opens a one-time helper tab (`mic-permission.html`) — click **Allow** once and it closes automatically.

---

## Architecture

```text
capybara-browser-agent/
├── manifest.json          # Manifest V3 config (Chrome & Edge)
├── background.js          # Service Worker: side panel toggle, new-tab following, on-demand captureVisibleTab
├── content.js             # Hybrid DOM + Shadow DOM + <select> extractor, MutationObserver settle, comic overlay
├── live-session.js        # Gemini Live (gemini-live-1) 16kHz/24kHz PCM WebSocket stream, tools & voice previewer
├── agent-engine.js        # Multi-step speculative batch engine, expectation verification, error recovery & steering
├── llm-client.js          # Gemini Interactions API (v1, default gemini-helium + 503 fallback) & OpenAI-compatible client
├── site-memory.js         # Per-domain learned path memory & custom quick tasks store
├── voice-controller.js    # Single-shot 16kHz WAV capture & Web Speech API fallback
├── tts-controller.js      # Text-mode TTS (Edge Natural Neural voices & Gemini 3.8 TTS / Voice Design)
├── sidepanel.html/css/js  # High-contrast neo-comic Side Panel UI
├── mic-permission.html/js # One-time microphone authorization tab
├── assets/                # Capybara mascot artwork
├── icons/                 # 16 / 48 / 128px extension icons
└── docs/preview.png       # 3-state UI preview screenshot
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
