// The Workflow Creator Wizard's window, opened by its desktop icon. Three steps: Model, where the user picks the
// model the Workflow Wizard agent runs on (it needs a context window of at least 100K tokens and tool calls, which
// the server checks); Workflow, the workflow's goal, its description, and LittleWhale's source folder, found by the
// server; and Wizard, a chat with the agent while it builds the workflow. When the agent finishes, the window
// closes and the workflow opens on its canvas. See web/README.md, "Workflow Creator Wizard".
import { closeWindow, openWindow } from "/window.js";
import { openWorkflowById } from "/workflows.js";

const desktop = () => document.getElementById("desktop");
const POLL = 1500; // milliseconds between looks at the wizard while its chat shows
const LIMITS = { goal: 200, description: 20000, message: 20000 };
const STEPS = [
  { id: "model", label: "Model" },
  { id: "workflow", label: "Workflow" },
  { id: "wizard", label: "Wizard" },
];
const tokens = (n) => (n === null || n === undefined ? "unknown" : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

async function call(method, url, body) {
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

/** Open the wizard's window, or bring it to the front; a wizard in progress shows its chat. */
export async function openWizard() {
  const win = openWindow({ id: "workflow-wizard", title: "Workflow Creator Wizard", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  win.style.width = `${Math.max(420, Math.min(760, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(360, Math.min(680, desktop().clientHeight - win.offsetTop - 24))}px`;
  const state = (await call("GET", "/api/wizard")).body;
  delete body.dataset.loading;
  body.classList.add("wizard-body");
  body.innerHTML = `<ol class="wizard-steps"></ol><div class="wizard-page"></div>`;
  const wizard = { win, body, page: body.querySelector(".wizard-page"), folder: state.folder ?? "", minContext: state.minContext ?? 100000, model: state.session?.model ?? null, goal: "", description: "" };
  const active = state.session && (state.session.status === "working" || state.session.status === "waiting");
  if (active || state.session?.status === "finished") showChat(wizard, state.session, { finishedBefore: !active });
  else showModel(wizard);
}

function markStep(wizard, current) {
  const steps = wizard.body.querySelector(".wizard-steps");
  const index = STEPS.findIndex((step) => step.id === current);
  steps.replaceChildren(
    ...STEPS.map((step, i) => {
      const li = document.createElement("li");
      li.textContent = `${i + 1}. ${step.label}`;
      li.className = i === index ? "current" : i < index ? "done" : "";
      return li;
    }),
  );
}

/** Step 1: the model the agent runs on, checked as soon as it is chosen. */
async function showModel(wizard) {
  markStep(wizard, "model");
  wizard.page.innerHTML = `
    <form class="provider-form wizard-form">
      <p class="wizard-intro">The wizard is an agent: it needs a model to think with. It builds a workflow from what you tell it, with every prompt, tool, agent, swarm, and harness the workflow needs.</p>
      <label><span>Model</span><select name="model" disabled><option>Loading the models…</option></select></label>
      <ul class="wizard-checks" aria-live="polite"></ul>
      <div class="wizard-missing" hidden>
        <p>No model is available. Set up an inference provider that serves at least one valid LLM, then come back.</p>
        <button type="button" class="form-button" data-action="providers">Open Inference Providers</button>
      </div>
      <div class="provider-form-buttons">
        <button type="button" class="form-button" data-action="recheck" hidden>Check Again</button>
        <button type="submit" class="form-button primary" disabled>Next</button>
      </div>
    </form>`;
  const form = wizard.page.querySelector("form");
  const select = form.elements.model;
  const checks = form.querySelector(".wizard-checks");
  const next = form.querySelector('[type="submit"]');
  const recheck = form.querySelector('[data-action="recheck"]');
  form.querySelector('[data-action="providers"]').addEventListener("click", () => document.dispatchEvent(new CustomEvent("show-location", { detail: "providers" })));

  const listing = await call("GET", "/api/models");
  const options = [];
  for (const group of listing.body.vendors ?? []) {
    for (const model of group.models) {
      for (const provider of model.providers) {
        options.push({ vendor: group.vendor, providerId: provider.id, modelId: provider.modelId, label: `${model.name} · ${provider.name} · ${tokens(model.contextWindow)}`, model });
      }
    }
  }
  if (!options.length) {
    select.replaceChildren(new Option("No model available"));
    form.querySelector(".wizard-missing").hidden = false;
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
  const last = options.findIndex((option) => option.providerId === wizard.model?.providerId && option.modelId === wizard.model?.modelId);
  if (last >= 0) select.value = String(last);

  let checking = 0;
  async function check() {
    const option = options[Number(select.value)];
    next.disabled = true;
    recheck.hidden = true;
    if (!select.value || !option) {
      checks.replaceChildren();
      return;
    }
    const run = ++checking;
    checks.innerHTML = `<li class="pending">Checking the model…</li>`;
    const answer = await call("POST", "/api/wizard/check", { providerId: option.providerId, modelId: option.modelId });
    if (run !== checking) return;
    const result = answer.body;
    const lines = [];
    if (!answer.ok) lines.push(["bad", result.error ?? "The server did not answer."]);
    else {
      const enough = result.contextWindow !== null && result.contextWindow >= wizard.minContext;
      lines.push([enough ? "good" : "bad", `Context window: ${result.contextWindow === null ? "unknown" : `${result.contextWindow.toLocaleString("en")} tokens`} (at least ${wizard.minContext.toLocaleString("en")} needed)`]);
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
    if (answer.ok && result.ok) {
      wizard.model = result.model;
      next.disabled = false;
    } else {
      recheck.hidden = false;
    }
  }
  select.addEventListener("change", check);
  recheck.addEventListener("click", check);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!next.disabled) showWorkflow(wizard);
  });
  if (select.value) check();
  else select.focus();
}

/** Step 2: what the workflow is for, and where LittleWhale's source code is. */
function showWorkflow(wizard) {
  markStep(wizard, "workflow");
  wizard.page.innerHTML = `
    <form class="provider-form wizard-form">
      <p class="wizard-intro"></p>
      <label><span>Main goal of the workflow</span><input name="goal" autocomplete="off" maxlength="${LIMITS.goal}" placeholder="Measure how different agents perform on the same task" required></label>
      <label><span>Description</span><textarea name="description" rows="8" maxlength="${LIMITS.description}" placeholder="Anything that helps: the tasks, the agents and models you want, what each step hands to the next, what the result should be…"></textarea></label>
      <label><span>LittleWhale's source folder</span><input name="folder" autocomplete="off" spellcheck="false" required>
        <span class="provider-form-note">Found automatically: the folder this LittleWhale runs from. The wizard works there: it builds LittleWhale, writes prompts and tools, and creates the rest through LittleWhale's API.</span></label>
      <p class="wizard-error" hidden></p>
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
    showChat(wizard, answer.body.session);
  });
  form.elements.goal.focus();
}

/**
 * Step 3: the chat with the agent while it builds. The user writes when the agent waits for them. When the agent
 * finishes, the window closes and the workflow opens; a wizard that had already finished when the window opened
 * shows its chat, with a button to the workflow.
 */
function showChat(wizard, initial, { finishedBefore = false } = {}) {
  markStep(wizard, "wizard");
  wizard.page.innerHTML = `
    <section class="run-chat wizard-chat" aria-label="Wizard chat">
      <p class="run-chat-title"></p>
      <div class="run-chat-log"><ol class="run-chat-thread"></ol></div>
      <p class="run-chat-note"></p>
      <form class="run-composer" hidden>
        <textarea name="text" rows="1" maxlength="${LIMITS.message}" aria-label="Message" placeholder="Answer the wizard…"></textarea>
        <button type="submit" class="run-send" aria-label="Send"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg></button>
      </form>
      <div class="wizard-chat-buttons">
        <button type="button" class="form-button" data-action="stop">Stop the Wizard</button>
        <button type="button" class="form-button" data-action="new" hidden>New Wizard</button>
        <button type="button" class="form-button primary" data-action="open" hidden>Open the Workflow</button>
      </div>
    </section>`;
  const page = wizard.page;
  const log = page.querySelector(".run-chat-log");
  const thread = page.querySelector(".run-chat-thread");
  const note = page.querySelector(".run-chat-note");
  const composer = page.querySelector(".run-composer");
  const textarea = composer.elements.text;
  const stop = page.querySelector('[data-action="stop"]');
  const again = page.querySelector('[data-action="new"]');
  const openButton = page.querySelector('[data-action="open"]');
  let session = initial;
  let drawn = null;
  let timer = null;
  let closing = false;

  function draw() {
    page.querySelector(".run-chat-title").textContent = `Workflow Wizard · ${session.model?.name ?? ""}`;
    const key = JSON.stringify([session.status, session.messages.length, session.working, session.activity]);
    if (key === drawn) return;
    drawn = key;
    const items = session.messages.map((message) => {
      const li = document.createElement("li");
      const fromUser = message.from === "user";
      li.className = `run-message ${fromUser ? "from-user" : "from-harness"}${message.error ? " failed" : ""}`;
      li.innerHTML = `<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"></div></div>`;
      li.querySelector(".run-message-meta").textContent = `${fromUser ? "You" : "Wizard"} · ${new Date(message.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      li.querySelector(".run-message-text").textContent = message.text;
      return li;
    });
    if (session.status === "working" || (session.status === "finished" && session.working)) {
      const li = document.createElement("li");
      li.className = "run-message from-harness working";
      li.innerHTML = `<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"><span class="run-typing"><i></i><i></i><i></i></span></div></div>`;
      li.querySelector(".run-message-meta").textContent = `Wizard · ${session.activity ?? "starting"}`;
      items.push(li);
    }
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    thread.replaceChildren(...items);
    if (atBottom || items.length < 3) log.scrollTop = log.scrollHeight;
    const waiting = session.status === "waiting";
    composer.hidden = !waiting;
    const ended = session.status === "stopped" || session.status === "finished";
    stop.hidden = ended;
    again.hidden = !ended;
    openButton.hidden = !(session.status === "finished" && session.workflowId);
    note.textContent =
      session.status === "working"
        ? "The wizard is working. You can close this window: it goes on, and the window shows it again when you open it."
        : session.status === "stopped"
          ? "The wizard was stopped."
          : session.status === "finished"
            ? "The wizard has finished: the workflow is ready to edit or launch."
            : "";
    note.hidden = !note.textContent;
    const focus = document.activeElement;
    if (waiting && focus !== textarea && (focus === document.body || (wizard.win.contains(focus) && !focus.matches("input, textarea, select")))) textarea.focus({ preventScroll: true });
  }

  async function finish() {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    for (const name of ["agents-changed", "swarms-changed", "harnesses-changed", "workflows-changed"]) document.dispatchEvent(new Event(name));
    closeWindow(wizard.win.dataset.windowId);
    document.dispatchEvent(new CustomEvent("show-location", { detail: "workflows" }));
    await openWorkflowById(session.workflowId).catch(() => false);
  }

  async function poll() {
    if (!wizard.win.isConnected) return;
    const answer = await call("GET", "/api/wizard").catch(() => null);
    const current = answer?.body?.session;
    if (current && current.id === session.id) session = current;
    draw();
    // The wizard closes once the agent has finished and said its last words.
    if (session.status === "finished" && !session.working && !finishedBefore) return finish();
    if (session.status === "working" || session.status === "waiting" || (session.status === "finished" && session.working)) timer = setTimeout(poll, POLL);
  }

  const fit = () => {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  };
  textarea.addEventListener("input", fit);
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      composer.requestSubmit();
    }
  });
  composer.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = textarea.value.trim();
    if (!text) return;
    const answer = await call("POST", `/api/wizard/${session.id}/messages`, { text });
    if (!answer.ok) {
      note.textContent = answer.body.error ?? "The server did not answer.";
      note.hidden = false;
      return;
    }
    textarea.value = "";
    fit();
    session = answer.body.session;
    draw();
    clearTimeout(timer);
    timer = setTimeout(poll, POLL);
  });
  stop.addEventListener("click", async () => {
    const answer = await call("POST", `/api/wizard/${session.id}/stop`);
    if (answer.ok) session = answer.body.session;
    draw();
  });
  again.addEventListener("click", () => {
    clearTimeout(timer);
    wizard.model = session.model;
    showModel(wizard);
  });
  openButton.addEventListener("click", () => {
    finishedBefore = false;
    finish();
  });
  draw();
  timer = setTimeout(poll, finishedBefore ? 0 : POLL);
}
