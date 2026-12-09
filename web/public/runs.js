// Runs: the Runs view of My Little Whale lists the workflows that can run, each with a play arrow. Opening one shows
// its run window: the log group and the environment of the next run, and Launch, Pause, Restart, View, and Stop.
// View opens the run's canvas: the workflow's nodes, lit by whose turn it is, and below them a chat, laid out like
// Unsloth Studio's, where the user whose turn it is writes. A run in progress also has an icon on the desktop
// (desktop.js), which opens the same run window. web/public/run.js holds the rules of a run.
import { request } from "/api.js";
import { iconItem, onOpen } from "/finder-items.js";
import { harnessSvg } from "/harnesses.js";
import { LIMITS, defaultRunName, folderName, isActive } from "/run.js";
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
  win.style.height = `${Math.max(260, Math.min(680, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("provider-form-body");
  body.innerHTML = `
    <form class="provider-form run-form">
      <div class="run-head"><span class="run-head-icon">${playSvg()}</span><div><h3 class="run-title"></h3><p class="run-state"></p></div></div>
      <label>Log group<select name="logGroup"></select></label>
      <label data-part="new-log-group">Name of the new log group<input name="logGroupName" autocomplete="off" maxlength="${LIMITS.name}"></label>
      <label>Environment<select name="environment"></select></label>
      <label data-part="new-environment">Name of the new environment<input name="environmentName" autocomplete="off" maxlength="${LIMITS.name}"></label>
      <label data-part="new-environment">Folder<input name="folder" autocomplete="off" spellcheck="false" maxlength="${LIMITS.folder}"></label>
      <dl class="run-facts"></dl>
      <p class="provider-form-note">The run's agents will read and write only in its environment's folder. Logs come later; for now the run keeps its log group's id.</p>
      <p class="run-error" role="alert"></p>
      <div class="provider-form-buttons run-buttons">
        <button type="button" class="form-button primary" data-action="launch">Launch</button>
        <button type="button" class="form-button" data-action="pause">Pause</button>
        <button type="button" class="form-button" data-action="restart">Restart</button>
        <button type="button" class="form-button" data-action="view">View</button>
        <button type="button" class="form-button" data-action="stop">Stop</button>
      </div>
    </form>`;
  const form = body.querySelector("form");
  const { logGroup, logGroupName, environment, environmentName, folder } = form.elements;
  const button = (action) => form.querySelector(`[data-action="${action}"]`);
  const error = form.querySelector(".run-error");
  form.querySelector(".run-title").textContent = workflow.name;

  // The next run's settings: a new log group and a new environment, both named after the workflow and the time.
  const fill = (select, items, newLabel) => {
    select.replaceChildren(new Option(newLabel, "new"), ...items.map((item) => new Option(item.name, item.id)));
  };
  fill(logGroup, logGroups, "New log group");
  fill(environment, environments, "New environment");
  let defaultName = defaultRunName(workflow.name);
  logGroupName.value = defaultName;
  environmentName.value = defaultName;
  let folderEdited = false;
  const defaultFolder = () => `${root}/${folderName(environmentName.value || defaultName)}`;
  folder.value = defaultFolder();
  folder.placeholder = defaultFolder();
  environmentName.addEventListener("input", () => {
    if (!folderEdited) folder.value = defaultFolder();
  });
  folder.addEventListener("input", () => {
    folderEdited = true;
  });
  const showNewFields = () => {
    for (const el of form.querySelectorAll('[data-part="new-log-group"]')) el.hidden = logGroup.value !== "new";
    for (const el of form.querySelectorAll('[data-part="new-environment"]')) el.hidden = environment.value !== "new";
  };
  logGroup.addEventListener("change", showNewFields);
  environment.addEventListener("change", showNewFields);
  showNewFields();

  let run = null; // the run in progress, or the latest one
  const show = (latest) => {
    const mine = latest.filter((item) => item.workflowId === workflowId);
    run = mine.find(isActive) ?? mine[0] ?? null;
    const active = Boolean(run && isActive(run));
    form.querySelector(".run-state").textContent = run ? `${run.name}: ${runStatus(run)}${active ? ` · ${elapsed(run)}` : ""}` : "Not run yet";
    // Once a run stops, the next one gets a new log group and environment again, named for the time now.
    if (!active && form.dataset.active === "true") {
      logGroup.value = "new";
      environment.value = "new";
      defaultName = defaultRunName(workflow.name);
      logGroupName.value = environmentName.value = defaultName;
      folderEdited = false;
      folder.value = defaultFolder();
    }
    form.dataset.active = String(active);
    for (const el of form.querySelectorAll("select, input")) el.disabled = active;
    if (active) {
      // A run in progress shows what it uses; its settings change only for the next run.
      logGroup.value = run.logGroupId;
      environment.value = run.environmentId;
      for (const el of form.querySelectorAll("[data-part]")) el.hidden = true;
    } else showNewFields();
    const facts = form.querySelector(".run-facts");
    facts.replaceChildren();
    if (active) {
      const group = logGroups.find((item) => item.id === run.logGroupId);
      const place = environments.find((item) => item.id === run.environmentId);
      for (const [term, value] of [
        ["Log group", group ? `${group.name} (${run.logGroupId})` : run.logGroupId],
        ["Environment", place ? `${place.name}: ${place.folder}` : run.environmentId],
        ["Started", new Date(run.startedAt).toLocaleString()],
      ]) {
        const dt = document.createElement("dt");
        dt.textContent = term;
        const dd = document.createElement("dd");
        dd.textContent = value;
        facts.append(dt, dd);
      }
    }
    button("launch").disabled = active || !workflow.startId;
    button("pause").disabled = !active;
    button("pause").textContent = run?.status === "paused" ? "Resume" : "Pause";
    button("restart").disabled = !active;
    button("stop").disabled = !active;
    button("view").disabled = !run;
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

  button("launch").addEventListener("click", async () => {
    const answer = await act("POST", "/api/runs", {
      workflowId,
      name: logGroup.value === "new" ? logGroupName.value.trim() || defaultName : defaultName,
      logGroup: logGroup.value === "new" ? { name: logGroupName.value.trim() || defaultName } : { id: logGroup.value },
      environment: environment.value === "new" ? { name: environmentName.value.trim() || defaultName, folder: folder.value.trim() } : { id: environment.value },
    });
    if (!answer.ok) return;
    // The new log group and environment join the lists, for the facts shown and the next run.
    [{ logGroups }, { environments }] = await Promise.all([request("GET", "/api/log-groups"), request("GET", "/api/environments")]);
    fill(logGroup, logGroups, "New log group");
    fill(environment, environments, "New environment");
    show([answer.body, ...runs.filter((item) => item.id !== answer.body.id)]);
    openRunView(answer.body.id, answer.body);
  });
  button("pause").addEventListener("click", () => run && act("POST", `/api/runs/${run.id}/${run.status === "paused" ? "resume" : "pause"}`));
  button("restart").addEventListener("click", () => run && act("POST", `/api/runs/${run.id}/restart`));
  button("stop").addEventListener("click", () => run && act("POST", `/api/runs/${run.id}/stop`));
  button("view").addEventListener("click", () => run && openRunView(run.id));
}

/**
 * Open a run's canvas: the workflow as it was launched, and the chat where the user writes on their turn.
 * `initial` is the run as the caller has it, shown until the watched list holds it.
 */
export function openRunView(runId, initial = null) {
  const win = openWindow({ id: `run-view-${runId}`, title: "Run", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(420, Math.min(1080, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(320, Math.min(760, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("run-view");
  body.innerHTML = `
    <div class="run-view-bar"><span class="run-view-status"></span><span class="workflow-hint"></span></div>
    <div class="workflow-canvas">
      <div class="workflow-stage">
        <svg class="workflow-edges"><defs>
          <marker id="run-arrow-${runId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#BDAAF1"/></marker>
        </defs><g data-part="edges"></g></svg>
      </div>
    </div>
    <section class="run-chat" aria-label="Chat">
      <div class="run-chat-log"><ol class="run-chat-thread"></ol></div>
      <p class="run-chat-note"></p>
      <form class="run-composer" hidden>
        <textarea name="text" rows="1" maxlength="${LIMITS.text}" aria-label="Message"></textarea>
        <button type="submit" class="run-send" aria-label="Send"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg></button>
      </form>
    </section>`;
  const stage = body.querySelector(".workflow-stage");
  stage.style.width = `${STAGE.width}px`;
  stage.style.height = `${STAGE.height}px`;
  const edgeLayer = body.querySelector('[data-part="edges"]');
  const log = body.querySelector(".run-chat-log");
  const thread = body.querySelector(".run-chat-thread");
  const note = body.querySelector(".run-chat-note");
  const composer = body.querySelector(".run-composer");
  const textarea = composer.elements.text;
  const nodeElements = new Map();
  let run = null;
  let drawnWorkflow = "";
  let drawnThread = "";

  function drawWorkflow(workflow) {
    for (const el of nodeElements.values()) el.remove();
    nodeElements.clear();
    for (const node of workflow.nodes) {
      const el = document.createElement("div");
      el.className = "workflow-node run-node";
      el.dataset.kind = node.kind;
      el.innerHTML = `<span class="workflow-node-icon"></span><span class="workflow-node-text"><span class="workflow-node-label"></span><span class="workflow-node-detail"></span></span><span class="workflow-start">Start</span>`;
      el.querySelector(".workflow-node-icon").innerHTML = node.kind === "user" ? userSvg() : harnessSvg();
      el.querySelector(".workflow-node-label").textContent = node.label;
      el.classList.toggle("start", node.id === workflow.startId);
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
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
        const line = document.createElementNS(SVG_NS, "path");
        line.setAttribute("class", "workflow-edge");
        line.setAttribute("d", `M${start.x} ${start.y}L${end.x} ${end.y}`);
        line.setAttribute("marker-end", `url(#run-arrow-${runId})`);
        return line;
      }),
    );
  }

  function drawThread() {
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

  function show(latest) {
    run = latest.find((item) => item.id === runId) ?? run;
    if (!run) return;
    win.querySelector(".window-title").textContent = run.name;
    const workflowKey = JSON.stringify(run.workflow);
    if (workflowKey !== drawnWorkflow) {
      drawWorkflow(run.workflow);
      drawnWorkflow = workflowKey;
    }
    for (const [id, el] of nodeElements) {
      el.classList.toggle("turn", run.status === "running" && run.turn === id);
      el.classList.toggle("working", run.status === "running" && run.waitingOn.includes(id));
      el.querySelector(".workflow-node-detail").textContent =
        run.turn === id ? "Your turn" : run.waitingOn.includes(id) ? (run.activity?.[id] ?? "Working") : run.workflow.nodes.find((node) => node.id === id)?.kind === "user" ? "User" : "Harness";
    }
    body.querySelector(".run-view-status").textContent = runStatus(run);
    body.querySelector(".run-view-status").dataset.status = run.status;
    body.querySelector(".workflow-hint").textContent = `${run.workflow.name} · started ${new Date(run.startedAt).toLocaleString()}`;
    const threadKey = JSON.stringify([run.status, run.waitingOn, run.messages.length, run.activity ?? {}]);
    if (threadKey !== drawnThread) {
      drawThread();
      drawnThread = threadKey;
    }
    // The chat box shows when the turn is a user's: they write, and it goes to every node their arrows reach.
    const writing = run.status === "running" && Boolean(run.turn);
    composer.hidden = !writing;
    textarea.placeholder = writing ? `Message as ${labelOf(run, run.turn)}…` : "";
    body.querySelector(".run-chat").hidden = !writing && !run.messages.length && !run.waitingOn.length;
    note.textContent =
      run.status === "paused"
        ? "The run is paused: harnesses finish what they are doing and start nothing new. Resume it from its run window."
        : run.status === "stopped"
          ? "The run has stopped."
          : run.status === "finished"
            ? "The run has finished: no harness is working and no user has the turn."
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

  if (initial) show([initial]);
  setWindowCloseHandler(win, watchRuns(show));
  textarea.focus();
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
