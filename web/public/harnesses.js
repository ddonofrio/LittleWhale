// The Harnesses view of My Little Whale: Add Harness first, then every saved harness as an icon, like the Swarms
// view. A harness (harness.js) runs one or more swarms: under each swarm the form shows, read-only, what the
// harness inherits from it and enforces; then every option of the engine (harness-options.js), in two panes: the
// groups and their features on the left, the options of what is selected or searched on the right, under a bar
// with the search, the presets, where the values stand, and two filters. A feature whose options may differ per
// agent offers For each agent. Confirm or the close button saves. See web/README.md, "Harnesses".
import { request } from "/api.js";
import { builtinFolder, lockBuiltin } from "/builtin-items.js";
import { confirmDialog } from "/dialog.js";
import { iconItem, makeReorderable, onOpen } from "/finder-items.js";
import { LIMITS, harnessAgentIds, normalizeHarness } from "/harness.js";
import {
  agentTabs,
  anyAgentValue,
  changedCounts,
  clearAgentValues,
  completeOptions,
  effectiveFeatureValues,
  effectiveValue,
  featuresOf,
  hasOwnValue,
  hasPerAgent,
  nearestPreset,
  newRule,
  optionKey,
  presetOptions,
  presetStatus,
  setAgentValue,
  valueText,
  visibleOptions,
  whenHolds,
  whenText,
} from "/harness-options.js";
import { editableServer, mcpSection, savedServer, servicesSection } from "/harness-tools.js";
import { openMenu } from "/menu.js";
import { DEFS, plusSvg } from "/providers.js";
import { createSearchSelect } from "/search-select.js";
import { ACCESS_LABELS, MEMORY_TYPES } from "/swarm.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";

const desktop = () => document.getElementById("desktop");
const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
    onOpen(add.firstChild, () => openHarness(null));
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
      button.title = [harness.swarmIds.length ? "Ready" : "Incomplete: no swarm", count(harness.swarmIds.length, "swarm")].join(" · ");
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

/** Where the size of the harness windows is remembered, so the next one opens as the user left the last. */
const WINDOW_SIZE_KEY = "littlewhale.harness-window";
const DEFAULT_SIZE = { width: 1080, height: 820 };

/** The option registry, asked of the server once. */
let registryRequest = null;
function loadRegistry() {
  registryRequest ??= call("GET", "/api/harness/options").then((answer) => {
    if (!answer.ok) throw new Error(answer.body.error ?? "The options could not be loaded.");
    return answer.body;
  });
  registryRequest.catch(() => (registryRequest = null));
  return registryRequest;
}

/** Send a request and return {ok, body}, so the server's reason for refusing can be shown. */
async function call(method, url, body) {
  const response = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, keepalive: method !== "GET" });
  return { ok: response.ok, body: await response.json().catch(() => ({})) };
}

function readWindowSize() {
  try {
    const saved = JSON.parse(localStorage.getItem(WINDOW_SIZE_KEY) ?? "null");
    if (Number.isFinite(saved?.width) && Number.isFinite(saved?.height)) return saved;
  } catch {
    // A size that cannot be read is forgotten.
  }
  return DEFAULT_SIZE;
}

/** Open a harness's form in its own window; a new harness (null) has no id until it is saved. */
async function openHarness(harness) {
  const id = harness?.id ? `harness-${harness.id}` : `harness-new-${++newHarnesses}`;
  const win = openWindow({ id, title: harness?.id ? harness.name : "New Harness", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  const size = readWindowSize();
  win.style.width = `${Math.max(420, Math.min(size.width, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(260, Math.min(size.height, desktop().clientHeight - win.offsetTop - 24))}px`;
  // The size the user gives the window by its edges is the next one's.
  const remember = new ResizeObserver(() => {
    if (win.classList.contains("resizing")) localStorage.setItem(WINDOW_SIZE_KEY, JSON.stringify({ width: win.offsetWidth, height: win.offsetHeight }));
  });
  remember.observe(win);
  let swarms = [];
  let agents = [];
  let providers = [];
  let models = {};
  let registry;
  try {
    [swarms, agents, providers] = await Promise.all([
      request("GET", "/api/swarms").then((answer) => answer.swarms),
      request("GET", "/api/agents").then((answer) => answer.agents),
      request("GET", "/api/providers").then((answer) => answer.providers),
    ]);
  } catch (error) {
    console.warn("LittleWhale: could not load the swarms, agents, and providers.", error);
  }
  // The models the online providers list, for the models of other jobs; a model may also be typed.
  request("GET", "/api/models")
    .then((answer) => {
      for (const vendor of answer.vendors ?? []) for (const model of vendor.models) for (const at of model.providers ?? []) (models[at.id] ??= []).push(at.modelId);
    })
    .catch(() => {});
  try {
    registry = await loadRegistry();
  } catch (error) {
    delete body.dataset.loading;
    body.classList.add("provider-form-body");
    const note = document.createElement("p");
    note.className = "provider-form-note";
    note.textContent = `The harness's options could not be loaded. ${error.message}`;
    body.append(note);
    return;
  }
  delete body.dataset.loading;
  showForm(win, harness ?? { name: "", swarmIds: [], options: presetOptions(registry), agentOptions: {}, services: {}, mcpServers: [] }, swarms, agents, registry, { providers, models });
}

function showForm(win, harness, swarms, agents, registry, { providers = [], models = {} } = {}) {
  const body = win.querySelector(".window-body");
  const readOnly = Boolean(harness.builtin);
  body.classList.add("provider-form-body");
  const form = document.createElement("form");
  form.className = "provider-form agent-form swarm-form harness-form";
  form.innerHTML = `
    <div class="provider-form-head"></div>
    <label class="harness-name"><span>Name</span><input name="name" autocomplete="off" maxlength="${LIMITS.name}" placeholder="New Harness"></label>
    <fieldset class="agent-field" data-field="swarms">
      <legend>Swarms</legend>
      <p class="provider-form-note">The swarms this harness runs, at least one. Under each, what the harness inherits from it and enforces while it runs; change it in the swarm.</p>
    </fieldset>
    <fieldset class="agent-field" data-field="services">
      <legend>Models for other jobs</legend>
      <p class="provider-form-note">Models that are not chat models, for the tools and features that need them. A tool whose model is None is not offered.</p>
    </fieldset>
    <fieldset class="agent-field" data-field="mcp">
      <legend>MCP servers</legend>
      <p class="provider-form-note">Servers whose tools the harness's agents are given, as mcp__name__tool.</p>
    </fieldset>
    <fieldset class="agent-field harness-options-field" data-field="options">
      <legend>Options</legend>
      <div class="harness-bar">
        <input class="provider-search harness-search" type="search" autocomplete="off" spellcheck="false" placeholder="Search options" aria-label="Search options">
        <button type="button" class="form-button harness-presets" aria-haspopup="menu">Presets</button>
        <span class="harness-status" role="status"></span>
        <label class="swarm-check"><input type="checkbox" data-filter="changed"><span>Changed only</span></label>
        <label class="swarm-check"><input type="checkbox" data-filter="all"><span>All options</span></label>
      </div>
      <div class="harness-panes">
        <nav class="harness-nav" aria-label="Groups and features"></nav>
        <div class="harness-detail"></div>
      </div>
    </fieldset>
    <p class="harness-error" role="alert" hidden></p>
    <div class="provider-form-buttons">
      <button type="button" class="form-button" data-action="delete">Delete</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </div>`;
  form.querySelector(".provider-form-head").innerHTML = harnessSvg();
  const el = form.elements;
  el.name.value = harness.id ? harness.name : "";
  const search = form.querySelector(".harness-search");
  const nav = form.querySelector(".harness-nav");
  const detail = form.querySelector(".harness-detail");
  const status = form.querySelector(".harness-status");
  const presetsButton = form.querySelector(".harness-presets");
  const errorLine = form.querySelector(".harness-error");
  const changedOnlyBox = form.querySelector('[data-filter="changed"]');
  const allOptionsBox = form.querySelector('[data-filter="all"]');

  // What the form holds: every option's value, agents' own values, the models for other jobs, and the MCP servers.
  const state = {
    options: completeOptions(registry, harness.options),
    agentOptions: structuredClone(harness.agentOptions ?? {}),
    services: structuredClone(harness.services ?? {}),
    mcpServers: (harness.mcpServers ?? []).map(editableServer),
  };
  const allFeatures = featuresOf(registry);
  // Which features show For each agent, and which tab each shows.
  const perAgentOn = new Set(allFeatures.filter((feature) => hasPerAgent(feature) && anyAgentValue(state, feature.id)).map((feature) => feature.id));
  const tabOf = new Map();
  let selection = { group: registry.groups[0]?.id };
  const expanded = new Set(selection.group ? [selection.group] : []);
  let nearest = nearestPreset(registry, state.options);
  let changed = new Set(nearest.changed.map(({ featureId, optionId }) => optionKey(featureId, optionId)));
  let rows = [];
  let controlIds = 0;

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
  let servers = null;
  const swarmIds = () => (chosen ? chosen.value.map((option) => option.id) : harness.swarmIds.filter((id) => swarmById.has(id)));
  chosen = createSearchSelect({
    placeholder: "Search swarms by name or agent",
    multiple: true,
    ordered: true,
    selected: harness.swarmIds.filter((id) => swarmById.has(id)).map((id) => swarmOption(swarmById.get(id))),
    load: async () => swarms.map(swarmOption),
    below: (option) => inherited(swarmById.get(option.id), agentName),
    onChange: () => {
      drawDetail();
      servers?.redraw();
    },
    emptyText: "There is no swarm yet. Add one in Swarms.",
  });
  form.querySelector('[data-field="swarms"] legend').after(chosen.element);
  form.querySelector('[data-field="services"]').append(servicesSection(state, registry.services ?? [], providers, models));
  const harnessAgents = () => harnessAgentIds({ swarmIds: swarmIds() }, swarms).map((id) => ({ id, name: agentName(id) }));
  servers = mcpSection(state, harnessAgents);
  form.querySelector('[data-field="mcp"]').append(servers.element);

  /** After a value changes: the nearest preset, the status line, the counts, and every row's marks. */
  function refresh() {
    nearest = nearestPreset(registry, state.options);
    changed = new Set(nearest.changed.map(({ featureId, optionId }) => optionKey(featureId, optionId)));
    status.textContent = presetStatus(nearest);
    drawNav();
    for (const row of rows) row.sync();
  }

  function drawNav() {
    const counts = changedCounts(registry, nearest.changed);
    const searching = search.value.trim() !== "";
    const list = document.createElement("ul");
    list.className = "harness-nav-list";
    for (const group of registry.groups) {
      const item = document.createElement("li");
      const open = expanded.has(group.id);
      const button = navButton(group.title, counts.groups.get(group.id), "harness-nav-group");
      button.setAttribute("aria-expanded", String(open));
      if (!searching && selection.group === group.id) button.setAttribute("aria-current", "true");
      button.dataset.group = group.id;
      button.addEventListener("click", () => {
        // A second click on the group shown folds it.
        if (!searching && selection.group === group.id && open) expanded.delete(group.id);
        else expanded.add(group.id);
        select({ group: group.id }, button);
      });
      item.append(button);
      if (open) {
        const features = document.createElement("ul");
        for (const feature of group.features) {
          const featureItem = document.createElement("li");
          const featureButton = navButton(feature.title, counts.features.get(feature.id), "harness-nav-feature");
          featureButton.dataset.feature = feature.id;
          if (!searching && selection.feature === feature.id) featureButton.setAttribute("aria-current", "true");
          featureButton.addEventListener("click", () => select({ feature: feature.id }, featureButton));
          featureItem.append(featureButton);
          features.append(featureItem);
        }
        item.append(features);
      }
      list.append(item);
    }
    const focused = nav.contains(document.activeElement) ? document.activeElement.dataset : null;
    nav.replaceChildren(list);
    // Drawing the list again keeps the keyboard where it was.
    if (focused) nav.querySelector(focused.feature ? `[data-feature="${focused.feature}"]` : `[data-group="${focused.group}"]`)?.focus();
  }

  function navButton(text, changedCount, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    const label = document.createElement("span");
    label.textContent = text;
    button.append(label);
    if (changedCount) {
      const badge = document.createElement("span");
      badge.className = "harness-count";
      badge.textContent = changedCount;
      badge.title = `${count(changedCount, "option")} changed from ${nearest.label}'s values`;
      button.append(badge);
    }
    return button;
  }

  /** Show a group or a feature; a search in progress gives way to it. */
  function select(next, button) {
    selection = next;
    if (next.feature) expanded.add(allFeatures.find((feature) => feature.id === next.feature).group.id);
    search.value = "";
    drawNav();
    drawDetail();
    (nav.querySelector(next.feature ? `[data-feature="${next.feature}"]` : `[data-group="${next.group}"]`) ?? button).focus();
  }

  /** What the right pane shows now: the search, the selection, and the two filters. */
  const shownNow = () => ({ query: search.value.trim(), selection, advanced: allOptionsBox.checked, changedOnly: changedOnlyBox.checked, changed });

  function drawDetail() {
    rows = [];
    const query = search.value.trim();
    const blocks = visibleOptions(registry, shownNow());
    if (!blocks.length) {
      const note = document.createElement("p");
      note.className = "provider-form-note";
      note.textContent = query ? `No option matches “${query}”.` : `No option here differs from ${nearest.label}'s values.`;
      detail.replaceChildren(note);
      return;
    }
    detail.replaceChildren(...blocks.map((block) => featureBlock(block, query !== "")));
  }

  function featureBlock({ group, feature, options, hidden }, searching) {
    const section = document.createElement("section");
    section.className = "harness-feature";
    section.dataset.feature = feature.id;
    section.innerHTML = `<h3></h3><p class="harness-summary"></p>`;
    section.querySelector("h3").textContent = searching ? `${group.title} · ${feature.title}` : feature.title;
    section.querySelector(".harness-summary").textContent = feature.summary;

    let agentId = null;
    if (hasPerAgent(feature)) {
      const toggle = document.createElement("label");
      toggle.className = "swarm-check harness-each";
      toggle.innerHTML = `<input type="checkbox"><span>For each agent</span>`;
      const box = toggle.querySelector("input");
      box.checked = perAgentOn.has(feature.id);
      box.disabled = readOnly;
      box.addEventListener("change", () => {
        if (box.checked) perAgentOn.add(feature.id);
        else {
          // One set of values again: the agents' own are dropped.
          perAgentOn.delete(feature.id);
          tabOf.delete(feature.id);
          clearAgentValues(state, feature.id);
          refresh();
        }
        redrawBlock(section, feature.id, box);
      });
      section.append(toggle);
      if (perAgentOn.has(feature.id)) {
        const tabs = agentTabs({ swarmIds: swarmIds() }, swarms, agents);
        agentId = tabs.some((tab) => tab.id === tabOf.get(feature.id)) ? (tabOf.get(feature.id) ?? null) : null;
        const tablist = document.createElement("div");
        tablist.className = "harness-tabs";
        tablist.setAttribute("role", "tablist");
        tablist.setAttribute("aria-label", `${feature.title}: values for`);
        for (const tab of tabs) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "harness-tab";
          button.setAttribute("role", "tab");
          button.setAttribute("aria-selected", String(tab.id === agentId));
          button.textContent = tab.label;
          button.dataset.agent = tab.id ?? "";
          button.addEventListener("click", () => {
            tabOf.set(feature.id, tab.id);
            redrawBlock(section, feature.id, `.harness-tab[data-agent="${tab.id ?? ""}"]`);
          });
          button.addEventListener("keydown", (event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            event.preventDefault();
            const buttons = [...tablist.children];
            buttons[(buttons.indexOf(button) + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length].click();
          });
          tablist.append(button);
        }
        section.append(tablist);
        if (tabs.length === 1) {
          const note = document.createElement("p");
          note.className = "provider-form-note";
          note.textContent = "Add a swarm with agents to set values for each agent.";
          section.append(note);
        }
      }
    }

    const shown = agentId ? options.filter((option) => option.perAgent) : options;
    const list = document.createElement("div");
    list.className = "harness-options";
    for (const option of shown) list.append(optionRow(feature, option, agentId));
    section.append(list);
    if (agentId) {
      const note = document.createElement("p");
      note.className = "provider-form-note";
      note.textContent = `Only the options that may differ per agent are here; the others are the same for every agent.`;
      section.append(note);
    } else if (hidden && !allOptionsBox.checked && !changedOnlyBox.checked && !search.value.trim()) {
      const note = document.createElement("p");
      note.className = "provider-form-note";
      note.textContent = `${count(hidden, "more option")} under All options.`;
      section.append(note);
    }
    return section;
  }

  /** Draw one feature's block again in place, and give the keyboard back to `focus` (an element or a selector). */
  function redrawBlock(section, featureId, focus) {
    const block = visibleOptions(registry, shownNow()).find((item) => item.feature.id === featureId);
    rows = rows.filter((row) => !section.contains(row.element));
    if (!block) {
      drawDetail();
      return;
    }
    const next = featureBlock(block, search.value.trim() !== "");
    section.replaceWith(next);
    const target = typeof focus === "string" ? next.querySelector(focus) : next.querySelector(".harness-each input");
    target?.focus();
  }

  /**
   * One option's row: its label, its control, a mark when it differs from the nearest preset (the one for every
   * agent) or a way back to every agent's value (an agent's tab), its help, and what it needs when `when` fails.
   */
  function optionRow(feature, option, agentId) {
    const row = document.createElement("div");
    row.className = `harness-option harness-kind-${option.kind}`;
    row.dataset.feature = feature.id;
    row.dataset.option = option.id;
    const id = `harness-control-${++controlIds}`;
    row.innerHTML = `<label class="harness-label"></label><div class="harness-input"></div><div class="harness-side"></div><p class="harness-help"></p><p class="harness-needs" hidden></p>`;
    const label = row.querySelector(".harness-label");
    label.textContent = option.label;
    label.htmlFor = id;
    row.querySelector(".harness-help").textContent = option.help ?? "";
    const needs = whenText(feature, option);
    row.querySelector(".harness-needs").textContent = needs ?? "";
    const get = () => effectiveValue(state, agentId, feature.id, option.id);
    const set = (value) => {
      if (agentId) setAgentValue(state, agentId, feature.id, option.id, value);
      else state.options[feature.id][option.id] = value;
      refresh();
    };
    const host = row.querySelector(".harness-input");
    host.append(control(option, get, set, id));
    const side = row.querySelector(".harness-side");
    const key = optionKey(feature.id, option.id);

    let mark = null;
    let same = null;
    let reset = null;
    if (!agentId) {
      mark = document.createElement("button");
      mark.type = "button";
      mark.className = "harness-mark";
      mark.addEventListener("click", () => {
        const preset = registry.presets.find((item) => item.id === nearest.preset);
        state.options[feature.id][option.id] = structuredClone(preset.values[feature.id][option.id]);
        refresh();
        redrawRow();
      });
      side.append(mark);
    } else {
      same = document.createElement("span");
      same.className = "harness-same";
      same.textContent = "Same as every agent";
      reset = document.createElement("button");
      reset.type = "button";
      reset.className = "harness-reset";
      reset.textContent = "Use every agent's";
      reset.title = "Drop this agent's own value; it takes the one for every agent.";
      reset.addEventListener("click", () => {
        setAgentValue(state, agentId, feature.id, option.id, undefined);
        refresh();
        redrawRow();
      });
      side.append(same, reset);
    }

    /** Draw the row again with its new value, keeping the keyboard on it. */
    function redrawRow() {
      const next = optionRow(feature, option, agentId);
      rows = rows.filter((item) => item.element !== row);
      row.replaceWith(next);
      next.querySelector(`#${CSS.escape(next.querySelector(".harness-label").htmlFor)}, .harness-input button, .harness-input input, .harness-input select`)?.focus();
    }

    const entry = {
      element: row,
      sync() {
        const holds = whenHolds(option, effectiveFeatureValues(state, agentId, feature.id));
        row.classList.toggle("is-off", !holds);
        row.title = holds ? "" : (needs ?? "");
        row.querySelector(".harness-needs").hidden = holds;
        host.inert = readOnly || !holds;
        if (mark) {
          const isChanged = changed.has(key);
          mark.hidden = !isChanged;
          const preset = registry.presets.find((item) => item.id === nearest.preset);
          const text = `Changed from ${nearest.label}'s value, ${valueText(option, preset?.values[feature.id]?.[option.id])}. Click to put it back.`;
          mark.title = text;
          mark.setAttribute("aria-label", text);
          mark.inert = readOnly;
        }
        if (same) {
          const own = hasOwnValue(state, agentId, feature.id, option.id);
          same.hidden = own;
          reset.hidden = !own;
          reset.inert = readOnly;
        }
      },
    };
    entry.sync();
    rows.push(entry);
    return row;
  }

  presetsButton.addEventListener("click", () => {
    const box = presetsButton.getBoundingClientRect();
    const host = desktop().getBoundingClientRect();
    openMenu({
      host: desktop(),
      at: { x: box.left - host.left, y: box.bottom - host.top + 4 },
      items: registry.presets.map((preset) => ({ label: preset.label, detail: preset.summary, action: () => applyPreset(preset) })),
    });
  });

  /** Set every option to a preset's values, after asking when the user had changed any. */
  async function applyPreset(preset) {
    const own = Object.keys(state.agentOptions).length > 0;
    if (nearest.changed.length || own) {
      const changes = [nearest.changed.length ? `the ${count(nearest.changed.length, "option")} changed from ${nearest.label}'s values` : "", own ? "every agent's own values" : ""].filter(Boolean).join(" and ");
      const answer = await confirmDialog({ title: `Use ${preset.label}'s values?`, text: `Every option takes ${preset.label}'s value, and ${changes} ${own && nearest.changed.length ? "are" : nearest.changed.length === 1 && !own ? "is" : "are"} lost.`, confirm: `Use ${preset.label}'s`, cancel: "Keep mine" });
      if (!answer) {
        presetsButton.focus();
        return;
      }
    }
    state.options = presetOptions(registry, preset.id);
    state.agentOptions = {};
    perAgentOn.clear();
    tabOf.clear();
    refresh();
    drawDetail();
    presetsButton.focus();
  }

  search.addEventListener("input", () => {
    drawNav();
    drawDetail();
  });
  for (const box of [changedOnlyBox, allOptionsBox]) box.addEventListener("change", drawDetail);
  // Enter in an option's field does not confirm the whole form.
  form.querySelector(".harness-options-field").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
  });

  status.textContent = presetStatus(nearest);
  drawNav();
  drawDetail();
  body.append(form);
  el.name.focus();

  function fields() {
    const ids = swarmIds();
    const members = new Set(harnessAgentIds({ swarmIds: ids }, swarms));
    // Only the agents of the harness's swarms keep values of their own.
    const agentOptions = Object.fromEntries(Object.entries(state.agentOptions).filter(([agentId]) => members.has(agentId)));
    return normalizeHarness({ name: el.name.value, swarmIds: ids, options: state.options, agentOptions, services: state.services, mcpServers: state.mcpServers.map(savedServer) });
  }
  /** What a save sends: the fields, with each MCP server's secrets, which the fields leave out. */
  const saveBody = () => {
    const current = fields();
    return current && { ...current, mcpServers: state.mcpServers.map(savedServer) };
  };
  const initial = JSON.stringify(saveBody());

  /** Save what changed; false, with the server's reason shown, when it is refused. */
  const save = async () => {
    const current = saveBody();
    // A form closed as it opened saves nothing, so an old copy of a harness never overwrites a newer one.
    if (!current || JSON.stringify(current) === initial) return true;
    const answer = harness.id ? await call("PUT", `/api/harnesses/${harness.id}`, current) : await call("POST", "/api/harnesses", current);
    if (!answer.ok) {
      errorLine.textContent = answer.body.error ?? "The harness could not be saved.";
      errorLine.hidden = false;
      return false;
    }
    document.dispatchEvent(new Event("harnesses-changed"));
    return true;
  };
  setWindowCloseHandler(win, () => save().catch((error) => console.warn("LittleWhale: could not save the harness.", error)));
  if (harness.builtin) {
    lockBuiltin(win, form, { item: harness, noun: "harness", url: "/api/harnesses", changed: "harnesses-changed" });
    // Read-only, its options can still be browsed: only what would change it stays out of reach.
    form.inert = false;
    for (const part of [form.querySelector(".harness-name"), chosen.element.querySelector(".chips"), chosen.element.querySelector("input"), presetsButton, form.querySelector('[data-field="services"]'), form.querySelector('[data-field="mcp"]')]) part.inert = true;
    return;
  }
  el.name.addEventListener("input", () => setWindowTitle(win, el.name.value.trim() || "New Harness"));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!(await save())) return;
    setWindowCloseHandler(win, null);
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
 * The control of an option (or of a field of a rule) of any kind, reading its value with `get` and writing it with
 * `set`: a switch, a list, a number field with No limit, a slider with its percent, a text field, an editor of
 * lines, or a table of rules.
 */
function control(option, get, set, id) {
  switch (option.kind) {
    case "toggle":
      return switchControl(get, set, id);
    case "select":
      return selectControl(option, get, set, id);
    case "slider":
      return sliderControl(option, get, set, id);
    case "text":
      return textControl(option, get, set, id);
    case "list":
      return listControl(option, get, set, id);
    case "rules":
      return rulesControl(option, get, set, id);
    case "number":
      return numberControl(option, get, set, id);
    default: {
      // A kind the form does not know yet (harness-options.js, CONTROLS): its value is kept and shown, not edited.
      const note = document.createElement("span");
      note.className = "provider-form-note";
      note.textContent = `${valueText(option, get())} (this kind of option cannot be changed here yet)`;
      return note;
    }
  }
}

function switchControl(get, set, id) {
  const button = document.createElement("button");
  button.type = "button";
  button.id = id;
  button.className = "harness-switch";
  button.setAttribute("role", "switch");
  button.innerHTML = `<span class="harness-switch-track" aria-hidden="true"><span class="harness-switch-knob"></span></span><span class="harness-switch-text"></span>`;
  const show = () => {
    button.setAttribute("aria-checked", String(Boolean(get())));
    button.querySelector(".harness-switch-text").textContent = get() ? "On" : "Off";
  };
  show();
  button.addEventListener("click", () => {
    set(!get());
    show();
  });
  return button;
}

function selectControl(option, get, set, id) {
  const select = document.createElement("select");
  select.id = id;
  for (const choice of option.choices) {
    const item = new Option(choice.label, choice.id);
    if (choice.help) item.title = choice.help;
    select.add(item);
  }
  select.value = get();
  const show = () => (select.title = option.choices.find((choice) => choice.id === select.value)?.help ?? "");
  show();
  select.addEventListener("change", () => {
    set(select.value);
    show();
  });
  return select;
}

function sliderControl(option, get, set, id) {
  const box = document.createElement("div");
  box.className = "harness-slider";
  box.innerHTML = `<input type="range" step="1"><output></output>`;
  const range = box.querySelector("input");
  const output = box.querySelector("output");
  range.id = id;
  range.min = option.min;
  range.max = option.max;
  range.value = get();
  const show = () => {
    output.textContent = `${range.value}%`;
    range.style.setProperty("--fill", `${((range.value - option.min) / (option.max - option.min)) * 100}%`);
  };
  show();
  range.addEventListener("input", () => {
    set(Number(range.value));
    show();
  });
  return box;
}

function textControl(option, get, set, id) {
  const input = document.createElement("input");
  input.id = id;
  input.autocomplete = "off";
  if (option.maxLength !== undefined) input.maxLength = option.maxLength;
  input.value = get() ?? "";
  input.addEventListener("input", () => set(input.value));
  return input;
}

function numberControl(option, get, set, id) {
  const box = document.createElement("div");
  box.className = "harness-number";
  box.innerHTML = `<input type="number" step="1">`;
  const input = box.querySelector("input");
  input.id = id;
  input.min = option.min;
  input.max = option.max;
  input.value = get() ?? "";
  const read = () => {
    const n = Math.round(Number(input.value));
    if (input.value === "" || !Number.isFinite(n)) return option.unlimited ? null : get();
    return Math.min(option.max, Math.max(option.min, n));
  };
  let unlimited = null;
  input.addEventListener("change", () => {
    set(read());
    input.value = get() ?? "";
    if (unlimited) unlimited.checked = get() === null;
  });
  if (option.unlimited) {
    const label = document.createElement("label");
    label.className = "swarm-check";
    label.innerHTML = `<input type="checkbox"><span>No limit</span>`;
    unlimited = label.querySelector("input");
    unlimited.checked = get() === null;
    input.disabled = get() === null;
    unlimited.addEventListener("change", () => {
      input.disabled = unlimited.checked;
      if (unlimited.checked) {
        set(null);
        input.value = "";
      } else {
        // Leaving No limit starts from the smallest value that keeps the option meaningful, or what was typed.
        set(read() ?? Math.max(option.min, 1));
        input.value = get();
        input.focus();
      }
    });
    box.append(label);
  }
  return box;
}

/** An editor of lines: one field per item, each with Remove, and Add under them. */
function listControl(option, get, set, id) {
  const box = document.createElement("div");
  box.className = "harness-list";
  const draw = (focusIndex = null) => {
    const items = [...(get() ?? [])];
    const list = document.createElement("ul");
    items.forEach((item, index) => {
      const li = document.createElement("li");
      const input = document.createElement("input");
      input.autocomplete = "off";
      input.value = item;
      if (index === 0) input.id = id;
      input.setAttribute("aria-label", `${option.label}, line ${index + 1}`);
      if (option.maxLength !== undefined) input.maxLength = option.maxLength;
      input.addEventListener("input", () => {
        const next = [...get()];
        next[index] = input.value;
        set(next);
      });
      li.append(input, smallButton("Remove", `Remove line ${index + 1}`, () => {
        set(get().filter((_, at) => at !== index));
        draw(Math.min(index, get().length - 1));
      }));
      list.append(li);
    });
    const add = smallButton("Add", `Add a line to ${option.label}`, () => {
      set([...get(), ""]);
      draw(get().length - 1);
    });
    add.disabled = option.maxItems !== undefined && items.length >= option.maxItems;
    if (!items.length) add.id = id;
    box.replaceChildren(list, add);
    if (focusIndex !== null) (focusIndex >= 0 ? list.children[focusIndex]?.querySelector("input") : add)?.focus();
    if (focusIndex !== null && !items.length) add.focus();
  };
  draw();
  return box;
}

/** A table of rules: a column per field, and rows that are added, removed, and moved up or down. */
function rulesControl(option, get, set, id) {
  const box = document.createElement("div");
  box.className = "harness-rules";
  const fields = option.fields ?? [];
  const draw = (focus = null) => {
    const rules = structuredClone(get() ?? []);
    const table = document.createElement("table");
    const head = document.createElement("tr");
    for (const field of fields) {
      const th = document.createElement("th");
      th.scope = "col";
      th.textContent = field.label;
      if (field.help) th.title = field.help;
      head.append(th);
    }
    head.append(document.createElement("th"));
    const thead = document.createElement("thead");
    thead.append(head);
    const tbody = document.createElement("tbody");
    rules.forEach((rule, index) => {
      const tr = document.createElement("tr");
      for (const field of fields) {
        const td = document.createElement("td");
        const write = (value) => {
          const next = structuredClone(get());
          next[index][field.id] = value;
          set(next);
        };
        const cell = fieldControl(field, () => get()[index][field.id], write, `${field.label}, rule ${index + 1}`);
        if (index === 0 && field === fields[0]) cell.id = id;
        td.append(cell);
        tr.append(td);
      }
      const actions = document.createElement("td");
      actions.className = "harness-rule-actions";
      const move = (to) => {
        const next = structuredClone(get());
        [next[index], next[to]] = [next[to], next[index]];
        set(next);
        draw({ row: to, action: to < index ? "up" : "down" });
      };
      const up = smallButton("↑", `Move rule ${index + 1} up`, () => move(index - 1));
      up.disabled = index === 0;
      up.dataset.action = "up";
      const down = smallButton("↓", `Move rule ${index + 1} down`, () => move(index + 1));
      down.disabled = index === rules.length - 1;
      down.dataset.action = "down";
      const remove = smallButton("Remove", `Remove rule ${index + 1}`, () => {
        set(get().filter((_, at) => at !== index));
        draw({ row: Math.min(index, get().length - 1), action: "remove" });
      });
      remove.dataset.action = "remove";
      actions.append(up, down, remove);
      tr.append(actions);
      tbody.append(tr);
    });
    table.append(thead, tbody);
    const add = smallButton("Add rule", `Add a rule to ${option.label}`, () => {
      set([...structuredClone(get()), newRule(option)]);
      draw({ row: get().length - 1, action: "first" });
    });
    add.disabled = option.maxItems !== undefined && rules.length >= option.maxItems;
    if (!rules.length) add.id = id;
    box.replaceChildren(...(rules.length ? [table] : []), add);
    if (!focus) return;
    const row = tbody.children[focus.row];
    const target = !row ? add : focus.action === "first" ? row.querySelector("input, select, button") : row.querySelector(`[data-action="${focus.action}"]:not(:disabled)`) ?? row.querySelector("[data-action]:not(:disabled)");
    target?.focus();
  };
  draw();
  return box;
}

/** A field of a rule in a table cell: a check, a list, a number, or a text; a list is its items separated by commas. */
function fieldControl(field, get, set, name) {
  if (field.kind === "toggle") {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = Boolean(get());
    box.setAttribute("aria-label", name);
    box.addEventListener("change", () => set(box.checked));
    return box;
  }
  if (field.kind === "select") {
    const select = selectControl(field, get, set, "");
    select.removeAttribute("id");
    select.setAttribute("aria-label", name);
    return select;
  }
  const input = document.createElement("input");
  input.autocomplete = "off";
  input.setAttribute("aria-label", name);
  if (field.kind === "number" || field.kind === "slider") {
    input.type = "number";
    input.step = "1";
    input.min = field.min;
    input.max = field.max;
    input.value = get() ?? "";
    if (field.unlimited) input.placeholder = "No limit";
    input.addEventListener("change", () => {
      const n = Math.round(Number(input.value));
      const value = input.value === "" || !Number.isFinite(n) ? (field.unlimited ? null : get()) : Math.min(field.max, Math.max(field.min, n));
      set(value);
      input.value = value ?? "";
    });
    return input;
  }
  if (field.kind === "list") {
    input.value = (get() ?? []).join(", ");
    input.title = "Separate items with commas.";
    input.addEventListener("input", () => set(input.value.split(",").map((item) => item.trim()).filter(Boolean)));
    return input;
  }
  if (field.maxLength !== undefined) input.maxLength = field.maxLength;
  input.value = get() ?? "";
  input.addEventListener("input", () => set(input.value));
  return input;
}

function smallButton(text, label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "harness-small-button";
  button.textContent = text;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.addEventListener("click", action);
  return button;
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
