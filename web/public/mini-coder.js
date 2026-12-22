// Mini Coder: a chat with LittleWhale's coding agent, opened from User View. It is a simpler face on what Advanced View
// shows, and keeps nothing of its own: a chat is a run of the predefined workflow (runs-api.mjs), drawn by the run's own
// view as a chat (`mountRun`, run-view.js); its provider is a saved provider; its model is the workflow's Model option
// (workflow-model.js), and so is the folder its chats work in. The first message launches the run, in that folder's
// environment or, with none chosen, in a new one, so nothing exists before it.
// The footer shows the provider and the model and, when something is missing, asks for that alone, in a panel over the
// chat: the provider directory and form of the Providers view (providers.js), that provider's models, or the folder
// picker (folder-picker.js). Opening Mini Coder again goes on with the chat in progress; New chat stops it, since a workflow has one run of the user at a time.
import { modelOption } from "/agents.js";
import { request } from "/api.js";
import { desktop } from "/desktops.js";
import { confirmDialog } from "/dialog.js";
import { folderField } from "/folder-picker.js";
import { MINI_CODER_WORKFLOW, activeChat, chatSetup, folderChanges, launchPlace } from "/mini-coder-setup.js";
import { openModelSettings } from "/model-settings.js";
import { CUSTOM } from "/provider-catalog.js";
import { fillPicker, offlineReason, providerForm } from "/providers.js";
import { composerHtml, messageBody, wireComposer } from "/run-chat.js";
import { mountRun } from "/run-view.js";
import { defaultRunName, isActive } from "/run.js";
import { watchRuns } from "/runs.js";
import { createSearchSelect } from "/search-select.js";
import { openWindow, setWindowCloseHandler } from "/window.js";
import { keepModel } from "/workflow-model.js";

const LOCAL_HINT = "For a model on this computer, give its server's address: http://localhost:1234/v1 for LM Studio, http://localhost:11434/v1 for Ollama. It needs no key.";

/** Send a request and return {ok, body}, so the server's reason for refusing can be shown. */
async function call(method, url, body) {
  const response = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { ok: response.ok, body: await response.json().catch(() => ({})) };
}
const refused = { ok: false, body: { error: "The server did not answer." } };

/** Open Mini Coder's window, or bring it to the front. */
export function openMiniCoder() {
  const win = openWindow({ id: "mini-coder", title: "Mini Coder", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  body.classList.add("mini-coder");
  body.innerHTML = `
    <div class="mini-coder-chat"></div>
    <footer class="mini-coder-foot">
      <div class="mini-coder-setup" role="group" aria-label="Provider, model, and folder">
        <span class="mini-coder-dot" aria-hidden="true"></span>
        <select aria-label="Provider"></select>
        <button type="button" data-action="add"></button>
        <button type="button" data-action="model" aria-haspopup="dialog" aria-expanded="false"></button>
        <button type="button" class="mini-coder-small" data-action="tune" aria-label="Model settings" title="Model settings: temperature, sampling, and reasoning">⚙</button>
        <button type="button" data-action="folder" aria-haspopup="dialog"></button>
        <button type="button" data-action="new">New chat</button>
      </div>
      <p class="mini-coder-note" role="status"></p>
    </footer>
    <section class="mini-coder-panel" role="dialog" hidden>
      <header><h3></h3><button type="button" class="mini-coder-panel-close" aria-label="Close" title="Close">×</button></header>
      <div class="mini-coder-panel-body"></div>
    </section>`;
  const chat = body.querySelector(".mini-coder-chat");
  const foot = body.querySelector(".mini-coder-foot");
  const note = body.querySelector(".mini-coder-note");
  const dot = body.querySelector(".mini-coder-dot");
  const providerSelect = body.querySelector("select");
  const button = (action) => body.querySelector(`[data-action="${action}"]`);

  // ---- The chat: a run drawn as a chat, or the composer of one that starts with its first message ----

  let run = null; // the run shown, as last seen
  let stopRun = null; // what stops drawing it
  let startedOn = null; // the model the workflow kept when that run was first shown here
  let place = null; // where that run works: {folder, root}, root holding the chats' own new folders
  let left = null; // the run New chat has just left, still listed for a moment
  let problem = ""; // why the last thing asked was refused

  const focusChat = () => chat.querySelector("textarea")?.focus();

  /** Whether the chat shown is in progress. */
  const going = () => Boolean(run && isActive(run));

  /** Show a run as the chat; what was typed and not sent stays in the box. */
  function showRun(initial, typed = chat.querySelector("textarea")?.value ?? "") {
    stopRun?.();
    const holder = document.createElement("div");
    chat.replaceChildren(holder);
    run = initial;
    startedOn = kept();
    readPlace(initial);
    stopRun = mountRun(holder, initial.id, { initial, chat: true, onRun: (latest) => {
      run = latest;
      draw();
    } });
    if (!typed) return;
    const textarea = chat.querySelector("textarea");
    textarea.value = typed;
    textarea.dispatchEvent(new Event("input"));
  }

  /** Read which folder a run works in, for the footer's note. */
  async function readPlace(shown) {
    place = null;
    const { environments, root } = await request("GET", "/api/environments").catch(() => ({ environments: [] }));
    const found = environments.find((item) => item.id === shown.environmentId);
    if (!found || run?.id !== shown.id) return;
    place = { folder: found.folder, root };
    draw();
  }

  function showFresh() {
    stopRun?.();
    stopRun = null;
    run = null;
    chat.innerHTML = `
      <div class="mini-coder-fresh">
        <div class="mini-coder-welcome">
          <h3>What do you want to build?</h3>
          <p>Say it in your own words. Mini Coder plans the work, hands it to helpers, and answers here. It works in the folder shown below.</p>
        </div>
        ${composerHtml()}
      </div>`;
    wireComposer(chat.querySelector(".run-composer"), { send: start, stop: () => {} }).set("send", "Describe what you want to build…");
    draw();
    focusChat();
  }

  /** The first message: what is missing is asked for, or the run is launched and the message goes to it. */
  let starting = false;
  async function start(text, attachments) {
    if (starting) return false;
    starting = true;
    problem = "";
    try {
      await answered();
      await checkFolder();
      if (setup().step !== "ready") {
        draw();
        askMissing();
        return false;
      }
      const name = defaultRunName(workflow.name);
      const saved = folder() ? await call("GET", "/api/environments").catch(() => refused) : null;
      const environment = launchPlace(folder(), saved?.body.environments ?? [], name);
      const launched = await call("POST", "/api/runs", { workflowId: workflow.id, name, logGroup: { name }, environment }).catch(() => refused);
      if (!launched.ok) {
        problem = launched.body.error ?? "The chat could not start.";
        draw();
        return false;
      }
      const sent = await call("POST", `/api/runs/${launched.body.id}/messages`, messageBody(text, attachments)).catch(() => refused);
      // A message that was refused stays in the box, to be sent again in the chat that has just opened.
      if (!sent.ok) problem = sent.body.error ?? "The message could not be sent.";
      showRun(sent.ok ? sent.body : launched.body, sent.ok ? "" : text);
      draw();
      document.dispatchEvent(new Event("runs-changed"));
      document.dispatchEvent(new Event("run-places-changed"));
      return sent.ok;
    } finally {
      starting = false;
    }
  }

  button("new").addEventListener("click", async () => {
    if (going()) {
      if (run.waitingOn.length && !(await confirmDialog({ title: "Start a new chat?", text: "Mini Coder is still working on this one. A new chat stops it. Its files stay, and the run stays in Advanced View.", confirm: "Stop it and start anew", cancel: "Keep working" }))) return;
      const stopped = await call("POST", `/api/runs/${run.id}/stop`).catch(() => refused);
      if (!stopped.ok) {
        problem = stopped.body.error ?? "The chat could not be stopped.";
        return draw();
      }
    }
    left = run.id;
    problem = "";
    showFresh();
    document.dispatchEvent(new Event("runs-changed"));
    askAgain();
  });

  // ---- The provider and the model ----

  let workflow = null;
  let providers = null; // null until first read
  let status = null;
  let vendors = [];
  let picked = null; // the provider picked here, before a model of it is chosen
  let asked = Promise.resolve();
  let asking = 0;

  const kept = () => workflow?.options?.model ?? null;
  const folder = () => workflow?.options?.folder ?? null;
  const folderName = (path) => path.split("/").filter(Boolean).at(-1) ?? path;
  let folderLost = false; // the chosen folder is gone or cannot be read
  const setup = () => chatSetup({ providers: providers ?? [], status, vendors, kept: kept(), picked, folderLost });

  /** Look whether the chosen folder is there: the server answers the nearest one that is. */
  async function checkFolder() {
    const path = folder();
    const answer = path ? await call("GET", `/api/folders?path=${encodeURIComponent(path)}`).catch(() => null) : null;
    if (path === folder()) folderLost = Boolean(path && answer && answer.body.path !== path);
  }

  /** Read the providers, what they serve, and the workflow's kept model, and draw what they answer. */
  function askAgain() {
    const turn = ++asking;
    const newest = () => turn === asking && body.isConnected;
    asked = (async () => {
      try {
        const [saved, workflows] = await Promise.all([request("GET", "/api/providers"), request("GET", "/api/workflows")]);
        if (!newest()) return;
        providers = saved.providers;
        workflow = workflows.workflows.find((item) => item.id === MINI_CODER_WORKFLOW) ?? null;
        if (run && !startedOn) startedOn = kept();
        if (!workflow) problem = "Mini Coder's workflow is not in this LittleWhale.";
        draw();
        const [states, models] = await Promise.all([request("GET", "/api/providers/status"), request("GET", "/api/models")]);
        if (!newest()) return;
        status = states;
        vendors = models.vendors;
        await checkFolder();
        if (!newest()) return;
      } catch (error) {
        console.warn("LittleWhale: could not read the providers and models.", error);
        if (newest()) problem = "The providers could not be read. Is LittleWhale's server running?";
      }
      draw();
    })();
    return asked;
  }

  /** Resolves once the latest look at the providers has its answers. */
  async function answered() {
    for (let look = null; look !== asked; ) {
      look = asked;
      await look;
    }
  }

  function draw() {
    const now = setup();
    const none = !providers?.length;
    button("new").hidden = !run;
    providerSelect.hidden = dot.hidden = none;
    button("add").hidden = !providers;
    button("add").textContent = none ? "Connect a model provider" : "+";
    button("add").className = none ? "primary" : "mini-coder-small";
    if (none) button("add").removeAttribute("aria-label");
    else button("add").setAttribute("aria-label", "Add a provider");
    button("add").title = none ? "" : "Add a provider";
    const options = (providers ?? []).map((item) => new Option(`${item.name}${status?.[item.id] && !status[item.id].online ? " (offline)" : ""}`, item.id));
    const key = JSON.stringify(options.map((option) => [option.value, option.text]));
    if (providerSelect.dataset.key !== key) {
      providerSelect.replaceChildren(...options);
      providerSelect.dataset.key = key;
    }
    if (now.provider) providerSelect.value = now.provider.id;
    dot.dataset.online = String(Boolean(status?.[now.provider?.id]?.online));
    button("model").hidden = none;
    button("model").disabled = !["model", "folder", "ready"].includes(now.step);
    button("model").textContent = now.model?.name ?? "Choose a model";
    button("model").classList.toggle("primary", now.step === "model" && now.models.length > 0);
    button("tune").hidden = !now.listed;
    button("folder").hidden = !workflow;
    button("folder").textContent = folder() ? folderName(folder()) : "New folder";
    button("folder").title = folder() ?? "Each chat works in a new folder of its own. Click to choose one.";
    button("folder").setAttribute("aria-label", `Working folder: ${button("folder").textContent}`);
    // While a run is shown, its composer is the run's; before that, sending waits for what is missing.
    const sendButton = chat.querySelector(".mini-coder-fresh .run-send");
    if (sendButton) sendButton.disabled = now.step !== "ready";
    drawNote(now);
  }

  function drawNote(now) {
    const actions = [];
    const action = (label, does) => {
      const el = Object.assign(document.createElement("button"), { type: "button", className: "harness-small-button", textContent: label });
      el.addEventListener("click", does);
      actions.push(el);
    };
    let text = problem;
    let kind = problem ? "problem" : "";
    if (!text && providers) {
      if (now.step === "provider") text = "Mini Coder needs a model. Connect a server on this computer, such as LM Studio or Ollama, or an online provider.";
      else if (now.step === "checking") text = `Asking ${now.provider.name} for its models…`;
      else if (now.step === "offline") {
        text = `${now.provider.name} is offline${offlineReason(now.reason)}.`;
        kind = "problem";
        action("Edit connection", () => showForm(now.provider));
        action("Check again", () => {
          status = null;
          draw();
          askAgain();
        });
      } else if (now.step === "model" && !now.models.length) {
        text = `${now.provider.name} lists no model Mini Coder can use${now.toolless ? ": it needs one that calls tools" : ". Load one there"}.`;
        kind = "problem";
        action("Check again", askAgain);
      } else if (now.step === "model") text = now.lost ? `${now.provider.name} no longer serves ${now.lost}. Choose another model.` : `Choose one of ${now.provider.name}'s models.`;
      else if (now.step === "folder") {
        text = `${folder()} cannot be found.`;
        kind = "problem";
        action("Choose another folder", showFolder);
        action("Use a new folder each chat", () => chooseFolder(null));
      } else if (going()) {
        const next = [];
        if (startedOn && !sameModel(startedOn, kept())) next.push(`This chat goes on with ${startedOn.name}. ${kept().name} answers from the next chat.`);
        if (place && folderChanges(folder(), place.folder, place.root)) next.push(`This chat goes on in ${folderName(place.folder)}. The next chat works in ${folder() ? folderName(folder()) : "a new folder"}.`);
        text = next.join(" ");
      }
    }
    const drawn = JSON.stringify([text, kind, now.provider?.id, actions.length]);
    if (note.dataset.drawn === drawn) return;
    note.dataset.drawn = drawn;
    note.dataset.kind = kind;
    note.hidden = !text;
    note.replaceChildren(text, ...actions);
  }
  const sameModel = (a, b) => a?.providerId === b?.providerId && a?.modelId === b?.modelId;

  /** Open what the chat waits for: the directory of providers, a provider's form, or its models. */
  function askMissing() {
    const now = setup();
    if (now.step === "provider") showDirectory();
    else if (now.step === "offline") showForm(now.provider);
    else if (now.step === "model" && now.models.length) showModels();
  }

  async function choose(entry) {
    problem = "";
    try {
      const options = await keepModel(MINI_CODER_WORKFLOW, entry);
      workflow = { ...workflow, options };
      picked = null;
    } catch {
      problem = "The model could not be kept.";
    }
    draw();
    closePanel();
  }

  /** Keep the folder the next chats work in; null gives each a new one. */
  async function chooseFolder(path) {
    problem = "";
    const answer = await call("PUT", `/api/workflows/${MINI_CODER_WORKFLOW}/options`, { folder: path }).catch(() => refused);
    if (answer.ok) {
      workflow = { ...workflow, options: answer.body };
      folderLost = false;
      document.dispatchEvent(new Event("workflows-changed"));
    } else problem = answer.body.error ?? "The folder could not be kept.";
    draw();
    closePanel();
  }

  /** A provider picked or added: its only model is taken as the choice, several are offered. */
  async function usePicked(id) {
    picked = id;
    draw();
    await answered();
    const now = setup();
    if (now.step !== "model") return closePanel();
    if (now.models.length === 1) return choose(now.models[0].entry);
    if (now.models.length) return showModels();
    closePanel();
  }

  providerSelect.addEventListener("change", () => usePicked(providerSelect.value));
  button("add").addEventListener("click", () => showDirectory());
  button("model").addEventListener("click", () => (panel.hidden || panel.dataset.shows !== "models" ? showModels() : closePanel()));
  button("folder").addEventListener("click", () => (panel.hidden || panel.dataset.shows !== "folder" ? showFolder() : closePanel()));
  button("tune").addEventListener("click", () => {
    const { listed } = setup();
    if (listed) openModelSettings(listed);
  });

  // ---- The panel over the chat ----

  const panel = body.querySelector(".mini-coder-panel");
  const panelBody = panel.querySelector(".mini-coder-panel-body");

  function openPanel(shows, title) {
    panel.dataset.shows = shows;
    panel.setAttribute("aria-label", title);
    panel.querySelector("h3").textContent = title;
    panelBody.className = "mini-coder-panel-body";
    panelBody.replaceChildren();
    panel.style.bottom = `${foot.offsetHeight}px`;
    panel.hidden = false;
    button("model").setAttribute("aria-expanded", String(shows === "models"));
  }
  function closePanel() {
    if (panel.hidden) return;
    panel.hidden = true;
    panelBody.replaceChildren();
    button("model").setAttribute("aria-expanded", "false");
    focusChat();
  }
  panel.querySelector(".mini-coder-panel-close").addEventListener("click", closePanel);
  panel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    // Escape closes the panel, not the window.
    event.stopPropagation();
    closePanel();
  });
  body.addEventListener("pointerdown", (event) => {
    if (panel.dataset.shows === "models" && !panel.contains(event.target) && !event.target.closest('[data-action="model"]')) closePanel();
  });

  function showModels() {
    const now = setup();
    openPanel("models", `${now.provider.name}'s models`);
    if (now.toolless) panelBody.append(hint(`${now.toolless} ${now.toolless === 1 ? "model does" : "models do"} not call tools, which Mini Coder needs, and ${now.toolless === 1 ? "is" : "are"} left out.`));
    const select = createSearchSelect({
      placeholder: "Search models by name or vendor",
      selected: now.model ? [modelOption(now.model)] : [],
      load: async () => now.models.map(({ entry }) => modelOption(entry)),
      onChange: ([option]) => {
        const chosen = option && now.models.find(({ entry }) => modelOption(entry).id === option.id);
        if (chosen) choose(chosen.entry);
      },
    });
    panelBody.append(select.element);
    select.element.querySelector("input").focus();
  }

  /** LittleWhale's folder picker, already open; its text field is left out (desktop.css). */
  function showFolder() {
    openPanel("folder", "Working folder");
    const error = Object.assign(document.createElement("p"), { className: "mini-coder-error" });
    error.setAttribute("role", "alert");
    const field = folderField({ value: folder() ?? "", onError: (text) => (error.textContent = text), onChange: () => chooseFolder(field.input.value) });
    field.element.querySelector('[data-picker="cancel"]').addEventListener("click", closePanel);
    const own = Object.assign(document.createElement("button"), { type: "button", className: "form-button", textContent: "A new folder each chat", hidden: !folder() });
    own.addEventListener("click", () => chooseFolder(null));
    panelBody.append(field.element, error, own);
    field.element.querySelector('[data-action="browse"]').click();
    panel.querySelector(".mini-coder-panel-close").focus();
  }

  function showDirectory() {
    openPanel("directory", "Connect a model provider");
    panelBody.append(hint("For a model on this computer, open Custom Provider."));
    fillPicker(panelBody, showForm);
  }

  /** A provider's form: it is saved, then asked for its models, and says why when it does not answer. */
  function showForm(provider) {
    openPanel("form", provider.name);
    const { form, save } = providerForm(provider, { submit: "Connect", back: "Back" });
    if (provider.kind === CUSTOM) form.querySelector(".provider-form-head").after(hint(LOCAL_HINT));
    const error = Object.assign(document.createElement("p"), { className: "mini-coder-error" });
    error.setAttribute("role", "alert");
    form.querySelector(".provider-form-buttons").before(error);
    const submit = form.querySelector('[type="submit"]');
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      submit.textContent = "Connecting…";
      error.textContent = "";
      try {
        const saved = await save({ strict: true });
        // Saving said so to every view, this one included, which looks at them again.
        await answered();
        if (!form.isConnected) return;
        const state = status?.[saved.id];
        if (state?.online) return await usePicked(saved.id);
        picked = saved.id;
        draw();
        error.textContent = `${saved.name} did not connect${offlineReason(state?.reason)}. It is saved; correct it and connect again.`;
      } catch {
        error.textContent = "This connection could not be saved. Check that the base URL starts with http:// or https://.";
      } finally {
        submit.disabled = false;
        submit.textContent = "Connect";
      }
    });
    form.querySelector('[data-action="delete"]').addEventListener("click", () => (provider.id ? closePanel() : showDirectory()));
    panelBody.append(form);
    form.elements[provider.kind === CUSTOM ? "baseURL" : "apiKey"].focus();
  }

  function hint(text) {
    return Object.assign(document.createElement("p"), { className: "provider-form-note", textContent: text });
  }

  // ---- Keeping up with what changes elsewhere ----

  showFresh();
  askAgain();
  // The chat in progress is shown wherever it was started: here before, or in Advanced View.
  const stopWatching = watchRuns((runs) => {
    const active = activeChat(runs);
    if (active && !going() && !starting && active.id !== left) showRun(active);
  });
  const events = ["providers-changed", "workflows-changed", "model-settings-changed"];
  for (const name of events) document.addEventListener(name, askAgain);
  setWindowCloseHandler(win, () => {
    stopWatching();
    stopRun?.();
    for (const name of events) document.removeEventListener(name, askAgain);
  });
}
