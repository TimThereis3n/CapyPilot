const btn = document.getElementById("grantBtn");
const statusEl = document.getElementById("status");

async function requestMic() {
  statusEl.className = "status";
  statusEl.textContent = "请在浏览器上方弹出的提示框中点击「允许」…";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    statusEl.textContent = "✅ 授权成功！正在关闭本页，请回到侧边栏使用语音…";
    setTimeout(() => window.close(), 1100);
  } catch (err) {
    statusEl.className = "status err";
    statusEl.textContent = `授权失败：${(err && err.message) || "被拒绝"}。请点击地址栏左侧图标允许麦克风后重试。`;
  }
}

btn.addEventListener("click", requestMic);
// Trigger automatically on page open for 1-step UX
requestMic();
