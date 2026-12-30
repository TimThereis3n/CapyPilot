// content.js - CapyPilot v1.0 Page Perception, Event-Driven Diffing, Action Executor & Visual Overlay
// Supports Chromium (Edge/Chrome), Shadow DOM (YouTube), SPA video sites (Bilibili),
// native <select> option extraction & 1-step selection, and compact page digest for summaries.

(() => {
  if (window.__capyPilotLoaded) return;
  window.__capyPilotLoaded = true;

  const IS_TOP_FRAME = window === window.top;
  if (IS_TOP_FRAME) {
    ["capy-pilot-island-host", "capy-pilot-cursor-host", "capy-pilot-overlay-root", "capy-pilot-media-osd"].forEach((id) => {
      document.querySelectorAll(`#${id}`).forEach((el) => el.remove());
    });
  }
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
    "[onclick]",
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

  function stripLoneSurrogates(str) {
    if (typeof str.toWellFormed === "function") return str.toWellFormed();
    return str.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
  }

  function cleanText(str, maxLen = 70) {
    if (!str) return "";
    const normalized = stripLoneSurrogates(String(str)).replace(/\s+/g, " ").trim();
    const chars = Array.from(normalized);
    return chars.length > maxLen ? chars.slice(0, maxLen).join("") : normalized;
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
      const isEn = activeLang === "en";
      return [
        aria ? (isEn ? `Dropdown:${aria}` : `下拉:${aria}`) : isEn ? "Dropdown" : "下拉选择框",
        selected ? (isEn ? `Selected:${selected}` : `当前:${selected}`) : ""
      ]
        .filter(Boolean)
        .join(" | ");
    }

    const aria = cleanText(el.getAttribute("aria-label"), 60);
    const title = cleanText(el.getAttribute("title"), 60);
    const placeholder = cleanText(el.getAttribute("placeholder"), 50);
    const alt = el.tagName === "IMG" ? cleanText(el.getAttribute("alt"), 50) : "";
    let text = cleanText(el.innerText || el.textContent, 70);

    if (!text && el.tagName === "INPUT") {
      const inputType = String(el.getAttribute("type") || "").toLowerCase();
      if (inputType === "button" || inputType === "submit" || inputType === "reset") {
        text = cleanText(el.value, 60);
      }
    }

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
          sameOriginDocs.push({ doc: childDoc, offsetX: absLeft, offsetY: absTop });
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

  const ICON_HINT_RE = /arrow|caret|chevron|dropdown|toggle|expand|collapse|submenu|sub-?menu|menu-?btn|hamburger|close|icon|more|down|tri/i;

  function isLikelyClickableContainer(el) {
    if (!el || el.nodeType !== 1) return false;
    const win = getElWindow(el);
    const style = win.getComputedStyle(el);
    if (style.cursor !== "pointer") return false;
    const tag = el.tagName.toLowerCase();
    if (["a", "div", "li", "span", "ytd-compact-video-renderer", "ytd-video-renderer"].includes(tag)) {
      const rect = el.getBoundingClientRect();
      return rect.width >= 20 && rect.height >= 20 && rect.width < win.innerWidth * 0.95 && rect.height < 420;
    }
    return false;
  }

  function isLikelyIconToggle(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (!["span", "i", "em", "b", "div", "button", "a", "svg", "img"].includes(tag)) return false;
    if (el.childElementCount > 2) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10 || rect.width > 72 || rect.height > 72) return false;
    if (cleanText(el.innerText || el.textContent, 10).length > 0) return false;

    const win = getElWindow(el);
    const style = win.getComputedStyle(el);
    const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
    const idStr = el.id || "";
    const srcStr = tag === "img" ? (el.getAttribute("src") || "") : "";
    const hasIconHint = ICON_HINT_RE.test(cls) || ICON_HINT_RE.test(idStr) || (srcStr && ICON_HINT_RE.test(srcStr));
    const isPointer = style.cursor === "pointer" || tag === "button" || el.hasAttribute("onclick") || el.getAttribute("role") === "button";

    if (tag === "svg" || tag === "img") {
      // Only register standalone clickable SVGs/IMGs whose immediate parent isn't already a compact button/a/icon wrapper
      const parent = el.parentElement;
      if (parent && ["button", "a", "span", "i"].includes(parent.tagName.toLowerCase())) {
        const pr = parent.getBoundingClientRect();
        if (pr.width <= 72 && pr.height <= 72) return false;
      }
      return isPointer || hasIconHint;
    }

    if (hasIconHint) return true;
    if (isPointer) {
      if (el.querySelector("svg, img")) return true;
      const before = win.getComputedStyle(el, "::before");
      const after = win.getComputedStyle(el, "::after");
      const hasPseudo =
        (before && before.content && before.content !== "none" && before.content !== "normal") ||
        (after && after.content && after.content !== "none" && after.content !== "normal");
      if (hasPseudo) return true;
      if (style.backgroundImage && style.backgroundImage !== "none") return true;
      // CSS border-triangle / rotated-border chevron (e.g., border-right + border-bottom)
      const bw =
        parseFloat(style.borderTopWidth) +
        parseFloat(style.borderRightWidth) +
        parseFloat(style.borderBottomWidth) +
        parseFloat(style.borderLeftWidth);
      if (bw > 0) return true;
    }
    return false;
  }

  function inferIconContextLabel(el) {
    const isEn = activeLang === "en";
    const cls = `${typeof el.className === "string" ? el.className : (el.getAttribute("class") || "")} ${el.id || ""} ${el.getAttribute?.("src") || ""}`;
    if (/close|dismiss/i.test(cls)) return isEn ? "Close icon" : "关闭图标";
    if (/hamburger|menu-?btn|nav-?btn/i.test(cls)) return isEn ? "Menu icon" : "菜单图标";

    const row =
      (el.closest && el.closest("li, tr, [role='menuitem'], [role='treeitem'], .nav-item, .menu-item")) ||
      el.parentElement;
    let rowText = "";
    if (row) {
      const rowRect = row.getBoundingClientRect();
      if (rowRect.height <= 120) {
        rowText = cleanText(row.innerText || row.textContent, 24);
      }
    }
    const isChevron = /arrow|caret|chevron|dropdown|toggle|expand|sub|down|tri/i.test(cls) || Boolean(rowText);
    if (rowText) {
      return isEn
        ? `${isChevron ? "Dropdown arrow" : "Icon button"} (beside "${rowText}")`
        : `${isChevron ? "下拉展开图标" : "图标按钮"}（${rowText}右侧）`;
    }
    return isEn ? "Icon button" : "图标按钮";
  }

  function extractReadableDigest(maxChars = 550, sameOriginDocs = []) {
    const main =
      document.querySelector("article, main, [role='main'], .content, .article, #content") ||
      document.body;
    let text = main ? cleanText(main.innerText, maxChars) : "";

    if (text.length < 180 && sameOriginDocs.length > 0) {
      const extras = [];
      for (const item of sameOriginDocs.slice(0, 3)) {
        const doc = item && item.doc ? item.doc : item;
        if (!doc) continue;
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

    const extraScanTargets = [
      { doc: document, offsetX: 0, offsetY: 0, inIframe: !IS_TOP_FRAME },
      ...sameOriginDocs.slice(0, 4).map((d) => ({
        doc: d.doc,
        offsetX: d.offsetX,
        offsetY: d.offsetY,
        inIframe: true
      }))
    ];
    let extraCount = 0;
    let iconCount = 0;
    for (const target of extraScanTargets) {
      if ((extraCount >= 110 && iconCount >= 35) || !target.doc) break;
      let extraNodes = [];
      try {
        extraNodes = target.doc.querySelectorAll("a, div, li, span, i, em, b, button, svg, img");
      } catch (_) {
        continue;
      }
      for (const el of extraNodes) {
        if (extraCount >= 110 && iconCount >= 35) break;
        if (!isElementVisible(el)) continue;
        if (
          extraCount < 110 &&
          el.childElementCount <= 4 &&
          isLikelyClickableContainer(el) &&
          cleanText(el.innerText, 40).length >= 1
        ) {
          rawCandidates.push({
            el,
            offsetX: target.offsetX,
            offsetY: target.offsetY,
            inIframe: target.inIframe
          });
          extraCount++;
        } else if (iconCount < 35 && isLikelyIconToggle(el)) {
          rawCandidates.push({
            el,
            offsetX: target.offsetX,
            offsetY: target.offsetY,
            inIframe: target.inIframe,
            isIconToggle: true
          });
          iconCount++;
        }
      }
    }

    const seen = new Set();
    const scored = [];
    const vw = window.innerWidth || document.documentElement.clientWidth || 1;
    const vh = window.innerHeight || document.documentElement.clientHeight || 1;

    for (const cand of rawCandidates) {
      const { el, offsetX, offsetY, inIframe, isIconToggle } = cand;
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

      let label = getElementLabel(el);
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role") || "";
      const isInput = tag === "input" || tag === "textarea" || tag === "select";

      if (!label && (isIconToggle || isLikelyIconToggle(el))) {
        label = inferIconContextLabel(el);
      }

      if (!label && !isInput) continue;

      const dedupeKey = `${Math.round(absLeft / 8)}_${Math.round(absTop / 8)}_${label.slice(0, 30)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      let priority = 0;
      if (absTop >= 0 && absBottom <= vh) priority += 10;
      if (
        tag === "a" ||
        tag === "button" ||
        isInput ||
        role === "tab" ||
        role === "menuitem" ||
        role === "combobox" ||
        el.hasAttribute("onclick")
      ) {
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

      // Normalize element center coordinates to 0..1000 viewport space so snapshot @x,y matches click_xy 1:1
      const normX = Math.max(0, Math.min(1000, Math.round(((item.absLeft + item.width / 2) / vw) * 1000)));
      const normY = Math.max(0, Math.min(1000, Math.round(((item.absTop + item.height / 2) / vh) * 1000)));

      const entry = {
        id,
        tag: item.role ? `${item.tag}[${item.role}]` : item.tag,
        text: item.label || (activeLang === "en" ? "(input)" : "(输入框)"),
        x: normX,
        y: normY,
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
        } else if (item.el.value && entry.inputType !== "button" && entry.inputType !== "submit" && entry.inputType !== "reset") {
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

    const blockerInfo = detectPageBlockers(elements, videoInfo);

    return {
      url: window.location.href,
      title: document.title || "",
      scrollY: Math.round(window.scrollY),
      viewportWidth: vw,
      viewportHeight: vh,
      scrollHeight: document.documentElement.scrollHeight || 0,
      headings: headingTexts,
      videoInfo,
      obstructions: blockerInfo.obstructions,
      loginBlocker: blockerInfo.loginBlocker,
      pageDigest: extractReadableDigest(520, sameOriginDocs),
      hasCrossOriginFrames: crossOriginFrames.length > 0,
      crossOriginFrameCount: crossOriginFrames.length,
      elements
    };
  }

  // --- Proactive Obstruction & Login-Wall Detection ---
  const SEARCH_DROPDOWN_SELECTORS = [
    ".ytSearchboxComponentSuggestionsContainer",
    "ytd-searchbox #suggestions",
    ".gstl_50 .sbsb_b",
    ".sbsb_b",
    ".bili-search-panel",
    ".search-panel",
    ".trending-list",
    "[role='listbox']"
  ].join(",");

  const LOGIN_WALL_TEXT_RE =
    /(sign in to confirm you.?re not a bot|sign in to continue|please sign in|log in to continue|login required|登录以继续|登录后观看|登录解锁|请先登录|立即登录|扫码登录|账号密码登录)/i;
  const LOGIN_CTA_RE = /^(sign in|log in|login|登录|立即登录|去登录|账号登录|继续登录)$/i;
  const LOGIN_CTA_LOOSE_RE = /(sign in|log in|登录)/i;
  const CLOSE_BTN_RE = /^(close|dismiss|关闭|取消|×|✕|x)$/i;

  function findVisibleSearchDropdown() {
    let nodes = [];
    try {
      nodes = Array.from(document.querySelectorAll(SEARCH_DROPDOWN_SELECTORS));
    } catch (_) {
      return null;
    }
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    for (const el of nodes) {
      if (!isElementVisible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width >= 180 && r.height >= 90 && r.top >= 0 && r.top <= vh * 0.45 && r.left < vw * 0.85) {
        if (cleanText(el.innerText || el.textContent, 30).length > 0) {
          return el;
        }
      }
    }
    return null;
  }

  function detectPageBlockers(elements = [], videoInfo = null) {
    const isEn = activeLang === "en";
    const obstructions = [];
    let loginBlocker = null;

    // 1. Open search suggestion dropdown covering search results
    const searchDrop = findVisibleSearchDropdown();
    if (searchDrop) {
      obstructions.push({
        type: "search_dropdown",
        description: isEn
          ? "Search suggestion dropdown is still open and covering results (press Escape or blur to close without clearing query)"
          : "搜索联想下拉框仍处于展开状态并遮挡结果（按 Escape 或点击空白处收起，不要点清空词的 ×）"
      });
    }

    // 2. Blocking fixed modal/dialog or player error/login gate
    const dialogSelectors = [
      "[role='dialog']",
      "[aria-modal='true']",
      "tp-yt-paper-dialog",
      "#error-screen",
      "yt-player-error-message-renderer",
      ".bili-mini-mask",
      ".bili-mini-login-wrapper",
      ".bpx-player-toast-login",
      ".login-modal",
      ".login-dialog"
    ].join(",");

    let dialogs = [];
    try {
      dialogs = Array.from(document.querySelectorAll(dialogSelectors));
    } catch (_) {
      dialogs = [];
    }

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    for (const dlg of dialogs) {
      if (!isElementVisible(dlg)) continue;
      const r = dlg.getBoundingClientRect();
      if (r.width < 160 || r.height < 60) continue;
      const text = cleanText(dlg.innerText || dlg.textContent, 160);
      if (!text) continue;

      // Match close button and login button inside this dialog's bounding box
      const insideEls = (elements || []).filter((e) => {
        const ex = (e.x / 1000) * vw;
        const ey = (e.y / 1000) * vh;
        return ex >= r.left - 24 && ex <= r.right + 24 && ey >= r.top - 24 && ey <= r.bottom + 24;
      });
      const closeBtn = insideEls.find((e) => CLOSE_BTN_RE.test(cleanText(e.text, 24)) || /close|关闭/i.test(e.text));
      const loginBtn =
        insideEls.find((e) => LOGIN_CTA_RE.test(cleanText(e.text, 24))) ||
        insideEls.find((e) => LOGIN_CTA_LOOSE_RE.test(e.text));

      if (LOGIN_WALL_TEXT_RE.test(text) || (loginBtn && /登录|sign in|log in|account|账号/i.test(text))) {
        loginBlocker = {
          detected: true,
          reason: text.slice(0, 110),
          loginElementId: loginBtn ? loginBtn.id : null,
          loginLabel: loginBtn ? loginBtn.text : "",
          closeElementId: closeBtn ? closeBtn.id : null
        };
      } else if (r.width * r.height > vw * vh * 0.08) {
        obstructions.push({
          type: "popup",
          closeElementId: closeBtn ? closeBtn.id : null,
          description: isEn
            ? `Popup/modal visible: "${text.slice(0, 60)}"${closeBtn ? ` (close button [${closeBtn.id}])` : ""}`
            : `页面存在遮挡弹窗：「${text.slice(0, 60)}」${closeBtn ? `（关闭按钮 [${closeBtn.id}]）` : ""}`
        });
      }
    }

    // 3. Video player blocked by non-dialog login gate (e.g. YouTube bot-check / sign-in banner inside player)
    if (!loginBlocker && videoInfo && !videoInfo.playing) {
      const playerErrorEl = document.querySelector(
        ".ytp-error, .ytp-error-content-wrap, .bpx-player-ctrl-btn-login, .bpx-player-login-tip"
      );
      if (playerErrorEl && isElementVisible(playerErrorEl)) {
        const errText = cleanText(playerErrorEl.innerText || playerErrorEl.textContent, 140);
        if (LOGIN_WALL_TEXT_RE.test(errText) || /sign in|log in|登录/i.test(errText)) {
          const loginBtn =
            (elements || []).find((e) => LOGIN_CTA_RE.test(cleanText(e.text, 24))) ||
            (elements || []).find((e) => LOGIN_CTA_LOOSE_RE.test(e.text));
          loginBlocker = {
            detected: true,
            reason: errText.slice(0, 110),
            loginElementId: loginBtn ? loginBtn.id : null,
            loginLabel: loginBtn ? loginBtn.text : "",
            closeElementId: null
          };
        }
      }
    }

    return { obstructions: obstructions.slice(0, 3), loginBlocker };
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

  // --- W1 Cartoon Capybara Virtual Cursor (Shadow DOM, smooth glide, no dashed trail, no teleporting) ---
  const W1_CURSOR_SVG = `<svg width="34" height="34" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M5.2 4.8C4.4 3.1 6.2 1.8 8.1 2.5L32.5 11.4C34.7 12.2 34.9 15.3 32.8 16.6L23.2 21.8L17.4 32.1C16.2 34.2 13 33.8 12.2 31.5L5.2 4.8Z" fill="#C68B59" stroke="#2B1D14" stroke-width="2.8" stroke-linejoin="round"/>
    <path d="M16.1 31.4L22.2 20.8L32 15.4C32.9 14.9 33 13.7 32.2 13.1L20.9 19.1L16.1 31.4Z" fill="#A66A3B" opacity="0.55"/>
    <path d="M9.4 10.6L13.5 24.6" stroke="#FFF8EE" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="14.5" cy="28.1" r="1.35" fill="#FFF8EE"/>
  </svg>`;

  const CapyCursor = (() => {
    let enabled = true;
    let liveActive = false;
    let bubbleAnchored = false;
    let dockedHidden = false;
    let dockAnim = null;
    let dockToken = 0;
    let lastPreDockPos = null;
    let host = null;
    let shadow = null;
    let layer = null;
    let pointerEl = null;
    let typingPill = null;
    let keycapEl = null;
    let keycapTimer = null;
    let pos = { x: 0, y: 0, initialized: false };
    let rafId = null;
    let hideTimer = null;

    function isVideoActivelyPlaying() {
      try {
        const videos = document.querySelectorAll("video");
        for (const v of videos) {
          if (!v.paused && !v.ended && v.readyState >= 2) {
            const r = v.getBoundingClientRect();
            if (r.width >= 200 && r.height >= 120) return true;
          }
        }
      } catch (_) {}
      return false;
    }

    function ensureMounted() {
      if (!IS_TOP_FRAME || !enabled) return false;
      if (host && host.isConnected && pointerEl) return true;

      host = document.createElement("div");
      host.id = "capy-pilot-cursor-host";
      Object.assign(host.style, {
        position: "fixed",
        inset: "0",
        pointerEvents: "none",
        zIndex: "2147483647"
      });
      shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `
        <style>
          .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
          .ptr {
            position: fixed;
            left: 0;
            top: 0;
            width: 34px;
            height: 34px;
            margin-left: -4px;
            margin-top: -4px;
            opacity: 0;
            transform-origin: 4px 4px;
            transition: opacity 240ms ease, transform 105ms cubic-bezier(0.22, 1, 0.36, 1);
            filter: drop-shadow(0 0 1.2px rgba(255, 248, 238, 0.6)) drop-shadow(0 3px 5px rgba(0, 0, 0, 0.35));
            will-change: left, top, transform, opacity;
          }
          .ptr.visible { opacity: 1; }
          .ptr.standby { opacity: 0.82; }
          .ptr.docking-anim { transition: none !important; }
          .ptr.pressing { transform: scale(0.84) rotate(-5deg); }
          .ptr.hovering { transform: scale(1.07); }
          .pill {
            position: absolute;
            left: 28px;
            top: 24px;
            border-radius: 999px;
            border: 2px solid #2B1D14;
            background: #FFF6E8;
            color: #2B1D14;
            padding: 2px 6px;
            font: 800 11px/1 system-ui, sans-serif;
            box-shadow: 1.5px 1.5px 0 #2B1D14;
            opacity: 0;
            transform: scale(0.85);
            transition: opacity 140ms ease, transform 140ms ease;
          }
          .pill.show { opacity: 1; transform: scale(1); }
          .keycap {
            position: absolute;
            left: 26px;
            top: -12px;
            border-radius: 7px;
            border: 2px solid #2B1D14;
            background: #FFF6E8;
            color: #2B1D14;
            padding: 2px 7px;
            font: 800 10px/1.2 system-ui, -apple-system, sans-serif;
            letter-spacing: 0.02em;
            white-space: nowrap;
            box-shadow: 0 2px 0 #2B1D14;
            opacity: 0;
            transform: translateY(4px) scale(0.85);
            transition: opacity 120ms ease, transform 120ms ease;
          }
          .keycap.show { opacity: 1; transform: translateY(0) scale(1); }
          .ripple {
            position: fixed;
            width: 24px;
            height: 24px;
            border-radius: 9999px;
            border: 2.5px solid #C68B59;
            background: rgba(255, 198, 128, 0.32);
            pointer-events: none;
            animation: capyRing 400ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
          }
          .spark {
            position: fixed;
            width: 24px;
            height: 24px;
            pointer-events: none;
            animation: capySpark 360ms ease-out forwards;
          }
          @keyframes capyRing {
            0% { transform: translate(-50%, -50%) scale(0.25); opacity: 0.95; }
            100% { transform: translate(-50%, -50%) scale(2.15); opacity: 0; }
          }
          @keyframes capySpark {
            0% { transform: translate(-50%, -50%) scale(0.4) rotate(0deg); opacity: 1; }
            100% { transform: translate(-50%, -50%) scale(1.3) rotate(26deg); opacity: 0; }
          }
        </style>
        <div class="layer">
          <div class="ptr">
            ${W1_CURSOR_SVG}
            <div class="pill">···</div>
            <div class="keycap"></div>
          </div>
        </div>
      `;
      layer = shadow.querySelector(".layer");
      pointerEl = shadow.querySelector(".ptr");
      typingPill = shadow.querySelector(".pill");
      keycapEl = shadow.querySelector(".keycap");
      (document.documentElement || document.body).appendChild(host);
      return true;
    }

    function cancelHide() {
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    }

    function cancelDockAnim() {
      dockToken += 1;
      if (dockAnim) {
        try {
          dockAnim.cancel();
        } catch (_) {}
        dockAnim = null;
      }
      if (pointerEl) pointerEl.classList.remove("docking-anim");
    }

    function scheduleAutoFade(delayMs = 5500) {
      cancelHide();
      if (dockedHidden && !bubbleAnchored) {
        if (pointerEl) pointerEl.classList.remove("visible", "standby");
        return;
      }
      hideTimer = setTimeout(() => {
        if (!pointerEl) return;
        if (typingPill) typingPill.classList.remove("show");
        if (dockedHidden && !bubbleAnchored) {
          pointerEl.classList.remove("visible", "standby");
          return;
        }
        // Never hide cursor while a comic bubble is anchored to it
        if (bubbleAnchored) {
          pointerEl.classList.add("visible");
          pointerEl.classList.remove("standby");
          return;
        }
        // While Live Voice is active and no video is actively playing, keep cursor gently parked & visible
        if (liveActive && !isVideoActivelyPlaying()) {
          pointerEl.classList.remove("visible");
          pointerEl.classList.add("standby");
          // Re-check periodically in case the user starts playing a video
          hideTimer = setTimeout(() => {
            if (pointerEl && liveActive && !bubbleAnchored && isVideoActivelyPlaying()) {
              pointerEl.classList.remove("visible", "standby");
            }
          }, 4000);
          return;
        }
        pointerEl.classList.remove("visible", "standby");
      }, delayMs);
    }

    function seedFromNormalized(startCursor) {
      if (pos.initialized) return;
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      if (startCursor && Number.isFinite(startCursor.nx) && Number.isFinite(startCursor.ny)) {
        pos.x = Math.max(8, Math.min(vw - 8, (startCursor.nx / 1000) * vw));
        pos.y = Math.max(8, Math.min(vh - 8, (startCursor.ny / 1000) * vh));
      } else {
        pos.x = Math.round(vw * 0.56);
        pos.y = Math.round(vh * 0.24);
      }
      pos.initialized = true;
      if (pointerEl) {
        pointerEl.style.left = `${pos.x}px`;
        pointerEl.style.top = `${pos.y}px`;
      }
    }

    function getNormalizedPos() {
      const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
      const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
      return {
        nx: Math.max(0, Math.min(1000, Math.round((pos.x / vw) * 1000))),
        ny: Math.max(0, Math.min(1000, Math.round((pos.y / vh) * 1000)))
      };
    }

    function spawnClickRipple(x, y) {
      if (!layer) return;
      const ring = document.createElement("div");
      ring.className = "ripple";
      ring.style.left = `${x}px`;
      ring.style.top = `${y}px`;
      layer.appendChild(ring);

      const spark = document.createElement("div");
      spark.className = "spark";
      spark.style.left = `${x}px`;
      spark.style.top = `${y}px`;
      spark.innerHTML = `<svg viewBox="0 0 26 26" width="24" height="24"><path d="M13 1L14.8 8.2L22 10L14.8 11.8L13 19L11.2 11.8L4 10L11.2 8.2Z" fill="#FF9F1C" stroke="#2B1D14" stroke-width="1.4"/></svg>`;
      layer.appendChild(spark);

      setTimeout(() => {
        ring.remove();
        spark.remove();
      }, 430);
    }

    function moveTo(tx, ty, { startCursor = null, clickEffect = false, hoverEffect = false, showTyping = false } = {}) {
      if (!enabled || !IS_TOP_FRAME) return Promise.resolve(getNormalizedPos());
      if (!ensureMounted()) return Promise.resolve(getNormalizedPos());

      dockedHidden = false;
      cancelDockAnim();
      cancelHide();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }

      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      const clampedX = Math.max(4, Math.min(vw - 4, tx));
      const clampedY = Math.max(4, Math.min(vh - 4, ty));

      seedFromNormalized(startCursor);
      pointerEl.classList.remove("standby", "pressing", "hovering");
      pointerEl.classList.add("visible");
      if (!showTyping && typingPill) typingPill.classList.remove("show");

      const sx = pos.x;
      const sy = pos.y;
      const dist = Math.hypot(clampedX - sx, clampedY - sy);
      // Slight gentle arc for natural human-like glide (no dashed trail, no teleport!)
      const mx = (sx + clampedX) / 2;
      const my = (sy + clampedY) / 2 - Math.min(26, dist * 0.12);
      const dur = dist < 8 ? 65 : Math.max(240, Math.min(440, 160 + dist * 0.32));
      const t0 = performance.now();

      return new Promise((resolve) => {
        const step = (now) => {
          const raw = Math.min(1, (now - t0) / dur);
          const t = 1 - Math.pow(1 - raw, 3); // easeOutCubic
          const u = 1 - t;
          const x = u * u * sx + 2 * u * t * mx + t * t * clampedX;
          const y = u * u * sy + 2 * u * t * my + t * t * clampedY;
          pos.x = x;
          pos.y = y;
          pointerEl.style.left = `${x}px`;
          pointerEl.style.top = `${y}px`;

          if (raw < 1) {
            rafId = requestAnimationFrame(step);
            return;
          }
          rafId = null;

          if (clickEffect) {
            // Brief human settle pause before clicking down
            setTimeout(() => {
              if (pointerEl) pointerEl.classList.add("pressing");
              spawnClickRipple(clampedX, clampedY);
              setTimeout(() => {
                if (pointerEl) pointerEl.classList.remove("pressing");
                if (showTyping && typingPill) typingPill.classList.add("show");
                scheduleAutoFade(5500);
                resolve(getNormalizedPos());
              }, 130);
            }, 55);
          } else if (hoverEffect) {
            pointerEl.classList.add("hovering");
            setTimeout(() => {
              if (pointerEl) pointerEl.classList.remove("hovering");
              scheduleAutoFade(5500);
              resolve(getNormalizedPos());
            }, 115);
          } else {
            if (showTyping && typingPill) typingPill.classList.add("show");
            scheduleAutoFade(5500);
            resolve(getNormalizedPos());
          }
        };
        rafId = requestAnimationFrame(step);
      });
    }

    function setLiveActive(active, startCursor = null) {
      const next = Boolean(active);
      liveActive = next;
      if (!enabled || !IS_TOP_FRAME) return;
      if (dockedHidden && !bubbleAnchored) return;
      if (next) {
        if (!ensureMounted()) return;
        seedFromNormalized(startCursor);
        const alreadyShown =
          pointerEl.classList.contains("visible") || pointerEl.classList.contains("standby");
        if (!alreadyShown && !isVideoActivelyPlaying()) {
          pointerEl.classList.remove("standby");
          pointerEl.classList.add("visible");
          scheduleAutoFade(5500);
        }
      } else {
        scheduleAutoFade(1400);
      }
    }

    function setBubbleAnchored(active, startCursor = null) {
      bubbleAnchored = Boolean(active);
      if (!enabled || !IS_TOP_FRAME) return;
      if (bubbleAnchored) {
        dockedHidden = false;
        cancelDockAnim();
        if (!ensureMounted()) return;
        seedFromNormalized(startCursor);
        cancelHide();
        pointerEl.classList.remove("standby");
        pointerEl.classList.add("visible");
      } else {
        scheduleAutoFade(3500);
      }
    }

    function absorbInto(targetPos, { durationMs = 360 } = {}) {
      dockedHidden = true;
      cancelHide();
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (typingPill) typingPill.classList.remove("show");
      if (keycapEl) keycapEl.classList.remove("show");
      cancelDockAnim();

      if (!enabled || !IS_TOP_FRAME || !pointerEl || !pos.initialized) {
        if (pointerEl) pointerEl.classList.remove("visible", "standby", "pressing", "hovering");
        return;
      }
      const isShown =
        pointerEl.classList.contains("visible") ||
        pointerEl.classList.contains("standby") ||
        parseFloat(getComputedStyle(pointerEl).opacity || "0") > 0.08;
      if (!isShown) {
        pointerEl.classList.remove("visible", "standby", "pressing", "hovering");
        return;
      }

      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      const tx = Number.isFinite(targetPos?.x) ? targetPos.x : vw - 8;
      const ty = Number.isFinite(targetPos?.y) ? targetPos.y : Math.round(vh * 0.3);

      // Remember where the cursor was so releaseFrom dashes back out naturally
      lastPreDockPos = {
        x: Math.max(24, Math.min(vw - 48, pos.x)),
        y: Math.max(24, Math.min(vh - 48, pos.y))
      };

      const dx = tx - pos.x;
      const dy = ty - pos.y;
      if (typeof pointerEl.animate !== "function") {
        pointerEl.classList.remove("visible", "standby", "pressing", "hovering");
        pos.x = tx;
        pos.y = ty;
        pointerEl.style.left = `${tx}px`;
        pointerEl.style.top = `${ty}px`;
        return;
      }

      const myToken = dockToken;
      pointerEl.classList.add("docking-anim", "visible");
      pointerEl.classList.remove("standby", "pressing", "hovering");
      const anim = pointerEl.animate(
        [
          { transform: "translate(0px, 0px) scale(1) rotate(0deg)", opacity: 1 },
          {
            transform: `translate(${Math.round(dx * 0.58)}px, ${Math.round(dy * 0.5 - 14)}px) scale(0.76) rotate(22deg)`,
            opacity: 0.94,
            offset: 0.55
          },
          { transform: `translate(${Math.round(dx)}px, ${Math.round(dy)}px) scale(0.08) rotate(56deg)`, opacity: 0 }
        ],
        {
          duration: durationMs,
          easing: "cubic-bezier(0.32, 0, 0.67, 0)",
          fill: "forwards"
        }
      );
      dockAnim = anim;

      const finish = () => {
        if (myToken !== dockToken) return;
        dockAnim = null;
        if (pointerEl) {
          pointerEl.classList.remove("visible", "standby", "docking-anim", "pressing", "hovering");
          pos.x = tx;
          pos.y = ty;
          pointerEl.style.left = `${tx}px`;
          pointerEl.style.top = `${ty}px`;
        }
        spawnClickRipple(tx, ty);
        try {
          anim.cancel();
        } catch (_) {}
      };
      anim.onfinish = finish;
      setTimeout(finish, durationMs + 60);
    }

    function releaseFrom(originPos, { targetPos = null, durationMs = 380 } = {}) {
      dockedHidden = false;
      cancelDockAnim();
      cancelHide();
      if (!enabled || !IS_TOP_FRAME) return;
      if (!liveActive && !bubbleAnchored) return;
      if (!ensureMounted()) return;

      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      const ox = Number.isFinite(originPos?.x) ? originPos.x : Math.round(vw * 0.5);
      const oy = Number.isFinite(originPos?.y) ? originPos.y : 34;

      let tx;
      let ty;
      if (targetPos && Number.isFinite(targetPos.x) && Number.isFinite(targetPos.y)) {
        tx = Math.max(24, Math.min(vw - 40, targetPos.x));
        ty = Math.max(24, Math.min(vh - 40, targetPos.y));
      } else if (lastPreDockPos) {
        tx = Math.max(24, Math.min(vw - 40, lastPreDockPos.x));
        ty = Math.max(24, Math.min(vh - 40, lastPreDockPos.y));
      } else {
        tx = Math.round(vw * 0.56);
        ty = Math.round(vh * 0.24);
      }
      // Guarantee a clearly visible dash outward from the Capybara avatar
      if (Math.hypot(tx - ox, ty - oy) < 48) {
        tx = Math.max(24, Math.min(vw - 40, ox + 96));
        ty = Math.max(24, Math.min(vh - 40, oy + 64));
      }

      pos.x = tx;
      pos.y = ty;
      pos.initialized = true;
      pointerEl.style.left = `${tx}px`;
      pointerEl.style.top = `${ty}px`;
      pointerEl.classList.remove("standby", "pressing", "hovering");

      spawnClickRipple(ox, oy);

      if (typeof pointerEl.animate !== "function") {
        pointerEl.classList.add("visible");
        scheduleAutoFade(5500);
        return;
      }

      const dx = ox - tx;
      const dy = oy - ty;
      const myToken = dockToken;
      pointerEl.classList.add("docking-anim", "visible");
      const anim = pointerEl.animate(
        [
          { transform: `translate(${Math.round(dx)}px, ${Math.round(dy)}px) scale(0.08) rotate(-32deg)`, opacity: 0 },
          {
            transform: `translate(${Math.round(dx * 0.32)}px, ${Math.round(dy * 0.26 - 18)}px) scale(1.08) rotate(8deg)`,
            opacity: 1,
            offset: 0.48
          },
          { transform: "translate(0px, 0px) scale(1) rotate(0deg)", opacity: 1 }
        ],
        {
          duration: durationMs,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards"
        }
      );
      dockAnim = anim;

      const finish = () => {
        if (myToken !== dockToken) return;
        dockAnim = null;
        if (pointerEl) {
          pointerEl.classList.remove("docking-anim");
          pointerEl.classList.add("visible");
        }
        try {
          anim.cancel();
        } catch (_) {}
        scheduleAutoFade(5500);
      };
      anim.onfinish = finish;
      setTimeout(finish, durationMs + 60);
    }

    function setDockedHidden(val) {
      dockedHidden = Boolean(val);
      if (dockedHidden) {
        cancelDockAnim();
        hideImmediate({ keepDocked: true });
      }
    }

    function setTyping(active) {
      if (typingPill) typingPill.classList.toggle("show", Boolean(active));
      if (!active) scheduleAutoFade(5000);
    }

    function pulseAtCurrent() {
      if (!enabled || !IS_TOP_FRAME || !pos.initialized || !layer) return;
      spawnClickRipple(pos.x, pos.y);
      scheduleAutoFade(5000);
    }

    function showKeyCap(label, durationMs = 720) {
      if (!enabled || !IS_TOP_FRAME || !ensureMounted() || !keycapEl) return;
      if (keycapTimer) {
        clearTimeout(keycapTimer);
        keycapTimer = null;
      }
      const clean = String(label || "").trim();
      if (!clean) {
        keycapEl.classList.remove("show");
        return;
      }
      keycapEl.textContent = clean;
      keycapEl.classList.add("show");
      keycapTimer = setTimeout(() => {
        keycapTimer = null;
        if (keycapEl) keycapEl.classList.remove("show");
      }, durationMs);
    }

    function setEnabled(val) {
      enabled = val !== false;
      if (!enabled && host) {
        cancelDockAnim();
        cancelHide();
        if (keycapTimer) {
          clearTimeout(keycapTimer);
          keycapTimer = null;
        }
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        host.remove();
        host = null;
        shadow = null;
        layer = null;
        pointerEl = null;
        typingPill = null;
        keycapEl = null;
      }
    }

    function hideImmediate({ keepDocked = false } = {}) {
      if (!keepDocked) dockedHidden = false;
      cancelDockAnim();
      cancelHide();
      if (keycapTimer) {
        clearTimeout(keycapTimer);
        keycapTimer = null;
      }
      if (pointerEl) pointerEl.classList.remove("visible", "standby", "docking-anim", "pressing", "hovering");
      if (typingPill) typingPill.classList.remove("show");
      if (keycapEl) keycapEl.classList.remove("show");
    }

    function getScreenPos() {
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      if (pos.initialized) {
        return { x: pos.x, y: pos.y, initialized: true };
      }
      return { x: Math.round(vw * 0.56), y: Math.round(vh * 0.24), initialized: false };
    }

    return {
      moveTo,
      setLiveActive,
      setBubbleAnchored,
      absorbInto,
      releaseFrom,
      setDockedHidden,
      setTyping,
      showKeyCap,
      pulseAtCurrent,
      setEnabled,
      hideImmediate,
      getNormalizedPos,
      getScreenPos,
      isEnabled: () => enabled
    };
  })();

  // --- CapyPilot v2.0 Dynamic Island + Cursor-Anchored Translucent Comic Bubble ---
  const CapyIsland = (() => {
    let host = null;
    let shadow = null;
    let wrapEl = null;
    let pillEl = null;
    let statusDotEl = null;
    let speechTextEl = null;
    let waveBars = [];
    let dropdownBtn = null;
    let micBtn = null;
    let micSvg = null;
    let playStopBtn = null;
    let playStopSvg = null;
    let drawerEl = null;
    let drawerFrame = null;
    let drawerFrameReady = false;
    let drawerFrameLangSent = null;
    const extensionOrigin = (() => {
      try {
        return new URL(chrome.runtime.getURL("")).origin;
      } catch (_) {
        return "";
      }
    })();
    function postToDrawerFrame(payload) {
      if (!drawerFrame || !drawerFrame.contentWindow) return;
      try {
        drawerFrame.contentWindow.postMessage(payload, extensionOrigin || "*");
      } catch (_) {}
    }
    function syncDrawerFrameConfig(force = false) {
      if (!drawerFrameReady) return;
      const isEn = lastState.lang === "en";
      if (!force && drawerFrameLangSent === isEn) return;
      drawerFrameLangSent = isEn;
      postToDrawerFrame({ type: "CAPYPILOT_DRAWER_CONFIG", isEn });
    }
    let dockEdgeBtn = null;
    let closeIslandBtn = null;
    let edgeDockEl = null;
    let edgeStripEl = null;
    let edgeOrbEl = null;
    let edgeDotEl = null;
    let dockFlyerEl = null;
    let bubbleEl = null;
    let bubbleTextEl = null;
    let bubbleActionsEl = null;
    let bubbleCloseBtn = null;
    let bubbleTailEl = null;
    let settingsBackdrop = null;
    let settingsDrawer = null;
    let settingsFrame = null;

    let visible = false;
    let drawerOpen = false;
    let drawerCloseTimer = null;
    let settingsOpen = false;
    let manualDocked = false;
    let autoDocked = false;
    let visualDocked = false;
    let dockAnimToken = 0;
    let edgeHoverTimer = null;
    let edgeCalmTimer = null;
    let islandHovered = false;
    let fsWatchTimer = null;
    let fsPlayingSince = 0;
    let offsetX = 0;
    let topY = 4;
    let islandWidth = 300;
    let lastState = {
      liveState: "idle",
      muted: false,
      userText: "",
      statusHint: "",
      audioLevel: 0,
      modelBubble: null,
      lang: "zh"
    };

    const SVG_MIC_ON = `<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>`;
    const SVG_MIC_OFF = `<line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/>`;
    const SVG_STOP_SQ = `<rect x="2" y="2" width="8" height="8" rx="1.4"/>`;
    const SVG_PLAY_TRI = `<polygon points="3,1.5 10.5,6 3,10.5"/>`;

    function clampIslandWidth(w) {
      const n = Number(w);
      if (!Number.isFinite(n)) return 300;
      return Math.max(220, Math.min(460, Math.round(n)));
    }

    function ensureMounted() {
      if (!IS_TOP_FRAME) return false;
      if (host && host.isConnected && pillEl) return true;

      const avatarUrl = chrome.runtime.getURL("assets/capybara.png");
      host = document.createElement("div");
      host.id = "capy-pilot-island-host";
      Object.assign(host.style, {
        position: "fixed",
        inset: "0",
        pointerEvents: "none",
        zIndex: "2147483646"
      });
      shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `
        <style>
          * { box-sizing: border-box; font-family: "PingFang SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }
          .hidden { display: none !important; }
          .island-wrap {
            position: fixed;
            top: 4px;
            left: 50%;
            transform: translateX(-50%);
            display: flex;
            flex-direction: column;
            align-items: center;
            pointer-events: none;
            z-index: 10;
            transition: opacity 200ms ease;
          }
          .island-wrap.flip-up {
            flex-direction: column-reverse;
          }
          .pill {
            pointer-events: auto;
            width: min(var(--capy-island-w, 300px), 92vw);
            height: 36px;
            display: flex;
            align-items: center;
            gap: 0;
            padding: 0 0 0 6px;
            border-radius: 999px;
            border: 2.5px solid #2B1D14;
            background: rgba(43, 29, 20, 0.94);
            color: #FFF8EE;
            box-shadow: 0 3px 0 rgba(43, 29, 20, 0.35), 0 8px 20px rgba(0, 0, 0, 0.22);
            backdrop-filter: blur(10px);
            -webkit-backdrop-filter: blur(10px);
            user-select: none;
            overflow: hidden;
            cursor: grab;
          }
          .pill:active { cursor: grabbing; }
          .pill-drag-zone {
            flex: 1;
            min-width: 0;
            height: 100%;
            display: flex;
            align-items: center;
            gap: 7px;
            padding-right: 8px;
            pointer-events: none;
          }
          .avatar-wrap {
            position: relative;
            width: 24px;
            height: 24px;
            border-radius: 999px;
            overflow: hidden;
            border: 1.5px solid rgba(255, 248, 238, 0.8);
            background: #C68B59;
            flex-shrink: 0;
          }
          .avatar-wrap img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
          }
          .status-dot {
            position: absolute;
            right: -1px;
            bottom: -1px;
            width: 8px;
            height: 8px;
            border-radius: 999px;
            border: 1.5px solid #2B1D14;
            background: #9CA3AF;
          }
          .status-dot.live { background: #34D399; }
          .status-dot.busy { background: #FBBF24; }
          .speech-text {
            flex: 1;
            min-width: 0;
            font-size: 11px;
            font-weight: 600;
            line-height: 1.25;
            color: rgba(255, 248, 238, 0.92);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            text-align: left;
          }
          .waves {
            display: flex;
            align-items: center;
            gap: 2.5px;
            height: 14px;
            flex-shrink: 0;
          }
          .wave-bar {
            width: 2.5px;
            height: 12px;
            border-radius: 99px;
            background: #FF9F1C;
            transform: scaleY(0.32);
            transition: transform 90ms ease-out, opacity 150ms ease;
          }
          .pill.paused .wave-bar { opacity: 0.32; transform: scaleY(0.28) !important; }
          .divider {
            width: 1px;
            height: 16px;
            background: rgba(255, 248, 238, 0.24);
            flex-shrink: 0;
          }
          .pill-actions {
            display: flex;
            align-items: stretch;
            height: 100%;
            flex-shrink: 0;
            cursor: default;
          }
          .icon-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 30px;
            height: 100%;
            border: none;
            background: transparent;
            color: #FFF8EE;
            padding: 0;
            border-radius: 4px;
            cursor: pointer;
            flex-shrink: 0;
            transition: background 140ms ease, opacity 140ms ease, transform 160ms ease, color 140ms ease;
          }
          .icon-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.14); }
          .icon-btn:active:not(:disabled) svg { transform: scale(0.88); }
          .icon-btn:disabled {
            color: #8C8178;
            opacity: 0.36;
            cursor: not-allowed;
          }
          .dropdown-btn svg {
            transition: transform 200ms cubic-bezier(0.34, 1.56, 0.64, 1);
          }
          .dropdown-btn.open svg {
            transform: rotate(180deg);
          }
          .play-stop-btn {
            width: 36px;
            height: 100%;
            border: none;
            border-radius: 0 999px 999px 0;
            background: transparent;
            color: #FFF8EE;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            padding: 0 5px 0 2px;
            flex-shrink: 0;
            transition: background 140ms ease;
          }
          .play-stop-ring {
            width: 22px;
            height: 22px;
            border-radius: 999px;
            border: 1.6px solid rgba(255, 248, 238, 0.85);
            display: flex;
            align-items: center;
            justify-content: center;
            transition: transform 100ms ease, background 140ms ease;
          }
          .play-stop-btn:hover { background: rgba(255, 255, 255, 0.14); }
          .play-stop-btn:active .play-stop-ring { transform: scale(0.9); }

          .drawer {
            pointer-events: auto;
            margin-top: 6px;
            width: min(max(var(--capy-island-w, 300px), 288px), 92vw);
            border-radius: 18px;
            border: 2.5px solid #2B1D14;
            background: rgba(255, 248, 238, 0.88);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            color: #2B1D14;
            padding: 10px 10px 6px;
            box-shadow: 4px 4px 0 rgba(43, 29, 20, 0.85);
            transform-origin: top center;
            animation: capyPop 210ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
          }
          .drawer.closing {
            pointer-events: none;
            animation: capyPopOut 210ms cubic-bezier(0.32, 0, 0.67, 0) forwards;
          }
          .island-wrap.flip-up .drawer {
            margin-top: 0;
            margin-bottom: 6px;
            transform-origin: bottom center;
            animation: capyPopUp 210ms cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
          }
          .island-wrap.flip-up .drawer.closing {
            animation: capyPopUpOut 210ms cubic-bezier(0.32, 0, 0.67, 0) forwards;
          }
          .drawer-input-frame {
            display: block;
            width: 100%;
            height: 36px;
            border: none;
            background: transparent;
            color-scheme: light;
          }
          .drawer-footer {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-top: 6px;
          }
          .drawer-icon-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            border: none;
            background: transparent;
            color: #2B1D14;
            padding: 5px 8px;
            border-radius: 10px;
            cursor: pointer;
            transition: background 140ms ease, color 140ms ease;
          }
          .drawer-icon-btn:hover { background: rgba(43, 29, 20, 0.1); }
          .drawer-icon-btn.close-island:hover { background: rgba(185, 28, 28, 0.12); color: #B91C1C; }

          .island-wrap.dock-hidden {
            opacity: 0 !important;
            pointer-events: none !important;
            visibility: hidden;
          }
          .island-wrap.dock-collapsing {
            transition: opacity 160ms ease, transform 220ms cubic-bezier(0.32, 0, 0.67, 0);
            opacity: 0;
            pointer-events: none !important;
          }
          .island-wrap.dock-expanding {
            animation: capyPillExpand 220ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
          }
          @keyframes capyPillExpand {
            0% { opacity: 0; }
            100% { opacity: 1; }
          }

          /* Right-edge docked strip (top 30%) + wider invisible hover hitbox */
          .dock-edge {
            position: fixed;
            right: 0;
            top: 30%;
            width: 18px;
            height: 68px;
            transform: translateY(-50%);
            display: flex;
            align-items: center;
            justify-content: flex-end;
            pointer-events: auto;
            cursor: pointer;
            z-index: 14;
            padding-right: 3px;
            box-sizing: border-box;
          }
          .dock-edge.hidden { display: none; }
          .dock-strip {
            width: 4px;
            height: 40px;
            border-radius: 999px;
            border: 1px solid rgba(255, 240, 214, 0.62);
            background: rgba(92, 62, 40, 0.78);
            box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
            opacity: 0.78;
            transition: opacity 420ms ease, transform 180ms ease, box-shadow 260ms ease;
          }
          .dock-edge.calm .dock-strip {
            opacity: 0.34;
          }
          .dock-edge.is-live .dock-strip {
            border-color: rgba(167, 243, 208, 0.78);
            background: rgba(16, 120, 86, 0.78);
            animation: capyEdgeGlow 2.4s ease-in-out infinite;
          }
          .dock-edge.is-live.calm .dock-strip {
            opacity: 0.56;
          }
          @keyframes capyEdgeGlow {
            0%, 100% { box-shadow: 0 0 4px rgba(52, 211, 153, 0.35); }
            50% { box-shadow: 0 0 10px rgba(52, 211, 153, 0.72); }
          }
          .dock-orb {
            position: absolute;
            right: 8px;
            top: 50%;
            width: 36px;
            height: 36px;
            padding: 0;
            border-radius: 999px;
            border: 2.5px solid #2B1D14;
            background: #C68B59;
            box-shadow: 0 4px 14px rgba(43, 29, 20, 0.38), 0 0 0 1px rgba(255, 248, 238, 0.22);
            cursor: pointer;
            opacity: 0;
            transform: translateY(-50%) scale(0.45);
            pointer-events: none;
            transition: opacity 160ms ease, transform 200ms cubic-bezier(0.2, 0.9, 0.25, 1.15);
            overflow: visible;
          }
          .dock-orb img {
            width: 100%;
            height: 100%;
            border-radius: 999px;
            object-fit: cover;
            display: block;
          }
          .dock-orb:hover { filter: brightness(1.06); }
          .dock-dot {
            position: absolute;
            right: -1px;
            bottom: -1px;
            width: 9px;
            height: 9px;
            border-radius: 999px;
            border: 1.5px solid #2B1D14;
            background: #9CA3AF;
          }
          .dock-dot.live { background: #34D399; }
          .dock-dot.busy { background: #FBBF24; }
          .dock-edge.expanded {
            width: 52px;
          }
          .dock-edge.expanded .dock-strip {
            opacity: 0;
            transform: scaleY(0.5);
          }
          .dock-edge.expanded .dock-orb {
            opacity: 1;
            transform: translateY(-50%) scale(1);
            pointer-events: auto;
          }
          .dock-flyer {
            position: fixed;
            left: 0;
            top: 0;
            width: 34px;
            height: 34px;
            border-radius: 999px;
            border: 2.5px solid #2B1D14;
            background: #C68B59;
            box-shadow: 0 6px 18px rgba(43, 29, 20, 0.35);
            overflow: hidden;
            pointer-events: none;
            z-index: 16;
            opacity: 0;
            transform: translate(-50%, -50%) scale(0.8);
            will-change: transform, opacity, width, height, border-radius;
          }
          .dock-flyer img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: block;
          }

          .comic-bubble {
            pointer-events: auto;
            position: fixed;
            max-width: 268px;
            min-width: 170px;
            border-radius: 20px;
            border: 2.5px solid #2B1D14;
            background: rgba(255, 248, 238, 0.84);
            backdrop-filter: blur(11px);
            -webkit-backdrop-filter: blur(11px);
            color: #2B1D14;
            padding: 10px 12px;
            box-shadow: 4px 4px 0 rgba(43, 29, 20, 0.82);
            z-index: 12;
            animation: capyPop 230ms cubic-bezier(0.34, 1.56, 0.64, 1);
          }
          .comic-bubble.error {
            border-color: #B91C1C;
            background: rgba(254, 242, 242, 0.9);
          }
          .bubble-tail {
            position: absolute;
            width: 22px;
            height: 13px;
            pointer-events: none;
          }
          .bubble-head {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 8px;
          }
          .bubble-text {
            font-size: 12px;
            font-weight: 700;
            line-height: 1.45;
            max-height: 175px;
            overflow-y: auto;
            white-space: pre-wrap;
            word-break: break-word;
          }
          .bubble-close {
            border: none;
            background: transparent;
            color: rgba(43, 29, 20, 0.6);
            font-size: 13px;
            font-weight: 800;
            line-height: 1;
            padding: 2px 4px;
            border-radius: 6px;
            cursor: pointer;
            flex-shrink: 0;
          }
          .bubble-close:hover { background: rgba(43, 29, 20, 0.1); color: #2B1D14; }
          .bubble-actions {
            display: flex;
            align-items: center;
            justify-content: flex-end;
            gap: 6px;
            margin-top: 8px;
          }
          .b-btn {
            border-radius: 999px;
            border: 2px solid #2B1D14;
            font-size: 11.5px;
            font-weight: 800;
            padding: 4px 11px;
            cursor: pointer;
          }
          .b-btn.skip { background: rgba(255, 255, 255, 0.88); color: #2B1D14; }
          .b-btn.ok { background: #FF9F1C; color: #2B1D14; }
          .b-btn:hover { filter: brightness(1.04); }

          /* Right-edge Settings Slide-in Drawer (fallback when browser blocks cross-process sidePanel.open) */
          .settings-backdrop {
            pointer-events: auto;
            position: fixed;
            inset: 0;
            background: rgba(24, 24, 27, 0.18);
            z-index: 20;
          }
          .settings-drawer {
            pointer-events: auto;
            position: fixed;
            top: 0;
            right: 0;
            bottom: 0;
            width: 360px;
            max-width: 92vw;
            background: #FFFDF7;
            border-left: 3px solid #2B1D14;
            box-shadow: -6px 0 24px rgba(0, 0, 0, 0.22);
            z-index: 21;
            display: flex;
            flex-direction: column;
            animation: slideLeft 220ms cubic-bezier(0.22, 1, 0.36, 1);
          }
          .settings-frame {
            width: 100%;
            height: 100%;
            border: none;
            display: block;
          }
          @keyframes capyPop {
            0% { transform: scale(0.75) translateY(-6px); opacity: 0; }
            72% { transform: scale(1.03) translateY(1px); opacity: 1; }
            100% { transform: scale(1) translateY(0); opacity: 1; }
          }
          @keyframes capyPopOut {
            0% { transform: scale(1) translateY(0); opacity: 1; }
            28% { transform: scale(1.03) translateY(2px); opacity: 1; }
            100% { transform: scale(0.74) translateY(-6px); opacity: 0; }
          }
          @keyframes capyPopUp {
            0% { transform: scale(0.75) translateY(6px); opacity: 0; }
            72% { transform: scale(1.03) translateY(-1px); opacity: 1; }
            100% { transform: scale(1) translateY(0); opacity: 1; }
          }
          @keyframes capyPopUpOut {
            0% { transform: scale(1) translateY(0); opacity: 1; }
            28% { transform: scale(1.03) translateY(-2px); opacity: 1; }
            100% { transform: scale(0.74) translateY(6px); opacity: 0; }
          }
          @keyframes slideLeft {
            0% { transform: translateX(100%); }
            100% { transform: translateX(0); }
          }
        </style>

        <div class="island-wrap hidden" id="wrap">
          <div class="pill paused" id="pill">
            <div class="pill-drag-zone">
              <span class="avatar-wrap">
                <img src="${avatarUrl}" alt="CapyPilot" />
                <span class="status-dot" id="statusDot"></span>
              </span>
              <span class="speech-text" id="speechText">CapyPilot</span>
              <span class="waves" id="waves">
                <span class="wave-bar"></span>
                <span class="wave-bar"></span>
                <span class="wave-bar"></span>
                <span class="wave-bar"></span>
              </span>
            </div>
            <span class="divider"></span>
            <div class="pill-actions">
              <button type="button" class="icon-btn dropdown-btn" id="dropdownBtn" aria-label="Expand menu">
                <svg width="13" height="8" viewBox="0 0 16 10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="2 2 8 8 14 2"/>
                </svg>
              </button>
              <button type="button" class="icon-btn" id="micBtn" aria-label="Mute">
                <svg id="micSvg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${SVG_MIC_ON}</svg>
              </button>
              <button type="button" class="play-stop-btn" id="playStopBtn" aria-label="Start or Pause Live">
                <span class="play-stop-ring">
                  <svg id="playStopSvg" width="9" height="9" viewBox="0 0 12 12" fill="currentColor">${SVG_PLAY_TRI}</svg>
                </span>
              </button>
            </div>
          </div>

          <div class="drawer hidden" id="drawer">
            <iframe
              id="drawerFrame"
              class="drawer-input-frame"
              title="CapyPilot Input"
            ></iframe>
            <div class="drawer-footer">
              <button id="settingsBtn" type="button" class="drawer-icon-btn" aria-label="Settings" title="设置">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
              </button>
              <button id="dockEdgeBtn" type="button" class="drawer-icon-btn" aria-label="Dock to edge" title="贴边收起">
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                  <line x1="3" y1="8" x2="13" y2="8"/>
                </svg>
              </button>
              <button id="collapseBtn" type="button" class="drawer-icon-btn" aria-label="Collapse" title="收起菜单">
                <svg width="16" height="10" viewBox="0 0 16 10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="2 8 8 2 14 8"/>
                </svg>
              </button>
              <button id="closeIslandBtn" type="button" class="drawer-icon-btn close-island" aria-label="Hide Dynamic Island" title="关闭灵动岛">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round">
                  <line x1="3.5" y1="3.5" x2="12.5" y2="12.5"/>
                  <line x1="12.5" y1="3.5" x2="3.5" y2="12.5"/>
                </svg>
              </button>
            </div>
          </div>
        </div>

        <div class="dock-edge hidden" id="edgeDock" aria-label="CapyPilot edge dock">
          <div class="dock-strip" id="edgeStrip"></div>
          <button type="button" class="dock-orb" id="edgeOrb" aria-label="Restore Dynamic Island">
            <img src="${avatarUrl}" alt="CapyPilot" />
            <span class="dock-dot" id="edgeDot"></span>
          </button>
        </div>

        <div class="dock-flyer" id="dockFlyer" aria-hidden="true">
          <img src="${avatarUrl}" alt="" />
        </div>

        <div class="comic-bubble hidden" id="comicBubble">
          <svg class="bubble-tail" id="bubbleTail" viewBox="0 0 24 14" fill="none">
            <path d="M2 14 C6 8, 12 4, 18 1 C17 7, 17 10, 20 14" fill="rgba(255,248,238,0.88)" stroke="#2B1D14" stroke-width="2.5" stroke-linejoin="round"/>
          </svg>
          <div class="bubble-head">
            <div class="bubble-text" id="bubbleText"></div>
            <button type="button" class="bubble-close" id="bubbleClose">✕</button>
          </div>
          <div class="bubble-actions hidden" id="bubbleActions">
            <button type="button" class="b-btn skip" id="bubbleSkip">跳过</button>
            <button type="button" class="b-btn ok" id="bubbleOk">继续</button>
          </div>
        </div>

        <div class="settings-backdrop hidden" id="settingsBackdrop"></div>
        <div class="settings-drawer hidden" id="settingsDrawer">
          <iframe class="settings-frame" id="settingsFrame"></iframe>
        </div>
      `;

      wrapEl = shadow.getElementById("wrap");
      pillEl = shadow.getElementById("pill");
      statusDotEl = shadow.getElementById("statusDot");
      speechTextEl = shadow.getElementById("speechText");
      waveBars = Array.from(shadow.querySelectorAll(".wave-bar"));
      dropdownBtn = shadow.getElementById("dropdownBtn");
      micBtn = shadow.getElementById("micBtn");
      micSvg = shadow.getElementById("micSvg");
      playStopBtn = shadow.getElementById("playStopBtn");
      playStopSvg = shadow.getElementById("playStopSvg");
      drawerEl = shadow.getElementById("drawer");
      drawerFrame = shadow.getElementById("drawerFrame");
      drawerFrameReady = false;
      drawerFrameLangSent = null;
      if (drawerFrame) {
        drawerFrame.src = chrome.runtime.getURL("drawer-input.html");
      }
      dockEdgeBtn = shadow.getElementById("dockEdgeBtn");
      closeIslandBtn = shadow.getElementById("closeIslandBtn");
      edgeDockEl = shadow.getElementById("edgeDock");
      edgeStripEl = shadow.getElementById("edgeStrip");
      edgeOrbEl = shadow.getElementById("edgeOrb");
      edgeDotEl = shadow.getElementById("edgeDot");
      dockFlyerEl = shadow.getElementById("dockFlyer");
      bubbleEl = shadow.getElementById("comicBubble");
      bubbleTextEl = shadow.getElementById("bubbleText");
      bubbleActionsEl = shadow.getElementById("bubbleActions");
      bubbleCloseBtn = shadow.getElementById("bubbleClose");
      bubbleTailEl = shadow.getElementById("bubbleTail");
      settingsBackdrop = shadow.getElementById("settingsBackdrop");
      settingsDrawer = shadow.getElementById("settingsDrawer");
      settingsFrame = shadow.getElementById("settingsFrame");

      // Full-screen 2D drag anywhere on pill except the right-side .pill-actions button strip
      let dragActive = false;
      let dragged = false;
      let dragStartX = 0;
      let dragStartY = 0;
      let dragBaseX = 0;
      let dragBaseY = 4;

      pillEl.addEventListener("pointerdown", (ev) => {
        if (ev.target.closest(".pill-actions, #dropdownBtn, #micBtn, #playStopBtn")) return;
        dragActive = true;
        dragged = false;
        dragStartX = ev.clientX;
        dragStartY = ev.clientY;
        dragBaseX = offsetX;
        dragBaseY = topY;
        pillEl.setPointerCapture?.(ev.pointerId);
      });
      pillEl.addEventListener("pointermove", (ev) => {
        if (!dragActive) return;
        const dx = ev.clientX - dragStartX;
        const dy = ev.clientY - dragStartY;
        if (Math.hypot(dx, dy) > 3) dragged = true;
        if (dragged) {
          offsetX = dragBaseX + dx;
          topY = dragBaseY + dy;
          applyPosition();
        }
      });
      pillEl.addEventListener("pointerup", () => {
        if (!dragActive) return;
        dragActive = false;
        if (dragged) {
          chrome.runtime.sendMessage({ type: "BG_ISLAND_SAVE_POS", offsetX, topY }).catch(() => {});
        }
      });
      pillEl.addEventListener("pointercancel", () => {
        dragActive = false;
      });

      window.addEventListener(
        "resize",
        () => {
          if (visible && wrapEl) applyPosition();
        },
        { passive: true }
      );

      dropdownBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setDrawerOpen(!drawerOpen);
      });

      micBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (micBtn.disabled) return;
        chrome.runtime.sendMessage({ type: "BG_ISLAND_TOGGLE_MUTE" }).catch(() => {});
      });

      playStopBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const res = await chrome.runtime.sendMessage({ type: "BG_ISLAND_TOGGLE_LIVE" }).catch(() => null);
        if (res && res.needsApiKey) {
          openSettings();
        }
      });

      const sendDrawerText = async (rawText) => {
        const text = String(rawText || "").trim();
        if (!text) return;
        setDrawerOpen(false);
        const res = await chrome.runtime.sendMessage({ type: "BG_ISLAND_SEND_TEXT", text }).catch((err) => ({
          ok: false,
          error: (err && err.message) || String(err)
        }));
        if (res && res.needsApiKey) {
          openSettings();
        } else if (res && res.ok === false && res.error) {
          update({
            state: {
              ...lastState,
              liveState: "idle",
              statusHint: "",
              modelBubble: { text: res.error, isFinal: true, kind: "error" }
            }
          });
        }
      };

      wrapEl.addEventListener("mouseenter", () => {
        islandHovered = true;
        fsPlayingSince = 0;
      });
      wrapEl.addEventListener("mouseleave", () => {
        islandHovered = false;
      });

      if (dockEdgeBtn) {
        dockEdgeBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          setDrawerOpen(false);
          manualDocked = true;
          autoDocked = false;
          fsPlayingSince = 0;
          setDockedVisual(true, { animate: true });
          chrome.runtime.sendMessage({ type: "BG_ISLAND_SET_DOCKED", docked: true }).catch(() => {});
        });
      }

      if (edgeDockEl) {
        edgeDockEl.addEventListener("mouseenter", () => {
          if (edgeHoverTimer) {
            clearTimeout(edgeHoverTimer);
            edgeHoverTimer = null;
          }
          edgeDockEl.classList.add("expanded");
          edgeDockEl.classList.remove("calm");
        });
        edgeDockEl.addEventListener("mouseleave", () => {
          if (edgeHoverTimer) clearTimeout(edgeHoverTimer);
          edgeHoverTimer = setTimeout(() => {
            edgeHoverTimer = null;
            if (edgeDockEl) {
              edgeDockEl.classList.remove("expanded");
              edgeDockEl.classList.add("calm");
            }
          }, 260);
        });
      }

      if (edgeOrbEl) {
        edgeOrbEl.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const wasManual = manualDocked;
          manualDocked = false;
          autoDocked = false;
          fsPlayingSince = 0;
          setDockedVisual(false, { animate: true });
          if (wasManual) {
            chrome.runtime.sendMessage({ type: "BG_ISLAND_SET_DOCKED", docked: false }).catch(() => {});
          }
        });
      }

      shadow.getElementById("collapseBtn").addEventListener("click", () => setDrawerOpen(false));
      shadow.getElementById("settingsBtn").addEventListener("click", () => {
        setDrawerOpen(false);
        openSettings();
      });
      closeIslandBtn.addEventListener("click", () => {
        setDrawerOpen(false);
        closeSettingsDrawer();
        manualDocked = false;
        autoDocked = false;
        setDockedVisual(false, { animate: false });
        chrome.runtime.sendMessage({ type: "BG_ISLAND_HIDE" }).catch(() => {});
      });

      bubbleCloseBtn.addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "BG_ISLAND_DISMISS_BUBBLE" }).catch(() => {});
      });
      shadow.getElementById("bubbleSkip").addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "BG_ISLAND_RESOLVE_CONFIRM", approved: false }).catch(() => {});
      });
      shadow.getElementById("bubbleOk").addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "BG_ISLAND_RESOLVE_CONFIRM", approved: true }).catch(() => {});
      });

      settingsBackdrop.addEventListener("click", closeSettingsDrawer);
      window.addEventListener("message", (ev) => {
        if (!ev || !ev.data || typeof ev.data !== "object") return;
        const type = ev.data.type;
        if (type === "CAPYPILOT_CLOSE_SETTINGS_DRAWER") {
          closeSettingsDrawer();
          return;
        }
        if (
          !drawerFrame ||
          ev.source !== drawerFrame.contentWindow ||
          (extensionOrigin && ev.origin !== extensionOrigin)
        ) {
          return;
        }
        if (type === "CAPYPILOT_DRAWER_READY") {
          drawerFrameReady = true;
          syncDrawerFrameConfig(true);
          if (drawerOpen) {
            postToDrawerFrame({ type: "CAPYPILOT_DRAWER_FOCUS" });
          }
        } else if (type === "CAPYPILOT_DRAWER_SUBMIT") {
          sendDrawerText(ev.data.text);
        } else if (type === "CAPYPILOT_DRAWER_CLOSE") {
          setDrawerOpen(false);
        }
      });

      (document.documentElement || document.body).appendChild(host);
      return true;
    }

    function applyWidth() {
      if (!wrapEl) return;
      wrapEl.style.setProperty("--capy-island-w", `${islandWidth}px`);
    }

    function applyPosition() {
      if (!wrapEl) return;
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      const pillW = Math.min(islandWidth, Math.round(vw * 0.92));
      const pillH = (pillEl && pillEl.offsetHeight) || 36;
      const maxX = Math.max(0, Math.round(vw / 2 - pillW / 2 - 8));
      offsetX = Math.max(-maxX, Math.min(maxX, Math.round(offsetX)));
      topY = Math.max(4, Math.min(Math.max(4, vh - pillH - 8), Math.round(topY)));

      const flipUp = topY > vh - 165;
      wrapEl.classList.toggle("flip-up", flipUp);
      if (flipUp) {
        wrapEl.style.top = "auto";
        wrapEl.style.bottom = `${Math.max(4, vh - topY - pillH)}px`;
      } else {
        wrapEl.style.bottom = "auto";
        wrapEl.style.top = `${topY}px`;
      }
      wrapEl.style.transform = `translateX(calc(-50% + ${offsetX}px))`;
    }

    function setDrawerOpen(open) {
      const next = Boolean(open);
      if (drawerCloseTimer) {
        clearTimeout(drawerCloseTimer);
        drawerCloseTimer = null;
      }
      drawerOpen = next;
      if (dropdownBtn) dropdownBtn.classList.toggle("open", next);
      if (!drawerEl) return;

      if (next) {
        drawerEl.classList.remove("closing", "hidden");
        // Re-trigger spring pop-in cleanly if reopened mid-close
        void drawerEl.offsetWidth;
        if (drawerFrameReady) {
          setTimeout(() => {
            if (drawerOpen) postToDrawerFrame({ type: "CAPYPILOT_DRAWER_FOCUS" });
          }, 40);
        }
      } else if (!drawerEl.classList.contains("hidden")) {
        postToDrawerFrame({ type: "CAPYPILOT_DRAWER_BLUR" });
        drawerEl.classList.add("closing");
        const finishClose = () => {
          if (drawerCloseTimer) {
            clearTimeout(drawerCloseTimer);
            drawerCloseTimer = null;
          }
          if (!drawerOpen && drawerEl) {
            drawerEl.classList.add("hidden");
            drawerEl.classList.remove("closing");
          }
        };
        drawerEl.addEventListener("animationend", finishClose, { once: true });
        drawerCloseTimer = setTimeout(finishClose, 240);
      }
    }

    async function openSettings() {
      const res = await chrome.runtime.sendMessage({ type: "BG_ISLAND_OPEN_SETTINGS" }).catch(() => null);
      if (res && res.openedNativeSidePanel) return;
      // Seamless fallback: slide in our full Settings page on the right edge without squishing webpage
      if (!ensureMounted()) return;
      settingsOpen = true;
      const targetUrl = chrome.runtime.getURL("sidepanel.html?embedded=1");
      if (settingsFrame.src !== targetUrl) {
        settingsFrame.src = targetUrl;
      }
      settingsBackdrop.classList.remove("hidden");
      settingsDrawer.classList.remove("hidden");
    }

    function closeSettingsDrawer() {
      settingsOpen = false;
      if (settingsBackdrop) settingsBackdrop.classList.add("hidden");
      if (settingsDrawer) settingsDrawer.classList.add("hidden");
    }

    function positionBubbleNearCursor() {
      if (!bubbleEl) return;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const cpos = CapyCursor.getScreenPos();
      const bw = 264;
      const bh = Math.min(240, bubbleEl.offsetHeight || 110);

      // Anchor near cursor stop point; flip gracefully near viewport edges
      let left = cpos.x - bw + 34;
      let tailRight = true;
      if (left < 12) {
        left = Math.min(vw - bw - 12, Math.max(12, cpos.x - 24));
        tailRight = false;
      }
      let top = cpos.y + 34;
      let tailTop = true;
      if (top + bh > vh - 14) {
        top = Math.max(54, cpos.y - bh - 18);
        tailTop = false;
      }
      bubbleEl.style.left = `${Math.round(left)}px`;
      bubbleEl.style.top = `${Math.round(top)}px`;

      if (bubbleTailEl) {
        bubbleTailEl.style.top = tailTop ? "-12px" : "auto";
        bubbleTailEl.style.bottom = tailTop ? "auto" : "-12px";
        bubbleTailEl.style.right = tailRight ? "22px" : "auto";
        bubbleTailEl.style.left = tailRight ? "auto" : "22px";
        bubbleTailEl.style.transform = `${tailTop ? "" : "scaleY(-1)"} ${tailRight ? "" : "scaleX(-1)"}`.trim();
      }
    }

    function isInFullscreenState() {
      return Boolean(document.fullscreenElement || document.querySelector("[data-capy-fs='1']"));
    }

    function hasPlayingMainVideo() {
      try {
        const videos = document.querySelectorAll("video");
        for (const v of videos) {
          if (!v.paused && !v.ended && v.readyState >= 2) {
            const r = v.getBoundingClientRect();
            if (r.width >= 200 && r.height >= 120) return true;
          }
        }
      } catch (_) {}
      return false;
    }

    function clearDockTimers() {
      if (edgeHoverTimer) {
        clearTimeout(edgeHoverTimer);
        edgeHoverTimer = null;
      }
      if (edgeCalmTimer) {
        clearTimeout(edgeCalmTimer);
        edgeCalmTimer = null;
      }
    }

    function syncEdgeDotState() {
      if (!edgeDockEl || !edgeDotEl) return;
      const liveState = lastState.liveState || "idle";
      const isLive = liveState === "live";
      const isBusy = liveState === "connecting" || liveState === "reconnecting" || liveState === "working";
      edgeDockEl.classList.toggle("is-live", isLive);
      edgeDotEl.className = `dock-dot ${isLive ? "live" : isBusy ? "busy" : ""}`;
    }

    function getAvatarCenter() {
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const pillW = Math.min(islandWidth, Math.round(vw * 0.92));
      if (pillEl && !wrapEl?.classList.contains("dock-hidden")) {
        const av = pillEl.querySelector(".avatar-wrap") || pillEl;
        const r = av.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
      }
      // Compute clamped saved pill avatar center when pill is currently hidden
      const maxX = Math.max(0, Math.round(vw / 2 - pillW / 2 - 8));
      const cx = Math.max(-maxX, Math.min(maxX, Math.round(offsetX)));
      const clampedTop = Math.max(4, Math.min((window.innerHeight || 720) - 44, Math.round(topY)));
      return { x: vw / 2 + cx - pillW / 2 + 19, y: clampedTop + 18 };
    }

    function getEdgeDockCenter() {
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      return { x: vw - 8, y: Math.round(vh * 0.3) };
    }

    function runOrbFlight(from, to, { durationMs = 340, morphToStrip = false, morphFromStrip = false, onDone } = {}) {
      if (!dockFlyerEl || typeof dockFlyerEl.animate !== "function") {
        if (onDone) onDone();
        return;
      }
      const token = ++dockAnimToken;
      const midX = (from.x + to.x) / 2;
      const midY = (from.y + to.y) / 2 - (morphToStrip ? 18 : 12);
      const startFrame = morphFromStrip
        ? {
            transform: `translate(${from.x}px, ${from.y}px) translate(-50%, -50%) scale(0.35, 1.1)`,
            opacity: 0.9
          }
        : {
            transform: `translate(${from.x}px, ${from.y}px) translate(-50%, -50%) scale(1)`,
            opacity: 1
          };
      const midFrame = {
        transform: `translate(${midX}px, ${midY}px) translate(-50%, -50%) scale(0.95)`,
        opacity: 1
      };
      const endFrame = morphToStrip
        ? {
            transform: `translate(${to.x}px, ${to.y}px) translate(-50%, -50%) scale(0.28, 1.08)`,
            opacity: 0.85
          }
        : {
            transform: `translate(${to.x}px, ${to.y}px) translate(-50%, -50%) scale(1)`,
            opacity: 1
          };
      dockFlyerEl.style.opacity = "1";
      const anim = dockFlyerEl.animate([startFrame, midFrame, endFrame], {
        duration: durationMs,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards"
      });
      const finish = () => {
        if (token !== dockAnimToken) return;
        dockFlyerEl.style.opacity = "0";
        try {
          anim.cancel();
        } catch (_) {}
        if (onDone) onDone();
      };
      anim.onfinish = finish;
      setTimeout(finish, durationMs + 60);
    }

    function setDockedVisual(nextDocked, { animate = true } = {}) {
      const target = Boolean(nextDocked);
      if (!ensureMounted()) {
        visualDocked = target;
        return;
      }
      if (target === visualDocked && !animate) {
        if (target) {
          wrapEl.classList.add("dock-hidden");
          edgeDockEl?.classList.remove("hidden");
          CapyCursor.setDockedHidden(true);
        } else {
          wrapEl.classList.remove("dock-hidden", "dock-collapsing");
          edgeDockEl?.classList.add("hidden");
          edgeDockEl?.classList.remove("expanded");
          CapyCursor.setDockedHidden(false);
        }
        syncEdgeDotState();
        return;
      }
      visualDocked = target;
      clearDockTimers();
      dockAnimToken += 1;

      if (target) {
        // Stage 1: collapse pill inward -> Stage 2: arc orb to right edge (30%) -> calm strip
        // Simultaneously absorb the virtual cursor into the right-edge strip
        setDrawerOpen(false);
        const start = getAvatarCenter();
        const end = getEdgeDockCenter();
        syncEdgeDotState();
        if (!animate) {
          wrapEl.classList.remove("dock-collapsing", "dock-expanding");
          wrapEl.classList.add("dock-hidden");
          edgeDockEl?.classList.remove("hidden", "expanded");
          edgeDockEl?.classList.add("calm");
          CapyCursor.setDockedHidden(true);
          return;
        }
        CapyCursor.absorbInto(end, { durationMs: 360 });
        wrapEl.classList.remove("dock-expanding");
        wrapEl.classList.add("dock-collapsing");
        edgeDockEl?.classList.add("hidden");
        edgeDockEl?.classList.remove("expanded", "calm");
        setTimeout(() => {
          if (!visualDocked) return;
          wrapEl.classList.add("dock-hidden");
          wrapEl.classList.remove("dock-collapsing");
        }, 180);
        runOrbFlight(start, end, {
          durationMs: 360,
          morphToStrip: true,
          onDone: () => {
            if (!visualDocked) return;
            edgeDockEl?.classList.remove("hidden", "expanded");
            edgeDockEl?.classList.remove("calm");
            // Gently dim into calm strip after ~1s (live mode keeps subtle emerald glow)
            edgeCalmTimer = setTimeout(() => {
              edgeCalmTimer = null;
              if (visualDocked && edgeDockEl && !edgeDockEl.classList.contains("expanded")) {
                edgeDockEl.classList.add("calm");
              }
            }, 950);
          }
        });
      } else {
        // Restore: glide orb back to clamped saved pill position -> expand pill -> release cursor from avatar
        applyWidth();
        applyPosition();
        const start = getEdgeDockCenter();
        const end = getAvatarCenter();
        edgeDockEl?.classList.add("hidden");
        edgeDockEl?.classList.remove("expanded", "calm");
        if (!animate) {
          wrapEl.classList.remove("dock-hidden", "dock-collapsing", "dock-expanding");
          CapyCursor.setDockedHidden(false);
          return;
        }
        wrapEl.classList.add("dock-hidden");
        runOrbFlight(start, end, {
          durationMs: 320,
          morphFromStrip: true,
          onDone: () => {
            if (visualDocked) return;
            applyPosition();
            wrapEl.classList.remove("dock-hidden", "dock-collapsing");
            wrapEl.classList.add("dock-expanding");
            const hasBubbleNow = Boolean(lastState.modelBubble && lastState.modelBubble.text);
            if (!hasBubbleNow) {
              CapyCursor.releaseFrom(end, { durationMs: 380 });
            } else {
              CapyCursor.setDockedHidden(false);
            }
            setTimeout(() => {
              if (wrapEl) wrapEl.classList.remove("dock-expanding");
            }, 240);
          }
        });
      }
    }

    function evaluateFullscreenAutoDock() {
      if (!visible || !host || !host.isConnected) {
        fsPlayingSince = 0;
        return;
      }
      const hasBubble = Boolean(lastState.modelBubble && lastState.modelBubble.text);
      // Never hide important confirm / error / reply bubbles behind the edge dock
      if (hasBubble) {
        fsPlayingSince = 0;
        if (visualDocked) {
          autoDocked = false;
          setDockedVisual(false, { animate: true });
        }
        return;
      }
      if (manualDocked) {
        fsPlayingSince = 0;
        if (!visualDocked) setDockedVisual(true, { animate: false });
        return;
      }
      const inFs = isInFullscreenState();
      if (!inFs) {
        fsPlayingSince = 0;
        if (autoDocked) {
          autoDocked = false;
          setDockedVisual(false, { animate: true });
        }
        return;
      }
      // 4 protection guards: hovering island, drawer open, settings open, or video paused
      if (islandHovered || drawerOpen || settingsOpen || !hasPlayingMainVideo()) {
        fsPlayingSince = 0;
        return;
      }
      if (!fsPlayingSince) {
        fsPlayingSince = Date.now();
        return;
      }
      if (!autoDocked && Date.now() - fsPlayingSince >= 2500) {
        autoDocked = true;
        setDockedVisual(true, { animate: true });
      }
    }

    function ensureFsWatcher() {
      if (fsWatchTimer) return;
      fsWatchTimer = setInterval(evaluateFullscreenAutoDock, 450);
    }

    function stopFsWatcher() {
      if (fsWatchTimer) {
        clearInterval(fsWatchTimer);
        fsWatchTimer = null;
      }
      fsPlayingSince = 0;
    }

    function onFullscreenChanged() {
      if (!visible) return;
      if (!isInFullscreenState() && autoDocked && !manualDocked) {
        autoDocked = false;
        fsPlayingSince = 0;
        setDockedVisual(false, { animate: true });
      } else {
        evaluateFullscreenAutoDock();
      }
    }

    function update({ visible: nextVis, offsetX: nextOffX, topY: nextTopY, width: nextWidth, docked: nextDocked, state, cursorPos, showCursor, openDrawer }) {
      if (!IS_TOP_FRAME) return;
      if (typeof showCursor === "boolean") CapyCursor.setEnabled(showCursor);
      if (typeof nextVis === "boolean") visible = nextVis;
      if (Number.isFinite(nextOffX)) offsetX = nextOffX;
      if (Number.isFinite(nextTopY)) topY = nextTopY;
      if (Number.isFinite(nextWidth)) islandWidth = clampIslandWidth(nextWidth);
      if (state && typeof state === "object") {
        lastState = { ...lastState, ...state };
      }
      const hadManualDocked = manualDocked;
      if (typeof nextDocked === "boolean") {
        manualDocked = nextDocked;
        if (manualDocked) autoDocked = false;
      }

      if (!visible) {
        stopFsWatcher();
        clearDockTimers();
        manualDocked = false;
        autoDocked = false;
        visualDocked = false;
        if (wrapEl) {
          wrapEl.classList.add("hidden");
          wrapEl.classList.remove("dock-hidden", "dock-collapsing", "dock-expanding");
        }
        if (edgeDockEl) {
          edgeDockEl.classList.add("hidden");
          edgeDockEl.classList.remove("expanded", "calm");
        }
        if (drawerEl) {
          drawerEl.classList.add("hidden");
          drawerEl.classList.remove("closing");
        }
        drawerOpen = false;
        if (dropdownBtn) dropdownBtn.classList.remove("open");
        if (bubbleEl) bubbleEl.classList.add("hidden");
        closeSettingsDrawer();
        CapyCursor.setBubbleAnchored(false);
        CapyCursor.setLiveActive(false);
        CapyCursor.hideImmediate();
        return;
      }

      if (!ensureMounted()) return;
      wrapEl.classList.remove("hidden");
      applyWidth();
      applyPosition();
      ensureFsWatcher();
      syncEdgeDotState();

      const hasBubble = Boolean(lastState.modelBubble && lastState.modelBubble.text);
      if (typeof nextDocked === "boolean" && nextDocked !== hadManualDocked) {
        if (nextDocked && !hasBubble) {
          setDockedVisual(true, { animate: true });
        } else if (!nextDocked && !autoDocked) {
          setDockedVisual(false, { animate: true });
        }
      } else if (manualDocked && !visualDocked && !hasBubble) {
        setDockedVisual(true, { animate: false });
      } else if (hasBubble && visualDocked) {
        autoDocked = false;
        setDockedVisual(false, { animate: true });
      }
      if (openDrawer && !drawerOpen) {
        if (visualDocked) {
          manualDocked = false;
          autoDocked = false;
          setDockedVisual(false, { animate: true });
        }
        setDrawerOpen(true);
      }

      const isEn = lastState.lang === "en";
      const liveState = lastState.liveState || "idle";
      const isRunning =
        liveState === "live" || liveState === "connecting" || liveState === "reconnecting" || liveState === "working";
      const isMuted = Boolean(lastState.muted);

      CapyCursor.setLiveActive(isRunning, cursorPos || null);

      pillEl.classList.toggle("paused", !isRunning || isMuted);
      statusDotEl.className = `status-dot ${
        liveState === "live" ? "live" : isRunning ? "busy" : ""
      }`;

      // Inline text inside the Dynamic Island pill (show live progress while working/connecting)
      const displayText =
        liveState === "working" || liveState === "connecting" || liveState === "reconnecting"
          ? lastState.statusHint || lastState.userText || "CapyPilot"
          : lastState.userText ||
            lastState.statusHint ||
            (liveState === "live"
              ? "CapyPilot"
              : liveState === "idle"
                ? isEn
                  ? "Paused"
                  : "已暂停"
                : "CapyPilot");
      speechTextEl.textContent = displayText;

      // Update wave bars smoothly from audio level
      const lvl = isRunning && !isMuted ? Math.max(0.18, Math.min(1, lastState.audioLevel || 0.22)) : 0.25;
      const weights = [0.72, 1.0, 0.64, 0.88];
      waveBars.forEach((bar, i) => {
        const jitter = isRunning && !isMuted ? 0.82 + ((Date.now() / 130 + i * 1.7) % 1) * 0.36 : 1;
        bar.style.transform = `scaleY(${Math.max(0.25, Math.min(1.15, lvl * weights[i] * jitter)).toFixed(2)})`;
      });

      // When paused, grey out Mic and disable clicking it
      micBtn.disabled = !isRunning;
      micSvg.innerHTML = !isRunning ? SVG_MIC_ON : isMuted ? SVG_MIC_OFF : SVG_MIC_ON;
      micBtn.style.opacity = !isRunning ? "" : isMuted ? "0.48" : "1";
      playStopSvg.innerHTML = isRunning ? SVG_STOP_SQ : SVG_PLAY_TRI;

      // Bilingual drawer placeholders & tooltips
      syncDrawerFrameConfig();
      if (dockEdgeBtn) dockEdgeBtn.title = isEn ? "Dock to edge" : "贴边收起";
      if (closeIslandBtn) closeIslandBtn.title = isEn ? "Hide Dynamic Island" : "关闭灵动岛";
      const settingsBtnEl = shadow.getElementById("settingsBtn");
      if (settingsBtnEl) settingsBtnEl.title = isEn ? "Settings" : "设置";
      const collapseBtnEl = shadow.getElementById("collapseBtn");
      if (collapseBtnEl) collapseBtnEl.title = isEn ? "Collapse" : "收起菜单";

      // Cursor-anchored semi-transparent comic speech bubble (ONLY on questions / confirmations / errors)
      const mb = lastState.modelBubble;
      if (mb && mb.text) {
        const wasHidden = bubbleEl.classList.contains("hidden");
        CapyCursor.setBubbleAnchored(true, cursorPos || null);
        bubbleEl.classList.toggle("error", mb.kind === "error");
        bubbleTextEl.textContent = mb.text;
        const isConfirm = mb.kind === "confirm";
        bubbleActionsEl.classList.toggle("hidden", !isConfirm);
        bubbleCloseBtn.classList.toggle("hidden", isConfirm);
        if (isConfirm) {
          shadow.getElementById("bubbleSkip").textContent = isEn ? "Skip" : "跳过";
          shadow.getElementById("bubbleOk").textContent = isEn ? "Continue" : "继续";
        }
        bubbleEl.classList.remove("hidden");
        if (wasHidden) {
          positionBubbleNearCursor();
        }
      } else {
        bubbleEl.classList.add("hidden");
        CapyCursor.setBubbleAnchored(false);
      }
    }

    return { update, openSettings, closeSettingsDrawer, onFullscreenChanged };
  })();

  // Hydrate Dynamic Island state automatically on every webpage load
  if (IS_TOP_FRAME) {
    document.addEventListener("fullscreenchange", () => CapyIsland.onFullscreenChanged());
    chrome.runtime
      ?.sendMessage?.({ type: "BG_ISLAND_GET_STATE" })
      ?.then?.((res) => {
        if (res && res.ok && res.visible) {
          CapyIsland.update({
            visible: res.visible,
            offsetX: res.offsetX,
            topY: res.topY,
            width: res.width,
            docked: res.docked,
            state: res.state,
            cursorPos: res.cursorPos,
            showCursor: res.showCursor
          });
        }
      })
      ?.catch?.(() => {});
  }

  // Hydrate initial virtual cursor preference from chrome.storage.local
  try {
    chrome.storage?.local?.get(["capyPilotConfig"], (res) => {
      const cfg = res && res.capyPilotConfig;
      if (cfg && typeof cfg.showVirtualCursor === "boolean") {
        CapyCursor.setEnabled(cfg.showVirtualCursor);
      }
    });
  } catch (_) {}

  // --- Visual Highlight Overlay ---
  let overlayFadeTimer = null;
  let overlayClearTimer = null;
  let overlaySticky = false;

  function getOverlayRoot() {
    let root = document.getElementById("capy-pilot-overlay-root");
    if (!root) {
      root = document.createElement("div");
      root.id = "capy-pilot-overlay-root";
      Object.assign(root.style, {
        position: "fixed",
        inset: "0",
        pointerEvents: "none",
        zIndex: "2147483646",
        opacity: "1",
        transition: "opacity 220ms ease"
      });
      document.documentElement.appendChild(root);
    }
    return root;
  }

  function cancelOverlayTimers() {
    if (overlayFadeTimer) {
      clearTimeout(overlayFadeTimer);
      overlayFadeTimer = null;
    }
    if (overlayClearTimer) {
      clearTimeout(overlayClearTimer);
      overlayClearTimer = null;
    }
  }

  function clearOverlay() {
    cancelOverlayTimers();
    overlaySticky = false;
    const root = document.getElementById("capy-pilot-overlay-root");
    if (root) {
      root.innerHTML = "";
      root.style.opacity = "1";
    }
  }

  function scheduleOverlayAutoHide(delayMs = 1100) {
    if (overlaySticky) return;
    cancelOverlayTimers();
    overlayFadeTimer = setTimeout(() => {
      const root = document.getElementById("capy-pilot-overlay-root");
      if (root) root.style.opacity = "0";
      overlayClearTimer = setTimeout(() => {
        clearOverlay();
      }, 240);
    }, delayMs);
  }

  // Immediately clear non-sticky highlights if the user clicks or scrolls the page manually
  window.addEventListener(
    "pointerdown",
    (ev) => {
      if (ev.isTrusted && !overlaySticky) {
        clearOverlay();
      }
    },
    { capture: true, passive: true }
  );
  window.addEventListener(
    "scroll",
    () => {
      if (!overlaySticky && overlayFadeTimer) clearOverlay();
    },
    { passive: true }
  );

  function showHighlight(el, caption, color = "#C68B59", offsetX = 0, offsetY = 0, { sticky = false, autoHideMs = 480 } = {}) {
    cancelOverlayTimers();
    overlaySticky = Boolean(sticky);
    const root = getOverlayRoot();
    root.style.opacity = "1";
    root.innerHTML = "";
    if (!el) return;
    const rawRect = el.getBoundingClientRect();
    const left = rawRect.left + offsetX;
    const top = rawRect.top + offsetY;
    const bottom = rawRect.bottom + offsetY;

    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed",
      left: `${Math.max(0, left - 3)}px`,
      top: `${Math.max(0, top - 3)}px`,
      width: `${Math.max(14, rawRect.width + 6)}px`,
      height: `${Math.max(14, rawRect.height + 6)}px`,
      border: sticky ? "2.5px solid #18181B" : "2px solid #C68B59",
      borderRadius: "10px",
      background: sticky ? "rgba(250, 204, 21, 0.22)" : "rgba(198, 139, 89, 0.12)",
      boxShadow: sticky ? "3px 3px 0 #18181B" : "0 0 0 2px rgba(43, 29, 20, 0.18)",
      transition: "all 120ms ease"
    });
    root.appendChild(box);

    // Only show text pill for sticky confirmations or when virtual cursor is disabled
    if (sticky || !CapyCursor.isEnabled()) {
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
      root.appendChild(tag);
    }

    if (!overlaySticky) {
      scheduleOverlayAutoHide(autoHideMs);
    }
  }

  function showPointHighlight(px, py, caption, color = "#C68B59", { sticky = false, autoHideMs = 480 } = {}) {
    cancelOverlayTimers();
    overlaySticky = Boolean(sticky);
    const root = getOverlayRoot();
    root.style.opacity = "1";
    root.innerHTML = "";

    if (sticky || !CapyCursor.isEnabled()) {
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

    if (!overlaySticky) {
      scheduleOverlayAutoHide(autoHideMs);
    }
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
      let pendingIframeLoads = 0;
      const watchedIframes = new Set();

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

      const resetQuiet = (overrideMs) => {
        if (quietTimer) clearTimeout(quietTimer);
        const waitMs = pendingIframeLoads > 0 ? Math.max(overrideMs || quietMs, 1100) : (overrideMs || quietMs);
        quietTimer = setTimeout(finish, waitMs);
      };

      const watchIframe = (iframe) => {
        if (!iframe || watchedIframes.has(iframe)) return;
        watchedIframes.add(iframe);
        let isLoading = true;
        try {
          const doc = iframe.contentDocument;
          if (doc && doc.readyState === "complete" && doc.body && doc.body.childElementCount > 0) {
            isLoading = false;
          }
        } catch (_) {
          isLoading = false;
        }
        if (!isLoading) return;
        pendingIframeLoads += 1;
        const onDone = () => {
          pendingIframeLoads = Math.max(0, pendingIframeLoads - 1);
          addedElements += 3;
          resetQuiet(260);
        };
        iframe.addEventListener("load", onDone, { once: true });
        iframe.addEventListener("error", onDone, { once: true });
        resetQuiet(1200);
      };

      const onMutations = (mutations) => {
        mutationCount += mutations.length;
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length > 0) {
            addedElements += m.addedNodes.length;
            for (const node of m.addedNodes) {
              if (node && node.nodeType === 1) {
                if (node.tagName === "IFRAME" || node.tagName === "FRAME") {
                  watchIframe(node);
                } else if (node.querySelectorAll) {
                  node.querySelectorAll("iframe, frame").forEach(watchIframe);
                }
              }
            }
          }
          if (m.type === "attributes" && m.target && (m.target.tagName === "IFRAME" || m.target.tagName === "FRAME")) {
            watchIframe(m.target);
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
        attributeFilter: ["class", "style", "src", "aria-expanded", "hidden", "open"]
      });

      let subObserver = null;
      if (targetDoc && targetDoc !== document && (targetDoc.documentElement || targetDoc.body)) {
        try {
          subObserver = new MutationObserver(onMutations);
          subObserver.observe(targetDoc.documentElement || targetDoc.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["class", "style", "src", "aria-expanded", "hidden", "open"]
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

  const VIDEO_PLAYER_SELECTOR =
    "#movie_player, .html5-video-player, .bpx-player-container, .bpx-player-video-area, .plyr, .video-js";
  let playerWakeTimer = null;
  let playerWakeTarget = null;
  let playerWakeUntil = 0;

  function findEnclosingVideoPlayer(el) {
    if (!el || el.nodeType !== 1 || typeof el.closest !== "function") return null;
    return el.closest(VIDEO_PLAYER_SELECTOR);
  }

  function pulsePlayerMouse(player, el = null, overridePoint = null) {
    if (!player || !player.isConnected) return;
    try {
      player.classList.remove("ytp-autohide", "ytp-autohide-active");
    } catch (_) {}
    const win = getElWindow(player);
    const PtrEvt = win.PointerEvent || PointerEvent;
    const MouseEvt = win.MouseEvent || MouseEvent;
    const refEl = el && el.isConnected ? el : player;
    const r = refEl.getBoundingClientRect();
    const cx = overridePoint ? overridePoint.x : Math.round(r.left + r.width / 2);
    const cy = overridePoint ? overridePoint.y : Math.round(r.top + r.height / 2);
    const common = { bubbles: true, cancelable: true, view: win, clientX: cx, clientY: cy };
    try {
      player.dispatchEvent(new PtrEvt("pointerenter", { ...common, bubbles: false }));
      player.dispatchEvent(new MouseEvt("mouseenter", { ...common, bubbles: false }));
      player.dispatchEvent(new PtrEvt("pointermove", common));
      player.dispatchEvent(new MouseEvt("mousemove", common));
    } catch (_) {}
    if (el && el !== player && el.isConnected) {
      try {
        el.dispatchEvent(new PtrEvt("pointermove", common));
        el.dispatchEvent(new MouseEvt("mousemove", common));
      } catch (_) {}
    }
  }

  function wakePlayerControls(el, { overridePoint = null, holdMs = 4500 } = {}) {
    const player = findEnclosingVideoPlayer(el);
    if (!player) return null;
    playerWakeTarget = player;
    playerWakeUntil = Math.max(playerWakeUntil, Date.now() + holdMs);
    pulsePlayerMouse(player, el, overridePoint);
    if (!playerWakeTimer) {
      playerWakeTimer = setInterval(() => {
        if (!playerWakeTarget || !playerWakeTarget.isConnected || Date.now() >= playerWakeUntil) {
          clearInterval(playerWakeTimer);
          playerWakeTimer = null;
          playerWakeTarget = null;
          playerWakeUntil = 0;
          return;
        }
        pulsePlayerMouse(playerWakeTarget);
      }, 650);
    }
    return player;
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
      wakePlayerControls(el, { overridePoint: { x: cx, y: cy }, holdMs: 6500 });
      el.dispatchEvent(new PtrEvt("pointerenter", { ...common, bubbles: false }));
      el.dispatchEvent(new MouseEvt("mouseenter", { ...common, bubbles: false }));
      el.dispatchEvent(new PtrEvt("pointerover", common));
      el.dispatchEvent(new MouseEvt("mouseover", common));
      el.dispatchEvent(new MouseEvt("mousemove", common));
      return;
    }

    wakePlayerControls(el, { overridePoint: { x: cx, y: cy }, holdMs: 4500 });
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

  async function typeTextHumanized(el, value) {
    const text = String(value ?? "");
    const win = getElWindow(el);
    el.focus();
    const proto =
      el.tagName === "TEXTAREA"
        ? win.HTMLTextAreaElement.prototype
        : win.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    const Evt = win.Event || Event;
    const KeyEvt = win.KeyboardEvent || KeyboardEvent;

    const writeVal = (next) => {
      if (setter) setter.call(el, next);
      else el.value = next;
    };

    const chars = Array.from(text);
    if (chars.length === 0) {
      writeVal("");
      el.dispatchEvent(new Evt("input", { bubbles: true }));
      el.dispatchEvent(new Evt("change", { bubbles: true }));
      return;
    }

    // Short/medium inputs type character-by-character; longer text chunks slightly faster
    const chunkSize = chars.length > 64 ? 4 : chars.length > 28 ? 2 : 1;
    const maxTotalMs = 1350;
    const steps = Math.max(1, Math.ceil(chars.length / chunkSize));
    const baseDelay = Math.max(16, Math.min(54, Math.round(maxTotalMs / steps)));

    let acc = "";
    for (let i = 0; i < chars.length; i += chunkSize) {
      const piece = chars.slice(i, i + chunkSize).join("");
      acc += piece;
      const lastChar = piece.slice(-1);
      try {
        el.dispatchEvent(new KeyEvt("keydown", { key: lastChar, bubbles: true, cancelable: true }));
      } catch (_) {}
      writeVal(acc);
      el.dispatchEvent(new Evt("input", { bubbles: true }));
      try {
        el.dispatchEvent(new KeyEvt("keyup", { key: lastChar, bubbles: true, cancelable: true }));
      } catch (_) {}
      const jitter = Math.round((Math.random() - 0.35) * 18);
      await new Promise((r) => setTimeout(r, Math.max(14, baseDelay + jitter)));
    }
    el.dispatchEvent(new Evt("change", { bubbles: true }));
  }

  let capyFsEscBound = false;

  function ensureCapyFullscreenStyle() {
    if (document.getElementById("capy-pilot-fullscreen-style")) return;
    const style = document.createElement("style");
    style.id = "capy-pilot-fullscreen-style";
    style.textContent = `
      html.capy-pilot-fs-lock, body.capy-pilot-fs-lock {
        overflow: hidden !important;
      }
      html.capy-pilot-fs-lock #masthead-container,
      html.capy-pilot-fs-lock ytd-masthead,
      html.capy-pilot-fs-lock #secondary,
      html.capy-pilot-fs-lock #below,
      html.capy-pilot-fs-lock #related,
      html.capy-pilot-fs-lock #comments,
      html.capy-pilot-fs-lock #chat,
      html.capy-pilot-fs-lock ytd-mini-guide-renderer,
      html.capy-pilot-fs-lock tp-yt-app-drawer {
        visibility: hidden !important;
        pointer-events: none !important;
      }
      [data-capy-fs-anc="1"] {
        transform: none !important;
        filter: none !important;
        perspective: none !important;
        contain: none !important;
        will-change: auto !important;
        isolation: auto !important;
        z-index: auto !important;
        overflow: visible !important;
      }
      [data-capy-fs="1"] {
        position: fixed !important;
        inset: 0 !important;
        top: 0 !important;
        left: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        max-width: none !important;
        max-height: none !important;
        min-width: 0 !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        border-radius: 0 !important;
        background: #000 !important;
        transform: none !important;
        z-index: 2147483640 !important;
      }
      [data-capy-fs="1"] video {
        width: 100% !important;
        height: 100% !important;
        max-width: 100% !important;
        max-height: 100% !important;
        object-fit: contain !important;
        left: 0 !important;
        top: 0 !important;
      }
      [data-capy-fs="1"] .ytp-chrome-bottom {
        width: calc(100% - 24px) !important;
        left: 12px !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function isCapyFullscreenActive() {
    return Boolean(document.fullscreenElement || document.querySelector("[data-capy-fs='1']"));
  }

  function isSkipAdElement(el, label = "") {
    if (!el || el.nodeType !== 1) return false;
    const node =
      el.closest?.(
        ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-slot, [class*='skip-ad'], [class*='ad-skip'], [id*='skip-ad']"
      ) || el;
    const meta = [
      label,
      node.getAttribute?.("aria-label") || "",
      node.getAttribute?.("title") || "",
      typeof node.className === "string" ? node.className : "",
      node.id || "",
      (node.textContent || "").slice(0, 60)
    ]
      .join(" ")
      .toLowerCase();
    return /skip\s*ad|跳过广告|ytp-skip-ad-button|ytp-ad-skip-button|bpx-player-skip/.test(meta);
  }

  function getFullscreenIntentMeta(el, label = "") {
    if (!el || el.nodeType !== 1) return { isFullscreen: false, isExit: false };
    if (isSkipAdElement(el, label)) return { isFullscreen: false, isExit: false };
    const attrs = [
      label,
      el.getAttribute("aria-label") || "",
      el.getAttribute("title") || "",
      el.getAttribute("data-title-no-tooltip") || "",
      typeof el.className === "string" ? el.className : "",
      el.id || ""
    ]
      .join(" ")
      .toLowerCase();
    const isExit = /退出全屏|exit\s*full\s*screen|leave\s*full\s*screen/.test(attrs);
    const isFullscreen =
      isExit ||
      /全屏|full\s*screen|ytp-fullscreen-button|bpx-player-ctrl-full|squirtle-video-fullscreen|vjs-fullscreen-control/.test(
        attrs
      );
    return { isFullscreen, isExit };
  }

  function findMainVideoContainer() {
    // Prefer known major player containers first so controls stay visible in viewport-fill mode
    const preferred = [
      "#movie_player",
      ".html5-video-player",
      ".bpx-player-container",
      ".bpx-player-video-area",
      ".plyr",
      ".video-js"
    ];
    for (const sel of preferred) {
      const node = document.querySelector(sel);
      if (node && isElementVisible(node) && node.querySelector("video")) {
        return node;
      }
    }
    const videos = Array.from(document.querySelectorAll("video")).filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width >= 160 && r.height >= 90;
    });
    if (videos.length === 0) return null;
    videos.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    const mainVideo = videos[0];
    return (
      mainVideo.closest("[class*='player'], [id*='player'], [class*='video-container']") ||
      mainVideo.parentElement ||
      mainVideo
    );
  }

  async function requestWindowFullscreen(fullscreen) {
    try {
      const res = await chrome.runtime.sendMessage({
        type: "BG_SET_WINDOW_FULLSCREEN",
        fullscreen: Boolean(fullscreen)
      });
      return Boolean(res && res.ok);
    } catch (_) {
      return false;
    }
  }

  function clearCapyFsAttributes() {
    document.querySelectorAll("[data-capy-fs='1']").forEach((node) => {
      node.removeAttribute("data-capy-fs");
    });
    document.querySelectorAll("[data-capy-fs-anc='1']").forEach((node) => {
      node.removeAttribute("data-capy-fs-anc");
    });
  }

  async function exitViewportFullscreen({ restoreWindow = true } = {}) {
    clearCapyFsAttributes();
    document.documentElement?.classList.remove("capy-pilot-fs-lock");
    document.body?.classList.remove("capy-pilot-fs-lock");
    window.dispatchEvent(new Event("resize"));
    CapyIsland.onFullscreenChanged();
    if (restoreWindow) {
      await requestWindowFullscreen(false);
    }
  }

  function bindCapyFullscreenEscape() {
    if (capyFsEscBound || !IS_TOP_FRAME) return;
    capyFsEscBound = true;
    document.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key === "Escape" && document.querySelector("[data-capy-fs='1']")) {
          exitViewportFullscreen({ restoreWindow: true }).catch(() => {});
        }
      },
      true
    );
  }

  async function applyOptionAFullscreen({ wantExit = false } = {}) {
    if (!IS_TOP_FRAME) return { ok: false, mode: "none" };
    if (wantExit) {
      await exitViewportFullscreen({ restoreWindow: true });
      return { ok: true, mode: "exit" };
    }
    const container = findMainVideoContainer();
    if (!container) {
      return { ok: false, mode: "no_video" };
    }
    ensureCapyFullscreenStyle();
    clearCapyFsAttributes();
    container.setAttribute("data-capy-fs", "1");
    let anc = container.parentElement;
    while (anc && anc !== document.body && anc !== document.documentElement) {
      anc.setAttribute("data-capy-fs-anc", "1");
      anc = anc.parentElement;
    }
    document.documentElement?.classList.add("capy-pilot-fs-lock");
    document.body?.classList.add("capy-pilot-fs-lock");
    bindCapyFullscreenEscape();
    const winFsOk = await requestWindowFullscreen(true);
    window.dispatchEvent(new Event("resize"));
    setTimeout(() => {
      try {
        window.dispatchEvent(new Event("resize"));
      } catch (_) {}
    }, 180);
    CapyIsland.onFullscreenChanged();
    await new Promise((r) => setTimeout(r, 90));
    const active = Boolean(document.fullscreenElement || container.getAttribute("data-capy-fs") === "1");
    return { ok: active, mode: winFsOk ? "viewport_window" : "viewport_fill" };
  }

  let mediaOsdHost = null;
  let mediaOsdEl = null;
  let mediaOsdIcon = null;
  let mediaOsdText = null;
  let mediaOsdTimer = null;

  const MEDIA_OSD_ICONS = {
    vol: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
    mute: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
    play: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`,
    pause: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
    seek: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
    speed: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14l4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>`
  };

  function showMediaOsd(iconKey, text) {
    if (!IS_TOP_FRAME) return;
    if (!mediaOsdHost || !mediaOsdHost.isConnected || !mediaOsdEl) {
      mediaOsdHost = document.createElement("div");
      mediaOsdHost.id = "capy-pilot-media-osd";
      Object.assign(mediaOsdHost.style, {
        position: "fixed",
        left: "50%",
        bottom: "82px",
        transform: "translateX(-50%)",
        pointerEvents: "none",
        zIndex: "2147483647"
      });
      const sh = mediaOsdHost.attachShadow({ mode: "open" });
      sh.innerHTML = `
        <style>
          .osd {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 7px 14px;
            border-radius: 999px;
            background: rgba(26, 18, 12, 0.8);
            border: 1.5px solid rgba(255, 246, 232, 0.24);
            color: #FFF6E8;
            font: 700 13px/1 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
            box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32);
            backdrop-filter: blur(8px);
            opacity: 0;
            transform: translateY(6px) scale(0.95);
            transition: opacity 150ms ease, transform 150ms cubic-bezier(0.22, 1, 0.36, 1);
            white-space: nowrap;
          }
          .osd.show {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
          .ico {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            color: #F4C08A;
          }
        </style>
        <div class="osd" id="osdPill">
          <span class="ico" id="osdIcon"></span>
          <span id="osdText"></span>
        </div>
      `;
      mediaOsdEl = sh.getElementById("osdPill");
      mediaOsdIcon = sh.getElementById("osdIcon");
      mediaOsdText = sh.getElementById("osdText");
      (document.documentElement || document.body).appendChild(mediaOsdHost);
    }
    if (mediaOsdTimer) {
      clearTimeout(mediaOsdTimer);
      mediaOsdTimer = null;
    }
    mediaOsdIcon.innerHTML = MEDIA_OSD_ICONS[iconKey] || MEDIA_OSD_ICONS.vol;
    mediaOsdText.textContent = String(text || "");
    mediaOsdEl.classList.add("show");
    mediaOsdTimer = setTimeout(() => {
      mediaOsdTimer = null;
      if (mediaOsdEl) mediaOsdEl.classList.remove("show");
    }, 900);
  }

  function findMainVideoElement() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (videos.length === 0) return null;
    const scored = videos.map((v) => {
      const r = v.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      const playingBonus = !v.paused && !v.ended && v.readyState >= 2 ? 1e9 : 0;
      const fsBonus = v.closest("[data-capy-fs='1']") ? 2e9 : 0;
      return { v, score: fsBonus + playingBonus + area };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored[0]?.v || null;
  }

  function formatSecBrief(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  async function executeMediaControl(rawValue, isEn) {
    const video = findMainVideoElement();
    if (!video) {
      return {
        executed: false,
        cursorPos: CapyCursor.getNormalizedPos(),
        error: isEn ? "No video element found on this page" : "当前页面未找到可控制的视频播放器"
      };
    }

    const raw = String(rawValue || "").trim().toLowerCase();
    const compact = raw.replace(/\s+/g, "");
    let iconKey = "vol";
    let osdLabel = "";
    let summary = "";

    const buildState = () => ({
      volume: Math.round((video.muted ? 0 : video.volume) * 100),
      rawVolume: Math.round(video.volume * 100),
      muted: Boolean(video.muted),
      paused: Boolean(video.paused),
      playbackRate: Number((video.playbackRate || 1).toFixed(2)),
      currentTime: Math.round(video.currentTime || 0),
      duration: Number.isFinite(video.duration) ? Math.round(video.duration) : 0
    });

    const clampVol = (v) => Math.max(0, Math.min(1, v));

    if (/^(mute|静音)$/.test(compact)) {
      video.muted = true;
      iconKey = "mute";
      osdLabel = isEn ? "Muted" : "已静音";
      summary = isEn ? "Video muted" : "视频已静音";
    } else if (/^(unmute|取消静音|解除静音|开启声音)$/.test(compact)) {
      video.muted = false;
      if (video.volume < 0.05) video.volume = 0.5;
      const pct = Math.round(video.volume * 100);
      iconKey = "vol";
      osdLabel = isEn ? `Vol ${pct}%` : `音量 ${pct}%`;
      summary = isEn ? `Unmuted (volume ${pct}%)` : `已取消静音（音量 ${pct}%）`;
    } else if (/^(toggle_mute|togglemute|静音切换)$/.test(compact)) {
      video.muted = !video.muted;
      const pct = Math.round(video.volume * 100);
      iconKey = video.muted ? "mute" : "vol";
      osdLabel = video.muted ? (isEn ? "Muted" : "已静音") : isEn ? `Vol ${pct}%` : `音量 ${pct}%`;
      summary = osdLabel;
    } else if (/^(pause|暂停)$/.test(compact)) {
      video.pause();
      iconKey = "pause";
      osdLabel = isEn ? "Paused" : "已暂停";
      summary = isEn ? "Video paused" : "视频已暂停";
    } else if (/^(play|播放|继续播放)$/.test(compact)) {
      try {
        await video.play();
      } catch (_) {}
      iconKey = video.paused ? "pause" : "play";
      osdLabel = video.paused ? (isEn ? "Play blocked" : "播放被拦截") : isEn ? "Playing" : "继续播放";
      if (video.paused) {
        return {
          executed: false,
          ...buildState(),
          cursorPos: CapyCursor.getNormalizedPos(),
          error: isEn ? "Browser blocked autoplay; click the video once" : "浏览器拦截了自动播放，请先轻点一下视频"
        };
      }
      summary = isEn ? "Video playing" : "视频已继续播放";
    } else if (/^(toggle_play|toggleplay|play_pause|播放暂停)$/.test(compact)) {
      if (video.paused) {
        try {
          await video.play();
        } catch (_) {}
        iconKey = "play";
        osdLabel = isEn ? "Playing" : "继续播放";
        summary = isEn ? "Video playing" : "视频已继续播放";
      } else {
        video.pause();
        iconKey = "pause";
        osdLabel = isEn ? "Paused" : "已暂停";
        summary = isEn ? "Video paused" : "视频已暂停";
      }
    } else if (/^(volume_up|vol_up|louder|up|调高|大声|大一点|增加音量)$/.test(compact)) {
      video.muted = false;
      video.volume = clampVol(video.volume + 0.15);
      const pct = Math.round(video.volume * 100);
      iconKey = "vol";
      osdLabel = isEn ? `Vol ${pct}%` : `音量 ${pct}%`;
      summary = isEn ? `Volume increased to ${pct}%` : `音量已调高至 ${pct}%`;
    } else if (/^(volume_down|vol_down|quieter|down|调低|小声|小一点|降低音量)$/.test(compact)) {
      video.muted = false;
      video.volume = clampVol(video.volume - 0.15);
      const pct = Math.round(video.volume * 100);
      iconKey = pct === 0 ? "mute" : "vol";
      osdLabel = pct === 0 ? (isEn ? "Muted" : "已静音") : isEn ? `Vol ${pct}%` : `音量 ${pct}%`;
      summary = isEn ? `Volume decreased to ${pct}%` : `音量已调低至 ${pct}%`;
    } else if (/^(volume|vol):?([+-]?\d+(?:\.\d+)?)%?$/.test(compact) || /^(\d+(?:\.\d+)?)%$/.test(compact)) {
      const m = compact.match(/^(?:volume|vol):?([+-]?\d+(?:\.\d+)?)%?$/);
      const numStr = m ? m[1] : compact.replace("%", "");
      const num = parseFloat(numStr);
      const isRelative = /^[+-]/.test(numStr);
      if (!Number.isFinite(num)) {
        return {
          executed: false,
          ...buildState(),
          cursorPos: CapyCursor.getNormalizedPos(),
          error: isEn ? `Invalid volume value: ${rawValue}` : `无效音量参数：${rawValue}`
        };
      }
      if (isRelative) {
        const delta = Math.abs(num) > 1 ? num / 100 : num;
        video.muted = false;
        video.volume = clampVol(video.volume + delta);
      } else {
        const targetVol = num > 1 || /%/.test(compact) ? num / 100 : num;
        video.volume = clampVol(targetVol);
        video.muted = video.volume === 0;
      }
      const pct = Math.round(video.volume * 100);
      iconKey = video.muted || pct === 0 ? "mute" : "vol";
      osdLabel = video.muted || pct === 0 ? (isEn ? "Muted" : "已静音") : isEn ? `Vol ${pct}%` : `音量 ${pct}%`;
      summary = isEn ? `Volume set to ${pct}%` : `音量已调至 ${pct}%`;
    } else if (/^(forward|快进)$/.test(compact)) {
      const maxT = Number.isFinite(video.duration) ? video.duration : Infinity;
      video.currentTime = Math.max(0, Math.min(maxT, (video.currentTime || 0) + 10));
      iconKey = "seek";
      osdLabel = `+10s · ${formatSecBrief(video.currentTime)}`;
      summary = isEn ? `Skipped forward 10s (${formatSecBrief(video.currentTime)})` : `已快进 10 秒（${formatSecBrief(video.currentTime)}）`;
    } else if (/^(rewind|back|backward|快退|后退)$/.test(compact)) {
      video.currentTime = Math.max(0, (video.currentTime || 0) - 10);
      iconKey = "seek";
      osdLabel = `-10s · ${formatSecBrief(video.currentTime)}`;
      summary = isEn ? `Rewound 10s (${formatSecBrief(video.currentTime)})` : `已快退 10 秒（${formatSecBrief(video.currentTime)}）`;
    } else if (/^seek:([+-]?\d+(?:\.\d+)?)s?$/.test(compact)) {
      const m = compact.match(/^seek:([+-]?\d+(?:\.\d+)?)s?$/);
      const secStr = m[1];
      const val = parseFloat(secStr);
      const isRel = /^[+-]/.test(secStr);
      const maxT = Number.isFinite(video.duration) ? video.duration : Infinity;
      video.currentTime = Math.max(0, Math.min(maxT, isRel ? (video.currentTime || 0) + val : val));
      iconKey = "seek";
      osdLabel = isRel
        ? `${val >= 0 ? "+" : ""}${Math.round(val)}s · ${formatSecBrief(video.currentTime)}`
        : formatSecBrief(video.currentTime);
      summary = isEn ? `Seeked to ${formatSecBrief(video.currentTime)}` : `进度已跳转至 ${formatSecBrief(video.currentTime)}`;
    } else if (/^(?:speed|rate):?([+-]?\d+(?:\.\d+)?)x?$/.test(compact)) {
      const m = compact.match(/^(?:speed|rate):?([+-]?\d+(?:\.\d+)?)x?$/);
      const rateStr = m[1];
      const val = parseFloat(rateStr);
      const isRel = /^[+-]/.test(rateStr);
      const nextRate = Math.max(0.25, Math.min(4, isRel ? (video.playbackRate || 1) + val : val));
      video.playbackRate = Number(nextRate.toFixed(2));
      iconKey = "speed";
      osdLabel = `${video.playbackRate}x`;
      summary = isEn ? `Playback speed set to ${video.playbackRate}x` : `播放倍速已调至 ${video.playbackRate}x`;
    } else {
      return {
        executed: false,
        ...buildState(),
        cursorPos: CapyCursor.getNormalizedPos(),
        error: isEn ? `Unsupported media_control command: ${rawValue}` : `不支持的媒体控制指令：${rawValue}`
      };
    }

    showMediaOsd(iconKey, osdLabel);
    return {
      executed: true,
      ...buildState(),
      cursorPos: CapyCursor.getNormalizedPos(),
      summary
    };
  }

  let activeLang = "zh";

  function isLikelySearchInput(el) {
    if (!el || el.nodeType !== 1) return false;
    const type = String(el.getAttribute("type") || "").toLowerCase();
    const role = String(el.getAttribute("role") || "").toLowerCase();
    const name = `${el.getAttribute("name") || ""} ${el.id || ""} ${el.getAttribute("placeholder") || ""} ${el.getAttribute("aria-label") || ""}`;
    if (type === "search" || role === "combobox" || el.hasAttribute("aria-autocomplete")) return true;
    if (/search|query|keyword|搜索|搜一下|查找/i.test(name)) return true;
    return Boolean(el.closest && el.closest("ytd-searchbox, [role='search'], form[action*='search']"));
  }

  async function tidySearchDropdownAfterSubmit(el) {
    if (!IS_TOP_FRAME) return false;
    const dropdownVisible = () => Boolean(findVisibleSearchDropdown());
    const stillFocused = document.activeElement === el && isLikelySearchInput(el);
    if (!dropdownVisible() && !stillFocused) return false;

    // Step 1: Collapse suggestions cleanly via blur + Escape (keeps search keywords intact!)
    try {
      const win = getElWindow(el || document.body);
      const KeyEvt = win.KeyboardEvent || KeyboardEvent;
      if (el && el.isConnected) {
        el.dispatchEvent(new KeyEvt("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyEvt("keyup", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        el.blur?.();
      }
      document.dispatchEvent(new KeyEvt("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    } catch (_) {}

    await new Promise((r) => setTimeout(r, 150));
    if (!dropdownVisible()) return true;

    // Step 2: If suggestion listbox is still open (e.g. YouTube), glide CapyCursor to safe non-interactive margin and click
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const candidates = [
      { x: Math.round(vw * 0.94), y: Math.min(96, Math.round(vh * 0.14)) },
      { x: Math.round(vw * 0.04), y: Math.round(vh * 0.32) },
      { x: Math.round(vw * 0.95), y: Math.round(vh * 0.32) }
    ];
    for (const pt of candidates) {
      const hit = elementFromPointDeep(pt.x, pt.y);
      const target = hit && hit.el;
      if (!target) continue;
      const interactive =
        target.closest &&
        target.closest("a, button, input, textarea, select, [role='button'], [role='link'], [role='option'], [role='listbox']");
      if (interactive) continue;
      await CapyCursor.moveTo(pt.x, pt.y, { clickEffect: true });
      dispatchPointerSequence(target, "click", { x: hit.localX, y: hit.localY });
      await new Promise((r) => setTimeout(r, 140));
      if (!dropdownVisible()) return true;
    }
    return !dropdownVisible();
  }

  async function executeAction(action, safeMode = true, lang = "zh") {
    const isEn = (lang || (action && action.lang) || activeLang) === "en";
    activeLang = isEn ? "en" : "zh";
    if (action && typeof action.showCursor === "boolean") {
      CapyCursor.setEnabled(action.showCursor);
    }
    const startCursor = (action && action.startCursor) || null;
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
        cursorPos: CapyCursor.getNormalizedPos(),
        summary: isEn ? `Waited ${ms}ms` : `等待了 ${ms}ms`
      };
    }

    if (type === "scroll") {
      const rawDir = String(action.value || "down").trim().toLowerCase();
      let dir = "";
      if (/^(top|to[_ -]?top|page[_ -]?top|home|start|back[_ -]?to[_ -]?top|顶部|最顶部|顶端|最上面|回顶部|回到顶部|返回顶部)$/.test(rawDir)) {
        dir = "top";
      } else if (/^(bottom|to[_ -]?bottom|page[_ -]?bottom|end|footer|底部|最底部|最下面|到底部|回到底部)$/.test(rawDir)) {
        dir = "bottom";
      } else if (/^(up|page[_ -]?up|scroll[_ -]?up|向上|上翻|往上|上)$/.test(rawDir)) {
        dir = "up";
      } else if (/^(down|page[_ -]?down|scroll[_ -]?down|向下|下翻|往下|下)$/.test(rawDir)) {
        dir = "down";
      } else {
        return {
          executed: false,
          cursorPos: CapyCursor.getNormalizedPos(),
          error: isEn
            ? `Unsupported scroll direction "${action.value}". Use top, bottom, up, or down.`
            : `不支持的滚动方向「${action.value}」，请使用 top / bottom / up / down。`
        };
      }

      // If viewport-fill fullscreen lock is active, exit it first so the page can scroll normally
      if (
        document.documentElement?.classList.contains("capy-pilot-fs-lock") ||
        document.body?.classList.contains("capy-pilot-fs-lock")
      ) {
        await exitViewportFullscreen({ restoreWindow: true });
        await new Promise((r) => setTimeout(r, 80));
      }

      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const scrollYTarget = dir === "up" || dir === "top" ? Math.round(vh * 0.38) : Math.round(vh * 0.62);
      await CapyCursor.moveTo(Math.round(vw * 0.56), scrollYTarget, { startCursor });

      const getScrollEl = () => document.scrollingElement || document.documentElement || document.body;
      const scroller = getScrollEl();
      const beforeY = Math.round(window.scrollY || (scroller && scroller.scrollTop) || 0);
      const maxScroll = Math.max(0, (scroller?.scrollHeight || document.documentElement.scrollHeight || 0) - vh);
      const amount = Math.round(vh * 0.72);

      // Helper for sites with inner overflow-y scroll containers (e.g., SPAs, YouTube layouts)
      const scrollInnerContainers = (mode) => {
        try {
          const candidates = Array.from(document.querySelectorAll("main, [role='main'], ytd-app, #content, #primary, div"))
            .filter((el) => {
              if (el.id && el.id.startsWith("capy-pilot-")) return false;
              if (el.scrollHeight <= el.clientHeight + 40) return false;
              const ov = window.getComputedStyle(el).overflowY;
              return ov === "auto" || ov === "scroll" || ov === "overlay";
            })
            .slice(0, 6);
          for (const el of candidates) {
            if (mode === "top" && el.scrollTop > 0) el.scrollTop = 0;
            else if (mode === "bottom") el.scrollTop = el.scrollHeight;
            else if (mode === "up" && el.scrollTop > 0) el.scrollTop = Math.max(0, el.scrollTop - amount);
            else if (mode === "down" && el.scrollTop < el.scrollHeight - el.clientHeight) {
              el.scrollTop = Math.min(el.scrollHeight, el.scrollTop + amount);
            }
          }
        } catch (_) {}
      };

      if (dir === "top") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        await new Promise((r) => setTimeout(r, 360));
        window.scrollTo({ top: 0, behavior: "instant" });
        if (scroller) scroller.scrollTop = 0;
        if (document.documentElement) document.documentElement.scrollTop = 0;
        if (document.body) document.body.scrollTop = 0;
        scrollInnerContainers("top");
      } else if (dir === "bottom") {
        const dest = Math.max(maxScroll, document.documentElement.scrollHeight || 0);
        window.scrollTo({ top: dest, behavior: "smooth" });
        await new Promise((r) => setTimeout(r, 360));
        window.scrollTo({ top: dest, behavior: "instant" });
        if (scroller) scroller.scrollTop = scroller.scrollHeight;
        scrollInnerContainers("bottom");
      } else if (dir === "up") {
        window.scrollBy({ top: -amount, behavior: "smooth" });
        await new Promise((r) => setTimeout(r, 320));
        if (Math.round(window.scrollY || 0) === beforeY) scrollInnerContainers("up");
      } else {
        window.scrollBy({ top: amount, behavior: "smooth" });
        await new Promise((r) => setTimeout(r, 320));
        if (Math.round(window.scrollY || 0) === beforeY) scrollInnerContainers("down");
      }

      const settle = await waitForPageSettle(beforeUrl, 800, 180);
      const afterY = Math.round(window.scrollY || (getScrollEl()?.scrollTop) || 0);
      const newMax = Math.max(1, (getScrollEl()?.scrollHeight || document.documentElement.scrollHeight || 0) - vh);
      const scrollPct = maxScroll <= 0 ? 0 : Math.max(0, Math.min(100, Math.round((afterY / newMax) * 100)));
      const dirZh = dir === "up" ? "上" : dir === "top" ? "顶部" : dir === "bottom" ? "底部" : "下";
      const summary =
        dir === "top"
          ? isEn
            ? `Reached page top (scrollY=${afterY}, 0%)`
            : `已回到页面最顶部（scrollY=${afterY}）`
          : dir === "bottom"
            ? isEn
              ? `Reached page bottom (scrollY=${afterY}, ${scrollPct}%)`
              : `已滚动到页面底部（${scrollPct}%）`
            : isEn
              ? `Scrolled ${dir} (${beforeY} -> ${afterY}, ${scrollPct}%)`
              : `已向${dirZh}滚动页面（${beforeY} → ${afterY}，${scrollPct}%）`;

      return {
        executed: true,
        ...settle,
        scrollY: afterY,
        scrollPct,
        domChanged: true,
        cursorPos: CapyCursor.getNormalizedPos(),
        summary
      };
    }

    if (type === "media_control") {
      return await executeMediaControl(action.value || "", isEn);
    }

    if (type === "press_key") {
      const key = action.value || "Enter";
      const activeEl = document.activeElement;
      const isEditing =
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.tagName === "SELECT" ||
          activeEl.isContentEditable);
      const isMediaKey = /^(ArrowUp|ArrowDown|ArrowLeft|ArrowRight| |Space|m|M|k|K|j|J|l|L)$/.test(key);
      const playerTarget = isMediaKey && !isEditing ? findMainVideoContainer() : null;
      const target = playerTarget || activeEl || document.body;
      const win = getElWindow(target);
      const KeyEvt = win.KeyboardEvent || KeyboardEvent;
      const normalizedKey = key === "Space" ? " " : key;
      const keyMetaMap = {
        ArrowUp: { code: "ArrowUp", keyCode: 38 },
        ArrowDown: { code: "ArrowDown", keyCode: 40 },
        ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
        ArrowRight: { code: "ArrowRight", keyCode: 39 },
        " ": { code: "Space", keyCode: 32 },
        Enter: { code: "Enter", keyCode: 13 },
        Escape: { code: "Escape", keyCode: 27 },
        Home: { code: "Home", keyCode: 36 },
        End: { code: "End", keyCode: 35 },
        f: { code: "KeyF", keyCode: 70 },
        F: { code: "KeyF", keyCode: 70 },
        m: { code: "KeyM", keyCode: 77 },
        M: { code: "KeyM", keyCode: 77 },
        k: { code: "KeyK", keyCode: 75 },
        K: { code: "KeyK", keyCode: 75 },
        j: { code: "KeyJ", keyCode: 74 },
        J: { code: "KeyJ", keyCode: 74 },
        l: { code: "KeyL", keyCode: 76 },
        L: { code: "KeyL", keyCode: 76 }
      };
      const meta = keyMetaMap[normalizedKey] || {};
      const keyInit = {
        key: normalizedKey,
        ...(meta.code ? { code: meta.code } : {}),
        ...(meta.keyCode ? { keyCode: meta.keyCode, which: meta.keyCode } : {}),
        bubbles: true,
        cancelable: true
      };
      CapyCursor.showKeyCap(normalizedKey === " " ? "Space" : key, 720);
      if (normalizedKey === "Escape" && document.querySelector("[data-capy-fs='1']")) {
        await exitViewportFullscreen({ restoreWindow: true });
        return {
          executed: true,
          fullscreen: false,
          cursorPos: CapyCursor.getNormalizedPos(),
          summary: isEn ? "Exited fullscreen" : "已退出全屏"
        };
      }
      if (playerTarget && typeof playerTarget.focus === "function") {
        try {
          playerTarget.focus({ preventScroll: true });
        } catch (_) {}
      }
      target.dispatchEvent(new KeyEvt("keydown", keyInit));
      target.dispatchEvent(new KeyEvt("keypress", keyInit));
      target.dispatchEvent(new KeyEvt("keyup", keyInit));
      if (!isEditing && (normalizedKey === "Home" || normalizedKey === "End")) {
        if (
          document.documentElement?.classList.contains("capy-pilot-fs-lock") ||
          document.body?.classList.contains("capy-pilot-fs-lock")
        ) {
          await exitViewportFullscreen({ restoreWindow: true });
        }
        const dest = normalizedKey === "Home" ? 0 : (document.scrollingElement || document.documentElement).scrollHeight || 0;
        window.scrollTo({ top: dest, behavior: "instant" });
        if (document.scrollingElement) document.scrollingElement.scrollTop = dest;
        if (document.documentElement) document.documentElement.scrollTop = dest;
        if (document.body) document.body.scrollTop = dest;
        return {
          executed: true,
          scrollY: Math.round(window.scrollY || 0),
          scrollPct: normalizedKey === "Home" ? 0 : 100,
          domChanged: true,
          cursorPos: CapyCursor.getNormalizedPos(),
          summary:
            normalizedKey === "Home"
              ? isEn
                ? "Scrolled to page top (Home)"
                : "已回到页面最顶部（Home）"
              : isEn
                ? "Scrolled to page bottom (End)"
                : "已滚动到页面底部（End）"
        };
      }
      if (normalizedKey === "Enter" && target.form) {
        target.form.requestSubmit?.();
      }
      if (/^f$/i.test(key) && findMainVideoContainer()) {
        await new Promise((r) => setTimeout(r, 120));
        if (!document.fullscreenElement) {
          const wantExit = Boolean(document.querySelector("[data-capy-fs='1']"));
          const fsRes = await applyOptionAFullscreen({ wantExit });
          if (!fsRes.ok) {
            return {
              executed: false,
              fullscreen: false,
              cursorPos: CapyCursor.getNormalizedPos(),
              error: isEn ? "Fullscreen failed on this page" : "当前页面未能进入全屏"
            };
          }
          return {
            executed: true,
            fullscreen: !wantExit,
            cursorPos: CapyCursor.getNormalizedPos(),
            summary: wantExit
              ? isEn
                ? "Exited fullscreen"
                : "已退出全屏"
              : isEn
                ? "Entered fullscreen mode"
                : "已进入全屏观看模式"
          };
        }
        return {
          executed: true,
          fullscreen: true,
          cursorPos: CapyCursor.getNormalizedPos(),
          summary: isEn ? "Entered fullscreen mode" : "已进入全屏观看模式"
        };
      }
      const settle = await waitForPageSettle(beforeUrl, 2000, 350);
      return {
        executed: true,
        ...settle,
        cursorPos: CapyCursor.getNormalizedPos(),
        summary: isEn ? `Pressed ${key}` : `按下按键 ${key}`
      };
    }

    if (type === "click_xy") {
      const nx = Number(action.x);
      const ny = Number(action.y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
        return {
          executed: false,
          error: isEn
            ? "click_xy requires valid normalized x and y coordinates (0-1000)"
            : "click_xy 需要提供有效的归一化坐标 x 和 y（0~1000）"
        };
      }
      const clampedX = Math.max(0, Math.min(1000, nx));
      const clampedY = Math.max(0, Math.min(1000, ny));
      const vw = window.innerWidth || document.documentElement.clientWidth || 1;
      const vh = window.innerHeight || document.documentElement.clientHeight || 1;
      const px = Math.round((clampedX / 1000) * vw);
      const py = Math.round((clampedY / 1000) * vh);

      const hit = elementFromPointDeep(px, py);
      if (hit.crossOriginFrameHit) {
        await CapyCursor.moveTo(px, py, { startCursor, clickEffect: true });
        return {
          executed: false,
          crossOriginFrameHit: hit.crossOriginFrameHit,
          cursorPos: CapyCursor.getNormalizedPos(),
          error: isEn ? "Forwarding click into cross-origin iframe" : "坐标命中跨域 iframe，正在转交子帧执行"
        };
      }
      if (!hit.el) {
        return {
          executed: false,
          error: isEn
            ? `No clickable element found at (${clampedX}, ${clampedY})`
            : `坐标 (${clampedX}, ${clampedY}) 处未命中可点击元素`
        };
      }

      let targetX = px;
      let targetY = py;
      let targetLocalX = hit.localX;
      let targetLocalY = hit.localY;

      // Resolve SVG inner shapes (<path>, <polyline>, etc.) up to their <svg> or compact icon wrapper (never jumping across <a>)
      let directEl = hit.el;
      if (directEl && directEl.namespaceURI === "http://www.w3.org/2000/svg" && directEl.tagName.toLowerCase() !== "svg") {
        const parentSvg = directEl.closest ? directEl.closest("svg") : null;
        if (parentSvg) directEl = parentSvg;
      }
      if (directEl && directEl.tagName.toLowerCase() === "svg" && directEl.parentElement) {
        const p = directEl.parentElement;
        const pTag = p.tagName.toLowerCase();
        const pr = p.getBoundingClientRect();
        if (["span", "i", "em", "b", "button", "div"].includes(pTag) && pr.width <= 72 && pr.height <= 72) {
          directEl = p;
        }
      }

      const directTag = (directEl.tagName || "").toUpperCase();
      const directCls = `${typeof directEl.className === "string" ? directEl.className : (directEl.getAttribute?.("class") || "")} ${directEl.id || ""}`;
      const isDirectIconOrMedia =
        directTag === "CANVAS" ||
        directTag === "VIDEO" ||
        directTag === "SVG" ||
        directTag === "I" ||
        ICON_HINT_RE.test(directCls) ||
        isLikelyIconToggle(directEl) ||
        (directEl.nodeType === 1 && getElWindow(directEl).getComputedStyle(directEl).cursor === "pointer");

      // Preserve direct clicks on icons/chevrons so their own JS listeners (and stopPropagation) fire before any ancestor <a>
      let clickable = isDirectIconOrMedia
        ? directEl
        : (directEl.closest &&
            directEl.closest("a, button, [role='button'], [role='link'], [onclick], input, select, textarea, label")) ||
          null;

      // If click_xy landed on empty non-interactive whitespace, magnetically snap ONLY to a compact/centered control nearby (never a wide row link)
      if (!clickable && elementRegistry.size > 0) {
        let bestDist = 20;
        let bestSnap = null;
        for (const rec of elementRegistry.values()) {
          if (!rec || !rec.el || !rec.el.isConnected || !isElementVisible(rec.el)) continue;
          if (getFullscreenIntentMeta(rec.el, rec.label || "").isFullscreen) continue;
          const r = rec.el.getBoundingClientRect();
          const left = r.left + (rec.offsetX || 0);
          const top = r.top + (rec.offsetY || 0);
          const right = r.right + (rec.offsetX || 0);
          const bottom = r.bottom + (rec.offsetY || 0);
          const cx = (left + right) / 2;
          const cy = (top + bottom) / 2;
          const centerDist = Math.hypot(px - cx, py - cy);
          if (centerDist > 44 && r.width > 96) continue;
          const dx = px < left ? left - px : px > right ? px - right : 0;
          const dy = py < top ? top - py : py > bottom ? py - bottom : 0;
          const dist = Math.hypot(dx, dy);
          if (dist < bestDist) {
            bestDist = dist;
            bestSnap = {
              el: rec.el,
              cx: Math.round(cx),
              cy: Math.round(cy),
              localX: Math.round(r.left + r.width / 2),
              localY: Math.round(r.top + r.height / 2)
            };
          }
        }
        if (bestSnap) {
          clickable = bestSnap.el;
          targetX = bestSnap.cx;
          targetY = bestSnap.cy;
          targetLocalX = bestSnap.localX;
          targetLocalY = bestSnap.localY;
        }
      }

      if (!clickable) clickable = directEl;
      const label =
        getElementLabel(clickable) ||
        (isLikelyIconToggle(clickable) ? inferIconContextLabel(clickable) : "") ||
        getElementLabel(hit.el) ||
        `(${clampedX},${clampedY})`;

      if (safeMode && !action.confirmed && isSensitiveElement(clickable)) {
        await CapyCursor.moveTo(targetX, targetY, { startCursor });
        showPointHighlight(targetX, targetY, isEn ? `Confirm: ${label}` : `等待确认: ${label}`, "#f59e0b", { sticky: true });
        return {
          executed: false,
          requiresConfirmation: true,
          targetLabel: label,
          cursorPos: CapyCursor.getNormalizedPos(),
          summary: isEn
            ? `Sensitive element "${label}" requires confirmation`
            : `坐标命中敏感元素「${label}」，等待你的确认`
        };
      }

      wakePlayerControls(clickable, { overridePoint: { x: targetLocalX, y: targetLocalY }, holdMs: 4500 });
      showPointHighlight(targetX, targetY, isEn ? `Click (${clampedX},${clampedY})` : `坐标点击 (${clampedX},${clampedY})`);
      const cursorPos = await CapyCursor.moveTo(targetX, targetY, { startCursor, clickEffect: true });
      dispatchPointerSequence(clickable, "click", { x: targetLocalX, y: targetLocalY });
      const fsIntent = getFullscreenIntentMeta(clickable, label);
      if (fsIntent.isFullscreen) {
        await new Promise((r) => setTimeout(r, 120));
        scheduleOverlayAutoHide(180);
        if (fsIntent.isExit) {
          if (isCapyFullscreenActive()) {
            await applyOptionAFullscreen({ wantExit: true });
          }
          return {
            executed: true,
            fullscreen: false,
            cursorPos,
            targetLabel: label,
            summary: isEn ? "Exited fullscreen" : "已退出全屏"
          };
        }
        if (!document.fullscreenElement) {
          const fsRes = await applyOptionAFullscreen({ wantExit: false });
          if (!fsRes.ok) {
            return {
              executed: false,
              fullscreen: false,
              cursorPos,
              targetLabel: label,
              error: isEn
                ? "Browser blocked native fullscreen and no video container was found"
                : "浏览器拦截了原生全屏，且未检测到可全屏的视频"
            };
          }
        }
        return {
          executed: true,
          fullscreen: true,
          cursorPos,
          targetLabel: label,
          summary: isEn ? "Entered fullscreen mode" : "已进入全屏观看模式"
        };
      }
      const settle = await waitForPageSettle(beforeUrl, 2400, 380, clickable.ownerDocument);
      scheduleOverlayAutoHide(380);
      const blockerAfter = IS_TOP_FRAME ? detectPageBlockers([], null).loginBlocker : null;
      return {
        executed: true,
        ...settle,
        cursorPos,
        loginBlocker: blockerAfter,
        targetLabel: label,
        summary: isEn
          ? `Clicked (${clampedX},${clampedY}) "${label}"${settle.urlChanged ? " (navigated)" : settle.addedElements > 0 ? ` (+${settle.addedElements} elements)` : ""}`
          : `坐标点击 (${clampedX},${clampedY})「${label}」${settle.urlChanged ? "（页面已跳转）" : settle.addedElements > 0 ? `（页面更新 +${settle.addedElements}）` : ""}`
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
        error: isEn
          ? `Element [${action.element_id}] is no longer on the page (page may have updated)`
          : `元素 [${action.element_id}] 已失效或不在当前页面中（页面可能已刷新）`
      };
    }

    const label = getElementLabel(el) || `#${action.element_id}`;

    if (type === "click" && safeMode && !action.confirmed && isSensitiveElement(el)) {
      const rr = el.getBoundingClientRect();
      await CapyCursor.moveTo(rr.left + offsetX + rr.width / 2, rr.top + offsetY + rr.height / 2, { startCursor });
      showHighlight(el, isEn ? `Confirm: ${label}` : `等待确认: ${label}`, "#f59e0b", offsetX, offsetY, { sticky: true });
      return {
        executed: false,
        requiresConfirmation: true,
        targetLabel: label,
        cursorPos: CapyCursor.getNormalizedPos(),
        summary: isEn
          ? `Sensitive button "${label}" requires confirmation`
          : `检测到敏感按钮「${label}」，等待你的确认`
      };
    }

    el.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
    const elRect = el.getBoundingClientRect();
    const targetCx = Math.round(elRect.left + offsetX + elRect.width / 2);
    const targetCy = Math.round(elRect.top + offsetY + elRect.height / 2);

    const captionMap = isEn
      ? {
          hover: `Hover [${action.element_id}] ${label}`,
          type: `Type [${action.element_id}]`,
          select_option: `Select [${action.element_id}] → ${action.value || ""}`,
          click: `Click [${action.element_id}] ${label}`
        }
      : {
          hover: `悬停 [${action.element_id}] ${label}`,
          type: `输入 [${action.element_id}]`,
          select_option: `选择 [${action.element_id}] → ${action.value || ""}`,
          click: `点击 [${action.element_id}] ${label}`
        };
    showHighlight(
      el,
      captionMap[type] || `${type} [${action.element_id}]`,
      type === "hover" ? "#8b5cf6" : type === "select_option" ? "#10b981" : "#C68B59",
      offsetX,
      offsetY
    );

    if (type === "click" || type === "hover") {
      wakePlayerControls(el, {
        holdMs: type === "hover" ? 6500 : 4500
      });
    }
    const cursorPos = await CapyCursor.moveTo(targetCx, targetCy, {
      startCursor,
      clickEffect: type === "click" || type === "type" || type === "select_option",
      hoverEffect: type === "hover",
      showTyping: type === "type"
    });

    if (type === "select_option") {
      const wanted = cleanText(action.value || "", 60).toLowerCase();
      if (el.tagName === "SELECT" && el.options) {
        const opts = Array.from(el.options);
        let matched =
          opts.find((o) => cleanText(o.textContent, 60).toLowerCase() === wanted || String(o.value).toLowerCase() === wanted) ||
          opts.find((o) => cleanText(o.textContent, 60).toLowerCase().includes(wanted));
        if (!matched) {
          scheduleOverlayAutoHide(180);
          return {
            executed: false,
            cursorPos,
            error: isEn
              ? `Option "${action.value}" not found in dropdown [${action.element_id}]`
              : `下拉框 [${action.element_id}] 中未找到选项「${action.value}」`
          };
        }
        const win = getElWindow(el);
        const Evt = win.Event || Event;
        el.focus();
        el.value = matched.value;
        el.dispatchEvent(new Evt("input", { bubbles: true }));
        el.dispatchEvent(new Evt("change", { bubbles: true }));
        scheduleOverlayAutoHide(180);
        const settle = await waitForPageSettle(beforeUrl, 2200, 380, el.ownerDocument);
        const chosenText = cleanText(matched.textContent, 40);
        return {
          executed: true,
          ...settle,
          domChanged: true,
          cursorPos,
          targetLabel: chosenText,
          summary: isEn
            ? `Selected "${chosenText}" in [${action.element_id}]`
            : `已在下拉框 [${action.element_id}] 选中「${chosenText}」`
        };
      }
      dispatchPointerSequence(el, "click");
      scheduleOverlayAutoHide(180);
      const settle = await waitForPageSettle(beforeUrl, 1600, 350, el.ownerDocument);
      return {
        executed: true,
        ...settle,
        cursorPos,
        targetLabel: label,
        summary: isEn
          ? `Opened custom dropdown [${action.element_id}] "${label}"`
          : `已展开自定义下拉控件 [${action.element_id}]「${label}」`
      };
    }

    if (type === "hover") {
      dispatchPointerSequence(el, "hover");
      scheduleOverlayAutoHide(180);
      const settle = await waitForPageSettle(beforeUrl, 1600, 360, el.ownerDocument);
      return {
        executed: true,
        ...settle,
        cursorPos,
        targetLabel: label,
        summary: isEn
          ? `Hovered [${action.element_id}] "${label}"${settle.addedElements > 0 ? ` (+${settle.addedElements} elements)` : ""}`
          : `悬停在 [${action.element_id}]「${label}」${settle.addedElements > 0 ? `（展开了 ${settle.addedElements} 个新元素）` : ""}`
      };
    }

    if (type === "type") {
      const text = String(action.value ?? "");
      await typeTextHumanized(el, text);
      if (action.submit) {
        await new Promise((r) => setTimeout(r, 170));
        CapyCursor.showKeyCap("Enter", 650);
        const win = getElWindow(el);
        const KeyEvt = win.KeyboardEvent || KeyboardEvent;
        el.dispatchEvent(new KeyEvt("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyEvt("keyup", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        if (el.form) el.form.requestSubmit?.();
        CapyCursor.pulseAtCurrent();
      }
      // Fade the input highlight box & typing indicator quickly as a brief visual cue
      CapyCursor.setTyping(false);
      scheduleOverlayAutoHide(180);
      const settle = await waitForPageSettle(beforeUrl, action.submit ? 1800 : 320, action.submit ? 350 : 120, el.ownerDocument);

      let dropdownDismissed = false;
      if (action.submit) {
        dropdownDismissed = await tidySearchDropdownAfterSubmit(el);
      }

      return {
        executed: true,
        ...settle,
        domChanged: true,
        dropdownDismissed,
        cursorPos: CapyCursor.getNormalizedPos(),
        targetLabel: label,
        summary: isEn
          ? `Typed "${text}" into [${action.element_id}]${action.submit ? " and submitted" : ""}${dropdownDismissed ? " (collapsed suggestions)" : ""}`
          : `在 [${action.element_id}] 输入「${text}」${action.submit ? "并回车" : ""}${dropdownDismissed ? "（已自动收起联想框）" : ""}`
      };
    }

    if (type === "click") {
      dispatchPointerSequence(el, "click");
      const fsIntent = getFullscreenIntentMeta(el, label);
      if (fsIntent.isFullscreen) {
        await new Promise((r) => setTimeout(r, 120));
        scheduleOverlayAutoHide(180);
        if (fsIntent.isExit) {
          if (isCapyFullscreenActive()) {
            await applyOptionAFullscreen({ wantExit: true });
          }
          return {
            executed: true,
            fullscreen: false,
            cursorPos,
            targetLabel: label,
            summary: isEn ? "Exited fullscreen" : "已退出全屏"
          };
        }
        if (!document.fullscreenElement) {
          const fsRes = await applyOptionAFullscreen({ wantExit: false });
          if (!fsRes.ok) {
            return {
              executed: false,
              fullscreen: false,
              cursorPos,
              targetLabel: label,
              error: isEn
                ? "Browser blocked native fullscreen and no video container was found"
                : "浏览器拦截了原生全屏，且未检测到可全屏的视频"
            };
          }
        }
        return {
          executed: true,
          fullscreen: true,
          cursorPos,
          targetLabel: label,
          summary: isEn ? "Entered fullscreen mode" : "已进入全屏观看模式"
        };
      }
      scheduleOverlayAutoHide(180);
      const settle = await waitForPageSettle(beforeUrl, 2400, 380, el.ownerDocument);
      const blockerAfter = IS_TOP_FRAME ? detectPageBlockers([], null).loginBlocker : null;
      return {
        executed: true,
        ...settle,
        cursorPos,
        loginBlocker: blockerAfter,
        targetLabel: label,
        summary: isEn
          ? `Clicked [${action.element_id}] "${label}"${settle.urlChanged ? " (navigated)" : settle.addedElements > 0 ? ` (+${settle.addedElements} elements)` : ""}`
          : `点击了 [${action.element_id}]「${label}」${settle.urlChanged ? "（页面已跳转）" : settle.addedElements > 0 ? `（页面更新 +${settle.addedElements}）` : ""}`
      };
    }

    return { executed: false, error: isEn ? `Unsupported action: ${type}` : `不支持的动作类型: ${type}` };
  }

  // --- Lightweight Event-Driven Live Vision Watcher (Top Frame Only) ---
  let liveWatchEnabled = false;
  let liveWatchObserver = null;
  let liveScrollTimer = null;
  let liveDomTimer = null;
  let livePendingNodes = 0;
  let liveLastNotifiedY = 0;
  let liveLastNotifiedX = 0;
  let liveScrollOffsets = new WeakMap();
  let liveLastNotifyAt = 0;
  let lastReportedBlockerSig = "";

  function emitLiveVisualHint(reason, extra = {}) {
    if (!liveWatchEnabled || !IS_TOP_FRAME || document.visibilityState !== "visible") return;
    const now = Date.now();
    const isBlocker = reason === "login_blocker";
    if (!isBlocker && now - liveLastNotifyAt < 1600) return;
    liveLastNotifyAt = now;
    try {
      chrome.runtime.sendMessage({ type: "CONTENT_LIVE_VISUAL_HINT", reason, ...extra }).catch?.(() => {});
    } catch (_) {}
  }

  function checkAndReportLiveLoginBlocker() {
    if (!liveWatchEnabled || !IS_TOP_FRAME) return false;
    const videos = Array.from(document.querySelectorAll("video"));
    const videoInfo =
      videos.length > 0
        ? {
            count: videos.length,
            playing: videos.some((v) => !v.paused && !v.ended && v.readyState >= 2)
          }
        : null;
    const { loginBlocker } = detectPageBlockers([], videoInfo);
    if (loginBlocker && loginBlocker.detected) {
      const sig = `${window.location.href}|${loginBlocker.reason.slice(0, 50)}`;
      if (sig !== lastReportedBlockerSig) {
        lastReportedBlockerSig = sig;
        emitLiveVisualHint("login_blocker", { blocker: loginBlocker });
        return true;
      }
    } else {
      lastReportedBlockerSig = "";
    }
    return false;
  }

  function onLiveScroll(ev) {
    if (!liveWatchEnabled) return;
    const target = ev && ev.target;
    if (
      target &&
      target.nodeType === 1 &&
      target.closest &&
      (target.closest("#capy-pilot-overlay-root") ||
        target.closest("#capy-pilot-cursor-host") ||
        target.closest("#capy-pilot-island-host"))
    ) {
      return;
    }

    const isWindowScroll =
      !target || target === document || target === document.documentElement || target === document.body;

    if (liveScrollTimer) clearTimeout(liveScrollTimer);
    liveScrollTimer = setTimeout(() => {
      if (isWindowScroll) {
        const dy = Math.abs(window.scrollY - liveLastNotifiedY);
        const dx = Math.abs(window.scrollX - liveLastNotifiedX);
        if (dy >= 120 || dx >= 120) {
          liveLastNotifiedY = window.scrollY;
          liveLastNotifiedX = window.scrollX;
          emitLiveVisualHint(activeLang === "en" ? "Page scrolled" : "页面滚动");
        }
        return;
      }

      if (target && target.nodeType === 1 && typeof target.scrollTop === "number") {
        const prev = liveScrollOffsets.get(target) || { top: 0, left: 0 };
        const dy = Math.abs(target.scrollTop - prev.top);
        const dx = Math.abs((target.scrollLeft || 0) - prev.left);
        if (dy >= 80 || dx >= 80) {
          liveScrollOffsets.set(target, { top: target.scrollTop, left: target.scrollLeft || 0 });
          emitLiveVisualHint(activeLang === "en" ? "Container scrolled" : "菜单/列表滚动");
        }
      }
    }, 600);
  }

  function setLiveWatchMode(enabled, lang = null) {
    if (lang) activeLang = lang === "en" ? "en" : "zh";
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
      lastReportedBlockerSig = "";
      document.removeEventListener("scroll", onLiveScroll, true);
      return;
    }

    liveLastNotifiedY = window.scrollY;
    liveLastNotifiedX = window.scrollX;
    liveScrollOffsets = new WeakMap();
    livePendingNodes = 0;
    lastReportedBlockerSig = "";
    // Capture phase catches scroll events from inner drawers, modals, and sidebars (scroll does not bubble)
    document.addEventListener("scroll", onLiveScroll, { capture: true, passive: true });

    liveWatchObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (
          m.target &&
          m.target.closest &&
          (m.target.closest("#capy-pilot-overlay-root") ||
            m.target.closest("#capy-pilot-cursor-host") ||
            m.target.closest("#capy-pilot-island-host"))
        ) {
          continue;
        }
        if (m.addedNodes) livePendingNodes += m.addedNodes.length;
        if (m.removedNodes) livePendingNodes += m.removedNodes.length;
      }
      if (livePendingNodes >= 6) {
        if (liveDomTimer) clearTimeout(liveDomTimer);
        liveDomTimer = setTimeout(() => {
          livePendingNodes = 0;
          if (!checkAndReportLiveLoginBlocker()) {
            emitLiveVisualHint(activeLang === "en" ? "Page updated" : "界面内容更新");
          }
        }, 1050);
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
    if (msg.type === "CONTENT_ISLAND_UPDATE") {
      CapyIsland.update({
        visible: msg.visible,
        offsetX: msg.offsetX,
        topY: msg.topY,
        width: msg.width,
        docked: msg.docked,
        state: msg.state,
        cursorPos: msg.cursorPos,
        showCursor: msg.showCursor,
        openDrawer: Boolean(msg.openDrawer)
      });
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "CONTENT_SET_LIVE_WATCH") {
      setLiveWatchMode(msg.enabled, msg.lang);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "CONTENT_SET_CURSOR_CONFIG") {
      CapyCursor.setEnabled(msg.showCursor !== false);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "CONTENT_CURSOR_ARRIVE") {
      if (typeof msg.showCursor === "boolean") {
        CapyCursor.setEnabled(msg.showCursor);
      }
      if (IS_TOP_FRAME && CapyCursor.isEnabled()) {
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 720;
        const targetNx = Number.isFinite(msg.targetNx) ? msg.targetNx : 520;
        const targetNy = Number.isFinite(msg.targetNy) ? msg.targetNy : 220;
        CapyCursor.moveTo(Math.round((targetNx / 1000) * vw), Math.round((targetNy / 1000) * vh), {
          startCursor: msg.startCursor || null
        })
          .then((cursorPos) => sendResponse({ ok: true, cursorPos }))
          .catch(() => sendResponse({ ok: true }));
        return true;
      }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "CONTENT_EXTRACT_DIGEST") {
      try {
        const maxChars = Number(msg.maxChars || 1100);
        const sameOriginDocs = [];
        document.querySelectorAll("iframe, frame").forEach((fr) => {
          try {
            if (isElementVisible(fr) && fr.contentDocument && fr.contentDocument.documentElement) {
              sameOriginDocs.push({ doc: fr.contentDocument });
            }
          } catch (_) {}
        });
        const headings = Array.from(document.querySelectorAll("h1, h2, h3, [role='heading']"))
          .filter((h) => isElementVisible(h))
          .map((h) => cleanText(h.innerText, 60))
          .filter(Boolean)
          .slice(0, 10);
        const videos = Array.from(document.querySelectorAll("video"));
        const videoInfo =
          videos.length > 0
            ? {
                count: videos.length,
                playing: videos.some((v) => !v.paused && !v.ended && v.readyState >= 2),
                currentTime: Math.round(videos[0].currentTime || 0)
              }
            : null;
        sendResponse({
          ok: true,
          digest: {
            url: window.location.href,
            title: document.title || "",
            headings,
            videoInfo,
            pageDigest: extractReadableDigest(maxChars, sameOriginDocs)
          }
        });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
      return false;
    }
    if (msg.type === "CONTENT_EXTRACT_SNAPSHOT") {
      if (msg.lang) activeLang = msg.lang === "en" ? "en" : "zh";
      try {
        const snapshot = extractPageSnapshot(msg.maxElements || 115);
        sendResponse({ ok: true, snapshot });
      } catch (err) {
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
      }
      return false;
    }
    if (msg.type === "CONTENT_EXECUTE_ACTION") {
      executeAction(msg.action, msg.safeMode !== false, msg.lang)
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
