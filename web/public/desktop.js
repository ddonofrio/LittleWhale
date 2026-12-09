// The desktop: icons that are selected with a click, moved by dragging, and opened with a double click.
// Icon positions are stored by the server (see server.mjs), so they follow the user across browsers. Each run in
// progress adds an icon of its own, below the fixed ones, that shows its state and opens its run window.
import { openMenu } from "/menu.js";
import { renderMyLittleWhale } from "/my-little-whale.js";
import { isActive } from "/run.js";
import { elapsed, openRun, playSvg, runStatus, watchRuns } from "/runs.js";
import { openWindow } from "/window.js";
import { openWizard, wizardSvg } from "/wizard.js";

const ICONS = [
  {
    id: "my-little-whale",
    label: "My Little Whale",
    image: "/assets/little-whale-logo.png",
    position: { x: 28, y: 28 },
    // The main window opens at the top left, just right of the icons' starting places.
    window: { x: 268, y: 28 },
    render: renderMyLittleWhale,
  },
  {
    id: "workflow-wizard",
    label: "Workflow Wizard",
    svg: wizardSvg(),
    position: { x: 148, y: 28 },
    open: () => openWizard(),
  },
];
const DRAG_THRESHOLD = 4; // pixels the pointer must travel before a press becomes a drag
const RUN_ICON_STEP = 124; // run icons stack below the fixed icons, this far apart

const desktop = document.getElementById("desktop");
const saved = await loadPositions();
const positions = new Map(); // icon id -> where the user left it
const elements = new Map();
const icons = new Map(); // icon id -> icon, the fixed ones and those of runs in progress

for (const icon of ICONS) addIcon(icon);

function addIcon(icon) {
  icons.set(icon.id, icon);
  positions.set(icon.id, saved[icon.id] ?? icon.position);
  const el = render(icon);
  elements.set(icon.id, el);
  desktop.append(el);
  show(icon.id);
  return el;
}

// A run in progress shows an icon until it stops: its name, what it is doing, and for how long.
watchRuns((runs) => {
  const active = runs.filter(isActive);
  const ids = new Set(active.map((run) => `run-${run.id}`));
  for (const id of [...icons.keys()]) {
    if (!id.startsWith("run-") || ids.has(id)) continue;
    elements.get(id).remove();
    elements.delete(id);
    icons.delete(id);
    positions.delete(id);
  }
  active.forEach((run, index) => {
    const id = `run-${run.id}`;
    const el =
      elements.get(id) ??
      addIcon({
        id,
        label: run.name,
        svg: playSvg(),
        status: true,
        position: { x: ICONS[0].position.x, y: ICONS[0].position.y + RUN_ICON_STEP * (index + 1) },
        open: () => openRun(run.workflowId),
      });
    el.classList.add("run-icon");
    el.dataset.status = run.status;
    el.querySelector(".icon-status").textContent = `${runStatus(run)} · ${elapsed(run)}`;
    el.title = `${run.workflow.name}: ${runStatus(run)}\nStarted ${new Date(run.startedAt).toLocaleString()}`;
  });
});

// Other windows ask for a location of My Little Whale, such as the Workflows view when the wizard ends: the window
// opens, or comes to the front, on it.
document.addEventListener("show-location", (event) => {
  const icon = icons.get("my-little-whale");
  const win = open(icon, elements.get(icon.id));
  win?.querySelector(".window-body")?.showLocation?.(event.detail);
});

// A resized viewport pulls icons back into view without forgetting where they were left.
addEventListener("resize", () => {
  for (const id of elements.keys()) show(id);
});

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

/** Put every icon back in its starting place and forget the saved layout. */
function arrangeIcons() {
  desktop.classList.add("arranging");
  for (const icon of icons.values()) {
    positions.set(icon.id, icon.position);
    show(icon.id);
  }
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
  if (icon.status) {
    const status = document.createElement("small");
    status.className = "icon-status";
    el.append(status);
  }

  el.addEventListener("pointerdown", (event) => startPress(event, icon, el));
  el.addEventListener("dblclick", () => open(icon, el));
  el.addEventListener("focus", () => select(el));
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      open(icon, el);
    }
  });
  return el;
}

function startPress(event, icon, el) {
  if (event.button !== 0) return;
  select(el);
  const origin = { x: event.clientX - el.offsetLeft, y: event.clientY - el.offsetTop };
  const start = { x: event.clientX, y: event.clientY };
  let dragging = false;
  el.setPointerCapture(event.pointerId);

  const move = (e) => {
    if (!dragging && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return;
    dragging = true;
    el.classList.add("dragging");
    positions.set(icon.id, clamp(el, { x: e.clientX - origin.x, y: e.clientY - origin.y }));
    show(icon.id);
  };
  const end = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", end);
    el.removeEventListener("pointercancel", end);
    el.classList.remove("dragging");
    if (dragging) savePosition(icon.id, positions.get(icon.id));
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

function open(icon, el) {
  if (icon.open) {
    icon.open();
    return;
  }
  const win = openWindow({
    id: icon.id,
    title: icon.label,
    icon: icon.image,
    host: desktop,
    at: icon.window,
    from: { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 },
  });
  icon.render?.(win.querySelector(".window-body"));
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
