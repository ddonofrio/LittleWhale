// Advanced View, the desktop with everything LittleWhale is made of: shortcuts that open with a click and move by
// dragging.
// Icon positions are stored by the server (see server.mjs), so they follow the user across browsers. Each run in
// progress adds an icon of its own in the next free place of the icon grid, filling down from the top left and
// then right, that shows its state and opens its run window, the Workflow Wizard's runs included; the wizard's own icon
// opens its dialog, or its run's canvas while it is in progress. The Self-Improvement icon opens the Self-Improvement
// board, and says when it is at work (started and not paused), read from the boards at each look at the runs. The
// Agent training icon opens My Little Whale on Agent training. A run that comes to need the user, or finishes with results,
// opens its canvas by itself; a wizard's run that built a workflow opens it. They open here also while another desktop
// is shown, which stays: Advanced View is marked as having something new. A run open as a chat (Mini Coder) opens nothing:
// the desktop its chat is on is marked instead.
// A right click on an icon opens a menu with what the icon can do now: a run's icon offers its run window's buttons
// that are on; My Little Whale's also offers Reset to Factory Defaults.
import { request } from "/api.js";
import { desktops } from "/desktops.js";
import { confirmDialog } from "/dialog.js";
import { openMenu } from "/menu.js";
import { renderMyLittleWhale } from "/my-little-whale.js";
import { isActive, userRuns } from "/run.js";
import { chatOf } from "/run-view.js";
import { elapsed, openRun, openRunView, playSvg, runStatus, watchRuns } from "/runs.js";
import { openSelfImprovement, selfImprovementSvg, showSelfImprovementStatus } from "/self-improvement.js";
import { openAgentTraining, trainingSvg } from "/trainings.js";
import { openWindow } from "/window.js";
import { WIZARD_WORKFLOW, openWizard, wizardSvg } from "/wizard.js";
import { openWorkflowById } from "/workflows.js";

const ICONS = [
  {
    id: "my-little-whale",
    label: "My Little Whale",
    image: "/assets/little-whale-logo.png",
    detail: "Browse your workspace",
    render: renderMyLittleWhale,
  },
  {
    id: "workflow-wizard",
    label: "Workflow Wizard",
    svg: wizardSvg(),
    detail: "Create a workflow",
    open: () => openWizard(),
  },
  {
    id: "self-improvement",
    label: "Self-Improvement",
    svg: selfImprovementSvg(),
    detail: "Improve LittleWhale",
    open: () => openSelfImprovement(),
  },
  {
    id: "agent-training",
    label: "Agent training",
    svg: trainingSvg(),
    detail: "Train an agent for a model",
    open: () => openAgentTraining(),
  },
];
const DRAG_THRESHOLD = 4; // pixels the pointer must travel before a press becomes a drag

const desktop = desktops.host("advanced");
const saved = await loadPositions();
const positions = new Map(); // icon id -> where the user left it
const elements = new Map();
const icons = new Map(); // icon id -> icon, the fixed ones and those of runs in progress

for (const icon of ICONS) addIcon(icon);

/** Show a shortcut at its saved position or the first available place. */
function addIcon(icon) {
  icons.set(icon.id, icon);
  const el = render(icon);
  elements.set(icon.id, el);
  desktop.append(el);
  positions.set(icon.id, saved[icon.id] ?? freePlace(icon.id));
  show(icon.id);
  return el;
}

/**
 * The first free place of the icon grid, down each column from the top left, then the next column right. A place
 * is free when an icon put there would cover no icon already shown, wherever the user left it.
 */
function freePlace(except) {
  const el = elements.get(except);
  const inset = desktop.clientWidth < 600 ? 16 : 32;
  const gap = 12;
  const across = el.offsetWidth + gap;
  const down = el.offsetHeight + gap;
  const rows = Math.max(1, Math.floor((desktop.clientHeight - inset + gap) / down));
  const taken = [...elements.keys()]
    .filter((id) => id !== except && positions.has(id))
    .map((id) => {
      const el = elements.get(id);
      return { ...clamp(el, positions.get(id)), width: el.offsetWidth, height: el.offsetHeight };
    });
  const size = { width: el.offsetWidth, height: el.offsetHeight };
  const free = (x, y) => taken.every((box) => x + size.width <= box.x || box.x + box.width <= x || y + size.height <= box.y || box.y + box.height <= y);
  for (let column = 0; ; column++) {
    const x = inset + column * across;
    for (let row = 0; row < rows; row++) {
      const y = inset + row * down;
      if (free(x, y) || x > desktop.clientWidth) return { x, y };
    }
  }
}

/** Open a run's canvas; a wizard's run that has just built a workflow opens that workflow too, in front. */
function openRunWindow(run, state) {
  desktops.mark("advanced");
  openRunView(run.id, run, desktop);
  if (state !== "ended" || run.workflowId !== WIZARD_WORKFLOW || !run.outcome?.workflowId) return;
  for (const name of ["agents-changed", "swarms-changed", "harnesses-changed", "workflows-changed"]) document.dispatchEvent(new Event(name));
  showLocation("workflows");
  openWorkflowById(run.outcome.workflowId, desktop).catch(() => false);
}
/**
 * What each run needed of the user when last seen: "turn" when it waits for them, "asked:<ids>" while approvals or
 * questions wait for an answer, "ended" once it finished.
 */
const seen = new Map();

// A run in progress shows an icon until it stops: its name, what it is doing, and for how long. The oldest takes
// the first free place. A board's runs are quiet: no icon, and no window opened by themselves; they open from their
// ticket.
watchRuns((all) => {
  request("GET", "/api/boards")
    .then(({ boards }) => showSelfImprovementStatus(elements.get("self-improvement"), boards, icons.get("self-improvement").detail))
    .catch((error) => console.warn("LittleWhale: could not read the boards.", error));
  const runs = userRuns(all);
  const active = runs.filter(isActive).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const ids = new Set(active.map((run) => `run-${run.id}`));
  for (const id of [...icons.keys()]) {
    if (!id.startsWith("run-") || ids.has(id)) continue;
    elements.get(id).remove();
    elements.delete(id);
    icons.delete(id);
    positions.delete(id);
  }
  for (const run of active) {
    const id = `run-${run.id}`;
    const el =
      elements.get(id) ??
      addIcon({
        id,
        label: run.name,
        svg: playSvg(),
        status: true,
        open: () => openRun(run.workflowId),
      });
    icons.get(id).run = run;
    el.classList.add("run-icon");
    el.dataset.status = run.status;
    el.querySelector("span").textContent = run.name;
    el.querySelector(".icon-status").textContent = `${runStatus(run)} · ${elapsed(run)}`;
    el.title = `${run.name}\n${run.workflow.name}: ${runStatus(run)}\nStarted ${new Date(run.startedAt).toLocaleString()}`;
  }
  // A run that comes to wait for the user, asks them something, or finishes, opens its window: the user is
  // needed, or has results.
  for (const run of runs) {
    const asked = (run.interactions ?? []).filter((item) => !item.outcome).map((item) => item.id);
    const state = isActive(run) && asked.length ? `asked:${asked.join(",")}` : run.status === "running" && run.turn ? "turn" : run.status === "finished" ? "ended" : "other";
    const before = seen.get(run.id);
    seen.set(run.id, state);
    if (before === undefined || before === state) continue;
    if (state !== "turn" && state !== "ended" && !state.startsWith("asked:")) continue;
    // A run open as a chat has its user there already.
    const chat = chatOf(run.id);
    if (chat) desktops.mark(chat.closest("[data-desktop-id]").dataset.desktopId);
    else openRunWindow(run, state);
  }
});

// Other windows ask for a location of My Little Whale, such as the Workflows view when the wizard ends: the window
// opens, or comes to the front, on it, and its desktop is shown.
function showLocation(id) {
  const icon = icons.get("my-little-whale");
  open(icon, elements.get(icon.id), id);
}
document.addEventListener("show-location", (event) => {
  desktops.show("advanced");
  showLocation(event.detail);
});

// A resized viewport pulls icons back into view without forgetting where they were left.
function layoutIcons() {
  positions.clear();
  for (const id of elements.keys()) if (saved[id]) positions.set(id, saved[id]);
  for (const id of elements.keys()) {
    if (!positions.has(id)) positions.set(id, freePlace(id));
    show(id);
  }
}
addEventListener("resize", layoutIcons);

desktop.addEventListener("pointerdown", (event) => {
  if (event.target === desktop) select(null);
});

// A right click on the empty desktop opens the desktop menu.
desktop.addEventListener("contextmenu", (event) => {
  if (event.target !== desktop) return;
  event.preventDefault();
  select(null);
  openMenu({
    host: desktop,
    at: { x: event.clientX, y: event.clientY },
    items: [{ label: "Arrange Icons", action: arrangeIcons }],
  });
});

/** Put every icon back in its starting place, the runs' in the grid's free places, and forget the saved layout. */
function arrangeIcons() {
  desktop.classList.add("arranging");
  for (const id of Object.keys(saved)) delete saved[id];
  layoutIcons();
  setTimeout(() => desktop.classList.remove("arranging"), 300);
  resetPositions();
}

function render(icon) {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "icon";
  el.dataset.iconId = icon.id;
  if (icon.svg) {
    el.insertAdjacentHTML("beforeend", icon.svg);
  } else {
    const img = document.createElement("img");
    img.src = icon.image;
    img.alt = "";
    img.draggable = false;
    el.append(img);
  }
  const label = document.createElement("span");
  label.textContent = icon.label;
  el.append(label);
  if (icon.detail || icon.status) {
    const status = document.createElement("small");
    status.className = icon.status ? "icon-status" : "icon-detail";
    status.textContent = icon.detail ?? "";
    el.append(status);
  }

  el.addEventListener("pointerdown", (event) => startPress(event, icon, el));
  el.addEventListener("click", (event) => {
    if (event.detail <= 1) open(icon, el);
  });
  el.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    el.focus();
    select(el);
    openMenu({ host: desktop, at: { x: event.clientX, y: event.clientY }, items: iconItems(icon, el) });
  });
  el.addEventListener("focus", () => select(el));
  return el;
}

/** An icon's menu: Open, for My Little Whale Reset to Factory Defaults, and for a run the buttons its run window has on while it runs. */
function iconItems(icon, el) {
  const items = [{ label: "Open", action: () => open(icon, el) }];
  if (icon.id === "my-little-whale") items.push({ label: "Reset to Factory Defaults", action: resetToFactoryDefaults });
  const run = icon.run;
  if (!run || !isActive(run)) return items;
  const act = (action) => () =>
    request("POST", `/api/runs/${run.id}/${action}`)
      .then(() => document.dispatchEvent(new Event("runs-changed")))
      .catch((error) => console.warn(`LittleWhale: could not ${action} the run.`, error));
  items.push(
    { label: "View", action: () => openRunView(run.id) },
    run.status === "paused" ? { label: "Resume", action: act("resume") } : { label: "Pause", action: act("pause") },
    { label: "Restart", action: act("restart") },
    { label: "Stop", action: act("stop") },
  );
  return items;
}

/**
 * Ask, then delete the user's LittleWhale data on the server: everything but the providers, or the providers too
 * when the user ticks the box. The page then loads again, empty.
 */
async function resetToFactoryDefaults() {
  const answer = await confirmDialog({
    title: "Reset to factory defaults?",
    text: "This stops every run and deletes your agents, swarms, harnesses, workflows, runs, logs, memories, and settings. It cannot be undone.",
    check: "Delete providers also",
    confirm: "Reset",
    cancel: "Cancel",
  });
  if (!answer) return;
  try {
    await request("POST", "/api/reset", { providers: answer.checked });
  } catch (error) {
    console.warn("LittleWhale: could not reset to factory defaults.", error);
  }
  location.reload();
}

function startPress(event, icon, el) {
  if (event.button !== 0) return;
  select(el);
  const origin = { x: event.clientX - el.offsetLeft, y: event.clientY - el.offsetTop };
  const start = { x: event.clientX, y: event.clientY };
  const previous = positions.get(icon.id);
  let dragging = false;
  el.setPointerCapture(event.pointerId);

  const move = (e) => {
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return;
    dragging = true;
    el.classList.add("dragging");
    positions.set(icon.id, clamp(el, { x: e.clientX - origin.x, y: e.clientY - origin.y }));
    show(icon.id);
  };
  const end = (up) => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end);
    el.removeEventListener("pointercancel", end);
    el.classList.remove("dragging");
    if (up.type === "pointercancel") {
      positions.set(icon.id, previous);
      show(icon.id);
    } else if (dragging) {
      // Ignore the click produced by releasing a drag.
      el.addEventListener("click", (click) => click.stopImmediatePropagation(), { capture: true, once: true });
      saved[icon.id] = positions.get(icon.id);
      savePosition(icon.id, saved[icon.id]);
    }
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

function open(icon, el, location) {
  if (icon.open) {
    icon.open();
    return;
  }
  const win = openWindow({
    id: icon.id,
    title: icon.label,
    icon: icon.image,
    host: desktop,
    from: { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 },
  });
  const body = win.querySelector(".window-body");
  if (location && body.showLocation) body.showLocation(location);
  else icon.render?.(body, location);
  return win;
}

function select(el) {
  for (const other of elements.values()) other.classList.toggle("selected", other === el);
}

function show(id) {
  const el = elements.get(id);
  const { x, y } = clamp(el, positions.get(id));
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
}

function clamp(el, { x, y }) {
  return {
    x: Math.round(Math.min(Math.max(x, 0), Math.max(0, desktop.clientWidth - el.offsetWidth))),
    y: Math.round(Math.min(Math.max(y, 0), Math.max(0, desktop.clientHeight - el.offsetHeight))),
  };
}

async function loadPositions() {
  try {
    const response = await fetch("/api/desktop");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).icons ?? {};
  } catch (error) {
    console.warn("LittleWhale: could not load the desktop layout; using defaults.", error);
    return {};
  }
}

async function savePosition(id, position) {
  try {
    const response = await fetch(`/api/desktop/icons/${id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(position),
      keepalive: true,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn("LittleWhale: could not save the icon position.", error);
  }
}

async function resetPositions() {
  try {
    const response = await fetch("/api/desktop/icons", { method: "DELETE", keepalive: true });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn("LittleWhale: could not reset the desktop layout.", error);
  }
}
