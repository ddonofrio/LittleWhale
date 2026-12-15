// A training's window (design 5.2), one per training (`training-<id>`, a new set-up's `training-new`), titled with
// its name: cards on the left, modelled on Unsloth's training screen, and the preview on the right, which does not
// scroll with them and ends in the one button. The cards: what is trained (workflow, agent, model to train), the
// three other models folded in one line, the problems with each one's side, the parameters (Simple, Advanced), and the
// configuration (Save, Duplicate, Reset to defaults). The button says what is missing until nothing is, then Train.
// Once Train is pressed the cards are read-only and the preview becomes the live panel: what runs now, the charts,
// the rounds newest first, and Stop (Continue once stopped); a finished training shows its frozen sheet there. A
// predefined set-up opens read-only but for its four models, and Train makes it the person's own. What every part
// says comes from training-display.js; this module draws it and calls the routes of web/trainings-api.mjs.
import { loadModels, modelOption } from "/agents.js";
import { chartSvg } from "/chart-svg.js";
import { confirmDialog } from "/dialog.js";
import { createSearchSelect } from "/search-select.js";
import {
  ANSWER_LIMIT, DEFAULTS, QUESTION_FIELDS, ROLE_LABELS, SIDES, SIDE_LABELS, buttonOf, chartOf, closingOf, costLine, failuresChartOf, lastModels, modelName, newSetup, noiseLine, placesOf, previewOf,
  problemsLine, referenceLines, roundViews, setupModel, sidesOf, stateLine, takenLines, unansweredLine, wantedOf, askedLine,
} from "/training-display.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";

const desktop = () => document.getElementById("desktop");
const POLL_MS = 3000;
const NEW_ID = "training-new";
const LIVE = ["training", "stopping", "stopped"];

/** Agent training's icon: two weights on a bar. */
export function trainingSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <path d="M18 32h28" stroke="#BDAAF1" stroke-width="5" stroke-linecap="round"/>
    <rect x="9" y="17" width="9" height="30" rx="3" fill="#3B21A0" stroke="#BDAAF1" stroke-width="2.5"/>
    <rect x="46" y="17" width="9" height="30" rx="3" fill="#3B21A0" stroke="#BDAAF1" stroke-width="2.5"/>
    <path d="M4 25v14M60 25v14" stroke="#BDAAF1" stroke-width="4" stroke-linecap="round"/>
  </svg>`;
}

// The cards' round icons, 16×16 line drawings.
const CARD_ICONS = {
  trained: '<rect x="1.75" y="2" width="4.5" height="3.5" rx=".5"/><rect x="9.75" y="10.5" width="4.5" height="3.5" rx=".5"/><path d="M4 5.5v3.25a1.5 1.5 0 0 0 1.5 1.5h2.25M7.75 8.25l2 2-2 2"/>',
  models: '<path d="M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9Z"/><path d="M2.5 4.9 8 8l5.5-3.1M8 8v6.25"/>',
  problems: '<path d="M4.5 1.75h7v12.5h-7Z"/><path d="M6.5 5h3M6.5 7.5h3M6.5 10h2"/>',
  parameters: '<circle cx="8" cy="8" r="2.25"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  configuration: '<path d="M10.75 2.5 13.5 5.25 6 12.75H3.25V10Z"/><path d="M9.25 4l2.75 2.75"/>',
};

/** A request whose refusal is read, not thrown: {ok, status, body}. */
async function call(method, url, body) {
  try {
    const response = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { ok: response.ok, status: response.status, body: await response.json().catch(() => ({})) };
  } catch (error) {
    return { ok: false, status: 0, body: { error: error.message } };
  }
}
const refusal = (answer) => answer.body?.error ?? `The server answered ${answer.status}.`;
const changed = () => {
  document.dispatchEvent(new Event("trainings-changed"));
  document.dispatchEvent(new Event("workflows-changed"));
};

/** Everything the window shows choices from, read at once; a list that does not read is empty. */
async function loadContext() {
  const get = async (url, field, empty = []) => {
    const answer = await call("GET", url);
    return answer.ok ? (field ? answer.body[field] : answer.body) : empty;
  };
  const [workflows, harnesses, swarms, agents, sets, boards, providers, trainings] = await Promise.all([
    get("/api/workflows", "workflows"),
    get("/api/harnesses", "harnesses"),
    get("/api/swarms", "swarms"),
    get("/api/agents", "agents"),
    get("/api/problem-sets", "sets"),
    get("/api/boards", "boards"),
    get("/api/providers/status", null, {}),
    get("/api/trainings", "trainings"),
  ]);
  return { workflows, harnesses, swarms, agents, sets, boards, providers, trainings };
}

/** Open a training's window: its set-up, its live panel, or its frozen sheet. */
export async function openTraining(id) {
  const win = openWindow({ id: `training-${id}`, title: "Agent training", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return win;
  body.dataset.loading = "true";
  const [answer, context] = await Promise.all([call("GET", `/api/trainings/${id}`), loadContext()]);
  delete body.dataset.loading;
  if (!answer.ok) {
    body.textContent = answer.status === 404 ? "This training no longer exists." : `The training could not be read. ${refusal(answer)}`;
    return win;
  }
  showTraining(win, answer.body, context);
  return win;
}

/** Open a new set-up, with the workflow and the model it is opened with, if any: `{workflowId, model}`. */
export async function openNewTraining({ workflowId = null, model = null } = {}) {
  const win = openWindow({ id: NEW_ID, title: "New training", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return win;
  body.dataset.loading = "true";
  const context = await loadContext();
  delete body.dataset.loading;
  const setup = newSetup({ workflowId, model: setupModel(model), last: lastModels(context.trainings) });
  showTraining(win, { id: null, name: "New training", state: "set-up", builtin: false, setup }, context);
  return win;
}

/** Duplicate a training as a new set-up of the person's; answers the new id, or throws the refusal's sentence. */
export async function duplicateTraining(training) {
  const answer = await call("POST", "/api/trainings", { from: training.id, name: `${training.name} copy`.slice(0, 80) });
  if (!answer.ok) throw new Error(refusal(answer));
  changed();
  return answer.body.id;
}

/** Ask, then delete a training of the person's; answers true when it was deleted, or throws the refusal's sentence. */
export async function deleteTraining(training) {
  const yes = await confirmDialog({ title: `Delete ${training.name}?`, text: "Its sheet, its versions and its runs go with it; a training in use stops applying.", confirm: "Delete", cancel: "Cancel" });
  if (!yes) return false;
  const answer = await call("DELETE", `/api/trainings/${training.id}`);
  if (!answer.ok) throw new Error(refusal(answer));
  closeWindow(`training-${training.id}`);
  changed();
  return true;
}

/** Draw a training in its window, and keep it drawn as it changes. */
function showTraining(win, training, context) {
  const body = win.querySelector(".window-body");
  const state = { training: structuredClone(training), context, advanced: false, dirty: false, texts: new Map(), rounds: [], signature: null, now: null, taken: {}, takenFor: null, again: false };
  const setup = state.training.setup;
  const windowId = () => (state.training.id ? `training-${state.training.id}` : NEW_ID);
  const editable = () => state.training.state === "set-up" && !state.training.builtin;
  const modelsEditable = () => state.training.state === "set-up";
  const agentName = () => state.training.agentName ?? context.agents.find((agent) => agent.id === setup.agentId)?.name ?? null;
  const set = () => context.sets.find((each) => each.slug === setup.problemSet) ?? null;

  setWindowTitle(win, state.training.name);
  body.classList.add("training-body");
  body.innerHTML = `<div class="training"><div class="training-cards"></div><aside class="training-side"></aside></div>`;
  const cards = body.querySelector(".training-cards");
  const side = body.querySelector(".training-side");

  // A person's set-up keeps what changed when its window closes.
  setWindowCloseHandler(win, () => {
    if (editable() && state.training.id && state.dirty) save().catch(() => {});
  });

  const touch = () => {
    state.dirty = true;
    drawSide();
  };

  async function save() {
    if (!editable()) return true;
    const payload = { name: state.training.name, setup };
    const answer = state.training.id ? await call("PUT", `/api/trainings/${state.training.id}`, payload) : await call("POST", "/api/trainings", payload);
    if (!answer.ok) throw new Error(refusal(answer));
    state.dirty = false;
    changed();
    if (!state.training.id) {
      // A new set-up, once saved, is a training of its own, in its own window.
      setWindowCloseHandler(win, null);
      closeWindow(NEW_ID);
      openTraining(answer.body.id);
      return false;
    }
    return true;
  }

  // ---- The cards ----

  function card(key, title, line) {
    const section = document.createElement("section");
    section.className = "training-card";
    section.dataset.card = key;
    section.innerHTML = `<header class="training-card-head"><span class="training-card-icon"><svg viewBox="0 0 16 16" aria-hidden="true">${CARD_ICONS[key]}</svg></span><div><h3></h3><p></p></div></header><div class="training-card-body"></div>`;
    section.querySelector("h3").textContent = title;
    section.querySelector("p").textContent = line;
    cards.append(section);
    return section.querySelector(".training-card-body");
  }

  function field(label, control, { help } = {}) {
    const wrap = document.createElement("div");
    wrap.className = "training-field";
    const name = document.createElement("span");
    name.className = "training-field-label";
    name.textContent = label;
    wrap.append(name, control);
    if (help) {
      const note = document.createElement("p");
      note.className = "provider-form-note";
      note.textContent = help;
      wrap.append(note);
    }
    return wrap;
  }

  function modelSelect(role) {
    const model = setup.models[role];
    const select = createSearchSelect({
      placeholder: "Search models by name, vendor, or provider",
      selected: model ? [modelOption(model)] : [],
      load: loadModels,
      emptyText: "No model is available. Add an online provider in Providers.",
      onChange: (chosen) => {
        setup.models[role] = setupModel(chosen[0]?.value ?? null);
        drawModelsLine();
        touch();
      },
    });
    const wrap = field(ROLE_LABELS[role], select.element);
    wrap.inert = !modelsEditable();
    return wrap;
  }

  function segmented(label, choices, chosen, onPick) {
    const bar = document.createElement("div");
    bar.className = "segmented";
    bar.setAttribute("role", "radiogroup");
    bar.setAttribute("aria-label", label);
    for (const [value, text] of choices) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "segment";
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", String(value === chosen));
      button.textContent = text;
      button.addEventListener("click", () => {
        for (const other of bar.children) other.setAttribute("aria-checked", String(other === button));
        onPick(value);
      });
      bar.append(button);
    }
    return bar;
  }

  let placesSelect;
  let modelsLine;

  function drawPlaces() {
    const workflow = context.workflows.find((each) => each.id === setup.workflowId);
    const places = workflow ? placesOf(workflow, context) : [];
    // One agent leads the workflow's only node: it is the one trained, chosen already.
    if (editable() && places.length === 1 && !setup.agentId) [setup.nodeId, setup.agentId] = [places[0].nodeId, places[0].agentId];
    placesSelect.replaceChildren(new Option(workflow ? "Choose the agent" : "Choose a workflow first", ""));
    for (const place of places) placesSelect.append(new Option(place.label, `${place.nodeId}\n${place.agentId}`));
    placesSelect.value = setup.agentId && places.some((place) => place.nodeId === setup.nodeId && place.agentId === setup.agentId) ? `${setup.nodeId}\n${setup.agentId}` : "";
  }

  function drawModelsLine() {
    const names = ["reference", "judge", "adjuster"].map((role) => modelName(setup.models[role]));
    modelsLine.textContent = names.every(Boolean) ? names.join(" · ") : `${names.filter((name) => !name).length} to choose`;
  }

  function drawCards() {
    cards.replaceChildren();
    cards.inert = false;
    if (state.training.builtin && state.training.state === "set-up") {
      const note = document.createElement("div");
      note.className = "builtin-note";
      note.innerHTML = "<p></p>";
      note.querySelector("p").textContent = "LittleWhale's set-up: choose its models and press Train, and the training becomes your own.";
      cards.append(note);
    }

    // 1. What is trained.
    const trained = card("trained", "What is trained", "Choose the workflow, the agent, and the model to train");
    const workflows = createSearchSelect({
      placeholder: "Search workflows",
      selected: context.workflows.filter((each) => each.id === setup.workflowId).map((each) => ({ id: each.id, label: each.name })),
      load: async () => context.workflows.map((each) => ({ id: each.id, label: each.name, group: each.builtin ? "LittleWhale" : "Yours", value: each })),
      emptyText: "There is no workflow yet. Make one in Workflows.",
      onChange: (chosen) => {
        const workflow = chosen[0]?.value ?? null;
        setup.workflowId = workflow?.id ?? null;
        setup.nodeId = null;
        setup.agentId = null;
        // The model it runs on is the workflow's Model option, until another is chosen; the option is never changed here.
        if (workflow?.options?.model && !setup.models.trained) setup.models.trained = setupModel(workflow.options.model);
        drawCards();
        touch();
      },
    });
    const workflowField = field("Workflow", workflows.element);
    placesSelect = document.createElement("select");
    placesSelect.addEventListener("change", () => {
      const [nodeId = null, agentId = null] = placesSelect.value ? placesSelect.value.split("\n") : [];
      setup.nodeId = nodeId;
      setup.agentId = agentId;
      touch();
    });
    const agentField = field("Agent", placesSelect, { help: "An agent that leads a harness of the workflow, in that harness's place." });
    drawPlaces();
    workflowField.inert = agentField.inert = !editable();
    trained.append(workflowField, agentField, modelSelect("trained"));

    // 2. The other three models, folded in one line.
    const models = card("models", "Models", "Who shows the work, who judges, who adjusts");
    const fold = document.createElement("details");
    fold.className = "training-fold";
    fold.innerHTML = `<summary>Reference, judge, adjuster <span class="training-fold-names"></span></summary>`;
    modelsLine = fold.querySelector(".training-fold-names");
    drawModelsLine();
    fold.open = modelsEditable() && ["reference", "judge", "adjuster"].some((role) => !setup.models[role]);
    fold.append(modelSelect("reference"), modelSelect("judge"), modelSelect("adjuster"));
    const reference = document.createElement("p");
    reference.className = "provider-form-note";
    reference.textContent = "The reference does each problem twice: how far its two runs are apart is the noise, measured before anything is trained.";
    fold.append(reference);
    models.append(fold);

    // 3. The problems.
    const problems = card("problems", "Problems", "The problems, and which are kept aside");
    const sets = document.createElement("select");
    sets.append(new Option("Choose a problem set", ""));
    for (const [label, builtin] of [["Yours", false], ["LittleWhale", true]]) {
      const group = document.createElement("optgroup");
      group.label = label;
      for (const each of context.sets.filter((item) => Boolean(item.builtin) === builtin)) group.append(new Option(each.problem ? `${each.name || each.slug} (does not read)` : each.name, each.slug));
      if (group.children.length) sets.append(group);
    }
    sets.value = setup.problemSet ?? "";
    sets.addEventListener("change", () => {
      setup.problemSet = sets.value || null;
      setup.sides = sidesOf(set());
      if (state.training.name === "New training" && set()) state.training.name = set().name;
      drawCards();
      touch();
    });
    const setField = field("Problem set", sets, { help: "A folder of problems; make your own from problem-sets/base in the repository." });
    setField.inert = !editable();
    problems.append(setField);
    const chosen = set();
    if (chosen?.kind) {
      const kind = document.createElement("p");
      kind.className = "provider-form-note";
      kind.textContent = `Its kind: ${chosen.kind}`;
      problems.append(kind);
    }
    if (chosen?.problem) {
      const broken = document.createElement("p");
      broken.className = "run-error";
      broken.textContent = chosen.problem;
      problems.append(broken);
    }
    const rows = document.createElement("ul");
    rows.className = "training-problems";
    const known = chosen?.problems ?? [];
    const dirs = known.length ? known : Object.keys(setup.sides).map((dir) => ({ dir, name: dir, title: "" }));
    for (const problem of dirs) rows.append(problemRow(problem));
    problems.append(rows);
    const count = document.createElement("p");
    count.className = "training-problems-count";
    count.textContent = problemsLine(setup);
    problems.append(count);

    function problemRow(problem) {
      const li = document.createElement("li");
      const open = document.createElement("button");
      open.type = "button";
      open.className = "training-problem";
      open.innerHTML = "<strong></strong><span></span>";
      open.querySelector("strong").textContent = problem.name;
      open.querySelector("span").textContent = problem.title ?? "";
      open.title = "Show the problem's text";
      const text = document.createElement("pre");
      text.className = "training-problem-text";
      text.hidden = true;
      open.addEventListener("click", async () => {
        text.hidden = !text.hidden;
        if (text.hidden || text.textContent) return;
        text.textContent = (await problemText(problem.dir)) ?? "The text could not be read.";
      });
      const sides = segmented(`Side of ${problem.name}`, SIDES.map((value) => [value, SIDE_LABELS[value]]), setup.sides[problem.dir] ?? "out", (value) => {
        setup.sides[problem.dir] = value;
        count.textContent = problemsLine(setup);
        touch();
      });
      sides.inert = !editable();
      li.append(open, sides, text);
      return li;
    }

    // 4. The parameters: the few that matter, and the rest one step away.
    const parameters = card("parameters", "Parameters", "How long, and how sure");
    const mode = segmented("Parameters shown", [["simple", "Simple"], ["advanced", "Advanced"]], state.advanced ? "advanced" : "simple", (value) => {
      state.advanced = value === "advanced";
      advanced.hidden = !state.advanced;
    });
    parameters.closest(".training-card").querySelector(".training-card-head").append(mode);
    const name = document.createElement("input");
    name.type = "text";
    name.maxLength = 80;
    name.value = state.training.name;
    name.addEventListener("input", () => {
      state.training.name = name.value.trim() || "New training";
      setWindowTitle(win, state.training.name);
      touch();
    });
    const grid = document.createElement("div");
    grid.className = "training-parameters";
    grid.append(
      field("Name", name),
      field("Rounds", numberControl("rounds", { slider: [1, 20] }), { help: "At most this many changes, each measured." }),
      field("Runs of each problem per round", numberControl("runs")),
      field("Certainty wanted", numberControl("certainty", { slider: [50, 99], min: 50, max: 99, unit: "%" }), { help: "How sure a gain must be before it counts: higher asks for a gain further out of the noise." }),
      field("Rounds without gain that stop it", numberControl("patience")),
      field(QUESTION_FIELDS.answered.label, numberControl("answered"), { help: QUESTION_FIELDS.answered.help }),
      wide(field(QUESTION_FIELDS.answer.label, answerControl(), { help: QUESTION_FIELDS.answer.help })),
    );
    const advanced = document.createElement("div");
    advanced.className = "training-parameters";
    advanced.hidden = !state.advanced;
    advanced.append(
      field("Calls at once on the provider of the model under training", numberControl("atOnce"), { help: "Every model on that provider shares them. A model served on one machine answers one call well at a time." }),
      field("Calls at once on each other provider", numberControl("othersAtOnce"), { help: "The reference's runs, its lists of matters and the judge's judgements, when their model is served elsewhere." }),
    );
    grid.inert = advanced.inert = !editable();
    parameters.append(grid, advanced);

    // 5. The configuration, for a set-up of the person's own.
    if (editable()) {
      const configuration = card("configuration", "Configuration", "Save, duplicate, reset");
      const buttons = document.createElement("div");
      buttons.className = "provider-form-buttons training-configuration";
      const notice = document.createElement("p");
      notice.className = "run-error";
      notice.setAttribute("role", "status");
      const button = (label, action, disabled = false) => {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "form-button";
        element.textContent = label;
        element.disabled = disabled;
        element.addEventListener("click", async () => {
          notice.textContent = "";
          try {
            notice.textContent = (await action()) ?? "";
          } catch (error) {
            notice.textContent = error.message;
          }
        });
        buttons.append(element);
      };
      button("Save", async () => ((await save()) ? "Saved." : ""));
      button("Duplicate", async () => {
        await duplicateTraining(state.training);
        return "Duplicated: the copy is in Agent training.";
      }, !state.training.id);
      button("Reset to defaults", () => {
        Object.assign(setup, DEFAULTS);
        setup.sides = sidesOf(set());
        drawCards();
        touch();
      });
      configuration.append(buttons, notice);
    }

    // Once Train is pressed, the set-up is the sheet's, as it was.
    if (state.training.state !== "set-up") cards.inert = true;
  }

  /** A field that spans the parameters' row. */
  function wide(element) {
    element.classList.add("wide");
    return element;
  }

  /** The person's answer: a text of its own, empty when nobody answers. */
  function answerControl() {
    const box = document.createElement("textarea");
    box.rows = 3;
    box.maxLength = ANSWER_LIMIT;
    box.value = setup.answer;
    box.setAttribute("aria-label", QUESTION_FIELDS.answer.label);
    box.addEventListener("input", () => {
      setup.answer = box.value;
      touch();
    });
    return box;
  }

  /** A whole number of one or more (or within the bounds given), as a number box and, for some, a slider beside it. */
  function numberControl(key, { slider, min = 1, max, unit } = {}) {
    const wrap = document.createElement("div");
    wrap.className = "training-number";
    const box = document.createElement("input");
    box.type = "number";
    box.min = String(min);
    if (max) box.max = String(max);
    box.step = "1";
    box.value = String(setup[key]);
    let range = null;
    const take = (raw) => {
      const value = Number(raw);
      if (!Number.isInteger(value) || value < min || (max && value > max)) return;
      setup[key] = value;
      box.value = String(value);
      if (range) range.value = String(Math.min(value, Number(range.max)));
      touch();
    };
    if (slider) {
      range = document.createElement("input");
      range.type = "range";
      range.min = String(slider[0]);
      range.max = String(slider[1]);
      range.step = "1";
      range.value = String(Math.min(setup[key], slider[1]));
      range.addEventListener("input", () => take(range.value));
      wrap.append(range);
    }
    box.addEventListener("input", () => take(box.value));
    wrap.append(box);
    if (unit) wrap.append(Object.assign(document.createElement("span"), { textContent: unit }));
    return wrap;
  }

  async function problemText(dir) {
    if (!state.texts.has(setup.problemSet)) {
      const answer = await call("GET", `/api/problem-sets/${encodeURIComponent(setup.problemSet)}`);
      state.texts.set(setup.problemSet, answer.ok ? answer.body : null);
    }
    return state.texts.get(setup.problemSet)?.problems?.find((problem) => problem.dir === dir)?.text ?? null;
  }

  // ---- The preview, the live panel, the sheet ----

  function drawSide() {
    side.replaceChildren();
    const started = state.training.state !== "set-up";
    body.querySelector(".training").classList.toggle("started", started);
    if (!started) return drawPreview();
    drawResults();
  }

  function head(label, pill, heading) {
    const top = document.createElement("div");
    top.className = "training-side-top";
    top.innerHTML = `<span></span><span class="training-pill"></span>`;
    top.firstChild.textContent = label;
    top.lastChild.textContent = pill;
    top.lastChild.dataset.state = state.training.state;
    const title = document.createElement("h3");
    title.className = "training-heading";
    title.textContent = heading;
    side.append(top, title);
  }

  function line(text, className = "training-side-line") {
    if (!text) return null;
    const p = document.createElement("p");
    p.className = className;
    p.textContent = text;
    side.append(p);
    return p;
  }

  /**
   * Asks what Train would take (each problem's reference from the library, or why it is measured, and what earlier
   * trainings measured), once per form of the set-up, and draws the preview again.
   */
  async function refreshTaken() {
    const key = JSON.stringify(setup);
    if (state.takenFor === key) return;
    state.takenFor = key;
    const answer = await call("POST", "/api/trainings/taken", { setup });
    if (state.takenFor !== key) return;
    state.taken = answer.ok ? answer.body.taken : {};
    if (state.training.state === "set-up") drawSide();
  }

  function drawPreview() {
    refreshTaken();
    const preview = previewOf(state.training, context, { taken: state.taken, again: state.again });
    head("Training preview", preview.pill, preview.heading);
    const rows = document.createElement("dl");
    rows.className = "training-rows";
    for (const [label, value] of preview.rows) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      rows.append(dt, dd);
    }
    side.append(rows);
    for (const text of preview.references) line(text, "provider-form-note");
    if (Object.values(state.taken).some((part) => part.reference || part.source)) {
      const again = document.createElement("label");
      again.className = "swarm-check training-again";
      again.innerHTML = `<input type="checkbox"><span>Measure the reference and the start again</span>`;
      again.title = "The reference library, or earlier trainings, hold them for these inputs; ticked, they are measured again, and your reference library keeps the new measure.";
      const box = again.querySelector("input");
      box.checked = state.again;
      box.addEventListener("change", () => {
        state.again = box.checked;
        drawSide();
      });
      side.append(again);
    }
    for (const warning of preview.warnings) line(warning, "training-warning");
    side.append(document.createElement("hr"));
    const choice = buttonOf(setup, context, { taken: state.taken, again: state.again });
    const button = document.createElement("button");
    button.type = "button";
    button.className = "form-button primary training-button";
    button.textContent = choice.label;
    button.title = choice.title;
    button.disabled = choice.disabled;
    const error = document.createElement("p");
    error.className = "run-error";
    error.setAttribute("role", "alert");
    button.addEventListener("click", () => train(button, error));
    side.append(button, error);
  }

  async function train(button, error) {
    button.disabled = true;
    error.textContent = "";
    try {
      let id = state.training.id;
      if (state.training.builtin) {
        const answer = await call("POST", `/api/trainings/${id}/start`, { models: setup.models, again: state.again });
        if (!answer.ok) throw new Error(answer.body?.missing?.join("\n") ?? refusal(answer));
        id = answer.body.id;
      } else {
        const payload = { name: state.training.name, setup };
        const saved = id ? await call("PUT", `/api/trainings/${id}`, payload) : await call("POST", "/api/trainings", payload);
        if (!saved.ok) throw new Error(refusal(saved));
        id = id ?? saved.body.id;
        const answer = await call("POST", `/api/trainings/${id}/start`, { again: state.again });
        if (!answer.ok) throw new Error(answer.body?.missing?.join("\n") ?? refusal(answer));
        id = answer.body.id;
      }
      state.dirty = false;
      changed();
      setWindowCloseHandler(win, null);
      closeWindow(windowId());
      openTraining(id);
    } catch (failure) {
      error.textContent = failure.message;
      button.disabled = false;
    }
  }

  function drawResults() {
    const training = state.training;
    const finished = training.state === "finished";
    const heading = `${agentName() ?? "The agent"} for ${modelName(setup.models.trained) ?? "its model"}`;
    head(finished ? "Training sheet" : "Training", { training: "Training", stopping: "Stopping", stopped: "Stopped", finished: "Finished" }[training.state], heading);
    line(stateLine(training));
    for (const text of [...referenceLines(training.taken, { reference: setup.models.reference, done: true }), ...takenLines(training)]) line(text, "provider-form-note");
    if (!finished) line(state.now?.text, "training-now");
    if (finished) {
      const closing = closingOf(training, set());
      line(closing.sentence, "training-closing");
      line(closing.kind, "provider-form-note");
    }
    line(noiseLine(training.summary));
    drawCharts();
    drawRounds();
    if (finished) {
      const wanted = wantedOf(state.rounds);
      if (wanted.length) {
        const fold = folded("What the adjuster wanted beyond its levers");
        const list = document.createElement("ul");
        for (const each of wanted) list.append(Object.assign(document.createElement("li"), { textContent: `Round ${each.round}: ${each.wanted}` }));
        fold.append(list);
      }
      if (training.applied && Number.isInteger(training.summary?.best) && training.summary.best > 0) {
        const fold = folded("The kept version, as a change from the start");
        const diff = document.createElement("pre");
        diff.className = "training-diff";
        fold.addEventListener("toggle", async () => {
          if (!fold.open || diff.textContent) return;
          const answer = await call("GET", `/api/trainings/${training.id}/versions/${training.summary.best}`);
          diff.textContent = answer.ok ? answer.body.diff || "No change." : refusal(answer);
        });
        fold.append(diff);
      }
      const cost = costLine(training.summary?.cost);
      if (cost) line(`Cost: ${cost}`, "provider-form-note");
      line(unansweredLine(training.summary), "provider-form-note");
      line(askedLine(training.summary), "provider-form-note");
    }
    side.append(document.createElement("hr"));
    drawActions();
  }

  function folded(title) {
    const fold = document.createElement("details");
    fold.className = "training-fold";
    fold.append(Object.assign(document.createElement("summary"), { textContent: title }));
    side.append(fold);
    return fold;
  }

  function drawCharts() {
    if (!state.rounds.length) return;
    for (const [title, spec] of [
      ["Nearness to the reference, by round", chartOf(state.rounds, state.training.summary, setup.sides)],
      ["Tool failures of a run, by round", failuresChartOf(state.rounds, setup.sides)],
    ]) {
      const figure = document.createElement("figure");
      figure.className = "training-chart";
      figure.innerHTML = chartSvg(spec) ?? "";
      const caption = document.createElement("figcaption");
      caption.textContent = title;
      figure.prepend(caption);
      side.append(figure);
    }
  }

  function drawRounds() {
    if (!state.rounds.length) return;
    const list = document.createElement("ol");
    list.className = "training-rounds";
    list.reversed = true;
    for (const view of roundViews(state.rounds, setup.sides)) {
      const round = state.rounds.find((each) => each.round === view.round);
      const li = document.createElement("li");
      li.dataset.kept = String(view.title.endsWith("· kept"));
      const title = document.createElement("strong");
      title.textContent = view.title;
      li.append(title);
      const add = (text, className) => text && li.append(Object.assign(document.createElement("p"), { className, textContent: text }));
      add(view.reason, "training-reason");
      add(view.expect && `Expected: ${view.expect}`, "provider-form-note");
      add(view.wanted && `Wanted beyond the levers: ${view.wanted}`, "training-wanted");
      add(view.marks, "training-marks");
      for (const flag of view.flags) add(`Flag: ${typeof flag === "string" ? flag : JSON.stringify(flag)}`, "training-flag");
      if (view.diff && round.change?.diff) {
        const fold = document.createElement("details");
        fold.className = "training-fold";
        fold.innerHTML = "<summary>The change</summary><pre class=\"training-diff\"></pre>";
        fold.querySelector("pre").textContent = round.change.diff;
        li.append(fold);
      }
      list.append(li);
    }
    side.append(list);
  }

  function drawActions() {
    const training = state.training;
    const buttons = document.createElement("div");
    buttons.className = "provider-form-buttons training-actions";
    const error = document.createElement("p");
    error.className = "run-error";
    error.setAttribute("role", "alert");
    const button = (label, action, { primary = false, disabled = false } = {}) => {
      const element = document.createElement("button");
      element.type = "button";
      element.className = `form-button${primary ? " primary" : ""}`;
      element.textContent = label;
      element.disabled = disabled;
      element.addEventListener("click", async () => {
        error.textContent = "";
        element.disabled = true;
        try {
          await action();
        } catch (failure) {
          error.textContent = failure.message;
        }
        element.disabled = false;
      });
      buttons.append(element);
    };
    const post = async (what) => {
      const answer = await call("POST", `/api/trainings/${training.id}/${what}`);
      if (!answer.ok) throw new Error(refusal(answer));
      changed();
      poll();
    };
    if (training.state === "training") button("Stop", () => post("stop"), { primary: true });
    if (training.state === "stopping") button("Stopping…", () => {}, { disabled: true });
    if (training.state === "stopped") button("Continue", () => post("continue"), { primary: true });
    if (training.state === "finished") {
      button("Train again", async () => openTraining(await duplicateTraining(training)), { primary: true });
      button("Duplicate", async () => {
        await duplicateTraining(training);
        error.textContent = "Duplicated: the copy is in Agent training.";
      });
      if (!training.builtin) button("Delete", () => deleteTraining(training));
    }
    side.append(buttons, error);
  }

  // ---- Keeping a started training drawn: its status, every 3 s while it can change ----

  async function poll() {
    if (!state.training.id || !win.isConnected) return;
    const answer = await call("GET", `/api/trainings/${state.training.id}/status?signature=${encodeURIComponent(state.signature ?? "")}`);
    if (!answer.ok || answer.body.unchanged) return;
    const { signature, state: now, closingCause, stopReason, applied, summary, rounds } = answer.body;
    const ended = now === "finished" && state.training.state !== "finished";
    Object.assign(state.training, { state: now, closingCause, stopReason, applied, summary });
    state.signature = signature;
    state.rounds = rounds ?? [];
    state.now = answer.body.now ?? null;
    if (ended) {
      // A training that just ended is read whole again: whether it is in use comes with it.
      const whole = await call("GET", `/api/trainings/${state.training.id}`);
      if (whole.ok) Object.assign(state.training, whole.body);
      changed();
    }
    drawSide();
  }

  drawCards();
  drawSide();
  if (state.training.state !== "set-up") {
    poll();
    const timer = setInterval(() => {
      if (!win.isConnected) return clearInterval(timer);
      if (LIVE.includes(state.training.state)) poll();
    }, POLL_MS);
  }
}
