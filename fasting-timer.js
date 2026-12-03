const KEY = "dashboard:fasting-timer:v1";
const HOUR = 3600000;
const DAY = 24 * HOUR;
const PLANS = [12, 14, 16, 18, 20, 21];
const empty = () => ({ plan: 14, active: null, records: [], metrics: {} });
const formatDate = new Intl.DateTimeFormat("zh-HK", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const localDay = (d = new Date()) => [
  d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")
].join("-");
const localTime = (d = new Date()) => localDay(d) + "T" +
  [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
const hms = seconds => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  .map(n => String(n).padStart(2, "0")).join(":");
const duration = ms => {
  const minutes = Math.floor(ms / 60000);
  return minutes < 1 ? "少於 1 分鐘" : [
    minutes >= 60 ? Math.floor(minutes / 60) + " 小時" : "",
    minutes % 60 ? minutes % 60 + " 分鐘" : ""
  ].filter(Boolean).join(" ");
};

export function initFastingTimer(root, signal) {
  const $ = id => root.querySelector("#ft-" + id);
  const listen = (target, name, handler) => target.addEventListener(name, handler, { signal });
  let state = empty();
  let day = "";
  let storageError = "";
  let shownPhase = "";
  let editing = null;

  function read() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) {
        state = empty();
      } else {
        const parsed = JSON.parse(raw);
        if (!parsed || !PLANS.includes(parsed.plan) || !Array.isArray(parsed.records) ||
            !parsed.metrics || typeof parsed.metrics !== "object" || Array.isArray(parsed.metrics) ||
            !(parsed.active === null || (Number.isFinite(parsed.active?.start) && PLANS.includes(parsed.active?.plan))) ||
            parsed.records.some(r => !Number.isFinite(r?.start) || !Number.isFinite(r?.end) ||
              r.end < r.start || !PLANS.includes(r.plan))) throw new Error("invalid store");
        state = parsed;
      }
      storageError = "";
    } catch {
      storageError = "未能讀取本機紀錄。請檢查瀏覽器儲存設定；現有資料未被覆寫。";
    }
  }
  function status(message) { $("feedback").textContent = message; }
  function change(update, message) {
    read();
    if (storageError) { status(storageError); return false; }
    const next = update(state);
    if (!next) { render(); status("紀錄已變更，請再試一次。"); return false; }
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      render();
      status("未能儲存，已保留原有紀錄。請檢查手機剩餘空間同瀏覽器儲存設定。");
      return false;
    }
    state = next;
    render();
    status(message);
    return true;
  }
  function tick() {
    const now = Date.now(), active = state.active;
    const goalHours = active?.plan ?? state.plan;
    const goal = (active?.start ?? now) + goalHours * HOUR;
    const reached = Boolean(active && now >= goal);
    const seconds = active ? Math.max(0, Math.ceil((reached ? now - active.start : goal - now) / 1000)) : goalHours * 3600;
    const phase = reached ? "已到目標 · 已斷食" : active ? "距離目標" : "目標斷食時間";
    if (phase !== shownPhase) { $("phase").textContent = phase; shownPhase = phase; }
    $("time").textContent = hms(seconds);
    $("progress").value = active ? Math.max(0, Math.min(100, (now - active.start) / (goalHours * HOUR) * 100)) : 0;
    $("window").textContent = active
      ? "開始 " + formatDate.format(active.start) + "　·　目標 " + formatDate.format(goal)
      : goalHours + " 小時斷食 / " + (24 - goalHours) + " 小時進食時段";
    if (day !== localDay()) renderMetrics();
  }
  function renderWeightChart(readings) {
    const canvas = $("weight-chart");
    const entries = readings.filter(([, m]) => Number.isFinite(m.weight)).reverse();
    canvas.hidden = entries.length < 2;
    canvas.replaceChildren();
    if (canvas.hidden) return;
    const low = Math.min(...entries.map(([, m]) => m.weight));
    const high = Math.max(...entries.map(([, m]) => m.weight));
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    line.setAttribute("points", entries.map(([, m], i) => {
      const y = high === low ? 41 : 68 - (m.weight - low) / (high - low) * 54;
      return (12 + i * 216 / (entries.length - 1)) + "," + y;
    }).join(" "));
    const summary = entries.map(([date, m]) => date.slice(5) + " " + m.weight + " kg").join("，");
    canvas.setAttribute("aria-label", "近七日體重：" + summary);
    $("weight-range").textContent = entries[0][1].weight + " → " + entries.at(-1)[1].weight + " kg";
    canvas.append(line);
  }
  function renderMetrics() {
    day = localDay();
    $("metrics-day").textContent = day;
    const metrics = state.metrics[day] || {};
    for (const field of ["weight", "water", "steps"]) $(field).value = metrics[field] ?? "";
    const keys = new Set(Array.from({ length: 7 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - i); return localDay(d);
    }));
    const readings = Object.entries(state.metrics).filter(([date]) => keys.has(date)).sort(([a], [b]) => b.localeCompare(a));
    const avg = field => {
      const values = readings.map(([, m]) => m[field]).filter(Number.isFinite);
      return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length).toLocaleString("zh-HK") : null;
    };
    $("weight-range").textContent = "";
    renderWeightChart(readings);
    const weights = readings.map(([, m]) => m.weight).filter(Number.isFinite);
    const water = avg("water"), steps = avg("steps");
    $("metrics-week").textContent = [
      weights.length ? "最近體重 " + weights[0] + " kg" : "",
      water !== null ? "平均飲水 " + water + " mL" : "",
      steps !== null ? "平均步數 " + steps + " 步" : ""
    ].filter(Boolean).join(" · ") || "近七日暫無健康紀錄。";
  }
  function render() {
    $("plan").value = state.plan;
    $("plan").disabled = !!state.active;
    $("start").hidden = !!state.active;
    $("start-time-label").hidden = !!state.active;
    $("edit").hidden = !state.active;
    $("end").hidden = !state.active;
    $("discard").hidden = !state.active;
    const now = Date.now();
    const recent = state.records.filter(r => r.end > now - 7 * DAY && r.end <= now);
    $("total").textContent = recent.length + " 次";
    $("average").textContent = recent.length
      ? duration(recent.reduce((sum, r) => sum + r.end - r.start, 0) / recent.length) : "—";
    $("records").replaceChildren(...state.records.slice().sort((a, b) => b.end - a.end).map(r => {
      const row = document.createElement("li");
      const text = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = duration(r.end - r.start) + " · " + r.plan + ":" + (24 - r.plan);
      const dates = document.createElement("small");
      dates.textContent = formatDate.format(r.start) + " → " + formatDate.format(r.end);
      text.append(title, dates);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-secondary";
      remove.textContent = "刪除";
      remove.setAttribute("aria-label", "刪除 " + dates.textContent + " 的紀錄");
      remove.dataset.remove = String(r.end);
      remove.dataset.started = String(r.start);
      row.append(text, remove);
      return row;
    }));
    $("empty").hidden = !!state.records.length;
    renderMetrics();
    tick();
  }
  function startTimestamp(value) {
    if (!value) return Date.now();
    const timestamp = new Date(value).getTime(), now = Date.now();
    if (!Number.isFinite(timestamp) || timestamp > now || now - timestamp > 7 * DAY) {
      status("請選擇過去七日內、唔遲過而家嘅開始時間。");
      return null;
    }
    return timestamp;
  }
  listen($("plan"), "change", () => {
    const plan = Number($("plan").value);
    if (PLANS.includes(plan)) change(current => current.active ? null : { ...current, plan }, "已儲存斷食計劃。");
  });
  listen($("start"), "click", () => {
    const start = startTimestamp($("start-time").value);
    if (start === null) return;
    if (change(current => current.active ? null : { ...current, active: { start, plan: current.plan } }, "已開始計時。")) {
      $("start-time").value = "";
      $("end").focus();
    }
  });
  listen($("edit"), "click", () => {
    editing = state.active;
    $("edit-time").value = localTime(new Date(editing.start));
    $("edit-error").textContent = "";
    $("edit-dialog").showModal();
  });
  listen($("edit-cancel"), "click", () => $("edit-dialog").close());
  listen($("edit-form"), "submit", event => {
    event.preventDefault();
    const start = startTimestamp($("edit-time").value);
    if (start === null) { $("edit-error").textContent = $("feedback").textContent; return; }
    if (change(current => current.active && editing && current.active.start === editing.start
      ? { ...current, active: { ...current.active, start } } : null, "已修正開始時間。")) $("edit-dialog").close();
    else $("edit-error").textContent = $("feedback").textContent;
  });
  listen($("end"), "click", () => {
    const active = state.active;
    if (!active) return;
    const end = Date.now();
    if (end < active.start) { status("裝置時間早過開始時間，請先修正開始時間。"); return; }
    if (change(current => current.active?.start === active.start ? {
      ...current, active: null, records: [{ ...active, end }, ...current.records]
    } : null, "已結束並儲存本機紀錄。")) $("start").focus();
  });
  listen($("discard"), "click", () => {
    const active = state.active;
    if (active && window.confirm("取消今次計時？今次唔會加入紀錄。") &&
        change(current => current.active?.start === active.start ? { ...current, active: null } : null, "已取消今次計時。")) $("start").focus();
  });
  listen($("records"), "click", e => {
    const button = e.target.closest("[data-remove]");
    if (!button || !window.confirm("刪除呢筆斷食紀錄？")) return;
    if (change(current => ({ ...current, records: current.records.filter(r =>
      r.end !== Number(button.dataset.remove) || r.start !== Number(button.dataset.started)) }), "已刪除紀錄。")) $("history-title").focus();
  });
  listen($("metrics-form"), "submit", e => {
    e.preventDefault();
    const metrics = {};
    for (const field of ["weight", "water", "steps"]) {
      if ($(field).value !== "") metrics[field] = $(field).valueAsNumber;
    }
    const date = day;
    change(current => {
      const days = { ...current.metrics };
      if (Object.keys(metrics).length) days[date] = metrics;
      else delete days[date];
      return { ...current, metrics: days };
    }, "已更新 " + date + " 嘅本機健康紀錄。");
  });
  listen($("reset"), "click", () => {
    if (!window.confirm("清除呢部裝置嘅所有斷食同健康紀錄？此操作無法復原。")) return;
    try {
      localStorage.removeItem(KEY);
      state = empty();
      storageError = "";
      render();
      status("已清除呢部裝置嘅斷食同健康紀錄。");
    } catch { status("瀏覽器未能清除紀錄。"); }
  });
  listen(window, "storage", event => {
    if (event.key === KEY || event.key === null) { read(); render(); status(storageError); }
  });
  listen(document, "visibilitychange", () => {
    if (!document.hidden && !root.hidden && !root.classList.contains("d2-route-hidden")) tick();
  });
  const timer = setInterval(() => {
    if (!document.hidden && !root.hidden && !root.classList.contains("d2-route-hidden")) tick();
  }, 1000);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  read();
  render();
  status(storageError);
}
