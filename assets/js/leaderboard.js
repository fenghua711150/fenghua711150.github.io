/* =========================================================
   排行榜：Supabase 云端 + 本地记录 + 离线待同步
   - 未配置 Supabase 时自动退化为“仅本机”
   - 本地记录始终保存；联网后自动同步待上传成绩
   ========================================================= */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const CONFIG = window.LEADERBOARD_CONFIG || {};
  const BASE = String(CONFIG.supabaseUrl || "").replace(/\/+$/, "");
  const KEY = String(CONFIG.supabaseAnonKey || "");
  const TABLE = String(CONFIG.table || "scores");
  const LIMIT = Math.min(50, Math.max(5, Number(CONFIG.limit) || 20));
  const SECRET_KEY = KEY.startsWith("sb_secret_");
  const CLOUD = Boolean(BASE && KEY && !SECRET_KEY);

  if (SECRET_KEY) {
    console.warn("[leaderboard] 检测到 sb_secret_ key，已禁用云端；前端只能使用 publishable 或 legacy anon key。");
  }

  const LS_LOCAL = "neon-pinball-scores-v1";
  const LS_PENDING = "neon-pinball-pending-v1";
  const LS_CLOUD = "neon-pinball-cloud-v1";
  const LS_NAME = "neon-pinball-name-v1";

  const sheet = $("boardSheet");
  const list = $("boardList");
  const statusEl = $("boardStatus");
  const nameInput = $("boardName");
  const tabGlobal = $("tabGlobal");
  const tabLocal = $("tabLocal");
  const playerSheet = $("playerSheet");
  const playerInput = $("playerInput");
  const playerError = $("playerError");
  const playerName = $("playerName");
  const playerAvatar = $("playerAvatar");
  const playerBigAvatar = $("playerBigAvatar");

  let activeTab = "global";
  let isOpen = false;
  let pausedGame = false;
  let playerOpen = false;
  let playerPaused = false;
  let playerTrigger = null;
  let playerHideTimer = 0;
  let fallbackName = "";
  let cloudRows = [];
  let cloudState = "idle"; // idle | loading | online | offline | error | unconfigured
  let cloudAt = 0;
  let syncing = false;
  let trigger = null;
  let hideTimer = 0;

  /* ---------------- 存储 ---------------- */
  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* 隐私模式或配额满时忽略 */
    }
  }

  function cleanName(value) {
    const name = String(value || "")
      .replace(/[\u0000-\u001f<>]/g, "")
      .trim()
      .slice(0, 16);
    return name || "PLAYER";
  }

  function getName() {
    let name = "";
    try {
      name = localStorage.getItem(LS_NAME) || "";
    } catch {
      name = "";
    }
    if (!name) name = fallbackName;
    if (!name) {
      name = "PLAYER-" + Math.floor(1000 + Math.random() * 9000);
      try {
        localStorage.setItem(LS_NAME, name);
      } catch {
        /* 忽略 */
      }
    }
    fallbackName = name;
    return cleanName(name);
  }

  function setName(value) {
    const name = cleanName(value);
    fallbackName = name;
    try {
      localStorage.setItem(LS_NAME, name);
    } catch {
      /* 忽略 */
    }
    return name;
  }

  function firstChar(name) {
    return Array.from(String(name || "P"))[0] || "P";
  }

  function updateNameDisplays() {
    const name = getName();
    if (playerName) playerName.textContent = name;
    if (playerAvatar) playerAvatar.textContent = firstChar(name).toUpperCase();
    if (playerBigAvatar) playerBigAvatar.textContent = firstChar(name).toUpperCase();
    if (nameInput && document.activeElement !== nameInput) nameInput.value = name;
  }

  function updatePlayerPreview() {
    if (!playerBigAvatar) return;
    playerBigAvatar.textContent = firstChar(playerInput ? playerInput.value : getName()).toUpperCase();
  }

  function openPlayer(trigger) {
    if (!playerSheet || playerOpen) return;
    playerOpen = true;
    playerTrigger = trigger || document.activeElement;
    playerPaused = Boolean(window.__neon && window.__neon.pauseForModal && window.__neon.pauseForModal());
    playerInput.value = getName();
    playerError.textContent = "";
    window.clearTimeout(playerHideTimer);
    playerSheet.hidden = false;
    window.requestAnimationFrame(() => playerSheet.classList.add("is-open"));
    updatePlayerPreview();
    playerInput.focus();
    playerInput.select();
  }

  function closePlayer() {
    if (!playerOpen) return;
    playerOpen = false;
    playerSheet.classList.remove("is-open");
    window.clearTimeout(playerHideTimer);
    playerHideTimer = window.setTimeout(() => {
      playerSheet.hidden = true;
    }, 260);
    if (playerPaused && window.__neon && window.__neon.resumeFromModal) {
      window.__neon.resumeFromModal(true);
    }
    playerPaused = false;
    if (playerTrigger && document.contains(playerTrigger)) playerTrigger.focus();
    if (isOpen) render();
  }

  function savePlayer() {
    const raw = String(playerInput.value || "")
      .replace(/[\u0000-\u001f<>]/g, "")
      .trim();
    if (!raw) {
      playerError.textContent = "游玩名不能为空";
      playerInput.focus();
      return;
    }
    if (Array.from(raw).length > 16) {
      playerError.textContent = "最多 16 个字符";
      playerInput.focus();
      return;
    }
    setName(raw);
    updateNameDisplays();
    if (isOpen) render();
    closePlayer();
  }

  function randomPlayerName() {
    const prefixes = ["NEON", "GHOST", "VECTOR", "NOVA", "BYTE", "ECHO", "KIRA", "ZERO"];
    const name = prefixes[Math.floor(Math.random() * prefixes.length)] + "-" +
      String(Math.floor(10 + Math.random() * 90));
    playerInput.value = name;
    playerError.textContent = "";
    updatePlayerPreview();
    playerInput.focus();
  }

  function getLocal() {
    const rows = read(LS_LOCAL, []);
    return Array.isArray(rows) ? rows : [];
  }

  function saveLocal(rows) {
    write(LS_LOCAL, rows.slice(0, 50));
  }

  function addLocal(name, score) {
    const rows = getLocal();
    rows.push({ name: cleanName(name), score: Math.floor(score), at: Date.now() });
    rows.sort((a, b) => b.score - a.score || a.at - b.at);
    saveLocal(rows);
  }

  function getPending() {
    const rows = read(LS_PENDING, []);
    return Array.isArray(rows) ? rows : [];
  }

  function savePending(rows) {
    write(LS_PENDING, rows.slice(0, 30));
  }

  function queuePending(entry) {
    const rows = getPending();
    rows.push({ name: cleanName(entry.name), score: Math.floor(entry.score), at: entry.at || Date.now() });
    savePending(rows);
  }

  function loadCloudCache() {
    const cache = read(LS_CLOUD, null);
    if (cache && Array.isArray(cache.rows)) {
      cloudRows = normalizeRows(cache.rows);
      cloudAt = Number(cache.at) || 0;
    }
  }

  function saveCloudCache() {
    write(LS_CLOUD, { rows: cloudRows, at: Date.now() });
    cloudAt = Date.now();
  }

  function normalizeRows(rows) {
    return rows
      .map((row) => ({
        name: cleanName(row.name),
        score: Math.max(0, Math.floor(Number(row.score) || 0)),
        at: row.created_at ? Date.parse(row.created_at) : Number(row.at) || 0,
      }))
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score || a.at - b.at)
      .slice(0, LIMIT);
  }

  /* ---------------- 云端请求 ---------------- */
  function headers(extra = {}) {
    const h = { apikey: KEY, ...extra };
    // 新版 sb_publishable_ key 不是 JWT，只放 apikey 头；
    // 旧版 anon JWT（eyJ…）同时放 Authorization，兼容两种项目。
    if (!KEY.startsWith("sb_publishable_") && !SECRET_KEY) {
      h.Authorization = "Bearer " + KEY;
    }
    return h;
  }

  async function fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      window.clearTimeout(timer);
    }
  }

  async function fetchCloud() {
    const query = `?select=name,score,created_at&order=score.desc,created_at.asc&limit=${LIMIT}`;
    const res = await fetchWithTimeout(`${BASE}/rest/v1/${TABLE}${query}`, {
      headers: headers(),
      cache: "no-store",
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error("bad response");
    return normalizeRows(rows);
  }

  async function submitScore(name, score) {
    const res = await fetchWithTimeout(`${BASE}/rest/v1/${TABLE}`, {
      method: "POST",
      headers: headers({
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      }),
      body: JSON.stringify([{ name: cleanName(name), score: Math.floor(score) }]),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
  }

  async function refreshCloud() {
    if (!CLOUD) {
      cloudState = "unconfigured";
      render();
      return;
    }
    if (!navigator.onLine) {
      cloudState = "offline";
      render();
      return;
    }

    cloudState = "loading";
    render();
    try {
      cloudRows = await fetchCloud();
      cloudState = "online";
      saveCloudCache();
    } catch {
      cloudState = cloudRows.length ? "error" : "error";
    }
    render();
  }

  async function syncPending() {
    if (!CLOUD || !navigator.onLine || syncing) return;
    syncing = true;
    try {
      let pending = getPending();
      while (pending.length) {
        const entry = pending[0];
        try {
          await submitScore(entry.name, entry.score);
          pending = pending.slice(1);
          savePending(pending);
        } catch {
          break;
        }
      }
      if (isOpen && activeTab === "global") render();
    } finally {
      syncing = false;
    }
  }

  /* ---------------- 记录成绩 ---------------- */
  function record(score) {
    const value = Math.floor(Number(score));
    if (!Number.isFinite(value) || value <= 0) return;

    const name = getName();
    addLocal(name, value);

    if (CLOUD) {
      if (navigator.onLine) {
        submitScore(name, value)
          .then(() => {
            if (isOpen && activeTab === "global") refreshCloud();
          })
          .catch(() => queuePending({ name, score: value }));
      } else {
        queuePending({ name, score: value });
      }
    }

    if (isOpen) render();
  }

  /* ---------------- 渲染 ---------------- */
  function setStatus(text, tone) {
    statusEl.textContent = text;
    statusEl.className = "board__status" + (tone ? " board__status--" + tone : "");
  }

  function rowDate(value) {
    if (!value) return "--";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "--";
    return String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function renderRows(rows, emptyText) {
    list.replaceChildren();
    if (!rows.length) {
      const li = document.createElement("li");
      li.className = "board__empty";
      li.textContent = emptyText;
      list.appendChild(li);
      return;
    }

    rows.slice(0, LIMIT).forEach((row, index) => {
      const isYou = cleanName(row.name) === getName();
      const li = document.createElement("li");
      li.className =
        "board__row" +
        (index < 3 ? " board__row--top" + (index + 1) : "") +
        (isYou ? " is-you" : "");

      const rank = document.createElement("span");
      rank.className = "board__rank";
      rank.textContent = String(index + 1).padStart(2, "0");

      const name = document.createElement("span");
      name.className = "board__name";
      const nameText = document.createElement("span");
      nameText.className = "board__name-text";
      nameText.textContent = row.name;
      name.appendChild(nameText);
      if (isYou) {
        const you = document.createElement("span");
        you.className = "board__you";
        you.textContent = "YOU";
        name.appendChild(you);
      }

      const score = document.createElement("span");
      score.className = "board__score";
      score.textContent = String(row.score);

      const date = document.createElement("span");
      date.className = "board__date";
      date.textContent = rowDate(row.at);

      li.append(rank, name, score, date);
      list.appendChild(li);
    });
  }

  function render() {
    if (!sheet || !list) return;

    const localRows = getLocal().sort((a, b) => b.score - a.score || a.at - b.at);
    const globalActive = activeTab === "global";

    tabGlobal.classList.toggle("is-active", globalActive);
    tabLocal.classList.toggle("is-active", !globalActive);
    tabGlobal.setAttribute("aria-selected", String(globalActive));
    tabLocal.setAttribute("aria-selected", String(!globalActive));

    if (!globalActive) {
      setStatus(`本机记录 · 共 ${localRows.length} 条${CLOUD ? " · 联网后自动同步" : ""}`, "");
      renderRows(localRows, "还没有本机记录，先打一局吧。");
      return;
    }

    if (!CLOUD) {
      cloudState = "unconfigured";
      setStatus("云端排行榜未配置 · 当前仅记录本机成绩", "warn");
      renderRows([], "配置 Supabase 后，这里会显示所有玩家的排行。");
      return;
    }

    if (cloudState === "loading") {
      setStatus("正在连接云端排行榜…", "");
      renderRows(cloudRows, "正在读取…");
      return;
    }

    if (cloudState === "offline") {
      setStatus(cloudAt ? "离线模式 · 显示上次缓存的排行榜" : "离线模式 · 暂无缓存", "warn");
      renderRows(cloudRows, "离线且没有缓存，先看本机记录吧。");
      return;
    }

    if (cloudState === "error") {
      setStatus(cloudAt ? "云端连接失败 · 显示上次缓存" : "云端连接失败，请稍后重试", "error");
      renderRows(cloudRows, "暂时拿不到云端数据。");
      return;
    }

    setStatus(`云端排行榜 · 前 ${cloudRows.length} 名`, "ok");
    renderRows(cloudRows, "云端还没有记录，成为第一个上榜的人吧。");
  }

  /* ---------------- 打开 / 关闭 ---------------- */
  function openBoard(tab = "global") {
    if (!sheet || isOpen) return;
    isOpen = true;
    trigger = document.activeElement;
    pausedGame = Boolean(window.__neon && window.__neon.pauseForModal && window.__neon.pauseForModal());
    activeTab = tab;
    nameInput.value = getName();
    window.clearTimeout(hideTimer);

    sheet.hidden = false;
    window.requestAnimationFrame(() => sheet.classList.add("is-open"));
    activeTab === "global" && CLOUD ? refreshCloud() : render();
    if (activeTab === "local") render();

    const closeBtn = $("boardClose");
    if (closeBtn) closeBtn.focus();
  }

  function closeBoard() {
    if (!sheet || !isOpen) return;
    isOpen = false;
    sheet.classList.remove("is-open");
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      sheet.hidden = true;
    }, 260);
    if (pausedGame && window.__neon && window.__neon.resumeFromModal) {
      window.__neon.resumeFromModal(true);
    }
    pausedGame = false;
    if (trigger && document.contains(trigger)) trigger.focus();
  }

  /* ---------------- 事件 ---------------- */
  function bindTriggers() {
    ["boardBtn", "boardLink", "boardOverBtn"].forEach((id) => {
      const el = $(id);
      if (el) {
        el.addEventListener("click", () => openBoard("global"));
      }
    });

    ["playerBtn", "playerEditBtn"].forEach((id) => {
      const el = $(id);
      if (el) {
        el.addEventListener("click", () => openPlayer(el));
      }
    });

    const playerClose = $("playerClose");
    if (playerClose) playerClose.addEventListener("click", closePlayer);

    const playerSave = $("playerSave");
    if (playerSave) playerSave.addEventListener("click", savePlayer);

    const playerRandom = $("playerRandom");
    if (playerRandom) playerRandom.addEventListener("click", randomPlayerName);

    if (playerInput) {
      playerInput.addEventListener("input", () => {
        playerError.textContent = "";
        updatePlayerPreview();
      });
      playerInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          savePlayer();
        }
      });
    }

    if (playerSheet) {
      playerSheet.addEventListener("click", (event) => {
        if (event.target === playerSheet) closePlayer();
      });
    }

    const close = $("boardClose");
    if (close) close.addEventListener("click", closeBoard);

    if (sheet) {
      sheet.addEventListener("click", (event) => {
        if (event.target === sheet) closeBoard();
      });
    }

    if (tabGlobal) {
      tabGlobal.addEventListener("click", () => {
        activeTab = "global";
        render();
        if (CLOUD && navigator.onLine && cloudState !== "loading") refreshCloud();
      });
    }
    if (tabLocal) {
      tabLocal.addEventListener("click", () => {
        activeTab = "local";
        render();
      });
    }

    const refresh = $("boardRefresh");
    if (refresh) {
      refresh.addEventListener("click", () => {
        if (activeTab === "global") refreshCloud();
        else render();
      });
    }

    if (nameInput) {
      nameInput.addEventListener("change", () => {
        nameInput.value = setName(nameInput.value);
        updateNameDisplays();
        if (isOpen) render();
      });
    }

    // 焦点锁定
    function trapFocus(container) {
      if (!container) return;
      container.addEventListener("keydown", (event) => {
        if (event.key !== "Tab") return;
        const items = Array.prototype.slice
          .call(container.querySelectorAll("button, [href], input"))
          .filter((el) => !el.disabled && el.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      });
    }
    trapFocus(sheet);
    trapFocus(playerSheet);

    // 捕获阶段处理 Esc，避免同时触发游戏暂停
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        if (playerOpen) {
          event.preventDefault();
          event.stopPropagation();
          closePlayer();
          return;
        }
        if (isOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeBoard();
        }
      },
      true
    );

    window.addEventListener("online", () => {
      syncPending();
      if (isOpen && activeTab === "global") refreshCloud();
    });

    window.addEventListener("offline", () => {
      if (isOpen && activeTab === "global") {
        cloudState = "offline";
        render();
      }
    });
  }

  /* ---------------- 初始化 ---------------- */
  loadCloudCache();
  bindTriggers();
  updateNameDisplays();

  window.Leaderboard = {
    open: openBoard,
    openPlayer,
    close: closeBoard,
    record,
    refresh: () => (activeTab === "global" ? refreshCloud() : render()),
    isOpen: () => isOpen || playerOpen,
  };

  // 启动后尝试同步上次离线留下的成绩
  window.addEventListener("load", () => {
    window.setTimeout(syncPending, 1500);
  });
})();
