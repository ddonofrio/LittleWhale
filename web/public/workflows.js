// The Workflows view of My Little Whale: Add Workflow first, then every saved workflow as an icon, like the
// Harnesses view. A workflow (workflow.js) opens as a canvas: the palette on the left lists the ready harnesses
// (the ones with a green dot) and the user; a click or a drag puts one on the canvas, as many times as wanted, and
// a label already taken gets " (1)", " (2)"... Dragging from a node's handle to another node draws an arrow: where
// that node's output goes. One node is the start; the first node placed is, until another is set as the start.
// A double click renames a node; Delete removes the selected node or arrow. An arrow from a harness carries its
// answers; its right-click menu can make it carry instead the plan the harness hands over once the user approves it
// (drawn dashed), as Kilo Code's Plan hands its plan to Code. An arrow that carries answers to a harness may start a
// new conversation with each message (drawn dotted), and a drag that leaves a harness and comes back to it draws an
// arrow from the harness to itself, a loop, which starts a new conversation each time until its menu says otherwise.
// Confirm or the close button saves. Options, in the bar (in a predefined workflow's note), opens the workflow's
// options, which belong to the user and not to the workflow: the Model its agents without one run on.
import { request } from "/api.js";
import { arrowPath } from "/arrows.js";
import { builtinFolder, lockBuiltin } from "/builtin-items.js";
import { desktop } from "/desktops.js";
import { iconItem, makeReorderable, onOpen } from "/finder-items.js";
import { confirmDialog } from "/dialog.js";
import { openMenu } from "/menu.js";
import { DEFS, plusSvg } from "/providers.js";
import { harnessSvg } from "/harnesses.js";
import { LIMITS, USER_LABEL, newWorkflow, normalizeWorkflow, uniqueLabel } from "/workflow.js";
import { modelMark, openNewTraining, openTrainingById, tileMark } from "/training-mark.js";
import { deleteNotice, trainedOf, trainingsOf } from "/training-mark-rule.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";
import { NEEDS_MODEL, keepModel, modelField, needsModel } from "/workflow-model.js";

const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const SVG_NS = "http://www.w3.org/2000/svg";
const STAGE = { width: 3000, height: 2000 }; // the canvas's drawable area, in pixels
export const NODE = { width: 168, height: 64 };

/** Fill the view's item list with Add Workflow and the saved workflows. */
export function renderWorkflows(list, view) {
  let workflows = [];
  const folder = builtinFolder(list, "Workflows", () => draw());

  const refresh = async () => {
    workflows = (await request("GET", "/api/workflows")).workflows;
    draw();
  };

  function draw() {
    const add = iconItem({ label: "Add Workflow", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openWorkflow(newWorkflow()));
    const shown = folder.items(workflows);
    const items = shown.map((workflow) => {
      const li = iconItem({ label: workflow.name, svg: workflowSvg() });
      const button = li.firstChild;
      button.dataset.workflow = workflow.id;
      button.dataset.id = workflow.id;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      button.append(dot);
      const trained = tileMark(trainedOf(workflow.trainings, { workflowId: workflow.id }));
      if (trained) button.append(trained);
      const harnesses = workflow.nodes.filter((node) => node.kind === "harness").length;
      const start = workflow.nodes.find((node) => node.id === workflow.startId);
      button.dataset.ready = String(harnesses > 0 && Boolean(start));
      button.title = [harnesses ? "Ready" : "Incomplete: no harness", needsModel(workflow) && NEEDS_MODEL, start && `starts at ${start.label}`, count(workflow.nodes.length, "node"), count(workflow.edges.length, "arrow")]
        .filter(Boolean)
        .join(" · ");
      onOpen(button, () => openWorkflow(workflow));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({
          host: desktop(),
          at: { x: event.clientX, y: event.clientY },
          items: [
            { label: "Duplicate", action: () => duplicate(workflow) },
            ...(workflow.builtin ? [] : [{ label: "Delete", action: () => remove(workflow) }]),
          ],
        });
      });
      if (!workflow.builtin) makeReorderable(button, li, "[data-workflow]", (ids) => saveOrder(ids));
      return li;
    });
    list.replaceChildren(...folder.head(add, workflows), ...items);
  }

  async function remove(workflow) {
    if (!(await confirmDelete(workflow.id))) return;
    try {
      await request("DELETE", `/api/workflows/${workflow.id}`);
    } catch (error) {
      console.warn("LittleWhale: could not delete the workflow.", error);
    }
    refresh();
  }

  async function duplicate(workflow) {
    const { id, builtin, folder, agentsWithoutModel, needsModel: needs, options, trainings, trainedFor, ...fields } = workflow;
    // The copy takes a copy of the workflow's options.
    await request("POST", "/api/workflows", { ...fields, name: `${workflow.name} copy`.slice(0, LIMITS.name), optionsFrom: id });
    refresh();
  }

  async function saveOrder(ids) {
    workflows = (await request("PUT", "/api/workflows/order", { ids })).workflows;
  }

  view.oncontextmenu = (event) => {
    if (event.target.closest(".finder-item")) return;
    event.preventDefault();
    openMenu({
      host: desktop(),
      at: { x: event.clientX, y: event.clientY },
      items: [
        {
          label: "Sort Alphabetically",
          action: () => {
            workflows = [...workflows].sort((a, b) => byName(a.name, b.name));
            draw();
            saveOrder(workflows.map((workflow) => workflow.id));
          },
        },
      ],
    });
  };

  const refreshQuietly = () => refresh().catch(() => {});
  // A deleted harness leaves the workflows, so the workflows follow the harnesses too.
  const events = ["workflows-changed", "harnesses-changed", "swarms-changed", "agents-changed", "trainings-changed"];
  for (const name of events) document.addEventListener(name, refreshQuietly);
  refresh().catch((error) => console.warn("LittleWhale: could not load the workflows.", error));
  return () => {
    for (const name of events) document.removeEventListener(name, refreshQuietly);
    view.oncontextmenu = null;
    folder.stop();
  };
}

/**
 * Whether to delete a saved workflow: yes at once when no training of the person's goes with it, otherwise as the
 * person answers the dialog that says how many do.
 */
async function confirmDelete(id) {
  let workflow = null;
  try {
    workflow = (await request("GET", "/api/workflows")).workflows.find((item) => item.id === id);
  } catch (error) {
    console.warn("LittleWhale: could not load the workflow.", error);
  }
  const notice = workflow && deleteNotice(workflow);
  return !notice || Boolean(await confirmDialog(notice));
}

let newWorkflows = 0; // numbers the windows of workflows not yet saved, so several can be open

/** Open a saved workflow's canvas, by its id, on the desktop shown unless `host` is given; false when there is no such workflow. */
export async function openWorkflowById(id, host = desktop()) {
  const workflow = (await request("GET", "/api/workflows")).workflows.find((item) => item.id === id);
  if (workflow) await openWorkflow(workflow, host);
  return Boolean(workflow);
}

/** Open a workflow's canvas in its own window; a new workflow has no id until it is saved. */
async function openWorkflow(workflow, host = desktop()) {
  const id = workflow.id ? `workflow-${workflow.id}` : `workflow-new-${++newWorkflows}`;
  const win = openWindow({ id, title: workflow.id ? workflow.name : "New Workflow", host });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  win.style.width = `${Math.max(420, Math.min(1080, host.clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(260, Math.min(720, host.clientHeight - win.offsetTop - 24))}px`;
  let harnesses = [];
  try {
    harnesses = (await request("GET", "/api/harnesses")).harnesses;
  } catch (error) {
    console.warn("LittleWhale: could not load the harnesses.", error);
  }
  delete body.dataset.loading;
  showCanvas(win, workflow, harnesses);
}

function showCanvas(win, workflow, harnesses) {
  const body = win.querySelector(".window-body");
  body.classList.add("workflow-body");
  body.innerHTML = `
    <form class="workflow-bar provider-form">
      <input name="name" autocomplete="off" maxlength="${LIMITS.name}" placeholder="New Workflow" aria-label="Name">
      <span class="workflow-hint">Drag from a node's handle to another node: where its output goes. Right click sets the start. Double click renames; Delete removes.</span>
      <button type="button" class="form-button" data-action="options">Options</button>
      <button type="button" class="form-button" data-action="delete">Delete</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </form>
    <aside class="workflow-palette">
      <p class="workflow-palette-title">Harnesses</p>
      <ul data-part="harnesses"></ul>
      <p class="workflow-palette-title">Others</p>
      <ul data-part="others"></ul>
    </aside>
    <div class="workflow-canvas" tabindex="0">
      <div class="workflow-stage">
        <svg class="workflow-edges"><defs>
          <marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#BDAAF1"/></marker>
          <marker id="wf-arrow-selected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#3DDC84"/></marker>
        </defs><g data-part="edges"></g><path class="workflow-draft" hidden/></svg>
      </div>
    </div>`;
  const form = body.querySelector(".workflow-bar");
  const nameInput = form.elements.name;
  nameInput.value = workflow.id ? workflow.name : "";
  const canvas = body.querySelector(".workflow-canvas");
  const stage = body.querySelector(".workflow-stage");
  stage.style.width = `${STAGE.width}px`;
  stage.style.height = `${STAGE.height}px`;
  const edgeLayer = body.querySelector('[data-part="edges"]');
  const draft = body.querySelector(".workflow-draft");

  // What the canvas holds.
  let nodes = workflow.nodes.map((node) => ({ ...node }));
  let edges = workflow.edges.map((edge) => ({ ...edge }));
  let startId = workflow.startId ?? null;
  let selected = null; // {type: "node" | "edge", id}
  const harnessById = new Map(harnesses.map((harness) => [harness.id, harness]));
  const nodeElements = new Map();
  let nextId = nodes.reduce((max, node) => Math.max(max, Number(/^n(\d+)$/.exec(node.id)?.[1] ?? 0)), 0);
  const edgeKey = (edge) => `${edge.from}>${edge.to}${edge.on === "plan" ? ">plan" : ""}`;

  // The palette: every ready harness (one that runs a swarm), then the user.
  const ready = harnesses.filter((harness) => harness.swarmIds.length > 0);
  const harnessList = body.querySelector('[data-part="harnesses"]');
  if (!ready.length) harnessList.innerHTML = `<li class="workflow-palette-empty">No ready harness yet. Add one in Harnesses.</li>`;
  for (const harness of ready) {
    harnessList.append(paletteItem({ kind: "harness", harnessId: harness.id, label: harness.name, svg: harnessSvg(), detail: [harness.folder?.join(" › "), count(harness.swarmIds.length, "swarm")].filter(Boolean).join(" · ") }));
  }
  body.querySelector('[data-part="others"]').append(paletteItem({ kind: "user", label: USER_LABEL, svg: userSvg(), detail: "A person in the loop" }));

  function paletteItem(entry) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "workflow-palette-item";
    button.dataset.kind = entry.kind;
    if (entry.harnessId) button.dataset.harness = entry.harnessId;
    button.draggable = true;
    button.title = `Add ${entry.label} to the canvas`;
    button.innerHTML = `${entry.svg}<span class="workflow-palette-label"></span><span class="workflow-palette-detail"></span>`;
    button.querySelector(".workflow-palette-label").textContent = entry.label;
    button.querySelector(".workflow-palette-detail").textContent = entry.detail;
    button.addEventListener("click", () => addNode(entry, freeSpot()));
    button.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("application/x-littlewhale-node", JSON.stringify({ kind: entry.kind, harnessId: entry.harnessId, label: entry.label }));
      event.dataTransfer.effectAllowed = "copy";
    });
    li.append(button);
    return li;
  }

  canvas.addEventListener("dragover", (event) => {
    if (workflow.builtin || !event.dataTransfer.types.includes("application/x-littlewhale-node")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  canvas.addEventListener("drop", (event) => {
    const data = event.dataTransfer.getData("application/x-littlewhale-node");
    if (workflow.builtin || !data) return;
    event.preventDefault();
    const point = stagePoint(event);
    addNode(JSON.parse(data), { x: point.x - NODE.width / 2, y: point.y - NODE.height / 2 });
  });

  function stagePoint(event) {
    const box = stage.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  /** The first place on a grid, in the visible part of the canvas, where a new node covers no other node. */
  function freeSpot() {
    const gap = { x: NODE.width + 48, y: NODE.height + 40 };
    const columns = Math.max(1, Math.floor((canvas.clientWidth - 40) / gap.x));
    const rows = Math.max(1, Math.floor((canvas.clientHeight - 40) / gap.y));
    const overlaps = (x, y) => nodes.some((node) => Math.abs(node.x - x) < NODE.width + 16 && Math.abs(node.y - y) < NODE.height + 16);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = canvas.scrollLeft + 40 + column * gap.x;
        const y = canvas.scrollTop + 40 + row * gap.y;
        if (!overlaps(x, y)) return { x, y };
      }
    }
    const offset = (nodes.length % 8) * 24;
    return { x: canvas.scrollLeft + 40 + offset, y: canvas.scrollTop + 40 + offset };
  }

  const clampX = (x) => Math.round(Math.min(Math.max(x, 0), STAGE.width - NODE.width));
  const clampY = (y) => Math.round(Math.min(Math.max(y, 0), STAGE.height - NODE.height));

  function addNode(entry, at) {
    if (nodes.length >= LIMITS.nodes) return;
    const node = {
      id: `n${++nextId}`,
      kind: entry.kind,
      ...(entry.kind === "harness" ? { harnessId: entry.harnessId } : {}),
      label: uniqueLabel(entry.label, nodes.map((other) => other.label)),
      x: clampX(at.x),
      y: clampY(at.y),
    };
    nodes.push(node);
    drawNode(node);
    // Every workflow starts somewhere: the first node placed is the start until another is chosen.
    if (!startId) setStart(node.id);
    select({ type: "node", id: node.id });
    canvas.focus({ preventScroll: true });
  }

  function drawNode(node) {
    const el = document.createElement("div");
    el.className = "workflow-node";
    el.dataset.node = node.id;
    el.dataset.kind = node.kind;
    el.innerHTML = `<span class="workflow-node-icon"></span><span class="workflow-node-text"><span class="workflow-node-label"></span><span class="workflow-node-detail"></span></span><span class="workflow-port" title="Drag to another node: where this node's output goes"></span><span class="workflow-start" title="The workflow starts here">Start</span>`;
    el.querySelector(".workflow-node-icon").innerHTML = node.kind === "user" ? userSvg() : harnessSvg();
    stage.append(el);
    nodeElements.set(node.id, el);
    showNode(node);

    el.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest("input")) return;
      if (event.target.closest(".workflow-port")) startArrow(event, node);
      else startMove(event, node, el);
    });
    el.addEventListener("dblclick", (event) => {
      if (!event.target.closest(".workflow-port")) rename(node);
    });
    el.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      select({ type: "node", id: node.id });
      openMenu({
        host: desktop(),
        at: { x: event.clientX, y: event.clientY },
        items: [
          ...(startId === node.id ? [] : [{ label: "Set as Start", action: () => setStart(node.id) }]),
          { label: "Rename", action: () => rename(node) },
          { label: "Delete", action: () => removeNode(node.id) },
        ],
      });
    });
  }

  function showNode(node) {
    const el = nodeElements.get(node.id);
    el.style.left = `${node.x}px`;
    el.style.top = `${node.y}px`;
    el.querySelector(".workflow-node-label").textContent = node.label;
    const harness = node.kind === "harness" ? (harnessById.get(node.harnessId)?.name ?? "Harness") : null;
    // A renamed node still says which harness it is.
    el.querySelector(".workflow-node-detail").textContent = harness === null ? "" : harness !== node.label ? `Harness: ${harness}` : "Harness";
    el.title = node.label;
  }

  function startMove(event, node, el) {
    select({ type: "node", id: node.id });
    canvas.focus({ preventScroll: true });
    const start = { x: event.clientX, y: event.clientY, nodeX: node.x, nodeY: node.y };
    el.setPointerCapture(event.pointerId);
    el.classList.add("moving");
    const move = (e) => {
      node.x = clampX(start.nodeX + e.clientX - start.x);
      node.y = clampY(start.nodeY + e.clientY - start.y);
      showNode(node);
      drawEdges();
    };
    const end = () => {
      el.classList.remove("moving");
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }

  function startArrow(event, node) {
    event.preventDefault();
    event.stopPropagation();
    const port = event.target;
    port.setPointerCapture(event.pointerId);
    const from = center(node);
    stage.classList.add("connecting");
    const targetAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest(".workflow-node");
    let hovered = null;
    // A harness may have an arrow to itself: the drag has to leave it and come back, so a click on the handle draws none.
    let left = false;
    const own = (target) => target?.dataset.node === node.id;
    const move = (e) => {
      const point = stagePoint(e);
      draft.removeAttribute("hidden");
      draft.setAttribute("d", `M${from.x} ${from.y}L${point.x} ${point.y}`);
      const target = targetAt(e);
      if (!own(target)) left = true;
      const reachable = target && (!own(target) || (left && node.kind === "harness"));
      if (hovered !== target) {
        hovered?.classList.remove("target");
        hovered = reachable ? target : null;
        hovered?.classList.add("target");
      }
    };
    const end = (e) => {
      port.removeEventListener("pointermove", move);
      port.removeEventListener("pointerup", end);
      port.removeEventListener("pointercancel", end);
      draft.setAttribute("hidden", "");
      stage.classList.remove("connecting");
      hovered?.classList.remove("target");
      const target = e.type === "pointerup" ? targetAt(e) : null;
      if (target && (!own(target) || left)) connect(node.id, target.dataset.node);
    };
    port.addEventListener("pointermove", move);
    port.addEventListener("pointerup", end);
    port.addEventListener("pointercancel", end);
  }

  function connect(from, to) {
    if (edges.length >= LIMITS.edges) return;
    if (from === to && nodes.find((node) => node.id === from)?.kind !== "harness") return;
    if (edges.some((edge) => edge.from === from && edge.to === to)) return;
    // A loop that kept one conversation would grow it without end: it starts a new one each time, until told otherwise.
    edges.push({ from, to, ...(from === to ? { fresh: true } : {}) });
    drawEdges();
    select({ type: "edge", id: `${from}>${to}` });
  }

  function rename(node) {
    const el = nodeElements.get(node.id);
    const label = el.querySelector(".workflow-node-label");
    const input = document.createElement("input");
    input.className = "workflow-rename";
    input.maxLength = LIMITS.label;
    input.value = node.label;
    input.setAttribute("aria-label", "Node name");
    label.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      if (keep && input.value.trim() && input.value.trim() !== node.label) {
        // A name another node has gets a number, so every node keeps a name of its own.
        node.label = uniqueLabel(input.value, nodes.filter((other) => other !== node).map((other) => other.label));
      }
      input.replaceWith(label);
      showNode(node);
      canvas.focus({ preventScroll: true });
    };
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") finish(true);
      if (event.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  }

  function setStart(id) {
    startId = id;
    for (const [nodeId, el] of nodeElements) el.classList.toggle("start", nodeId === id);
  }

  function removeNode(id) {
    nodes = nodes.filter((node) => node.id !== id);
    edges = edges.filter((edge) => edge.from !== id && edge.to !== id);
    nodeElements.get(id)?.remove();
    nodeElements.delete(id);
    if (selected?.id === id) selected = null;
    // Removing the start passes it to the first node left.
    if (startId === id) setStart(nodes[0]?.id ?? null);
    drawEdges();
  }

  /** Make an arrow that carries answers start a new conversation with each message, or continue the conversation. */
  function toggleFresh(key) {
    const edge = edges.find((item) => edgeKey(item) === key);
    const turned = { from: edge.from, to: edge.to, ...(edge.fresh ? {} : { fresh: true }) };
    edges = edges.map((item) => (item === edge ? turned : item));
    drawEdges();
    select({ type: "edge", id: key });
  }

  /** Make an arrow carry the approved plan instead of answers, or the other way, unless such an arrow is there. */
  function toggleKind(key) {
    const edge = edges.find((item) => edgeKey(item) === key);
    const turned = { from: edge.from, to: edge.to, ...(edge.on === "plan" ? {} : { on: "plan" }) };
    if (edges.some((item) => edgeKey(item) === edgeKey(turned))) return;
    edges = edges.map((item) => (item === edge ? turned : item));
    drawEdges();
    select({ type: "edge", id: edgeKey(turned) });
  }

  function removeEdge(key) {
    edges = edges.filter((edge) => edgeKey(edge) !== key);
    if (selected?.id === key) selected = null;
    drawEdges();
  }

  function select(item) {
    selected = item;
    for (const [id, el] of nodeElements) el.classList.toggle("selected", item?.type === "node" && item.id === id);
    for (const path of edgeLayer.querySelectorAll(".workflow-edge")) {
      const on = item?.type === "edge" && item.id === path.dataset.edge;
      path.classList.toggle("selected", on);
      path.setAttribute("marker-end", on ? "url(#wf-arrow-selected)" : "url(#wf-arrow)");
    }
  }

  function center(node) {
    return { x: node.x + NODE.width / 2, y: node.y + NODE.height / 2 };
  }

  /** A node's box on the canvas, as arrows.js takes it. */
  const boxOf = (node) => ({ x: node.x, y: node.y, width: NODE.width, height: NODE.height });

  function drawEdges() {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const keys = new Set(edges.map(edgeKey));
    edgeLayer.replaceChildren(
      ...edges.flatMap((edge) => {
        const a = byId.get(edge.from);
        const b = byId.get(edge.to);
        if (!a || !b) return [];
        // Two arrows between the same nodes, one each way, run side by side; an arrow from a node to itself is a loop.
        const self = edge.from === edge.to;
        const twoWay = !self && (keys.has(`${edge.to}>${edge.from}`) || (edge.on !== "plan" && keys.has(`${edge.from}>${edge.to}>plan`)));
        const d = arrowPath(boxOf(a), boxOf(b), { self, shift: twoWay ? 7 : 0 });
        const key = edgeKey(edge);
        const fresh = edge.on !== "plan" && edge.fresh === true;
        const hit = document.createElementNS(SVG_NS, "path");
        hit.setAttribute("class", "workflow-edge-hit");
        hit.setAttribute("d", d);
        hit.dataset.edge = key;
        const line = document.createElementNS(SVG_NS, "path");
        line.setAttribute("class", edge.on === "plan" ? "workflow-edge plan" : fresh ? "workflow-edge fresh" : "workflow-edge");
        line.setAttribute("d", d);
        line.dataset.edge = key;
        if (edge.on === "plan" || fresh) {
          const title = document.createElementNS(SVG_NS, "title");
          title.textContent = edge.on === "plan" ? "Carries the plan the user approves for a new session" : "Starts a new conversation with each message it carries";
          hit.append(title);
        }
        hit.addEventListener("pointerdown", (event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          select({ type: "edge", id: key });
          canvas.focus({ preventScroll: true });
        });
        hit.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          event.stopPropagation();
          select({ type: "edge", id: key });
          const fromHarness = a.kind === "harness";
          const startsAnew = edge.on !== "plan" && b.kind === "harness";
          const items = [
            ...(fromHarness && !self ? [{ label: edge.on === "plan" ? "Carry Answers" : "Carry the Approved Plan", action: () => toggleKind(key) }] : []),
            ...(startsAnew ? [{ label: fresh ? "Continue the Conversation" : "Start a New Conversation Each Time", action: () => toggleFresh(key) }] : []),
            { label: "Delete Arrow", action: () => removeEdge(key) },
          ];
          openMenu({ host: desktop(), at: { x: event.clientX, y: event.clientY }, items });
        });
        return [line, hit];
      }),
    );
    select(selected);
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.target === canvas || event.target === stage) select(null);
  });
  canvas.addEventListener("keydown", (event) => {
    if (event.target.closest("input") || !selected) return;
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    event.preventDefault();
    if (selected.type === "node") removeNode(selected.id);
    else removeEdge(selected.id);
  });

  for (const node of nodes) drawNode(node);
  setStart(nodes.some((node) => node.id === startId) ? startId : (nodes[0]?.id ?? null));
  drawEdges();
  nameInput.focus();

  function fields() {
    return normalizeWorkflow({ name: nameInput.value, startId, nodes, edges });
  }
  const initial = JSON.stringify(fields());

  const save = async () => {
    const current = fields();
    // A canvas closed as it opened saves nothing, so an old copy of a workflow never overwrites a newer one.
    if (!current || JSON.stringify(current) === initial) return;
    if (workflow.id) await request("PUT", `/api/workflows/${workflow.id}`, current);
    else await request("POST", "/api/workflows", current);
    document.dispatchEvent(new Event("workflows-changed"));
  };
  setWindowCloseHandler(win, () => save().catch((error) => console.warn("LittleWhale: could not save the workflow.", error)));
  if (workflow.builtin) {
    // A predefined workflow shows as it is: nothing on its canvas moves, and Duplicate makes one of the user's own.
    lockBuiltin(win, form, { item: workflow, noun: "workflow", url: "/api/workflows", changed: "workflows-changed" });
    // Its bar is hidden: Options goes beside Duplicate, since its options are the user's to change.
    const options = form.querySelector('[data-action="options"]');
    options.addEventListener("click", () => openWorkflowOptions(workflow.id));
    const duplicateButton = body.querySelector(".builtin-note button");
    const buttons = document.createElement("div");
    buttons.className = "builtin-note-buttons";
    duplicateButton.replaceWith(buttons);
    buttons.append(duplicateButton, options);
    stage.inert = true;
    body.querySelector(".workflow-palette").hidden = true;
    body.classList.add("workflow-builtin");
    return;
  }
  nameInput.addEventListener("input", () => setWindowTitle(win, nameInput.value.trim() || "New Workflow"));
  // A workflow not saved yet has no options; they come once it is.
  const optionsButton = form.querySelector('[data-action="options"]');
  optionsButton.disabled = !workflow.id;
  if (!workflow.id) optionsButton.title = "Save the workflow first.";
  optionsButton.addEventListener("click", () => workflow.id && openWorkflowOptions(workflow.id));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    closeWindow(win.dataset.windowId);
  });
  form.querySelector('[data-action="delete"]').addEventListener("click", async () => {
    if (workflow.id && !(await confirmDelete(workflow.id))) return;
    setWindowCloseHandler(win, null);
    closeWindow(win.dataset.windowId);
    if (!workflow.id) return;
    try {
      await request("DELETE", `/api/workflows/${workflow.id}`);
    } catch (error) {
      console.warn("LittleWhale: could not delete the workflow.", error);
    }
    document.dispatchEvent(new Event("workflows-changed"));
  });
}

/**
 * Open a saved workflow's options in their own window: the Model its agents without one run on, kept as soon as it
 * is chosen, with the mark that says whether the workflow is trained for it (training-mark.js). A workflow whose
 * agents all have a model of their own says so. Under it, the workflow's trainings, one line each; a line opens its
 * training, and the last opens a new set-up for this workflow.
 */
export async function openWorkflowOptions(id) {
  const win = openWindow({ id: `workflow-options-${id}`, title: "Options", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  const load = async () => (await request("GET", "/api/workflows")).workflows.find((item) => item.id === id);
  let workflow = null;
  try {
    workflow = await load();
  } catch (error) {
    console.warn("LittleWhale: could not load the workflow.", error);
  }
  delete body.dataset.loading;
  if (!workflow) {
    body.textContent = "This workflow no longer exists.";
    return;
  }
  setWindowTitle(win, `Options of ${workflow.name}`);
  body.classList.add("provider-form-body");
  const form = document.createElement("form");
  form.className = "provider-form workflow-options";
  form.innerHTML = `<div class="run-head"><span class="run-head-icon">${workflowSvg()}</span><div><h3 class="run-title"></h3><p class="provider-form-note">Options belong to you, not to the workflow: a predefined workflow has them too.</p></div></div><p class="run-error" role="alert"></p>`;
  form.querySelector(".run-title").textContent = workflow.name;
  form.addEventListener("submit", (event) => event.preventDefault());
  const error = form.querySelector(".run-error");
  const mark = modelMark();
  let field = null;
  if (!workflow.agentsWithoutModel.length) {
    const note = document.createElement("p");
    note.className = "provider-form-note";
    note.textContent = "Every agent of this workflow has a model of its own.";
    form.querySelector(".run-head").after(note);
  } else {
    field = modelField(workflow, {
      onChange: async (model) => {
        error.textContent = "";
        mark.show(workflow, model);
        try {
          await keepModel(id, model);
        } catch (failure) {
          error.textContent = `The model could not be kept (${failure.message}).`;
        }
      },
    });
    field.element.querySelector("legend").append(mark.element);
    form.querySelector(".run-head").after(field.element);
  }

  // The workflow's trainings, newest first, then a line that trains one of its agents.
  const trainings = document.createElement("fieldset");
  trainings.className = "agent-field workflow-trainings";
  trainings.innerHTML = `<legend>Trainings</legend><ul class="workflow-trainings-list"></ul>`;
  form.querySelector(".run-error").before(trainings);
  const showTrainings = () => {
    const list = trainings.querySelector("ul");
    const lineItem = (text, action, className = "") => {
      const li = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = `training-link ${className}`.trim();
      button.textContent = text;
      button.addEventListener("click", action);
      li.append(button);
      return li;
    };
    list.replaceChildren(
      ...trainingsOf(workflow).map((item) => lineItem(item.line, () => openTrainingById(item.id))),
      lineItem("Train an agent of this workflow", () => openNewTraining({ workflowId: id, model: field?.value ?? workflow.options.model }), "workflow-trainings-new"),
    );
  };
  const show = () => {
    mark.show(workflow, field ? field.value : null);
    showTrainings();
  };
  show();
  body.append(form);

  // A training that ends, or a model kept elsewhere, changes what the window says.
  const reload = async () => {
    const fresh = await load().catch(() => null);
    if (!fresh) return;
    workflow = fresh;
    show();
  };
  const events = ["workflows-changed", "trainings-changed"];
  for (const name of events) document.addEventListener(name, reload);
  setWindowCloseHandler(win, () => {
    for (const name of events) document.removeEventListener(name, reload);
  });
}

/** The user's node icon: a person's head and shoulders. */
export function userSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <circle cx="32" cy="22" r="12" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <path d="M10 58c0-13 10-21 22-21s22 8 22 21Z" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <rect x="26" y="19" width="4" height="4" fill="#3B21A0"/><rect x="34" y="19" width="4" height="4" fill="#3B21A0"/></svg>`;
}

/** A workflow's icon: two boxes joined by an arrow, like its sidebar icon. */
export function workflowSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <path d="M18 24v14a5 5 0 0 0 5 5h12" fill="none" stroke="#BDAAF1" stroke-width="3" stroke-linecap="round"/>
    <path d="M33 36l8 7-8 7" fill="none" stroke="#BDAAF1" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="9" y="7" width="22" height="17" fill="#3B21A0" stroke="#7A63D0" transform="translate(3 3)"/>
    <rect x="6" y="7" width="22" height="17" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <rect x="44" y="37" width="16" height="17" fill="#3B21A0" stroke="#7A63D0" transform="translate(2 3)"/>
    <rect x="41" y="35" width="18" height="17" fill="url(#lw-face)" stroke="#F0ECFC"/></svg>`;
}
