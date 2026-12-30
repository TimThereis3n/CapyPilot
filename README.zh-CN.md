<div align="center">

# CapyPilot

**零构建、悬浮灵动岛形态的 Chrome / Edge AI 浏览器副驾驶**  
悬浮灵动岛 · 卡皮巴拉虚拟光标 · Gemini Live & 通义千问 WebRTC 实时语音 · 多模型服务商自动化

[English](README.md) | 简体中文

[![Release](https://img.shields.io/github/v/release/TimThereis3n/CapyPilot?color=3b82f6&style=flat-square)](https://github.com/TimThereis3n/CapyPilot/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-facc15?style=flat-square)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-22c55e?style=flat-square)](#快速开始)
[![Zero Build](https://img.shields.io/badge/Setup-Zero%20Build-18181b?style=flat-square)](#快速开始)

</div>

![CapyPilot 界面预览](docs/preview.png)

## 演示视频

https://github.com/user-attachments/assets/c02a1dac-4fb2-415a-9b62-10863cacb825

> 点击上方封面即可在 GitHub 观看双语字幕演示视频（[`docs/demo.mp4`](https://github.com/TimThereis3n/CapyPilot/blob/main/docs/demo.mp4) · [直接下载](https://github.com/TimThereis3n/CapyPilot/raw/main/docs/demo.mp4)）。

---

## 简介

**CapyPilot** 是一款零构建的 Chrome / Edge Manifest V3 浏览器 AI 副驾驶扩展，无需安装 Node.js、Python 或本地后端服务，解压加载即可使用。

项目采用无侵入式的**悬浮灵动岛**交互形态与 MV3 Offscreen 后台音频宿主，完整保留原有网页视口布局，原生支持 **Google Gemini Live（WebSocket）** 与 **通义千问 Qwen Omni Realtime（浏览器 WebRTC 直连）** 双实时语音引擎，并内置多服务商文字模式自动化能力。

## 核心特性

* **双引擎实时双向语音（零后端直连）**
  * **Google Gemini Live（`gemini-live-1`）**：基于 WebSocket 双向音频流，支持 `sessionResumption`、`contextWindowCompression`、`goAway` 到期前无缝切换与异常指数退避热重连。
  * **通义千问 Qwen Omni Realtime（`qwen3.8-omni-flash-realtime` / `qwen3.5-omni-*`）**：基于浏览器原生 **WebRTC** 直连百炼平台（SDP 鉴权 + DataChannel 事件同步），支持不同地域与 Workspace ID 专属域名、13 种实时人声与一键试听，并采用按需短脉冲视频轨发帧，空闲期零视频 Token 消耗。
  * **省额模式（默认开启）**：客户端人声能量静默门控大幅降低静默待机音频上传消耗；日常优先依赖轻量 DOM 结构，仅在必要时按需截屏，同时保持零截图的登录墙检测。
* **无侵入悬浮灵动岛与后台持久会话**
  * **跨页不断线**：基于 MV3 Offscreen Document 承载实时音频流与执行状态，切换标签页或跳转网址期间保持语音会话不断开。
  * **全视口 2D 拖动与固定宽度**：支持在整个浏览器视口内自由停靠并记忆位置，拖近底部时下拉框自动向上展开；采用固定宽度胶囊布局，并可在设置页 `220 px – 460 px` 范围内实时调节宽度。
  * **贴边收起与简洁交互**：右侧独立按钮区提供下拉展开、静音与启停控制；下拉输入栏运行在独立扩展源 `iframe`（`drawer-input.html`）内，彻底隔离宿主网页快捷键冲突（并兼容中文输入法回车防误发）；下拉底栏提供 `设置` / `贴边收起` / `收起菜单` / `关闭` 四键等距控制。点击贴边收起或全屏播放视频 2.5 秒后，灵动岛平滑收拢为圆球并停靠右侧边缘化为细条（在线态保留轻柔呼吸微光，悬停变回圆球，单击飞回原位恢复，退出全屏自动还原）。
* **卡皮巴拉虚拟光标与默认静默反馈**
  * **自然操作反馈**：内置高对比卡通卡皮巴拉虚拟光标，支持平滑弧线移动、点击波纹、逐字拟人输入、按键小徽章、短促目标高亮与暗色模式轮廓增强；灵动岛贴边收起时同步吸入右侧细条，恢复时从卡皮巴拉头像中弹出，并在弹出回复气泡时自动唤醒定位。
  * **低干扰静默执行与降本**：常规操作默认静默完成并伴随轻量音频反馈；通义千问 WebRTC 在纯操作且无遮挡时跳过冗余 `response.create` 回合，并延迟解除静音防止缓冲尾音漏出，兼顾沉浸体验与 Token 成本。
  * **视频全屏与主动页面整理**：提供浏览器窗口全屏与播放器视口铺满协同方案并校验真实状态（按 `Esc` 同步退出）；跨站点跳转默认新开标签页不覆盖当前页面；提交搜索后自动收起联想下拉框，并在登录墙阻断时主动征询确认。
* **多标签页协同与多模型服务商生态**
  * **多标签页调度**：支持列出已开标签页、按站点别名或标题模糊切换与关闭标签页，并可并行读取多个标签页内容进行对比总结。
  * **多服务商预设**：在 **设置 → 常用** 中内置 **Google Gemini**、**通义千问 Qwen**、**DeepSeek**、**Kimi / Moonshot**、**智谱 GLM** 及 **OpenAI / 自定义兼容** 接口预设，按服务商独立记忆配置并自动适配纯文本与推理模型。
* **混合感知、`iframe` 穿透与双语支持**
  * 深度解析 Shadow DOM、同源及跨域 `<iframe>`、原生 `<select>` 下拉框与纯图标按钮，配合统一 `0~1000` 归一化视口坐标、站点路径记忆、安全确认机制及中/英文实时切换。

---

## 快速开始

### 1. 获取扩展包
前往 [Releases 页面](https://github.com/TimThereis3n/CapyPilot/releases) 下载 `Source code (zip)` 并解压，或直接克隆仓库：

```bash
git clone https://github.com/TimThereis3n/CapyPilot.git
```

### 2. 加载至浏览器
* **Edge**：访问 `edge://extensions/`，开启 **开发人员模式**，点击 **加载解压缩的扩展** 并选择包含 `manifest.json` 的目录。
* **Chrome**：访问 `chrome://extensions/`，开启 **开发者模式**，点击 **加载已解压的扩展程序** 并选择包含 `manifest.json` 的目录。

### 3. 配置并启动
1. 首次点击工具栏中的 **CapyPilot** 图标会自动打开设置面板。
2. 选择模型服务商并填写凭证：
   * **Google Gemini**：填入 API Key 保存即可开启 Gemini Live 实时语音与文字操控。
   * **通义千问 Qwen**：填入百炼 API Key、选择地域并填入业务空间 **Workspace ID**（`qwen3.8-omni-flash-realtime` 必填），可先点 **试听** 验证人声与链路，保存后即可使用 WebRTC 实时语音。
   * **DeepSeek / Kimi / 智谱 GLM / OpenAI**：填入 API Key 保存即可在灵动岛下拉输入框中使用文字多步自动化。
3. 在任意 `http://` 或 `https://` 网页点击工具栏图标即可呼出灵动岛；再次点击图标或点击下拉栏右下角 `✕` 可在全部标签页中隐藏。

> **说明**：
> * `edge://newtab`、`chrome://extensions` 等浏览器内置页面受安全策略限制，不支持注入页面浮层，切换至常规网页即可正常显示灵动岛。
> * 首次启用麦克风时会自动打开一次性授权页 `mic-permission.html`，点击允许后将自动关闭并生效。

---

## 项目结构

```text
CapyPilot/
├── manifest.json              # Manifest V3 配置
├── background.js              # Service Worker：灵动岛状态管理、Offscreen 生命周期、多标签/iframe 路由与存储代理
├── offscreen.html/js          # MV3 Offscreen 后台宿主：调度 Gemini Live、通义千问 WebRTC 与文字引擎
├── content.js                 # Shadow DOM 灵动岛、虚拟光标、回复气泡、DOM/iframe 感知与动作执行器
├── live-session.js            # Gemini Live WebSocket 客户端及共用工具执行 / 静默门控引擎
├── qwen-realtime-session.js   # 通义千问 Qwen Omni Realtime 原生 WebRTC 适配层（SDP、DataChannel、按需视频帧与试听）
├── llm-client.js              # 多服务商适配器：Gemini Interactions API 与 OpenAI 兼容接口
├── agent-engine.js            # 文字模式多步规划、结果校验与自动恢复引擎
├── sidepanel.html/css/js      # 独立设置面板：多服务商配置记忆与灵动岛宽度实时预览
├── i18n.js                    # 中/英文语言模块
├── site-memory.js             # 按域名持久化的站点路径记忆
├── voice-controller.js        # 单句音频采集与浏览器语音识别回退
├── tts-controller.js          # 浏览器自然语音与 Gemini TTS / 自定义音色
├── mic-permission.html/js     # 一次性麦克风授权引导页
├── assets/ & icons/           # 吉祥物素材与扩展图标
└── docs/                      # 界面预览图与双语字幕演示视频
```

---

## 支持的服务商与模型

| 模式 | 支持服务商与模型 | 核心能力 |
| :--- | :--- | :--- |
| **实时语音（WebSocket）** | Google Gemini · `gemini-live-1` | 双向实时音频流、工具调用、静默门控与无感热重连 |
| **实时语音（WebRTC）** | 通义千问 · `qwen3.8-omni-flash-realtime` · `qwen3.5-omni-flash-realtime` · `qwen3.5-omni-plus-realtime` | 零后端浏览器 WebRTC 实时对话、北京/新加坡业务空间路由、工具调用、按需视频帧与 13 种人声 |
| **文字自动化** | Google Gemini · 通义千问 · DeepSeek · Kimi / Moonshot · 智谱 GLM · OpenAI / 自定义 | 多步网页自动化、按服务商独立记忆配置、纯文本与推理模型自动适配 |
| **语音播报与试听** | 千问 WebRTC 试听 · Gemini TTS · Edge / 浏览器自然语音 | 一键人声试听、文字模式语音播报与自定义音色 |

---

## 开源协议

本项目采用 [MIT License](LICENSE) 开源。
