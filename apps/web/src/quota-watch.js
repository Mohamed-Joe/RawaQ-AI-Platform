// Warns when a free model's limit is almost used up or used up. The backend enforces the limits; this only tells the user.
import { S, notices, apiRequest, escapeHtml, navigate } from "./core.js";
import { icon } from "./icons.js";

const shown = new Set();
const log = [];
const names = { requestsPerMinute: "requests per minute", requestsPerDay: "requests per day", requestsPerMonth: "requests per month", tokensPerMinute: "tokens per minute", tokensPerDay: "tokens per day", tokensPerMonth: "tokens per month" };

function popup(items) {
  let box = document.querySelector("#quota-pop");
  if (!box) { box = document.createElement("aside"); box.id = "quota-pop"; box.className = "quota-pop"; box.setAttribute("role", "alert"); document.body.append(box); }
  box.innerHTML = `<button type="button" class="quota-close" aria-label="Close">×</button>${items.map((i) => `<div class="quota-item ${i.state === "EXHAUSTED" ? "bad" : "warn"}"><strong>${i.state === "EXHAUSTED" ? "Free limit reached" : "Free limit almost used"}</strong><span>${escapeHtml(i.provider)} · ${escapeHtml(i.model)}</span><small>${i.used} of ${i.allowed} ${escapeHtml(names[i.limit] || i.limit)} used${i.state === "EXHAUSTED" ? ". Requests are refused until it resets." : `, ${i.remaining} left.`}</small></div>`).join("")}`;
  box.querySelector(".quota-close").addEventListener("click", () => box.remove());
}

let alerts = [];

function drawBell() {
  const bell = document.querySelector("#notif-toggle"), list = document.querySelector("#notif-list");
  if (!bell || !list) return;
  const count = log.length + alerts.length + notices.length;
  const bad = log.filter((i) => i.state === "EXHAUSTED").length + alerts.filter((a) => a.bad).length;
  bell.dataset.count = String(count); bell.classList.toggle("has", count > 0); bell.classList.toggle("bad", bad > 0);
  bell.setAttribute("aria-label", count ? `Notifications, ${count}` : "Notifications");
  list.innerHTML = count ? notices.map((n) => `<div class="quota-item note"><strong>${escapeHtml(n.text)}</strong><span>${new Date(n.at).toLocaleTimeString()}</span></div>`).join("") + alerts.map((a) => `<a class="quota-item ${a.bad ? "bad" : "warn"}" href="${a.href}" data-notif><strong>${escapeHtml(a.title)}</strong><span>${escapeHtml(a.text)}</span></a>`).join("") + log.map((i) => `<a class="quota-item ${i.state === "EXHAUSTED" ? "bad" : "warn"}" href="/models" data-notif><strong>${i.state === "EXHAUSTED" ? "Free limit reached" : "Free limit almost used"}</strong><span>${escapeHtml(i.provider)} · ${escapeHtml(i.model)}</span><small>${i.used} of ${i.allowed} ${escapeHtml(names[i.limit] || i.limit)} used</small></a>`).join("") : `<p class="pd-empty">No notifications.</p>`;
}

async function readAlerts() {
  const next = [];
  try { for (const p of (await apiRequest("/api/v1/providers")).items) if (p.lastErrorCode) next.push({ bad: true, title: "Provider connection failed", text: `${p.displayName}: ${String(p.lastErrorCode).toLowerCase().replaceAll("_", " ")}`, href: `/providers/${encodeURIComponent(p.key)}` }); } catch { /* not allowed for this account */ }
  try { const n = (await apiRequest("/api/v1/approvals?status=PENDING")).items.length; if (n) next.push({ bad: false, title: "Approval needed", text: `${n} action${n === 1 ? " is" : "s are"} waiting for your approval`, href: "/workflows" }); } catch { /* not allowed for this account */ }
  alerts = next;
}

export function setupBell() {
  const bell = document.querySelector("#notif-toggle"), pop = document.querySelector("#notif-pop");
  if (!bell || !pop) return;
  bell.innerHTML = icon("bell", 18) + '<i class="notif-dot"></i>';
  bell.addEventListener("click", (e) => { e.stopPropagation(); const open = pop.classList.toggle("hidden") === false; bell.setAttribute("aria-expanded", String(open)); });
  document.addEventListener("click", (e) => { if (!e.target.closest?.(".notif")) pop.classList.add("hidden"); });
  pop.addEventListener("click", (e) => { const link = e.target.closest("[data-notif]"); if (!link) return; e.preventDefault(); pop.classList.add("hidden"); navigate(link.getAttribute("href")); });
  document.addEventListener("rawaq-notice", drawBell);
  drawBell();
}

export async function checkQuotas() {
  if (!S.authState) return;
  await readAlerts();
  let data;
  try { data = await apiRequest("/api/v1/models/warnings"); } catch { drawBell(); return; }
  const fresh = []; log.length = 0;
  for (const q of data.quotas || []) for (const l of q.limits || []) {
    if (l.state === "OK") continue;
    log.push({ provider: q.provider, model: q.model, ...l });
    const id = `${q.provider}|${q.model}|${l.limit}|${l.state}`;
    if (shown.has(id)) continue;
    shown.add(id); fresh.push({ provider: q.provider, model: q.model, ...l });
  }
  drawBell();
  if (fresh.length) popup(fresh);
}

export function startQuotaWatch() { setupBell(); void checkQuotas(); setInterval(checkQuotas, 60_000); }
