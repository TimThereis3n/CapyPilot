<div align="center">

# CapyPilot

**A zero-build, zero-sidebar Dynamic Island AI browser copilot for Chrome & Edge**  
Floating Dynamic Island · W1 Capybara Virtual Cursor · Gemini Live Bidirectional Voice · Multi-Provider Text Mode (DeepSeek / Kimi / Qwen / GLM / OpenAI)

English | [简体中文](README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/TimThereis3n/CapyPilot?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/CapyPilot/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#quick-start-1-minute)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#quick-start-1-minute)

</div>

![CapyPilot UI Preview](docs/preview.png)

## Demo Video (Live Voice + Browser Control, EN & ZH Subtitles)

https://github.com/user-attachments/assets/c02a1dac-4fb2-415a-9b62-10863cacb825

> Click the cover above to watch the subtitled demo on GitHub ([`docs/demo.mp4`](https://github.com/TimThereis3n/CapyPilot/blob/main/docs/demo.mp4) · [Direct Download](https://github.com/TimThereis3n/CapyPilot/raw/main/docs/demo.mp4)).

---

## Why CapyPilot V2.0?

Most browser automation extensions take over a fifth of your screen with a bulky sidebar, capture full-screen images on every click, and chat noisily while you watch videos. **CapyPilot V2.0** replaces the sidebar with a **floating, 2D-draggable Dynamic Island** backed by an **MV3 Offscreen live audio host** — keeping your browser clean, quiet, low-latency, and quota-friendly with **no Node.js, no Python, no backend server, and zero build step**.

## Key Features

* **Zero-Sidebar Dynamic Island + MV3 Offscreen Persistent Live Host**
  * **1-Click Toggle**: Click the Capybara toolbar icon to summon the Dynamic Island and start Live Voice (or open the text drawer directly for non-Gemini providers); click again or hit **`✕`** in the drawer to hide it completely across all tabs.
  * **2D Free Drag & Fixed Configurable Width**: Drag anywhere on the screen (`X` and `Y` remembered across tabs; automatically flips the drawer upward near the bottom edge). Lock to a fixed pill width (`220–460 px`, live slider preview in Settings).
  * **Ergonomic Contiguous Controls & Spring Drawer**: Full-height contiguous right-side hit zone (`⌄` expand, `🎙` mute — greyed out & disabled while paused, `▶/⏹` start/pause), bouncy spring open/close animations, and a dedicated right-edge Settings panel (`⚙️`).
* **W1 Cartoon Capybara Virtual Cursor & Quiet-by-Default Execution**
  * **Visual Caramel Cursor**: Smooth, non-teleporting glide across tabs with click press bounce and caramel ripple (no messy dashed trail). Stays softly visible on standby during Live sessions, automatically hides while watching actively playing `<video>`s, and wakes whenever a reply bubble anchors to it.
  * **Quiet Execution + Soft Bubble Pop**: Routine visual actions (navigate, search, click, scroll, switch/close tabs) complete silently with a subtle water-pop sound — no chat clutter over your videos. Semi-transparent comic speech bubbles appear only for Q&A, summaries, blockers, or confirmations.
  * **Proactive Polish**: Automatically collapses lingering search suggestion dropdowns after submitting a search, and detects login walls to ask for verbal confirmation before clicking Sign in.
* **Quota-Saver Live Voice + Seamless Hot-Reconnect + Multi-Tab Orchestration**
  * **Quota-Saver Mode (Default ON)**: Client-side VAD **Silence Gate** (`255 ms` pre-roll + `1.8 s` hangover + `25 s` keepalive) cuts idle audio token burn by **>95%** while watching videos, paired with **On-Demand Vision** (`capture_screen` only when visual inspection is actually needed, while keeping zero-screenshot login-wall detection active).
  * **Seamless Hot-Reconnect**: Uses `sessionResumption`, `contextWindowCompression`, `goAway` atomic handover, and `1006` backoff retry to keep long Live calls alive without dropping your microphone.
  * **Multi-Tab Control**: List open tabs, switch or close tabs by fuzzy site/title alias (e.g., *"switch back to that YouTube tab"*), and silently read/compare up to 4 tabs in parallel.
* **Multi-Provider Text Mode + Per-Provider Key Memory**
  * Built-in presets right in **Settings → Basic** for **Google Gemini**, **DeepSeek** (`deepseek-chat` / `deepseek-reasoner`), **Kimi / Moonshot** (`kimi-k2-0905-preview` / `kimi-k2.5` / `moonshot-v1-auto`), **Qwen**, **Zhipu GLM**, and **OpenAI / Custom Compatible** endpoints.
  * Remembers each provider's API Key, Base URL, and Model independently, with automatic fallback for text-only and reasoning models (`<think>` stripping & parameter adaptation).
* **Hybrid DOM + `iframe` Piercing + Full EN/ZH Localization**
  * Traverses open Shadow DOM, same-origin & cross-origin `<iframe>`s, `<select>` options, and icon-only controls (`⌄`/`☰`/`×`) with unified `0–1000` viewport `click_xy` coordinates, per-site path memory, Safe Mode confirmations, and full English / 简体中文 switching.

---

## Quick Start (1 Minute)

### 1. Download the Extension
Download `Source code (zip)` from the [Releases page](https://github.com/TimThereis3n/CapyPilot/releases) and unzip it, or clone directly:

```bash
git clone https://github.com/TimThereis3n/CapyPilot.git
```

### 2. Load into Chrome or Edge
* **Chrome**: Open `chrome://extensions/` → enable **Developer mode** (top right) → click **Load unpacked** → select the unzipped folder containing `manifest.json`.
* **Edge**: Open `edge://extensions/` → enable **Developer mode** (left sidebar) → click **Load unpacked** → select the unzipped folder containing `manifest.json`.

### 3. Configure an API Key & Launch
1. Click the **Capybara icon** in your browser toolbar to open Settings on first launch.
2. Pick your **Provider** (**Google Gemini** for Live Voice + Text, or **DeepSeek / Kimi / Qwen / GLM / OpenAI** for Text Mode), paste your API Key, and click **Save**.
3. Open any `http(s)://` webpage and click the **Capybara icon** — the floating Dynamic Island appears immediately!

> **Notes:**
> * Browser internal pages (`edge://newtab`, `chrome://extensions`, etc.) block extension overlays by browser security; navigate to any normal website to see the Dynamic Island.
> * On first Live Voice use, CapyPilot opens a one-time microphone permission helper tab (`mic-permission.html`) — click **Allow** once and it closes automatically.

---

## Architecture

```text
CapyPilot/
├── manifest.json          # Manifest V3 config (Chrome & Edge, v2.0.0)
├── background.js          # Service Worker: Dynamic Island state/toggle, Offscreen host, multi-tab & iframe routing, storage proxy
├── offscreen.html/js      # Persistent MV3 Offscreen host: Gemini Live audio stream, text agent & Sound A playback
├── content.js             # Shadow DOM Dynamic Island, W1 Capybara virtual cursor, comic bubbles, DOM/iframe/click_xy engine
├── live-session.js        # Gemini Live (gemini-live-1) WS client: Silence Gate VAD, hot-reconnect, quiet gate & multi-tab tools
├── llm-client.js          # Multi-provider client: Gemini Interactions API + DeepSeek / Kimi / Qwen / GLM / OpenAI-compatible
├── agent-engine.js        # Multi-step text-mode planning & execution loop with quiet-by-default replies
├── sidepanel.html/css/js  # Dedicated right-edge Settings panel (multi-provider profiles, island width slider, quota saver)
├── i18n.js                # Clean English / Chinese localization
├── site-memory.js         # Per-domain learned path memory & quick tasks store
├── voice-controller.js    # Single-shot 16kHz WAV capture & Web Speech fallback
├── tts-controller.js      # Text-mode TTS (Edge Natural voices & Gemini TTS / Voice Design)
├── mic-permission.html/js # One-time bilingual microphone authorization tab
├── assets/ & icons/       # Capybara mascot artwork & 16 / 48 / 128px extension icons
├── docs/                  # Preview screenshot & subtitled demo video (demo.mp4)
├── HANDOFF.md             # Instant onboarding guide for contributors / AI agents
└── PROGRESS.md            # Version milestones & roadmap tracker
```

---

## Supported Providers & Models

| Mode | Providers / Models | Notes |
| :--- | :--- | :--- |
| **Live Voice Stream** | **Google Gemini** (`gemini-live-1`) | Real-time bidirectional audio + tools over WebSocket (`v1beta`), with Quota-Saver Silence Gate & Hot-Reconnect |
| **Text Mode** | **Gemini** (`gemini-helium`), **DeepSeek** (`deepseek-chat` / `deepseek-reasoner`), **Kimi** (`kimi-k2-0905-preview` / `kimi-k2.5`), **Qwen**, **Zhipu GLM**, **OpenAI / Custom** | Per-provider saved profiles, automatic text-only & reasoning model adaptation |
| **Voice Audition / TTS** | `gemini-3.8-flash-lite-tts` / Edge Neural | Preset voice preview and optional custom voice design |

---

## License

Released under the [MIT License](LICENSE).
