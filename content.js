// content.js - CapyPilot v1.0 Page Perception, Event-Driven Diffing, Action Executor & Visual Overlay
// Supports Chromium (Edge/Chrome), Shadow DOM (YouTube), SPA video sites (Bilibili),
// native <select> option extraction & 1-step selection, and compact page digest for summaries.

(() => {
  if (window.__capyPilotLoaded) return;
  window.__capyPilotLoaded = true;

  const IS_TOP_FRAME = window === window.top;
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

  function getElWindow(el) {
    return (el && el.ownerDocument && el.ownerDocument.defaultView) || window;
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const win = getElWindow(el);
    const style = win.getComputedStyle(el);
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

  function isRectInViewport(left, top, right, bottom) {
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    return bottom >= -40 && top <= vh + 180 && right >= -40 && left <= vw + 40;
  }

  function getElementLabel(el) {
    if (!el || el.nodeType !== 1) return "";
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

  function collectElementsDeep(
    root,
    results,
    depth = 0,
    offsetX = 0,
    offsetY = 0,
    inIframe = !IS_TOP_FRAME,
    crossOriginFrames = [],
    sameOriginDocs = []
  ) {
    if (!root || depth > 5) return;
    let nodes = [];
    try {
      nodes = root.querySelectorAll(INTERACTIVE_SELECTOR);
    } catch (_) {
      return;
    }
    for (const el of nodes) {
      results.push({ el, offsetX, offsetY, inIframe });
    }

    let all = [];
    try {
      all = root.querySelectorAll("*");
    } catch (_) {
      return;
    }

    for (const el of all) {
      if (el.shadowRoot) {
        collectElementsDeep(
          el.shadowRoot,
          results,
          depth + 1,
          offsetX,
          offsetY,
          inIframe,
          crossOriginFrames,
          sameOriginDocs
        );
      }

      if (depth <= 3 && (el.tagName === "IFRAME" || el.tagName === "FRAME")) {
        if (!isElementVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        const absLeft = rect.left + offsetX;
        const absTop = rect.top + offsetY;
        const absRight = rect.right + offsetX;
        const absBottom = rect.bottom + offsetY;
        if (!isRectInViewport(absLeft, absTop, absRight, absBottom)) continue;

        let childDoc = null;
        try {
          childDoc = el.contentDocument;
        } catch (_) {
          childDoc = null;
        }

        if (childDoc && childDoc.documentElement) {
          sameOriginDocs.push(childDoc);
          collectElementsDeep(
            childDoc,
            results,
            depth + 1,
            absLeft,
            absTop,
            true,
            crossOriginFrames,
            sameOriginDocs
          );
        } else {
          crossOriginFrames.push({
            src: (el.getAttribute("src") || "").slice(0, 100),
            x: Math.round(absLeft),
            y: Math.round(absTop),
            w: Math.round(rect.width),
            h: Math.round(rect.height)
          });
        }
      }
    }
  }

  function isLikelyClickableContainer(el) {
    if (!el || el.nodeType !== 1) return false;
    const win = getElWindow(el);
    const style = win.getComputedStyle(el);
    if (style.cursor !== "pointer") return false;
    const tag = el.tagName.toLowerCase();
    if (["div", "li", "span", "ytd-compact-video-renderer", "ytd-video-renderer"].includes(tag)) {
      const rect = el.getBoundingClientRect();
      return rect.width >= 20 && rect.height >= 20 && rect.width < win.innerWidth * 0.95 && rect.height < 420;
    }
    return false;
  }

  function extractReadableDigest(maxChars = 550, sameOriginDocs = []) {
    const main =
      document.querySelector("article, main, [role='main'], .content, .article, #content") ||
      document.body;
    let text = main ? cleanText(main.innerText, maxChars) : "";

    if (text.length < 180 && sameOriginDocs.length > 0) {
      const extras = [];
      for (const doc of sameOriginDocs.slice(0, 3)) {
        const subMain =
          doc.querySelector("article, main, [role='main'], .content, #content") || doc.body;
        const subText = subMain ? cleanText(subMain.innerText, Math.floor(maxChars / 2)) : "";
        if (subText) extras.push(subText);
      }
      if (extras.length > 0) {
        text = [text, ...extras].filter(Boolean).join(" | ").slice(0, maxChars);
      }
    }
    return text;
  }

  function extractPageSnapshot(maxElements = 115) {
    elementRegistry.clear();

    const rawCandidates = [];
    const crossOriginFrames = [];
    const sameOriginDocs = [];
    collectElementsDeep(document, rawCandidates, 0, 0, 0, !IS_TOP_FRAME, crossOriginFrames, sameOriginDocs);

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
        rawCandidates.push({ el, offsetX: 0, offsetY: 0, inIframe: !IS_TOP_FRAME });
        extraCount++;
      }
    }

    const seen = new Set();
    const scored = [];
    const vh = window.innerHeight || document.documentElement.clientHeight;

    for (const cand of rawCandidates) {
      const { el, offsetX, offsetY, inIframe } = cand;
      if (seen.has(el)) continue;
      seen.add(el);
      if (el.closest && el.closest("#capy-pilot-overlay-root")) continue;
      if (!isElementVisible(el)) continue;

      const rawRect = el.getBoundingClientRect();
      const absLeft = rawRect.left + offsetX;
      const absTop = rawRect.top + offsetY;
      const absRight = rawRect.right + offsetX;
      const absBottom = rawRect.bottom + offsetY;
      if (!isRectInViewport(absLeft, absTop, absRight, absBottom)) continue;

      const label = getElementLabel(el);
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role") || "";
      const isInput = tag === "input" || tag === "textarea" || tag === "select";

      if (!label && !isInput) continue;

      const dedupeKey = `${Math.round(absLeft / 8)}_${Math.round(absTop / 8)}_${label.slice(0, 30)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      let priority = 0;
      if (absTop >= 0 && absBottom <= vh) priority += 10;
      if (tag === "a" || tag === "button" || isInput || role === "tab" || role === "menuitem" || role === "combobox") {
        priority += 6;
      }
      if (
        el.getAttribute("aria-expanded") === "true" ||
        (el.closest && el.closest("[role='menu'], [role='dialog'], [role='listbox'], .popover, .dropdown"))
      ) {
        priority += 12;
      }

      scored.push({
        el,
        offsetX,
        offsetY,
        inIframe,
        absLeft,
        absTop,
        width: rawRect.width,
        height: rawRect.height,
        label,
        tag,
        role,
        isInput,
        priority
      });
    }

    scored.sort((a, b) => {
      if (b.priority !== a.priority && (b.priority >= 20 || a.priority >= 20)) {
        return b.priority - a.priority;
      }
      const rowDiff = Math.round(a.absTop / 24) - Math.round(b.absTop / 24);
      if (rowDiff !== 0) return rowDiff;
      return a.absLeft - b.absLeft;
    });

    const selected = scored.slice(0, maxElements);
    const elements = [];
    const currentLabels = new Set();

    selected.forEach((item, index) => {
      const id = index + 1;
      elementRegistry.set(id, {
        el: item.el,
        offsetX: item.offsetX,
        offsetY: item.offsetY
      });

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
        x: Math.round(item.absLeft + item.width / 2),
        y: Math.round(item.absTop + item.height / 2),
        isNew
      };

      if (item.inIframe) {
        entry.inIframe = true;
      }

      if (item.tag === "select" && item.el.options) {
        const opts = Array.from(item.el.options)
          .map((o) => cleanText(o.textContent, 24))
          .filter(Boolean)
          .slice(0, 18);
        entry.options = opts;
      } else if (item.isInput) {
        entry.inputType = item.el.getAttribute("type") || item.tag;
        if (entry.inputType === "checkbox" || entry.inputType === "radio") {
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
      viewportWidth: window.innerWidth || document.documentElement.clientWidth || 0,
      viewportHeight: vh,
      scrollHeight: document.documentElement.scrollHeight || 0,
      headings: headingTexts,
      videoInfo,
      pageDigest: extractReadableDigest(520, sameOriginDocs),
      hasCrossOriginFrames: crossOriginFrames.length > 0,
      crossOriginFrameCount: crossOriginFrames.length,
      elements
    };
  }

  // Expose child-frame snapshot collector for single-IPC multi-frame aggregation from background.js
  window.__capyPilotExtractChildSnapshot = () => {
    if (IS_TOP_FRAME) return null;
    try {
      return extractPageSnapshot(40);
    } catch (_) {
      return null;
    }
  };

  // --- Visual Highlight Overlay ---
  function getOverlayRoot() {
    let root = document.getElementById("capy-pilot-overlay-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "capy-pilot-overlay-root";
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
    const root = document.getElementById("capy-pilot-overlay-root");
    if (root) root.innerHTML = "";
  }

  function showHighlight(el, caption, color = "#FACC15", offsetX = 0, offsetY = 0) {
    const root = getOverlayRoot();
    root.innerHTML = "";
    if (!el) return;
    const rawRect = el.getBoundingClientRect();
    const left = rawRect.left + offsetX;
    const top = rawRect.top + offsetY;
    const bottom = rawRect.bottom + offsetY;

    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed",
      left: `${Math.max(0, left - 4)}px`,
      top: `${Math.max(0, top - 4)}px`,
      width: `${Math.max(14, rawRect.width + 8)}px`,
      height: `${Math.max(14, rawRect.height + 8)}px`,
      border: "2.5px solid #18181B",
      borderRadius: "10px",
      background: "rgba(250, 204, 21, 0.22)",
      boxShadow: "3px 3px 0 #18181B",
      transition: "all 120ms ease"
    });

    const tag = document.createElement("div");
    tag.textContent = `CapyPilot · ${caption}`;
    Object.assign(tag.style, {
      position: "fixed",
      left: `${Math.max(8, Math.min(window.innerWidth - 240, left))}px`,
      top: `${top > 38 ? top - 34 : Math.min(window.innerHeight - 36, bottom + 8)}px`,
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

  function showPointHighlight(px, py, caption, color = "#FACC15") {
    const root = getOverlayRoot();
    root.innerHTML = "";

    const ring = document.createElement("div");
    Object.assign(ring.style, {
      position: "fixed",
      left: `${Math.max(0, px - 15)}px`,
      top: `${Math.max(0, py - 15)}px`,
      width: "30px",
      height: "30px",
      borderRadius: "50%",
      border: "2.5px solid #18181B",
      background: "rgba(250, 204, 21, 0.35)",
      boxShadow: "2.5px 2.5px 0 #18181B"
    });

    const dot = document.createElement("div");
    Object.assign(dot.style, {
      position: "fixed",
      left: `${Math.max(0, px - 4)}px`,
      top: `${Math.max(0, py - 4)}px`,
      width: "8px",
      height: "8px",
      borderRadius: "50%",
      background: "#EF4444",
      border: "1.5px solid #18181B"
    });

    const tag = document.createElement("div");
    tag.textContent = `CapyPilot · ${caption}`;
    Object.assign(tag.style, {
      position: "fixed",
      left: `${Math.max(8, Math.min(window.innerWidth - 240, px - 12))}px`,
      top: `${py > 44 ? py - 40 : Math.min(window.innerHeight - 36, py + 20)}px`,
      background: color === "#f59e0b" ? "#FEF08A" : "#FACC15",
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

    root.appendChild(ring);
    root.appendChild(dot);
    root.appendChild(tag);
  }

  // Deep coordinate hit-testing across open Shadow DOM and same-origin iframes
  function elementFromPointDeep(px, py) {
    let curRoot = document;
    let curX = px;
    let curY = py;
    let hit = null;

    for (let depth = 0; depth < 7; depth++) {
      if (!curRoot || typeof curRoot.elementFromPoint !== "function") break;
      const el = curRoot.elementFromPoint(curX, curY);
      if (!el || el === hit) break;
      hit = el;

      if (el.shadowRoot) {
        curRoot = el.shadowRoot;
        continue;
      }

      if (el.tagName === "IFRAME" || el.tagName === "FRAME") {
        const rect = el.getBoundingClientRect();
        let childDoc = null;
        try {
          childDoc = el.contentDocument;
        } catch (_) {
          childDoc = null;
        }
        if (childDoc && childDoc.documentElement) {
          curX = curX - rect.left;
          curY = curY - rect.top;
          curRoot = childDoc;
          continue;
        }
        // Cross-origin iframe: compute iframe-local normalized 0..1000 coords for background delegation
        const subX = rect.width > 0 ? Math.max(0, Math.min(1000, Math.round(((curX - rect.left) / rect.width) * 1000))) : 500;
        const subY = rect.height > 0 ? Math.max(0, Math.min(1000, Math.round(((curY - rect.top) / rect.height) * 1000))) : 500;
        return {
          el,
          localX: curX,
          localY: curY,
          crossOriginFrameHit: {
            src: el.src || el.getAttribute("src") || "",
            subX,
            subY
          }
        };
      }
      break;
    }

    return {
      el: hit,
      localX: curX,
      localY: curY,
      crossOriginFrameHit: null
    };
  }

  // --- Event-Driven Page Settle Detection ---
  function waitForPageSettle(beforeUrl, maxWaitMs = 2200, quietMs = 340, targetDoc = document) {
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
        if (subObserver) subObserver.disconnect();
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

      const onMutations = (mutations) => {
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
      };

      const observer = new MutationObserver(onMutations);
      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "aria-expanded", "hidden", "open"]
      });

      let subObserver = null;
      if (targetDoc && targetDoc !== document && (targetDoc.documentElement || targetDoc.body)) {
        try {
          subObserver = new MutationObserver(onMutations);
          subObserver.observe(targetDoc.documentElement || targetDoc.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "style", "aria-expanded", "hidden", "open"]
          });
        } catch (_) {
          subObserver = null;
        }
      }

      quietTimer = setTimeout(finish, 480);
      const maxTimer = setTimeout(finish, maxWaitMs);
    });
  }

  function isSensitiveElement(el) {
    const label = getElementLabel(el);
    return SENSITIVE_PATTERNS.some((re) => re.test(label));
  }

  function dispatchPointerSequence(el, type, overridePoint = null) {
    const win = getElWindow(el);
    const rect = el.getBoundingClientRect();
    const cx = overridePoint ? overridePoint.x : rect.left + rect.width / 2;
    const cy = overridePoint ? overridePoint.y : rect.top + rect.height / 2;
    const common = {
      bubbles: true,
      cancelable: true,
      view: win,
      clientX: cx,
      clientY: cy
    };

    const PtrEvt = win.PointerEvent || PointerEvent;
    const MouseEvt = win.MouseEvent || MouseEvent;

    if (type === "hover") {
      el.dispatchEvent(new PtrEvt("pointerenter", { ...common, bubbles: false }));
      el.dispatchEvent(new MouseEvt("mouseenter", { ...common, bubbles: false }));
      el.dispatchEvent(new PtrEvt("pointerover", common));
      el.dispatchEvent(new MouseEvt("mouseover", common));
      el.dispatchEvent(new MouseEvt("mousemove", common));
      return;
    }

    el.dispatchEvent(new PtrEvt("pointerover", common));
    el.dispatchEvent(new MouseEvt("mouseover", common));
    el.dispatchEvent(new PtrEvt("pointerdown", common));
    el.dispatchEvent(new MouseEvt("mousedown", common));
    el.focus?.();
    el.dispatchEvent(new PtrEvt("pointerup", common));
    el.dispatchEvent(new MouseEvt("mouseup", common));
    if (overridePoint && typeof el.dispatchEvent === "function" && el.tagName === "CANVAS") {
      el.dispatchEvent(new MouseEvt("click", common));
    } else if (typeof el.click === "function") {
      el.click();
    } else {
      el.dispatchEvent(new MouseEvt("click", common));
    }
  }

  function setNativeInputValue(el, value) {
    const win = getElWindow(el);
    el.focus();
    const proto =
      el.tagName === "TEXTAREA"
        ? win.HTMLTextAreaElement.prototype
        : win.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    const Evt = win.Event || Event;
    el.dispatchEvent(new Evt("input", { bubbles: true }));
    el.dispatchEvent(new Evt("change", { bubbles: true }));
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
      const win = getElWindow(target);
      const KeyEvt = win.KeyboardEvent || KeyboardEvent;
      target.dispatchEvent(new KeyEvt("keydown", { key, bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyEvt("keypress", { key, bubbles: true, cancelable: true }));
      target.dispatchEvent(new KeyEvt("keyup", { key, bubbles: true, cancelable: true }));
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

    if (type === "click_xy") {
      const nx = Number(action.x);
      const ny = Number(action.y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
        return { executed: false, error: "click_xy 需要提供有效的归一化坐标 x 和 y（0~1000）" };
      }
      const clampedX = Math.max(0, Math.min(1000, nx));
      const clampedY = Math.max(0, Math.min(1000, ny));
      const vw = window.innerWidth || document.documentElement.clientWidth || 1;
      const vh = window.innerHeight || document.documentElement.clientHeight || 1;
      const px = Math.round((clampedX / 1000) * vw);
      const py = Math.round((clampedY / 1000) * vh);

      const hit = elementFromPointDeep(px, py);
      if (hit.crossOriginFrameHit) {
        return {
          executed: false,
          crossOriginFrameHit: hit.crossOriginFrameHit,
          error: "坐标命中跨域 iframe，正在转交子帧执行"
        };
      }
      if (!hit.el) {
        return { executed: false, error: `坐标 (${clampedX}, ${clampedY}) 处未命中可点击元素` };
      }

      const clickable =
        (hit.el.closest && hit.el.closest("a, button, [role='button'], [role='link'], input, select, label")) ||
        hit.el;
      const label = getElementLabel(clickable) || getElementLabel(hit.el) || `(${clampedX},${clampedY})`;

      if (safeMode && !action.confirmed && isSensitiveElement(clickable)) {
        showPointHighlight(px, py, `等待确认: ${label}`, "#f59e0b");
        return {
          executed: false,
          requiresConfirmation: true,
          targetLabel: label,
          summary: `坐标命中敏感元素「${label}」，等待你的确认`
        };
      }

      showPointHighlight(px, py, `坐标点击 (${clampedX},${clampedY})`);
      await new Promise((r) => setTimeout(r, 110));
      dispatchPointerSequence(clickable, "click", { x: hit.localX, y: hit.localY });
      const settle = await waitForPageSettle(beforeUrl, 2400, 380, clickable.ownerDocument);
      return {
        executed: true,
        ...settle,
        targetLabel: label,
        summary: `坐标点击 (${clampedX},${clampedY})「${label}」${settle.urlChanged ? "（页面已跳转）" : settle.addedElements > 0 ? `（页面更新 +${settle.addedElements}）` : ""}`
      };
    }

    // Element-targeted actions: click / hover / type / select_option
    const record = elementRegistry.get(Number(action.element_id));
    const el = record && record.el;
    const offsetX = (record && record.offsetX) || 0;
    const offsetY = (record && record.offsetY) || 0;
    if (!el || !el.isConnected) {
      return {
        executed: false,
        error: `元素 [${action.element_id}] 已失效或不在当前页面中（页面可能已刷新）`
      };
    }

    const label = getElementLabel(el) || `#${action.element_id}`;

    if (type === "click" && safeMode && !action.confirmed && isSensitiveElement(el)) {
      showHighlight(el, `等待确认: ${label}`, "#f59e0b", offsetX, offsetY);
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
      type === "hover" ? "#8b5cf6" : type === "select_option" ? "#10b981" : "#3b82f6",
      offsetX,
      offsetY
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
        const win = getElWindow(el);
        const Evt = win.Event || Event;
        el.focus();
        el.value = matched.value;
        el.dispatchEvent(new Evt("input", { bubbles: true }));
        el.dispatchEvent(new Evt("change", { bubbles: true }));
        const settle = await waitForPageSettle(beforeUrl, 2200, 380, el.ownerDocument);
        const chosenText = cleanText(matched.textContent, 40);
        return {
          executed: true,
          ...settle,
          domChanged: true,
          targetLabel: chosenText,
          summary: `已在下拉框 [${action.element_id}] 选中「${chosenText}」`
        };
      }
      dispatchPointerSequence(el, "click");
      const settle = await waitForPageSettle(beforeUrl, 1600, 350, el.ownerDocument);
      return {
        executed: true,
        ...settle,
        targetLabel: label,
        summary: `已展开自定义下拉控件 [${action.element_id}]「${label}」`
      };
    }

    if (type === "hover") {
      dispatchPointerSequence(el, "hover");
      const settle = await waitForPageSettle(beforeUrl, 1600, 360, el.ownerDocument);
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
        const win = getElWindow(el);
        const KeyEvt = win.KeyboardEvent || KeyboardEvent;
        el.dispatchEvent(new KeyEvt("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyEvt("keyup", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        if (el.form) el.form.requestSubmit?.();
      }
      const settle = await waitForPageSettle(beforeUrl, 1800, 350, el.ownerDocument);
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
      const settle = await waitForPageSettle(beforeUrl, 2400, 380, el.ownerDocument);
      return {
        executed: true,
        ...settle,
        targetLabel: label,
        summary: `点击了 [${action.element_id}]「${label}」${settle.urlChanged ? "（页面已跳转）" : settle.addedElements > 0 ? `（页面更新 +${settle.addedElements}）` : ""}`
      };
    }

    return { executed: false, error: `不支持的动作类型: ${type}` };
  }

  // --- Lightweight Event-Driven Live Vision Watcher (Top Frame Only) ---
  let liveWatchEnabled = false;
  let liveWatchObserver = null;
  let liveScrollTimer = null;
  let liveDomTimer = null;
  let livePendingNodes = 0;
  let liveLastNotifiedY = 0;
  let liveLastNotifyAt = 0;

  function emitLiveVisualHint(reason) {
    if (!liveWatchEnabled || !IS_TOP_FRAME || document.visibilityState !== "visible") return;
    const now = Date.now();
    if (now - liveLastNotifyAt < 1800) return;
    liveLastNotifyAt = now;
    try {
      chrome.runtime.sendMessage({ type: "CONTENT_LIVE_VISUAL_HINT", reason }).catch?.(() => {});
    } catch (_) {}
  }

  function onLiveScroll() {
    if (!liveWatchEnabled) return;
    if (liveScrollTimer) clearTimeout(liveScrollTimer);
    liveScrollTimer = setTimeout(() => {
      if (Math.abs(window.scrollY - liveLastNotifiedY) >= 180) {
        liveLastNotifiedY = window.scrollY;
        emitLiveVisualHint("页面滚动");
      }
    }, 950);
  }

  function setLiveWatchMode(enabled) {
    if (!IS_TOP_FRAME) return;
    const next = Boolean(enabled);
    if (next === liveWatchEnabled) return;
    liveWatchEnabled = next;

    if (!next) {
      if (liveWatchObserver) {
        liveWatchObserver.disconnect();
        liveWatchObserver = null;
      }
      if (liveScrollTimer) {
        clearTimeout(liveScrollTimer);
        liveScrollTimer = null;
      }
      if (liveDomTimer) {
        clearTimeout(liveDomTimer);
        liveDomTimer = null;
      }
      window.removeEventListener("scroll", onLiveScroll, { passive: true });
      return;
    }

    liveLastNotifiedY = window.scrollY;
    livePendingNodes = 0;
    window.addEventListener("scroll", onLiveScroll, { passive: true });

    liveWatchObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.target && m.target.closest && m.target.closest("#capy-pilot-overlay-root")) continue;
        if (m.addedNodes) livePendingNodes += m.addedNodes.length;
        if (m.removedNodes) livePendingNodes += m.removedNodes.length;
      }
      if (livePendingNodes >= 8) {
        if (liveDomTimer) clearTimeout(liveDomTimer);
        liveDomTimer = setTimeout(() => {
          livePendingNodes = 0;
          emitLiveVisualHint("界面内容更新");
        }, 1100);
      }
    });

    if (document.body) {
      liveWatchObserver.observe(document.body, { childList: true, subtree: true });
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "CAPYPILOT_PING") {
      sendResponse({ ok: true, isTopFrame: IS_TOP_FRAME });
      return false;
    }
    if (msg.type === "CONTENT_SET_LIVE_WATCH") {
      setLiveWatchMode(msg.enabled);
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
