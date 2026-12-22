// A run's canvas: the journal on the left, the workflow as it was launched in the middle, with the agents of each
// harness as a tree of boxes beside it, and on the right the properties of what is selected, its statistics first.
// Both side panels resize by dragging their inner edge and fold to a thin bar; only the journal is open at first.
// The journal shows the plan at the top, when an agent has a planner (run-plan.js), then what is happening now: what
// the models are writing as they write it, then the messages, the newest first, with what the planners did among them
// (planner-item.js) and the pictures the agents were shown (run-pictures.js). With nothing selected it is the run's;
// with harnesses or agents selected, theirs. A click selects a node or an agent, Cmd or Ctrl and a click adds it to the
// selection or takes it out; a harness stands for all its agents. Writing goes to one selected agent, or to the run with
// nothing selected. A right click on a node, an agent, or the canvas offers what can be done to it now. The agents fill
// the empty space of the canvas (agent-tree.js); when they do not fit, it is moved by dragging its background, by the
// wheel, by touch, and by the keys, and what is looked at stays in its place while agents arrive.
// See web/README.md, "Runs".
import { layoutMap } from "/agent-tree.js";
import { arrowPath } from "/arrows.js";
import { agentSvg } from "/agents.js";
import { request } from "/api.js";
import { desktop } from "/desktops.js";
import { harnessSvg } from "/harnesses.js";
import { drawEntries } from "/live-thread.js";
import { openMenu } from "/menu.js";
import { renderMarkdown } from "/markdown.js";
import { costText, liveControls as liveOf } from "/harness-options.js";
import { composerHtml, composerMode, interactionItem, messageBody, messageItem, queueItems, typingItem, wireComposer } from "/run-chat.js";
import { changesElement, controlsElement, nodeCommand } from "/run-controls.js";
import { LEAD } from "/plan-outline.js";
import { foldLooks, plannerActs } from "/planner-acts.js";
import { plannerItems } from "/planner-item.js";
import { runPictures } from "/run-pictures.js";
import { runPlan } from "/run-plan.js";
import { runShown } from "/run-shown.js";
import { openFileWindow, traceElement } from "/run-trace.js";
import { openRun, runStatus, watchRuns } from "/runs.js";
import { harnessChat } from "/trace.js";
import { CONTEXT_PARTS, sessionContext, sumContexts, traceStats } from "/trace-stats.js";
import { NODE, userSvg } from "/workflows.js";
import { openWindow, setWindowCloseHandler } from "/window.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const DRAG = 4; // how far the pointer goes, in pixels, before a press on the canvas moves it
const POLL_MS = 3000;
const LIVE_MS = 800;
const PANELS = { key: "littlewhale-run-view-panels", min: 200, bar: 26 };
const DEFAULT_PANELS = { chat: { open: true, width: 380 }, properties: { open: false, width: 380 } };

const labelOf = (run, id) => run.workflow.nodes.find((node) => node.id === id)?.label ?? id;
const names = (run, ids) => ids.map((id) => labelOf(run, id)).join(", ");
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Send a request and return {ok, body}, so the server's reason for refusing can be shown. */
async function call(method, url, body) {
  const response = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { ok: response.ok, body: await response.json().catch(() => ({})) };
}

function readPanels() {
  try {
    const saved = JSON.parse(localStorage.getItem(PANELS.key) ?? "null");
    return { chat: { ...DEFAULT_PANELS.chat, ...saved?.chat }, properties: { ...DEFAULT_PANELS.properties, ...saved?.properties } };
  } catch {
    return structuredClone(DEFAULT_PANELS);
  }
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** "12,345" or "1.2M". */
export function formatTokens(n) {
  if (!Number.isFinite(n)) return "–";
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`;
  if (n >= 1e5) return `${Math.round(n / 1000)}K`;
  return n.toLocaleString("en");
}

/** "850 ms", "4.2 s", or "3m 12s". */
export function formatTime(ms) {
  if (!Number.isFinite(ms)) return "–";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** The statistics of model calls, as the top of the properties panel shows them; what is zero or unknown is left out. */
export function statsElement(stats) {
  const el = element("section", "run-stats");
  if (!stats?.calls) {
    el.append(element("p", "run-properties-empty", "No model calls yet."));
    return el;
  }
  const t = stats.tokens;
  const approx = t.estimated ? "≈ " : "";
  const tile = (label, value, detail = "") => {
    const box = element("div", "run-stat");
    box.append(element("span", "run-stat-value", value), element("span", "run-stat-label", label));
    if (detail) box.title = detail;
    return box;
  };
  const tiles = element("div", "run-stat-tiles");
  if (t.total) tiles.append(tile("tokens in all", formatTokens(t.total)));
  if (stats.times.tokensPerSecond) tiles.append(tile("tokens/s", Math.round(stats.times.tokensPerSecond).toLocaleString("en"), "Output tokens over the time the models spent writing them"));
  if (Number.isFinite(stats.times.firstToken)) tiles.append(tile("first token", formatTime(stats.times.firstToken), "Median time from the start of a step to the model's first chunk"));
  if (Number.isFinite(stats.times.call)) tiles.append(tile("per call", formatTime(stats.times.call), "Median time from the start of a step to the model's last chunk"));
  if (tiles.childElementCount) el.append(tiles);

  const output = [
    { kind: "thinking", label: "Thinking", value: t.reasoning, approx },
    { kind: "text", label: "Messages", value: t.text, approx },
    { kind: "tools", label: "Tool calls", value: t.tools, approx },
  ].filter((part) => part.value);
  const prompt = [
    { kind: "fresh", label: "New input", value: t.input },
    { kind: "cached", label: "Read from cache", value: t.cacheRead },
    { kind: "written", label: "Written to cache", value: t.cacheWrite },
  ].filter((part) => part.value);
  if (output.length) el.append(barGroup(`Output · ${formatTokens(t.output)}`, output, t.output));
  if (prompt.length) el.append(barGroup(`Prompts · ${formatTokens(t.prompt)}`, prompt, t.prompt));
  if (t.estimated && output.length) el.append(element("p", "run-stat-note", "≈ The provider counts output as a whole; it is split by the characters of each part."));

  const facts = element("dl", "run-facts run-stat-facts");
  const fact = (term, value) => facts.append(element("dt", "", term), element("dd", "", value));
  const turns = stats.turns ? `, ${stats.turns} turn${stats.turns === 1 ? "" : "s"}` : "";
  fact("Model calls", `${stats.calls.toLocaleString("en")}${stats.steps ? ` in ${stats.steps.toLocaleString("en")} steps` : ""}${turns}`);
  if (stats.toolCalls) fact("Tool calls", `${stats.toolCalls.toLocaleString("en")}${stats.toolErrors ? `, ${stats.toolErrors} failed` : ""}`);
  if (stats.agents > 1) fact("Agents", String(stats.agents));
  if (stats.times.model) fact("In the model", formatTime(stats.times.model));
  if (stats.times.generation) fact("Writing", formatTime(stats.times.generation));
  if (stats.times.tools) fact("In tools", `${formatTime(stats.times.tools)}${stats.times.tool ? ` (median ${formatTime(stats.times.tool)})` : ""}`);
  if (stats.times.wall) fact("From first to last", formatTime(stats.times.wall));
  const models = Object.entries(stats.models).filter(([, use]) => use.calls);
  for (const [model, use] of models) {
    const parts = [`${use.calls} call${use.calls === 1 ? "" : "s"}`, use.prompt ? `${formatTokens(use.prompt)} in` : "", use.output ? `${formatTokens(use.output)} out` : ""].filter(Boolean);
    fact(models.length > 1 ? model : `Model · ${model}`, parts.join(", "));
  }
  const tools = Object.entries(stats.tools).filter(([, count]) => count).sort((a, b) => b[1] - a[1]);
  if (tools.length) fact("Tools used", tools.slice(0, 8).map(([name, count]) => `${name} ${count}`).join(" · "));
  el.append(facts);
  return el;
}

/** A heading, a bar of colored parts, and a row for each part: its tokens and, when `share` is given, its share. */
function barGroup(title, parts, total, share = null) {
  const box = element("div", "run-stat-group");
  const head = element("h5", "");
  if (Array.isArray(title)) {
    head.classList.add("run-stat-head");
    head.append(element("span", "", title[0]), element("span", "run-stat-num", title[1]));
  } else head.textContent = title;
  const bar = element("div", "run-stat-bar");
  for (const part of parts) {
    const span = element("span", `run-stat-bar-part ${part.kind}`);
    span.style.flexGrow = String(part.value);
    span.title = `${part.label}: ${formatTokens(part.value)} (${percent(part.value, share ?? total)})`;
    bar.append(span);
  }
  box.append(head, bar);
  for (const part of parts) {
    const row = element("div", "run-stat-row");
    const numbers = element("span", "run-stat-nums");
    numbers.append(element("span", "run-stat-num", `${part.approx ?? ""}${formatTokens(part.value)}`));
    if (share) numbers.append(element("span", "run-stat-share", part.noShare ? "—" : percent(part.value, share)));
    row.append(element("span", `run-stat-key ${part.kind}`, part.label), numbers);
    box.append(row);
  }
  return box;
}

/** "18%", or "0.3%" under one percent. */
function percent(value, total) {
  if (!total) return "–";
  const share = (value / total) * 100;
  if (share > 0 && share < 0.1) return "<0.1%";
  return share < 1 ? `${share.toFixed(1)}%` : `${Math.round(share)}%`;
}

/**
 * What fills the context: with one agent, its window: the share used, a bar, each part against the window, the
 * buffer kept free for compacting, and the free space; with several, the parts of all their contexts added up, each
 * against their total. What is zero is left out.
 */
export function contextElement(context) {
  const el = element("section", "run-stats run-context");
  if (!context?.used) return null;
  const one = context.sessions === 1 && context.window > 0;
  const parts = CONTEXT_PARTS.map((part) => ({ kind: `ctx-${part.id}`, label: part.label, value: context.parts[part.id], approx: "≈ " })).filter((part) => part.value);
  if (one) {
    const window = context.window;
    const at = context.compaction?.auto && context.compaction.at ? context.compaction.at : null;
    const buffer = at ? Math.max(0, window - at) : 0;
    const free = Math.max(0, window - context.used - buffer);
    const all = [...parts];
    if (buffer) all.push({ kind: "ctx-buffer", label: "Autocompact buffer", value: buffer });
    if (free) all.push({ kind: "ctx-free", label: "Free space", value: free });
    const group = barGroup([`${percent(context.used, window)} used`, `${formatTokens(context.used)} / ${formatTokens(window)}`], all, window, window);
    group.classList.add("run-context-window");
    el.append(group);
    const facts = element("dl", "run-facts run-stat-facts");
    const fact = (term, value) => facts.append(element("dt", "", term), element("dd", "", value));
    if (at) fact("Compacts at", `${formatTokens(at)} (${context.compaction.thresholdPercent}%), ${STRATEGY[context.compaction.strategy] ?? context.compaction.strategy}`);
    else if (context.compaction) fact("Compacts", "Not on its own");
    if (context.compactions) fact("Compacted", `${context.compactions} time${context.compactions === 1 ? "" : "s"}`);
    if (context.model) fact("Model", context.model);
    if (context.measured) fact("Last prompt", `${formatTokens(context.measured)}, as the provider counted it`);
    el.append(facts);
    for (const [kind, label] of [["tools", "Tools"], ["memory", "Memory"], ["context", "Added context"]]) {
      const items = context.items?.[kind] ?? [];
      if (!items.length) continue;
      const fold = element("details", "run-context-items");
      fold.append(element("summary", "", `${label} · ${items.length}`));
      const list = element("ul", "");
      for (const item of items) {
        const li = element("li", "");
        li.append(element("span", "run-context-item-name", item.name ?? (item.text ? `${item.label}: ${item.text}` : item.label)), element("span", "run-stat-num", `≈ ${formatTokens(item.tokens)}`));
        list.append(li);
      }
      fold.append(list);
      el.append(fold);
    }
  } else {
    const title = context.sessions === 1 ? "Context" : `${context.sessions} agents' contexts`;
    el.append(barGroup([title, `≈ ${formatTokens(context.used)}`], parts, context.used, context.used));
    if (context.compactions) {
      const facts = element("dl", "run-facts run-stat-facts");
      facts.append(element("dt", "", "Compacted"), element("dd", "", `${context.compactions} time${context.compactions === 1 ? "" : "s"}`));
      el.append(facts);
    }
  }
  el.append(element("p", "run-stat-note", one && context.measured
    ? "≈ The parts are priced at four characters a token and scaled to the prompt the provider counted at the last call."
    : "≈ The parts are priced at four characters a token."));
  return el;
}
const STRATEGY = { summary: "summarizing the older turns", rolling: "dropping the oldest turns", checkpoint: "keeping only the latest turn", middleOut: "dropping turns from the middle", "by-provider": "as its provider suits" };

/** What one agent's model is writing now: its thinking, its text, and the tool calls it is writing. */
function liveItem(label, stream) {
  const li = element("li", "run-message from-harness run-live");
  const body = element("div", "run-message-body");
  body.append(element("span", "run-message-meta", `${label} · writing now · step ${stream.step}`));
  if (stream.reasoning) {
    const thinking = element("div", "run-live-thinking", stream.reasoning.slice(-1200));
    body.append(thinking);
  }
  if (stream.text) {
    const text = element("div", "run-message-text md");
    text.append(renderMarkdown(stream.text));
    body.append(text);
  }
  for (const tool of stream.tools ?? []) {
    const box = element("div", "run-live-tool");
    box.append(element("span", "run-live-tool-name", `⚙ ${tool.name || "tool"}`), element("pre", "run-live-tool-args", tool.arguments.slice(-1500)));
    body.append(box);
  }
  if (!stream.reasoning && !stream.text && !stream.tools?.length) {
    const typing = element("span", "run-typing");
    typing.append(element("i"), element("i"), element("i"));
    body.append(typing);
  }
  li.append(body);
  return li;
}

/**
 * Open a run's canvas. `initial` is the run as the caller has it, shown until the watched list holds it;
 * `host`, the desktop it opens on, is the one shown unless given.
 */
export function openRunView(runId, initial = null, host = desktop()) {
  const win = openWindow({ id: `run-view-${runId}`, title: "Run", host });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(640, Math.min(1400, host.clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(360, Math.min(820, host.clientHeight - win.offsetTop - 24))}px`;
  const stop = mountRun(body, runId, { initial, onRun: (run) => (win.querySelector(".window-title").textContent = run.name) });
  setWindowCloseHandler(win, stop);
}

/** The runs shown as a chat now, each with the element it is in: the user hears of them there (desktop.js). */
const chats = new Map();
/** The element a run is shown in as a chat, or null. */
export const chatOf = (runId) => chats.get(runId) ?? null;

/**
 * Draw a run in `body` and keep it current; returns what stops that. `onRun` hears the run at each change. With
 * `chat`, only the conversation shows, as a chat: the plan in a line above it, the newest message last, the composer under it, and of the agents
 * only the ones that talk with the user, with how many subagents are at work beside what each is doing.
 */
export function mountRun(body, runId, { initial = null, chat = false, onRun = () => {} } = {}) {
  body.classList.add("run-view");
  body.classList.toggle("run-as-chat", chat);
  body.innerHTML = `
    <div class="run-view-bar"><span class="run-view-status"></span><span class="workflow-hint"></span>
      <div class="run-views" role="group" aria-label="Run view">
        <button type="button" data-view="chat">Journal</button>
        <button type="button" data-view="canvas">Canvas</button>
        <button type="button" data-view="properties">Properties</button>
      </div>
    </div>
    <section class="run-chat run-panel" data-panel="chat" aria-label="Journal">
      <div class="run-panel-head"><p class="run-chat-title"></p><button type="button" class="run-panel-fold" aria-label="Fold the journal" title="Fold">‹</button></div>
      ${composerHtml()}
      <p class="run-chat-note"></p>
      <div class="run-chat-log"><ol class="run-chat-thread"></ol></div>
    </section>
    <button type="button" class="run-panel-bar" data-panel="chat" title="Open the journal"><span>Journal</span></button>
    <div class="run-resizer" data-panel="chat" title="Drag to resize"></div>
    <div class="workflow-canvas run-canvas" tabindex="0" role="group" aria-label="Map of the run">
      <div class="workflow-stage">
        <svg class="workflow-edges"><defs>
          <marker id="run-arrow-${runId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#BDAAF1"/></marker>
        </defs><g data-part="edges"></g><g data-part="agent-edges"></g></svg>
      </div>
    </div>
    <div class="run-resizer" data-panel="properties" title="Drag to resize"></div>
    <button type="button" class="run-panel-bar" data-panel="properties" title="Open the properties"><span>Properties</span></button>
    <aside class="run-properties run-panel" data-panel="properties" aria-label="Properties">
      <div class="run-panel-head"><p class="run-chat-title">Properties</p><button type="button" class="run-panel-fold" aria-label="Fold the properties" title="Fold">›</button></div>
      <div class="run-properties-body"></div>
    </aside>`;
  const canvas = body.querySelector(".run-canvas");
  const stage = body.querySelector(".workflow-stage");
  const edgeLayer = body.querySelector('[data-part="edges"]');
  const agentEdgeLayer = body.querySelector('[data-part="agent-edges"]');
  const panel = body.querySelector(".run-properties-body");
  const log = body.querySelector(".run-chat-log");
  const thread = body.querySelector(".run-chat-thread");
  const shown = runShown(runId);
  const pictures = runPictures(runId);
  const note = body.querySelector(".run-chat-note");
  // What the planners did is entries of the journal; a chat, which is the conversation, has the plan's line alone.
  const plan = runPlan(runId, { onActs: () => run && !chat && redrawThread() });
  const plannerItem = plannerItems();
  let actsDrawn = null;
  note.after(plan.element);
  const composer = body.querySelector(".run-composer");
  const textarea = composer.elements.text;
  const nodeElements = new Map();
  const edgeElements = new Map();
  const agentElements = new Map(); // sessionId -> element
  let agentBoxes = new Map(); // sessionId -> its box on the canvas
  let home = { x: 0, y: 0 }; // where the canvas is looked at until the user moves it
  let run = null;
  let drawnWorkflow = "";
  let drawnThread = "";
  let drawnPanel = "";
  let drawnAgents = "";
  // What is selected: harness and user nodes, agents, or one arrow. Nothing selected is the whole run.
  let selection = [];
  let files = { folder: null, files: [] };
  let traces = {}; // harness node id -> its trace, for the nodes the selection needs
  let insight = { stats: null, nodes: {} };
  let live = {};
  let places = { logGroups: [], environments: [] };
  // The saved harnesses, for the controls each harness node offers, and the option registry, for their words.
  let harnesses = [];
  let registry = null;
  request("GET", "/api/harnesses").then((answer) => ((harnesses = answer.harnesses), (drawnPanel = ""), run && drawPanel()), () => {});
  request("GET", "/api/harness/options").then((answer) => (registry = answer), () => {});
  const harnessOf = (node) => harnesses.find((item) => item.id === node?.harnessId) ?? null;
  const attachmentUrl = (item) => `/api/runs/${runId}/attachment?id=${encodeURIComponent(item.id)}`;

  // ---- The side panels: resized by dragging, folded to a bar; only the journal is open at first ----

  const panels = readPanels();
  let compactView = "chat";
  const switches = body.querySelectorAll(".run-views button");
  const isCompact = () => chat || body.clientWidth <= 680;
  const panelOpen = (name) => isCompact() ? compactView === name : panels[name].open;

  function layoutPanels() {
    const compact = isCompact();
    body.classList.toggle("compact", compact);
    const column = (name) => panels[name].open
      ? `minmax(${PANELS.min}px, ${Math.max(PANELS.min, panels[name].width)}px)`
      : `${PANELS.bar}px`;
    const resizer = (name) => panels[name].open ? "5px" : "0";
    body.style.gridTemplateColumns = compact ? "minmax(0, 1fr)"
      : `${column("chat")} ${resizer("chat")} minmax(160px, 1fr) ${resizer("properties")} ${column("properties")}`;
    canvas.hidden = compact && compactView !== "canvas";
    for (const name of ["chat", "properties"]) {
      body.querySelector(`.run-panel[data-panel="${name}"]`).hidden = !panelOpen(name);
      body.querySelector(`.run-panel-bar[data-panel="${name}"]`).hidden = compact || panels[name].open;
      body.querySelector(`.run-resizer[data-panel="${name}"]`).hidden = compact || !panels[name].open;
    }
    for (const button of switches) button.setAttribute("aria-pressed", String(button.dataset.view === compactView));
    drawPanel();
  }
  function savePanels() {
    localStorage.setItem(PANELS.key, JSON.stringify(panels));
  }
  function setPanel(name, open) {
    if (isCompact()) compactView = open ? name : "canvas";
    else {
      panels[name].open = open;
      savePanels();
    }
    layoutPanels();
  }
  for (const button of switches) button.onclick = () => setPanel(button.dataset.view, true);
  for (const fold of body.querySelectorAll(".run-panel-fold")) fold.addEventListener("click", () => setPanel(fold.closest(".run-panel").dataset.panel, false));
  for (const bar of body.querySelectorAll(".run-panel-bar")) bar.addEventListener("click", () => setPanel(bar.dataset.panel, true));
  for (const resizer of body.querySelectorAll(".run-resizer")) {
    resizer.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      const name = resizer.dataset.panel;
      const startX = event.clientX;
      const startWidth = panels[name].width;
      resizer.setPointerCapture(event.pointerId);
      const move = (moved) => {
        const delta = moved.clientX - startX;
        panels[name].width = Math.max(PANELS.min, startWidth + (name === "chat" ? delta : -delta));
        layoutPanels();
      };
      const up = () => {
        savePanels();
        resizer.removeEventListener("pointermove", move);
        resizer.removeEventListener("pointerup", up);
        resizer.removeEventListener("pointercancel", up);
      };
      resizer.addEventListener("pointermove", move);
      resizer.addEventListener("pointerup", up);
      resizer.addEventListener("pointercancel", up);
    });
  }
  layoutPanels();

  // ---- The workflow and the subagents hanging from its harnesses ----

  function drawWorkflow(workflow) {
    for (const el of nodeElements.values()) el.remove();
    nodeElements.clear();
    edgeElements.clear();
    for (const node of workflow.nodes) {
      const el = document.createElement("div");
      el.className = "workflow-node run-node";
      el.dataset.kind = node.kind;
      el.tabIndex = 0;
      el.innerHTML = `<span class="workflow-node-icon"></span><span class="workflow-node-text"><span class="workflow-node-label"></span><span class="workflow-node-detail"></span></span><span class="workflow-start">Start</span>`;
      el.querySelector(".workflow-node-icon").innerHTML = node.kind === "user" ? userSvg() : harnessSvg();
      el.querySelector(".workflow-node-label").textContent = node.label;
      el.classList.toggle("start", node.id === workflow.startId);
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      const item = { kind: "node", id: node.id };
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        select(item, { toggle: event.metaKey || event.ctrlKey });
      });
      el.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!isSelected(item)) select(item);
        nodeMenu(node, event);
      });
      el.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select(item, { toggle: event.metaKey || event.ctrlKey });
        }
      });
      stage.append(el);
      nodeElements.set(node.id, el);
    }
    const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
    const keys = new Set(workflow.edges.map((edge) => `${edge.from}>${edge.to}`));
    edgeLayer.replaceChildren(
      ...workflow.edges.map((edge) => {
        const twoWay = edge.from !== edge.to && (keys.has(`${edge.to}>${edge.from}`) || (edge.on === "plan" && keys.has(`${edge.from}>${edge.to}`)));
        const group = arrowGroup(byId.get(edge.from), byId.get(edge.to), twoWay);
        // An arrow that carries the approved plan is drawn dashed, and one that starts a new conversation dotted, as on
        // the workflow's canvas.
        if (edge.on === "plan") group.querySelector(".workflow-edge").classList.add("plan");
        else if (edge.fresh) group.querySelector(".workflow-edge").classList.add("fresh");
        group.addEventListener("click", (event) => {
          event.stopPropagation();
          select({ kind: "edge", from: edge.from, to: edge.to });
        });
        edgeElements.set(`${edge.from}>${edge.to}`, group);
        return group;
      }),
    );
  }

  /** An arrow from one box to another, shifted aside when one goes back the other way; a loop from a box to itself. */
  function arrowGroup(a, b, twoWay, className = "run-edge") {
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", className);
    const boxOf = (box) => ({ x: box.x, y: box.y, ...sizeOf(box) });
    const d = arrowPath(boxOf(a), boxOf(b), { self: a === b, shift: twoWay ? 6 : 0 });
    // A wide, invisible line under the arrow makes it easy to click.
    const hit = document.createElementNS(SVG_NS, "path");
    hit.setAttribute("class", "run-edge-hit");
    hit.setAttribute("d", d);
    const line = document.createElementNS(SVG_NS, "path");
    line.setAttribute("class", "workflow-edge");
    line.setAttribute("d", d);
    line.setAttribute("marker-end", `url(#run-arrow-${runId})`);
    group.append(hit, line);
    return group;
  }

  /**
   * The agents of each harness node, as a tree of boxes in the empty space of the canvas: an arrow from the harness to
   * its own agent, and a line from each agent to the subagents it launched. Drawn again when an agent arrives and when
   * the canvas changes size; the boxes already there only move.
   */
  function drawAgents() {
    const area = { width: canvas.clientWidth, height: canvas.offsetHeight };
    // A canvas that is not shown has no size: it is laid out once it is.
    if (!run || !area.width || !area.height) return;
    const teams = run.workflow.nodes.filter((node) => node.kind === "harness" && insight.nodes[node.id]?.agents.length).map((node) => ({ node: node.id, agents: insight.nodes[node.id].agents }));
    const key = JSON.stringify([area, run.workflow.nodes.map((node) => [node.id, node.x, node.y]), teams.map(({ node, agents }) => [node, agents.map((agent) => [agent.id, agent.parent, agent.label, agent.agentName, agent.model])])]);
    if (key === drawnAgents) return markAgents();
    drawnAgents = key;
    const nodes = run.workflow.nodes.map((node) => ({ id: node.id, kind: node.kind, x: node.x, y: node.y, width: NODE.width, height: NODE.height }));
    const map = layoutMap({ area, nodes, teams });
    const keep = lookedAt(area);
    for (const [id, el] of agentElements) {
      if (map.agents.has(id)) continue;
      el.remove();
      agentElements.delete(id);
    }
    const arrows = [];
    for (const { node, agents } of teams) {
      for (const agent of agents) {
        const box = map.agents.get(agent.id);
        if (!box) continue;
        const el = agentElements.get(agent.id) ?? agentBox(nodeOf(node), agent);
        nameAgent(el, agent);
        el.style.left = `${box.x}px`;
        el.style.top = `${box.y}px`;
        if (agent.root) arrows.push(arrowGroup(nodes.find((each) => each.id === node), box, false, "run-edge run-agent-edge"));
      }
    }
    stage.style.width = `${map.width}px`;
    stage.style.height = `${map.height}px`;
    agentEdgeLayer.replaceChildren(
      ...arrows,
      ...map.lines.map(({ path }) => {
        const line = document.createElementNS(SVG_NS, "path");
        line.setAttribute("class", "run-agent-line");
        line.setAttribute("d", path);
        return line;
      }),
    );
    agentBoxes = map.agents;
    home = map.home;
    keep();
    markAgents();
  }

  /**
   * What the user looks at on the canvas, so that a new layout leaves it in its place: returns what scrolls the canvas
   * there once the layout is drawn. What did not move scrolls nothing, as that would cut short a scroll of the user's.
   * Until the user moves the canvas, it is where the canvas starts; afterwards, the node or the agent nearest the
   * middle, or the one selected while it is in sight.
   */
  function lookedAt(area) {
    const from = { x: canvas.scrollLeft, y: canvas.scrollTop };
    const follow = (was, now) => (was.x !== now.x || was.y !== now.y) && canvas.scrollTo(from.x + now.x - was.x, from.y + now.y - was.y);
    const start = home;
    if (Math.abs(from.x - home.x) < 2 && Math.abs(from.y - home.y) < 2) return () => follow(start, home);
    const middle = (box, size, side, start) => box[side] + box[size] / 2 - start - area[size] / 2;
    const away = ([, box]) => Math.hypot(middle(box, "width", "x", from.x), middle(box, "height", "y", from.y));
    const inSight = ([, box]) => Math.abs(middle(box, "width", "x", from.x)) < area.width / 2 && Math.abs(middle(box, "height", "y", from.y)) < area.height / 2;
    const all = [...run.workflow.nodes.map((node) => [node.id, { x: node.x, y: node.y, ...sizeOf(node) }]), ...agentBoxes];
    const chosen = all.find((entry) => inSight(entry) && (agentElements.get(entry[0]) ?? nodeElements.get(entry[0]))?.classList.contains("selected"));
    const [id, was] = chosen ?? all.reduce((best, entry) => (away(entry) < away(best) ? entry : best));
    // A node never moves, and an agent that is gone leaves the canvas where it is.
    return () => follow(was, agentBoxes.get(id) ?? was);
  }

  /** One agent's box: its icon, its name, its task, and what it is doing; it selects like a node. */
  function agentBox(node, agent) {
    const el = document.createElement("div");
    el.className = `run-agent${agent.root ? " lead" : ""}`;
    el.tabIndex = 0;
    el.dataset.session = agent.id;
    el.innerHTML = `<span class="run-agent-icon"></span><span class="run-agent-text"><span class="run-agent-label"></span><span class="run-agent-task"></span><span class="run-agent-detail"></span></span>`;
    el.querySelector(".run-agent-icon").innerHTML = agentSvg();
    const item = { kind: "agent", node: node.id, session: agent.id };
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      select(item, { toggle: event.metaKey || event.ctrlKey });
    });
    el.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(item, { toggle: event.metaKey || event.ctrlKey });
      }
    });
    el.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!isSelected(item)) select(item);
      agentMenu(nodeOf(node.id), agentOf(node.id, agent.id) ?? agent, event);
    });
    stage.append(el);
    agentElements.set(agent.id, el);
    return el;
  }

  /** Write an agent's name and task in its box: what it is called may be known only after it was launched. */
  function nameAgent(el, agent) {
    const name = agentName(agent);
    const task = agent.root ? "Harness agent" : agent.label;
    el.querySelector(".run-agent-label").textContent = name;
    el.querySelector(".run-agent-task").textContent = task;
    el.title = `${name} · ${task}${agent.model ? `\n${agent.model}` : ""}`;
  }

  function markAgents() {
    for (const [nodeId, node] of Object.entries(insight.nodes)) {
      for (const agent of node.agents) {
        const el = agentElements.get(agent.id);
        if (!el) continue;
        const writing = Boolean(live[nodeId]?.[agent.id]);
        el.classList.toggle("working", run.status === "running" && (agent.active || writing));
        el.classList.toggle("selected", isSelected({ kind: "agent", node: nodeId, session: agent.id }));
        const calls = agent.stats?.calls ?? 0;
        el.querySelector(".run-agent-detail").textContent = writing ? "Writing" : agent.active ? "Working" : calls ? `Done · ${calls} call${calls === 1 ? "" : "s"}` : "Done";
      }
    }
  }

  // ---- What is selected ----

  const itemKey = (item) => (item.kind === "node" ? `node:${item.id}` : item.kind === "agent" ? `agent:${item.session}` : `edge:${item.from}>${item.to}`);
  const isSelected = (item) => selection.some((each) => itemKey(each) === itemKey(item));
  const nodeOf = (id) => run?.workflow.nodes.find((node) => node.id === id) ?? null;
  const agentOf = (nodeId, sessionId) => insight.nodes[nodeId]?.agents.find((agent) => agent.id === sessionId) ?? null;
  /** How the journal names an agent: its harness, then the agent when it is a subagent. */
  const agentLabel = (nodeId, sessionId) => {
    const agent = agentOf(nodeId, sessionId);
    const node = nodeOf(nodeId);
    return agent && !agent.root ? `${node?.label ?? nodeId} › ${agentName(agent)}` : (node?.label ?? nodeId);
  };
  /** What the selection is called in the panels' titles. */
  const itemLabel = (item) => {
    if (item.kind === "node") return nodeOf(item.id)?.label ?? item.id;
    if (item.kind === "edge") return `${labelOf(run, item.from)} → ${labelOf(run, item.to)}`;
    const agent = agentOf(item.node, item.session);
    return agent ? `${nodeOf(item.node)?.label ?? item.node} › ${agentName(agent)}` : agentLabel(item.node, item.session);
  };

  /** The harness nodes whose traces the selection needs. */
  function traceNodes() {
    const ids = new Set();
    for (const item of selection) {
      if (item.kind === "agent") ids.add(item.node);
      else if (item.kind === "node" && nodeOf(item.id)?.kind === "harness") ids.add(item.id);
    }
    return [...ids];
  }

  /** The sessions the selection names, each once, with its harness node: a harness node names all its agents. */
  function selectedSessions() {
    const sessions = new Map();
    for (const item of selection) {
      if (item.kind === "agent") sessions.set(item.session, item.node);
      else if (item.kind === "node" && nodeOf(item.id)?.kind === "harness") {
        const agents = insight.nodes[item.id]?.agents ?? [];
        const ids = agents.length ? agents.map((agent) => agent.id) : run.sessions?.[item.id] ? [run.sessions[item.id]] : [];
        for (const id of ids) sessions.set(id, item.id);
      }
    }
    return [...sessions].map(([session, node]) => ({ session, node }));
  }

  /** The one agent the composer writes to: a lone harness (its own agent) or a lone agent, as {node, agent, sessionId}. */
  function selectedAgent() {
    if (selection.length !== 1) return null;
    const [item] = selection;
    const node = nodeOf(item.kind === "agent" ? item.node : item.kind === "node" ? item.id : null);
    if (node?.kind !== "harness") return null;
    const agents = insight.nodes[node.id]?.agents ?? [];
    const agent = item.kind === "agent" ? agents.find((each) => each.id === item.session) : (agents.find((each) => each.root) ?? null);
    return { node, agent, sessionId: agent?.id ?? run.sessions?.[node.id] ?? null };
  }

  /** Select one thing, or nothing; with `toggle`, add it to the selection or take it out. An arrow is selected alone. */
  function select(item, { toggle = false } = {}) {
    if (!item) selection = [];
    else if (toggle && item.kind !== "edge") selection = isSelected(item) ? selection.filter((each) => itemKey(each) !== itemKey(item)) : [...selection.filter((each) => each.kind !== "edge"), item];
    else selection = [item];
    applySelection();
  }

  function applySelection() {
    // What no longer exists leaves the selection.
    if (run) selection = selection.filter((item) => (item.kind === "edge" ? run.workflow.edges.some((edge) => edge.from === item.from && edge.to === item.to) : nodeOf(item.kind === "agent" ? item.node : item.id)));
    for (const [id, el] of nodeElements) el.classList.toggle("selected", isSelected({ kind: "node", id }));
    for (const [key, el] of edgeElements) el.classList.toggle("selected", selection.some((item) => item.kind === "edge" && key === `${item.from}>${item.to}`));
    drawnPanel = "";
    drawnThread = "";
    if (run) {
      const needed = new Set(traceNodes());
      traces = Object.fromEntries(Object.entries(traces).filter(([id]) => needed.has(id)));
      markAgents();
      redraw();
    }
    refreshDetails();
  }
  // The background goes with the mouse, as a page does with a finger, which the browser scrolls by itself. A press that
  // stays where it is remains a click.
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.pointerType === "touch" || event.target.closest(".run-node, .run-agent")) return;
    // A press on the scroll bar is the bar's.
    const area = canvas.getBoundingClientRect();
    if (event.clientX - area.left >= canvas.clientWidth || event.clientY - area.top >= canvas.clientHeight) return;
    const from = { x: event.clientX, y: event.clientY };
    let at = from;
    let panning = false;
    const move = (moved) => {
      if (!panning && Math.hypot(moved.clientX - from.x, moved.clientY - from.y) < DRAG) return;
      if (!panning) {
        panning = true;
        canvas.setPointerCapture(event.pointerId);
        canvas.classList.add("panning");
      }
      // By each step, not from the start: an agent that arrives meanwhile may have moved the canvas.
      canvas.scrollBy(at.x - moved.clientX, at.y - moved.clientY);
      at = { x: moved.clientX, y: moved.clientY };
    };
    const end = () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", end);
      canvas.removeEventListener("pointercancel", end);
      removeEventListener("pointerup", end);
      if (!panning) return;
      canvas.classList.remove("panning");
      // The click that ends a drag selects nothing; it comes before any timer.
      const swallow = (click) => click.stopPropagation();
      canvas.addEventListener("click", swallow, { capture: true });
      setTimeout(() => canvas.removeEventListener("click", swallow, { capture: true }));
    };
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    // Let go outside the canvas before it moved, the press is over too.
    addEventListener("pointerup", end);
  });
  canvas.addEventListener("click", (event) => {
    if (!(event.metaKey || event.ctrlKey)) select(null);
  });
  canvas.addEventListener("contextmenu", (event) => {
    if (event.target.closest(".run-node, .run-agent")) return;
    event.preventDefault();
    select(null);
    openMenu({ host: desktop(), at: pointAt(event), items: runItems() });
  });

  /** Load what the selection shows that the run list lacks: the files, and the traces of its harnesses. */
  async function refreshDetails() {
    if (!run) return;
    const asked = selection;
    const ids = traceNodes();
    const [nextFiles, loaded] = await Promise.all([
      request("GET", `/api/runs/${runId}/files`).catch(() => files),
      Promise.all(ids.map((id) => request("GET", `/api/runs/${runId}/trace?node=${id}`).then((answer) => [id, answer.events], () => [id, traces[id] ?? []]))),
    ]);
    // A selection changed while loading is drawn by its own load.
    if (asked !== selection) return;
    files = nextFiles;
    traces = Object.fromEntries(loaded);
    redraw();
  }

  /** Load the pictures the agents were shown since the last time. */
  async function refreshPictures() {
    if (run && (await pictures.refresh(run))) redrawThread();
  }

  async function refreshInsight() {
    const next = await request("GET", `/api/runs/${runId}/insight`).catch(() => null);
    if (!next || !run) return;
    insight = next;
    drawAgents();
    drawPanel();
    if (chat) redrawThread();
  }

  // ---- Commands: the menus and what they do ----

  const pointAt = (event) => {
    const host = desktop().getBoundingClientRect();
    return { x: event.clientX - host.left, y: event.clientY - host.top };
  };
  const working = (nodeId) => run.status === "running" && run.waitingOn.includes(nodeId);

  function runItems() {
    const items = [];
    if (run.status === "running") items.push({ label: "Pause the run", action: () => act("POST", `/api/runs/${runId}/pause`) });
    if (run.status === "paused") items.push({ label: "Resume the run", action: () => act("POST", `/api/runs/${runId}/resume`) });
    if (run.status === "running" && run.waitingOn.length && run.workflow.nodes.some((node) => node.kind === "user")) items.push({ label: "Stop the harnesses' work", action: () => act("POST", `/api/runs/${runId}/interrupt`) });
    if (run.status === "running" && run.turn) items.push({ label: `Write as ${labelOf(run, run.turn)}`, action: () => focusComposer() });
    if (run.status === "running" || run.status === "paused") items.push({ label: "Stop the run", action: () => act("POST", `/api/runs/${runId}/stop`) });
    items.push({ label: panelOpen("chat") ? "Fold the journal" : "Open the journal", action: () => setPanel("chat", !panelOpen("chat")) });
    items.push({ label: panelOpen("properties") ? "Fold the properties" : "Open the properties", action: () => setPanel("properties", !panelOpen("properties")) });
    items.push({ label: "Run settings…", action: () => openRun(run.workflowId) });
    return items;
  }

  function nodeMenu(node, event) {
    const items = [];
    if (node.kind === "harness") {
      if (working(node.id)) {
        items.push({ label: "Send it a message", action: () => focusComposer() });
        items.push({ label: "Stop what it is doing", action: () => act("POST", `/api/runs/${runId}/nodes/${node.id}/stop`, {}) });
      }
      items.push({ label: "Show its statistics", action: () => setPanel("properties", true) });
      items.push({ label: "Open its trace in a window", action: () => openTraceWindow(runId, node, run.sessions?.[node.id] ?? null) });
    } else if (run.status === "running" && run.turn === node.id) {
      items.push({ label: `Write as ${node.label}`, action: () => focusComposer() });
    }
    openMenu({ host: desktop(), at: pointAt(event), items: [...items, ...runItems().filter((item) => /run\b|harnesses/.test(item.label))] });
  }

  function agentMenu(node, agent, event) {
    const items = [];
    const writing = Boolean(live[node.id]?.[agent.id]);
    if (working(node.id) && (agent.active || writing)) {
      items.push({ label: "Send it a message", action: () => focusComposer() });
      items.push({ label: "Stop this subagent", action: () => act("POST", `/api/runs/${runId}/nodes/${node.id}/stop`, { sessionId: agent.id }) });
    }
    items.push({ label: "Show its statistics", action: () => setPanel("properties", true) });
    items.push({ label: "Open its trace in a window", action: () => openTraceWindow(runId, node, run.sessions?.[node.id] ?? null, agent) });
    openMenu({ host: desktop(), at: pointAt(event), items });
  }

  function focusComposer() {
    setPanel("chat", true);
    textarea.focus();
  }

  /** Send a request about the run, show the run it answers with, and say why when it is refused. */
  async function act(method, url, payload) {
    const answer = await call(method, url, payload).catch(() => ({ ok: false, body: {} }));
    if (!answer.ok) {
      note.textContent = answer.body.error ?? "The server did not answer.";
      note.hidden = false;
      return false;
    }
    if (answer.body?.id === runId) show([answer.body]);
    document.dispatchEvent(new Event("runs-changed"));
    return true;
  }

  // ---- The journal ----

  /** The live items of what the models are writing now: of the sessions given, or of every agent of the run. */
  function liveItems(only = null) {
    const items = [];
    for (const [nodeId, sessions] of Object.entries(live)) {
      for (const [sessionId, stream] of Object.entries(sessions)) {
        if (only && !only.has(sessionId)) continue;
        items.push(liveItem(agentLabel(nodeId, sessionId), stream));
      }
    }
    return items;
  }

  /** An entry of what an agent's planner did, by the agent's name: its own in the run, or its harness's. */
  const plannerEntry = ({ node, act }) => plannerItem(act, plan.nameOf(node, act.session) ?? agentLabel(node, act.session));

  /**
   * The journal of the selected agents: what each was told and answered, with the tools it used, all in the order
   * it happened, the newest first. Each event belongs to one agent, so none shows twice.
   */
  function agentsThread(sessions) {
    const entries = [];
    for (const { session, node } of sessions) {
      const label = agentLabel(node, session);
      const lead = agentOf(node, session)?.root ?? session === run.sessions?.[node];
      for (const entry of harnessChat(traces[node] ?? [], session)) entries.push({ ...entry, label, lead, node, session });
      for (const act of plannerActs(traces[node] ?? [], session)) entries.push({ act, time: act.time, node });
    }
    // The approvals and questions of the selected agents show where they happened.
    const asked = new Set(sessions.map((each) => each.session));
    for (const item of run.interactions ?? []) {
      if (asked.has(item.session)) entries.push({ role: "ask", asked: item, time: Date.parse(item.at), label: agentLabel(item.node, item.session) });
    }
    entries.sort((a, b) => a.time - b.time);
    const several = sessions.length > 1;
    const items = foldLooks(entries).map((entry) => {
      if (entry.act) return plannerEntry(entry);
      if (entry.role === "ask") return interactionItem({ asked: entry.asked, runId, label: entry.label, avatar: harnessSvg(), act });
      if (entry.role === "tool") {
        const line = element(entry.pictures ? "span" : "li", `run-message run-chat-tool${entry.error ? " failed" : ""}`, `${entry.error ? "✕" : "⚙"} ${several ? `${entry.label} used` : "Used"} ${entry.text} · ${clock(entry.time)}`);
        return entry.pictures ? pictures.step(line, { key: `step ${entry.session} ${entry.call} ${several}`, label: entry.label, entry }) : line;
      }
      const fromUser = entry.role === "user";
      // A message another agent sent shows who sent it.
      const sender = entry.from ? agentLabel(entry.node, entry.from) : null;
      return messageItem({
        side: fromUser ? "user" : "harness",
        avatar: sender ? agentSvg() : fromUser ? userSvg() : entry.lead ? harnessSvg() : agentSvg(),
        meta: `${sender ? `${sender} → ${entry.label}` : `${fromUser ? "To" : "From"} ${entry.label}`} · ${clock(entry.time)}`,
        text: entry.text,
      });
    });
    items.reverse();
    const now = liveItems(new Set(sessions.map((each) => each.session)));
    const writing = new Set(Object.values(live).flatMap((each) => Object.keys(each)));
    for (const { session, node } of sessions) {
      const agent = agentOf(node, session);
      const lead = agent?.root ?? session === run.sessions?.[node];
      if (writing.has(session) || !working(node) || !(lead || agent?.active)) continue;
      now.push(typingItem({ avatar: lead ? harnessSvg() : agentSvg(), meta: `${agentLabel(node, session)} · ${run.status === "paused" ? "paused" : lead ? (run.activity?.[node] ?? "working") : "working"}` }));
    }
    return [...now, ...items];
  }

  /** Draw the journal; whether the user is in something it shows, such as a game. */
  function drawThread() {
    const sessions = selectedSessions();
    const title = body.querySelector(".run-chat .run-chat-title");
    if (traceNodes().length) {
      title.textContent = `Journal · ${selection.length === 1 ? itemLabel(selection[0]) : `${selection.length} selected`}`;
      const items = agentsThread(sessions);
      if (!items.length) items.push(element("li", "run-chat-empty", "Nothing has happened here yet."));
      return drawEntries(thread, items, log);
    }
    title.textContent = "Journal · the whole run";
    const leads = chat ? new Set(Object.values(run.sessions ?? {})) : null;
    const kinds = new Map(run.workflow.nodes.map((node) => [node.id, node.kind]));
    const entries = run.messages.map((message) => {
      const fromUser = kinds.get(message.from) === "user";
      const notice = message.notice ? ` · ${message.notice === "info" ? "note" : "notice"}` : "";
      // A scheduled task's message names its schedule; an answer nobody in the run asked for says so.
      const scheduled = message.scheduled ? `Schedule “${message.scheduled.title || message.scheduled.id}”` : null;
      const meta = message.scheduled && !message.unasked
        ? `${scheduled} → ${labelOf(run, message.from)} · ${clock(message.at)}`
        : `${chat ? (fromUser ? "You" : labelOf(run, message.from)) : `${labelOf(run, message.from)} → ${names(run, message.to)}`}${message.steer ? " · steered" : ""}${message.note ? " · update, still working" : ""}${message.unasked ? (scheduled ? ` · answering ${scheduled}` : " · on its own") : ""}${notice} · ${clock(message.at)}`;
      const make = () => messageItem({
        side: fromUser || (message.scheduled && !message.unasked) ? "user" : "harness",
        avatar: fromUser ? userSvg() : harnessSvg(),
        meta,
        text: message.text,
        error: message.error || message.notice === "error",
        stopped: message.stopped,
        steer: message.steer,
        attachments: message.attachments ?? [],
        attachmentUrl,
      });
      return { id: message.id, at: message.at, el: shown.entry(run, message, make) };
    });
    // Each approval or question shows where it happened, among the messages.
    for (const asked of run.interactions ?? []) entries.push({ id: asked.id, at: asked.at, el: interactionItem({ asked, runId, label: labelOf(run, asked.node), avatar: harnessSvg(), act }) });
    // What the planners did shows in its place among them.
    if (!chat) for (const { node, act } of plan.acts()) entries.push({ id: act.key, at: new Date(act.time).toISOString(), act, node });
    const byTime = (a, b) => a.at.localeCompare(b.at);
    const placed = foldLooks(entries.sort(byTime));
    // The pictures the agents were shown stand where they saw them, between two of these entries.
    placed.push(...pictures.strips(run, placed, (picture) => (picture.agent ? `${labelOf(run, picture.node)} › ${picture.agent}` : labelOf(run, picture.node))));
    const messages = placed.sort(byTime).map((entry) => (entry.act ? plannerEntry(entry) : entry.el));
    const now = liveItems(leads);
    // A harness at work that is not writing right now shows what it is doing.
    const writingNodes = new Set(Object.entries(live).filter(([, sessions]) => Object.keys(sessions).some((id) => !leads || leads.has(id))).map(([id]) => id));
    for (const id of run.status === "stopped" || run.status === "finished" ? [] : run.waitingOn) {
      if (!writingNodes.has(id)) now.push(typingItem({ avatar: harnessSvg(), meta: `${labelOf(run, id)} · ${run.status === "paused" ? "paused" : (run.activity?.[id] ?? "waiting to start")}${chat ? helpersAtWork(id) : ""}` }));
    }
    const queue = queueItems(run, act);
    return drawEntries(thread, chat ? [...messages, ...now, ...queue] : [...now, ...queue, ...messages.reverse()], log);
  }

  /** How many subagents of a harness work now, as the end of the line of what it is doing. */
  function helpersAtWork(nodeId) {
    const count = (insight.nodes[nodeId]?.agents ?? []).filter((agent) => !agent.root && agent.active).length;
    return count ? ` · ${count} subagent${count === 1 ? "" : "s"} at work` : "";
  }

  function redrawThread() {
    const sessions = selectedSessions();
    const traced = Object.fromEntries(Object.entries(traces).map(([id, events]) => [id, events.length]));
    const active = sessions.map(({ node, session }) => agentOf(node, session)?.active ?? null);
    const key = JSON.stringify([run.status, run.waitingOn, run.messages.at(-1)?.id ?? null, run.queue ?? [], run.interactions ?? [], run.activity ?? {}, selection, traced, live, active, pictures.count(), chat ? run.waitingOn.map(helpersAtWork) : null]);
    if (key === drawnThread && (chat || actsDrawn === plan.acts())) return;
    drawnThread = key;
    actsDrawn = plan.acts();
    // A chat's log is laid out from its end, where its scroll is 0 and goes negative upward.
    const atTop = Math.abs(log.scrollTop) < 40;
    const height = log.scrollHeight;
    const inUse = drawThread();
    // What is happening now stays in sight, at the top or at a chat's end, unless the user is in something it shows.
    if (inUse) return;
    if (atTop) log.scrollTop = 0;
    // A chat grows at its end, from which its scroll is counted: what the user went back to read stays where it is.
    else if (chat) log.scrollTop -= log.scrollHeight - height;
  }

  // The composer: on a user's turn it sends as that user; while harnesses work it queues, and its stop button
  // interrupts them. With a working harness or subagent selected, it sends that agent a message of its own, and its
  // stop button stops that agent.
  const chatBox = wireComposer(composer, {
    send: (text, attachments = []) => {
      // Who writes in a chat follows it from its end again.
      if (chat) log.scrollTop = 0;
      if (selection.length > 1) return false;
      const picked = selectedAgent();
      if (picked && working(picked.node.id)) {
        if (attachments.length) {
          note.textContent = "Files go with a message to the run: select nothing to attach them.";
          note.hidden = false;
          return false;
        }
        return act("POST", `/api/runs/${runId}/nodes/${picked.node.id}/message`, { text, sessionId: picked.sessionId });
      }
      return run && act("POST", `/api/runs/${runId}/messages`, messageBody(text, attachments));
    },
    // The commands a user may type after "/": those of the harnesses the message would reach.
    commands: async () => {
      if (!run) return [];
      const picked = selectedAgent();
      const targets = picked ? [picked.node.id] : run.workflow.edges.filter((edge) => edge.from === (run.turn ?? run.replyTo ?? run.workflow.nodes.find((node) => node.kind === "user")?.id)).map((edge) => edge.to).filter((id) => nodeOf(id)?.kind === "harness");
      const lists = await Promise.all(targets.map((id) => nodeCommand(runId, id, "commands").then((answer) => (answer.ok ? answer.result?.commands ?? [] : []))));
      const seen = new Set();
      return lists.flat().filter((command) => !seen.has(command.name) && seen.add(command.name));
    },
    stop: () => {
      if (selection.length > 1) return false;
      const picked = selectedAgent();
      if (picked && working(picked.node.id)) return act("POST", `/api/runs/${runId}/nodes/${picked.node.id}/stop`, { sessionId: picked.sessionId });
      return run && act("POST", `/api/runs/${runId}/interrupt`);
    },
  });
  function showComposer() {
    const picked = selectedAgent();
    let mode;
    let placeholder = "";
    // Writing goes to one agent, or to the run with nothing selected; with several selected there is nowhere to write.
    if (selection.length > 1) mode = "none";
    else if (picked) {
      const label = picked.agent && !picked.agent.root ? agentName(picked.agent) : picked.node.label;
      const busy = working(picked.node.id) && (!picked.agent || picked.agent.root || picked.agent.active || Boolean(live[picked.node.id]?.[picked.agent.id]));
      mode = busy ? "queue" : "none";
      placeholder = `Message ${label}: it reads it at its next step…`;
    } else {
      mode = composerMode(run);
      placeholder = mode === "send" ? (chat ? "Write a message…" : `Message as ${labelOf(run, run.turn)}…`) : mode === "queue" ? "Queue a message, or stop them…" : "";
    }
    chatBox.set(mode, placeholder, { attachments: !picked });
    // With an agent selected, Enter sends to it at once; the send button stays beside the stop button.
    composer.querySelector(".run-send").hidden = false;
    note.textContent =
      run.status === "paused"
        ? "The run is paused: harnesses finish what they are doing and start nothing new."
        : run.status === "stopped"
          ? "The run has stopped."
          : run.status === "finished"
            ? "The run has finished."
            : selection.length > 1
              ? `${selection.length} are selected: select one agent to write to it.`
              : picked && mode === "none"
                ? `${picked.agent && !picked.agent.root ? agentName(picked.agent) : picked.node.label} is not working now.`
                : !picked && !run.messages.length && !run.waitingOn.length && mode === "none"
                  ? "Nothing has been said yet."
                  : "";
    note.hidden = !note.textContent;
  }

  // ---- The properties panel ----

  const fact = (list, term, value) => {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value;
    list.append(dt, dd);
  };
  const heading = (text) => element("h4", "run-properties-heading", text);

  /** The files of the environment as a list of buttons that open them; `onlyBy` keeps a harness's own. */
  function fileList(onlyBy = null) {
    const wrap = document.createElement("div");
    const shown = files.files.filter((file) => (onlyBy ? file.by.includes(onlyBy) : file.changed));
    if (!shown.length) {
      wrap.append(element("p", "run-properties-empty", onlyBy ? "This harness has written no files yet." : "No files written since the run started."));
      return wrap;
    }
    const list = element("ul", "run-files");
    for (const file of shown.slice(0, 200)) {
      const li = document.createElement("li");
      const button = element("button", "run-file");
      button.type = "button";
      button.title = `${files.folder}/${file.path}`;
      button.append(element("span", "run-file-name", file.path), element("span", "run-file-meta", `${formatSize(file.size)} · ${clock(file.modifiedAt)}`));
      button.addEventListener("click", () => openFileWindow(runId, file.path));
      li.append(button);
      list.append(li);
    }
    wrap.append(list);
    return wrap;
  }

  /** What fills the context of the selected sessions: one session's window, or several added up. */
  function selectionContext(sessions) {
    const contexts = sessions.map(({ node, session }) => sessionContext(traces[node] ?? [], session));
    const filled = contexts.filter((context) => context.used);
    return filled.length === 1 ? filled[0] : sumContexts(filled);
  }

  /** The statistics and the context of the selection, under one heading. */
  function statistics(title, stats, context, cost = null) {
    panel.append(heading(`Statistics · ${title}`), statsElement(stats));
    const spent = costText(cost);
    if (spent) {
      const facts = element("dl", "run-facts run-stat-facts");
      fact(facts, "Cost", spent);
      panel.append(facts);
    }
    const shown = contextElement(context);
    if (shown) panel.append(heading(`Context · ${title}`), shown);
  }

  const isActiveRun = () => run.status === "running" || run.status === "paused";

  function drawPanel(force = false) {
    if (!run || !panelOpen("properties")) return;
    const traced = Object.fromEntries(Object.entries(traces).map(([id, events]) => [id, events.length]));
    const key = JSON.stringify([selection, run.status, run.turn, run.waitingOn, run.activity ?? {}, run.messages.at(-1)?.id ?? null, run.name, run.environmentId, run.logGroupId, files, traced, insight, harnesses.length]);
    // A control being used is not drawn over.
    if (!force && panel.contains(document.activeElement) && document.activeElement.closest(".run-controls, .run-changes")) return;
    if (key === drawnPanel && !force) return;
    drawnPanel = key;
    const scroll = panel.scrollTop;
    const openFolds = new Set([...panel.querySelectorAll("details[open] > summary")].map((item) => item.textContent));
    panel.replaceChildren();
    const facts = element("dl", "run-facts");
    const [only] = selection;
    if (!selection.length) {
      statistics("the whole run", insight.stats, insight.context, insight.cost);
      panel.append(heading("Run"));
      const group = places.logGroups.find((item) => item.id === run.logGroupId);
      const place = places.environments.find((item) => item.id === run.environmentId);
      fact(facts, "Name", run.name);
      fact(facts, "Status", runStatus(run));
      fact(facts, "Workflow", run.workflow.name);
      fact(facts, "Started", new Date(run.startedAt).toLocaleString());
      fact(facts, "Log group", group ? group.name : run.logGroupId);
      fact(facts, "Environment", place ? `${place.name}: ${place.folder}` : (files.folder ?? run.environmentId));
      if (run.messages.length) fact(facts, "Messages", String(run.messages.length));
      const settings = element("button", "form-button", "Edit settings");
      settings.type = "button";
      settings.addEventListener("click", () => openRun(run.workflowId));
      panel.append(facts, settings, heading("Files written"), fileList());
    } else if (selection.length > 1) {
      const sessions = selectedSessions();
      const events = traceNodes().flatMap((id) => traces[id] ?? []);
      statistics(`${selection.length} selected`, traceStats(events, { sessions: sessions.map((each) => each.session) }), selectionContext(sessions));
      panel.append(heading("Selected"));
      for (const item of selection) {
        const kind = item.kind === "agent" ? (agentOf(item.node, item.session)?.root ? "Harness's own agent" : "Subagent") : item.kind === "edge" ? "Arrow" : nodeOf(item.id)?.kind === "user" ? "User" : "Harness, all its agents";
        fact(facts, itemLabel(item), kind);
      }
      panel.append(facts);
    } else if (only.kind === "agent") {
      const node = nodeOf(only.node);
      const agent = agentOf(only.node, only.session);
      if (!agent) {
        panel.append(element("p", "run-properties-empty", "Loading…"));
        return;
      }
      statistics(agentName(agent), agent.stats, selectionContext([{ node: node.id, session: agent.id }]), agent.cost);
      panel.append(heading(agent.root ? "Agent" : "Subagent"));
      fact(facts, "Name", agentName(agent));
      if (agent.title) fact(facts, "Conversation", agent.title);
      if (!agent.root) fact(facts, "Task", agent.label);
      fact(facts, "Harness", node.label);
      const parent = agentOf(node.id, agent.parent);
      if (parent) fact(facts, "Launched by", agentName(parent));
      if (agent.model) fact(facts, "Model", agent.model);
      fact(facts, "State", live[node.id]?.[agent.id] ? "Writing" : agent.active ? "Working" : "Done");
      fact(facts, "Session", agent.id);
      panel.append(facts);
      if (isActiveRun()) panel.append(heading("While it runs"), controlsElement({ runId, node, harness: harnessOf(node), agentId: agent.agentId ?? null, session: agent.id, active: true, registry, files: files.files, openFile: (path) => openFileWindow(runId, path) }));
      const traceHead = heading("Trace");
      const open = element("button", "form-button run-trace-open", "Open in a window");
      open.type = "button";
      open.addEventListener("click", () => openTraceWindow(runId, node, run.sessions?.[node.id] ?? null, agent));
      traceHead.append(open);
      panel.append(traceHead, traceElement(traces[node.id] ?? [], run.sessions?.[node.id] ?? null, { only: agent.id }));
    } else if (only.kind === "node") {
      const node = nodeOf(only.id);
      if (node.kind === "harness") statistics(node.label, insight.nodes[node.id]?.stats, selectionContext(selectedSessions()), insight.nodes[node.id]?.cost);
      panel.append(heading(node.kind === "user" ? "User" : "Harness"));
      fact(facts, "Name", node.label);
      fact(facts, "Start", node.id === run.workflow.startId ? "Yes" : "No");
      const state = run.turn === node.id ? "Its turn" : run.waitingOn.includes(node.id) ? (run.status === "paused" ? "Paused" : (run.activity?.[node.id] ?? "Working")) : "Idle";
      fact(facts, "State", state);
      const sent = run.messages.filter((message) => message.from === node.id).length;
      const received = run.messages.filter((message) => message.to.includes(node.id)).length;
      if (sent || received) fact(facts, "Messages", [sent ? `${sent} sent` : "", received ? `${received} received` : ""].filter(Boolean).join(", "));
      const outgoing = run.workflow.edges.filter((edge) => edge.from === node.id).map((edge) => labelOf(run, edge.to));
      const incoming = run.workflow.edges.filter((edge) => edge.to === node.id).map((edge) => labelOf(run, edge.from));
      if (outgoing.length) fact(facts, "Sends to", outgoing.join(", "));
      if (incoming.length) fact(facts, "Hears from", incoming.join(", "));
      if (node.kind === "harness") {
        const subagents = (insight.nodes[node.id]?.agents ?? []).filter((agent) => !agent.root);
        if (subagents.length) fact(facts, "Subagents", `${subagents.length}${subagents.some((agent) => agent.active) ? ` (${subagents.filter((agent) => agent.active).length} working)` : ""}`);
        if (run.sessions?.[node.id]) fact(facts, "Session", run.sessions[node.id]);
        if (insight.nodes[node.id]?.title) fact(facts, "Conversation", insight.nodes[node.id].title);
      }
      panel.append(facts);
      if (node.kind === "harness") {
        const harness = harnessOf(node);
        const lead = (insight.nodes[node.id]?.agents ?? []).find((agent) => agent.root);
        if (isActiveRun()) panel.append(heading("While it runs"), controlsElement({ runId, node, harness, agentId: lead?.agentId ?? null, active: true, registry, files: files.files, openFile: (path) => openFileWindow(runId, path) }));
        const shown = harness ? liveOf(harness, lead?.agentId ?? null) : null;
        if (shown?.fileHistory) panel.append(heading("Changes by turn"), changesElement({ runId, node, canRevert: shown.revert, active: isActiveRun() }));
        panel.append(heading("Files written"), fileList(node.id));
        const traceHead = heading("Trace");
        const open = element("button", "form-button run-trace-open", "Open in a window");
        open.type = "button";
        open.addEventListener("click", () => openTraceWindow(runId, node, run.sessions?.[node.id] ?? null));
        traceHead.append(open);
        panel.append(traceHead, traceElement(traces[node.id] ?? [], run.sessions?.[node.id] ?? null));
      }
    } else {
      panel.append(heading("Arrow"));
      fact(facts, "From", labelOf(run, only.from));
      fact(facts, "To", labelOf(run, only.to));
      const carried = run.messages.filter((message) => message.from === only.from && message.to.includes(only.to));
      if (carried.length) fact(facts, "Messages", String(carried.length));
      panel.append(facts);
      if (carried.length) {
        const list = element("ol", "run-carried");
        for (const message of [...carried].reverse()) {
          const li = document.createElement("li");
          li.append(element("span", "run-message-meta", clock(message.at)), element("div", "run-carried-text", message.text));
          list.append(li);
        }
        panel.append(heading("What went along it"), list);
      }
    }
    for (const summary of panel.querySelectorAll("details > summary")) if (openFolds.has(summary.textContent)) summary.parentElement.open = true;
    panel.scrollTop = scroll;
  }

  // ---- Keeping up with the run ----

  /** Whose plan is above the messages: the selected agent's, or, with nothing selected, each harness's own agent's. */
  function planTargets() {
    const selected = traceNodes();
    if (!selected.length) return run.workflow.nodes.filter((node) => node.kind === "harness").map((node) => ({ node: node.id, agent: LEAD }));
    if (selection.length > 1) return [];
    const [item] = selection;
    return [{ node: selected[0], agent: item.kind === "node" || agentOf(item.node, item.session)?.root ? LEAD : item.session }];
  }

  function redraw() {
    plan.show(run, planTargets());
    redrawThread();
    showComposer();
    drawPanel();
  }

  // A board's run that has ended is no longer listed: it is asked for by id, once it has ended, and shown read-only.
  let fetchingKept = false;
  let gone = false;
  function showKept() {
    if (fetchingKept || gone || (run && run.status !== "running" && run.status !== "paused")) return;
    fetchingKept = true;
    request("GET", `/api/runs/${runId}`)
      .then((kept) => show([kept]))
      .catch(() => {
        gone = true;
      })
      .finally(() => {
        fetchingKept = false;
      });
  }

  function show(latest) {
    const before = run;
    const found = latest.find((item) => item.id === runId);
    if (!found) showKept();
    run = found ?? run;
    if (!run) return;
    onRun(run);
    const workflowKey = JSON.stringify(run.workflow);
    if (workflowKey !== drawnWorkflow) {
      drawWorkflow(run.workflow);
      drawnWorkflow = workflowKey;
      drawnAgents = "";
      drawAgents();
      applySelection();
    }
    for (const [id, el] of nodeElements) {
      el.classList.toggle("turn", run.status === "running" && run.turn === id);
      el.classList.toggle("working", run.status === "running" && run.waitingOn.includes(id));
      el.querySelector(".workflow-node-detail").textContent =
        run.turn === id ? "Your turn" : run.waitingOn.includes(id) ? (run.activity?.[id] ?? "Working") : run.workflow.nodes.find((node) => node.id === id)?.kind === "user" ? "User" : "Harness";
    }
    body.querySelector(".run-view-status").textContent = runStatus(run);
    body.querySelector(".run-view-status").dataset.status = run.status;
    body.querySelector(".workflow-hint").textContent = `${run.workflow.name} · started ${new Date(run.startedAt).toLocaleString()} · click to select, ${navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl"}+click to select more, right-click for what it can do`;
    redraw();
    if (before !== run) {
      refreshDetails();
      refreshInsight();
      refreshPictures();
      plan.refresh();
    }
  }

  // What the models write is asked for often while harnesses work, and only then.
  let liveBusy = false;
  const liveTimer = setInterval(async () => {
    if (liveBusy || !run || run.status !== "running" || !run.waitingOn.length) {
      if (run && Object.keys(live).length && !run.waitingOn.length) {
        live = {};
        redraw();
      }
      return;
    }
    liveBusy = true;
    try {
      const next = (await request("GET", `/api/runs/${runId}/live`)).nodes ?? {};
      const changed = JSON.stringify(next) !== JSON.stringify(live);
      live = next;
      if (changed) {
        markAgents();
        redrawThread();
        showComposer();
      }
    } catch {
      // The next tick asks again.
    } finally {
      liveBusy = false;
    }
  }, LIVE_MS);
  // Traces and statistics grow while harnesses work.
  const detailTimer = setInterval(() => {
    if (run && run.status === "running" && run.waitingOn.length) {
      refreshInsight();
      refreshPictures();
      if (traceNodes().length) refreshDetails();
    }
  }, POLL_MS);

  const reloadPlaces = () =>
    Promise.all([request("GET", "/api/log-groups"), request("GET", "/api/environments")])
      .then(([groups, environments]) => {
        places = { logGroups: groups.logGroups, environments: environments.environments };
        drawnPanel = "";
        if (run) drawPanel();
      })
      .catch(() => {});
  reloadPlaces();
  document.addEventListener("run-places-changed", reloadPlaces);
  const observer = new ResizeObserver(layoutPanels);
  observer.observe(body);
  const mapObserver = new ResizeObserver(drawAgents);
  mapObserver.observe(canvas);
  if (initial) show([initial]);
  const stopWatching = watchRuns(show);
  if (chat) chats.set(runId, body);
  textarea.focus();
  return () => {
    stopWatching();
    clearInterval(liveTimer);
    clearInterval(detailTimer);
    plan.stop();
    observer.disconnect();
    mapObserver.disconnect();
    document.removeEventListener("run-places-changed", reloadPlaces);
    if (chats.get(runId) === body) chats.delete(runId);
  };
}

/** Open a harness node's trace in a window of its own, the newest first, refreshed while the window is open. */
function openTraceWindow(runId, node, rootId, agent = null) {
  const win = openWindow({ id: `run-trace-${runId}-${node.id}${agent ? `-${agent.id}` : ""}`, title: `Trace: ${node.label}${agent && !agent.root ? ` › ${agentName(agent)}` : ""}`, host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(420, Math.min(860, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(320, Math.min(800, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("run-trace-body");
  let drawn = -1;
  const load = async () => {
    const events = await request("GET", `/api/runs/${runId}/trace?node=${node.id}`).then((answer) => answer.events, () => null);
    if (!events || events.length === drawn) return;
    drawn = events.length;
    const openFolds = new Set([...body.querySelectorAll("details[open] > summary")].map((item) => item.textContent));
    const scroll = body.scrollTop;
    body.replaceChildren(traceElement(events, rootId, { only: agent?.id ?? null }));
    for (const summary of body.querySelectorAll("details > summary")) if (openFolds.has(summary.textContent)) summary.parentElement.open = true;
    body.scrollTop = scroll;
  };
  load();
  const timer = setInterval(load, POLL_MS);
  setWindowCloseHandler(win, () => clearInterval(timer));
}

/** An agent's name: the LittleWhale agent it runs, else the name or the task it was launched with. */
function agentName(agent) {
  return agent.agentName || (agent.root ? agent.name : agent.label) || agent.name || agent.id.slice(0, 8);
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const sizeOf = (box) => ({ width: box.width ?? NODE.width, height: box.height ?? NODE.height });
