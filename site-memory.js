// site-memory.js - Per-domain learned path memory & Custom Quick Tasks store for CapyPilot

export const DEFAULT_QUICK_TASKS = [
  {
    id: "preset-bili-fav",
    title: "B站收藏夹看最新视频",
    prompt: "进入我的收藏夹，点开最新收藏的第一个视频开始播放",
    startUrl: "https://www.bilibili.com"
  },
  {
    id: "preset-yt-wl",
    title: "YouTube 稍后观看",
    prompt: "进入收藏的播放列表或稍后观看，播放第一个视频",
    startUrl: "https://www.youtube.com"
  },
  {
    id: "preset-current-entry",
    title: "当前网页找主要入口",
    prompt: "在当前网页里帮我找到收藏夹、个人中心或主要栏目入口并点进去",
    startUrl: ""
  }
];

export function normalizeHostname(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, "").toLowerCase();
  } catch (_) {
    return "";
  }
}

export function createChromeStorageAdapter() {
  return {
    async get(key) {
      const res = await chrome.storage.local.get(key);
      return res[key];
    },
    async set(key, value) {
      await chrome.storage.local.set({ [key]: value });
    }
  };
}

export class SiteMemoryStore {
  constructor(storage = null) {
    this.storage = storage || createChromeStorageAdapter();
    this.MEMORY_KEY = "capyPilotSiteMemory_v1";
    this.TASKS_KEY = "capyPilotQuickTasks_v1";
    // Legacy v0.x storage keys for seamless one-time migration
    this.LEGACY_MEMORY_KEY = "skydiveSiteMemory_v1";
    this.LEGACY_TASKS_KEY = "skydiveQuickTasks_v1";
  }

  async getAllMemories() {
    const data = await this.storage.get(this.MEMORY_KEY);
    if (data && typeof data === "object") return data;
    const legacy = await this.storage.get(this.LEGACY_MEMORY_KEY);
    if (legacy && typeof legacy === "object" && Object.keys(legacy).length > 0) {
      await this.storage.set(this.MEMORY_KEY, legacy);
      return legacy;
    }
    return {};
  }

  async getHintsForUrl(url) {
    const host = normalizeHostname(url);
    if (!host) return [];
    const all = await this.getAllMemories();
    const list = [];

    // Match exact host plus parent domain (e.g., portal.example.edu also sees example.edu tips)
    if (Array.isArray(all[host])) {
      list.push(...all[host]);
    }
    const parts = host.split(".");
    if (parts.length >= 3) {
      const parent = parts.slice(-3).join(".");
      if (parent !== host && Array.isArray(all[parent])) {
        list.push(...all[parent]);
      }
    }
    return list.slice(0, 6);
  }

  async recordSuccessfulRun({ startUrl, finalUrl, goal, steps }) {
    const host = normalizeHostname(startUrl) || normalizeHostname(finalUrl);
    if (!host || !Array.isArray(steps) || steps.length === 0) return null;

    const cleanGoal = String(goal || "").replace(/\s+/g, " ").trim().slice(0, 48);
    if (!cleanGoal) return null;

    const compactPath = steps
      .slice(0, 5)
      .map((s) => `${s.type}(${s.target || s.value || ""})`)
      .join(" → ");

    const entry = {
      goal: cleanGoal,
      path: compactPath,
      finalUrl: (finalUrl || "").slice(0, 120),
      updatedAt: Date.now()
    };

    const all = await this.getAllMemories();
    const current = Array.isArray(all[host]) ? all[host] : [];
    const filtered = current.filter((item) => item.goal !== entry.goal);
    filtered.unshift(entry);
    all[host] = filtered.slice(0, 6);

    // Keep at most 30 domains (evict oldest updated)
    const hosts = Object.keys(all);
    if (hosts.length > 30) {
      hosts.sort((a, b) => ((all[b]?.[0]?.updatedAt || 0) - (all[a]?.[0]?.updatedAt || 0)));
      for (const oldHost of hosts.slice(30)) {
        delete all[oldHost];
      }
    }

    await this.storage.set(this.MEMORY_KEY, all);
    return { host, entry };
  }

  async deleteHostMemory(host) {
    const all = await this.getAllMemories();
    delete all[host];
    await this.storage.set(this.MEMORY_KEY, all);
  }

  async clearAllMemories() {
    await this.storage.set(this.MEMORY_KEY, {});
  }

  // --- Custom Quick Tasks ---
  async getQuickTasks() {
    const saved = await this.storage.get(this.TASKS_KEY);
    if (Array.isArray(saved) && saved.length > 0) {
      return saved;
    }
    const legacy = await this.storage.get(this.LEGACY_TASKS_KEY);
    if (Array.isArray(legacy) && legacy.length > 0) {
      await this.storage.set(this.TASKS_KEY, legacy);
      return legacy;
    }
    return DEFAULT_QUICK_TASKS.map((t) => ({ ...t }));
  }

  async saveQuickTasks(tasks) {
    await this.storage.set(this.TASKS_KEY, tasks);
    return tasks;
  }

  async addQuickTask({ title, prompt, startUrl = "" }) {
    const tasks = await this.getQuickTasks();
    const cleanPrompt = String(prompt || "").trim();
    if (!cleanPrompt) throw new Error("指令内容不能为空");
    const cleanTitle = String(title || "").trim() || cleanPrompt.slice(0, 18);
    const cleanUrl = String(startUrl || "").trim();

    const newTask = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      prompt: cleanPrompt,
      startUrl: /^https?:\/\//i.test(cleanUrl) ? cleanUrl : ""
    };
    tasks.unshift(newTask);
    await this.saveQuickTasks(tasks);
    return newTask;
  }

  async deleteQuickTask(id) {
    const tasks = await this.getQuickTasks();
    const next = tasks.filter((t) => t.id !== id);
    await this.saveQuickTasks(next);
    return next;
  }
}
