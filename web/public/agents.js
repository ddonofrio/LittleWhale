// The Agents view of My Little Whale: Add Agent first, then every saved agent as an icon, like the Inference
// Providers view. An agent is one or more models, tried in order; one or more prompts, from the prompt library or
// its own text, joined in order into its system prompt; any number of tools from the tool library; and the agents of its
// swarms it may launch, any of them unless some are unticked. Add Agent
// and a saved agent open the agent's form, in its own window, where searchable selectors pick the models, the
// prompts, and the tools. Confirm or the close button saves, whatever the form holds; Delete removes the agent. A
// right click on an agent offers Duplicate and Delete, dragging reorders, and a right click on the empty view sorts
// the agents alphabetically. A dot on each icon is green when the agent has a model, and gray while it lacks one: an
// agent without a prompt runs with its harness's own. A library prompt may be one section of a prompt file
// (agent.js), as the agents that come from other projects take the part of a vendored prompt their project sends. An agent saved with tools the library no longer keeps comes with them already moved to the tools that
// do their job now (tools/consolidation.json); its form says once which were replaced or dropped and why, and
// closing the form saves the agent so. A trained agent carries a dumbbell on its tile and, under its name, in its
// window: the workflows and models it is trained for (training-mark.js).
import { request } from "/api.js";
import { missingParts, promptKey, promptText } from "/agent.js";
import { builtinFolder, lockBuiltin } from "/builtin-items.js";
import { desktop } from "/desktops.js";
import { iconItem, makeReorderable, onOpen } from "/finder-items.js";
import { openMenu } from "/menu.js";
import { DEFS, plusSvg } from "/providers.js";
import { defaultLevel, effortChoices, effortLabel, hasLevels } from "/reasoning-effort.js";
import { createSearchSelect } from "/search-select.js";
import { launchChoices, withLaunch } from "/swarm.js";
import { tileMark, trainedLine } from "/training-mark.js";
import { trainedOf } from "/training-mark-rule.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";

const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const EMPTY_AGENT = { name: "", description: "", toolDescription: "", models: [], prompts: [], tools: [] };

// A robot head with cut corners, extruded down and right like the provider racks, on a 64×64 grid.
const HEAD = "M10 14h36l4 4v36H14l-4-4Z";

/** Fill the view's item list with Add Agent and the saved agents. */
export function renderAgents(list, view) {
  let agents = [];
  let trainings = [];
  const folder = builtinFolder(list, "Agents", () => draw());

  const refresh = async () => {
    [agents, trainings] = await Promise.all([request("GET", "/api/agents").then((answer) => answer.agents), loadTrainings()]);
    draw();
  };

  function draw() {
    const add = iconItem({ label: "Add Agent", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openAgent({ ...EMPTY_AGENT }));
    const shown = folder.items(agents);
    const items = shown.map((agent) => {
      const li = iconItem({ label: agent.name, svg: agentSvg() });
      const button = li.firstChild;
      button.dataset.agent = agent.id;
      button.dataset.id = agent.id;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      button.append(dot);
      const trained = tileMark(trainedOf(trainings, { agentId: agent.id }));
      if (trained) button.append(trained);
      const missing = missingParts(agent);
      button.dataset.ready = String(!missing.length);
      button.title = [missing.length ? `Incomplete: no ${missing.join(", no ")}` : "Ready", summary(agent)].join(" · ");
      onOpen(button, () => openAgent(agent));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({
          host: desktop(),
          at: { x: event.clientX, y: event.clientY },
          items: [
            { label: "Duplicate", action: () => duplicate(agent) },
            ...(agent.builtin ? [] : [{ label: "Delete", action: () => remove(agent) }]),
          ],
        });
      });
      if (!agent.builtin) makeReorderable(button, li, "[data-agent]", (ids) => saveOrder(ids));
      return li;
    });
    list.replaceChildren(...folder.head(add, agents), ...items);
  }

  async function remove(agent) {
    await request("DELETE", `/api/agents/${agent.id}`);
    refresh();
  }

  async function duplicate(agent) {
    const { id, ...fields } = agent;
    await request("POST", "/api/agents", { ...fields, name: `${agent.name} copy`.slice(0, 80), copyOf: id });
    refresh();
  }

  async function saveOrder(ids) {
    agents = (await request("PUT", "/api/agents/order", { ids })).agents;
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
            agents = [...agents].sort((a, b) => byName(a.name, b.name));
            draw();
            saveOrder(agents.map((agent) => agent.id));
          },
        },
      ],
    });
  };

  document.addEventListener("agents-changed", refresh);
  document.addEventListener("trainings-changed", refresh);
  // Agents changed elsewhere (another tab, the file itself) show when the page comes back to the front.
  const refreshWhenShown = () => {
    if (document.visibilityState === "visible") refresh().catch(() => {});
  };
  document.addEventListener("visibilitychange", refreshWhenShown);
  window.addEventListener("focus", refreshWhenShown);
  refresh().catch((error) => console.warn("LittleWhale: could not load the agents.", error));
  return () => {
    document.removeEventListener("agents-changed", refresh);
    document.removeEventListener("trainings-changed", refresh);
    document.removeEventListener("visibilitychange", refreshWhenShown);
    window.removeEventListener("focus", refreshWhenShown);
    view.oncontextmenu = null;
    folder.stop();
  };
}

/** Every training, as GET /api/trainings lists them; none when they cannot be read, so the agents still show. */
async function loadTrainings() {
  try {
    return (await request("GET", "/api/trainings")).trainings;
  } catch (error) {
    console.warn("LittleWhale: could not load the trainings.", error);
    return [];
  }
}

function summary(agent) {
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return [count(agent.models.length, "model"), count(agent.prompts.length, "prompt"), count(agent.tools.length, "tool")].join(" · ");
}

let newAgents = 0; // numbers the windows of agents not yet saved, so several can be open

/** Open an agent's form in its own window; a new agent has no id until it is saved. */
function openAgent(agent) {
  const id = agent.id ? `agent-${agent.id}` : `agent-new-${++newAgents}`;
  const win = openWindow({ id, title: agent.id ? agent.name : "New Agent", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  // Tall enough for the form, within the desktop.
  win.style.height = `${Math.min(720, desktop().clientHeight - win.offsetTop - 24)}px`;
  showForm(win, agent);
}

function showForm(win, agent) {
  const body = win.querySelector(".window-body");
  body.classList.add("provider-form-body");
  const form = document.createElement("form");
  form.className = "provider-form agent-form";
  form.innerHTML = `
    <div class="provider-form-head"></div>
    <label><span>Name</span><input name="name" autocomplete="off" maxlength="80" placeholder="New Agent"></label>
    <label><span>Description</span><textarea name="description" rows="2" maxlength="500" placeholder="What this agent is for"></textarea></label>
    <label><span>Description for agents</span><textarea name="toolDescription" rows="2" maxlength="1000" placeholder="What other agents read when they choose which agent to launch: what it does and when to use it"></textarea>
      <span class="provider-form-note">Shown to the agents of a swarm in the tool that launches subagents. Left empty, they read the description above.</span></label>
    <fieldset class="agent-field" data-field="models">
      <legend>Models</legend>
      <p class="provider-form-note">The first model answers; the others take over, in order, when it fails. Under each model, its reasoning effort; (default) marks the model's own level.</p>
    </fieldset>
    <fieldset class="agent-field" data-field="prompts">
      <legend>Prompts</legend>
      <p class="provider-form-note">Joined in order into the system prompt: the library prompts, then your own texts.</p>
      <ol class="agent-own-texts"></ol>
      <button type="button" class="form-button agent-add-text">Add Text of Your Own</button>
      <details class="agent-prompt-preview" hidden><summary>Show the system prompt</summary><pre></pre></details>
    </fieldset>
    <fieldset class="agent-field" data-field="tools">
      <legend>Tools</legend>
      <p class="provider-form-note">Optional: without tools the agent answers in plain text, which ends its turn.</p>
    </fieldset>
    <fieldset class="agent-field" data-field="launches">
      <legend>Agents it may launch</legend>
      <ul class="swarm-launchable"></ul>
      <p class="provider-form-note"></p>
    </fieldset>
    <div class="provider-form-buttons">
      <button type="button" class="form-button" data-action="delete">Delete</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </div>`;
  form.querySelector(".provider-form-head").innerHTML = agentSvg();
  form.elements.name.value = agent.id ? agent.name : "";
  // What the agent is trained for, under its name, once the trainings are read.
  if (agent.id) {
    loadTrainings().then((trainings) => {
      const line = trainedLine(trainedOf(trainings, { agentId: agent.id }));
      if (!line) return;
      // A predefined agent's form is inert, so its line stands above the form, where its links can be clicked.
      if (form.inert) form.before(line);
      else form.elements.name.closest("label").after(line);
    });
  }
  form.elements.description.value = agent.description;
  form.elements.toolDescription.value = agent.toolDescription ?? "";

  // Each model's effort, by model option id: a level, or null for the model's own default.
  const efforts = new Map(agent.models.map((model) => [`${model.providerId}\n${model.modelId}`, model.effort ?? null]));
  let effortCaps = new Map(); // model option id → what that model supports, once the models have loaded
  let modelsLoad = null;
  let modelsLoaded = false;
  // The models load once, for the selector and for the effort each one supports.
  function loadModelsOnce() {
    modelsLoad ??= loadModels().then((options) => {
      effortCaps = new Map(options.map((option) => [option.id, option.value.effortCaps]));
      modelsLoaded = true;
      setTimeout(() => models.redraw());
      return options;
    });
    return modelsLoad;
  }

  // A model's reasoning effort, under its chip, as Unsloth Studio's menu offers it: the levels it supports.
  function effortBar(option) {
    const caps = effortCaps.get(option.id);
    const modelId = option.value.modelId;
    const current = efforts.get(option.id) ?? null;
    if (!caps || !caps.supportsReasoning) {
      const note = document.createElement("p");
      note.className = "agent-effort-note";
      if (!caps) note.textContent = !modelsLoaded ? "Effort: …" : current === null ? "Effort: provider offline" : `Effort: ${effortLabel(current, modelId)} (provider offline)`;
      else note.textContent = "No reasoning";
      return note;
    }
    // The model's own level is marked (default); choosing it stores null, so the agent follows the model's default.
    const choices = hasLevels(caps)
      ? effortChoices(caps, modelId)
      : [{ value: "on", label: "On" }, ...(caps.supportsOff ? [{ value: "none", label: "Off" }] : [])];
    const own = hasLevels(caps) ? defaultLevel(caps) : "on";
    if (current !== null && !choices.some((choice) => choice.value === current)) choices.push({ value: current, label: effortLabel(current, modelId) });
    const selected = current ?? own;
    for (const choice of choices) if (choice.value === own) choice.label += " (default)";
    const bar = document.createElement("div");
    bar.className = "segmented agent-effort";
    bar.setAttribute("role", "radiogroup");
    bar.setAttribute("aria-label", `Reasoning effort of ${option.label}`);
    for (const choice of choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "segment";
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", String(choice.value === selected));
      button.textContent = choice.label;
      button.addEventListener("click", () => {
        efforts.set(option.id, choice.value === own ? null : choice.value);
        models.redraw();
      });
      bar.append(button);
    }
    return bar;
  }

  const models = createSearchSelect({
    placeholder: "Search models by name, vendor, or provider",
    multiple: true,
    ordered: true,
    selected: agent.models.map(modelOption),
    load: loadModelsOnce,
    below: effortBar,
    emptyText: "No model is available. Add an online provider in Providers.",
  });
  form.querySelector('[data-field="models"] legend').after(models.element);

  const libraryPrompts = agent.prompts.filter((prompt) => prompt.path);
  const promptPicker = createSearchSelect({
    placeholder: "Search prompts by name, kind, or folder",
    multiple: true,
    ordered: true,
    selected: libraryPrompts.map((prompt) => promptOption({ path: prompt.path, label: prompt.path.split("/").at(-1).replace(/\.md$/, ""), folder: [] }, prompt.section)),
    load: loadPrompts,
    onChange: () => refreshPreview(),
  });
  form.querySelector('[data-field="prompts"] .provider-form-note').after(promptPicker.element);

  const tools = createSearchSelect({
    placeholder: "Search tools by name, id, project, or category",
    multiple: true,
    selected: agent.tools.map((path) => toolOption({ path, label: path.split("/").at(-1).replace(/\.json$/, ""), folder: [] })),
    load: loadTools,
  });
  form.querySelector('[data-field="tools"] legend').after(tools.element);
  if (agent.toolChanges?.length) tools.element.after(toolChangesNote(agent.toolChanges));

  // The agents it may launch: null for any, or the ids of those ticked. Its swarms say which can be launched at all.
  let launches = agent.launches ?? null;
  const launchField = form.querySelector('[data-field="launches"]');
  function drawLaunches(offered, names) {
    launchField.querySelector(".provider-form-note").textContent = offered.length
      ? "The agents its swarms let be launched. All ticked: it may launch any of them, and any added to the swarm later. None ticked: it launches nobody."
      : "It is in no swarm that lets its agents launch subagents. Once it is, the agents it may launch are ticked here.";
    launchField.querySelector("ul").replaceChildren(
      ...offered.map((id) => {
        const li = document.createElement("li");
        li.innerHTML = `<label class="swarm-check"><input type="checkbox"><span></span></label>`;
        li.querySelector("span").textContent = names.get(id);
        const box = li.querySelector("input");
        box.dataset.launch = id;
        box.checked = !launches || launches.includes(id);
        box.addEventListener("change", () => (launches = withLaunch(launches, offered, id, box.checked)));
        return li;
      }),
    );
  }
  Promise.all([request("GET", "/api/agents"), request("GET", "/api/swarms")])
    .then(([{ agents }, { swarms }]) => {
      const names = new Map(agents.map((each) => [each.id, each.name]));
      drawLaunches(agent.id ? launchChoices(agent.id, swarms).filter((id) => names.has(id)) : [], names);
    })
    .catch((error) => console.warn("LittleWhale: could not load the agents it may launch.", error));

  // Texts of the agent's own, each in its own box with a Remove button.
  const ownTexts = form.querySelector(".agent-own-texts");
  const addOwnText = (value = "") => {
    const item = document.createElement("li");
    item.innerHTML = `<textarea rows="6" spellcheck="false" maxlength="200000" placeholder="You are…"></textarea>
      <button type="button" class="chip-button agent-remove-text" aria-label="Remove this text" title="Remove this text">×</button>`;
    const box = item.querySelector("textarea");
    box.value = value;
    box.addEventListener("input", () => refreshPreview());
    item.querySelector("button").addEventListener("click", () => {
      item.remove();
      refreshPreview();
    });
    ownTexts.append(item);
    return box;
  };
  for (const prompt of agent.prompts) if (prompt.text !== undefined) addOwnText(prompt.text);
  form.querySelector(".agent-add-text").addEventListener("click", () => addOwnText().focus());

  // The whole system prompt, read-only, as the agent would send it; library prompts load when it is opened.
  const previewBox = form.querySelector(".agent-prompt-preview");
  const promptTexts = new Map();
  let previewRun = 0;
  async function refreshPreview() {
    const prompts = fields().prompts;
    previewBox.hidden = !prompts.length;
    if (!prompts.length || !previewBox.open) return;
    const run = ++previewRun;
    const pre = previewBox.querySelector("pre");
    if (prompts.some((prompt) => prompt.path && !promptTexts.has(prompt.path))) pre.textContent = "Loading…";
    const texts = await Promise.all(
      prompts.map(async (prompt) => {
        if (prompt.text !== undefined) return prompt.text;
        if (!promptTexts.has(prompt.path)) {
          const loaded = request("GET", `/api/prompts?file=${encodeURIComponent(prompt.path)}`)
            .then((answer) => answer.text)
            .catch(() => `[${prompt.path} is no longer in the library.]`);
          promptTexts.set(prompt.path, loaded);
        }
        return promptText(prompt, await promptTexts.get(prompt.path));
      }),
    );
    if (run === previewRun) pre.textContent = texts.join("\n\n");
  }
  previewBox.addEventListener("toggle", () => refreshPreview());

  body.append(form);
  form.elements.name.focus();

  function fields() {
    return {
      name: form.elements.name.value,
      description: form.elements.description.value,
      toolDescription: form.elements.toolDescription.value,
      models: models.value.map(({ id, value: { effortCaps, ...model } }) => ({ ...model, effort: efforts.get(id) ?? null })),
      prompts: [
        ...promptPicker.value.map((option) => option.value),
        ...[...ownTexts.querySelectorAll("textarea")].map((box) => ({ text: box.value })).filter((prompt) => prompt.text.trim()),
      ],
      tools: tools.value.map((option) => option.id),
      launches,
    };
  }
  refreshPreview();
  const initial = JSON.stringify(fields());

  const save = async () => {
    const current = fields();
    // A form closed as it opened saves nothing, so an old copy of an agent never overwrites a newer one.
    // Tool changes the server made are saved, so the form says them only once.
    if (JSON.stringify(current) === initial && !agent.toolChanges?.length) return;
    if (agent.id) await request("PUT", `/api/agents/${agent.id}`, current);
    else await request("POST", "/api/agents", current);
    document.dispatchEvent(new Event("agents-changed"));
  };
  setWindowCloseHandler(win, () => save().catch((error) => console.warn("LittleWhale: could not save the agent.", error)));
  if (agent.builtin) {
    lockBuiltin(win, form, { item: agent, noun: "agent", url: "/api/agents", changed: "agents-changed" });
    return;
  }
  form.elements.name.addEventListener("input", () => setWindowTitle(win, form.elements.name.value.trim() || "New Agent"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    closeWindow(win.dataset.windowId);
  });
  form.querySelector('[data-action="delete"]').addEventListener("click", async () => {
    setWindowCloseHandler(win, null);
    closeWindow(win.dataset.windowId);
    if (!agent.id) return;
    try {
      await request("DELETE", `/api/agents/${agent.id}`);
    } catch (error) {
      console.warn("LittleWhale: could not delete the agent.", error);
    }
    document.dispatchEvent(new Event("agents-changed"));
  });
}

/** Every model an online provider serves, once per provider that serves it, grouped by vendor. */
export async function loadModels() {
  const answer = await request("GET", "/api/models");
  return answer.vendors.flatMap(({ vendor, models }) =>
    models.flatMap((model) =>
      model.providers.map((provider) =>
        modelOption({ providerId: provider.id, providerName: provider.name, modelId: provider.modelId, name: model.name, vendor, description: model.description, effortCaps: provider.effort }),
      ),
    ),
  );
}

/** A model as the model selectors list it; its `value` is the model entry an agent keeps, with what effort it takes. */
export function modelOption(model) {
  return {
    id: `${model.providerId}\n${model.modelId}`,
    label: model.name,
    detail: [model.providerName, model.modelId].filter(Boolean).join(" · "),
    group: model.vendor || "Other",
    keywords: model.vendor,
    title: model.description ?? undefined,
    value: { providerId: model.providerId, modelId: model.modelId, name: model.name, vendor: model.vendor, providerName: model.providerName, effortCaps: model.effortCaps },
  };
}

// System prompts first, then the prompts agents are given, then the rest.
const PROMPT_GROUPS = [
  { kinds: ["system"], label: "System prompts" },
  { kinds: ["agent"], label: "Agent prompts" },
  { kinds: ["system-section"], label: "System prompt sections" },
];
const promptGroup = (kind) => PROMPT_GROUPS.findIndex((group) => group.kinds.includes(kind));

/** Every prompt of the library, system prompts first. */
async function loadPrompts() {
  const { entries } = await request("GET", "/api/prompts?all");
  const rank = (entry) => {
    const index = promptGroup(entry.kind);
    return index === -1 ? PROMPT_GROUPS.length : index;
  };
  return entries
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => rank(a.entry) - rank(b.entry) || a.i - b.i)
    .map(({ entry }) => promptOption(entry));
}

/** A library prompt as the selector offers it; with `section`, only that section of it. */
function promptOption(entry, section) {
  const group = PROMPT_GROUPS[promptGroup(entry.kind)]?.label ?? "Other prompts";
  const value = section === undefined ? { path: entry.path } : { path: entry.path, section };
  return {
    id: promptKey(value),
    value,
    label: section === undefined ? entry.label : `${entry.label} › ${section}`,
    detail: [entry.kind, entry.folder.slice(1).join(" › ")].filter(Boolean).join(" · ") || entry.path,
    group: entry.kind === undefined ? undefined : group,
    keywords: entry.path,
  };
}

/** What became of the agent's tools that the library no longer keeps: one line per tool. */
function toolChangesNote(changes) {
  const note = document.createElement("div");
  note.className = "agent-tool-changes";
  note.setAttribute("role", "note");
  const title = document.createElement("p");
  title.textContent = "The tool library now keeps one tool per job, so this agent's tools changed:";
  const list = document.createElement("ul");
  const name = (path) => path.split("/").at(-1).replace(/\.json$/, "").replaceAll("-", "_");
  for (const change of changes) {
    const item = document.createElement("li");
    const id = change.id ?? name(change.path);
    item.textContent =
      change.decision === "merged"
        ? `${id} was replaced by ${change.into.map(name).join(", ")}, which ${change.into.length > 1 ? "do" : "does"} its job${change.note ? ` (${change.note})` : ""}.`
        : `${id} was dropped: ${change.reason}.`;
    item.title = change.path;
    list.append(item);
  }
  note.append(title, list);
  return note;
}

/** Every tool of the library, grouped by project and category. */
async function loadTools() {
  const { entries } = await request("GET", "/api/tools?all");
  return entries.map(toolOption);
}

function toolOption(entry) {
  return {
    id: entry.path,
    label: entry.label,
    detail: entry.id ?? entry.path,
    group: entry.folder.length ? entry.folder.slice(1).join(" › ") : undefined,
    keywords: `${entry.summary ?? ""} ${entry.path}`,
    title: entry.summary ?? undefined,
  };
}

/** An agent's icon: an extruded robot head with an antenna, two eyes, and a mouth. */
export function agentSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <path d="${HEAD}" transform="translate(5 5)" fill="#3B21A0" stroke="#7A63D0"/>
    <path d="M46 14l5 5M50 54l5 5M14 54l5 5" stroke="#7A63D0"/>
    <path d="M30 14V7" stroke="#F0ECFC" stroke-width="2"/>
    <circle cx="30" cy="5.5" r="2.5" fill="#BDAAF1" stroke="#F0ECFC"/>
    <path d="${HEAD}" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <rect class="agent-eye" x="18" y="25" width="7" height="7" fill="#3B21A0" stroke="none"/>
    <rect class="agent-eye" x="35" y="25" width="7" height="7" fill="#3B21A0" stroke="none"/>
    <rect x="21" y="40" width="18" height="4" fill="#3B21A0" stroke="none"/></svg>`;
}
