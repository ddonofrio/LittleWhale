// A harness node's trace, laid out like DeepSeek Harness's: each session (the harness's own agent first, then its
// subagents), each turn, each step, and what happened in it: what the agent was told, what it thought and said,
// and every tool call with its arguments and result. Also the window that shows one file of a run's environment.
// The events are DeepSeek Harness's session events, kept in the run's trace (web/trace-log.mjs).
import { traceTree } from "./trace.js";
import { desktop } from "/desktops.js";
import { openWindow } from "/window.js";

/** Pretty JSON when the text is JSON, else the text. */
function pretty(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** A section that opens on click, closed unless `open`. */
function fold(summary, body, { open = false, className = "" } = {}) {
  const details = element("details", `trace-fold ${className}`);
  details.open = open;
  details.append(element("summary", "", summary), body);
  return details;
}

function entryElement(entry) {
  switch (entry.kind) {
    case "system":
      return fold("System prompt", element("pre", "trace-pre", entry.text), { className: "trace-muted" });
    case "context":
      return fold(`Context: ${entry.label}`, element("pre", "trace-pre", entry.text), { className: "trace-muted" });
    case "user": {
      const el = element("div", "trace-user");
      el.append(element("span", "trace-who", "User"), element("div", "trace-text", entry.text));
      return el;
    }
    case "assistant": {
      const el = element("div", "trace-assistant");
      el.append(element("span", "trace-who", entry.model ? `Agent · ${entry.model}` : "Agent"));
      if (entry.thinking) el.append(fold("Thinking", element("pre", "trace-pre", entry.thinking), { className: "trace-muted" }));
      if (entry.text) el.append(element("div", "trace-text", entry.text));
      return el;
    }
    case "tool": {
      const body = element("div", "trace-tool-body");
      body.append(element("span", "trace-label", "Arguments"), element("pre", "trace-pre", pretty(entry.arguments)));
      body.append(element("span", "trace-label", entry.result === null ? "No result yet" : entry.error ? "Error" : "Result"));
      if (entry.result !== null) body.append(element("pre", `trace-pre${entry.error ? " failed" : ""}`, entry.result));
      const item = fold(`${entry.error ? "✕" : entry.result === null ? "…" : "✓"} ${entry.name}`, body, { className: `trace-tool${entry.error ? " failed" : ""}` });
      return item;
    }
    case "plan": {
      const list = element("ul", "trace-plan");
      const mark = { pending: "[ ]", in_progress: "[~]", completed: "[x]" };
      for (const todo of entry.todos) list.append(element("li", "", `${mark[todo.status] ?? "[ ]"} ${todo.content}`));
      return fold("Plan", list, { open: true });
    }
    default: {
      const note = element("div", "trace-note", entry.text);
      if (!entry.thinking) return note;
      const el = element("div", "trace-assistant");
      el.append(note, fold("Thinking", element("pre", "trace-pre", entry.thinking), { className: "trace-muted" }));
      return el;
    }
  }
}

const time = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
const seconds = (turn) => (turn.end && turn.start ? ` · ${Math.max(0, Math.round((turn.end - turn.start) / 1000))} s` : "");

/**
 * The trace of a harness node, as an element: sessions, turns (the latest open), steps, and their entries, the
 * newest first. `only` keeps one session: one agent, the node's own or a subagent.
 */
export function traceElement(events, rootId, { only = null } = {}) {
  const tree = traceTree(events, rootId).filter((session) => !only || session.id === only);
  const el = element("div", "trace");
  if (!tree.length) {
    el.append(element("p", "trace-empty", "Nothing has run here yet."));
    return el;
  }
  for (const session of tree) {
    const sessionEl = element("section", "trace-session");
    sessionEl.append(element("h4", "trace-session-title", session.root ? "Harness agent" : `Subagent${session.title ? `: ${session.title}` : ""}`));
    session.turns.forEach((turn, index) => {
      const steps = element("div", "trace-steps");
      for (const step of [...turn.steps].reverse()) {
        const stepEl = element("div", "trace-step");
        stepEl.append(element("span", "trace-step-title", `Step ${step.step}`));
        for (const entry of step.entries) stepEl.append(entryElement(entry));
        steps.append(stepEl);
      }
      const summary = `Turn ${turn.turn} · ${time(turn.start)}${seconds(turn)}${turn.end ? ` · ${turn.reason ?? "ended"}` : " · running"}`;
      sessionEl.prepend(fold(summary, steps, { open: index === session.turns.length - 1 && (session.root || Boolean(only)), className: "trace-turn" }));
    });
    sessionEl.prepend(sessionEl.querySelector(".trace-session-title"));
    el.append(sessionEl);
  }
  return el;
}

/** The URL of one file of a run's environment. */
export const fileUrl = (runId, path) => `/api/runs/${runId}/file?path=${encodeURIComponent(path)}`;

/** Open a window showing one file of a run's environment: text, an image, or a PDF. */
export async function openFileWindow(runId, path) {
  const win = openWindow({ id: `run-file-${runId}-${path}`, title: path.split("/").pop(), host: desktop() });
  const body = win.querySelector(".window-body");
  body.classList.add("run-file-body");
  const load = async () => {
    body.replaceChildren(element("p", "trace-empty", "Loading…"));
    const response = await fetch(fileUrl(runId, path), { cache: "no-store" }).catch(() => null);
    if (!response?.ok) {
      body.replaceChildren(element("p", "trace-empty", "This file can no longer be read."));
      return;
    }
    const type = response.headers.get("content-type") ?? "";
    const bar = element("div", "run-file-bar");
    const name = element("span", "run-file-path", path);
    const reload = element("button", "form-button", "Reload");
    reload.type = "button";
    reload.addEventListener("click", load);
    const open = element("a", "form-button", "Open raw");
    open.href = fileUrl(runId, path);
    open.target = "_blank";
    open.rel = "noopener";
    bar.append(name, reload, open);
    let view;
    if (type.startsWith("image/")) {
      view = element("img", "run-file-image");
      view.src = URL.createObjectURL(await response.blob());
      view.alt = path;
    } else if (type.startsWith("application/pdf")) {
      view = element("iframe", "run-file-frame");
      view.src = fileUrl(runId, path);
      view.title = path;
    } else if (type.startsWith("text/") || type.startsWith("application/json")) {
      view = element("pre", "run-file-text", await response.text());
    } else {
      view = element("p", "trace-empty", "This file is not text. Open it raw to download it.");
    }
    body.replaceChildren(bar, view);
  };
  await load();
}
