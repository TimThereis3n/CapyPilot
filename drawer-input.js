(() => {
  const input = document.getElementById("drawerInput");
  const sendBtn = document.getElementById("drawerSend");
  if (!input || !sendBtn) return;

  function postToParent(payload) {
    try {
      window.parent.postMessage(payload, "*");
    } catch (_) {}
  }

  function submit() {
    const text = (input.value || "").trim();
    if (!text) return;
    input.value = "";
    postToParent({ type: "CAPYPILOT_DRAWER_SUBMIT", text });
  }

  sendBtn.addEventListener("click", submit);

  input.addEventListener("keydown", (ev) => {
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === "Enter") {
      ev.preventDefault();
      submit();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      postToParent({ type: "CAPYPILOT_DRAWER_CLOSE" });
    }
  });

  window.addEventListener("message", (ev) => {
    if (ev.source !== window.parent) return;
    const data = ev.data;
    if (!data || typeof data !== "object") return;

    if (data.type === "CAPYPILOT_DRAWER_CONFIG") {
      const isEn = Boolean(data.isEn);
      input.placeholder = isEn ? "Type a command…" : "输入指令…";
      sendBtn.textContent = isEn ? "Send" : "发送";
      document.documentElement.lang = isEn ? "en" : "zh-CN";
    } else if (data.type === "CAPYPILOT_DRAWER_FOCUS") {
      try {
        window.focus();
        input.focus();
      } catch (_) {}
    } else if (data.type === "CAPYPILOT_DRAWER_BLUR") {
      try {
        input.blur();
      } catch (_) {}
    } else if (data.type === "CAPYPILOT_DRAWER_CLEAR") {
      input.value = "";
    }
  });

  postToParent({ type: "CAPYPILOT_DRAWER_READY" });
})();
