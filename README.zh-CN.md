<div align="center">

# CapyPilot

**零构建、去侧边栏的 Chrome / Edge 灵动岛 AI 浏览器副驾驶**  
全屏 2D 灵动岛 · W1 卡皮巴拉虚拟鼠标 · Gemini Live 省额实时语音 · 多服务商文字模式（DeepSeek / Kimi / 通义千问 / 智谱 / OpenAI）

[English](README.md) | 简体中文

[![Release](https://img.shields.io/github/v/release/TimThereis3n/CapyPilot?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/CapyPilot/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#快速开始1-分钟上手)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#快速开始1-分钟上手)

</div>

![CapyPilot 界面预览](docs/preview.png)

## 演示视频（实时语音 + 网页自动操控 · 中英双语字幕）

https://github.com/user-attachments/assets/c02a1dac-4fb2-415a-9b62-10863cacb825

> 点击封面直接在 GitHub 观看双语字幕演示视频（[`docs/demo.mp4`](https://github.com/TimThereis3n/CapyPilot/blob/main/docs/demo.mp4) · [直接下载](https://github.com/TimThereis3n/CapyPilot/raw/main/docs/demo.mp4)）。

---

## 为什么做 CapyPilot V2.0？

大多数浏览器自动化插件要占掉屏幕 1/5 的侧边栏、每点一下都截全屏大图，看视频时还不停播报刷屏。**CapyPilot V2.0** 彻底去掉了常驻侧边栏，升级为**全屏 2D 自由拖动的悬浮灵动岛 + MV3 Offscreen 持久后台语音宿主**——**不需要 Node.js、不需要 Python、不需要跑后端，解压即可加载使用**。

## 核心特性

* **去侧边栏灵动岛 + MV3 Offscreen 持久语音宿主**
  * **一键显隐切换**：点浏览器工具栏卡皮巴拉图标立刻呼出灵动岛并开麦（非 Gemini 服务商则直接展开文字输入框）；再点一次图标或点下拉框右下角 **`✕`** 即可跨标签页彻底关闭灵动岛。
  * **全画面 2D 自由拖动 + 固定宽度可调**：支持上下左右全屏自由停靠并记忆位置（拖近屏幕底部时下拉框自动向上弹出）；设置页提供 **`220–460 px` 灵动岛长度滑块实时预览**，不再忽长忽短。
  * **顺手交互细节**：竖线右侧为满高度无缝按钮热区（`⌄` 展开、`🎙` 静音且暂停时自动置灰不可点、`▶/⏹` 启停），其余区域纯拖动绝不误触；下拉框支持对称双向弹动动画，底栏 `⚙️` 一键拉出右侧独立设置面板。
* **W1 卡通卡皮巴拉虚拟鼠标 & 默认静默体验**
  * **焦糖卡皮巴拉鼠标**：平滑快速滑行、跨标签记忆坐标不瞬移、点击按压回弹 + 焦糖波纹（无杂乱虚线轨迹）；Live 在线柔和待机常显，播放 `<video>` 视频或暂停时自动隐藏，弹漫画气泡时同步唤醒停在气泡尖角处。
  * **静默执行 + 柔和气泡音**：打开网页、搜索、点击、滚动、切/关标签页等常规操作默认静默完成并伴随轻柔水滴气泡音，看视频零打扰；仅在问答、总结对比、登录确认或报错时弹出半透明毛玻璃漫画气泡。
  * **主动避障与登录确认**：提交搜索后自动收起遮挡结果的联想下拉框；遇到登录墙主动检测并征求口头确认授权后再点击登录。
* **省额实时语音 + 无感热重连 + 多标签页调度**
  * **省额模式（默认开启）**：内置客户端 VAD **省额静默门控**（`255 ms` 预缓冲防切首字 + `1.8 s` 尾声保持 + `25 s` 保活包），看视频/安静待机期间音频 Token 消耗直降 **95%+**；默认按需看屏（日常仅用轻量 DOM，需要看图/认图标时按需调用 `capture_screen`，零截图登录墙检测始终保留）。
  * **后台无感热重连**：支持 `sessionResumption`、`contextWindowCompression`、`goAway` 到期前无缝接管与 `1006` 退避续接，长对话不断麦。
  * **多标签页感知与跨标签调度**：支持列出已开标签页、按别名/关键词语音切换或关闭标签页（如“切回刚才那个 B 站页面”）、静默并行读取最多 4 个标签页内容做对比总结。
* **多模型服务商原生支持（文字模式不再限死 Gemini）**
  * 在 **设置 → 常用** 一键切换 **Google Gemini**、**DeepSeek**（`deepseek-chat` / `deepseek-reasoner`）、**Kimi / Moonshot**（`kimi-k2-0905-preview` / `kimi-k2.5` / `moonshot-v1-auto`）、**通义千问 Qwen**、**智谱 GLM**、**OpenAI / 自定义兼容**。
  * **独立记忆各家配置**：切换服务商自动保存各自的 API Key、Base URL 与模型名，切来切去不丢 Key；自动兼容纯文本模型与推理模型（`<think>` 剥离与参数回退）。
* **混合感知、`iframe` 穿透与中英双语切换**
  * 支持 Shadow DOM、同源/跨域 `<iframe>` 聚合、`<select>` 下拉项与纯图标控件识别、统一 `0~1000` 坐标 `click_xy`、站点路径记忆、安全确认与中/英文无缝切换。

---

## 快速开始（1 分钟上手）

### 1. 下载插件包
前往 [Releases 页面](https://github.com/TimThereis3n/CapyPilot/releases) 下载 `Source code (zip)` 并解压，或直接克隆：

```bash
git clone https://github.com/TimThereis3n/CapyPilot.git
```

### 2. 加载到 Edge 或 Chrome
* **Edge**：地址栏输入 `edge://extensions/` → 打开左侧 **开发人员模式** → 点击 **加载解压缩的扩展** → 选择解压出的文件夹（内含 `manifest.json`）。
* **Chrome**：地址栏输入 `chrome://extensions/` → 打开右上角 **开发者模式** → 点击 **加载已解压的扩展程序** → 选择解压出的文件夹。

### 3. 配置 API Key 并呼出灵动岛
1. 首次点击浏览器右上角的 **卡皮巴拉图标** 会自动打开设置面板。
2. 选择 **模型服务商**（实时语音选 **Google Gemini**；纯文字操控可选 **DeepSeek / Kimi / 通义千问 / 智谱 / OpenAI**），填入 API Key 后点击 **保存设置**。
3. 打开任意 `http(s)://` 网页（如 YouTube / B 站 / Google），点击右上角 **卡皮巴拉图标** 即可呼出灵动岛！

> **使用提示**：
> * `edge://newtab`、`edge://extensions`、`chrome://` 等浏览器内置页受内核安全限制禁止扩展画浮层，切到任意正常网页即可看到灵动岛。
> * 首次开启实时语音时会自动弹出一次性麦克风授权页（`mic-permission.html`），点一次 **允许** 后会自动关闭并永久生效。

---

## 项目结构

```text
CapyPilot/
├── manifest.json          # Manifest V3 配置（Chrome / Edge 通用，v2.0.0）
├── background.js          # Service Worker：灵动岛显隐状态、Offscreen 托管、多标签/iframe 路由、存储代理
├── offscreen.html/js      # 持久后台音频宿主：承载 Gemini Live 语音流、文字模式引擎与气泡提示音
├── content.js             # Shadow DOM 灵动岛、W1 卡皮巴拉虚拟鼠标、漫画气泡、DOM/iframe/click_xy 执行器
├── live-session.js        # Gemini Live (gemini-live-1) 语音流：静默门控 VAD、无感热重连、静默执行门与多标签工具
├── llm-client.js          # 多服务商适配：Gemini Interactions API + DeepSeek / Kimi / Qwen / GLM / OpenAI 兼容
├── agent-engine.js        # 文字模式多步执行与自动纠错引擎
├── sidepanel.html/css/js  # 右侧独立设置面板（多服务商配置记忆、灵动岛长度实时滑块、省额开关）
├── i18n.js                # 极简中 / 英文国际化模块
├── site-memory.js         # 按域名站点路径记忆 & 自定义快捷任务存储
├── voice-controller.js    # 单句 16kHz WAV 录音 & Web Speech 备用识别
├── tts-controller.js      # 文字模式语音播报（Edge 自然语音 & Gemini TTS / 自定义捏音色）
├── mic-permission.html/js # 中英双语麦克风一次性授权引导页
├── assets/ & icons/       # 卡皮巴拉吉祥物素材与 16 / 48 / 128px 扩展图标
├── docs/                  # 界面预览图与双语字幕演示视频（demo.mp4）
├── HANDOFF.md             # 新对话 / 贡献者即时交接文档
└── PROGRESS.md            # 项目版本进度与规划清单
```

---

## 支持服务商与模型

| 模式 | 服务商 / 默认模型 | 说明 |
| :--- | :--- | :--- |
| **实时语音流** | **Google Gemini**（`gemini-live-1`） | WebSocket 双向实时语音 + 工具调用（`v1beta`），内置省额静默门控与无感热重连 |
| **文字操控模式** | **Gemini**（`gemini-helium`）、**DeepSeek**（`deepseek-chat` / `deepseek-reasoner`）、**Kimi**（`kimi-k2-0905-preview` / `kimi-k2.5`）、**通义千问**、**智谱 GLM**、**OpenAI / 自定义** | 各服务商独立记忆 Key 与配置，自动适配纯文本及推理模型 |
| **人声试听 / 播报** | `gemini-3.8-flash-lite-tts` / Edge 自然语音 | 预置人声试听与自定义捏音色 |

---

## 开源协议

本项目采用 [MIT License](LICENSE) 开源。
