// agent-engine.js - CapyPilot v1.0 Execution Engine
// Implements:
// 1. Compact structured DOM + <select> options + pageDigest perception + [NEW] diff markers
// 2. Zero-turn Fast Launch (startUrl) + Per-domain Site Memory injection & auto-learning
// 3. Speculative batched execution (1-3 actions per turn)
// 4. Event-driven expectation verification & real-time error correction + smart on-demand vision
// 5. Native multimodal voice input & instant mid-flight voice/text barge-in interruption

import { requestNextPlan } from "./llm-client.js";

export function formatSnapshotForPrompt(snapshot) {
  if (!snapshot) return "（无法获取页面状态）";
  const lines = [];
  lines.push(`当前网址: ${snapshot.url || "未知"}`);
  lines.push(`页面标题: ${snapshot.title || "无标题"}`);

  if (snapshot.nonScriptable) {
    lines.push(`说明: ${snapshot.textPreview}`);
    return lines.join("\n");
  }

  const scrollPct =
    snapshot.scrollHeight > snapshot.viewportHeight
      ? Math.round(
          (snapshot.scrollY / Math.max(1, snapshot.scrollHeight - snapshot.viewportHeight)) * 100
        )
      : 0;
  lines.push(`滚动进度: ${scrollPct}% (scrollY=${snapshot.scrollY}, 视口高=${snapshot.viewportHeight})`);

  if (snapshot.headings && snapshot.headings.length > 0) {
    lines.push(`页面主标题: ${snapshot.headings.join(" / ")}`);
  }

  if (snapshot.videoInfo) {
    lines.push(
      `视频状态: 检测到 ${snapshot.videoInfo.count} 个视频，${
        snapshot.videoInfo.playing ? `正在播放 (${snapshot.videoInfo.currentTime}s)` : "未在播放或已暂停"
      }`
    );
  }

  if (snapshot.pageDigest) {
    lines.push(`页面可见正文摘要: ${snapshot.pageDigest}`);
  }

  const els = snapshot.elements || [];
  const newEls = els.filter((e) => e.isNew);
  lines.push(
    `当前视口可交互元素 (${els.length} 个${newEls.length > 0 ? `，其中 ${newEls.length} 个为刚新出现的 [NEW]` : ""}):`
  );

  for (const el of els) {
    const newTag = el.isNew ? "[NEW] " : "";
    const frameTag = el.inIframe ? "[IFRAME] " : "";
    const valPart = el.value ? ` val="${el.value}"` : "";
    const checkedPart = typeof el.checked === "boolean" ? ` checked=${el.checked}` : "";
    const optPart = Array.isArray(el.options) && el.options.length > 0
      ? ` options=[${el.options.join("|")}]`
      : "";
    const hrefPart = el.href ? ` href="${el.href}"` : "";
    lines.push(`[${el.id}] ${newTag}${frameTag}<${el.tag}> "${el.text}"${valPart}${checkedPart}${optPart}${hrefPart} @${el.x},${el.y}`);
  }

  return lines.join("\n");
}

export function buildTurnPrompt({
  goal,
  steeringNotes,
  history,
  snapshot,
  siteHints = [],
  forcedVisionReason = "",
  hasAudioAttachment = false
}) {
  const sections = [];
  sections.push(`【用户目标】\n${goal || "请根据附带的用户语音音频理解并执行用户的最新指令"}`);

  if (hasAudioAttachment) {
    sections.push(
      `【重要：附带原生用户语音】\n本次请求附带了用户刚刚说的一段语音，请优先听清语音中的指令（可能是全新目标，也可能是中途打断改道或喊停），在 heard_voice 中转写后立即执行。`
    );
  }

  if (steeringNotes.length > 0) {
    sections.push(
      `【用户中途补充/打断指令（最高优先级，必须立即服从）】\n` +
        steeringNotes.map((n, i) => `${i + 1}. ${n}`).join("\n")
    );
  }

  if (siteHints.length > 0) {
    sections.push(
      `【该网站历史成功经验（可优先复用以减少试错）】\n` +
        siteHints.map((h, i) => `${i + 1}. 目标「${h.goal}」→ 路径：${h.path}`).join("\n")
    );
  }

  if (history.length > 0) {
    const recent = history.slice(-8);
    sections.push(
      `【最近执行历史与实时反馈】\n` + recent.map((h, i) => `${i + 1}. ${h}`).join("\n")
    );
  }

  if (forcedVisionReason) {
    sections.push(`【视觉兜底已触发】原因: ${forcedVisionReason}。本次请求已附带当前视口截图，请结合画面与元素列表做精准决策。`);
  }

  sections.push(`【当前页面快照】\n${formatSnapshotForPrompt(snapshot)}`);
  return sections.join("\n\n");
}

export function evaluateExpectation(action, result) {
  if (!result || !result.executed) {
    return { met: false, reason: (result && result.error) || "动作未执行成功" };
  }
  const expect = action.expect || "any";
  if (expect === "url_change" && !result.urlChanged) {
    if (result.domChanged && (result.addedElements || 0) >= 3) {
      return { met: true, reason: "网址未变但页面展开了新内容" };
    }
    return { met: false, reason: "预期页面跳转，但网址和主要界面均未发生变化" };
  }
  if (expect === "dom_change" && !result.domChanged && !result.urlChanged) {
    return { met: false, reason: "预期界面变化，但操作后未检测到明显 DOM 更新" };
  }
  return { met: true, reason: "符合预期" };
}

export class CapyPilotAgentEngine {
  constructor({ bridge, memoryStore = null, planFn = requestNextPlan, onEvent = () => {} }) {
    this.bridge = bridge;
    this.memoryStore = memoryStore;
    this.planFn = planFn;
    this.onEvent = onEvent;

    this.running = false;
    this.stopRequested = false;
    this.abortController = null;
    this.steeringQueue = [];
    this.pendingConfirmation = null;
    this.voicePausePromise = null;
    this.voicePauseResolver = null;

    this.metrics = {
      modelCalls: 0,
      actionsExecuted: 0,
      screenshotsUsed: 0,
      lastLatencyMs: 0,
      corrections: 0,
      memoryHits: 0
    };
  }

  emit(type, payload = {}) {
    this.onEvent({ type, ...payload, metrics: { ...this.metrics } });
  }

  // Called the instant VAD detects user speaking mid-execution: freezes queued actions & cancels current LLM call!
  pauseForVoiceInterrupt() {
    if (!this.running) return;
    if (!this.voicePausePromise) {
      this.voicePausePromise = new Promise((resolve) => {
        this.voicePauseResolver = resolve;
      });
    }
    if (this.abortController) {
      this.abortController.abort("VOICE_BARGE_IN");
    }
    this.emit("status", {
      state: "listening",
      message: "👂 检测到你开口说话，已暂停操作正在听取…"
    });
  }

  resumeFromVoicePause() {
    if (this.voicePauseResolver) {
      const resolve = this.voicePauseResolver;
      this.voicePauseResolver = null;
      this.voicePausePromise = null;
      resolve();
    }
  }

  steer(instruction, audio = null) {
    const text = String(instruction || "").trim();
    if (!text && !audio) {
      this.resumeFromVoicePause();
      return;
    }
    this.steeringQueue.push({ text, audio });
    this.emit("steer_received", {
      text: text || `🎙 语音打断指令（${audio?.durationMs ? `${(audio.durationMs / 1000).toFixed(1)}s` : "原生音频"}）`
    });
    if (this.abortController) {
      this.abortController.abort("STEER_INTERRUPT");
    }
    if (this.pendingConfirmation) {
      const resolve = this.pendingConfirmation.resolve;
      this.pendingConfirmation = null;
      resolve(false);
    }
    this.resumeFromVoicePause();
  }

  stop() {
    this.stopRequested = true;
    this.resumeFromVoicePause();
    if (this.abortController) {
      this.abortController.abort("USER_STOP");
    }
    if (this.pendingConfirmation) {
      const resolve = this.pendingConfirmation.resolve;
      this.pendingConfirmation = null;
      resolve(false);
    }
    this.bridge.clearOverlay?.().catch?.(() => {});
    this.emit("status", { state: "stopped", message: "已停止执行" });
  }

  resolveConfirmation(approved) {
    if (this.pendingConfirmation) {
      const resolve = this.pendingConfirmation.resolve;
      this.pendingConfirmation = null;
      resolve(Boolean(approved));
    }
  }

  waitForUserConfirmation(action, targetLabel) {
    return new Promise((resolve) => {
      this.pendingConfirmation = { resolve };
      this.emit("confirm_required", { action, targetLabel });
    });
  }

  async run(goal, config, options = {}) {
    const { startUrl = "", audio = null } = options;

    if (this.running) {
      this.steer(goal, audio);
      return;
    }

    this.running = true;
    this.stopRequested = false;
    this.steeringQueue = [];
    this.voicePausePromise = null;
    this.voicePauseResolver = null;
    this.metrics = {
      modelCalls: 0,
      actionsExecuted: 0,
      screenshotsUsed: 0,
      lastLatencyMs: 0,
      corrections: 0,
      memoryHits: 0
    };

    const maxTurns = Number(config.maxTurns || 12);
    const visionMode = config.visionMode || "auto";
    const safeMode = config.safeMode !== false;

    const history = [];
    const steeringNotes = [];
    const recordedSteps = [];
    let activeGoal = String(goal || "").trim();
    let pendingAudio = audio || null;
    let currentTabId = null;
    let firstPageUrl = "";
    let lastPageUrl = "";
    let requestVisionNext = false;
    let visionReason = "";

    this.emit("status", { state: "running", message: "正在准备执行…" });

    try {
      // Zero-turn Fast Launch: jump straight to Quick Task startUrl without spending a model call!
      if (startUrl && /^https?:\/\//i.test(startUrl)) {
        const preSnap = await this.bridge.getSnapshot(null);
        const curUrl = preSnap?.snapshot?.url || "";
        let sameOrigin = false;
        try {
          sameOrigin = new URL(curUrl).hostname === new URL(startUrl).hostname;
        } catch (_) {}

        if (!sameOrigin) {
          this.emit("log", {
            level: "",
            title: "⚡ 快捷任务零轮直达",
            detail: `直接打开起始网址 ${startUrl}（省去 1 次模型推理）`
          });
          const navRes = await this.bridge.navigate(startUrl);
          if (navRes && navRes.ok) {
            currentTabId = (navRes.tab && navRes.tab.id) || currentTabId;
            firstPageUrl = startUrl;
            recordedSteps.push({ type: "navigate", value: startUrl });
          }
        }
      }

      for (let turn = 1; turn <= maxTurns; turn++) {
        if (this.stopRequested) break;

        if (this.voicePausePromise) {
          await this.voicePausePromise;
          if (this.stopRequested) break;
        }

        // Absorb queued text or native-audio steering commands
        while (this.steeringQueue.length > 0) {
          const item = this.steeringQueue.shift();
          if (item.text) steeringNotes.push(item.text);
          if (item.audio) pendingAudio = item.audio;
        }

        const snapRes = await this.bridge.getSnapshot(currentTabId);
        if (!snapRes || !snapRes.ok) {
          throw new Error((snapRes && snapRes.error) || "无法读取当前网页内容");
        }
        const snapshot = snapRes.snapshot;
        currentTabId = snapRes.tabId || currentTabId;
        if (!firstPageUrl && snapshot.url && !snapshot.nonScriptable) {
          firstPageUrl = snapshot.url;
        }
        if (snapshot.url) lastPageUrl = snapshot.url;

        // Fetch learned Site Memory hints for this domain
        let siteHints = [];
        if (this.memoryStore && snapshot.url && !snapshot.nonScriptable) {
          siteHints = await this.memoryStore.getHintsForUrl(snapshot.url).catch(() => []);
          if (siteHints.length > 0 && turn === 1) {
            this.metrics.memoryHits = siteHints.length;
            this.emit("log", {
              level: "",
              title: `🧠 命中站点记忆（${siteHints.length} 条）`,
              detail: siteHints.map((h) => `• ${h.goal}：${h.path}`).join("\n")
            });
          }
        }

        // Smart On-Demand Vision decision
        let screenshot = null;
        const shouldUseVision =
          visionMode === "always" ||
          (visionMode === "auto" &&
            (requestVisionNext ||
              (!snapshot.nonScriptable && (snapshot.elements || []).length < 5)));

        if (shouldUseVision && !snapshot.nonScriptable) {
          if (!visionReason) {
            visionReason =
              visionMode === "always" ? "用户开启了每步截图" : "当前页面可交互 DOM 元素极少";
          }
          const shotRes = await this.bridge.captureScreenshot();
          if (shotRes && shotRes.ok) {
            screenshot = shotRes;
            this.metrics.screenshotsUsed += 1;
            this.emit("vision_triggered", { reason: visionReason });
          }
        }

        const audioForTurn = pendingAudio;
        pendingAudio = null;

        const promptText = buildTurnPrompt({
          goal: activeGoal,
          steeringNotes,
          history,
          snapshot,
          siteHints,
          forcedVisionReason: screenshot ? visionReason : "",
          hasAudioAttachment: Boolean(audioForTurn)
        });
        requestVisionNext = false;
        visionReason = "";

        this.abortController = new AbortController();
        const t0 = Date.now();
        let planResult;
        try {
          this.emit("status", {
            state: "thinking",
            message: `第 ${turn} 轮决策中${audioForTurn ? "（原生听音）" : ""}${screenshot ? "（含画面）" : "（极速模式）"}…`
          });
          planResult = await this.planFn(
            config,
            promptText,
            screenshot,
            this.abortController.signal,
            audioForTurn
          );
        } catch (err) {
          if (this.stopRequested) break;
          if (this.voicePausePromise) {
            await this.voicePausePromise;
            if (this.stopRequested) break;
          }
          if (this.steeringQueue.length > 0) {
            this.emit("log", {
              level: "steer",
              title: "已打断当前思考",
              detail: "收到你的新指令，立刻按最新要求重新规划…"
            });
            continue;
          }
          throw err;
        } finally {
          this.abortController = null;
        }

        this.metrics.modelCalls += 1;
        this.metrics.lastLatencyMs = Date.now() - t0;

        const plan = planResult.plan;

        // If Gemini heard a native audio command, display the heard transcript & persist it as goal/steering!
        if (plan.heard_voice && String(plan.heard_voice).trim()) {
          const heard = String(plan.heard_voice).trim();
          if (!activeGoal) activeGoal = heard;
          else steeringNotes.push(heard);
          this.emit("voice_heard", { text: heard });
        }

        this.emit("plan", {
          turn,
          thought: plan.thought,
          message: plan.message,
          status: plan.status,
          actionCount: (plan.actions || []).length
        });

        if (plan.status === "done") {
          await this.bridge.clearOverlay?.().catch?.(() => {});
          // Auto-learn successful path into Site Memory!
          if (this.memoryStore && recordedSteps.length > 0 && activeGoal) {
            const saved = await this.memoryStore
              .recordSuccessfulRun({
                startUrl: firstPageUrl || lastPageUrl,
                finalUrl: lastPageUrl,
                goal: activeGoal,
                steps: recordedSteps
              })
              .catch(() => null);
            if (saved) {
              this.emit("memory_saved", saved);
            }
          }
          this.emit("status", {
            state: "done",
            message: plan.message || "任务已完成！"
          });
          return;
        }

        if (plan.status === "ask_user") {
          this.emit("status", {
            state: "waiting_user",
            message: plan.message || "需要你的协助或进一步指令（直接说或输入即可继续）"
          });
          return;
        }

        if (plan.status === "need_vision") {
          if (visionMode === "off") {
            history.push("模型请求视觉截图，但当前关闭了截图模式，请仅依赖页面元素和滚动寻找入口。");
          } else {
            requestVisionNext = true;
            visionReason = plan.message || "模型主动请求视觉画面确认图标/布局";
            this.metrics.corrections += 1;
          }
          continue;
        }

        const actions = Array.isArray(plan.actions) ? plan.actions.slice(0, 3) : [];
        if (actions.length === 0) {
          this.emit("status", {
            state: "waiting_user",
            message: plan.message || "没有可执行动作，请补充说明你想点什么。"
          });
          return;
        }

        // Execute speculative batch locally without extra model round-trips
        for (let i = 0; i < actions.length; i++) {
          if (this.stopRequested) break;
          if (this.voicePausePromise) {
            await this.voicePausePromise;
            if (this.stopRequested) break;
          }
          if (this.steeringQueue.length > 0) {
            this.emit("log", {
              level: "steer",
              title: "中途打断队列",
              detail: `已跳过剩余 ${actions.length - i} 个预定动作，按你的新指令重新观察页面`
            });
            break;
          }

          const action = actions[i];
          this.emit("action_start", { action, index: i + 1, total: actions.length });

          let execResult;
          if (action.type === "navigate") {
            const navRes = await this.bridge.navigate(action.value);
            if (navRes && navRes.ok) {
              currentTabId = (navRes.tab && navRes.tab.id) || currentTabId;
              lastPageUrl = action.value;
              execResult = {
                executed: true,
                urlChanged: true,
                domChanged: true,
                newUrl: action.value,
                summary: `已打开网址 ${action.value}`
              };
            } else {
              execResult = {
                executed: false,
                error: (navRes && navRes.error) || "打开网址失败"
              };
            }
          } else {
            const bgRes = await this.bridge.executeAction(currentTabId, action, safeMode);
            if (!bgRes || !bgRes.ok) {
              execResult = {
                executed: false,
                error: (bgRes && bgRes.error) || "执行页面动作失败"
              };
            } else {
              execResult = bgRes.result;
              if (execResult && execResult.requiresConfirmation) {
                this.emit("status", {
                  state: "confirm",
                  message: `等待确认：是否点击「${execResult.targetLabel}」？`
                });
                const approved = await this.waitForUserConfirmation(action, execResult.targetLabel);
                if (this.stopRequested) break;
                if (!approved) {
                  history.push(`用户拒绝点击敏感按钮「${execResult.targetLabel}」，请换其他方式或询问用户。`);
                  this.emit("log", {
                    level: "warn",
                    title: "已取消敏感操作",
                    detail: `跳过点击「${execResult.targetLabel}」`
                  });
                  break;
                }
                const retryRes = await this.bridge.executeAction(
                  currentTabId,
                  { ...action, confirmed: true },
                  safeMode
                );
                execResult = (retryRes && retryRes.result) || { executed: false, error: "确认后执行失败" };
              }
              if (execResult && execResult.newTabId) {
                currentTabId = execResult.newTabId;
              }
              if (execResult && execResult.newUrl) {
                lastPageUrl = execResult.newUrl;
              }
            }
          }

          if (execResult && execResult.executed) {
            this.metrics.actionsExecuted += 1;
            recordedSteps.push({
              type: action.type,
              target: execResult.targetLabel || action.reason,
              value: action.value || ""
            });
          }

          const check = evaluateExpectation(action, execResult);
          this.emit("action_done", {
            action,
            result: execResult,
            expectationMet: check.met,
            checkReason: check.reason
          });

          history.push(
            `${action.type}(${action.element_id ?? action.value ?? ""}) 「${action.reason}」 => ${
              execResult.summary || execResult.error || "完成"
            } [${check.met ? "符合预期" : `触发纠错: ${check.reason}`}]`
          );

          if (!check.met) {
            this.metrics.corrections += 1;
            if (visionMode === "auto") {
              requestVisionNext = true;
              visionReason = `上一步「${action.reason}」未达成预期（${check.reason}），自动切入视觉兜底纠错`;
            }
            break;
          }

          if (execResult.urlChanged || execResult.switchedToNewTab) {
            break;
          }
        }
      }

      if (!this.stopRequested) {
        this.emit("status", {
          state: "waiting_user",
          message: `已执行 ${maxTurns} 轮仍未完全结束，你可以查看页面并补充指令继续。`
        });
      }
    } catch (err) {
      if (!this.stopRequested) {
        this.emit("status", {
          state: "error",
          message: err && err.message ? err.message : String(err)
        });
      }
    } finally {
      this.running = false;
      this.abortController = null;
      this.resumeFromVoicePause();
    }
  }
}
