// The Schedules window of the desktop: the tasks the harnesses' agents scheduled, which the engine keeps and delivers
// when due, even after the run's window closed or the server restarted. Each says what it will ask, when it is next
// due, its run and harness, its status, and its last runs; Cancel removes it. A task due while its run has ended
// waits, and says so. GET /api/schedules lists them, DELETE /api/schedules/<id> cancels one. See web/README.md,
// "Schedules".
import { request } from "/api.js";
import { confirmDialog } from "/dialog.js";
import { openRunView } from "/runs.js";
import { openWindow, setWindowCloseHandler } from "/window.js";

const desktop = () => document.getElementById("desktop");
const REFRESH_MS = 5000;

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const when = (at) => (at ? new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—");

/** When a task comes due next: its first waiting occurrence, else its next time, else none. */
export function nextDue(task) {
  return task.due?.[0] ?? (task.status === "active" ? task.scheduledAt : null);
}

/** A task's status in the user's words. */
export function scheduleStatus(task) {
  if (task.waitingForRun) return "Due, waiting for a run that has ended";
  if (task.running) return "Running now";
  if (task.due?.length) return "Due";
  return { active: "Waiting for its time", paused: "Paused", ended: "Ended" }[task.status] ?? task.status;
}

/** How a recurrence reads, from its rule: "Once", or "Repeats" with the rule. */
function recurrence(rrule) {
  const rule = String(rrule ?? "").split("\n").find((line) => line.startsWith("RRULE:"))?.slice(6) ?? "";
  if (!rule || /COUNT=1(;|$)/.test(rule)) return "Once";
  const freq = /FREQ=(\w+)/.exec(rule)?.[1]?.toLowerCase();
  const every = /INTERVAL=(\d+)/.exec(rule)?.[1];
  return `Repeats ${every && every !== "1" ? `every ${every} ` : ""}${freq ? { minutely: "minutes", hourly: "hours", daily: "days", weekly: "weeks", monthly: "months", yearly: "years" }[freq] ?? freq : ""}`.trim();
}

/** Open the Schedules window, or bring it forward. */
export function openSchedules() {
  const win = openWindow({ id: "schedules", title: "Schedules", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(420, Math.min(760, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(300, Math.min(600, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("provider-form-body", "schedules-body");
  const list = element("div", "schedules-list");
  const note = element("p", "provider-form-note");
  body.append(note, list);
  let drawn = "";
  const load = async () => {
    let answer;
    try {
      answer = await request("GET", "/api/schedules");
    } catch (error) {
      note.textContent = `The schedules could not be read. ${error.message ?? ""}`;
      return;
    }
    const key = JSON.stringify(answer.schedules);
    if (key === drawn) return;
    drawn = key;
    note.textContent = answer.schedules.length ? "" : "No task is scheduled. An agent schedules one with its schedule tools when its harness lets it.";
    list.replaceChildren(...answer.schedules.map((task) => taskItem(task)));
  };
  const taskItem = (task) => {
    const item = element("section", "schedule");
    const head = element("div", "schedule-head");
    head.append(element("strong", "", task.title || task.id), element("span", `schedule-status${task.waitingForRun ? " waiting" : ""}`, scheduleStatus(task)));
    const facts = element("dl", "run-facts");
    const fact = (term, value) => facts.append(element("dt", "", term), value instanceof Node ? (() => {
      const dd = element("dd");
      dd.append(value);
      return dd;
    })() : element("dd", "", value));
    fact("Asks", task.prompt);
    fact("Next due", `${when(nextDue(task))} · ${recurrence(task.rrule)}`);
    if (task.run) {
      const open = element("button", "run-file", `${task.run.name} › ${task.harness?.label ?? ""}`);
      open.type = "button";
      open.addEventListener("click", () => openRunView(task.run.id));
      fact("Run", open);
    } else fact("Run", "A run that was forgotten");
    if (task.history?.length) fact("Last runs", task.history.slice(-5).reverse().map((entry) => `${when(entry.deliveredAt ?? entry.scheduledAt)}: ${entry.status}`).join("\n"));
    const cancel = element("button", "form-button", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", async () => {
      const yes = await confirmDialog({ title: `Cancel “${task.title || task.id}”?`, text: "The task is removed and never comes due again; a run it started goes on.", confirm: "Cancel the task", cancel: "Keep it" });
      if (!yes) return;
      await request("DELETE", `/api/schedules/${encodeURIComponent(task.id)}`).catch(() => {});
      load();
    });
    item.append(head, facts, cancel);
    return item;
  };
  load();
  const timer = setInterval(load, REFRESH_MS);
  setWindowCloseHandler(win, () => clearInterval(timer));
}

/** The Schedules icon: a clock. */
export function schedulesSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <circle cx="32" cy="34" r="24" fill="#3B21A0" stroke="#BDAAF1" stroke-width="3"/>
    <path d="M32 18v16l11 7" fill="none" stroke="#DDDDDD" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14 10 6 18M50 10l8 8" stroke="#BDAAF1" stroke-width="4" stroke-linecap="round"/></svg>`;
}
