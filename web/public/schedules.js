// Workspace and the Schedules location read the same tasks from the engine.
import { request } from "/api.js";
import { confirmDialog } from "/dialog.js";
import { openRunView } from "/runs.js";

const REFRESH_MS = 5000;

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export const scheduleTime = (at) => (at ? new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—");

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

/** Refresh while the view is open and immediately after a cancellation. */
export function watchSchedules(show, showError) {
  let version = 0;
  let timer;
  let previous;
  async function refresh() {
    clearTimeout(timer);
    const current = ++version;
    let answer;
    try {
      answer = await request("GET", "/api/schedules");
    } catch (error) {
      if (current !== version) return;
      previous = undefined;
      showError(error);
    }
    if (current !== version) return;
    if (answer) {
      const signature = JSON.stringify(answer.schedules);
      if (signature !== previous) show(answer.schedules);
      previous = signature;
    }
    timer = setTimeout(refresh, REFRESH_MS);
  }
  document.addEventListener("schedules-changed", refresh);
  refresh();
  return () => {
    version++;
    clearTimeout(timer);
    document.removeEventListener("schedules-changed", refresh);
  };
}

export function renderSchedules(list, _view, taskId) {
  list.className = "schedules-list";
  const note = element("p", "provider-form-note", "Loading schedules…");
  note.setAttribute("role", "status");
  list.before(note);

  function taskItem(task) {
    const item = element("li", "schedule");
    item.dataset.schedule = task.id;
    item.tabIndex = -1;
    const head = element("div", "schedule-head");
    head.append(element("strong", "", task.title || task.id), element("span", `schedule-status${task.waitingForRun ? " waiting" : ""}`, scheduleStatus(task)));
    const facts = element("dl", "run-facts");
    const fact = (term, value) => {
      const dd = element("dd");
      dd.append(value ?? "");
      facts.append(element("dt", "", term), dd);
    };
    fact("Asks", task.prompt);
    fact("Next due", `${scheduleTime(nextDue(task))} · ${recurrence(task.rrule)}`);
    if (task.run) {
      const open = element("button", "run-file", `${task.run.name} › ${task.harness?.label ?? ""}`);
      open.type = "button";
      open.addEventListener("click", () => openRunView(task.run.id));
      fact("Run", open);
    } else fact("Run", "A run that was forgotten");
    if (task.history?.length) fact("Last runs", task.history.slice(-5).reverse().map((entry) => `${scheduleTime(entry.deliveredAt ?? entry.scheduledAt)}: ${entry.status}`).join("\n"));
    const cancel = element("button", "form-button", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", async () => {
      const yes = await confirmDialog({ title: `Cancel “${task.title || task.id}”?`, text: "The task is removed and never comes due again; a run it started goes on.", confirm: "Cancel the task", cancel: "Keep it" });
      if (!yes) return;
      try {
        await request("DELETE", `/api/schedules/${encodeURIComponent(task.id)}`);
        document.dispatchEvent(new Event("schedules-changed"));
      } catch (error) {
        note.textContent = `Could not cancel the task. ${error.message}`;
      }
    });
    item.append(head, facts, cancel);
    return item;
  }
  return watchSchedules((tasks) => {
    note.textContent = tasks.length ? "" : "No task is scheduled. Agents can schedule tasks when their harness allows it.";
    list.replaceChildren(...tasks.map(taskItem));
    if (taskId) {
      list.querySelector(`[data-schedule="${CSS.escape(taskId)}"]`)?.focus();
      taskId = undefined;
    }
  }, (error) => {
    note.textContent = `The schedules could not be read. ${error.message}`;
  });
}
