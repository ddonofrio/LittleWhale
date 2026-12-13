// Self-Improvement's window, opened by its desktop icon and the Workspace overview. The user picks the model every
// Self-Improvement agent runs on (checked at once, as in the wizard: tool calls and a context window of at least
// 32K tokens), sees which folders it uses, and starts it. The server copies LittleWhale's code into a working copy
// and sets it up the first time, which the window follows; then it launches the run, and the window closes on the
// run's canvas. While its run is in progress, the icon opens that canvas instead. See web/README.md,
// "Self-Improvement".
import { isActive } from "/run.js";
import { openRunView } from "/runs.js";
import { closeWindow, openWindow } from "/window.js";
import { MODEL_FIELDS, call, pickModel } from "/wizard.js";

const desktop = () => document.getElementById("desktop");
const WINDOW_ID = "self-improvement";
/** How often the window asks how the preparation is going, in milliseconds. */
const POLL = 2000;
/** What the window says while each step of the preparation runs. */
const STEPS = {
  clone: "Copying the code…",
  setup: "Installing its dependencies… (about a minute)",
  launch: "Starting the run…",
};

/** Self-Improvement's desktop icon: a loop arrow around an upward arrow. */
export function selfImprovementSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <path d="M52 32a20 20 0 1 1-6-14.3" fill="none" stroke="#BDAAF1" stroke-width="5" stroke-linecap="round"/>
    <path d="M47 6v12H35" fill="none" stroke="#BDAAF1" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="12" fill="#3B21A0" stroke="#BDAAF1" stroke-width="2"/>
    <path d="M32 40V25M26 30l6-6 6 6" fill="none" stroke="#3DDC84" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

/** Open Self-Improvement's window, or its run's canvas while its run is in progress. */
export async function openSelfImprovement() {
  const state = (await call("GET", "/api/self-improvement")).body;
  if (state.run && isActive(state.run)) return openRunView(state.run.id, state.run);
  const win = openWindow({ id: WINDOW_ID, title: "Self-Improvement", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(420, Math.min(680, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(360, Math.min(640, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("wizard-body", "self-improvement-body");
  show(win, body, state);
}

function show(win, body, state) {
  const minContext = state.minContext ?? 32000;
  body.innerHTML = `
    <form class="provider-form wizard-form">
      <div class="wizard-fields">
        <h3 class="finder-title">Choose a model</h3>
        <p class="wizard-intro">Self-Improvement improves LittleWhale itself, one change at a time: its agents find an improvement, check the open pull requests, implement it test-first, test it, and publish it as a pull request, then start the next. Pick the model they run on. It needs tool calling and a context window of at least ${minContext.toLocaleString("en")} tokens.</p>
        ${MODEL_FIELDS}
        <dl class="self-improvement-places">
          <dt>LittleWhale's source folder</dt><dd><code data-place="source"></code>Where the code comes from and where each pull request's branch goes.</dd>
          <dt>Working copy</dt><dd><code data-place="workingCopy"></code>Where the agents work; your source folder is never changed.</dd>
          <dt>Pull requests</dt><dd><code data-place="pullRequests"></code>One record per pull request.</dd>
        </dl>
        <p class="wizard-intro">It runs until you stop it, and spends tokens all the while.</p>
        <p class="wizard-intro self-improvement-progress" aria-live="polite" hidden></p>
        <p class="wizard-error" hidden></p>
      </div>
      <div class="provider-form-buttons">
        <button type="button" class="form-button" data-action="recheck" hidden>Check Again</button>
        <button type="submit" class="form-button primary" disabled>Start Self-Improvement</button>
      </div>
    </form>`;
  const form = body.querySelector("form");
  form.querySelector('[data-place="source"]').textContent = state.source ?? "";
  form.querySelector('[data-place="workingCopy"]').textContent = state.workingCopy?.folder ?? "";
  form.querySelector('[data-place="pullRequests"]').textContent = state.pullRequests ?? "";
  const progress = form.querySelector(".self-improvement-progress");
  const error = form.querySelector(".wizard-error");
  const start = form.querySelector('[type="submit"]');
  let model = null;
  let busy = false;

  /** Show the preparation: its step while it runs, its error with Try Again when it failed. */
  function follow(preparing) {
    busy = Boolean(preparing && !preparing.error);
    progress.hidden = !busy;
    progress.textContent = busy ? STEPS[preparing.step] ?? "Preparing the working copy…" : "";
    error.hidden = !preparing?.error;
    error.textContent = preparing?.error ?? "";
    start.textContent = preparing?.error ? "Try Again" : "Start Self-Improvement";
    start.disabled = busy || !model;
    form.elements.model.disabled = busy || form.elements.model.options.length < 2;
    (busy ? progress : preparing?.error ? error : null)?.scrollIntoView({ block: "nearest" });
    if (busy) setTimeout(poll, POLL);
  }

  /**
   * Ask how the preparation is going, until it fails or its run is launched; stop when the window closes. When the
   * server does not answer, say so and ask again: the preparation goes on without the window.
   */
  async function poll() {
    if (!win.isConnected) return;
    const answer = await call("GET", "/api/self-improvement").catch(() => null);
    if (!win.isConnected) return;
    if (!answer?.ok) {
      progress.hidden = false;
      progress.textContent = "The server did not answer; asking again…";
      return void setTimeout(poll, POLL);
    }
    const { run, preparing } = answer.body;
    if (!preparing && run && isActive(run)) return opened(run);
    follow(preparing ?? null);
  }

  function opened(run) {
    closeWindow(WINDOW_ID);
    document.dispatchEvent(new Event("runs-changed"));
    openRunView(run.id, run);
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (start.disabled || !model) return;
    start.disabled = true;
    error.hidden = true;
    const answer = await call("POST", "/api/self-improvement", { providerId: model.providerId, modelId: model.modelId }).catch(() => ({ ok: false, body: {} }));
    if (answer.ok && answer.body.run) return opened(answer.body.run);
    if (answer.ok && answer.body.preparing) return follow(answer.body.preparing);
    // Another start may be preparing the working copy, or its run may be in progress: follow it instead.
    const state = (await call("GET", "/api/self-improvement").catch(() => null))?.body;
    if (state?.run && isActive(state.run)) return opened(state.run);
    if (state?.preparing && !state.preparing.error) return follow(state.preparing);
    follow(null);
    error.textContent = answer.body.error ?? "The server did not answer.";
    error.hidden = false;
  });

  pickModel(form, {
    checkUrl: "/api/self-improvement/check",
    minContext,
    model: state.model,
    reload: () => show(win, body, state),
    onCheck: (checked) => {
      model = checked;
      start.disabled = busy || !model;
    },
  }).then(() => follow(state.preparing));
}
