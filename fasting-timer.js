const KEY = "dashboard:fasting-timer:v1";
const ANIMATION_KEY = "dashboard:fasting-animation:v1";
const HOUR = 3600000;
const DAY = 24 * HOUR;
const PLANS = [16, 18, 20, 21, 23, 36, 48, 72, 96, 120];
const STORED_PLANS = [12, 14, ...PLANS];
const planLabel = hours => hours < 24 ? hours + ":" + (24 - hours) : hours + " 小時";
const DEFAULT_PLAN = 16;
const empty = () => ({ plan: DEFAULT_PLAN, active: null, records: [] });
const formatDate = new Intl.DateTimeFormat("zh-HK", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const formatRecordDate = new Intl.DateTimeFormat("zh-HK", {
  month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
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
  const hours = String(Math.floor(minutes / 60)).padStart(2, "0");
  const remainder = String(minutes % 60).padStart(2, "0");
  return hours + "小時" + remainder + "分鐘";
};

export function initFastingTimer(root, signal) {
  const $ = id => root.querySelector("#ft-" + id);
  const listen = (target, name, handler) => target.addEventListener(name, handler, { signal });
  let state = empty();
  let storageError = "";
  let shownPhase = "";
  let finishedProgress = null;
  let editing = null;
  let pendingRemoval = null;
  let pendingSession = null;
  let draftPlan = null;
  // Only a timer session can set the plan used for the next one.
  const selectedPlan = current => current.active?.plan ?? draftPlan ??
    current.records.find(record => !record.manual && PLANS.includes(record.plan))?.plan ?? DEFAULT_PLAN;
  let calendarMonth;
  let selectedDate = null;
  let renderedDay;

  function read() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) {
        state = empty();
      } else {
        const parsed = JSON.parse(raw);
        if (!parsed || !STORED_PLANS.includes(parsed.plan) || !Array.isArray(parsed.records) ||
            !(parsed.active === null || (Number.isFinite(parsed.active?.start) && STORED_PLANS.includes(parsed.active?.plan))) ||
            parsed.records.some(r => !Number.isFinite(r?.start) || !Number.isFinite(r?.end) ||
              r.end < r.start || !STORED_PLANS.includes(r.plan))) throw new Error("invalid store");
        state = parsed;
      }
      storageError = "";
    } catch {
      storageError = "未能讀取本機紀錄。請檢查瀏覽器儲存設定；現有資料未被覆寫。";
    }
  }
  function status(message) { $("feedback").textContent = message; }
  function showAnimation(value) {
    const mode = ["gohan", "yanjai", "naruto", "destiny"].includes(value) ? value : "goku";
    $("animation").value = mode;
    $("progress-track").dataset.character = mode;
    return mode;
  }
  function readAnimation() {
    try { showAnimation(localStorage.getItem(ANIMATION_KEY)); }
    catch { showAnimation("goku"); }
  }
  listen($("animation"), "change", event => {
    const mode = showAnimation(event.target.value);
    try { localStorage.setItem(ANIMATION_KEY, mode); }
    catch { status("已切換動畫，但瀏覽器未能記住選擇。"); }
  });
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
    const goalHours = selectedPlan(state);
    const goal = (active?.start ?? now) + goalHours * HOUR;
    const reached = Boolean(active && now >= goal);
    const elapsed = active ? Math.max(0, Math.floor((now - active.start) / 1000)) : 0;
    const remaining = active ? Math.max(0, Math.ceil((goal - now) / 1000)) : goalHours * 3600;
    const phase = reached ? "已達目標，計時仍在繼續" : active ? "" : finishedProgress !== null ? "今次計時已結束" : "尚未開始";
    if (phase !== shownPhase) { $("phase").textContent = phase; shownPhase = phase; }
    $("elapsed").textContent = hms(elapsed);
    $("time").textContent = hms(remaining);
    const progress = active ? Math.max(0, Math.min(1, (now - active.start) / (goalHours * HOUR))) : (finishedProgress ?? 0);
    $("progress").value = progress * 100;
    const track = $("progress-track");
    track.style.setProperty("--ft-progress-fraction", String(progress));
    const motion = reached || (!active && finishedProgress !== null)
      ? "tired" : active ? "firing" : "charging";
    if (track.dataset.motion !== motion) track.dataset.motion = motion;
    $("window").hidden = !active;
    $("idle-window").hidden = !!active;
    if (active) {
      $("window-start").textContent = "開始 " + formatDate.format(active.start);
      $("window-goal").textContent = "目標 " + formatDate.format(goal);
    } else {
      $("idle-window").textContent = goalHours < 24
        ? goalHours + " 小時斷食 / " + (24 - goalHours) + " 小時進食時段"
        : "目標 " + planLabel(goalHours);
    }
  }
  function render() {
    const picker = $("plan");
    const plan = selectedPlan(state);
    // A retired plan can still finish an existing session, but cannot be selected again.
    picker.querySelector("[data-ft-retired-plan]")?.remove();
    if (!PLANS.includes(plan)) {
      const current = document.createElement("option");
      current.dataset.ftRetiredPlan = "";
      current.value = String(plan);
      current.textContent = planLabel(plan) + "（進行中）";
      current.disabled = true;
      picker.prepend(current);
    }
    picker.value = String(plan);
    $("start").disabled = false;
    $("start").hidden = !!state.active;
    $("start-time-label").hidden = !!state.active;
    $("edit").hidden = !state.active;
    $("end").hidden = !state.active;
    $("discard").hidden = !state.active;
    renderCalendar();
    tick();
  }
  function setStatValue(node, value) {
    const units = Array.from(value).reduce((sum, ch) =>
      sum + (/[0-9]/.test(ch) ? .64 : ch === " " ? .34 : 1.04), .12);
    node.textContent = value;
    return units.toFixed(2);
  }
  function renderMonthStats(year, month) {
    const now = Date.now();
    const from = new Date(year, month, 1).getTime();
    const until = new Date(year, month + 1, 1).getTime();
    const recent = state.records.filter(r => r.end >= from && r.end < until && r.end <= now);
    const countUnits = setStatValue($("total"), recent.length + " 次");
    const average = $("average");
    let averageText = "—";
    if (recent.length) {
      const minutes = Math.floor(recent.reduce((sum, r) => sum + r.end - r.start, 0) / recent.length / 60000);
      const hoursText = String(Math.floor(minutes / 60)).padStart(2, "0");
      const minutesText = String(minutes % 60).padStart(2, "0");
      averageText = hoursText + "小時" + minutesText + "分鐘";
    }
    const averageUnits = setStatValue(average, averageText);
    const stats = average.closest(".ft-stats");
    stats.style.setProperty("--ft-count-units", countUnits);
    stats.style.setProperty("--ft-average-units", averageUnits);
  }
  function showDate(d, selectDay = false) {
    selectedDate = selectDay ? localDay(d) : null;
    calendarMonth = new Date(d.getFullYear(), d.getMonth(), 1, 12);
  }
  function recentStart(today) {
    return new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
  }
  function renderCalendar() {
    const now = new Date();
    renderedDay = localDay(now);
    if (!calendarMonth) showDate(now);
    const year = calendarMonth.getFullYear(), month = calendarMonth.getMonth();
    const monthLabel = year + " 年 " + (month + 1) + " 月";
    if ($("month").textContent !== monthLabel) $("month").textContent = monthLabel;
    const overviewLabel = year + "年" + (month + 1) + "月概覽";
    if ($("overview-title").textContent !== overviewLabel) $("overview-title").textContent = overviewLabel;
    renderMonthStats(year, month);
    $("next-month").disabled = localDay(calendarMonth).slice(0, 7) >= localDay().slice(0, 7);
    const byDate = new Map();
    for (const record of state.records) {
      const date = localDay(new Date(record.end));
      if (!byDate.has(date)) byDate.set(date, []);
      byDate.get(date).push(record);
    }
    const days = document.createDocumentFragment();
    for (let i = 0; i < calendarMonth.getDay(); i++) {
      const blank = document.createElement("span");
      blank.setAttribute("aria-hidden", "true");
      days.append(blank);
    }
    const today = renderedDay, maxDay = new Date(year, month + 1, 0, 12).getDate();
    for (let day = 1; day <= maxDay; day++) {
      const date = localDay(new Date(year, month, day, 12)), rows = byDate.get(date) || [];
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "ft-day";
      cell.dataset.day = date;
      cell.setAttribute("aria-pressed", String(date === selectedDate));
      cell.setAttribute("aria-label", date + "，" + (rows.length ? rows.length + " 筆斷食紀錄" : "沒有斷食紀錄"));
      if (date === today) cell.setAttribute("aria-current", "date");
      const number = document.createElement("span");
      number.textContent = day;
      cell.append(number);
      if (rows.length) {
        const marker = document.createElement("small");
        const hours = Math.floor((rows[0].end - rows[0].start) / HOUR);
        marker.textContent = rows.length === 1 ? (hours ? hours + "時" : "<1時") : rows.length + "筆";
        marker.setAttribute("aria-hidden", "true");
        cell.append(marker);
      }
      days.append(cell);
    }
    $("calendar").replaceChildren(days);
    const anchor = selectedDate ? new Date(selectedDate + "T12:00:00") : now;
    const fromDate = recentStart(anchor);
    const fromTime = fromDate.getTime();
    const untilTime = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + 1).getTime();
    const selectedRecords = state.records.filter(record =>
      record.end >= fromTime && record.end < untilTime && record.end <= now.getTime())
      .sort((a, b) => b.end - a.end);
    const dateTitle = localDay(fromDate) + " 至 " + localDay(anchor);
    if ($("date-title").textContent !== dateTitle) $("date-title").textContent = dateTitle;
    $("records").replaceChildren(...selectedRecords.map(r => {
      const row = document.createElement("li");
      const text = document.createElement("div");
      text.className = "ft-record-content";
      const title = document.createElement("strong");
      title.textContent = duration(r.end - r.start);
      const summary = document.createElement("div");
      summary.append(title);
      const dates = document.createElement("div");
      dates.className = "ft-record-times";
      const from = formatRecordDate.format(r.start), to = formatRecordDate.format(r.end);
      for (const value of ["開始", from, "結束", to]) {
        const item = document.createElement("small");
        item.textContent = value;
        dates.append(item);
      }
      text.append(summary, dates);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-secondary ft-record-delete";
      const svgNS = "http://www.w3.org/2000/svg";
      const icon = document.createElementNS(svgNS, "svg");
      const use = document.createElementNS(svgNS, "use");
      icon.setAttribute("class", "icon");
      icon.setAttribute("aria-hidden", "true");
      use.setAttribute("href", "#i-trash");
      icon.append(use);
      remove.append(icon);
      remove.setAttribute("aria-label", "刪除 " + from + " → " + to + " 的紀錄");
      remove.dataset.remove = String(r.end);
      remove.dataset.started = String(r.start);
      row.append(text, remove);
      return row;
    }));
    $("empty").hidden = !!selectedRecords.length;
  }
  function changeMonth(offset) {
    const d = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + offset, 1, 12);
    const month = localDay(d).slice(0, 7);
    if (month > localDay().slice(0, 7)) return;
    calendarMonth = d;
    renderCalendar();
  }
  listen($("prev-month"), "click", () => changeMonth(-1));
  listen($("next-month"), "click", () => changeMonth(1));
  listen($("calendar"), "click", event => {
    const button = event.target.closest("[data-day]");
    if (!button) return;
    selectedDate = button.dataset.day;
    renderCalendar();
    $("calendar").querySelector('[data-day="' + selectedDate + '"]')?.focus({ preventScroll: true });
  });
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
    if (!PLANS.includes(plan)) return;
    if (!state.active && !storageError) {
      draftPlan = plan;
      finishedProgress = null;
      render();
      status("");
      return;
    }
    const updated = change(current => current.active ? {
      ...current, plan,
      active: { ...current.active, plan }
    } : null, "");
    if (!updated) $("plan").value = selectedPlan(state);
  });
  listen($("start"), "click", () => {
    const start = startTimestamp($("start-time").value);
    if (start === null) return;
    if (change(current => {
      if (current.active) return null;
      const plan = selectedPlan(current);
      return { ...current, plan, active: { start, plan } };
    }, "已開始計時。")) {
      draftPlan = null;
      finishedProgress = null;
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
  function openSessionDialog(save) {
    const dialog = $("session-dialog");
    if (!state.active || dialog.open) return;
    pendingSession = { active: state.active, save };
    $("session-title").textContent = save ? "結束並儲存今次斷食？" : "取消今次斷食？";
    $("session-note").textContent = save ? "確認後會停止計時，並儲存今次斷食紀錄。" : "確認後會停止計時，今次唔會加入紀錄。";
    $("session-confirm").textContent = save ? "確認儲存" : "確認取消";
    $("session-error").hidden = true;
    $("session-error").textContent = "";
    dialog.showModal();
    $("session-cancel").focus();
  }
  listen($("end"), "click", () => openSessionDialog(true));
  listen($("discard"), "click", () => openSessionDialog(false));
  listen($("session-cancel"), "click", () => $("session-dialog").close());
  listen($("session-dialog"), "close", () => { pendingSession = null; });
  listen($("session-form"), "submit", event => {
    event.preventDefault();
    if (!pendingSession || !$("session-dialog").open) return;
    const { active, save } = pendingSession;
    const end = Date.now();
    const showError = message => {
      $("session-error").textContent = message;
      $("session-error").hidden = false;
    };
    if (save && end < active.start) {
      showError("裝置時間早過開始時間，請先修正開始時間。");
      return;
    }
    if (!change(current => {
      if (current.active?.start !== active.start || current.active.plan !== active.plan) return null;
      return {
        ...current, active: null,
        records: save ? [{ ...active, end }, ...current.records] : current.records
      };
    }, save ? "已結束並儲存本機紀錄。" : "已取消今次計時。")) {
      showError($("feedback").textContent);
      return;
    }
    finishedProgress = save ? Math.max(0, Math.min(1, (end - active.start) / (active.plan * HOUR))) : null;
    tick();
    pendingSession = null;
    $("session-dialog").close();
    if (save) {
      showDate(new Date(end));
      renderCalendar();
    }
    $("start").focus();
  });
  function showAddError(message = "") {
    const error = $("add-error");
    error.textContent = message;
    error.hidden = !message;
  }
  listen($("add-record"), "click", () => {
    $("add-form").reset();
    showAddError();
    $("add-dialog").showModal();
  });
  listen($("add-cancel"), "click", () => $("add-dialog").close());
  listen($("add-form"), "input", () => showAddError());
  listen($("add-form"), "submit", event => {
    event.preventDefault();
    if (!$("add-dialog").open) return;
    const start = new Date($("add-start").value).getTime();
    const end = new Date($("add-end").value).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      showAddError("請填寫開始同結束時間。");
      return;
    }
    if (end <= start || end > Date.now()) {
      showAddError(end <= start ? "結束時間要遲過開始時間。" : "結束時間唔可以遲過而家。");
      return;
    }
    let duplicate = false;
    if (!change(current => {
      duplicate = current.records.some(record => record.start === start && record.end === end);
      if (duplicate) return null;
      // Keep the v1 record shape readable by previous versions; this plan is not used.
      return { ...current, records: [{ start, end, plan: DEFAULT_PLAN, manual: true }, ...current.records] };
    }, "")) {
      showAddError(duplicate ? "呢段時間已有相同紀錄。" : $("feedback").textContent);
      return;
    }
    showDate(new Date(end), end < recentStart(new Date()).getTime());
    renderCalendar();
    $("add-dialog").close();
    $("date-title").focus();
  });
  listen($("records"), "click", e => {
    const button = e.target.closest("[data-remove]");
    const dialog = $("delete-dialog");
    if (!button || dialog.open) return;
    const start = Number(button.dataset.started), end = Number(button.dataset.remove);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    pendingRemoval = { start, end };
    $("delete-record").textContent = formatDate.format(start) + " → " + formatDate.format(end);
    $("delete-error").hidden = true;
    $("delete-error").textContent = "";
    dialog.showModal();
    $("delete-cancel").focus();
  });
  listen($("delete-cancel"), "click", () => $("delete-dialog").close());
  listen($("delete-dialog"), "close", () => { pendingRemoval = null; });
  listen($("delete-form"), "submit", event => {
    event.preventDefault();
    if (!pendingRemoval || !$("delete-dialog").open) return;
    const { start, end } = pendingRemoval;
    if (change(current => {
      const index = current.records.findIndex(r => r.start === start && r.end === end);
      if (index < 0) return null;
      const records = current.records.slice();
      records.splice(index, 1);
      return { ...current, records };
    }, "已刪除紀錄。")) {
      pendingRemoval = null;
      $("delete-dialog").close();
      $("date-title").focus();
    } else {
      $("delete-error").textContent = $("feedback").textContent;
      $("delete-error").hidden = false;
    }
  });
  listen($("reset"), "click", () => {
    if (!window.confirm("清除呢部手機嘅所有斷食紀錄？此操作無法復原。")) return;
    try {
      localStorage.removeItem(KEY);
      state = empty();
      draftPlan = null;
      showDate(new Date());
      storageError = "";
      render();
      status("已清除呢部手機嘅斷食紀錄。");
    } catch { status("瀏覽器未能清除紀錄。"); }
  });
  listen(window, "storage", event => {
    if (event.key === ANIMATION_KEY || event.key === null) readAnimation();
    if (event.key === KEY || event.key === null) {
      read();
      if (state.active || !event.newValue) draftPlan = null;
      render();
      status(storageError);
    }
  });
  function refreshVisible() {
    if (document.hidden || root.hidden || root.classList.contains("d2-route-hidden")) return;
    tick();
    if (localDay() !== renderedDay) renderCalendar();
  }
  listen(document, "visibilitychange", refreshVisible);
  const timer = setInterval(refreshVisible, 1000);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  read();
  readAnimation();
  render();
  status(storageError);
}
