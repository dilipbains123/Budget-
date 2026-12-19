import * as data from "./data.js";
import { state, today } from "./data.js";
import { donut, bars } from "./charts.js";

// ---------------- helpers ----------------
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { const n = parseFloat(String(v).replace(/[^0-9.\-]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const money = (v) => {
  const n = Number(v) || 0;
  const s = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n < 0 ? "−" : "") + (state.settings.currency || "$") + s;
};
const ym = (d) => (d || "").slice(0, 7);
const thisMonth = () => today().slice(0, 7);
const monthName = (m, short) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString(undefined, short ? { month: "short" } : { month: "long", year: "numeric" });
};
const shiftMonth = (m, n) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const niceDate = (d) => d ? new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.slice(0, 4) === today().slice(0, 4) ? undefined : "numeric" }) : "";

const FREQ = { weekly: { label: "Weekly", perMonth: 52 / 12 }, monthly: { label: "Monthly", perMonth: 1 }, quarterly: { label: "Every 3 months", perMonth: 1 / 3 }, yearly: { label: "Yearly", perMonth: 1 / 12 } };
const TYPE = { spending: "Spending", subscription: "Subscriptions", savings: "Savings & Investments" };
const COLORS = ["#5b7cfa", "#22a06b", "#c26bf5", "#f5a524", "#ef4444", "#14b8a6", "#0ea5e9", "#ec4899", "#84cc16", "#64748b"];
const ICONS = ["🏠", "🛒", "📺", "🎉", "🚗", "⛽", "💡", "📱", "🍔", "☕", "👕", "💊", "🐶", "✈️", "🎓", "🎁", "💳", "🛟", "📈", "🐷", "🏦", "💰", "🪙", "🏋️"];

let viewMonth = thisMonth();

// ---------------- calculations ----------------
const sectionById = (id) => state.sections.find((s) => s.id === id);
const sortedSections = (type) => state.sections.filter((s) => !type || s.type === type).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const itemsOf = (sid) => state.items.filter((i) => i.sectionId === sid);

function subActiveIn(item, m) {
  if (ym(item.date) > m) return false;
  if (item.endDate && ym(item.endDate) < m) return false;
  return true;
}
const subMonthly = (item) => num(item.amount) * (FREQ[item.frequency]?.perMonth ?? 1);

function nextRenewal(item) {
  if (item.endDate) return null;
  const start = new Date(item.date + "T00:00:00");
  const now = new Date(today() + "T00:00:00");
  let d = new Date(start), n = 0;
  const step = (k) => {
    const x = new Date(start);
    if (item.frequency === "weekly") x.setDate(start.getDate() + 7 * k);
    else {
      const months = item.frequency === "yearly" ? 12 * k : item.frequency === "quarterly" ? 3 * k : k;
      x.setDate(1); x.setMonth(start.getMonth() + months);
      const last = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
      x.setDate(Math.min(start.getDate(), last));
    }
    return x;
  };
  while (d < now && n < 5000) d = step(++n);
  return isNaN(d) ? null : toISO(d);
}
const toISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---------------- pay schedules ----------------
const PAY = {
  once: { label: "One-time (doesn't repeat)" },
  weekly: { label: "Weekly", days: 7 },
  biweekly: { label: "Every 2 weeks (bi-weekly)", days: 14 },
  fourweekly: { label: "Every 4 weeks", days: 28 },
  semimonthly: { label: "Twice a month (1st & 15th)", monthDays: [1, 15] },
  semimonthlyEnd: { label: "Twice a month (15th & last day)", monthDays: [15, 31] },
  monthly: { label: "Monthly", months: 1 },
  quarterly: { label: "Every 3 months", months: 3 },
  yearly: { label: "Yearly", months: 12 },
};
const payShort = { weekly: "Weekly", biweekly: "Every 2 weeks", fourweekly: "Every 4 weeks", semimonthly: "1st & 15th", semimonthlyEnd: "15th & last day", monthly: "Monthly", quarterly: "Every 3 months", yearly: "Yearly" };
const isRecurringIncome = (i) => i.frequency && i.frequency !== "once";
const utc = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const isoUTC = (t) => new Date(t).toISOString().slice(0, 10);
const lastDay = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // m is 0-based

// Every payday of one income entry between from and to (ISO dates, inclusive)
function payDates(item, from, to) {
  const f = PAY[item.frequency] || PAY.once;
  const start = item.date;
  if (!start) return [];
  const end = item.endDate && item.endDate < to ? item.endDate : to;
  const lo = from > start ? from : start;
  if (lo > end) return [];
  const out = [];
  if (!isRecurringIncome(item)) return start >= from && start <= to ? [start] : [];
  if (f.days) {
    const step = f.days * 864e5, s0 = utc(start);
    let k = Math.max(0, Math.ceil((utc(lo) - s0) / step));
    for (let t = s0 + k * step; isoUTC(t) <= end; t += step) out.push(isoUTC(t));
  } else if (f.months) {
    const [sy, sm, sd] = start.split("-").map(Number);
    const [ly, lm] = lo.split("-").map(Number);
    let k = Math.max(0, Math.floor(((ly - sy) * 12 + (lm - sm)) / f.months) - 1);
    for (;; k++) {
      const mi = sm - 1 + k * f.months, y = sy + Math.floor(mi / 12), m = ((mi % 12) + 12) % 12;
      const d = `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(sd, lastDay(y, m))).padStart(2, "0")}`;
      if (d > end) break;
      if (d >= lo) out.push(d);
    }
  } else if (f.monthDays) {
    let [y, m] = lo.split("-").map(Number); m -= 1;
    for (let guard = 0; guard < 600; guard++) {
      for (const day of f.monthDays) {
        const d = `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(day, lastDay(y, m))).padStart(2, "0")}`;
        if (d > end) return out;
        if (d >= lo) out.push(d);
      }
      if (++m > 11) { m = 0; y++; }
    }
  }
  return out;
}
const payAmount = (item, d) => (item.overrides && d in item.overrides ? num(item.overrides[d]) : num(item.amount));
const monthRange = (m) => { const [y, mo] = m.split("-").map(Number); return [`${m}-01`, `${m}-${String(lastDay(y, mo - 1)).padStart(2, "0")}`]; };
// All paydays in month m across every income entry: [{item, date, amount}]
function paydaysIn(m) {
  const [a, b] = monthRange(m);
  return state.income.flatMap((item) => payDates(item, a, b).map((date) => ({ item, date, amount: payAmount(item, date) })));
}
function nextPayday(item) {
  const t = today();
  const far = isoUTC(utc(t) + 400 * 864e5);
  return payDates(item, t, far).find((d) => !(item.overrides && item.overrides[d] === 0)) || null;
}
const avgPerMonth = (item) => {
  const f = PAY[item.frequency];
  if (!f || !isRecurringIncome(item)) return 0;
  const a = num(item.amount);
  if (f.days) return (a * 365.25) / 12 / f.days;
  if (f.monthDays) return a * 2;
  return a / f.months;
};

// Amount a section used in month m (spending/subscription) or net saved (savings)
function sectionMonthTotal(s, m) {
  const its = itemsOf(s.id);
  if (s.type === "subscription") return its.filter((i) => subActiveIn(i, m)).reduce((a, i) => a + subMonthly(i), 0);
  if (s.type === "savings") return its.filter((i) => ym(i.date) === m).reduce((a, i) => a + (i.kind === "withdrawal" ? -1 : 1) * num(i.amount), 0);
  return its.filter((i) => ym(i.date) === m).reduce((a, i) => a + num(i.amount), 0);
}
const savingsBalance = (s) => itemsOf(s.id).reduce((a, i) => a + (i.kind === "withdrawal" ? -1 : 1) * num(i.amount), 0);

function monthSummary(m) {
  const spent = state.sections.filter((s) => s.type !== "savings").reduce((a, s) => a + sectionMonthTotal(s, m), 0);
  const saved = state.sections.filter((s) => s.type === "savings").reduce((a, s) => a + sectionMonthTotal(s, m), 0);
  const income = paydaysIn(m).reduce((a, p) => a + p.amount, 0);
  return { spent, saved, income, left: income - spent - saved };
}

// ---------------- rendering ----------------
const app = $("#app");
const main = () => $("#view");

function route() {
  const h = location.hash.replace(/^#\/?/, "");
  const [page, id] = h.split("/");
  return { page: page || "home", id };
}

function render() {
  if (!state.ready) { app.innerHTML = `<div class="splash"><div class="spinner"></div></div>`; return; }
  if (state.loadError) { app.innerHTML = `<div class="splash"><p>${esc(state.loadError)}</p></div>`; return; }
  if (data.cloudEnabled && !state.user) { renderLogin(); return; }
  if (!$("#view")) shell();
  const r = route();
  document.querySelectorAll(".tabbar a").forEach((a) => a.classList.toggle("active", a.dataset.page === (r.page === "section" ? sectionTab(r.id) : r.page)));
  const views = { home: viewHome, sections: viewSections, section: viewSection, savings: viewSavings, income: viewIncome, settings: viewSettings };
  const scroll = window.scrollY;
  selectedId = r.page === "section" ? r.id : null;
  const split = wideMQ.matches && ["sections", "savings", "section"].includes(r.page);
  document.body.classList.toggle("is-split", split);
  document.body.dataset.page = r.page;
  main().innerHTML = split ? splitView(r) : (views[r.page] || viewHome)(r.id);
  // Keep the list where it was when picking a section in two-pane mode
  if (render.lastPage === location.hash || (split && render.wasSplit)) window.scrollTo(0, scroll); else window.scrollTo(0, 0);
  render.lastPage = location.hash; render.wasSplit = split;
}
// Wide screens (Z Fold inner screen, tablets, laptops): list on the left, details on the right.
const wideMQ = matchMedia("(min-width: 700px)");
wideMQ.addEventListener("change", () => render());
let selectedId = null;
function splitView(r) {
  const savings = r.page === "savings" || (r.page === "section" && sectionById(r.id)?.type === "savings");
  const detail = r.page === "section" ? viewSection(r.id, { split: true })
    : `<div class="pane-empty"><div>${savings ? "🐷" : "📂"}</div><p>Pick ${savings ? "a pot" : "a section"} on the left to see and add items here.</p></div>`;
  return `<div class="split"><div class="pane pane-list">${savings ? viewSavings() : viewSections()}</div><div class="pane pane-detail">${detail}</div></div>`;
}
const sectionTab = (id) => (sectionById(id)?.type === "savings" ? "savings" : "sections");

function shell() {
  app.innerHTML = `
    ${data.cloudEnabled ? "" : `<div class="demo-banner">Saved on this device only · <a href="#/settings">Back up</a></div>`}
    <main id="view"></main>
    <button class="fab" data-act="quick-add" aria-label="Add">＋</button>
    <nav class="tabbar">
      ${[["home", "🏠", "Home"], ["sections", "📂", "Sections"], ["savings", "🐷", "Savings"], ["income", "💵", "Income"], ["settings", "⚙️", "Settings"]]
        .map(([p, i, l]) => `<a href="#/${p}" data-page="${p}"><span>${i}</span>${l}</a>`).join("")}
    </nav>`;
}

const monthBar = () => `
  <div class="monthbar">
    <button data-act="month" data-n="-1" aria-label="Previous month">‹</button>
    <span>${esc(monthName(viewMonth))}</span>
    <button data-act="month" data-n="1" aria-label="Next month">›</button>
  </div>`;

const progress = (val, max, { savings } = {}) => {
  if (!max) return "";
  const pct = Math.max(0, (val / max) * 100);
  const cls = savings ? (pct >= 100 ? "good" : "") : pct > 100 ? "over" : pct >= 85 ? "warn" : "";
  return `<div class="progress ${cls}"><div style="width:${Math.min(pct, 100)}%"></div></div>`;
};

function viewHome() {
  const s = monthSummary(viewMonth);
  const limited = sortedSections().filter((x) => x.type !== "savings" && num(x.monthlyLimit) > 0);
  const slices = sortedSections().filter((x) => x.type !== "savings").map((x) => ({ label: x.name, value: sectionMonthTotal(x, viewMonth), color: x.color }));
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(viewMonth, i - 5)).map((m) => {
    const ms = monthSummary(m);
    return { label: monthName(m, true), spent: ms.spent, saved: ms.saved };
  });
  const soon = state.items
    .filter((i) => sectionById(i.sectionId)?.type === "subscription")
    .map((i) => ({ i, next: nextRenewal(i) }))
    .filter((x) => x.next && x.next <= toISO(new Date(Date.now() + 30 * 864e5)))
    .sort((a, b) => a.next.localeCompare(b.next));

  return `
    ${monthBar()}
    <div class="dash">
    <section class="card summary">
      <div class="left-over ${s.left < 0 ? "neg" : ""}"><small>Left over</small><strong>${money(s.left)}</strong></div>
      <div class="sum-grid">
        <a href="#/income"><small>Income</small><b>${money(s.income)}</b></a>
        <a href="#/sections"><small>Spent</small><b>${money(s.spent)}</b></a>
        <a href="#/savings"><small>Saved</small><b>${money(s.saved)}</b></a>
      </div>
    </section>
    ${limited.length ? `<section class="card"><h3>Budget limits</h3>
      ${limited.map((x) => { const t = sectionMonthTotal(x, viewMonth), l = num(x.monthlyLimit); return `
        <a class="limit-row" href="#/section/${x.id}">
          <div class="row-top"><span>${esc(x.icon)} ${esc(x.name)}</span><span>${money(t)} <small>of ${money(l)}</small></span></div>
          ${progress(t, l)}
          <small class="muted">${t > l ? `${money(t - l)} over` : `${money(l - t)} left`}</small>
        </a>`; }).join("")}</section>` : ""}
    <section class="card"><h3>Spending by section</h3>${donut(slices, { centerLabel: "Spent", centerValue: money(s.spent), fmt: money })}</section>
    <section class="card"><h3>Last 6 months</h3>${bars(months, { fmt: money })}</section>
    <section class="card"><h3>Renewals in the next 30 days</h3>
      ${soon.length ? `<ul class="list">${soon.map(({ i, next }) => `
        <li data-act="edit-item" data-id="${i.id}"><div><b>${esc(i.description)}</b><small>${esc(sectionById(i.sectionId)?.name)} · ${niceDate(next)}</small></div><span class="amt">${money(i.amount)}</span></li>`).join("")}</ul>`
        : `<p class="empty">No renewals coming up.</p>`}
    </section>
    </div>`;
}

function sectionCard(x) {
  const t = sectionMonthTotal(x, viewMonth);
  let sub = "";
  if (x.type === "subscription") sub = `${itemsOf(x.id).filter((i) => subActiveIn(i, viewMonth)).length} active · per month`;
  else if (x.type === "savings") sub = `Balance ${money(savingsBalance(x))}`;
  else sub = num(x.monthlyLimit) ? `of ${money(x.monthlyLimit)} limit` : "this month";
  return `
    <a class="sec-card ${x.id === selectedId ? "selected" : ""}" href="#/section/${x.id}" style="--c:${esc(x.color)}">
      <span class="sec-icon">${esc(x.icon)}</span>
      <div class="sec-body"><b>${esc(x.name)}</b><small>${sub}</small>
        ${x.type === "savings" ? progress(savingsBalance(x), num(x.goal), { savings: true }) : progress(t, num(x.monthlyLimit))}</div>
      <span class="amt">${x.type === "savings" ? (t >= 0 ? "+" : "") : ""}${money(t)}</span>
    </a>`;
}

function viewSections() {
  return `
    ${monthBar()}
    <div class="page-head"><h2>Sections</h2><button class="btn small" data-act="new-section">＋ New section</button></div>
    ${Object.keys(TYPE).map((type) => {
      const list = sortedSections(type);
      return `<h4 class="group">${TYPE[type]}</h4>${list.length ? list.map(sectionCard).join("") : `<p class="empty">None yet.</p>`}`;
    }).join("")}
    <p class="hint">Tip: tap a section to add items, set a monthly limit, or edit its name, icon and colour.</p>`;
}

function viewSavings() {
  const pots = sortedSections("savings");
  const total = pots.reduce((a, p) => a + savingsBalance(p), 0);
  const month = pots.reduce((a, p) => a + sectionMonthTotal(p, viewMonth), 0);
  const value = pots.reduce((a, p) => a + (p.currentValue != null && p.currentValue !== "" ? num(p.currentValue) : savingsBalance(p)), 0);
  return `
    ${monthBar()}
    <section class="card summary">
      <div class="left-over"><small>Total put aside</small><strong>${money(total)}</strong></div>
      <div class="sum-grid two">
        <div><small>Saved in ${esc(monthName(viewMonth, true))}</small><b>${money(month)}</b></div>
        <div><small>Current value</small><b>${money(value)}</b>${value !== total ? `<small class="${value >= total ? "pos" : "negt"}">${value >= total ? "+" : ""}${money(value - total)}</small>` : ""}</div>
      </div>
    </section>
    <div class="page-head"><h2>Your pots</h2><button class="btn small" data-act="new-section" data-type="savings">＋ New pot</button></div>
    ${pots.length ? pots.map(sectionCard).join("") : `<p class="empty">Create a pot like "Emergency fund", "Holiday" or "Stocks".</p>`}`;
}

function viewSection(id, { split } = {}) {
  const x = sectionById(id);
  if (!x) return `<p class="empty">This section was deleted. <a href="#/sections">Back</a></p>`;
  const back = split ? "" : `<a class="back" href="#/${x.type === "savings" ? "savings" : "sections"}">‹ ${x.type === "savings" ? "Savings" : "Sections"}</a>`;
  const head = `
    ${back}
    <div class="sec-head" style="--c:${esc(x.color)}">
      <span class="sec-icon big">${esc(x.icon)}</span>
      <div><h2>${esc(x.name)}</h2><small>${TYPE[x.type]}</small></div>
      <button class="btn ghost small" data-act="edit-section" data-id="${x.id}">Edit</button>
    </div>`;
  const its = itemsOf(x.id);

  if (x.type === "subscription") {
    const active = its.filter((i) => !i.endDate).sort((a, b) => (nextRenewal(a) || "").localeCompare(nextRenewal(b) || ""));
    const ended = its.filter((i) => i.endDate);
    const perMonth = active.reduce((a, i) => a + subMonthly(i), 0);
    return `${head}
      <section class="card summary"><div class="left-over"><small>Per month</small><strong>${money(perMonth)}</strong></div>
        <div class="sum-grid two"><div><small>Per year</small><b>${money(perMonth * 12)}</b></div><div><small>Active</small><b>${active.length}</b></div></div>
        ${num(x.monthlyLimit) ? `${progress(perMonth, num(x.monthlyLimit))}<small class="muted">Limit ${money(x.monthlyLimit)} / month</small>` : ""}
      </section>
      <button class="btn block" data-act="new-item" data-section="${x.id}">＋ Add subscription</button>
      <ul class="list">${active.map((i) => `
        <li data-act="edit-item" data-id="${i.id}"><div><b>${esc(i.description)}</b>
          <small>${FREQ[i.frequency]?.label || ""} · next ${niceDate(nextRenewal(i))}${i.tag ? ` · ${esc(i.tag)}` : ""}</small></div>
          <span class="amt">${money(i.amount)}${i.frequency !== "monthly" ? `<small>${money(subMonthly(i))}/mo</small>` : ""}</span></li>`).join("") || `<p class="empty">No subscriptions yet.</p>`}</ul>
      ${ended.length ? `<h4 class="group">Cancelled</h4><ul class="list faded">${ended.map((i) => `
        <li data-act="edit-item" data-id="${i.id}"><div><b>${esc(i.description)}</b><small>Ended ${niceDate(i.endDate)}</small></div><span class="amt">${money(i.amount)}</span></li>`).join("")}</ul>` : ""}`;
  }

  if (x.type === "savings") {
    const bal = savingsBalance(x);
    const hasValue = x.currentValue != null && x.currentValue !== "";
    const sorted = [...its].sort((a, b) => b.date.localeCompare(a.date));
    return `${head}
      <section class="card summary"><div class="left-over"><small>Balance put aside</small><strong>${money(bal)}</strong></div>
        <div class="sum-grid two">
          <div><small>This month</small><b>${money(sectionMonthTotal(x, viewMonth))}</b></div>
          ${hasValue ? `<div><small>Current value</small><b>${money(x.currentValue)}</b><small class="${num(x.currentValue) >= bal ? "pos" : "negt"}">${num(x.currentValue) >= bal ? "+" : ""}${money(num(x.currentValue) - bal)}</small></div>`
            : `<div><small>Goal</small><b>${num(x.goal) ? money(x.goal) : "—"}</b></div>`}
        </div>
        ${num(x.goal) ? `${progress(bal, num(x.goal), { savings: true })}<small class="muted">${Math.round((bal / num(x.goal)) * 100)}% of ${money(x.goal)} goal${bal < num(x.goal) ? ` · ${money(num(x.goal) - bal)} to go` : " 🎉"}</small>` : ""}
      </section>
      <div class="btn-row">
        <button class="btn block" data-act="new-item" data-section="${x.id}" data-kind="deposit">＋ Put money in</button>
        <button class="btn block ghost" data-act="new-item" data-section="${x.id}" data-kind="withdrawal">− Take out</button>
      </div>
      <ul class="list">${sorted.map((i) => `
        <li data-act="edit-item" data-id="${i.id}"><div><b>${esc(i.description || (i.kind === "withdrawal" ? "Withdrawal" : "Deposit"))}</b><small>${niceDate(i.date)}${i.notes ? ` · ${esc(i.notes)}` : ""}</small></div>
        <span class="amt ${i.kind === "withdrawal" ? "negt" : "pos"}">${i.kind === "withdrawal" ? "−" : "+"}${money(i.amount)}</span></li>`).join("") || `<p class="empty">Nothing put aside yet.</p>`}</ul>`;
  }

  // spending
  const monthItems = its.filter((i) => ym(i.date) === viewMonth).sort((a, b) => b.date.localeCompare(a.date));
  const total = monthItems.reduce((a, i) => a + num(i.amount), 0);
  const tags = {};
  monthItems.forEach((i) => { const t = i.tag || "Other"; tags[t] = (tags[t] || 0) + num(i.amount); });
  const lim = num(x.monthlyLimit);
  return `${head}${split ? "" : monthBar()}
    <section class="card summary"><div class="left-over"><small>Spent in ${esc(monthName(viewMonth, true))}</small><strong>${money(total)}</strong></div>
      ${lim ? `${progress(total, lim)}<small class="muted">${total > lim ? `${money(total - lim)} over` : `${money(lim - total)} left`} of ${money(lim)} limit</small>` : ""}
      ${Object.keys(tags).length > 1 ? `<div class="chips">${Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([t, v]) => `<span class="chip">${esc(t)} <b>${money(v)}</b></span>`).join("")}</div>` : ""}
    </section>
    <button class="btn block" data-act="new-item" data-section="${x.id}">＋ Add expense</button>
    <ul class="list">${monthItems.map((i) => `
      <li data-act="edit-item" data-id="${i.id}"><div><b>${esc(i.description)}</b><small>${niceDate(i.date)}${i.tag ? ` · ${esc(i.tag)}` : ""}${i.notes ? ` · ${esc(i.notes)}` : ""}</small></div><span class="amt">${money(i.amount)}</span></li>`).join("") || `<p class="empty">No expenses in ${esc(monthName(viewMonth))}.</p>`}</ul>`;
}

function viewIncome() {
  const t = today();
  const pays = paydaysIn(viewMonth).sort((a, b) => b.date.localeCompare(a.date));
  const counted = pays.filter((p) => p.amount > 0);
  const total = counted.reduce((a, p) => a + p.amount, 0);
  const received = counted.filter((p) => p.date <= t).reduce((a, p) => a + p.amount, 0);
  const schedules = state.income.filter(isRecurringIncome).sort((a, b) => (nextPayday(a) || "9").localeCompare(nextPayday(b) || "9"));
  const active = schedules.filter((s) => !s.endDate || s.endDate >= t);
  const stopped = schedules.filter((s) => s.endDate && s.endDate < t);
  const schedRow = (s) => {
    const next = nextPayday(s);
    return `<li data-act="edit-income" data-id="${s.id}"><div><b>${esc(s.description)}</b>
      <small>${payShort[s.frequency]} · ${s.endDate && s.endDate < t ? `stopped ${niceDate(s.endDate)}` : next ? `next ${niceDate(next)}` : "no more paydays"}</small></div>
      <span class="amt pos">${money(s.amount)}<small>≈ ${money(avgPerMonth(s))}/mo</small></span></li>`;
  };
  return `${monthBar()}
    <section class="card summary"><div class="left-over"><small>Income in ${esc(monthName(viewMonth, true))}</small><strong>${money(total)}</strong></div>
      ${received !== total && received > 0 ? `<small class="muted">${money(received)} received so far · ${money(total - received)} still to come</small>` : ""}
      ${received === 0 && total > 0 && ym(t) <= viewMonth ? `<small class="muted">All expected later this month</small>` : ""}
    </section>
    <button class="btn block" data-act="new-income">＋ Add income or pay schedule</button>
    <h4 class="group">Paydays in ${esc(monthName(viewMonth))}</h4>
    <ul class="list">${pays.map((p) => {
      const skipped = p.amount === 0, upcoming = p.date > t, changed = p.item.overrides && p.date in p.item.overrides;
      return `<li data-act="${isRecurringIncome(p.item) ? "edit-payday" : "edit-income"}" data-id="${p.item.id}" data-date="${p.date}" class="${skipped ? "skipped" : ""}">
        <div><b>${esc(p.item.description)}</b><small>${niceDate(p.date)}${isRecurringIncome(p.item) ? ` · 🔁 ${payShort[p.item.frequency]}` : ""}${upcoming ? ` · <span class="tag">Upcoming</span>` : ""}${skipped ? " · Skipped" : changed ? " · Changed" : ""}${p.item.notes && !isRecurringIncome(p.item) ? ` · ${esc(p.item.notes)}` : ""}</small></div>
        <span class="amt pos">${money(skipped ? p.item.amount : p.amount)}</span></li>`;
    }).join("") || `<p class="empty">No income in ${esc(monthName(viewMonth))}.</p>`}</ul>
    ${schedules.length ? `<h4 class="group">Pay schedules</h4><ul class="list">${active.map(schedRow).join("")}</ul>
      ${stopped.length ? `<ul class="list faded">${stopped.map(schedRow).join("")}</ul>` : ""}
      <p class="hint">Paydays are added automatically from each schedule's first pay date. Tap a payday to change or skip just that one.</p>` : ""}`;
}

function viewSettings() {
  return `
    <div class="page-head"><h2>Settings</h2></div>
    <section class="card">
      <label>Currency symbol<input id="set-currency" value="${esc(state.settings.currency)}" maxlength="4"></label>
      <div class="chips">${["$", "£", "€", "₹", "C$", "A$"].map((c) => `<button class="chip" data-act="currency" data-c="${c}">${c}</button>`).join("")}</div>
    </section>
    <section class="card">
      <h3>Sync</h3>
      ${data.cloudEnabled
        ? `<p>Signed in as <b>${esc(state.user?.email)}</b>. Your budget syncs across every device you sign in on.</p><button class="btn ghost" data-act="sign-out">Sign out</button>`
        : `<p>Your budget is saved <b>on this device only</b>. It isn't synced, so uninstalling the app or clearing Chrome's site data would erase it. Tap <b>Export backup</b> below now and then to keep a copy.</p>
        <p class="muted">Before turning on cloud sync later: export a backup here first, then import it after you sign in.</p>`}
    </section>
    <section class="card">
      <h3>Backup</h3>
      <p class="muted">Save everything to a file, or restore from one.</p>
      <div class="btn-row"><button class="btn ghost" data-act="export">Export backup</button><button class="btn ghost" data-act="import">Import backup</button></div>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
    </section>
    ${data.cloudEnabled ? "" : `<section class="card"><h3>Start over</h3><button class="btn danger" data-act="reset">Delete all data on this device</button></section>`}
    <p class="hint">Budget app · ${data.cloudEnabled ? "Cloud sync" : "On this device"}</p>`;
}

// ---------------- login ----------------
function renderLogin(msg = "", isErr = false) {
  app.innerHTML = `
    <div class="login">
      <div class="logo">💰</div>
      <h1>Budget</h1>
      <p class="muted">Sign in to sync your budget across your devices.</p>
      <form id="login-form" class="card">
        <label>Email<input type="email" name="email" autocomplete="email" required></label>
        <label>Password<input type="password" name="password" autocomplete="current-password" minlength="6" required></label>
        ${msg ? `<p class="${isErr ? "error" : "ok"}">${esc(msg)}</p>` : ""}
        <button class="btn block" name="mode" value="in">Sign in</button>
        <button class="btn block ghost" name="mode" value="up">Create account</button>
        <button type="button" class="linkish" data-act="reset-pw">Forgot password?</button>
      </form>
    </div>`;
  const f = $("#login-form");
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = e.submitter?.value || "in";
    const email = f.email.value.trim(), pw = f.password.value;
    try {
      if (mode === "up") await data.signUp(email, pw); else await data.signIn(email, pw);
    } catch (err) { renderLogin(friendlyAuthError(err), true); }
  });
}
function friendlyAuthError(err) {
  const c = err?.code || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "Email or password is incorrect.";
  if (c.includes("email-already-in-use")) return "An account with this email already exists. Sign in instead.";
  if (c.includes("weak-password")) return "Password needs at least 6 characters.";
  if (c.includes("network")) return "No internet connection.";
  if (c.includes("operation-not-allowed")) return "Email sign-in isn't turned on in Firebase yet (see SETUP.md).";
  return err?.message || "Something went wrong.";
}

// ---------------- forms (bottom sheet) ----------------
const sheet = $("#sheet");
function openSheet(title, body, onSubmit, { onDelete, deleteLabel = "Delete" } = {}) {
  sheet.innerHTML = `
    <form method="dialog" class="sheet-form">
      <div class="sheet-head"><button type="button" class="linkish" data-close>Cancel</button><h3>${esc(title)}</h3><button class="linkish strong" value="save">Save</button></div>
      <div class="sheet-body">${body}
        ${onDelete ? `<button type="button" class="btn danger block" data-delete>${esc(deleteLabel)}</button>` : ""}</div>
    </form>`;
  const form = $("form", sheet);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = await onSubmit(Object.fromEntries(new FormData(form)), form);
    if (err) { toast(err); return; }
    sheet.close();
  });
  $("[data-close]", sheet).onclick = () => sheet.close();
  if (onDelete) $("[data-delete]", sheet).onclick = async () => { if (confirm("Delete this? This can't be undone.")) { await onDelete(); sheet.close(); } };
  sheet.showModal();
  const first = $("input:not([type=hidden]), select", sheet);
  if (first && matchMedia("(hover: hover)").matches) first.focus();
}

const sectionOptions = (types, selected) => sortedSections().filter((s) => types.includes(s.type))
  .map((s) => `<option value="${s.id}" ${s.id === selected ? "selected" : ""}>${esc(s.icon)} ${esc(s.name)}</option>`).join("");

function itemForm(item, sectionId, kind) {
  const isNew = !item;
  item = item || { sectionId, date: today(), kind: kind || "expense", frequency: "monthly" };
  const sec = sectionById(item.sectionId);
  if (!sec) return toast("Create a section first.");
  const tags = [...new Set(itemsOf(sec.id).map((i) => i.tag).filter(Boolean))];
  let fields = "", title;
  if (sec.type === "subscription") {
    title = isNew ? "New subscription" : "Edit subscription";
    fields = `
      <label>Name<input name="description" required placeholder="e.g. Netflix" value="${esc(item.description)}"></label>
      <div class="two-col"><label>Amount<input name="amount" inputmode="decimal" required placeholder="0.00" value="${esc(item.amount)}"></label>
      <label>Billed<select name="frequency">${Object.entries(FREQ).map(([k, v]) => `<option value="${k}" ${item.frequency === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></label></div>
      <label>First payment / start date<input type="date" name="date" required value="${esc(item.date)}"></label>
      <label>Category (optional)<input name="tag" list="tags" placeholder="e.g. Streaming, Software" value="${esc(item.tag)}"></label>
      <label>Notes (optional)<input name="notes" value="${esc(item.notes)}"></label>
      ${!isNew ? `<label class="check"><input type="checkbox" name="cancelled" ${item.endDate ? "checked" : ""}> Cancelled</label>` : ""}`;
  } else if (sec.type === "savings") {
    title = item.kind === "withdrawal" ? "Take money out" : "Put money aside";
    fields = `
      <div class="seg"><label><input type="radio" name="kind" value="deposit" ${item.kind !== "withdrawal" ? "checked" : ""}><span>Put in</span></label>
        <label><input type="radio" name="kind" value="withdrawal" ${item.kind === "withdrawal" ? "checked" : ""}><span>Take out</span></label></div>
      <div class="two-col"><label>Amount<input name="amount" inputmode="decimal" required placeholder="0.00" value="${esc(item.amount)}"></label>
      <label>Date<input type="date" name="date" required value="${esc(item.date)}"></label></div>
      <label>Description (optional)<input name="description" placeholder="e.g. Monthly transfer" value="${esc(item.description)}"></label>
      <label>Notes (optional)<input name="notes" value="${esc(item.notes)}"></label>`;
  } else {
    title = isNew ? "New expense" : "Edit expense";
    fields = `
      <label>Description<input name="description" required placeholder="e.g. Weekly shop at Costco" value="${esc(item.description)}"></label>
      <div class="two-col"><label>Amount<input name="amount" inputmode="decimal" required placeholder="0.00" value="${esc(item.amount)}"></label>
      <label>Date<input type="date" name="date" required value="${esc(item.date)}"></label></div>
      <label>Type of expense (optional)<input name="tag" list="tags" placeholder="e.g. Hydro, Internet, Snacks" value="${esc(item.tag)}"></label>
      <label>Notes (optional)<input name="notes" value="${esc(item.notes)}"></label>`;
  }
  const moveTypes = sec.type === "savings" ? ["savings"] : sec.type === "subscription" ? ["subscription"] : ["spending"];
  const body = `${fields}
    <label>Section<select name="sectionId">${sectionOptions(moveTypes, sec.id)}</select></label>
    <datalist id="tags">${tags.map((t) => `<option value="${esc(t)}">`).join("")}</datalist>`;
  openSheet(title, body, async (f) => {
    const amount = num(f.amount);
    if (!(amount > 0)) return "Enter an amount above zero.";
    const out = { ...item, ...f, amount, description: (f.description || "").trim(), tag: (f.tag || "").trim(), notes: (f.notes || "").trim() };
    if (sec.type === "subscription") {
      delete out.cancelled;
      out.kind = "subscription";
      out.endDate = f.cancelled ? (item.endDate || today()) : null;
    }
    if (sec.type === "spending") out.kind = "expense";
    await data.save("items", out);
  }, isNew ? {} : { onDelete: () => data.remove("items", item.id) });
}

function incomeForm(item) {
  const isNew = !item;
  item = item || { date: today(), frequency: "biweekly" };
  const freq = item.frequency || "once";
  const rec = freq !== "once";
  openSheet(isNew ? "New income" : rec ? "Edit pay schedule" : "Edit income", `
    <label>Description<input name="description" required placeholder="e.g. Paycheque from work" value="${esc(item.description)}"></label>
    <label>How often are you paid?<select name="frequency" id="inc-freq">${Object.entries(PAY).map(([k, v]) => `<option value="${k}" ${freq === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></label>
    <div class="two-col"><label><span id="inc-amt-label">Amount each payday</span><input name="amount" inputmode="decimal" required placeholder="0.00" value="${esc(item.amount)}"></label>
    <label><span id="inc-date-label">First pay date</span><input type="date" name="date" required value="${esc(item.date)}"></label></div>
    <p class="hint" id="inc-preview"></p>
    <label>Notes (optional)<input name="notes" value="${esc(item.notes)}"></label>
    ${!isNew && rec ? `<label class="check"><input type="checkbox" name="stopped" ${item.endDate ? "checked" : ""}> Stopped (no more paydays from today on, past ones stay)</label>` : ""}
    ${item.overrides && Object.keys(item.overrides).length ? `<p class="hint">${Object.keys(item.overrides).length} payday(s) changed or skipped individually. <button type="button" class="linkish" data-clear-overrides>Undo those</button></p>` : ""}`,
  async (f) => {
    const amount = num(f.amount);
    if (!(amount > 0)) return "Enter an amount above zero.";
    const out = { ...item, description: f.description.trim(), amount, date: f.date, frequency: f.frequency, notes: (f.notes || "").trim() };
    if (f.frequency === "once") { out.endDate = null; out.overrides = null; }
    else out.endDate = f.stopped ? (item.endDate || today()) : null;
    if (clearOverrides) out.overrides = null;
    await data.save("income", out);
  }, isNew ? {} : { onDelete: () => data.remove("income", item.id), deleteLabel: rec ? "Delete schedule and all its paydays" : "Delete" });
  let clearOverrides = false;
  const sel = $("#inc-freq", sheet), dateIn = $("input[name=date]", sheet), amtIn = $("input[name=amount]", sheet);
  const update = () => {
    const once = sel.value === "once";
    $("#inc-date-label", sheet).textContent = once ? "Date" : "First pay date";
    $("#inc-amt-label", sheet).textContent = once ? "Amount" : "Amount each payday";
    const prev = $("#inc-preview", sheet);
    if (once || !dateIn.value) { prev.textContent = ""; return; }
    const probe = { date: dateIn.value, frequency: sel.value };
    const from = dateIn.value > today() ? dateIn.value : today();
    const next = payDates(probe, from, isoUTC(utc(from) + 400 * 864e5)).slice(0, 4);
    prev.textContent = next.length ? `Next paydays: ${next.map(niceDate).join(", ")}${num(amtIn.value) ? ` · about ${money(avgPerMonth({ ...probe, amount: amtIn.value }))} a month` : ""}` : "";
  };
  [sel, dateIn, amtIn].forEach((el) => el.addEventListener("input", update));
  update();
  const clr = $("[data-clear-overrides]", sheet);
  if (clr) clr.onclick = () => { clearOverrides = true; clr.parentElement.textContent = "Individual changes will be undone when you save."; };
}

// One payday from a schedule: change its amount, skip it, or edit the whole schedule
function paydayForm(item, date) {
  const cur = payAmount(item, date);
  const skipped = item.overrides && item.overrides[date] === 0;
  const has = item.overrides && date in item.overrides;
  openSheet(`Payday · ${niceDate(date)}`, `
    <p class="muted">${esc(item.description)} · ${payShort[item.frequency]} · usually ${money(item.amount)}</p>
    <label>Amount for this payday only<input name="amount" inputmode="decimal" value="${skipped ? "" : esc(cur)}" placeholder="${esc(item.amount)}"></label>
    <p class="hint">Use this for overtime, a bonus or a short week. Other paydays aren't affected.</p>
    <div class="btn-row">
      <button type="button" class="btn ghost" data-skip>${skipped ? "Un-skip this payday" : "Skip this payday"}</button>
      ${has && !skipped ? `<button type="button" class="btn ghost" data-reset>Back to usual</button>` : ""}
    </div>
    <button type="button" class="btn ghost block" data-whole>Edit the whole schedule</button>`,
  async (f) => {
    const v = String(f.amount).trim() === "" ? num(item.amount) : num(f.amount);
    if (v < 0) return "Amount can't be negative.";
    await setOverride(item, date, v === num(item.amount) ? undefined : v);
  });
  $("[data-skip]", sheet).onclick = async () => { await setOverride(item, date, skipped ? undefined : 0); sheet.close(); toast(skipped ? "Payday restored" : "Payday skipped"); };
  const r = $("[data-reset]", sheet);
  if (r) r.onclick = async () => { await setOverride(item, date, undefined); sheet.close(); };
  $("[data-whole]", sheet).onclick = () => { sheet.close(); incomeForm(state.income.find((i) => i.id === item.id)); };
}
async function setOverride(item, date, value) {
  const latest = state.income.find((i) => i.id === item.id) || item;
  const overrides = { ...(latest.overrides || {}) };
  if (value === undefined) delete overrides[date]; else overrides[date] = value;
  await data.save("income", { ...latest, overrides: Object.keys(overrides).length ? overrides : null });
}

function sectionForm(sec, type) {
  const isNew = !sec;
  sec = sec || { type: type || "spending", icon: type === "savings" ? "🐷" : "💳", color: COLORS[state.sections.length % COLORS.length] };
  const body = `
    <label>Name<input name="name" required placeholder="e.g. Car, Pets, Holiday fund" value="${esc(sec.name)}"></label>
    <label>Kind of section<select name="type" id="sec-type">${Object.entries(TYPE).map(([k, v]) => `<option value="${k}" ${sec.type === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>Icon<input name="icon" id="sec-icon" maxlength="4" value="${esc(sec.icon)}"></label>
    <div class="icon-grid">${ICONS.map((i) => `<button type="button" data-icon="${i}">${i}</button>`).join("")}</div>
    <label>Colour</label>
    <div class="color-grid">${COLORS.map((c) => `<label class="swatch" style="--c:${c}"><input type="radio" name="color" value="${c}" ${sec.color === c ? "checked" : ""}></label>`).join("")}</div>
    <div data-for="spending subscription"><label>Monthly limit (optional)<input name="monthlyLimit" inputmode="decimal" placeholder="No limit" value="${esc(sec.monthlyLimit ?? "")}"></label></div>
    <div data-for="savings"><div class="two-col">
      <label>Goal (optional)<input name="goal" inputmode="decimal" placeholder="e.g. 5000" value="${esc(sec.goal ?? "")}"></label>
      <label>Current value (optional)<input name="currentValue" inputmode="decimal" placeholder="For investments" value="${esc(sec.currentValue ?? "")}"></label></div>
      <p class="hint">Current value is what an investment is worth today, so you can see gain or loss.</p></div>
    ${!isNew ? `<div class="btn-row"><button type="button" class="btn ghost" data-move="-1">↑ Move up</button><button type="button" class="btn ghost" data-move="1">↓ Move down</button></div>` : ""}`;
  openSheet(isNew ? "New section" : "Edit section", body, async (f) => {
    if (!f.name.trim()) return "Give the section a name.";
    const opt = (v) => (String(v).trim() === "" ? null : num(v));
    const out = { ...(isNew ? sec : sectionById(sec.id) || sec), name: f.name.trim(), type: f.type, icon: f.icon || "💳", color: f.color || sec.color,
      monthlyLimit: f.type !== "savings" ? opt(f.monthlyLimit) : null,
      goal: f.type === "savings" ? opt(f.goal) : null, currentValue: f.type === "savings" ? opt(f.currentValue) : null };
    if (isNew) out.order = Math.max(-1, ...state.sections.map((s) => s.order ?? 0)) + 1;
    if (!isNew && sec.type !== out.type && itemsOf(sec.id).length && !confirm("Changing the kind of section keeps its items but they may display differently. Continue?")) return "Not saved.";
    await data.save("sections", out);
    if (isNew) location.hash = `#/section/${out.id}`;
  }, isNew ? {} : {
    deleteLabel: "Delete section and its items",
    onDelete: async () => { await data.removeSection(sec.id); location.hash = sec.type === "savings" ? "#/savings" : "#/sections"; },
  });
  const typeSel = $("#sec-type", sheet);
  const sync = () => sheet.querySelectorAll("[data-for]").forEach((el) => (el.hidden = !el.dataset.for.split(" ").includes(typeSel.value)));
  typeSel.onchange = sync; sync();
  sheet.querySelectorAll("[data-icon]").forEach((b) => (b.onclick = () => ($("#sec-icon", sheet).value = b.dataset.icon)));
  sheet.querySelectorAll("[data-move]").forEach((b) => (b.onclick = () => moveSection(sec, +b.dataset.move)));
}

async function moveSection(sec, dir) {
  const list = sortedSections(sec.type);
  const i = list.findIndex((s) => s.id === sec.id), j = i + dir;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await Promise.all(list.map((s, k) => (s.order !== k ? data.save("sections", { ...s, order: k }) : null)));
  toast(dir < 0 ? "Moved up" : "Moved down");
}

function quickAdd() {
  const hasSpend = sortedSections("spending").length, hasSub = sortedSections("subscription").length, hasSave = sortedSections("savings").length;
  const r = route(), cur = r.page === "section" ? sectionById(r.id) : null;
  if (cur) return itemForm(null, cur.id, cur.type === "savings" ? "deposit" : undefined);
  openSheet("Add", `
    <div class="quick">
      ${hasSpend ? `<label>Expense in<select id="q-spend">${sectionOptions(["spending"])}</select></label><button type="button" class="btn block" data-q="spend">＋ Add expense</button>` : ""}
      ${hasSub ? `<label>Subscription in<select id="q-sub">${sectionOptions(["subscription"])}</select></label><button type="button" class="btn block" data-q="sub">＋ Add subscription</button>` : ""}
      ${hasSave ? `<label>Savings pot<select id="q-save">${sectionOptions(["savings"])}</select></label><button type="button" class="btn block" data-q="save">＋ Put money aside</button>` : ""}
      <button type="button" class="btn block ghost" data-q="income">＋ Add income</button>
      <button type="button" class="btn block ghost" data-q="section">＋ New section</button>
    </div>`, async () => {});
  $(".sheet-head .strong", sheet).hidden = true;
  sheet.querySelectorAll("[data-q]").forEach((b) => (b.onclick = () => {
    const q = b.dataset.q;
    const pick = { spend: "#q-spend", sub: "#q-sub", save: "#q-save" }[q];
    sheet.close();
    if (pick) itemForm(null, $(pick, sheet).value, q === "save" ? "deposit" : undefined);
    else if (q === "income") incomeForm();
    else sectionForm();
  }));
}

// ---------------- backup ----------------
async function doExport() {
  const json = JSON.stringify(data.exportData(), null, 2);
  const name = `budget-backup-${today()}.json`;
  const file = new File([json], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function doImport(file) {
  try {
    const d = JSON.parse(await file.text());
    const replace = confirm("Replace everything with this backup?\n\nOK = replace all current data\nCancel = add the backup to what's already here");
    await data.importData(d, { replace });
    toast("Backup imported");
  } catch (e) { toast(e.message || "Couldn't read that file"); }
}

// ---------------- events ----------------
function toast(msg) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.append(t); }
  t.textContent = msg; t.className = "show";
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), 2200);
}

document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const { act, id } = el.dataset;
  switch (act) {
    case "month": viewMonth = shiftMonth(viewMonth, +el.dataset.n); render(); break;
    case "quick-add": quickAdd(); break;
    case "new-section": sectionForm(null, el.dataset.type); break;
    case "edit-section": sectionForm(sectionById(id)); break;
    case "new-item": itemForm(null, el.dataset.section, el.dataset.kind); break;
    case "edit-item": itemForm(state.items.find((i) => i.id === id)); break;
    case "new-income": incomeForm(); break;
    case "edit-income": incomeForm(state.income.find((i) => i.id === id)); break;
    case "edit-payday": paydayForm(state.income.find((i) => i.id === id), el.dataset.date); break;
    case "currency": await data.saveSettings({ currency: el.dataset.c }); break;
    case "export": doExport(); break;
    case "import": $("#import-file").click(); break;
    case "sign-out": if (confirm("Sign out on this device?")) data.signOut(); break;
    case "reset":
      if (confirm("Delete ALL budget data on this device? This can't be undone.")) { localStorage.clear(); location.reload(); }
      break;
    case "reset-pw": {
      const email = $("#login-form")?.email.value.trim();
      if (!email) { renderLogin("Type your email above first, then tap Forgot password.", true); break; }
      try { await data.resetPassword(email); renderLogin("Password reset email sent.", false); } catch (err) { renderLogin(friendlyAuthError(err), true); }
      break;
    }
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "set-currency") data.saveSettings({ currency: e.target.value.trim() || "$" });
  if (e.target.id === "import-file" && e.target.files[0]) { doImport(e.target.files[0]); e.target.value = ""; }
});
sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });

window.addEventListener("hashchange", render);
data.subscribe(render);
render();
data.init();

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
