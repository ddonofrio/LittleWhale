// The Workflow Creator Wizard's window, opened by its desktop icon. Two steps: Model, where the user picks the
// model the Workflow Wizard agent runs on (it needs a context window of at least 100K tokens and tool calls, which
// the server checks); and Workflow, the workflow's goal, its description, and LittleWhale's source folder, found by
// the server. Starting launches a run of the predefined Workflow Wizard workflow: the window closes and the run's
// canvas opens, like any run's. See web/README.md, "Workflow Creator Wizard".
import { isActive } from "/run.js";
import { openRunView } from "/runs.js";
import { closeWindow, openWindow } from "/window.js";

const desktop = () => document.getElementById("desktop");
const LIMITS = { goal: 200, description: 12000 };
/** The predefined Workflow Wizard workflow, whose runs are the wizard's. */
export const WIZARD_WORKFLOW = "1e0a0000-0000-4000-8000-000000000004";
const STEPS = [
  { id: "model", label: "Model" },
  { id: "workflow", label: "Workflow" },
];
const tokens = (n) => (n === null || n === undefined ? "unknown" : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

export async function call(method, url, body) {
  const response = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { ok: response.ok, body: await response.json().catch(() => ({})) };
}

/** The wizard's desktop icon: a wand over a workflow's two boxes, with sparks. */
export function wizardSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <rect x="6" y="34" width="20" height="14" rx="2" fill="#3B21A0" stroke="#BDAAF1" stroke-width="2"/>
    <rect x="38" y="44" width="20" height="14" rx="2" fill="#3B21A0" stroke="#BDAAF1" stroke-width="2"/>
    <path d="M16 48v3a3 3 0 0 0 3 3h15M31 51l3 3-3 3" fill="none" stroke="#BDAAF1" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M24 30 50 6" stroke="#DDDDDD" stroke-width="4" stroke-linecap="round"/>
    <path d="M46 10l4-4" stroke="#BDAAF1" stroke-width="5" stroke-linecap="round"/>
    <path d="M36 4v6M33 7h6M56 18v6M53 21h6M30 18v4M28 20h4" stroke="#3DDC84" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
}

/**
 * Open the wizard's window, or bring it to the front. While a wizard's run is in progress, its canvas opens
 * instead: one wizard runs at a time.
 */
export async function openWizard() {
  const state = (await call("GET", "/api/wizard")).body;
  if (state.run && isActive(state.run)) return openRunView(state.run.id, state.run);
  const win = openWindow({ id: "workflow-wizard", title: "Workflow Creator Wizard", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(420, Math.min(680, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(360, Math.min(600, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("wizard-body");
  body.innerHTML = `<ol class="wizard-steps"></ol><div class="wizard-page"></div>`;
  const wizard = { win, body, page: body.querySelector(".wizard-page"), folder: state.folder ?? "", minContext: state.minContext ?? 100000, model: state.model ?? null, goal: "", description: "" };
  showModel(wizard);
}

function markStep(wizard, current) {
  const steps = wizard.body.querySelector(".wizard-steps");
  const index = STEPS.findIndex((step) => step.id === current);
  steps.replaceChildren(
    ...STEPS.map((step, i) => {
      const li = document.createElement("li");
      li.textContent = `${i + 1}. ${step.label}`;
      if (i === index) li.setAttribute("aria-current", "step");
      li.className = i === index ? "current" : i < index ? "done" : "";
      return li;
    }),
  );
}

/**
 * The model fields both the wizard and Self-Improvement (self-improvement.js) show: the model's selector, the lines
 * its check writes, and the notice shown when no model is available. `pickModel` brings them to life.
 */
export const MODEL_FIELDS = `
        <label><span>Model</span><select name="model" disabled><option>Loading the models…</option></select></label>
        <ul class="wizard-checks" aria-live="polite"></ul>
        <div class="wizard-missing" hidden>
          <p>No models are available. Connect an inference provider to continue.</p>
          <button type="button" class="form-button" data-action="providers">Open Inference Providers</button>
        </div>`;

/**
 * Fill a form's model selector (from `MODEL_FIELDS`) with the online providers' models, propose `model`, and check
 * a chosen model at once at `checkUrl`, with the form's **Check Again** button (`[data-action="recheck"]`) shown
 * when it fails. `onCheck` gets the checked model when it can run, else null; `reload` lists the models again.
 */
export async function pickModel(form, { checkUrl, minContext, model, onCheck, reload }) {
  const select = form.elements.model;
  const checks = form.querySelector(".wizard-checks");
  const recheck = form.querySelector('[data-action="recheck"]');
  form.querySelector('[data-action="providers"]').addEventListener("click", () => document.dispatchEvent(new CustomEvent("show-location", { detail: "providers" })));

  const listing = await call("GET", "/api/models");
  const options = [];
  for (const group of listing.body.vendors ?? []) {
    for (const item of group.models) {
      for (const provider of item.providers) {
        options.push({ vendor: group.vendor, providerId: provider.id, modelId: provider.modelId, label: `${item.name} · ${provider.name} · ${tokens(item.contextWindow)}`, model: item });
      }
    }
  }
  if (!options.length) {
    select.replaceChildren(new Option("No model available"));
    form.querySelector(".wizard-missing").hidden = false;
    recheck.textContent = "Refresh models";
    recheck.hidden = false;
    recheck.onclick = reload;
    return;
  }
  select.replaceChildren(new Option("Choose a model…", ""));
  const groups = new Map();
  options.forEach((option, index) => {
    if (!groups.has(option.vendor)) {
      const optgroup = document.createElement("optgroup");
      optgroup.label = option.vendor;
      groups.set(option.vendor, optgroup);
      select.append(optgroup);
    }
    groups.get(option.vendor).append(new Option(option.label, String(index)));
  });
  select.disabled = false;
  const last = options.findIndex((option) => option.providerId === model?.providerId && option.modelId === model?.modelId);
  if (last >= 0) select.value = String(last);

  let checking = 0;
  async function check() {
    const option = options[Number(select.value)];
    onCheck(null);
    recheck.hidden = true;
    if (!select.value || !option) {
      checks.replaceChildren();
      return;
    }
    const run = ++checking;
    checks.innerHTML = `<li class="pending">Checking the model…</li>`;
    const answer = await call("POST", checkUrl, { providerId: option.providerId, modelId: option.modelId });
    if (run !== checking) return;
    const result = answer.body;
    const lines = [];
    if (!answer.ok) lines.push(["bad", result.error ?? "The server did not answer."]);
    else {
      const enough = result.contextWindow !== null && result.contextWindow >= minContext;
      lines.push([enough ? "good" : "bad", `Context window: ${result.contextWindow === null ? "unknown" : `${result.contextWindow.toLocaleString("en")} tokens`} (at least ${minContext.toLocaleString("en")} needed)`]);
      lines.push([result.tools === true ? "good" : "bad", result.tools === true ? "Calls tools" : result.tools === false ? "Does not call tools" : "Whether it calls tools could not be confirmed"]);
      for (const problem of result.problems ?? []) lines.push(["note", problem]);
    }
    checks.replaceChildren(
      ...lines.map(([kind, text]) => {
        const li = document.createElement("li");
        li.className = kind;
        li.textContent = text;
        return li;
      }),
    );
    if (answer.ok && result.ok) onCheck(result.model);
    else recheck.hidden = false;
  }
  select.addEventListener("change", check);
  recheck.addEventListener("click", check);
  if (select.value) check();
  else select.focus();
}

/** Step 1: the model the agent runs on, checked as soon as it is chosen. */
function showModel(wizard) {
  markStep(wizard, "model");
  wizard.page.innerHTML = `
    <form class="provider-form wizard-form">
      <div class="wizard-fields">
        <h3 class="finder-title">Choose a model</h3>
        <p class="wizard-intro">Pick the model that will build your workflow. It needs tool calling and a context window of at least ${wizard.minContext.toLocaleString("en")} tokens.</p>
        ${MODEL_FIELDS}
      </div>
      <div class="provider-form-buttons">
        <button type="button" class="form-button" data-action="recheck" hidden>Check Again</button>
        <button type="submit" class="form-button primary" disabled>Next</button>
      </div>
    </form>`;
  const form = wizard.page.querySelector("form");
  const next = form.querySelector('[type="submit"]');
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!next.disabled) showWorkflow(wizard);
  });
  return pickModel(form, {
    checkUrl: "/api/wizard/check",
    minContext: wizard.minContext,
    model: wizard.model,
    reload: () => showModel(wizard),
    onCheck: (model) => {
      if (model) wizard.model = model;
      next.disabled = !model;
    },
  });
}

/** Step 2: what the workflow is for, and where LittleWhale's source code is. */
function showWorkflow(wizard) {
  markStep(wizard, "workflow");
  wizard.page.innerHTML = `
    <form class="provider-form wizard-form">
      <div class="wizard-fields">
        <h3 class="finder-title">Describe your workflow</h3>
        <p class="wizard-intro"></p>
        <label><span>Main goal of the workflow</span><input name="goal" autocomplete="off" maxlength="${LIMITS.goal}" placeholder="Measure how different agents perform on the same task" required></label>
        <label><span>Description</span><textarea name="description" rows="7" maxlength="${LIMITS.description}" placeholder="Anything that helps: the tasks, the agents and models you want, what each step hands to the next, what the result should be…"></textarea></label>
        <label><span>LittleWhale's source folder</span><input name="folder" autocomplete="off" spellcheck="false" required>
          <span class="provider-form-note">Found automatically: the folder this LittleWhale runs from. The wizard works there: it writes prompts and tools, and creates the rest through LittleWhale's API.</span></label>
        <p class="wizard-error" hidden></p>
      </div>
      <div class="provider-form-buttons">
        <button type="button" class="form-button" data-action="back">Back</button>
        <button type="submit" class="form-button primary">Start the Wizard</button>
      </div>
    </form>`;
  const form = wizard.page.querySelector("form");
  form.querySelector(".wizard-intro").textContent = `The wizard runs on ${wizard.model.name} (${wizard.model.providerName}). Tell it what the workflow should do.`;
  form.elements.goal.value = wizard.goal;
  form.elements.description.value = wizard.description;
  form.elements.folder.value = wizard.folder;
  const keep = () => {
    wizard.goal = form.elements.goal.value;
    wizard.description = form.elements.description.value;
    wizard.folder = form.elements.folder.value;
  };
  form.addEventListener("input", keep);
  form.querySelector('[data-action="back"]').addEventListener("click", () => showModel(wizard));
  const error = form.querySelector(".wizard-error");
  const start = form.querySelector('[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    keep();
    start.disabled = true;
    error.hidden = true;
    const answer = await call("POST", "/api/wizard", { providerId: wizard.model.providerId, modelId: wizard.model.modelId, folder: wizard.folder, goal: wizard.goal, description: wizard.description });
    start.disabled = false;
    if (!answer.ok) {
      error.textContent = answer.body.error ?? "The server did not answer.";
      error.hidden = false;
      return;
    }
    closeWindow(wizard.win.dataset.windowId);
    document.dispatchEvent(new Event("runs-changed"));
    openRunView(answer.body.run.id, answer.body.run);
  });
  form.elements.goal.focus();
}
