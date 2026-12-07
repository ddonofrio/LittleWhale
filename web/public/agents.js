// The Agents view of My Little Whale: Add Agent first, then every saved agent as an icon, like the Inference
// Providers view. An agent is one or more models, tried in order; a system prompt, from the prompt library or its
// own text; and any number of tools from the tool library. Add Agent and a saved agent open the agent's form, in
// its own window, where searchable selectors pick the models, the prompt, and the tools. Confirm or the close
// button saves; Delete removes the agent. A right click on an agent offers Duplicate and Delete, dragging reorders,
// and a right click on the empty view sorts the agents alphabetically. A dot on each icon is green when the agent
// has a model and a system prompt, and gray while it lacks one.
import { request } from "/api.js";
import { iconItem, makeReorderable, onOpen } from "/finder-items.js";
import { openMenu } from "/menu.js";
import { DEFS, plusSvg } from "/providers.js";
import { createSearchSelect } from "/search-select.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";

const desktop = () => document.getElementById("desktop");
const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const EMPTY_AGENT = { name: "", description: "", models: [], systemPrompt: null, tools: [], maxSteps: 50 };

// A robot head with cut corners, extruded down and right like the provider racks, on a 64×64 grid.
const HEAD = "M10 14h36l4 4v36H14l-4-4Z";

/** Fill the view's item list with Add Agent and the saved agents. */
export function renderAgents(list, view) {
  let agents = [];

  const refresh = async () => {
    agents = (await request("GET", "/api/agents")).agents;
    draw();
  };

  function draw() {
    const add = iconItem({ label: "Add Agent", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openAgent({ ...EMPTY_AGENT }));
    const items = agents.map((agent) => {
      const li = iconItem({ label: agent.name, svg: agentSvg() });
      const button = li.firstChild;
      button.dataset.agent = agent.id;
      button.dataset.id = agent.id;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      button.append(dot);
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
            { label: "Delete", action: () => remove(agent) },
          ],
        });
      });
      makeReorderable(button, li, "[data-agent]", (ids) => saveOrder(ids));
      return li;
    });
    list.replaceChildren(add, ...items);
  }

  async function remove(agent) {
    await request("DELETE", `/api/agents/${agent.id}`);
    refresh();
  }

  async function duplicate(agent) {
    const { id, ...fields } = agent;
    await request("POST", "/api/agents", { ...fields, name: `${agent.name} copy`.slice(0, 80) });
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
  refresh().catch((error) => console.warn("LittleWhale: could not load the agents.", error));
  return () => {
    document.removeEventListener("agents-changed", refresh);
    view.oncontextmenu = null;
  };
}

/** What an agent lacks to run: a model, a system prompt. */
function missingParts(agent) {
  return [!agent.models.length && "model", !agent.systemPrompt && "system prompt"].filter(Boolean);
}

function summary(agent) {
  const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${count(agent.models.length, "model")} · ${count(agent.tools.length, "tool")}`;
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
    <fieldset class="agent-field" data-field="models">
      <legend>Models</legend>
      <p class="provider-form-note">The first model answers; the others take over, in order, when it fails.</p>
    </fieldset>
    <fieldset class="agent-field" data-field="prompt">
      <legend>System prompt</legend>
      <div class="segmented" role="radiogroup" aria-label="System prompt source">
        <button type="button" class="segment" role="radio" data-source="library">From the library</button>
        <button type="button" class="segment" role="radio" data-source="text">Write your own</button>
      </div>
      <div class="agent-prompt-library"></div>
      <details class="agent-prompt-preview" hidden><summary>Show the prompt</summary><pre></pre></details>
      <textarea name="promptText" rows="10" spellcheck="false" placeholder="You are…" hidden></textarea>
    </fieldset>
    <fieldset class="agent-field" data-field="tools">
      <legend>Tools</legend>
      <p class="provider-form-note">Optional: without tools the agent answers in plain text, which ends its turn.</p>
    </fieldset>
    <label class="agent-steps"><span>Max steps</span><input name="maxSteps" type="number" min="1" max="1000" step="1" inputmode="numeric"></label>
    <p class="provider-form-note">How many model calls the agent may make for one request before it stops.</p>
    <div class="provider-form-buttons">
      <button type="button" class="form-button" data-action="delete">Delete</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </div>`;
  form.querySelector(".provider-form-head").innerHTML = agentSvg();
  form.elements.name.value = agent.id ? agent.name : "";
  form.elements.description.value = agent.description;
  form.elements.maxSteps.value = String(agent.maxSteps);
  form.elements.promptText.value = agent.systemPrompt?.text ?? "";

  const models = createSearchSelect({
    placeholder: "Search models by name, vendor, or provider",
    multiple: true,
    ordered: true,
    selected: agent.models.map(modelOption),
    load: loadModels,
    emptyText: "No model is available. Add an online provider in Providers.",
  });
  form.querySelector('[data-field="models"] legend').after(models.element);

  const promptPicker = createSearchSelect({
    placeholder: "Search prompts by name, kind, or folder",
    selected: agent.systemPrompt?.path ? [promptOption({ path: agent.systemPrompt.path, label: agent.systemPrompt.path.split("/").at(-1), folder: [] })] : [],
    load: loadPrompts,
    onChange: ([chosen]) => preview(chosen?.id),
  });
  form.querySelector(".agent-prompt-library").append(promptPicker.element);

  const tools = createSearchSelect({
    placeholder: "Search tools by name, id, project, or category",
    multiple: true,
    selected: agent.tools.map((path) => toolOption({ path, label: path.split("/").at(-1).replace(/\.json$/, ""), folder: [] })),
    load: loadTools,
  });
  form.querySelector('[data-field="tools"] legend').after(tools.element);

  // The library prompt's text, read-only, under the picker.
  const previewBox = form.querySelector(".agent-prompt-preview");
  async function preview(path) {
    previewBox.hidden = !path;
    previewBox.open = false;
    if (!path) return;
    const pre = previewBox.querySelector("pre");
    pre.textContent = "Loading…";
    try {
      const prompt = await request("GET", `/api/prompts?file=${encodeURIComponent(path)}`);
      pre.textContent = prompt.text;
    } catch {
      pre.textContent = "This prompt is no longer in the library.";
    }
  }
  if (agent.systemPrompt?.path) preview(agent.systemPrompt.path);

  // The system prompt comes from the library or is the agent's own text.
  let source = agent.systemPrompt?.text !== undefined ? "text" : "library";
  const segments = form.querySelectorAll("[data-source]");
  const showSource = () => {
    for (const segment of segments) segment.setAttribute("aria-checked", String(segment.dataset.source === source));
    form.querySelector(".agent-prompt-library").hidden = source !== "library";
    previewBox.hidden = source !== "library" || !promptPicker.value.length;
    form.elements.promptText.hidden = source !== "text";
  };
  for (const segment of segments) {
    segment.addEventListener("click", () => {
      source = segment.dataset.source;
      showSource();
    });
  }
  showSource();
  body.append(form);
  form.elements.name.focus();

  const fields = () => {
    const [prompt] = promptPicker.value;
    const text = form.elements.promptText.value;
    const steps = Number(form.elements.maxSteps.value);
    return {
      name: form.elements.name.value,
      description: form.elements.description.value,
      models: models.value.map((option) => option.value),
      systemPrompt: source === "library" ? (prompt ? { path: prompt.id } : null) : text.trim() ? { text } : null,
      tools: tools.value.map((option) => option.id),
      maxSteps: Number.isInteger(steps) && steps >= 1 && steps <= 1000 ? steps : agent.maxSteps,
    };
  };
  const initial = JSON.stringify(fields());

  const save = async () => {
    const current = fields();
    // A new agent left as it opened is not created.
    if (!agent.id && JSON.stringify(current) === initial) return;
    if (agent.id) await request("PUT", `/api/agents/${agent.id}`, current);
    else await request("POST", "/api/agents", current);
    document.dispatchEvent(new Event("agents-changed"));
  };
  setWindowCloseHandler(win, () => save().catch((error) => console.warn("LittleWhale: could not save the agent.", error)));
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
async function loadModels() {
  const answer = await request("GET", "/api/models");
  return answer.vendors.flatMap(({ vendor, models }) =>
    models.flatMap((model) =>
      model.providers.map((provider) =>
        modelOption({ providerId: provider.id, providerName: provider.name, modelId: provider.modelId, name: model.name, vendor, description: model.description }),
      ),
    ),
  );
}

function modelOption(model) {
  return {
    id: `${model.providerId}\n${model.modelId}`,
    label: model.name,
    detail: [model.providerName, model.modelId].filter(Boolean).join(" · "),
    group: model.vendor || "Other",
    keywords: model.vendor,
    title: model.description ?? undefined,
    value: { providerId: model.providerId, modelId: model.modelId, name: model.name, vendor: model.vendor, providerName: model.providerName },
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

function promptOption(entry) {
  const group = PROMPT_GROUPS[promptGroup(entry.kind)]?.label ?? "Other prompts";
  return {
    id: entry.path,
    label: entry.label,
    detail: [entry.kind, entry.folder.slice(1).join(" › ")].filter(Boolean).join(" · ") || entry.path,
    group: entry.kind === undefined ? undefined : group,
    keywords: entry.path,
  };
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
function agentSvg() {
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
