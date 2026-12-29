<div align="center">

# CapyPilot

**零构建、高对比度卡通风的 Chrome / Edge 侧边栏 AI 浏览器代理**  
Gemini Live 双向实时语音流 · 混合 DOM + 按需视觉感知 · 站点路径记忆

[English](README.md) | 简体中文

[![Release](https://img.shields.io/github/v/release/TimThereis3n/CapyPilot?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/CapyPilot/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#快速开始1-分钟上手)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#快速开始1-分钟上手)

</div>

![CapyPilot 界面三态预览](docs/preview.png)

## 演示视频（实时语音 + 自动看屏 · 中英双语字幕）

[![观看 CapyPilot 演示视频](docs/demo_cover.png)](https://github.com/TimThereis3n/CapyPilot/releases/download/V1.1/CapyPilot-V1.1-demo.mp4)

> 点击封面观看/下载双语字幕演示视频（[`CapyPilot-V1.1-demo.mp4`](https://github.com/TimThereis3n/CapyPilot/releases/download/V1.1/CapyPilot-V1.1-demo.mp4) · 仓库内也已附带 [`docs/demo.mp4`](docs/demo.mp4)）。

---

## 为什么做 CapyPilot？

大多数浏览器自动化插件每点一下都要截全屏大图、靠 `sleep` 死等加载，语音体验也停留在“录音 → 上传 → 等回复”的对讲机模式。**CapyPilot** 把**低延迟双向实时语音流 + 网页自动执行**直接装进了 Chrome / Edge 侧边栏——**不需要安装 Node.js、不需要 Python、不需要跑后端，解压即可加载使用**。

## 核心特性

* **双向实时语音流 + 事件驱动「持续看屏」（Gemini Live API）**
  * 通过 WebSocket（`BidiGenerateContent`）直连 **`gemini-live-1`**，16 kHz PCM 麦克风持续推流 + 24 kHz 真人语音无缝流式回放 + 实时滚动字幕。
  * **事件驱动自动看屏**：页面静止时 0 流量；切标签页、网址跳转、页面滚动或大幅界面更新时自动节流、去重并静默推送一帧画面，通话条里随时一键开关。
  * **电脑桌面音频监听（可选）**：在 **设置 → 高级** 开启后，可在实时语音通话中同时监听电脑/视频/会议声音，并内置助手说话自动防回声静音，不会自己打断自己。
  * **原生随时打断 & 一键试听**：说话或执行期间随时插话瞬间清空播报队列，支持一键试听预置人声（`Fola` / `Kore` / `Aoede` / `Leda` / `Zephyr` / `Puck` / `Fenrir`）。
* **混合感知、`iframe` 穿透、纯图标按钮识别与 `click_xy` 精准定位**
  * **默认 0 截图极速路径**：直接提取可交互 DOM（支持穿透 Shadow DOM、**同源与跨域 `<iframe>` 多帧汇总**、`<select>` 下拉框选项、`[onclick]` / `input[type=button]`、**右侧折叠箭头 `⌄` / 汉堡菜单 `☰` / 关闭图标 `×` 等无文字纯图标上下文识别**、`[NEW]` 新增标记与正文摘要）。
  * **统一 `0~1000` 坐标系 `click_xy` 兜底**：DOM 快照与视觉坐标点击全面统一到不受侧边栏宽度与 DPI 缩放影响的 `0~1000` 视口归一化坐标系，支持图标直点与操作后浮层自动淡出。
  * **事件驱动稳态检测 & 多步批执行**：基于 `MutationObserver`（含新建/加载中 `<iframe>` 等待）判断页面稳定并自动跟随新开标签页，单轮连跑最多 3 个动作，偏离预期自动纠错。
* **全链路中 / 英文语言一致性**
  * 默认自动跟随浏览器语言，并支持在 **设置 → 常用** 中实时切换 **简体中文 / English**，界面文案、网页高亮浮层、实时语音工具轨迹、文字模式指令、语音试听与语音识别全链路同步切换。
* **站点路径记忆、快捷任务与本地隐私安全**
  * 按域名在本地 `chrome.storage.local` 沉淀成功路径，支持自定义一键快捷任务（配起始网址可跳过首轮推理直接跳转）。
  * 内置 **安全模式**：遇到删除、取消收藏、支付、退出登录等敏感操作自动暂停确认。免费 **Google Gemini API Key** 即可起步（自带 503 拥堵回退 `gemini-helium`），文字模式同时支持 **OpenAI 兼容接口**。

---

## 快速开始（1 分钟上手）

### 1. 下载插件包
前往 [Releases 页面](https://github.com/TimThereis3n/CapyPilot/releases) 下载 `CapyPilot-V1.1.zip` 并解压，或直接克隆：

```bash
git clone https://github.com/TimThereis3n/CapyPilot.git
```

### 2. 加载到 Edge 或 Chrome
* **Edge**：地址栏输入 `edge://extensions/` → 打开左侧 **开发人员模式** → 点击 **加载解压缩的扩展** → 选择解压出的文件夹（内含 `manifest.json`）。
* **Chrome**：地址栏输入 `chrome://extensions/` → 打开右上角 **开发者模式** → 点击 **加载已解压的扩展程序** → 选择解压出的文件夹。

### 3. 填入免费 Gemini API Key
1. 访问 [Google AI Studio](https://aistudio.google.com/apikey) 免费获取 Gemini API Key。
2. 点击浏览器右上角的 **卡皮巴拉图标** 打开侧边栏。
3. 打开 **设置（⚙）→ 常用**，粘贴 API Key（也可随时切换 中 / En 界面语言）并点击 **保存设置**。
4. 点击左下角 **「实时语音」** 即可边聊边看屏操控网页，也可以直接输入文字指令！

> **麦克风权限说明**：Edge / Chrome 侧边栏有时不会直接弹出麦克风授权框。首次点语音时插件会自动打开一次性授权页（`mic-permission.html`），点一次 **允许** 后会自动关闭并永久生效。

---

## 项目结构

```text
CapyPilot/
├── manifest.json          # Manifest V3 配置（Chrome / Edge 通用）
├── background.js          # Service Worker：侧边栏、跨 iframe 聚合路由、页面变化监听与按需截屏
├── content.js             # DOM + Shadow DOM + iframe + 纯图标感知、0~1000 坐标点击与自动淡出浮层
├── live-session.js        # Gemini Live (gemini-live-1) 双向语音流、桌面音频混音、自动看屏与试听
├── agent-engine.js        # 文字模式调度引擎：多步批执行、预期校验、自动视觉纠错与中途打断
├── llm-client.js          # Gemini Interactions API（v1，默认 gemini-helium + 503 兜底）& OpenAI 兼容适配
├── site-memory.js         # 按域名站点路径记忆 & 自定义快捷任务存储
├── i18n.js                # 轻量中 / 英文国际化模块（界面、预设、语音试听与人设）
├── voice-controller.js    # 单句 16kHz WAV 录音 & Web Speech 备用识别
├── tts-controller.js      # 文字模式语音播报（Edge 微软自然语音 & Gemini 3.8 TTS / 自定义捏音色）
├── sidepanel.html/css/js  # 高对比度卡通风侧边栏界面
├── mic-permission.html/js # 中英双语麦克风一次性授权引导页
├── assets/                # 卡皮巴拉吉祥物素材
├── icons/                 # 16 / 48 / 128px 扩展图标
└── docs/                  # 界面预览图、视频封面与双语字幕演示视频（demo.mp4）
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
