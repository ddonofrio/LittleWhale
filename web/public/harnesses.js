// The Harnesses view of My Little Whale: Add Harness first, then every saved harness as an icon, like the Swarms
// view. A harness (harness.js) runs one or more swarms: under each swarm the form shows, read-only, what the
// harness inherits from it and enforces; then the harness's own options, which start from DeepSeek Harness's
// values or from another harness's; then how each agent's context window is compacted, the same for every agent
// or chosen for each. Confirm or the close button saves.
import { request } from "/api.js";
import { builtinFolder, lockBuiltin } from "/builtin-items.js";
import { iconItem, makeReorderable, onOpen } from "/finder-items.js";
import {
  COMPACTION_OPTIONS,
  COMPACTION_SCOPES,
  LIMITS,
  PRESETS,
  RUN_OPTIONS,
  harnessAgentIds,
  newHarness,
  normalizeHarness,
  presetValues,
} from "/harness.js";
import { openMenu } from "/menu.js";
import { DEFS, plusSvg } from "/providers.js";
import { createSearchSelect } from "/search-select.js";
import { ACCESS_LABELS, MEMORY_TYPES } from "/swarm.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";

const desktop = () => document.getElementById("desktop");
const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const presetLabel = (id) => PRESETS.find((preset) => preset.id === id)?.label ?? id;

/** Fill the view's item list with Add Harness and the saved harnesses. */
export function renderHarnesses(list, view) {
  let harnesses = [];
  const folder = builtinFolder(list, "Harnesses", () => draw());

  const refresh = async () => {
    harnesses = (await request("GET", "/api/harnesses")).harnesses;
    draw();
  };

  function draw() {
    const add = iconItem({ label: "Add Harness", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openHarness(newHarness()));
    const builtins = harnesses.filter((harness) => harness.builtin);
    const shown = folder.open ? builtins : harnesses.filter((harness) => !harness.builtin);
    const items = shown.map((harness) => {
      const li = iconItem({ label: harness.name, svg: harnessSvg() });
      const button = li.firstChild;
      button.dataset.harness = harness.id;
      button.dataset.id = harness.id;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      button.append(dot);
      button.dataset.ready = String(harness.swarmIds.length > 0);
      button.title = [harness.swarmIds.length ? "Ready" : "Incomplete: no swarm", count(harness.swarmIds.length, "swarm"), `from ${presetLabel(harness.preset)}`].join(" · ");
      onOpen(button, () => openHarness(harness));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({
          host: desktop(),
          at: { x: event.clientX, y: event.clientY },
          items: [
            { label: "Duplicate", action: () => duplicate(harness) },
            ...(harness.builtin ? [] : [{ label: "Delete", action: () => remove(harness) }]),
          ],
        });
      });
      if (!harness.builtin) makeReorderable(button, li, "[data-harness]", (ids) => saveOrder(ids));
      return li;
    });
    list.replaceChildren(...folder.head(add, builtins.length), ...items);
  }

  async function remove(harness) {
    await request("DELETE", `/api/harnesses/${harness.id}`);
    refresh();
  }

  async function duplicate(harness) {
    const { id, ...fields } = harness;
    await request("POST", "/api/harnesses", { ...fields, name: `${harness.name} copy`.slice(0, LIMITS.name) });
    refresh();
  }

  async function saveOrder(ids) {
    harnesses = (await request("PUT", "/api/harnesses/order", { ids })).harnesses;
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
            harnesses = [...harnesses].sort((a, b) => byName(a.name, b.name));
            draw();
            saveOrder(harnesses.map((harness) => harness.id));
          },
        },
      ],
    });
  };

  const refreshQuietly = () => refresh().catch(() => {});
  // A deleted swarm or agent leaves its harnesses, so the harnesses follow them too.
  const events = ["harnesses-changed", "swarms-changed", "agents-changed"];
  for (const name of events) document.addEventListener(name, refreshQuietly);
  refresh().catch((error) => console.warn("LittleWhale: could not load the harnesses.", error));
  return () => {
    for (const name of events) document.removeEventListener(name, refreshQuietly);
    view.oncontextmenu = null;
    folder.stop();
  };
}

let newHarnesses = 0; // numbers the windows of harnesses not yet saved, so several can be open

/** Open a harness's form in its own window; a new harness has no id until it is saved. */
async function openHarness(harness) {
  const id = harness.id ? `harness-${harness.id}` : `harness-new-${++newHarnesses}`;
  const win = openWindow({ id, title: harness.id ? harness.name : "New Harness", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  win.style.height = `${Math.min(820, desktop().clientHeight - win.offsetTop - 24)}px`;
  win.style.width = `${Math.min(760, desktop().clientWidth - win.offsetLeft - 24)}px`;
  let swarms = [];
  let agents = [];
  try {
    [swarms, agents] = await Promise.all([request("GET", "/api/swarms").then((answer) => answer.swarms), request("GET", "/api/agents").then((answer) => answer.agents)]);
  } catch (error) {
    console.warn("LittleWhale: could not load the swarms and agents.", error);
  }
  delete body.dataset.loading;
  showForm(win, harness, swarms, agents);
}

function showForm(win, harness, swarms, agents) {
  const body = win.querySelector(".window-body");
  body.classList.add("provider-form-body");
  const form = document.createElement("form");
  form.className = "provider-form agent-form swarm-form harness-form";
  form.innerHTML = `
    <div class="provider-form-head"></div>
    <label><span>Name</span><input name="name" autocomplete="off" maxlength="${LIMITS.name}" placeholder="New Harness"></label>
    <label><span>Start from</span><select name="preset"></select></label>
    <p class="provider-form-note">Choosing a harness puts back its values in every option below; an option it does not have takes DeepSeek Harness's. Hovering an option says what each harness calls it.</p>
    <fieldset class="agent-field" data-field="swarms">
      <legend>Swarms</legend>
      <p class="provider-form-note">The swarms this harness runs, at least one. Under each, what the harness inherits from it and enforces while it runs; change it in the swarm.</p>
    </fieldset>
    <div data-part="run"></div>
    <fieldset class="agent-field" data-field="compaction">
      <legend>Context compaction</legend>
      <label><span>Compaction</span><select name="scope"></select></label>
      <div data-part="compaction"></div>
    </fieldset>
    <div class="provider-form-buttons">
      <button type="button" class="form-button" data-action="delete">Delete</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </div>`;
  form.querySelector(".provider-form-head").innerHTML = harnessSvg();
  const el = form.elements;
  el.name.value = harness.id ? harness.name : "";
  for (const preset of PRESETS) el.preset.add(new Option(preset.label, preset.id));
  el.preset.value = harness.preset;
  for (const scope of COMPACTION_SCOPES) el.scope.add(new Option(scope.label, scope.id));
  el.scope.value = harness.compaction.scope;

  // What the form holds; the per-agent compactions are kept while an agent leaves the harness and comes back.
  let run = { ...harness.run };
  let all = { ...harness.compaction.all };
  let perAgent = new Map(Object.entries(harness.compaction.agents).map(([agentId, values]) => [agentId, { ...values }]));

  const swarmById = new Map(swarms.map((swarm) => [swarm.id, swarm]));
  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  const agentName = (agentId) => agentById.get(agentId)?.name ?? "An agent that no longer exists";
  const swarmOption = (swarm) => ({
    id: swarm.id,
    label: swarm.name,
    detail: count(swarm.agents.length, "agent"),
    keywords: swarm.agents.map((member) => agentName(member.agentId)).join(" "),
  });

  let chosen = null;
  const swarmIds = () => (chosen ? chosen.value.map((option) => option.id) : harness.swarmIds.filter((id) => swarmById.has(id)));
  chosen = createSearchSelect({
    placeholder: "Search swarms by name or agent",
    multiple: true,
    ordered: true,
    selected: harness.swarmIds.filter((id) => swarmById.has(id)).map((id) => swarmOption(swarmById.get(id))),
    load: async () => swarms.map(swarmOption),
    below: (option) => inherited(swarmById.get(option.id), agentName),
    onChange: () => drawCompaction(),
    emptyText: "There is no swarm yet. Add one in Swarms.",
  });
  form.querySelector('[data-field="swarms"] legend').after(chosen.element);

  function drawRun() {
    const host = form.querySelector('[data-part="run"]');
    const groups = [...new Set(RUN_OPTIONS.map((option) => option.group))];
    host.replaceChildren(
      ...groups.map((group) => {
        const fieldset = document.createElement("fieldset");
        fieldset.className = "agent-field";
        fieldset.innerHTML = `<legend></legend>`;
        fieldset.querySelector("legend").textContent = group;
        for (const option of RUN_OPTIONS.filter((item) => item.group === group)) {
          fieldset.append(optionControl(option, run, `run-${option.id}`));
        }
        return fieldset;
      }),
    );
  }

  function drawCompaction() {
    const host = form.querySelector('[data-part="compaction"]');
    if (el.scope.value === "all") {
      const block = document.createElement("div");
      block.className = "harness-options";
      for (const option of COMPACTION_OPTIONS) block.append(optionControl(option, all, `all-${option.id}`));
      host.replaceChildren(block);
      return;
    }
    const ids = harnessAgentIds({ swarmIds: swarmIds() }, swarms);
    if (!ids.length) {
      host.innerHTML = `<p class="provider-form-note">Add a swarm with agents first.</p>`;
      return;
    }
    host.replaceChildren(
      ...ids.map((agentId, index) => {
        if (!perAgent.has(agentId)) perAgent.set(agentId, { ...all });
        const details = document.createElement("details");
        details.className = "harness-agent";
        details.open = index === 0;
        details.dataset.agent = agentId;
        details.innerHTML = `<summary></summary><div class="harness-options"></div>`;
        details.querySelector("summary").textContent = agentName(agentId);
        const values = perAgent.get(agentId);
        for (const option of COMPACTION_OPTIONS) details.lastChild.append(optionControl(option, values, `${agentId}-${option.id}`));
        return details;
      }),
    );
  }

  el.preset.addEventListener("change", () => {
    run = presetValues(RUN_OPTIONS, el.preset.value);
    all = presetValues(COMPACTION_OPTIONS, el.preset.value);
    perAgent = new Map();
    drawRun();
    drawCompaction();
  });
  el.scope.addEventListener("change", drawCompaction);

  drawRun();
  drawCompaction();
  body.append(form);
  el.name.focus();

  function fields() {
    const ids = swarmIds();
    const agentIds = harnessAgentIds({ swarmIds: ids }, swarms);
    return normalizeHarness({
      name: el.name.value,
      preset: el.preset.value,
      swarmIds: ids,
      run,
      compaction: {
        scope: el.scope.value,
        all,
        // Only the agents of the harness's swarms, and only when each agent has its own.
        agents: el.scope.value === "perAgent" ? Object.fromEntries(agentIds.filter((id) => perAgent.has(id)).map((id) => [id, perAgent.get(id)])) : {},
      },
    });
  }
  const initial = JSON.stringify(fields());

  const save = async () => {
    const current = fields();
    // A form closed as it opened saves nothing, so an old copy of a harness never overwrites a newer one.
    if (!current || JSON.stringify(current) === initial) return;
    if (harness.id) await request("PUT", `/api/harnesses/${harness.id}`, current);
    else await request("POST", "/api/harnesses", current);
    document.dispatchEvent(new Event("harnesses-changed"));
  };
  setWindowCloseHandler(win, () => save().catch((error) => console.warn("LittleWhale: could not save the harness.", error)));
  if (harness.builtin) {
    lockBuiltin(win, form, { item: harness, noun: "harness", url: "/api/harnesses", changed: "harnesses-changed" });
    return;
  }
  el.name.addEventListener("input", () => setWindowTitle(win, el.name.value.trim() || "New Harness"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    closeWindow(win.dataset.windowId);
  });
  form.querySelector('[data-action="delete"]').addEventListener("click", async () => {
    setWindowCloseHandler(win, null);
    closeWindow(win.dataset.windowId);
    if (!harness.id) return;
    try {
      await request("DELETE", `/api/harnesses/${harness.id}`);
    } catch (error) {
      console.warn("LittleWhale: could not delete the harness.", error);
    }
    document.dispatchEvent(new Event("harnesses-changed"));
  });
}

/**
 * One option's control, writing to `values[option.id]`: a tick, a choice, a number (with No limit when the option
 * may be unlimited), or a slider of percent. Hovering it says what each harness calls the option.
 */
function optionControl(option, values, key) {
  const row = document.createElement("div");
  row.className = `harness-option harness-${option.kind}`;
  row.dataset.option = option.id;
  row.title = PRESETS.map((preset) => `${preset.label}: ${option.from[preset.id]}`).join("\n");
  const value = values[option.id];

  if (option.kind === "toggle") {
    row.innerHTML = `<label class="swarm-check"><input type="checkbox"><span></span></label>`;
    row.querySelector("span").textContent = option.label;
    const box = row.querySelector("input");
    box.checked = value;
    box.addEventListener("change", () => {
      values[option.id] = box.checked;
    });
    return row;
  }

  row.innerHTML = `<label class="harness-label" for="${key}"></label><div class="harness-input"></div>`;
  row.querySelector("label").textContent = option.label;
  const host = row.querySelector(".harness-input");

  if (option.kind === "select") {
    const select = document.createElement("select");
    select.id = key;
    for (const choice of option.choices) select.add(new Option(choice.label, choice.id));
    select.value = value;
    select.addEventListener("change", () => {
      values[option.id] = select.value;
    });
    host.append(select);
    return row;
  }

  if (option.kind === "slider") {
    host.innerHTML = `<input type="range" step="1"><output></output>`;
    const range = host.querySelector("input");
    const output = host.querySelector("output");
    range.id = key;
    range.min = option.min;
    range.max = option.max;
    range.value = value;
    const show = () => {
      output.textContent = `${range.value}%`;
      range.style.setProperty("--fill", `${((range.value - option.min) / (option.max - option.min)) * 100}%`);
    };
    show();
    range.addEventListener("input", () => {
      values[option.id] = Number(range.value);
      show();
    });
    return row;
  }

  host.innerHTML = `<input type="number" step="1">`;
  const input = host.querySelector("input");
  input.id = key;
  input.min = option.min;
  input.max = option.max;
  input.value = value ?? "";
  const read = () => {
    const n = Math.round(Number(input.value));
    if (input.value === "" || !Number.isFinite(n)) return option.unlimited ? null : values[option.id];
    return Math.min(option.max, Math.max(option.min, n));
  };
  input.addEventListener("change", () => {
    values[option.id] = read();
    input.value = values[option.id] ?? "";
    if (option.unlimited) unlimited.checked = values[option.id] === null;
  });
  let unlimited = null;
  if (option.unlimited) {
    const label = document.createElement("label");
    label.className = "swarm-check";
    label.innerHTML = `<input type="checkbox"><span>No limit</span>`;
    unlimited = label.querySelector("input");
    unlimited.checked = value === null;
    input.disabled = value === null;
    unlimited.addEventListener("change", () => {
      input.disabled = unlimited.checked;
      if (unlimited.checked) {
        values[option.id] = null;
        input.value = "";
      } else {
        // Leaving No limit starts from the smallest value that keeps the option meaningful, or what was typed.
        values[option.id] = read() ?? Math.max(option.min, 1);
        input.value = values[option.id];
        input.focus();
      }
    });
    host.append(label);
  }
  return row;
}

/** What a harness inherits from a swarm and enforces while it runs, shown read-only under the swarm's chip. */
function inherited(swarm, agentName) {
  const box = document.createElement("div");
  box.className = "harness-inherited";
  if (!swarm) return box;
  const yes = (value) => (value ? "Yes" : "No");
  const sub = swarm.subagents;
  const rows = [
    ["Agents", swarm.agents.map((member) => `${agentName(member.agentId)}${member.startOnLaunch ? " (runs when the swarm starts)" : ""}`).join(", ") || "None"],
    ["Each agent may switch its own model", yes(swarm.switchModel)],
    ["Each agent may set its own reasoning effort", yes(swarm.switchEffort)],
    [
      "Subagents",
      sub.enabled
        ? [`may launch ${sub.agentIds.map(agentName).join(", ")}`, `${sub.parallel} at the same time`, `${sub.serial} in all`, sub.stopOthers ? "agents stop others' subagents" : "an agent stops only its own"].join(" · ")
        : "Off",
    ],
    ["Messages between agents", yes(swarm.messaging)],
  ];
  box.innerHTML = `<p class="harness-inherited-title">Inherited from this swarm, not editable here</p><dl></dl>`;
  const dl = box.querySelector("dl");
  for (const [term, detail] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = detail;
    dl.append(dt, dd);
  }
  if (swarm.agents.length) {
    const table = document.createElement("table");
    table.innerHTML = `<caption>Memory</caption><thead><tr><th scope="col">Agent</th>${MEMORY_TYPES.map((type) => `<th scope="col">${type.label}</th>`).join("")}</tr></thead><tbody></tbody>`;
    for (const member of swarm.agents) {
      const row = document.createElement("tr");
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = agentName(member.agentId);
      row.append(name);
      for (const type of MEMORY_TYPES) {
        const cell = document.createElement("td");
        cell.textContent = ACCESS_LABELS[member.memory[type.id]];
        cell.dataset.access = member.memory[type.id];
        row.append(cell);
      }
      table.querySelector("tbody").append(row);
    }
    box.append(table);
  }
  return box;
}

/** A harness's icon: two open hands holding the letters IA, like its sidebar icon. */
export function harnessSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <rect x="18" y="3" width="28" height="26" rx="3" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <g fill="none" stroke="#3B21A0" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M25 9v14M33 23l5.5-14L44 23M34.8 18h7.4"/>
    </g>
    <g fill="none" stroke="#BDAAF1" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
      <path d="M13.6 52 6 37.6a4.8 4.8 0 0 1 8.6-4.2L19 44l3.4-4.8a3.2 3.2 0 0 1 5.4 3.4L23.6 52M11.6 59h14"/>
      <path d="M50.4 52 58 37.6a4.8 4.8 0 0 0-8.6-4.2L45 44l-3.4-4.8a3.2 3.2 0 0 0-5.4 3.4L40.4 52M52.4 59h-14"/>
    </g></svg>`;
}
