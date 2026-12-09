// A run's canvas: the journal on the left, the workflow as it was launched in the middle, with the subagents each
// harness launched hanging from it, and on the right the properties of what is selected, its statistics first.
// Both side panels resize by dragging their inner edge and fold to a thin bar; only the journal is open at first.
// The journal shows what is happening now at the top: what the models are writing as they write it, then the
// messages, the newest first. With nothing selected it is the run's; with a harness or a subagent selected, that
// agent's own. A right click on a node, a subagent, or the canvas offers what can be done to it now.
// See web/README.md, "Runs".
import { request } from "/api.js";
import { harnessSvg } from "/harnesses.js";
import { openMenu } from "/menu.js";
import { renderMarkdown } from "/markdown.js";
import { composerHtml, composerMode, messageItem, queueItems, typingItem, wireComposer } from "/run-chat.js";
import { openFileWindow, traceElement } from "/run-trace.js";
import { openRun, runStatus, watchRuns } from "/runs.js";
import { harnessChat } from "/trace.js";
import { NODE, userSvg } from "/workflows.js";
import { openWindow, setWindowCloseHandler } from "/window.js";

const desktop = () => document.getElementById("desktop");
const SVG_NS = "http://www.w3.org/2000/svg";
const STAGE = { width: 3000, height: 2000 };
const POLL_MS = 3000;
const LIVE_MS = 800;
/** A subagent's box on the canvas, and how they are laid out under the agent that launched them. */
const AGENT = { width: 150, height: 42, gapX: 14, gapY: 46, perRow: 4 };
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

/** The statistics of model calls, as the top of the properties panel shows them. */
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
  tiles.append(
    tile("tokens in all", formatTokens(t.total)),
    tile("tokens/s", stats.times.tokensPerSecond ? Math.round(stats.times.tokensPerSecond).toLocaleString("en") : "–", "Output tokens over the time the models spent writing them"),
    tile("first token", formatTime(stats.times.firstToken), "Median time from the start of a step to the model's first chunk"),
    tile("per call", formatTime(stats.times.call), "Median time from the start of a step to the model's last chunk"),
  );
  el.append(tiles);

  const bar = (parts, total) => {
    const wrap = element("div", "run-stat-bar");
    for (const part of parts) {
      if (!part.value) continue;
      const span = element("span", `run-stat-bar-part ${part.kind}`);
      span.style.flexGrow = String(part.value);
      span.title = `${part.label}: ${formatTokens(part.value)} (${Math.round((part.value / (total || 1)) * 100)}%)`;
      wrap.append(span);
    }
    return wrap;
  };
  const rows = (list, parts) => {
    for (const part of parts) {
      const row = element("div", "run-stat-row");
      row.append(element("span", `run-stat-key ${part.kind}`, part.label), element("span", "run-stat-num", `${part.approx ?? ""}${formatTokens(part.value)}`));
      list.append(row);
    }
  };
  const output = [
    { kind: "thinking", label: "Thinking", value: t.reasoning, approx },
    { kind: "text", label: "Messages", value: t.text, approx },
    { kind: "tools", label: "Tool calls", value: t.tools, approx },
  ];
  const prompt = [
    { kind: "fresh", label: "New input", value: t.input },
    { kind: "cached", label: "Read from cache", value: t.cacheRead },
    { kind: "written", label: "Written to cache", value: t.cacheWrite },
  ];
  const outBox = element("div", "run-stat-group");
  outBox.append(element("h5", "", `Output · ${formatTokens(t.output)}`), bar(output, t.output));
  rows(outBox, output);
  const inBox = element("div", "run-stat-group");
  inBox.append(element("h5", "", `Prompts · ${formatTokens(t.prompt)}`), bar(prompt, t.prompt));
  rows(inBox, prompt.filter((part) => part.kind !== "written" || part.value));
  el.append(outBox, inBox);
  if (t.estimated) el.append(element("p", "run-stat-note", "≈ The provider counts output as a whole; it is split by the characters of each part."));

  const facts = element("dl", "run-facts run-stat-facts");
  const fact = (term, value) => facts.append(element("dt", "", term), element("dd", "", value));
  fact("Model calls", `${stats.calls.toLocaleString("en")} in ${stats.steps.toLocaleString("en")} steps, ${stats.turns} turn${stats.turns === 1 ? "" : "s"}`);
  fact("Tool calls", `${stats.toolCalls.toLocaleString("en")}${stats.toolErrors ? `, ${stats.toolErrors} failed` : ""}`);
  if (stats.agents > 1) fact("Agents", String(stats.agents));
  fact("In the model", formatTime(stats.times.model));
  fact("Writing", formatTime(stats.times.generation));
  fact("In tools", `${formatTime(stats.times.tools)}${stats.times.tool !== null ? ` (median ${formatTime(stats.times.tool)})` : ""}`);
  fact("From first to last", formatTime(stats.times.wall));
  const models = Object.entries(stats.models);
  for (const [model, use] of models) fact(models.length > 1 ? model : `Model · ${model}`, `${use.calls} calls, ${formatTokens(use.prompt)} in, ${formatTokens(use.output)} out`);
  const tools = Object.entries(stats.tools).sort((a, b) => b[1] - a[1]);
  if (tools.length) fact("Tools used", tools.slice(0, 8).map(([name, count]) => `${name} ${count}`).join(" · "));
  el.append(facts);
  return el;
}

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
 * Open a run's canvas. `initial` is the run as the caller has it, shown until the watched list holds it.
 */
export function openRunView(runId, initial = null) {
  const win = openWindow({ id: `run-view-${runId}`, title: "Run", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(640, Math.min(1400, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(360, Math.min(820, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("run-view");
  body.innerHTML = `
    <div class="run-view-bar"><span class="run-view-status"></span><span class="workflow-hint"></span></div>
    <section class="run-chat run-panel" data-panel="chat" aria-label="Journal">
      <div class="run-panel-head"><p class="run-chat-title"></p><button type="button" class="run-panel-fold" aria-label="Fold the journal" title="Fold">‹</button></div>
      ${composerHtml()}
      <p class="run-chat-note"></p>
      <div class="run-chat-log"><ol class="run-chat-thread"></ol></div>
    </section>
    <button type="button" class="run-panel-bar" data-panel="chat" title="Open the journal"><span>Journal</span></button>
    <div class="run-resizer" data-panel="chat" title="Drag to resize"></div>
    <div class="workflow-canvas run-canvas">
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
  stage.style.width = `${STAGE.width}px`;
  stage.style.height = `${STAGE.height}px`;
  const edgeLayer = body.querySelector('[data-part="edges"]');
  const agentEdgeLayer = body.querySelector('[data-part="agent-edges"]');
  const panel = body.querySelector(".run-properties-body");
  const log = body.querySelector(".run-chat-log");
  const thread = body.querySelector(".run-chat-thread");
  const note = body.querySelector(".run-chat-note");
  const composer = body.querySelector(".run-composer");
  const textarea = composer.elements.text;
  const nodeElements = new Map();
  const edgeElements = new Map();
  const agentElements = new Map(); // sessionId -> element
  let run = null;
  let drawnWorkflow = "";
  let drawnThread = "";
  let drawnPanel = "";
  let drawnAgents = "";
  let selected = { kind: "run" };
  let files = { folder: null, files: [] };
  let trace = [];
  let insight = { stats: null, nodes: {} };
  let live = {};
  let places = { logGroups: [], environments: [] };

  // ---- The side panels: resized by dragging, folded to a bar; only the journal is open at first ----

  const panels = readPanels();
  function layoutPanels() {
    const max = Math.max(PANELS.min, body.clientWidth - 260);
    const width = (name) => Math.min(max, Math.max(PANELS.min, panels[name].width));
    const column = (name) => (panels[name].open ? `${width(name)}px 5px` : `${PANELS.bar}px 0px`);
    const [chatColumn, chatResizer] = column("chat").split(" ");
    const [propertiesColumn, propertiesResizer] = column("properties").split(" ");
    body.style.gridTemplateColumns = `${chatColumn} ${chatResizer} minmax(160px, 1fr) ${propertiesResizer} ${propertiesColumn}`;
    for (const name of ["chat", "properties"]) {
      body.querySelector(`.run-panel[data-panel="${name}"]`).hidden = !panels[name].open;
      body.querySelector(`.run-panel-bar[data-panel="${name}"]`).hidden = panels[name].open;
      body.querySelector(`.run-resizer[data-panel="${name}"]`).hidden = !panels[name].open;
    }
    localStorage.setItem(PANELS.key, JSON.stringify(panels));
  }
  function setPanel(name, open) {
    panels[name].open = open;
    layoutPanels();
    if (open && name === "properties") drawPanel(true);
  }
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
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        select({ kind: "node", id: node.id });
      });
      el.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        select({ kind: "node", id: node.id });
        nodeMenu(node, event);
      });
      el.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select({ kind: "node", id: node.id });
        }
      });
      stage.append(el);
      nodeElements.set(node.id, el);
    }
    const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
    const keys = new Set(workflow.edges.map((edge) => `${edge.from}>${edge.to}`));
    edgeLayer.replaceChildren(
      ...workflow.edges.map((edge) => {
        const group = arrowGroup(byId.get(edge.from), byId.get(edge.to), keys.has(`${edge.to}>${edge.from}`));
        group.addEventListener("click", (event) => {
          event.stopPropagation();
          select({ kind: "edge", from: edge.from, to: edge.to });
        });
        edgeElements.set(`${edge.from}>${edge.to}`, group);
        return group;
      }),
    );
  }

  /** An arrow from one box to another, shifted aside when one goes back the other way. */
  function arrowGroup(a, b, twoWay, className = "run-edge") {
    let start = border(a, center(b));
    let end = border(b, center(a));
    if (twoWay) {
      const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
      const shift = { x: (-(end.y - start.y) / length) * 6, y: ((end.x - start.x) / length) * 6 };
      start = { x: start.x + shift.x, y: start.y + shift.y };
      end = { x: end.x + shift.x, y: end.y + shift.y };
    }
    const group = document.createElementNS(SVG_NS, "g");
    group.setAttribute("class", className);
    const d = `M${start.x} ${start.y}L${end.x} ${end.y}`;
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

  /** The subagents of each harness node, as boxes under the agent that launched them, with arrows both ways. */
  function drawAgents() {
    const key = JSON.stringify(Object.entries(insight.nodes).map(([id, node]) => [id, node.agents.map((agent) => [agent.id, agent.parent, agent.label])]));
    if (key === drawnAgents) return markAgents();
    drawnAgents = key;
    for (const el of agentElements.values()) el.remove();
    agentElements.clear();
    const lines = [];
    for (const node of run.workflow.nodes.filter((item) => item.kind === "harness")) {
      const agents = insight.nodes[node.id]?.agents ?? [];
      const root = agents.find((agent) => agent.root);
      if (!root) continue;
      const boxes = new Map([[root.id, { x: node.x, y: node.y, width: NODE.width, height: NODE.height }]]);
      // Each agent's children go in rows under it, the first launched first.
      const place = (parentId, depth) => {
        const parent = boxes.get(parentId);
        const children = agents.filter((agent) => agent.parent === parentId && !agent.root);
        children.forEach((agent, index) => {
          const row = Math.floor(index / AGENT.perRow);
          const column = index % AGENT.perRow;
          const box = {
            x: parent.x + (depth ? 0 : (NODE.width - AGENT.width) / 2) + column * (AGENT.width + AGENT.gapX) - (depth ? 0 : (Math.min(children.length, AGENT.perRow) - 1) * (AGENT.width + AGENT.gapX) * 0.5),
            y: parent.y + parent.height + AGENT.gapY + row * (AGENT.height + AGENT.gapX + 10),
            width: AGENT.width,
            height: AGENT.height,
          };
          boxes.set(agent.id, box);
          const el = document.createElement("div");
          el.className = "run-agent";
          el.tabIndex = 0;
          el.style.left = `${Math.max(0, box.x)}px`;
          el.style.top = `${box.y}px`;
          el.innerHTML = `<span class="run-agent-label"></span><span class="run-agent-detail"></span>`;
          el.querySelector(".run-agent-label").textContent = agent.label;
          el.title = `${agent.label}${agent.name && agent.name !== agent.label ? ` (${agent.name})` : ""}\n${agent.model ?? ""}`;
          el.addEventListener("click", (event) => {
            event.stopPropagation();
            select({ kind: "agent", node: node.id, session: agent.id });
          });
          el.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            event.stopPropagation();
            select({ kind: "agent", node: node.id, session: agent.id });
            agentMenu(node, agent, event);
          });
          stage.append(el);
          agentElements.set(agent.id, el);
          lines.push(arrowGroup(boxOf(parent), boxOf({ ...box, x: Math.max(0, box.x) }), true, "run-edge run-agent-edge"), arrowGroup(boxOf({ ...box, x: Math.max(0, box.x) }), boxOf(parent), true, "run-edge run-agent-edge"));
          place(agent.id, depth + 1);
        });
      };
      place(root.id, 0);
    }
    agentEdgeLayer.replaceChildren(...lines);
    markAgents();
  }
  /** A box as the arrow helpers take it: a node's corner and size. */
  const boxOf = (box) => ({ x: box.x, y: box.y, width: box.width, height: box.height });

  function markAgents() {
    for (const [nodeId, node] of Object.entries(insight.nodes)) {
      for (const agent of node.agents) {
        const el = agentElements.get(agent.id);
        if (!el) continue;
        const writing = Boolean(live[nodeId]?.[agent.id]);
        el.classList.toggle("working", run.status === "running" && (agent.active || writing));
        el.classList.toggle("selected", selected.kind === "agent" && selected.session === agent.id);
        el.querySelector(".run-agent-detail").textContent = writing ? "Writing" : agent.active ? "Working" : `Done · ${agent.stats?.calls ?? 0} call${agent.stats?.calls === 1 ? "" : "s"}`;
      }
    }
  }

  // ---- What is selected ----

  const selectedNode = () => (selected.kind === "node" ? run?.workflow.nodes.find((node) => node.id === selected.id) : selected.kind === "agent" ? run?.workflow.nodes.find((node) => node.id === selected.node) : null) ?? null;
  /** The harness node whose trace the selection needs, or null. */
  const traceNode = () => {
    const node = selectedNode();
    return node?.kind === "harness" ? node : null;
  };
  /** The agent the selection names: {node, agent} for a harness or a subagent, else null. */
  function selectedAgent() {
    const node = traceNode();
    if (!node) return null;
    const agents = insight.nodes[node.id]?.agents ?? [];
    const agent = selected.kind === "agent" ? agents.find((item) => item.id === selected.session) : (agents.find((item) => item.root) ?? null);
    return { node, agent, sessionId: agent?.id ?? run.sessions?.[node.id] ?? null };
  }

  function select(next) {
    selected = next;
    for (const [id, el] of nodeElements) el.classList.toggle("selected", next.kind === "node" && next.id === id);
    for (const [key, el] of edgeElements) el.classList.toggle("selected", next.kind === "edge" && key === `${next.from}>${next.to}`);
    drawnPanel = "";
    drawnThread = "";
    if (run) {
      if (traceNode()?.id !== trace.nodeId) trace = [];
      markAgents();
      redraw();
    }
    refreshDetails();
  }
  canvas.addEventListener("click", () => select({ kind: "run" }));
  canvas.addEventListener("contextmenu", (event) => {
    if (event.target.closest(".run-node, .run-agent")) return;
    event.preventDefault();
    select({ kind: "run" });
    openMenu({ host: desktop(), at: pointAt(event), items: runItems() });
  });

  /** Load what the selection shows that the run list lacks: the files, and a harness's trace. */
  async function refreshDetails() {
    if (!run) return;
    const asked = selected;
    const node = traceNode();
    const [nextFiles, nextTrace] = await Promise.all([
      request("GET", `/api/runs/${runId}/files`).catch(() => files),
      node ? request("GET", `/api/runs/${runId}/trace?node=${node.id}`).then((answer) => answer.events, () => trace) : Promise.resolve([]),
    ]);
    // A selection changed while loading is drawn by its own load.
    if (asked !== selected) return;
    files = nextFiles;
    trace = nextTrace;
    trace.nodeId = node?.id ?? null;
    redraw();
  }

  async function refreshInsight() {
    const next = await request("GET", `/api/runs/${runId}/insight`).catch(() => null);
    if (!next || !run) return;
    insight = next;
    drawAgents();
    drawPanel();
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
    items.push({ label: panels.chat.open ? "Fold the journal" : "Open the journal", action: () => setPanel("chat", !panels.chat.open) });
    items.push({ label: panels.properties.open ? "Fold the properties" : "Open the properties", action: () => setPanel("properties", !panels.properties.open) });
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

  /** The live items of what the models are writing now: of one agent, or of every agent of the run. */
  function liveItems(only = null) {
    const items = [];
    for (const [nodeId, sessions] of Object.entries(live)) {
      const agents = insight.nodes[nodeId]?.agents ?? [];
      for (const [sessionId, stream] of Object.entries(sessions)) {
        if (only && only !== sessionId) continue;
        const agent = agents.find((item) => item.id === sessionId);
        const label = agent && !agent.root ? `${labelOf(run, nodeId)} › ${agent.label}` : labelOf(run, nodeId);
        items.push(liveItem(label, stream));
      }
    }
    return items;
  }

  /** An agent's own journal: what it was told and answered, with the tools it used, the newest first. */
  function agentThread(node, sessionId, label) {
    const items = harnessChat(trace, sessionId).map((entry) => {
      if (entry.role === "tool") return element("li", `run-message run-chat-tool${entry.error ? " failed" : ""}`, `${entry.error ? "✕" : "⚙"} Used ${entry.text} · ${clock(entry.time)}`);
      const fromUser = entry.role === "user";
      return messageItem({
        side: fromUser ? "user" : "harness",
        avatar: fromUser ? userSvg() : harnessSvg(),
        meta: `${fromUser ? "To" : "From"} ${label} · ${clock(entry.time)}`,
        text: entry.text,
      });
    });
    items.reverse();
    const now = liveItems(sessionId);
    if (!now.length && working(node.id) && (selected.kind !== "agent" || insight.nodes[node.id]?.agents.find((agent) => agent.id === sessionId)?.active)) {
      now.push(typingItem({ avatar: harnessSvg(), meta: `${label} · ${run.status === "paused" ? "paused" : (run.activity?.[node.id] ?? "working")}` }));
    }
    return [...now, ...items];
  }

  function drawThread() {
    const picked = selectedAgent();
    const title = body.querySelector(".run-chat .run-chat-title");
    if (picked) {
      const label = picked.agent && !picked.agent.root ? `${picked.node.label} › ${picked.agent.label}` : picked.node.label;
      title.textContent = `Journal · ${label}`;
      const items = picked.sessionId ? agentThread(picked.node, picked.sessionId, label) : [];
      if (!items.length) items.push(element("li", "run-chat-empty", "Nothing has happened here yet."));
      thread.replaceChildren(...items);
      return;
    }
    title.textContent = "Journal · the whole run";
    const kinds = new Map(run.workflow.nodes.map((node) => [node.id, node.kind]));
    const messages = run.messages.map((message) => {
      const fromUser = kinds.get(message.from) === "user";
      return messageItem({
        side: fromUser ? "user" : "harness",
        avatar: fromUser ? userSvg() : harnessSvg(),
        meta: `${labelOf(run, message.from)} → ${names(run, message.to)}${message.steer ? " · steered" : ""}${message.note ? " · update, still working" : ""} · ${clock(message.at)}`,
        text: message.text,
        error: message.error,
        stopped: message.stopped,
        steer: message.steer,
      });
    });
    messages.reverse();
    const now = liveItems();
    // A harness at work that is not writing right now shows what it is doing.
    const writingNodes = new Set(Object.entries(live).filter(([, sessions]) => Object.keys(sessions).length).map(([id]) => id));
    for (const id of run.status === "stopped" || run.status === "finished" ? [] : run.waitingOn) {
      if (!writingNodes.has(id)) now.push(typingItem({ avatar: harnessSvg(), meta: `${labelOf(run, id)} · ${run.status === "paused" ? "paused" : (run.activity?.[id] ?? "waiting to start")}` }));
    }
    thread.replaceChildren(...now, ...queueItems(run, act), ...messages);
  }

  function redrawThread() {
    const picked = selectedAgent();
    const key = JSON.stringify([run.status, run.waitingOn, run.messages.length, run.queue ?? [], run.activity ?? {}, selected, picked ? trace.length : 0, live, picked?.agent?.active ?? null]);
    if (key === drawnThread) return;
    drawnThread = key;
    const atTop = log.scrollTop < 40;
    drawThread();
    // What is happening now stays in sight at the top.
    if (atTop) log.scrollTop = 0;
  }

  // The composer: on a user's turn it sends as that user; while harnesses work it queues, and its stop button
  // interrupts them. With a working harness or subagent selected, it sends that agent a message of its own, and its
  // stop button stops that agent.
  const chatBox = wireComposer(composer, {
    send: (text) => {
      const picked = selectedAgent();
      if (picked && working(picked.node.id)) return act("POST", `/api/runs/${runId}/nodes/${picked.node.id}/message`, { text, sessionId: picked.sessionId });
      return run && act("POST", `/api/runs/${runId}/messages`, { text });
    },
    stop: () => {
      const picked = selectedAgent();
      if (picked && working(picked.node.id)) return act("POST", `/api/runs/${runId}/nodes/${picked.node.id}/stop`, { sessionId: picked.sessionId });
      return run && act("POST", `/api/runs/${runId}/interrupt`);
    },
  });
  function showComposer() {
    const picked = selectedAgent();
    let mode;
    let placeholder = "";
    if (picked) {
      const label = picked.agent && !picked.agent.root ? picked.agent.label : picked.node.label;
      const busy = working(picked.node.id) && (!picked.agent || picked.agent.root || picked.agent.active || Boolean(live[picked.node.id]?.[picked.agent.id]));
      mode = busy ? "queue" : "none";
      placeholder = `Message ${label}: it reads it at its next step…`;
    } else {
      mode = composerMode(run);
      placeholder = mode === "send" ? `Message as ${labelOf(run, run.turn)}…` : mode === "queue" ? "Queue a message, or stop them…" : "";
    }
    chatBox.set(mode, placeholder);
    // With an agent selected, Enter sends to it at once; the send button stays beside the stop button.
    composer.querySelector(".run-send").hidden = false;
    note.textContent =
      run.status === "paused"
        ? "The run is paused: harnesses finish what they are doing and start nothing new."
        : run.status === "stopped"
          ? "The run has stopped."
          : run.status === "finished"
            ? "The run has finished."
            : picked && mode === "none"
              ? `${picked.agent && !picked.agent.root ? picked.agent.label : picked.node.label} is not working now.`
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

  function drawPanel(force = false) {
    if (!run || !panels.properties.open) return;
    const key = JSON.stringify([selected, run.status, run.turn, run.waitingOn, run.activity ?? {}, run.messages.length, run.name, run.environmentId, run.logGroupId, files, trace.length, insight]);
    if (key === drawnPanel && !force) return;
    drawnPanel = key;
    const scroll = panel.scrollTop;
    const openFolds = new Set([...panel.querySelectorAll("details[open] > summary")].map((item) => item.textContent));
    panel.replaceChildren();
    const facts = element("dl", "run-facts");
    if (selected.kind === "run") {
      panel.append(heading("Statistics · the whole run"), statsElement(insight.stats), heading("Run"));
      const group = places.logGroups.find((item) => item.id === run.logGroupId);
      const place = places.environments.find((item) => item.id === run.environmentId);
      fact(facts, "Name", run.name);
      fact(facts, "Status", runStatus(run));
      fact(facts, "Workflow", run.workflow.name);
      fact(facts, "Started", new Date(run.startedAt).toLocaleString());
      fact(facts, "Log group", group ? group.name : run.logGroupId);
      fact(facts, "Environment", place ? `${place.name}: ${place.folder}` : (files.folder ?? run.environmentId));
      fact(facts, "Messages", String(run.messages.length));
      const settings = element("button", "form-button", "Edit settings");
      settings.type = "button";
      settings.addEventListener("click", () => openRun(run.workflowId));
      panel.append(facts, settings, heading("Files written"), fileList());
    } else if (selected.kind === "agent") {
      const picked = selectedAgent();
      if (!picked?.agent) {
        panel.append(element("p", "run-properties-empty", "Loading…"));
        return;
      }
      const { node, agent } = picked;
      panel.append(heading(`Statistics · ${agent.label}`), statsElement(agent.stats), heading("Subagent"));
      fact(facts, "Name", agent.name || agent.label);
      fact(facts, "Task", agent.label);
      fact(facts, "Harness", node.label);
      const parent = insight.nodes[node.id]?.agents.find((item) => item.id === agent.parent);
      fact(facts, "Launched by", parent ? (parent.root ? node.label : parent.label) : "—");
      fact(facts, "Model", agent.model ?? "—");
      fact(facts, "State", live[node.id]?.[agent.id] ? "Writing" : agent.active ? "Working" : "Done");
      fact(facts, "Session", agent.id);
      panel.append(facts, heading("Trace"), traceElement(trace, run.sessions?.[node.id] ?? null, { only: agent.id }));
    } else if (selected.kind === "node") {
      const node = run.workflow.nodes.find((item) => item.id === selected.id);
      if (!node) return select({ kind: "run" });
      if (node.kind === "harness") panel.append(heading(`Statistics · ${node.label}`), statsElement(insight.nodes[node.id]?.stats));
      panel.append(heading(node.kind === "user" ? "User" : "Harness"));
      fact(facts, "Name", node.label);
      fact(facts, "Start", node.id === run.workflow.startId ? "Yes" : "No");
      const state = run.turn === node.id ? "Its turn" : run.waitingOn.includes(node.id) ? (run.status === "paused" ? "Paused" : (run.activity?.[node.id] ?? "Working")) : "Idle";
      fact(facts, "State", state);
      const sent = run.messages.filter((message) => message.from === node.id).length;
      const received = run.messages.filter((message) => message.to.includes(node.id)).length;
      fact(facts, "Messages", `${sent} sent, ${received} received`);
      const outgoing = run.workflow.edges.filter((edge) => edge.from === node.id).map((edge) => labelOf(run, edge.to));
      const incoming = run.workflow.edges.filter((edge) => edge.to === node.id).map((edge) => labelOf(run, edge.from));
      fact(facts, "Sends to", outgoing.join(", ") || "Nobody");
      fact(facts, "Hears from", incoming.join(", ") || "Nobody");
      if (node.kind === "harness") {
        const subagents = (insight.nodes[node.id]?.agents ?? []).filter((agent) => !agent.root);
        fact(facts, "Subagents", subagents.length ? `${subagents.length} (${subagents.filter((agent) => agent.active).length} working)` : "None");
        fact(facts, "Session", run.sessions?.[node.id] ?? "Not started");
      }
      panel.append(facts);
      if (node.kind === "harness") {
        panel.append(heading("Files written"), fileList(node.id));
        const traceHead = heading("Trace");
        const open = element("button", "form-button run-trace-open", "Open in a window");
        open.type = "button";
        open.addEventListener("click", () => openTraceWindow(runId, node, run.sessions?.[node.id] ?? null));
        traceHead.append(open);
        panel.append(traceHead, traceElement(trace, run.sessions?.[node.id] ?? null));
      }
    } else {
      panel.append(heading("Arrow"));
      fact(facts, "From", labelOf(run, selected.from));
      fact(facts, "To", labelOf(run, selected.to));
      const carried = run.messages.filter((message) => message.from === selected.from && message.to.includes(selected.to));
      fact(facts, "Messages", String(carried.length));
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

  function redraw() {
    redrawThread();
    showComposer();
    drawPanel();
  }

  function show(latest) {
    const before = run;
    run = latest.find((item) => item.id === runId) ?? run;
    if (!run) return;
    win.querySelector(".window-title").textContent = run.name;
    const workflowKey = JSON.stringify(run.workflow);
    if (workflowKey !== drawnWorkflow) {
      drawWorkflow(run.workflow);
      drawnWorkflow = workflowKey;
      drawnAgents = "";
      select(selected);
    }
    for (const [id, el] of nodeElements) {
      el.classList.toggle("turn", run.status === "running" && run.turn === id);
      el.classList.toggle("working", run.status === "running" && run.waitingOn.includes(id));
      el.querySelector(".workflow-node-detail").textContent =
        run.turn === id ? "Your turn" : run.waitingOn.includes(id) ? (run.activity?.[id] ?? "Working") : run.workflow.nodes.find((node) => node.id === id)?.kind === "user" ? "User" : "Harness";
    }
    body.querySelector(".run-view-status").textContent = runStatus(run);
    body.querySelector(".run-view-status").dataset.status = run.status;
    body.querySelector(".workflow-hint").textContent = `${run.workflow.name} · started ${new Date(run.startedAt).toLocaleString()} · right-click a node or a subagent for what it can do`;
    redraw();
    if (before !== run) {
      refreshDetails();
      refreshInsight();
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
      if (traceNode()) refreshDetails();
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
  const relayout = () => layoutPanels();
  addEventListener("resize", relayout);
  if (initial) show([initial]);
  const stopWatching = watchRuns(show);
  setWindowCloseHandler(win, () => {
    stopWatching();
    clearInterval(liveTimer);
    clearInterval(detailTimer);
    removeEventListener("resize", relayout);
    document.removeEventListener("run-places-changed", reloadPlaces);
  });
  textarea.focus();
}

/** Open a harness node's trace in a window of its own, the newest first, refreshed while the window is open. */
function openTraceWindow(runId, node, rootId, agent = null) {
  const win = openWindow({ id: `run-trace-${runId}-${node.id}${agent ? `-${agent.id}` : ""}`, title: `Trace: ${node.label}${agent ? ` › ${agent.label}` : ""}`, host: desktop() });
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

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const sizeOf = (box) => ({ width: box.width ?? NODE.width, height: box.height ?? NODE.height });

function center(box) {
  const { width, height } = sizeOf(box);
  return { x: box.x + width / 2, y: box.y + height / 2 };
}

/** Where the line from a box's center toward a point leaves the box. */
function border(box, toward) {
  const { width, height } = sizeOf(box);
  const c = center(box);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const scale = Math.min(dx ? width / 2 / Math.abs(dx) : Infinity, dy ? height / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}
