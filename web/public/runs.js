// Runs: the Runs view of My Little Whale lists the workflows that can run, each with a play arrow. Opening one shows
// its run window: the log group and the environment of the next run, and Launch, Pause, Restart, View, and Stop.
// View opens the run's canvas (run-view.js). A run in progress also has an icon on the desktop (desktop.js), which
// opens the same run window. A workflow whose agents include some without a model shows its Model option there
// (workflow-model.js): when no agent that starts on launch has a model, Launch waits until one is chosen; launching
// keeps a model chosen in the window. Beside the run's state, a dumbbell says whether the workflow is trained for that
// model (training-mark.js): in yellow when it is not, and it blocks nothing. web/public/run.js holds the rules of a run.
import { request } from "/api.js";
import { iconItem, onOpen } from "/finder-items.js";
import { LIMITS, defaultRunName, folderName, isActive, userRuns } from "/run.js";
import { openRunView } from "/run-view.js";
import { modelMark } from "/training-mark.js";
import { NEEDS_MODEL, keepModel, modelField, needsModel } from "/workflow-model.js";
import { workflowSvg } from "/workflows.js";
import { openWindow, setWindowCloseHandler } from "/window.js";

export { openRunView };

const desktop = () => document.getElementById("desktop");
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
        button.title = run ? `${run.name} · ${runStatus(run)}` : !workflow.startId ? "Cannot run: the workflow has no nodes" : needsModel(workflow) ? NEEDS_MODEL : "Ready to run";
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
  // A board's runs are not the user's: the view shows only theirs.
  const stopWatching = watchRuns((latest) => {
    current = userRuns(latest);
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
      <div class="run-head"><span class="run-head-icon">${playSvg()}</span><div><h3 class="run-title"></h3><div class="run-state-line"><p class="run-state"></p></div></div></div>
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
  // The model the workflow's agents without one run on, under its title, when it has such agents.
  // Only a model chosen in this window is sent: one kept meanwhile from the workflow's Options is not taken back.
  let modelChosen = false;
  const model = workflow.agentsWithoutModel?.length
    ? modelField(workflow, {
        onChange: () => {
          modelChosen = true;
          dirty = true;
          showButtons();
          showMark();
        },
      })
    : null;
  if (model) {
    form.querySelector(".run-head").after(model.element);
    model.note.textContent = "It applies from the next conversation of each harness.";
  }
  // Whether the workflow is trained for the model the run will use; a training that ends changes it.
  const mark = modelMark();
  form.querySelector(".run-state-line").append(mark.element);
  let marked = workflow;
  const showMark = () => mark.show(marked, model?.value ?? null);
  showMark();
  const reloadMark = async () => {
    const fresh = await request("GET", "/api/workflows").then((answer) => answer.workflows.find((item) => item.id === workflowId)).catch(() => null);
    if (!fresh) return;
    marked = fresh;
    showMark();
  };
  const markEvents = ["workflows-changed", "trainings-changed"];
  for (const name of markEvents) document.addEventListener(name, reloadMark);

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
    const modelMissing = Boolean(model && workflow.needsModel && !model.value);
    button("launch").disabled = active || !workflow.startId || modelMissing;
    button("launch").title = modelMissing && !active ? "First choose the model this workflow's agents run on." : "";
    if (model) model.note.hidden = !active;
    button("save").disabled = !active || !dirty;
    button("pause").disabled = !active;
    button("pause").textContent = run?.status === "paused" ? "Resume" : "Pause";
    button("restart").disabled = !active;
    button("stop").disabled = !active;
    button("view").disabled = !run;
  }
  const show = (latest) => {
    const mine = userRuns(latest).filter((item) => item.workflowId === workflowId);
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
  setWindowCloseHandler(win, () => {
    stopWatching();
    for (const name of markEvents) document.removeEventListener(name, reloadMark);
  });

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
    const sent = modelChosen && model.value ? model.value : null;
    const answer = await act("POST", "/api/runs", { workflowId, ...chosen(), ...(sent ? { model: sent } : {}) });
    if (!answer.ok) return;
    if (sent) {
      modelChosen = false;
      document.dispatchEvent(new Event("workflows-changed"));
    }
    await reloadPlaces();
    dirty = false;
    show([answer.body, ...runs.filter((item) => item.id !== answer.body.id)]);
    openRunView(answer.body.id, answer.body);
  });
  button("save").addEventListener("click", async () => {
    if (!run || !(await saveNamed())) return;
    // A changed model is kept for the harnesses' next conversations; the run goes on.
    if (modelChosen && model.value) {
      try {
        await keepModel(workflowId, model.value);
        modelChosen = false;
      } catch (failure) {
        error.textContent = failure.message ?? "The model could not be kept.";
        return;
      }
    }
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
