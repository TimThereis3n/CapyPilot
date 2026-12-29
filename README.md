# Capybara Browser Agent (Skydive Mini)

> 🦫 **高对比度卡通风 Edge / Chrome 侧边栏浏览器自动执行助手** — 集成 **Gemini Live 双向实时语音流**、**结构化 DOM + 按需视觉兜底**、**多步连跑与实时纠错**、**站点路径记忆**与**自定义快捷任务**。零构建依赖，解压即用。
>
> **A zero-build, neo-comic Side Panel browser automation agent for Chrome & Edge** featuring **Gemini Live real-time bidirectional voice streaming**, hybrid DOM + on-demand vision perception, speculative multi-step execution, per-site path memory, and native barge-in.

![Capybara Browser Agent UI Preview](docs/preview.png)

---

## ✨ 核心特性 / Features

* **🎙 真正双向实时语音流（Gemini Live API）**
  * 通过 WebSocket 直连 `gemini-live-1`（`BidiGenerateContent`），16 kHz PCM 麦克风实时推流 + 24 kHz 真人语音无缝流式回放 + 实时滚动字幕。
  * **原生随时打断**：助手说话或执行操作时随时插话改道，服务端发出 `interrupted` 信号瞬间清空音频队列。
  * **边聊边操控**：内置 `get_page_state`、`navigate_to`、`browser_action`、`capture_screen` 四个实时工具，支持内置人声试听（`Fola` / `Kore` / `Aoede` / `Leda` / `Zephyr` / `Puck` / `Fenrir`）。
* **⚡ 高效感知与低延迟调度（Skydive 风格）**
  * **默认 0 截图极速执行**：直接提取页面可交互 DOM（含 Shadow DOM 穿透、`<select>` 下拉框全量选项、`[NEW]` 增量标记与精简正文摘要），只在元素稀疏或执行纠错时才按需附带压缩截图。
  * **事件驱动感知**：用 `MutationObserver` + 跨标签页自动跟随替代死等 `sleep`，点击新开标签页自动切过去继续执行。
  * **预测性多步批执行**：单轮最多连跑 3 个确定动作，减少模型往返；偏离预期瞬间中断并触发视觉兜底纠错。
* **🧠 站点路径记忆 & 零轮直达快捷任务**
  * 每次任务成功自动按域名沉淀成功路径，下次在同一站点优先复用经验减少试错。
  * 支持自定义一键快捷任务，配置起始网址后可跳过首轮推理直达目标站点。
* **🛡️ 本地隐私与安全守门员**
  * 纯前端 Manifest V3 扩展，**无需安装 Node.js / Python**，API Key 仅存储在你本地 `chrome.storage.local`。
  * 遇到删除、取消收藏、支付、退出登录等敏感按钮自动暂停等待手动确认。
  * 支持 Google Gemini（免费 API Key 即可起步）及 OpenAI 兼容接口（文字模式）。

---

## 🚀 1 分钟安装使用 / Quick Start

### 1. 下载代码
```bash
git clone https://github.com/TimThereis3n/capybara-browser-agent.git
```
或直接点击本页右上角 **Code → Download ZIP** 并解压到固定目录。

### 2. 加载到 Edge 或 Chrome
* **Edge**：地址栏输入 `edge://extensions/` → 打开左侧 **「开发人员模式」** → 点击 **「加载解压缩的扩展」** → 选中本项目根目录（包含 `manifest.json` 的目录）。
* **Chrome**：地址栏输入 `chrome://extensions/` → 打开右上角 **「开发者模式」** → 点击 **「加载已解压的扩展程序」** → 选中本项目根目录。

### 3. 填入免费 Gemini API Key
1. 前往 [Google AI Studio API Keys](https://aistudio.google.com/apikey) 创建免费的 Gemini API Key。
2. 点击浏览器右上角的卡皮巴拉图标打开侧边栏 → 在「设置 → 常用」粘贴 API Key → 点击 **保存设置**。
3. 点击底部绿色 **「实时语音」** 按钮直接像打电话一样指挥它操作网页，或在输入框输入文字指令即可！

> **提示**：首次使用语音时，若侧边栏未自动弹出麦克风授权框，插件会自动打开一个一次性授权页，点击「允许」后永久生效。

---

## 🗂️ 项目结构 / Architecture

```text
capybara-browser-agent/
├── manifest.json         # Manifest V3 配置（Chrome / Edge 通用）
├── background.js         # Service Worker：侧边栏调度、跨标签页跟随、按需视口截屏
├── content.js            # 页面感知（DOM + Shadow DOM + <select>）、MutationObserver 稳态检测、卡通高亮框
├── live-session.js       # Gemini Live (gemini-live-1) 双向 16kHz/24kHz PCM 语音流 + 实时工具 + 人声试听
├── agent-engine.js       # 文本/快捷任务调度引擎：批量连跑、预期校验、自动视觉纠错、随时打断
├── llm-client.js         # Gemini Interactions API (v1, 默认 gemini-helium + 503 自动兜底) & OpenAI 兼容适配
├── site-memory.js        # 按域名的站点成功路径记忆 & 自定义快捷任务存储
├── voice-controller.js   # 单句 16kHz WAV 录音 & Web Speech 备用引擎
├── tts-controller.js     # 文字模式语音播报（Edge 微软自然语音 & Gemini 3.8 TTS / Voice Design）
├── sidepanel.html/css/js # 高对比度卡通风侧边栏 UI
├── mic-permission.html/js# 侧边栏麦克风一次性授权引导页
├── assets/               # 吉祥物素材
├── icons/                # 16 / 48 / 128px 扩展图标
└── docs/preview.png      # 界面三态预览图
```

---

## 📄 开源协议 / License

本项目采用 [MIT License](LICENSE) 开源。
