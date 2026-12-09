// Runs: the Runs view of My Little Whale lists the workflows that can run, each with a play arrow. Opening one shows
// its run window: the log group and the environment of the next run, and Launch, Pause, Restart, View, and Stop.
// View opens the run's canvas: the workflow's nodes, lit by whose turn it is, and below them a chat, laid out like
// Unsloth Studio's, where the user whose turn it is writes. A run in progress also has an icon on the desktop
// (desktop.js), which opens the same run window. web/public/run.js holds the rules of a run.
import { request } from "/api.js";
import { iconItem, onOpen } from "/finder-items.js";
import { harnessSvg } from "/harnesses.js";
import { LIMITS, defaultRunName, folderName, isActive } from "/run.js";
import { openFileWindow, traceElement } from "/run-trace.js";
import { harnessChat } from "/trace.js";
import { NODE, userSvg, workflowSvg } from "/workflows.js";
import { openWindow, setWindowCloseHandler } from "/window.js";

const desktop = () => document.getElementById("desktop");
const SVG_NS = "http://www.w3.org/2000/svg";
const STAGE = { width: 3000, height: 2000 };
const POLL_MS = 3000;

// One list of runs, asked of the server every few seconds while anything watches it: the desktop always does.
const listeners = new Set();
let runs = [];
let timer = null;

/** Call `listener` with the runs now and whenever they change; returns a function that stops watching. */
export function watchRuns(listener) {
  listeners.add(listener);
  listener(runs);
  if (!timer) {
    refreshRuns();
    timer = setInterval(refreshRuns, POLL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearInterval(timer);
    timer = null;
  };
}

/** Ask the server for the runs again and tell every watcher. */
export async function refreshRuns() {
  try {
    runs = (await request("GET", "/api/runs")).runs;
  } catch (error) {
    console.warn("LittleWhale: could not load the runs.", error);
    return;
  }
  for (const listener of listeners) listener(runs);
}

// Whatever changes a run says so, and every watcher hears of it at once.
document.addEventListener("runs-changed", refreshRuns);

/** Send a request and return {ok, body}, so the server's reason for refusing can be shown. */
async function call(method, url, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { ok: response.ok, body: await response.json().catch(() => ({})) };
}

const labelOf = (run, id) => run.workflow.nodes.find((node) => node.id === id)?.label ?? id;
const names = (run, ids) => ids.map((id) => labelOf(run, id)).join(", ");

/** What a run is doing, in a few words. */
export function runStatus(run) {
  if (run.status === "paused") return "Paused";
  if (run.status === "stopped") return "Stopped";
  if (run.status === "finished") return "Finished";
  if (run.turn) return `Waiting for ${labelOf(run, run.turn)}`;
  if (run.waitingOn.length === 1) return `${labelOf(run, run.waitingOn[0])}: ${run.activity?.[run.waitingOn[0]] ?? "working"}`;
  if (run.waitingOn.length) return `${names(run, run.waitingOn)} working`;
  return "Running";
}

/** How long a run has been going, as "45s", "12m", or "3h 5m". */
export function elapsed(run, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - Date.parse(run.startedAt)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** A run's icon: the workflow's two boxes and arrow, with a green play button. */
export function playSvg() {
  return workflowSvg().replace(
    "</svg>",
    '<circle cx="48" cy="17" r="13" fill="#3DDC84" stroke="#1E1E22" stroke-width="2"/><path d="M44 10.5 55 17 44 23.5Z" fill="#1E1E22"/></svg>',
  );
}

/** Fill the view's item list with the workflows, each with a play arrow. */
export function renderRuns(list, view) {
  let workflows = [];
  let current = [];

  function draw() {
    list.replaceChildren(
      ...workflows.map((workflow) => {
        const li = iconItem({ label: workflow.name, svg: playSvg() });
        const button = li.firstChild;
        button.dataset.id = workflow.id;
        const dot = document.createElement("span");
        dot.className = "status-dot";
        button.append(dot);
        const run = current.find((item) => item.workflowId === workflow.id && isActive(item));
        button.dataset.run = run?.status ?? "idle";
        button.dataset.ready = String(Boolean(workflow.startId));
        button.title = run ? `${run.name} · ${runStatus(run)}` : workflow.startId ? "Ready to run" : "Cannot run: the workflow has no nodes";
        onOpen(button, () => openRun(workflow.id));
        return li;
      }),
    );
  }

  const refresh = async () => {
    workflows = (await request("GET", "/api/workflows")).workflows;
    draw();
  };
  const refreshQuietly = () => refresh().catch(() => {});
  const stopWatching = watchRuns((latest) => {
    current = latest;
    draw();
  });
  document.addEventListener("workflows-changed", refreshQuietly);
  refresh().catch((error) => console.warn("LittleWhale: could not load the workflows.", error));
  return () => {
    stopWatching();
    document.removeEventListener("workflows-changed", refreshQuietly);
  };
}

/**
 * Open a workflow's run window: the run in progress, or the settings of the next one. The Runs view and the
 * desktop icon of a run in progress both open it.
 */
export async function openRun(workflowId) {
  const win = openWindow({ id: `run-${workflowId}`, title: "Run", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  let workflow;
  let logGroups = [];
  let environments = [];
  let root = "";
  try {
    const [workflowList, groupList, environmentList] = await Promise.all([
      request("GET", "/api/workflows"),
      request("GET", "/api/log-groups"),
      request("GET", "/api/environments"),
    ]);
    workflow = workflowList.workflows.find((item) => item.id === workflowId);
    logGroups = groupList.logGroups;
    ({ environments, root } = environmentList);
  } catch (error) {
    console.warn("LittleWhale: could not load the run settings.", error);
  }
  delete body.dataset.loading;
  if (!workflow) {
    body.textContent = "This workflow no longer exists.";
    return;
  }
  win.querySelector(".window-title").textContent = `Run ${workflow.name}`;
  win.style.height = `${Math.max(260, Math.min(720, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("provider-form-body");
  body.innerHTML = `
    <form class="provider-form run-form">
      <div class="run-head"><span class="run-head-icon">${playSvg()}</span><div><h3 class="run-title"></h3><p class="run-state"></p></div></div>
      <label>Name of the run<input name="runName" autocomplete="off" maxlength="${LIMITS.name}"></label>
      <label>Log group<select name="logGroup"></select></label>
      <label>Log group name<input name="logGroupName" autocomplete="off" maxlength="${LIMITS.name}"></label>
      <label>Environment<select name="environment"></select></label>
      <label>Environment name<input name="environmentName" autocomplete="off" maxlength="${LIMITS.name}"></label>
      <label>Folder<span class="run-folder-row"><input name="folder" autocomplete="off" spellcheck="false" maxlength="${LIMITS.folder}"><button type="button" class="form-button" data-action="browse">Browse…</button></span></label>
      <div class="folder-picker" hidden>
        <div class="folder-picker-bar"><button type="button" class="form-button" data-picker="up">Up</button><span class="folder-picker-path"></span></div>
        <ul class="folder-picker-list"></ul>
        <div class="folder-picker-buttons"><button type="button" class="form-button primary" data-picker="choose">Use this folder</button><button type="button" class="form-button" data-picker="cancel">Cancel</button></div>
      </div>
      <dl class="run-facts"></dl>
      <p class="provider-form-note">The run's agents read and write only in its environment's folder, which can be any folder. Renaming an environment renames its folder when the folder is still where its name put it. Logs come later; for now the run keeps its log group's id.</p>
      <p class="run-error" role="alert"></p>
      <div class="provider-form-buttons run-buttons">
        <button type="button" class="form-button primary" data-action="launch">Launch</button>
        <button type="button" class="form-button" data-action="save">Save</button>
        <button type="button" class="form-button" data-action="pause">Pause</button>
        <button type="button" class="form-button" data-action="restart">Restart</button>
        <button type="button" class="form-button" data-action="view">View</button>
        <button type="button" class="form-button" data-action="stop">Stop</button>
      </div>
    </form>`;
  const form = body.querySelector("form");
  const { runName, logGroup, logGroupName, environment, environmentName, folder } = form.elements;
  const button = (action) => form.querySelector(`[data-action="${action}"]`);
  const error = form.querySelector(".run-error");
  form.querySelector(".run-title").textContent = workflow.name;

  const fill = (select, items, newLabel) => {
    const value = select.value;
    select.replaceChildren(new Option(newLabel, "new"), ...items.map((item) => new Option(item.name, item.id)));
    if ([...select.options].some((option) => option.value === value)) select.value = value;
  };
  const reloadPlaces = async () => {
    [{ logGroups }, { environments, root }] = await Promise.all([request("GET", "/api/log-groups"), request("GET", "/api/environments")]);
    fill(logGroup, logGroups, "New log group");
    fill(environment, environments, "New environment");
    document.dispatchEvent(new Event("run-places-changed"));
  };
  fill(logGroup, logGroups, "New log group");
  fill(environment, environments, "New environment");

  // What the fields hold: the run in progress's settings, or a new log group and environment named for the time.
  let defaultName = defaultRunName(workflow.name);
  let folderEdited = false;
  let dirty = false;
  const namedFolder = (name) => `${root}/${folderName(name || defaultName)}`;
  const savedEnvironment = () => environments.find((item) => item.id === environment.value);
  const savedGroup = () => logGroups.find((item) => item.id === logGroup.value);
  const showGroup = () => {
    logGroupName.value = savedGroup()?.name ?? defaultName;
  };
  const showEnvironment = () => {
    const place = savedEnvironment();
    environmentName.value = place?.name ?? defaultName;
    folder.value = place?.folder ?? namedFolder(environmentName.value);
    folderEdited = false;
  };
  const setDefaults = () => {
    defaultName = defaultRunName(workflow.name);
    runName.value = defaultName;
    logGroup.value = "new";
    environment.value = "new";
    showGroup();
    showEnvironment();
    dirty = false;
  };
  setDefaults();
  logGroup.addEventListener("change", () => {
    showGroup();
    dirty = true;
  });
  environment.addEventListener("change", () => {
    showEnvironment();
    dirty = true;
  });
  environmentName.addEventListener("input", () => {
    // A folder where the name puts it follows the name, for a new environment and a saved one alike.
    const place = savedEnvironment();
    const following = !folderEdited && (!place || place.folder === namedFolder(place.name));
    if (following) folder.value = namedFolder(environmentName.value);
  });
  folder.addEventListener("input", () => {
    folderEdited = true;
  });
  form.addEventListener("input", () => {
    dirty = true;
    showButtons();
  });

  // Choosing any folder of the machine, a level at a time.
  const picker = form.querySelector(".folder-picker");
  let pickerPath = "";
  const browse = async (path) => {
    const answer = await call("GET", `/api/folders?path=${encodeURIComponent(path)}`).catch(() => ({ ok: false, body: {} }));
    if (!answer.ok) {
      error.textContent = answer.body.error ?? "The folder cannot be read.";
      return;
    }
    pickerPath = answer.body.path;
    picker.querySelector(".folder-picker-path").textContent = pickerPath;
    picker.querySelector('[data-picker="up"]').disabled = !answer.body.parent;
    picker.querySelector('[data-picker="up"]').dataset.parent = answer.body.parent ?? "";
    const list = picker.querySelector(".folder-picker-list");
    list.replaceChildren(
      ...answer.body.folders.map((name) => {
        const li = document.createElement("li");
        const item = document.createElement("button");
        item.type = "button";
        item.className = "folder-picker-item";
        item.textContent = name;
        item.addEventListener("click", () => browse(`${pickerPath.replace(/\/$/, "")}/${name}`));
        li.append(item);
        return li;
      }),
    );
    if (!answer.body.folders.length) list.innerHTML = `<li class="folder-picker-empty">No folders inside.</li>`;
    picker.hidden = false;
  };
  button("browse").addEventListener("click", () => browse(folder.value.trim() || "~"));
  picker.querySelector('[data-picker="up"]').addEventListener("click", (event) => browse(event.currentTarget.dataset.parent));
  picker.querySelector('[data-picker="cancel"]').addEventListener("click", () => {
    picker.hidden = true;
  });
  picker.querySelector('[data-picker="choose"]').addEventListener("click", () => {
    folder.value = pickerPath;
    folderEdited = true;
    dirty = true;
    picker.hidden = true;
    showButtons();
  });

  let run = null; // the run in progress, or the latest one
  let active = false;
  function showButtons() {
    button("launch").disabled = active || !workflow.startId;
    button("save").disabled = !active || !dirty;
    button("pause").disabled = !active;
    button("pause").textContent = run?.status === "paused" ? "Resume" : "Pause";
    button("restart").disabled = !active;
    button("stop").disabled = !active;
    button("view").disabled = !run;
  }
  const show = (latest) => {
    const mine = latest.filter((item) => item.workflowId === workflowId);
    run = mine.find(isActive) ?? mine[0] ?? null;
    const wasActive = active;
    active = Boolean(run && isActive(run));
    form.querySelector(".run-state").textContent = run ? `${run.name}: ${runStatus(run)}${active ? ` · ${elapsed(run)}` : ""}` : "Not run yet";
    form.dataset.active = String(active);
    // A run in progress shows its own settings, which can change while it runs; once it stops, the fields offer
    // a new run again.
    if (active && (!wasActive || !dirty)) {
      runName.value = run.name;
      logGroup.value = run.logGroupId;
      environment.value = run.environmentId;
      showGroup();
      showEnvironment();
      dirty = false;
    } else if (!active && wasActive) setDefaults();
    const facts = form.querySelector(".run-facts");
    facts.replaceChildren();
    if (active) {
      for (const [term, value] of [
        ["Log group id", run.logGroupId],
        ["Started", new Date(run.startedAt).toLocaleString()],
      ]) {
        const dt = document.createElement("dt");
        dt.textContent = term;
        const dd = document.createElement("dd");
        dd.textContent = value;
        facts.append(dt, dd);
      }
    }
    showButtons();
  };
  const stopWatching = watchRuns(show);
  setWindowCloseHandler(win, stopWatching);

  const act = async (method, url, payload) => {
    error.textContent = "";
    const answer = await call(method, url, payload).catch(() => ({ ok: false, body: {} }));
    if (!answer.ok) error.textContent = answer.body.error ?? "The server did not answer.";
    else document.dispatchEvent(new Event("runs-changed"));
    return answer;
  };

  /** Rename the saved log group and environment the fields name, and point the environment at its folder. */
  const saveNamed = async () => {
    const group = savedGroup();
    if (group && logGroupName.value.trim() && logGroupName.value.trim() !== group.name) {
      if (!(await act("PATCH", `/api/log-groups/${group.id}`, { name: logGroupName.value.trim() })).ok) return false;
    }
    const place = savedEnvironment();
    if (place) {
      const change = {};
      if (environmentName.value.trim() && environmentName.value.trim() !== place.name) change.name = environmentName.value.trim();
      if (folderEdited && folder.value.trim() && folder.value.trim() !== place.folder) change.folder = folder.value.trim();
      if (Object.keys(change).length && !(await act("PATCH", `/api/environments/${place.id}`, change)).ok) return false;
    }
    return true;
  };
  const chosen = () => ({
    name: runName.value.trim() || defaultName,
    logGroup: logGroup.value === "new" ? { name: logGroupName.value.trim() || defaultName } : { id: logGroup.value },
    environment:
      environment.value === "new"
        ? { name: environmentName.value.trim() || defaultName, folder: folder.value.trim() }
        : { id: environment.value },
  });

  button("launch").addEventListener("click", async () => {
    if (!(await saveNamed())) return;
    const answer = await act("POST", "/api/runs", { workflowId, ...chosen() });
    if (!answer.ok) return;
    await reloadPlaces();
    dirty = false;
    show([answer.body, ...runs.filter((item) => item.id !== answer.body.id)]);
    openRunView(answer.body.id, answer.body);
  });
  button("save").addEventListener("click", async () => {
    if (!run || !(await saveNamed())) return;
    const answer = await act("PATCH", `/api/runs/${run.id}`, chosen());
    await reloadPlaces();
    if (!answer.ok) return;
    dirty = false;
    show([answer.body, ...runs.filter((item) => item.id !== answer.body.id)]);
  });
  button("pause").addEventListener("click", () => run && act("POST", `/api/runs/${run.id}/${run.status === "paused" ? "resume" : "pause"}`));
  button("restart").addEventListener("click", () => run && act("POST", `/api/runs/${run.id}/restart`));
  button("stop").addEventListener("click", () => run && act("POST", `/api/runs/${run.id}/stop`));
  button("view").addEventListener("click", () => run && openRunView(run.id));
}

/**
 * Open a run's canvas: the chat on the left, the workflow as it was launched in the middle, and on the right the
 * properties of what is selected: the run itself, a node, or an arrow. A harness shows its trace there, and the
 * run and its harnesses list the files of the environment they wrote, each opening in its own window.
 * `initial` is the run as the caller has it, shown until the watched list holds it.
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
    <section class="run-chat" aria-label="Chat">
      <p class="run-chat-title"></p>
      <div class="run-chat-log"><ol class="run-chat-thread"></ol></div>
      <p class="run-chat-note"></p>
      <form class="run-composer" hidden>
        <textarea name="text" rows="1" maxlength="${LIMITS.text}" aria-label="Message"></textarea>
        <button type="submit" class="run-send" aria-label="Send"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg></button>
      </form>
    </section>
    <div class="workflow-canvas run-canvas">
      <div class="workflow-stage">
        <svg class="workflow-edges"><defs>
          <marker id="run-arrow-${runId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#BDAAF1"/></marker>
        </defs><g data-part="edges"></g></svg>
      </div>
    </div>
    <aside class="run-properties" aria-label="Properties"></aside>`;
  const canvas = body.querySelector(".run-canvas");
  const stage = body.querySelector(".workflow-stage");
  stage.style.width = `${STAGE.width}px`;
  stage.style.height = `${STAGE.height}px`;
  const edgeLayer = body.querySelector('[data-part="edges"]');
  const panel = body.querySelector(".run-properties");
  const log = body.querySelector(".run-chat-log");
  const thread = body.querySelector(".run-chat-thread");
  const note = body.querySelector(".run-chat-note");
  const composer = body.querySelector(".run-composer");
  const textarea = composer.elements.text;
  const nodeElements = new Map();
  const edgeElements = new Map();
  let run = null;
  let drawnWorkflow = "";
  let drawnThread = "";
  let drawnPanel = "";
  let selected = { kind: "run" };
  let files = { folder: null, files: [] };
  let trace = [];
  let places = { logGroups: [], environments: [] };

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
        const a = byId.get(edge.from);
        const b = byId.get(edge.to);
        let start = border(a, center(b));
        let end = border(b, center(a));
        if (keys.has(`${edge.to}>${edge.from}`)) {
          const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
          const shift = { x: (-(end.y - start.y) / length) * 7, y: ((end.x - start.x) / length) * 7 };
          start = { x: start.x + shift.x, y: start.y + shift.y };
          end = { x: end.x + shift.x, y: end.y + shift.y };
        }
        const group = document.createElementNS(SVG_NS, "g");
        group.setAttribute("class", "run-edge");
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
        group.addEventListener("click", (event) => {
          event.stopPropagation();
          select({ kind: "edge", from: edge.from, to: edge.to });
        });
        edgeElements.set(`${edge.from}>${edge.to}`, group);
        return group;
      }),
    );
  }

  /** The selected harness, whose own chat the left panel shows instead of the run's. */
  const chatHarness = () => (selected.kind === "node" ? run.workflow.nodes.find((node) => node.id === selected.id && node.kind === "harness") : null) ?? null;

  /** A harness's own chat: what its agent was told and answered, from its trace, with the tools it used named. */
  function drawHarnessThread(node) {
    const items = harnessChat(trace, run.sessions?.[node.id] ?? null).map((entry) => {
      const li = document.createElement("li");
      if (entry.role === "tool") {
        li.className = `run-message run-chat-tool${entry.error ? " failed" : ""}`;
        li.textContent = `${entry.error ? "✕" : "⚙"} Used ${entry.text}`;
        return li;
      }
      const fromUser = entry.role === "user";
      li.className = `run-message ${fromUser ? "from-user" : "from-harness"}`;
      li.innerHTML = `<span class="run-message-avatar"></span><div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"></div></div>`;
      li.querySelector(".run-message-avatar").innerHTML = fromUser ? userSvg() : harnessSvg();
      li.querySelector(".run-message-meta").textContent = `${fromUser ? "To" : "From"} ${node.label} · ${new Date(entry.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      li.querySelector(".run-message-text").textContent = entry.text;
      return li;
    });
    if (run.waitingOn.includes(node.id) && run.status === "running") {
      const li = document.createElement("li");
      li.className = "run-message from-harness working";
      li.innerHTML = `<span class="run-message-avatar">${harnessSvg()}</span><div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"><span class="run-typing"><i></i><i></i><i></i></span></div></div>`;
      li.querySelector(".run-message-meta").textContent = `${node.label} · ${run.activity?.[node.id] ?? "working"}`;
      items.push(li);
    }
    return items;
  }

  function drawThread() {
    const harness = chatHarness();
    body.querySelector(".run-chat-title").textContent = harness ? `${harness.label}'s chat` : "Run chat";
    if (harness) {
      const items = drawHarnessThread(harness);
      if (!items.length) {
        const li = document.createElement("li");
        li.className = "run-chat-empty";
        li.textContent = "This harness has not been told anything yet.";
        items.push(li);
      }
      thread.replaceChildren(...items);
      log.scrollTop = log.scrollHeight;
      showComposer();
      return;
    }
    const kinds = new Map(run.workflow.nodes.map((node) => [node.id, node.kind]));
    const items = run.messages.map((message) => {
      const li = document.createElement("li");
      const fromUser = kinds.get(message.from) === "user";
      li.className = `run-message ${fromUser ? "from-user" : "from-harness"}${message.error ? " failed" : ""}`;
      li.innerHTML = `<span class="run-message-avatar"></span><div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"></div></div>`;
      li.querySelector(".run-message-avatar").innerHTML = fromUser ? userSvg() : harnessSvg();
      li.querySelector(".run-message-meta").textContent = `${labelOf(run, message.from)} → ${names(run, message.to)} · ${new Date(message.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      li.querySelector(".run-message-text").textContent = message.text;
      return li;
    });
    // Each harness still working shows a typing line until it answers.
    for (const id of run.status === "stopped" || run.status === "finished" ? [] : run.waitingOn) {
      const li = document.createElement("li");
      li.className = "run-message from-harness working";
      li.innerHTML = `<span class="run-message-avatar">${harnessSvg()}</span><div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"><span class="run-typing"><i></i><i></i><i></i></span></div></div>`;
      li.querySelector(".run-message-meta").textContent = `${labelOf(run, id)} · ${run.status === "paused" ? "paused" : (run.activity?.[id] ?? "waiting to start")}`;
      items.push(li);
    }
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    thread.replaceChildren(...items);
    if (atBottom || !drawnThread) log.scrollTop = log.scrollHeight;
  }

  // ---- The properties panel ----

  function select(next) {
    selected = next;
    for (const [id, el] of nodeElements) el.classList.toggle("selected", next.kind === "node" && next.id === id);
    for (const [key, el] of edgeElements) el.classList.toggle("selected", next.kind === "edge" && key === `${next.from}>${next.to}`);
    drawnPanel = "";
    if (run) {
      if (chatHarness()?.id !== trace.nodeId) trace = [];
      redrawThread();
      showComposer();
    }
    refreshDetails();
  }
  canvas.addEventListener("click", () => select({ kind: "run" }));

  /** Load what the selection shows that the run list lacks: the files, and a harness's trace. */
  async function refreshDetails() {
    if (!run) return;
    const asked = selected;
    const node = selected.kind === "node" ? run.workflow.nodes.find((item) => item.id === selected.id) : null;
    const [nextFiles, nextTrace] = await Promise.all([
      request("GET", `/api/runs/${runId}/files`).catch(() => files),
      node?.kind === "harness" ? request("GET", `/api/runs/${runId}/trace?node=${node.id}`).then((answer) => answer.events, () => trace) : Promise.resolve([]),
    ]);
    // A selection changed while loading is drawn by its own load.
    if (asked !== selected) return;
    files = nextFiles;
    trace = nextTrace;
    trace.nodeId = node?.id ?? null;
    drawPanel();
    redrawThread();
    showComposer();
  }

  const fact = (list, term, value) => {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    if (value instanceof Node) dd.append(value);
    else dd.textContent = value;
    list.append(dt, dd);
  };
  const heading = (text) => {
    const h = document.createElement("h4");
    h.className = "run-properties-heading";
    h.textContent = text;
    return h;
  };

  /** The files of the environment as a list of buttons that open them; `onlyBy` keeps a harness's own. */
  function fileList(onlyBy = null) {
    const wrap = document.createElement("div");
    const shown = files.files.filter((file) => (onlyBy ? file.by.includes(onlyBy) : file.changed));
    if (!shown.length) {
      const empty = document.createElement("p");
      empty.className = "run-properties-empty";
      empty.textContent = onlyBy ? "This harness has written no files yet." : "No files written since the run started.";
      wrap.append(empty);
    } else {
      const list = document.createElement("ul");
      list.className = "run-files";
      for (const file of shown.slice(0, 200)) {
        const li = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.className = "run-file";
        button.title = `${files.folder}/${file.path}`;
        button.innerHTML = `<span class="run-file-name"></span><span class="run-file-meta"></span>`;
        button.querySelector(".run-file-name").textContent = file.path;
        button.querySelector(".run-file-meta").textContent = `${formatSize(file.size)} · ${new Date(file.modifiedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
        button.addEventListener("click", () => openFileWindow(runId, file.path));
        li.append(button);
        list.append(li);
      }
      wrap.append(list);
    }
    return wrap;
  }

  function drawPanel() {
    const key = JSON.stringify([selected, run.status, run.turn, run.waitingOn, run.activity ?? {}, run.messages.length, run.name, run.environmentId, run.logGroupId, files, trace.length]);
    if (key === drawnPanel) return;
    drawnPanel = key;
    const scroll = panel.scrollTop;
    const openFolds = new Set([...panel.querySelectorAll("details[open] > summary")].map((item) => item.textContent));
    panel.replaceChildren();
    const facts = document.createElement("dl");
    facts.className = "run-facts";
    if (selected.kind === "run") {
      panel.append(heading("Run"));
      const group = places.logGroups.find((item) => item.id === run.logGroupId);
      const place = places.environments.find((item) => item.id === run.environmentId);
      fact(facts, "Name", run.name);
      fact(facts, "Status", runStatus(run));
      fact(facts, "Workflow", run.workflow.name);
      fact(facts, "Started", new Date(run.startedAt).toLocaleString());
      fact(facts, "Log group", group ? group.name : run.logGroupId);
      fact(facts, "Environment", place ? `${place.name}: ${place.folder}` : (files.folder ?? run.environmentId));
      fact(facts, "Messages", String(run.messages.length));
      const settings = document.createElement("button");
      settings.type = "button";
      settings.className = "form-button";
      settings.textContent = "Edit settings";
      settings.addEventListener("click", () => openRun(run.workflowId));
      panel.append(facts, settings, heading("Files written"), fileList());
    } else if (selected.kind === "node") {
      const node = run.workflow.nodes.find((item) => item.id === selected.id);
      if (!node) return select({ kind: "run" });
      panel.append(heading(node.kind === "user" ? "User" : "Harness"));
      fact(facts, "Name", node.label);
      fact(facts, "Start", node.id === run.workflow.startId ? "Yes" : "No");
      const state =
        run.turn === node.id ? "Its turn" : run.waitingOn.includes(node.id) ? (run.status === "paused" ? "Paused" : (run.activity?.[node.id] ?? "Working")) : "Idle";
      fact(facts, "State", state);
      const sent = run.messages.filter((message) => message.from === node.id).length;
      const received = run.messages.filter((message) => message.to.includes(node.id)).length;
      fact(facts, "Messages", `${sent} sent, ${received} received`);
      const outgoing = run.workflow.edges.filter((edge) => edge.from === node.id).map((edge) => labelOf(run, edge.to));
      const incoming = run.workflow.edges.filter((edge) => edge.to === node.id).map((edge) => labelOf(run, edge.from));
      fact(facts, "Sends to", outgoing.join(", ") || "Nobody");
      fact(facts, "Hears from", incoming.join(", ") || "Nobody");
      if (node.kind === "harness") fact(facts, "Session", run.sessions?.[node.id] ?? "Not started");
      panel.append(facts);
      if (node.kind === "harness") {
        panel.append(heading("Files written"), fileList(node.id));
        const traceHead = heading("Trace");
        const open = document.createElement("button");
        open.type = "button";
        open.className = "form-button run-trace-open";
        open.textContent = "Open in a window";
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
        const list = document.createElement("ol");
        list.className = "run-carried";
        for (const message of carried) {
          const li = document.createElement("li");
          li.innerHTML = `<span class="run-message-meta"></span><div class="run-carried-text"></div>`;
          li.querySelector(".run-message-meta").textContent = new Date(message.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
          li.querySelector(".run-carried-text").textContent = message.text;
          list.append(li);
        }
        panel.append(heading("What went along it"), list);
      }
    }
    for (const summary of panel.querySelectorAll("details > summary")) if (openFolds.has(summary.textContent)) summary.parentElement.open = true;
    panel.scrollTop = scroll;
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
    body.querySelector(".workflow-hint").textContent = `${run.workflow.name} · started ${new Date(run.startedAt).toLocaleString()} · select a node or an arrow to see it`;
    redrawThread();
    showComposer();
    if (before !== run) refreshDetails();
  }

  function redrawThread() {
    const harness = chatHarness();
    const threadKey = JSON.stringify([run.status, run.waitingOn, run.messages.length, run.activity ?? {}, harness?.id ?? null, harness ? trace.length : 0]);
    if (threadKey !== drawnThread) {
      drawThread();
      drawnThread = threadKey;
    }
  }

  // The chat box shows when the turn is a user's and the run's chat is shown: they write, and it goes to every
  // node their arrows reach.
  function showComposer() {
    const harness = chatHarness();
    const writing = run.status === "running" && Boolean(run.turn) && !harness;
    composer.hidden = !writing;
    textarea.placeholder = writing ? `Message as ${labelOf(run, run.turn)}…` : "";
    note.textContent =
      run.status === "paused"
        ? "The run is paused: harnesses finish what they are doing and start nothing new. Resume it from its run window."
        : run.status === "stopped"
          ? "The run has stopped."
          : run.status === "finished"
            ? "The run has finished: no harness is working and no user has the turn."
            : harness && run.turn && run.status === "running"
              ? `It is ${labelOf(run, run.turn)}'s turn: select the run or a user to write.`
              : !harness && !run.messages.length && !run.waitingOn.length && !writing
                ? "Nothing has been said yet."
                : "";
    note.hidden = !note.textContent;
  }

  const fit = () => {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  };
  textarea.addEventListener("input", fit);
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      composer.requestSubmit();
    }
  });
  composer.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = textarea.value.trim();
    if (!text || !run) return;
    const answer = await call("POST", `/api/runs/${run.id}/messages`, { text }).catch(() => ({ ok: false, body: {} }));
    if (!answer.ok) {
      note.textContent = answer.body.error ?? "The server did not answer.";
      note.hidden = false;
      return;
    }
    textarea.value = "";
    fit();
    show([answer.body]);
    document.dispatchEvent(new Event("runs-changed"));
  });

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
  if (initial) show([initial]);
  const stopWatching = watchRuns(show);
  setWindowCloseHandler(win, () => {
    stopWatching();
    document.removeEventListener("run-places-changed", reloadPlaces);
  });
  textarea.focus();
}

/** Open a harness node's trace in a window of its own, refreshed while the window is open. */
function openTraceWindow(runId, node, rootId) {
  const win = openWindow({ id: `run-trace-${runId}-${node.id}`, title: `Trace: ${node.label}`, host: desktop() });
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
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    body.replaceChildren(traceElement(events, rootId));
    for (const summary of body.querySelectorAll("details > summary")) if (openFolds.has(summary.textContent)) summary.parentElement.open = true;
    body.scrollTop = atBottom ? body.scrollHeight : scroll;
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

function center(node) {
  return { x: node.x + NODE.width / 2, y: node.y + NODE.height / 2 };
}

/** Where the line from a node's center toward a point leaves the node's box. */
function border(node, toward) {
  const c = center(node);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const scale = Math.min(dx ? NODE.width / 2 / Math.abs(dx) : Infinity, dy ? NODE.height / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}
