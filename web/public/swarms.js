// The Swarms view of My Little Whale: Add Swarm first, then every saved swarm as an icon, like the Agents view. A
// swarm is one or more agents and what they may do together (swarm.js): which of them run when the swarm starts,
// whether each may switch its own model and reasoning effort, whether they launch subagents and how many, whether
// they message each other, and which of the swarm's memories each may read or write. Confirm or the close button
// saves; when the swarm asks tools of an agent that lacks them, a dialog offers to add them to the agents.
import { request } from "/api.js";
import { builtinFolder, lockBuiltin } from "/builtin-items.js";
import { iconItem, makeReorderable, onOpen } from "/finder-items.js";
import { openMenu } from "/menu.js";
import { DEFS, plusSvg } from "/providers.js";
import { effortChoices, hasLevels } from "/reasoning-effort.js";
import { createSearchSelect } from "/search-select.js";
import { ACCESS_LABELS, FULL_MEMORY, LIMITS, MEMORY_TYPES, canSetEffort, canSwitchModel, missingTools, normalizeSwarm } from "/swarm.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";

const desktop = () => document.getElementById("desktop");
const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Fill the view's item list with Add Swarm and the saved swarms. */
export function renderSwarms(list, view) {
  let swarms = [];
  const folder = builtinFolder(list, "Swarms", () => draw());

  const refresh = async () => {
    swarms = (await request("GET", "/api/swarms")).swarms;
    draw();
  };

  function draw() {
    const add = iconItem({ label: "Add Swarm", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openSwarm(normalizeSwarm({})));
    const builtins = swarms.filter((swarm) => swarm.builtin);
    const shown = folder.open ? builtins : swarms.filter((swarm) => !swarm.builtin);
    const items = shown.map((swarm) => {
      const li = iconItem({ label: swarm.name, svg: swarmSvg() });
      const button = li.firstChild;
      button.dataset.swarm = swarm.id;
      button.dataset.id = swarm.id;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      button.append(dot);
      button.dataset.ready = String(swarm.agents.length > 0);
      button.title = [swarm.agents.length ? "Ready" : "Incomplete: no agent", summary(swarm)].join(" · ");
      onOpen(button, () => openSwarm(swarm));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({
          host: desktop(),
          at: { x: event.clientX, y: event.clientY },
          items: [
            { label: "Duplicate", action: () => duplicate(swarm) },
            ...(swarm.builtin ? [] : [{ label: "Delete", action: () => remove(swarm) }]),
          ],
        });
      });
      if (!swarm.builtin) makeReorderable(button, li, "[data-swarm]", (ids) => saveOrder(ids));
      return li;
    });
    list.replaceChildren(...folder.head(add, builtins.length), ...items);
  }

  async function remove(swarm) {
    await request("DELETE", `/api/swarms/${swarm.id}`);
    refresh();
  }

  async function duplicate(swarm) {
    const { id, ...fields } = swarm;
    await request("POST", "/api/swarms", { ...fields, name: `${swarm.name} copy`.slice(0, LIMITS.name) });
    refresh();
  }

  async function saveOrder(ids) {
    swarms = (await request("PUT", "/api/swarms/order", { ids })).swarms;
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
            swarms = [...swarms].sort((a, b) => byName(a.name, b.name));
            draw();
            saveOrder(swarms.map((swarm) => swarm.id));
          },
        },
      ],
    });
  };

  const refreshQuietly = () => refresh().catch(() => {});
  // A deleted agent leaves its swarms, so the swarms follow the agents too.
  document.addEventListener("swarms-changed", refreshQuietly);
  document.addEventListener("agents-changed", refreshQuietly);
  refresh().catch((error) => console.warn("LittleWhale: could not load the swarms.", error));
  return () => {
    document.removeEventListener("swarms-changed", refreshQuietly);
    document.removeEventListener("agents-changed", refreshQuietly);
    view.oncontextmenu = null;
    folder.stop();
  };
}

function summary(swarm) {
  return [
    count(swarm.agents.length, "agent"),
    swarm.subagents.enabled && `subagents: ${swarm.subagents.parallel} at a time, ${swarm.subagents.serial} in all`,
    swarm.messaging && "messages",
  ]
    .filter(Boolean)
    .join(" · ");
}

let newSwarms = 0; // numbers the windows of swarms not yet saved, so several can be open

/** Open a swarm's form in its own window; a new swarm has no id until it is saved. */
async function openSwarm(swarm) {
  const id = swarm.id ? `swarm-${swarm.id}` : `swarm-new-${++newSwarms}`;
  const win = openWindow({ id, title: swarm.id ? swarm.name : "New Swarm", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  win.style.height = `${Math.min(760, desktop().clientHeight - win.offsetTop - 24)}px`;
  win.style.width = `${Math.min(720, desktop().clientWidth - win.offsetLeft - 24)}px`;
  let agents = [];
  try {
    agents = (await request("GET", "/api/agents")).agents;
  } catch (error) {
    console.warn("LittleWhale: could not load the agents.", error);
  }
  delete body.dataset.loading;
  showForm(win, swarm, agents);
}

function showForm(win, swarm, agents) {
  const body = win.querySelector(".window-body");
  body.classList.add("provider-form-body");
  const form = document.createElement("form");
  form.className = "provider-form agent-form swarm-form";
  form.innerHTML = `
    <div class="provider-form-head"></div>
    <label><span>Name</span><input name="name" autocomplete="off" maxlength="${LIMITS.name}" placeholder="New Swarm"></label>
    <fieldset class="agent-field" data-field="agents">
      <legend>Agents</legend>
      <p class="provider-form-note">One agent is enough. Under each agent, whether it runs when the swarm starts; at least one does.</p>
    </fieldset>
    <fieldset class="agent-field" data-field="self">
      <legend>What each agent may change of itself</legend>
      <label class="swarm-check"><input type="checkbox" name="switchModel"><span>Let each agent switch its own model, among its own models</span></label>
      <p class="provider-form-note" data-note="switchModel" hidden>Off: no agent of this swarm has more than one model, so there is nothing to switch to.</p>
      <label class="swarm-check"><input type="checkbox" name="switchEffort"><span>Let each agent set its own reasoning effort</span></label>
      <p class="provider-form-note" data-note="switchEffort" hidden>Off: the models of this swarm's agents offer a single level.</p>
    </fieldset>
    <fieldset class="agent-field" data-field="subagents">
      <legend>Subagents</legend>
      <label class="swarm-check"><input type="checkbox" name="subagents"><span>Let agents launch subagents</span></label>
      <div class="swarm-sub" data-part="subagents">
        <p class="provider-form-note">The agents that can be launched, at least one. An agent stops the subagents it launched at any time.</p>
        <ul class="swarm-launchable"></ul>
        <label class="swarm-number"><input type="number" name="parallel" min="${LIMITS.parallel.min}" max="${LIMITS.parallel.max}" step="1"><span>subagents running at the same time</span></label>
        <label class="swarm-number"><input type="number" name="serial" min="${LIMITS.serial.min}" max="${LIMITS.serial.max}" step="1"><span>subagents launched in all, one after another; the harness refuses the next one</span></label>
        <label class="swarm-check"><input type="checkbox" name="stopOthers"><span>Let agents stop subagents of the swarm that they did not launch</span></label>
      </div>
    </fieldset>
    <fieldset class="agent-field" data-field="messaging">
      <legend>Messages</legend>
      <label class="swarm-check"><input type="checkbox" name="messaging"><span>Let agents send messages to each other</span></label>
    </fieldset>
    <fieldset class="agent-field" data-field="memory">
      <legend>Memory</legend>
      <p class="provider-form-note">What each agent may do with each of the swarm's memories. Every agent can list the swarm's agents, running or not.</p>
      <div class="swarm-memory"></div>
    </fieldset>
    <div class="provider-form-buttons">
      <button type="button" class="form-button" data-action="delete">Delete</button>
      <button type="submit" class="form-button primary">Confirm</button>
    </div>`;
  form.querySelector(".provider-form-head").innerHTML = swarmSvg();
  const el = form.elements;
  el.name.value = swarm.id ? swarm.name : "";
  // What the user wants of the two options that can be impossible; while one is, its tick shows off and cannot be set.
  const wanted = { switchModel: swarm.switchModel, switchEffort: swarm.switchEffort };
  for (const name of Object.keys(wanted)) {
    el[name].addEventListener("change", () => {
      wanted[name] = el[name].checked;
    });
  }
  el.subagents.checked = swarm.subagents.enabled;
  el.parallel.value = swarm.subagents.parallel;
  el.serial.value = swarm.subagents.serial;
  el.stopOthers.checked = swarm.subagents.stopOthers;
  el.messaging.checked = swarm.messaging;

  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  // What the form holds for each agent, kept while an agent is removed and added again.
  const starts = new Map(swarm.agents.map((member) => [member.agentId, member.startOnLaunch]));
  const memory = new Map(swarm.agents.map((member) => [member.agentId, { ...member.memory }]));
  let launchable = new Set(swarm.subagents.agentIds);
  let effortLevels = null; // model option id → how many effort levels it offers, once the models have loaded

  const agentOption = (agent) => ({
    id: agent.id,
    label: agent.name,
    detail: [count(agent.models.length, "model"), count(agent.tools.length, "tool")].join(" · "),
    keywords: `${agent.description} ${agent.toolDescription ?? ""}`,
    title: agent.toolDescription || agent.description || undefined,
  });

  // The selector draws its chips as it is created, before `members` exists: the saved agents stand in until then.
  let members = null;
  const memberIds = () => (members ? members.value.map((option) => option.id) : swarm.agents.map((member) => member.agentId).filter((id) => byId.has(id)));
  members = createSearchSelect({
    placeholder: "Search agents by name or description",
    multiple: true,
    ordered: true,
    selected: swarm.agents.filter((member) => byId.has(member.agentId)).map((member) => agentOption(byId.get(member.agentId))),
    load: async () => agents.map(agentOption),
    below: startBox,
    onChange: () => sync(),
    emptyText: "There is no agent yet. Add one in Agents.",
  });
  form.querySelector('[data-field="agents"] legend').after(members.element);

  /** Under an agent's chip: whether it runs when the swarm starts. The only agent always does. */
  function startBox(option) {
    const ids = memberIds();
    const label = document.createElement("label");
    label.className = "swarm-check swarm-start";
    label.innerHTML = `<input type="checkbox"><span>Run when the swarm starts</span>`;
    const box = label.querySelector("input");
    box.checked = starts.get(option.id) === true;
    box.disabled = ids.length === 1;
    box.setAttribute("aria-label", `Run ${option.label} when the swarm starts`);
    box.addEventListener("change", () => {
      // At least one agent starts with the swarm: the last one ticked stays ticked.
      if (!box.checked && !ids.some((id) => id !== option.id && starts.get(id))) {
        box.checked = true;
        return;
      }
      starts.set(option.id, box.checked);
    });
    return label;
  }

  /** Apply the swarm's rules to what the form holds, and draw the parts that follow the agents. */
  function sync() {
    const ids = memberIds();
    if (ids.length && !ids.some((id) => starts.get(id))) starts.set(ids[0], true);
    if (ids.length === 1) starts.set(ids[0], true);
    launchable = new Set([...launchable].filter((id) => ids.includes(id)));
    if (!launchable.size && ids.length) launchable.add(ids[0]);
    for (const id of ids) if (!memory.has(id)) memory.set(id, { ...FULL_MEMORY });
    members.redraw();

    const current = normalizeSwarm({ agents: ids.map((agentId) => ({ agentId })) });
    toggle("switchModel", canSwitchModel(current, agents));
    toggle("switchEffort", canSetEffort(levelCounts(ids)));
    const sub = el.subagents.checked;
    form.querySelector('[data-part="subagents"]').classList.toggle("swarm-off", !sub);
    for (const name of ["parallel", "serial", "stopOthers"]) el[name].disabled = !sub;
    drawLaunchable(ids, sub);
    drawMemory(ids);
  }

  function toggle(name, possible) {
    el[name].disabled = !possible;
    el[name].checked = possible && wanted[name];
    form.querySelector(`[data-note="${name}"]`).hidden = possible;
  }

  /** How many effort levels each model of these agents offers; null where it is not known. */
  function levelCounts(ids) {
    return ids.flatMap((id) => (byId.get(id)?.models ?? []).map((model) => effortLevels?.get(`${model.providerId}\n${model.modelId}`) ?? null));
  }

  /** The agents whose models offer more than one effort level, once the models have loaded. */
  function effortAgents(ids) {
    if (!effortLevels) return undefined;
    return new Set(ids.filter((id) => canSetEffort(levelCounts([id]))));
  }

  function drawLaunchable(ids, enabled) {
    const list = form.querySelector(".swarm-launchable");
    list.replaceChildren(
      ...ids.map((id) => {
        const li = document.createElement("li");
        li.innerHTML = `<label class="swarm-check"><input type="checkbox"><span></span></label>`;
        const box = li.querySelector("input");
        li.querySelector("span").textContent = byId.get(id)?.name ?? id;
        box.checked = launchable.has(id);
        box.disabled = !enabled;
        box.dataset.launch = id;
        box.addEventListener("change", () => {
          if (!box.checked && launchable.size === 1) {
            box.checked = true;
            return;
          }
          if (box.checked) launchable.add(id);
          else launchable.delete(id);
        });
        return li;
      }),
    );
    if (!ids.length) list.innerHTML = `<li class="provider-form-note">Add an agent to the swarm first.</li>`;
  }

  function drawMemory(ids) {
    const host = form.querySelector(".swarm-memory");
    if (!ids.length) {
      host.innerHTML = `<p class="provider-form-note">Add an agent to the swarm first.</p>`;
      return;
    }
    const table = document.createElement("table");
    table.innerHTML = `<thead><tr><th scope="col">Agent</th>${MEMORY_TYPES.map((type) => `<th scope="col">${type.label}</th>`).join("")}</tr></thead><tbody></tbody>`;
    for (const id of ids) {
      const row = document.createElement("tr");
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = byId.get(id)?.name ?? id;
      row.append(name);
      for (const type of MEMORY_TYPES) {
        const cell = document.createElement("td");
        const select = document.createElement("select");
        select.setAttribute("aria-label", `${type.label} access of ${name.textContent}`);
        select.dataset.agent = id;
        select.dataset.memory = type.id;
        for (const access of ["none", ...type.access]) select.add(new Option(ACCESS_LABELS[access], access));
        select.value = memory.get(id)[type.id];
        select.dataset.access = select.value;
        select.addEventListener("change", () => {
          memory.get(id)[type.id] = select.value;
          select.dataset.access = select.value;
        });
        cell.append(select);
        row.append(cell);
      }
      table.querySelector("tbody").append(row);
    }
    host.replaceChildren(table);
  }

  el.subagents.addEventListener("change", sync);
  body.append(form);
  sync();
  el.name.focus();

  // The models say how many effort levels each one offers; until they load, the effort option stays on.
  request("GET", "/api/models")
    .then((answer) => {
      effortLevels = new Map();
      for (const { models } of answer.vendors) {
        for (const model of models) {
          for (const provider of model.providers) {
            const caps = provider.effort;
            const levels = !caps?.supportsReasoning ? 0 : hasLevels(caps) ? effortChoices(caps, provider.modelId).length : caps.supportsOff ? 2 : 1;
            effortLevels.set(`${provider.id}\n${provider.modelId}`, levels);
          }
        }
      }
      if (form.isConnected) sync();
    })
    .catch(() => {});

  function fields() {
    const ids = memberIds();
    const number = (input, { min, max, default: fallback }) => {
      const n = Math.round(Number(input.value));
      return Number.isFinite(n) && input.value !== "" ? Math.min(max, Math.max(min, n)) : fallback;
    };
    return normalizeSwarm({
      name: el.name.value,
      agents: ids.map((agentId) => ({ agentId, startOnLaunch: starts.get(agentId) === true, memory: memory.get(agentId) })),
      switchModel: wanted.switchModel,
      switchEffort: wanted.switchEffort,
      subagents: {
        enabled: el.subagents.checked,
        agentIds: ids.filter((id) => launchable.has(id)),
        parallel: number(el.parallel, LIMITS.parallel),
        serial: number(el.serial, LIMITS.serial),
        stopOthers: el.stopOthers.checked,
      },
      messaging: el.messaging.checked,
    });
  }
  const initial = JSON.stringify(fields());

  let confirmed = false; // Confirm, not the close button, closed the form
  const save = async () => {
    const current = fields();
    // A form closed as it opened saves nothing, so an old copy of a swarm never overwrites a newer one.
    const changed = JSON.stringify(current) !== initial;
    if (changed) {
      if (swarm.id) await request("PUT", `/api/swarms/${swarm.id}`, current);
      else await request("POST", "/api/swarms", current);
      document.dispatchEvent(new Event("swarms-changed"));
    }
    // Confirm on a saved swarm asks about missing tools even when nothing changed: its agents may have.
    if (changed || (confirmed && swarm.id)) await offerMissingTools(current, effortAgents(memberIds()));
  };
  setWindowCloseHandler(win, () => save().catch((error) => console.warn("LittleWhale: could not save the swarm.", error)));
  if (swarm.builtin) {
    lockBuiltin(win, form, { item: swarm, noun: "swarm", url: "/api/swarms", changed: "swarms-changed" });
    return;
  }
  el.name.addEventListener("input", () => setWindowTitle(win, el.name.value.trim() || "New Swarm"));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    confirmed = true;
    closeWindow(win.dataset.windowId);
  });
  form.querySelector('[data-action="delete"]').addEventListener("click", async () => {
    setWindowCloseHandler(win, null);
    closeWindow(win.dataset.windowId);
    if (!swarm.id) return;
    try {
      await request("DELETE", `/api/swarms/${swarm.id}`);
    } catch (error) {
      console.warn("LittleWhale: could not delete the swarm.", error);
    }
    document.dispatchEvent(new Event("swarms-changed"));
  });
}

/**
 * When the swarm asks tools of agents that lack them, ask whether to add them, and add them on a yes. The agents
 * are read again first, so tools added meanwhile are not asked for.
 */
async function offerMissingTools(swarm, effortAgents) {
  const agents = (await request("GET", "/api/agents")).agents;
  const lacking = missingTools(swarm, agents, { effortAgents });
  if (!lacking.length) return;
  const toolName = (path) => path.split("/").at(-1).replace(/\.json$/, "").replaceAll("-", "_");
  const accepted = await confirmDialog({
    title: "Add the tools this swarm needs?",
    text: `${swarm.name} lets its agents do things they have no tool for yet. Without these tools, an agent cannot use what the swarm allows.`,
    items: lacking.map(({ name, tools }) => ({ label: name, detail: tools.map(toolName).join(", ") })),
    confirm: "Add Tools",
    cancel: "Not Now",
  });
  if (!accepted) return;
  for (const { agentId, tools } of lacking) {
    const { id, ...agent } = agents.find((item) => item.id === agentId);
    await request("PUT", `/api/agents/${id}`, { ...agent, tools: [...agent.tools, ...tools] });
  }
  document.dispatchEvent(new Event("agents-changed"));
}

/** Ask a yes-or-no question in a dialog over the desktop; resolves to whether the answer was yes. */
function confirmDialog({ title, text, items, confirm, cancel }) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "lw-dialog";
    dialog.innerHTML = `
      <form method="dialog">
        <h3></h3>
        <p></p>
        <dl></dl>
        <div class="provider-form-buttons">
          <button class="form-button" value="cancel"></button>
          <button class="form-button primary" value="confirm"></button>
        </div>
      </form>`;
    dialog.querySelector("h3").textContent = title;
    dialog.querySelector("p").textContent = text;
    for (const { label, detail } of items) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = detail;
      dialog.querySelector("dl").append(dt, dd);
    }
    dialog.querySelector('[value="cancel"]').textContent = cancel;
    dialog.querySelector('[value="confirm"]').textContent = confirm;
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('[value="confirm"]').focus();
  });
}

/** A swarm's icon: three extruded heads, linked. */
export function swarmSvg() {
  const head = (x, y) => `
    <rect x="${x + 3}" y="${y + 3}" width="20" height="18" fill="#3B21A0" stroke="#7A63D0"/>
    <rect x="${x}" y="${y}" width="20" height="18" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <rect x="${x + 4}" y="${y + 6}" width="4" height="4" fill="#3B21A0" stroke="none"/>
    <rect x="${x + 12}" y="${y + 6}" width="4" height="4" fill="#3B21A0" stroke="none"/>`;
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <path d="M32 24 16 40M32 24l16 16M22 48h20" stroke="#BDAAF1" stroke-width="2" fill="none"/>
    ${head(22, 5)}${head(4, 37)}${head(38, 37)}</svg>`;
}
