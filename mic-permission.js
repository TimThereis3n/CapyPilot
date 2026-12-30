const btn = document.getElementById("grantBtn");
const statusEl = document.getElementById("status");
const isZh = /^zh\b/i.test(navigator.language || "en");

if (!isZh) {
  document.documentElement.lang = "en";
  document.title = "CapyPilot Microphone Permission";
  const h1 = document.querySelector("h1");
  const p = document.querySelector("p");
  if (h1) h1.textContent = "Enable Microphone for CapyPilot";
  if (p) p.textContent = "Allow microphone access once here so CapyPilot Live Voice can listen continuously across tabs. This tab will close automatically.";
  if (btn) btn.textContent = "Allow Microphone";
}

async function requestMic() {
  statusEl.className = "status";
  statusEl.textContent = isZh
    ? "请在浏览器上方弹出的提示框中点击「允许」…"
    : "Please click Allow in the browser prompt above…";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    chrome.runtime.sendMessage({ type: "BG_MIC_PERM_GRANTED" }).catch(() => {});
    statusEl.textContent = isZh
      ? "授权成功！正在自动启动灵动岛实时语音…"
      : "Authorized! Starting CapyPilot Live Voice…";
    setTimeout(() => window.close(), 900);
  } catch (err) {
    statusEl.className = "status err";
    statusEl.textContent = isZh
      ? `授权失败：${(err && err.message) || "被拒绝"}。请点击地址栏左侧图标允许麦克风后重试。`
      : `Permission failed: ${(err && err.message) || "denied"}. Click the icon next to the address bar to allow microphone access and retry.`;
  }
}

btn.addEventListener("click", requestMic);
// Trigger automatically on page open for 1-step UX
requestMic();
