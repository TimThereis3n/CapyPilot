<div align="center">

# CapyPilot

**A zero-build, floating Dynamic Island AI browser copilot for Chrome & Edge**  
Dynamic Island Overlay · Capybara Virtual Cursor · Gemini Live & Qwen Omni WebRTC Voice · Multi-Provider Automation

English | [简体中文](README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/TimThereis3n/CapyPilot?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/CapyPilot/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#quick-start)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#quick-start)

</div>

![CapyPilot UI Preview](docs/preview.png)

## Demo Video

https://github.com/user-attachments/assets/c02a1dac-4fb2-415a-9b62-10863cacb825

> Click above to watch the bilingual subtitled demo on GitHub ([`docs/demo.mp4`](https://github.com/TimThereis3n/CapyPilot/blob/main/docs/demo.mp4) · [Direct Download](https://github.com/TimThereis3n/CapyPilot/raw/main/docs/demo.mp4)).

---

## Overview

**CapyPilot** brings real-time voice interaction and multi-step browser automation directly into Chrome and Edge as a lightweight, zero-build Manifest V3 extension — with no Node.js, Python, or local backend server required.

Instead of crowding your workspace with a permanent sidebar or capturing screenshots on every click, CapyPilot runs as a non-intrusive floating **Dynamic Island** backed by an MV3 Offscreen audio host, supporting both **Google Gemini Live (WebSocket)** and **Alibaba Qwen Omni Realtime (native browser WebRTC)** alongside multi-provider text automation.

## Key Features

* **Dual-Engine Real-Time Voice (Zero Backend)**
  * **Google Gemini Live (`gemini-live-1`)**: Bidirectional WebSocket audio streaming with `sessionResumption`, `contextWindowCompression`, proactive `goAway` handover, and exponential backoff recovery.
  * **Alibaba Qwen Omni Realtime (`qwen3.8-omni-flash-realtime` / `qwen3.5-omni-*`)**: Native browser **WebRTC** integration via direct SDP exchange and DataChannel event sync — supporting Beijing and Singapore Model Studio regions, Workspace ID routing, 13 built-in voices with one-click auditioning, and zero-idle-token on-demand video frames.
  * **Quota-Saver Mode (On by Default)**: Client-side voice-activity Silence Gate cuts idle audio upload by over 95%, while relying on lightweight DOM snapshots and invoking screenshots only when visual inspection is required.
* **Floating Dynamic Island & Persistent Offscreen Host**
  * **Non-Intrusive Overlay**: Preserves the full webpage viewport while keeping real-time voice streams alive across tab switches and page navigations via an MV3 Offscreen document.
  * **Flexible Placement & Sizing**: Supports full-viewport 2D dragging with persisted coordinates, automatic upward drawer expansion near the bottom edge, and a fixed pill width configurable from `220 px` to `460 px` with live preview.
  * **Streamlined Controls & Edge Docking**: Features a dedicated right-side action strip, spring drawer transitions, a cross-origin isolated command input (`drawer-input.html`) that prevents host webpage shortcut conflicts, a 4-button footer (`Settings`, `Dock to edge`, `Collapse`, `Close`), and a smooth 2-stage orb-to-edge dock strip on the right edge (`live` breathing indicator, hover orb preview, and automatic docking during fullscreen video playback).
* **Capybara Virtual Cursor & Quiet-by-Default Execution**
  * **Natural Pointer & Keyboard Feedback**: Displays a custom cartoon Capybara cursor with smooth curved movement, click ripples, character-by-character typing, compact keycap badges, brief target highlights, and dark-mode contrast enhancement. It gets smoothly absorbed into the edge strip when docking and releases back out from the Capybara avatar upon restore, while waking whenever a reply bubble anchors to it.
  * **Quiet Operation**: Routine browser actions complete silently with subtle audio feedback (and skip unnecessary follow-up model turns on Qwen WebRTC to reduce latency and token usage). Semi-transparent speech bubbles appear only when answering questions, summarizing pages, prompting for confirmation, or reporting errors.
  * **Smart Fullscreen & Proactive Page Handling**: Supports verified viewport-fill + browser-window fullscreen fallback (exited with `Esc`), automatically opens cross-site navigations in a new tab without replacing active videos, dismisses lingering search suggestion dropdowns, and detects login walls for user confirmation.
* **Cross-Tab Orchestration & Multi-Provider Text Mode**
  * **Multi-Tab Control**: Lists open tabs, switches or closes tabs by fuzzy title or site alias, and reads up to four tabs in parallel for comparison and summarization.
  * **Multi-Provider Presets**: Built-in support in **Settings → Basic** for **Google Gemini**, **Qwen**, **DeepSeek**, **Kimi / Moonshot**, **Zhipu GLM**, and **OpenAI / Custom Compatible** endpoints with independent per-provider credential storage, reasoning-model compatibility, and resilient action execution.
* **Hybrid Perception, `iframe` Support & Bilingual UI**
  * Extracts interactive controls across open Shadow DOM, same-origin and cross-origin `<iframe>`s, native `<select>` options, and icon-only buttons, with unified `0–1000` viewport coordinates, per-site path memory, Safe Mode confirmation prompts, and full English / Chinese switching.

---

## Quick Start

### 1. Download
Download `Source code (zip)` from the [Releases page](https://github.com/TimThereis3n/CapyPilot/releases) and extract it, or clone the repository:

```bash
git clone https://github.com/TimThereis3n/CapyPilot.git
```

### 2. Load into Chrome or Edge
* **Chrome**: Open `chrome://extensions/`, enable **Developer mode**, click **Load unpacked**, and select the folder containing `manifest.json`.
* **Edge**: Open `edge://extensions/`, enable **Developer mode**, click **Load unpacked**, and select the folder containing `manifest.json`.

### 3. Configure & Launch
1. Click the **CapyPilot** toolbar icon to open Settings on first launch.
2. Select a **Provider**:
   * **Google Gemini**: Paste your Gemini API key and click **Save** for Gemini Live voice and text automation.
   * **Qwen**: Paste your Alibaba Cloud Model Studio API key, select **Region** (`Beijing` or `Singapore`), enter your **Workspace ID** (required for `qwen3.8-omni-flash-realtime`), click **Preview** to verify audio, and **Save**.
   * **DeepSeek / Kimi / Zhipu GLM / OpenAI**: Paste your API key and save for multi-step text automation.
3. Open any standard `http://` or `https://` webpage and click the toolbar icon to summon the Dynamic Island. Click the icon again or press `✕` inside the drawer to hide it across all tabs.

> **Notes:**
> * Browser internal pages such as `edge://newtab` and `chrome://extensions` restrict extension overlays by design. Open any regular website to display the Dynamic Island.
> * On first microphone use, CapyPilot opens a one-time permission helper page (`mic-permission.html`) that closes automatically once microphone access is granted.

---

## Architecture

```text
CapyPilot/
├── manifest.json              # Manifest V3 configuration (Chrome & Edge)
├── background.js              # Service Worker: Dynamic Island state, Offscreen lifecycle, multi-tab/iframe routing & storage proxy
├── offscreen.html/js          # Persistent MV3 Offscreen host dispatching Gemini Live, Qwen WebRTC & text execution
├── content.js                 # Shadow DOM Dynamic Island, virtual cursor, speech bubbles, DOM/iframe perception & action executor
├── live-session.js            # Gemini Live WebSocket client & shared live tool executor / quiet-gate engine
├── qwen-realtime-session.js   # Alibaba Qwen Omni Realtime native WebRTC adapter (SDP, DataChannel, on-demand video & voice preview)
├── llm-client.js              # Multi-provider client for Gemini Interactions API and OpenAI-compatible endpoints
├── agent-engine.js            # Multi-step text-mode planning, verification & recovery loop
├── sidepanel.html/css/js      # Dedicated Settings UI with per-provider profiles & live island width preview
├── i18n.js                    # English & Chinese localization
├── site-memory.js             # Per-domain learned navigation path store
├── voice-controller.js        # Single-shot audio capture & Web Speech fallback
├── tts-controller.js          # Browser natural voices & Gemini TTS / Voice Design
├── mic-permission.html/js     # One-time microphone authorization page
├── assets/ & icons/           # Mascot artwork & extension icons
└── docs/                      # Preview screenshot & subtitled demo video
```

---

## Supported Providers & Models

| Mode | Providers & Models | Capabilities |
| :--- | :--- | :--- |
| **Live Voice (WebSocket)** | Google Gemini · `gemini-live-1` | Bidirectional real-time audio streaming, tool calling, Silence Gate & hot-reconnect |
| **Live Voice (WebRTC)** | Alibaba Qwen · `qwen3.8-omni-flash-realtime` · `qwen3.5-omni-flash-realtime` · `qwen3.5-omni-plus-realtime` | Zero-backend browser WebRTC audio, Beijing/Singapore Workspace routing, function calling, on-demand video frames & 13 voices |
| **Text Automation** | Google Gemini · Qwen · DeepSeek · Kimi / Moonshot · Zhipu GLM · OpenAI / Custom | Multi-step browser automation with per-provider credential memory & reasoning model support |
| **TTS & Voice Preview** | Qwen WebRTC Preview · Gemini TTS · Edge / Browser Natural Voices | One-click voice auditioning, optional text-mode readback & custom voice design |

---

## License

Released under the [MIT License](LICENSE).
