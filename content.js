// content.js - Skydive Mini v0.2 Page Perception, Event-Driven Diffing, Action Executor & Visual Overlay
// Supports Chromium (Edge/Chrome), Shadow DOM (YouTube), SPA video sites (Bilibili),
// native <select> option extraction & 1-step selection, and compact page digest for summaries.

(() => {
  if (window.__skydiveMiniLoaded) return;
  window.__skydiveMiniLoaded = true;

  const elementRegistry = new Map();
  let lastSnapshotLabels = new Set();

  const SENSITIVE_PATTERNS = [
    /删除|移除|清空|取消收藏|注销|退订|退款|付款|立即支付|提交订单|确认支付|确认下单|退出登录|退出账号/i,
    /\b(delete|remove|clear all|unsubscribe|logout|log out|sign out|pay now|checkout|purchase|place order|confirm payment)\b/i
  ];

  const INTERACTIVE_SELECTOR = [
    "a[href]",
    "button",
    "input:not([type='hidden'])",
    "textarea",
    "select",
    "[role='button']",
    "[role='link']",
    "[role='menuitem']",
    "[role='tab']",
    "[role='option']",
    "[role='checkbox']",
    "[role='switch']",
    "[role='combobox']",
    "[tabindex]:not([tabindex='-1'])",
    "summary"
  ].join(",");

  function cleanText(str, maxLen = 70) {
    if (!str) return "";
    return String(str).replace(/\s+/g, " ").trim().slice(0, maxLen);
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      parseFloat(style.opacity) === 0
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    return true;
  }

  function isInViewport(rect) {
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    return rect.bottom >= -40 && rect.top <= vh + 180 && rect.right >= -40 && rect.left <= vw + 40;
  }

  function getElementLabel(el) {
    if (el.tagName === "SELECT") {
      const selected = el.options && el.selectedIndex >= 0 ? cleanText(el.options[el.selectedIndex].textContent, 30) : "";
      const aria = cleanText(el.getAttribute("aria-label") || el.getAttribute("name") || el.getAttribute("title"), 30);
      return [aria ? `下拉:${aria}` : "下拉选择框", selected ? `当前:${selected}` : ""].filter(Boolean).join(" | ");
    }

    const aria = cleanText(el.getAttribute("aria-label"), 60);
    const title = cleanText(el.getAttribute("title"), 60);
    const placeholder = cleanText(el.getAttribute("placeholder"), 50);
    const alt = el.tagName === "IMG" ? cleanText(el.getAttribute("alt"), 50) : "";
    let text = cleanText(el.innerText || el.textContent, 70);

    if (!text && !aria && !title) {
      const img = el.querySelector("img[alt]");
      if (img) text = cleanText(img.getAttribute("alt"), 50);
    }
    if (!text && !aria && !title) {
      const svgTitle = el.querySelector("svg title");
      if (svgTitle) text = cleanText(svgTitle.textContent, 50);
    }

    const parts = [];
    if (text) parts.push(text);
    if (aria && aria !== text) parts.push(`aria:${aria}`);
    if (title && title !== text && title !== aria) parts.push(`title:${title}`);
    if (placeholder && placeholder !== text) parts.push(`placeholder:${placeholder}`);
    if (alt && alt !== text) parts.push(`alt:${alt}`);
    return parts.join(" | ").slice(0, 95);
  }

  function collectElementsDeep(root, results, depth = 0) {
    if (!root || depth > 5) return;
    let nodes = [];
    try {
      nodes = root.querySelectorAll(INTERACTIVE_SELECTOR);
    } catch (_) {
      return;
    }
    for (const el of nodes) {
      results.push(el);
    }
    const all = root.querySelectorAll("*");
    for (const el of all) {
      if (el.shadowRoot) {
        collectElementsDeep(el.shadowRoot, results, depth + 1);
      }
    }
  }

  function isLikelyClickableContainer(el) {
    if (!el || el.nodeType !== 1) return false;
    const style = window.getComputedStyle(el);
    if (style.cursor !== "pointer") return false;
    const tag = el.tagName.toLowerCase();
    if (["div", "li", "span", "ytd-compact-video-renderer", "ytd-video-renderer"].includes(tag)) {
      const rect = el.getBoundingClientRect();
      return rect.width >= 20 && rect.height >= 20 && rect.width < window.innerWidth * 0.95 && rect.height < 420;
    }
    return false;
  }

  function extractReadableDigest(maxChars = 550) {
    const main =
      document.querySelector("article, main, [role='main'], .content, .article, #content") ||
      document.body;
    if (!main) return "";
    const text = cleanText(main.innerText, maxChars);
    return text;
  }

  function extractPageSnapshot(maxElements = 115) {
    elementRegistry.clear();

    const rawCandidates = [];
    collectElementsDeep(document, rawCandidates, 0);

    const extraNodes = document.querySelectorAll("div, li, span");
    let extraCount = 0;
    for (const el of extraNodes) {
      if (extraCount >= 80) break;
      if (
        el.childElementCount <= 4 &&
        isLikelyClickableContainer(el) &&
        isElementVisible(el) &&
        cleanText(el.innerText, 40).length >= 1
      ) {
        rawCandidates.push(el);
        extraCount++;
      }
    }

    const seen = new Set();
    const scored = [];
    const vh = window.innerHeight || document.documentElement.clientHeight;

    for (const el of rawCandidates) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.closest("#skydive-mini-overlay-root")) continue;
      if (!isElementVisible(el)) continue;

      const rect = el.getBoundingClientRect();
      if (!isInViewport(rect)) continue;

      const label = getElementLabel(el);
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role") || "";
      const isInput = tag === "input" || tag === "textarea" || tag === "select";

      if (!label && !isInput) continue;

      const dedupeKey = `${Math.round(rect.left / 8)}_${Math.round(rect.top / 8)}_${label.slice(0, 30)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      let priority = 0;
      if (rect.top >= 0 && rect.bottom <= vh) priority += 10;
      if (tag === "a" || tag === "button" || isInput || role === "tab" || role === "menuitem" || role === "combobox") {
        priority += 6;
      }
      if (
        el.getAttribute("aria-expanded") === "true" ||
        el.closest("[role='menu'], [role='dialog'], [role='listbox'], .popover, .dropdown")
      ) {
        priority += 12;
      }

      scored.push({ el, rect, label, tag, role, isInput, priority });
    }

    scored.sort((a, b) => {
      if (b.priority !== a.priority && (b.priority >= 20 || a.priority >= 20)) {
        return b.priority - a.priority;
      }
      const rowDiff = Math.round(a.rect.top / 24) - Math.round(b.rect.top / 24);
      if (rowDiff !== 0) return rowDiff;
      return a.rect.left - b.rect.left;
    });

    const selected = scored.slice(0, maxElements);
    const elements = [];
    const currentLabels = new Set();

    selected.forEach((item, index) => {
      const id = index + 1;
      elementRegistry.set(id, item.el);

      const hrefRaw = item.tag === "a" ? item.el.getAttribute("href") : "";
      let hrefHint = "";
      if (hrefRaw && !hrefRaw.startsWith("javascript:")) {
        hrefHint = hrefRaw.slice(0, 60);
      }

      const labelKey = `${item.tag}:${item.label}`;
      currentLabels.add(labelKey);
      const isNew = lastSnapshotLabels.size > 0 && !lastSnapshotLabels.has(labelKey);

      const entry = {
        id,
        tag: item.role ? `${item.tag}[${item.role}]` : item.tag,
        text: item.label || "(输入框)",
        x: Math.round(item.rect.left + item.rect.width / 2),
        y: Math.round(item.rect.top + item.rect.height / 2),
        isNew
      };

      if (item.tag === "select" && item.el.options) {
        const opts = Array.from(item.el.options)
          .map((o) => cleanText(o.textContent, 24))
          .filter(Boolean)
          .slice(0, 18);
        entry.options = opts;
      } else if (item.isInput) {
        entry.inputType = item.el.getAttribute("type") || item.tag;
        if (item.inputType === "checkbox" || item.inputType === "radio") {
          entry.checked = Boolean(item.el.checked);
        } else if (item.el.value) {
          entry.value = cleanText(item.el.value, 40);
        }
      }
      if (hrefHint) entry.href = hrefHint;
      elements.push(entry);
    });

    lastSnapshotLabels = currentLabels;

    const videos = Array.from(document.querySelectorAll("video"));
    const videoInfo =
      videos.length > 0
        ? {
            count: videos.length,
            playing: videos.some((v) => !v.paused && !v.ended && v.readyState >= 2),
            currentTime: Math.round(videos[0].currentTime || 0)
          }
        : null;

    const headingTexts = Array.from(document.querySelectorAll("h1, h2, h3, [role='heading']"))
      .filter((h) => isElementVisible(h))
      .map((h) => cleanText(h.innerText, 50))
      .filter(Boolean)
      .slice(0, 8);

    return {
      url: window.location.href,
      title: document.title || "",
      scrollY: Math.round(window.scrollY),
      viewportHeight: vh,
      scrollHeight: document.documentElement.scrollHeight || 0,
      headings: headingTexts,
      videoInfo,
      pageDigest: extractReadableDigest(520),
      elements
    };
  }

  // --- Visual Highlight Overlay ---
  function getOverlayRoot() {
    let root = document.getElementById("skydive-mini-overlay-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "skydive-mini-overlay-root";
      Object.assign(root.style, {
        position: "fixed",
        inset: "0",
        pointerEvents: "none",
        zIndex: "2147483647"
      });
      document.documentElement.appendChild(root);
    }
    return root;
  }

  function clearOverlay() {
    const root = document.getElementById("skydive-mini-overlay-root");
    if (root) root.innerHTML = "";
  }

  function showHighlight(el, caption, color = "#FACC15") {
    const root = getOverlayRoot();
    root.innerHTML = "";
    if (!el) return;
    const rect = el.getBoundingClientRect();

    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed",
      left: `${Math.max(0, rect.left - 4)}px`,
      top: `${Math.max(0, rect.top - 4)}px`,
      width: `${Math.max(14, rect.width + 8)}px`,
      height: `${Math.max(14, rect.height + 8)}px`,
      border: "2.5px solid #18181B",
      borderRadius: "10px",
      background: "rgba(250, 204, 21, 0.22)",
      boxShadow: "3px 3px 0 #18181B",
      transition: "all 120ms ease"
    });

    const tag = document.createElement("div");
    tag.textContent = `Skydive · ${caption}`;
    Object.assign(tag.style, {
      position: "fixed",
      left: `${Math.max(8, Math.min(window.innerWidth - 240, rect.left))}px`,
      top: `${rect.top > 38 ? rect.top - 34 : Math.min(window.innerHeight - 36, rect.bottom + 8)}px`,
      background: color === "#f59e0b" ? "#FEF08A" : color === "#8b5cf6" ? "#DBEAFE" : "#FACC15",
      color: "#18181B",
      fontSize: "12px",
      fontWeight: "800",
      fontFamily: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
      padding: "4px 10px",
      borderRadius: "999px",
      border: "2px solid #18181B",
      boxShadow: "2px 2px 0 #18181B",
      whiteSpace: "nowrap",
      maxWidth: "280px",
      overflow: "hidden",
      textOverflow: "ellipsis"
    });

    root.appendChild(box);
    root.appendChild(tag);
  }

  // --- Event-Driven Page Settle Detection ---
  function waitForPageSettle(beforeUrl, maxWaitMs = 2200, quietMs = 340) {
    return new Promise((resolve) => {
      let mutationCount = 0;
      let addedElements = 0;
      let settled = false;
      let quietTimer = null;
      let urlChanged = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        observer.disconnect();
        clearTimeout(maxTimer);
        if (quietTimer) clearTimeout(quietTimer);
        if (window.location.href !== beforeUrl) urlChanged = true;
        resolve({
          urlChanged,
          newUrl: window.location.href,
          domChanged: mutationCount > 0 || urlChanged,
          mutationCount,
          addedElements
        });
      };

      const resetQuiet = () => {
        if (quietTimer) clearTimeout(quietTimer);
        quietTimer = setTimeout(finish, quietMs);
      };

      const observer = new MutationObserver((mutations) => {
        mutationCount += mutations.length;
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length > 0) {
            addedElements += m.addedNodes.length;
          }
        }
        if (window.location.href !== beforeUrl) {
          urlChanged = true;
        }
        resetQuiet();
      });

      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "aria-expanded", "hidden", "open"]
      });

      quietTimer = setTimeout(finish, 480);
      const maxTimer = setTimeout(finish, maxWaitMs);
    });
  }

  function isSensitiveElement(el) {
    const label = getElementLabel(el);
    return SENSITIVE_PATTERNS.some((re) => re.test(label));
  }

  function dispatchPointerSequence(el, type) {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const common = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: cx,
      clientY: cy
    };

    if (type === "hover") {
      el.dispatchEvent(new PointerEvent("pointerenter", { ...common, bubbles: false }));
      el.dispatchEvent(new MouseEvent("mouseenter", { ...common, bubbles: false }));
      el.dispatchEvent(new PointerEvent("pointerover", common));
      el.dispatchEvent(new MouseEvent("mouseover", common));
      el.dispatchEvent(new MouseEvent("mousemove", common));
      return;
    }

    el.dispatchEvent(new PointerEvent("pointerover", common));
    el.dispatchEvent(new MouseEvent("mouseover", common));
    el.dispatchEvent(new PointerEvent("pointerdown", common));
    el.dispatchEvent(new MouseEvent("mousedown", common));
    el.focus?.();
    el.dispatchEvent(new PointerEvent("pointerup", common));
    el.dispatchEvent(new MouseEvent("mouseup", common));
    el.click();
  }

  function setNativeInputValue(el, value) {
    el.focus();
    const proto =
      el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function executeAction(action, safeMode = true) {
    const beforeUrl = window.location.href;
    const type = action.type;

    if (type === "wait") {
      const ms = Math.min(3000, Math.max(200, Number(action.ms || 800)));
      await new Promise((r) => setTimeout(r, ms));
      return {
        executed: true,
        urlChanged: window.location.href !== beforeUrl,
        newUrl: window.location.href,
        domChanged: true,
        summary: `等待了 ${ms}ms`
      };
    }

    if (type === "scroll") {
      const dir = action.value || "down";
      const amount = Math.round((window.innerHeight || 720) * 0.72);
      if (dir === "top") window.scrollTo({ top: 0, behavior: "smooth" });
      else if (dir === "bottom") window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
      else if (dir === "up") window.scrollBy({ top: -amount, behavior: "smooth" });
      else window.scrollBy({ top: amount, behavior: "smooth" });

      const settle = await waitForPageSettle(beforeUrl, 1200, 320);
      return {
        executed: true,
        ...settle,
        domChanged: true,
        summary: `已向${dir === "up" ? "上" : dir === "top" ? "顶部" : dir === "bottom" ? "底部" : "下"}滚动页面`
      };
    }

    if (type === "press_key") {
      const key = action.value || "Enter";
      const target = document.activeElement || document.body;
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyboardEvent("keypress", { key, bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true }));
      if (key === "Enter" && target.form) {
        target.form.requestSubmit?.();
      }
      const settle = await waitForPageSettle(beforeUrl, 2000, 350);
      return {
        executed: true,
        ...settle,
        summary: `按下按键 ${key}`
      };
    }

    // Element-targeted actions: click / hover / type / select_option
    const el = elementRegistry.get(Number(action.element_id));
    if (!el || !el.isConnected) {
      return {
        executed: false,
        error: `元素 [${action.element_id}] 已失效或不在当前页面中（页面可能已刷新）`
      };
    }

    const label = getElementLabel(el) || `#${action.element_id}`;

    if (type === "click" && safeMode && !action.confirmed && isSensitiveElement(el)) {
      showHighlight(el, `等待确认: ${label}`, "#f59e0b");
      return {
        executed: false,
        requiresConfirmation: true,
        targetLabel: label,
        summary: `检测到敏感按钮「${label}」，等待你的确认`
      };
    }

    el.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
    const captionMap = {
      hover: `悬停 [${action.element_id}] ${label}`,
      type: `输入 [${action.element_id}]`,
      select_option: `选择 [${action.element_id}] → ${action.value || ""}`,
      click: `点击 [${action.element_id}] ${label}`
    };
    showHighlight(
      el,
      captionMap[type] || `${type} [${action.element_id}]`,
      type === "hover" ? "#8b5cf6" : type === "select_option" ? "#10b981" : "#3b82f6"
    );

    await new Promise((r) => setTimeout(r, 110));

    if (type === "select_option") {
      const wanted = cleanText(action.value || "", 60).toLowerCase();
      if (el.tagName === "SELECT" && el.options) {
        const opts = Array.from(el.options);
        let matched =
          opts.find((o) => cleanText(o.textContent, 60).toLowerCase() === wanted || String(o.value).toLowerCase() === wanted) ||
          opts.find((o) => cleanText(o.textContent, 60).toLowerCase().includes(wanted));
        if (!matched) {
          return {
            executed: false,
            error: `下拉框 [${action.element_id}] 中未找到选项「${action.value}」`
          };
        }
        el.focus();
        el.value = matched.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        const settle = await waitForPageSettle(beforeUrl, 2200, 380);
        const chosenText = cleanText(matched.textContent, 40);
        return {
          executed: true,
          ...settle,
          domChanged: true,
          targetLabel: chosenText,
          summary: `已在下拉框 [${action.element_id}] 选中「${chosenText}」`
        };
      }
      // Fallback for custom dropdown triggers: click to expand
      dispatchPointerSequence(el, "click");
      const settle = await waitForPageSettle(beforeUrl, 1600, 350);
      return {
        executed: true,
        ...settle,
        targetLabel: label,
        summary: `已展开自定义下拉控件 [${action.element_id}]「${label}」`
      };
    }

    if (type === "hover") {
      dispatchPointerSequence(el, "hover");
      const settle = await waitForPageSettle(beforeUrl, 1600, 360);
      return {
        executed: true,
        ...settle,
        targetLabel: label,
        summary: `悬停在 [${action.element_id}]「${label}」${settle.addedElements > 0 ? `（展开了 ${settle.addedElements} 个新元素）` : ""}`
      };
    }

    if (type === "type") {
      const text = String(action.value ?? "");
      setNativeInputValue(el, text);
      if (action.submit) {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        if (el.form) el.form.requestSubmit?.();
      }
      const settle = await waitForPageSettle(beforeUrl, 1800, 350);
      return {
        executed: true,
        ...settle,
        domChanged: true,
        targetLabel: label,
        summary: `在 [${action.element_id}] 输入「${text}」${action.submit ? "并回车" : ""}`
      };
    }

    if (type === "click") {
      dispatchPointerSequence(el, "click");
      const settle = await waitForPageSettle(beforeUrl, 2400, 380);
      return {
        executed: true,
        ...settle,
        targetLabel: label,
        summary: `点击了 [${action.element_id}]「${label}」${settle.urlChanged ? "（页面已跳转）" : settle.addedElements > 0 ? `（页面更新 +${settle.addedElements}）` : ""}`
      };
    }

    return { executed: false, error: `不支持的动作类型: ${type}` };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "SKYDIVE_PING") {
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "CONTENT_EXTRACT_SNAPSHOT") {
      try {
        const snapshot = extractPageSnapshot(msg.maxElements || 115);
        sendResponse({ ok: true, snapshot });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
      return false;
    }
    if (msg.type === "CONTENT_EXECUTE_ACTION") {
      executeAction(msg.action, msg.safeMode !== false)
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ executed: false, error: err && err.message ? err.message : String(err) }));
      return true;
    }
    if (msg.type === "CONTENT_CLEAR_OVERLAY") {
      clearOverlay();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();
