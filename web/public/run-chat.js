// What a run's chat shows, shared by a run's canvas (runs.js) and the Workflow Creator Wizard (wizard.js):
// messages rendered as Markdown, the typing line of a harness at work, the queue of messages the user wrote while
// harnesses worked (each with Steer and Delete), and the composer. The composer sends on the user's turn; while
// harnesses work it queues, and its stop button (or Escape) interrupts them. See web/README.md, "Runs".
import { renderMarkdown } from "/markdown.js";
import { LIMITS } from "/run.js";

const time = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** The composer's markup: a growing box, the stop button shown while harnesses work, and the send button. */
export function composerHtml() {
  return `<form class="run-composer" hidden>
    <textarea name="text" rows="1" maxlength="${LIMITS.text}" aria-label="Message"></textarea>
    <button type="button" class="run-stop" aria-label="Stop" title="Stop what the harnesses are doing (Escape)" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5"/></svg></button>
    <button type="submit" class="run-send" aria-label="Send"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg></button>
  </form>`;
}

/**
 * One message of the chat. `side` is "user" or "harness"; `avatar` an SVG, or null for none; `meta` the line above
 * the text, which is Markdown.
 */
export function messageItem({ side, avatar = null, meta, text, error = false, stopped = false, steer = false }) {
  const li = document.createElement("li");
  li.className = `run-message from-${side}${error ? " failed" : ""}${stopped ? " stopped" : ""}${steer ? " steer" : ""}`;
  li.innerHTML = `${avatar ? '<span class="run-message-avatar"></span>' : ""}<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text md"></div></div>`;
  if (avatar) li.querySelector(".run-message-avatar").innerHTML = avatar;
  li.querySelector(".run-message-meta").textContent = meta;
  li.querySelector(".run-message-text").append(renderMarkdown(text));
  return li;
}

/** The line of a harness at work, with what it is doing. */
export function typingItem({ avatar = null, meta }) {
  const li = document.createElement("li");
  li.className = "run-message from-harness working";
  li.innerHTML = `${avatar ? `<span class="run-message-avatar">${avatar}</span>` : ""}<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"><span class="run-typing"><i></i><i></i><i></i></span></div></div>`;
  li.querySelector(".run-message-meta").textContent = meta;
  return li;
}

/**
 * The messages waiting in a run's queue, after the chat: each says it goes when the turn comes back, with Steer
 * (send it to the working harnesses now) and Delete.
 */
export function queueItems(run, act) {
  return (run.queue ?? []).map((item) => {
    const li = document.createElement("li");
    li.className = "run-message from-user queued";
    li.innerHTML = `<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text md"></div><div class="run-queued-actions"><button type="button" class="run-chip" data-action="steer" title="Send it to the harnesses now: they read it at their next step">Steer</button><button type="button" class="run-chip" data-action="delete">Delete</button></div></div>`;
    li.querySelector(".run-message-meta").textContent = `Queued · ${time(item.at)} · goes when the turn comes back`;
    li.querySelector(".run-message-text").append(renderMarkdown(item.text));
    const steer = li.querySelector('[data-action="steer"]');
    steer.hidden = !(run.status === "running" && run.waitingOn.length);
    steer.addEventListener("click", () => act("POST", `/api/runs/${run.id}/queue/${item.id}/steer`));
    li.querySelector('[data-action="delete"]').addEventListener("click", () => act("DELETE", `/api/runs/${run.id}/queue/${item.id}`));
    return li;
  });
}

/** What the composer does for a run now: "send" on a user's turn, "queue" while harnesses work, else "none". */
export function composerMode(run) {
  if (run.status === "running" && run.turn) return "send";
  const hasUser = run.workflow.nodes.some((node) => node.kind === "user");
  if (hasUser && (run.status === "running" || run.status === "paused") && run.waitingOn.length) return "queue";
  return "none";
}

/**
 * Wire a composer: Enter sends (Shift+Enter breaks the line), the box grows with its text, and the stop button or
 * Escape calls `stop`. `send(text)` returns true when the text went, and the box empties.
 */
export function wireComposer(composer, { send, stop }) {
  const textarea = composer.elements.text;
  const stopButton = composer.querySelector(".run-stop");
  const fit = () => {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  };
  textarea.addEventListener("input", fit);
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      composer.requestSubmit();
    } else if (event.key === "Escape" && !stopButton.hidden) {
      event.preventDefault();
      event.stopPropagation();
      stop();
    }
  });
  stopButton.addEventListener("click", () => stop());
  composer.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = textarea.value.trim();
    if (!text) return;
    if (await send(text)) {
      textarea.value = "";
      fit();
    }
  });
  return {
    /** Show the composer for `mode`, with `placeholder`. */
    set(mode, placeholder) {
      composer.hidden = mode === "none";
      composer.dataset.mode = mode;
      stopButton.hidden = mode !== "queue";
      textarea.placeholder = placeholder;
    },
  };
}
