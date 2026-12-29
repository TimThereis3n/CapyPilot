<div align="center">

# Capybara Browser Agent（卡皮巴拉浏览器副驾驶）

**零构建、高对比度卡通风的 Chrome / Edge 侧边栏自动执行助手**  
Gemini Live 双向实时语音流 · 混合 DOM + 按需视觉感知 · 站点路径记忆

[English](README.md) | 简体中文

[![Release](https://img.shields.io/github/v/release/TimThereis3n/capybara-browser-agent?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/capybara-browser-agent/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#快速开始1-分钟上手)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#快速开始1-分钟上手)

</div>

![Capybara Browser Agent 界面三态预览](docs/preview.png)

---

## 为什么做这个项目？

大多数浏览器自动化插件每点一下都要截全屏大图、靠 `sleep` 死等加载，语音体验也停留在“录音 → 上传 → 等回复”的对讲机模式。**Capybara Browser Agent** 把**低延迟双向实时语音流 + 网页自动执行**直接装进了 Chrome / Edge 侧边栏——**不需要安装 Node.js、不需要 Python、不需要跑后端，解压即可加载使用**。

## 核心特性

* **真正双向实时语音流（Gemini Live API）**
  * 通过 WebSocket（`BidiGenerateContent`）直连 **`gemini-live-1`**，16 kHz PCM 麦克风持续推流 + 24 kHz 真人语音无缝流式回放 + 实时滚动字幕。
  * **原生随时打断**：助手说话或执行操作期间随时开口插话，服务端发出 `interrupted` 信号瞬间清空播报队列并响应新指令。
  * **内置人声试听与实时工具**：支持一键试听预置人声（`Fola` / `Kore` / `Aoede` / `Leda` / `Zephyr` / `Puck` / `Fenrir`），通话中直接调用 `get_page_state`、`navigate_to`、`browser_action`、`capture_screen` 操控当前网页。
* **高效混合感知与低延迟执行**
  * **默认 0 截图极速模式**：直接提取页面可交互 DOM（支持穿透 YouTube 等站点的 Shadow DOM、读取 `<select>` 下拉框全部选项、标记 `[NEW]` 新增元素与正文摘要），仅在视觉歧义或执行纠错时才按需截取压缩画面。
  * **事件驱动感知**：基于 `MutationObserver` 判断页面稳定并自动跟随新开标签页，拒绝盲目死等。
  * **多步批执行与实时纠错**：单轮可连跑最多 3 个确定动作，减少模型往返；偏离预期立刻刹车并自动切入视觉兜底纠偏。
* **站点路径记忆 & 一键快捷任务**
  * 每次任务成功完成后按域名自动沉淀成功路径，下次在同一站点自动复用经验，减少试错。
  * 支持将常用操作存为一键快捷任务，配置起始网址后可跳过首轮模型推理直接跳转。
* **本地隐私与安全守门员**
  * 纯前端 Manifest V3 扩展，API Key、站点记忆与快捷任务全部仅保存在你本地浏览器的 `chrome.storage.local`。
  * 内置 **安全模式**：遇到删除、取消收藏、支付、退出登录等敏感操作自动暂停等待手动确认。
  * 申请免费 **Google Gemini API Key** 即可起步（自带 503 高峰拥堵自动回退 `gemini-helium`），文字模式同时支持 **OpenAI 兼容接口**。

---

## 快速开始（1 分钟上手）

### 1. 下载代码
前往 [Releases 页面](https://github.com/TimThereis3n/capybara-browser-agent/releases) 下载 `Source code (zip)` 并解压，或直接克隆：

```bash
git clone https://github.com/TimThereis3n/capybara-browser-agent.git
```

### 2. 加载到 Edge 或 Chrome
* **Edge**：地址栏输入 `edge://extensions/` → 打开左侧 **开发人员模式** → 点击 **加载解压缩的扩展** → 选择解压出的文件夹（内含 `manifest.json`）。
* **Chrome**：地址栏输入 `chrome://extensions/` → 打开右上角 **开发者模式** → 点击 **加载已解压的扩展程序** → 选择解压出的文件夹。

### 3. 填入免费 Gemini API Key
1. 访问 [Google AI Studio](https://aistudio.google.com/apikey) 免费获取 Gemini API Key。
2. 点击浏览器右上角的 **卡皮巴拉图标** 打开侧边栏。
3. 打开 **设置（⚙）→ 常用**，粘贴 API Key 并点击 **保存设置**。
4. 点击左下角 **「实时语音」** 即可像打电话一样边聊边控制网页，也可以直接输入文字指令！

> **麦克风权限说明**：Edge / Chrome 侧边栏有时不会直接弹出麦克风授权框。首次点语音时插件会自动打开一次性授权页（`mic-permission.html`），点一次 **允许** 后会自动关闭并永久生效。

---

## 项目结构

```text
capybara-browser-agent/
├── manifest.json          # Manifest V3 配置（Chrome / Edge 通用）
├── background.js          # Service Worker：侧边栏开关、跨标签页跟随、按需截屏
├── content.js             # DOM + Shadow DOM + <select> 感知、MutationObserver 稳态检测、卡通高亮框
├── live-session.js        # Gemini Live (gemini-live-1) 16kHz/24kHz PCM 双向语音流、工具调用与人声试听
├── agent-engine.js        # 文字模式调度引擎：多步批执行、预期校验、自动视觉纠错与中途打断
├── llm-client.js          # Gemini Interactions API（v1，默认 gemini-helium + 503 兜底）& OpenAI 兼容适配
├── site-memory.js         # 按域名站点路径记忆 & 自定义快捷任务存储
├── voice-controller.js    # 单句 16kHz WAV 录音 & Web Speech 备用识别
├── tts-controller.js      # 文字模式语音播报（Edge 微软自然语音 & Gemini 3.8 TTS / 自定义捏音色）
├── sidepanel.html/css/js  # 高对比度卡通风侧边栏界面
├── mic-permission.html/js # 侧边栏麦克风一次性授权引导页
├── assets/                # 卡皮巴拉吉祥物素材
├── icons/                 # 16 / 48 / 128px 扩展图标
└── docs/preview.png       # 界面三态预览图
```

---

## 支持模型

| 模式 | 默认模型 | 说明 |
| :--- | :--- | :--- |
| **实时语音流** | `gemini-live-1` | WebSocket 双向实时语音 + 浏览器工具调用（`v1beta`），支持免费额度 |
| **文字 / 快捷任务** | `gemini-helium` | 稳快均衡默认模型（`v1`）；可切 `gemini-3.5-flash-lite`、`gemini-4-neon` 或 OpenAI 兼容接口 |
| **人声试听 / 播报** | `gemini-3.8-flash-lite-tts` / Edge 自然语音 | 一键试听预置人声，支持自定义捏音色 |

---

## 开源协议

本项目采用 [MIT License](LICENSE) 开源。
