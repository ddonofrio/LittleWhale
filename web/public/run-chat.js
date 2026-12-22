// What a run's chat shows, shared by a run's canvas (runs.js) and the Workflow Creator Wizard (wizard.js):
// messages rendered as Markdown, the typing line of a harness at work, the approvals and questions harnesses ask
// (with a button for each choice), the queue of messages the user wrote while harnesses worked (each with Steer and
// Delete), and the composer. The composer sends on the user's turn; while
// harnesses work it queues, and its stop button (or Escape) interrupts them. See web/README.md, "Runs".
import { renderMarkdown } from "/markdown.js";
import { APPROVAL_LASTS, IMAGE_TYPES, LIMITS } from "/run.js";

/** How long an "always" lasts, in the user's words. */
const LASTS = { once: "for this call", turn: "until the agent's turn ends", environment: "in this folder, for every harness", engine: "everywhere, for every harness" };

const time = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * The composer's markup: the files attached, the commands offered after "/", a growing box, the attach button, the
 * stop button shown while harnesses work, and the send button.
 */
export function composerHtml() {
  return `<form class="run-composer" hidden>
    <ul class="run-attached" hidden></ul>
    <p class="run-attach-note" role="alert" hidden></p>
    <ul class="run-commands" role="listbox" aria-label="Commands" hidden></ul>
    <input type="file" class="run-attach-input" multiple hidden>
    <button type="button" class="run-attach" aria-label="Attach files" title="Attach images or text files"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 4.5 5.8 9.2a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4l-5 5a4.2 4.2 0 0 0 6 6l4.2-4.2"/></svg></button>
    <textarea name="text" rows="1" maxlength="${LIMITS.text}" aria-label="Message"></textarea>
    <button type="button" class="run-stop" aria-label="Stop" title="Stop what the harnesses are doing (Escape)" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5"/></svg></button>
    <button type="submit" class="run-send" aria-label="Send"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg></button>
  </form>`;
}

/**
 * One message of the chat. `side` is "user" or "harness"; `avatar` an SVG, or null for none; `meta` the line above
 * the text, which is Markdown.
 */
export function messageItem({ side, avatar = null, meta, text, error = false, stopped = false, steer = false, attachments = [], attachmentUrl = null }) {
  const li = document.createElement("li");
  li.className = `run-message from-${side}${error ? " failed" : ""}${stopped ? " stopped" : ""}${steer ? " steer" : ""}`;
  li.innerHTML = `${avatar ? '<span class="run-message-avatar"></span>' : ""}<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text md"></div></div>`;
  if (avatar) li.querySelector(".run-message-avatar").innerHTML = avatar;
  li.querySelector(".run-message-meta").textContent = meta;
  li.querySelector(".run-message-text").append(renderMarkdown(text));
  if (attachments.length) li.querySelector(".run-message-body").append(attachmentsElement(attachments, attachmentUrl));
  return li;
}

/** A message's attachments: each image shown, each text file named, each opening as it was attached. */
export function attachmentsElement(attachments, urlOf) {
  const box = document.createElement("div");
  box.className = "run-attachments";
  for (const item of attachments) {
    const link = document.createElement("a");
    link.className = `run-attachment ${item.kind}`;
    link.target = "_blank";
    link.rel = "noopener";
    if (urlOf) link.href = urlOf(item);
    link.title = item.name;
    if (item.kind === "image" && urlOf) {
      const image = document.createElement("img");
      image.src = urlOf(item);
      image.alt = item.name;
      image.loading = "lazy";
      link.append(image);
    } else link.textContent = `📄 ${item.name}`;
    box.append(link);
  }
  return box;
}

/** The line of a harness at work, with what it is doing. */
export function typingItem({ avatar = null, meta }) {
  const li = document.createElement("li");
  li.className = "run-message from-harness working";
  li.innerHTML = `${avatar ? `<span class="run-message-avatar">${avatar}</span>` : ""}<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text"><span class="run-typing"><i></i><i></i><i></i></span></div></div>`;
  li.querySelector(".run-message-meta").textContent = meta;
  return li;
}

/** What an approval asks, in the user's terms: which agent, which tool, on what, why, and until when. */
function approvalText(asked) {
  const who = asked.agentName ?? (asked.parent ? "A subagent" : "The agent");
  const on = asked.patterns?.length ? ` on ${asked.patterns.map((pattern) => `\`${pattern.replaceAll("`", "'")}\``).join(", ")}` : "";
  const lines = [`${who} asks to run **${asked.tool ?? "a tool"}**${on}.`];
  if (asked.reason) lines.push(asked.reason);
  if (asked.expiresAt) {
    const until = new Date(asked.expiresAt);
    if (!Number.isNaN(until.getTime())) lines.push(`_Unanswered, it is refused at ${until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}._`);
  }
  return lines.join("\n\n");
}

/** What became of an approval or questions, in a few words. */
function outcomeText(asked) {
  if (asked.outcome === "allowed") {
    const choice = asked.answer?.choice;
    if (choice === "always") return `Always allowed ${LASTS[asked.answer.lasts ?? asked.lasts] ?? ""}`.trim();
    return choice === "allow-rest-full" ? "Allowed for the rest of the turn" : "Allowed once";
  }
  if (asked.outcome === "rejected") return asked.answer?.feedback ? `Rejected: ${asked.answer.feedback}` : "Rejected";
  if (asked.outcome === "answered") {
    const picked = (asked.answer?.answers ?? []).flatMap((item) => [...item.selected, ...(item.custom ? [item.custom] : [])]);
    return picked.length ? `Answered: ${picked.join(", ")}` : "Answered";
  }
  if (asked.outcome === "expired") return "Expired: no answer came in time";
  return asked.outcome === "cancelled" ? "Cancelled" : "Closed";
}

/**
 * An approval or questions a harness asks, where it happened in the chat: what is asked, and buttons for the choices
 * (an approval: allow once, always, or reject; questions: their options and words of one's own), sent with
 * `act(method, url, body)`. Once answered, it says what became of it and offers nothing.
 */
export function interactionItem({ asked, runId, label, avatar = null, act }) {
  const li = document.createElement("li");
  li.className = `run-message from-harness run-ask${asked.outcome ? ` answered ${asked.outcome}` : ""}`;
  li.innerHTML = `${avatar ? `<span class="run-message-avatar">${avatar}</span>` : ""}<div class="run-message-body"><span class="run-message-meta"></span><div class="run-message-text md"></div></div>`;
  const body = li.querySelector(".run-message-body");
  const text = li.querySelector(".run-message-text");
  li.querySelector(".run-message-meta").textContent = `${label} ${asked.kind === "approval" ? "asks to go on" : "asks you"} · ${time(asked.at)}${asked.outcome ? ` · ${outcomeText(asked)}` : ""}`;
  const answer = (payload) => act("POST", `/api/runs/${runId}/interactions/${asked.id}`, payload);
  const chip = (caption, onClick, title = "") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "run-chip";
    button.textContent = caption;
    if (title) button.title = title;
    button.addEventListener("click", onClick);
    return button;
  };
  if (asked.kind === "approval") {
    text.append(renderMarkdown(approvalText(asked)));
    if (asked.outcome) return li;
    const actions = document.createElement("div");
    actions.className = "run-queued-actions run-ask-options";
    const offered = asked.choices ?? ["once", "reject"];
    const captions = {
      once: ["Allow once", "Let this call run"],
      always: ["Always allow", `Let calls like this run without asking${asked.always?.length ? `: ${asked.always.join(", ")}` : ""}`],
      "allow-rest-full": ["Allow the rest of the turn", "Let every call run until the agent's turn ends"],
      reject: ["Reject", "Refuse this call"],
    };
    // "Always" lasts as long as the approval says, unless the user picks another of the times it may last.
    let lasts = null;
    if (offered.includes("always")) {
      lasts = document.createElement("select");
      lasts.className = "run-ask-own run-ask-lasts";
      lasts.setAttribute("aria-label", "How long Always allow lasts");
      for (const value of APPROVAL_LASTS) lasts.append(new Option(LASTS[value], value, false, value === (asked.lasts ?? "once")));
    }
    let feedback = null;
    if (asked.feedback && offered.includes("reject")) {
      feedback = document.createElement("input");
      feedback.className = "run-ask-own";
      feedback.maxLength = LIMITS.feedback;
      feedback.placeholder = "Why reject? The agent reads this (optional)";
      feedback.setAttribute("aria-label", "Feedback with a rejection");
    }
    for (const choice of offered.filter((item) => captions[item])) {
      actions.append(
        chip(captions[choice][0], () => {
          const words = choice === "reject" ? feedback?.value.trim() : "";
          answer({ choice, ...(words ? { feedback: words } : {}), ...(choice === "always" && lasts ? { lasts: lasts.value } : {}) });
        }, captions[choice][1]),
      );
    }
    if (lasts) actions.append(lasts);
    body.append(actions);
    if (feedback) body.append(feedback);
    return li;
  }
  const picked = new Map();
  const words = new Map();
  for (const question of asked.questions ?? []) {
    const part = document.createElement("div");
    part.className = "run-ask-question";
    part.append(renderMarkdown([question.header ? `**${question.header}**` : "", question.question, question.detail ?? ""].filter(Boolean).join("\n\n")));
    text.append(part);
    if (asked.outcome) continue;
    picked.set(question.id, new Set());
    const options = document.createElement("div");
    options.className = "run-queued-actions run-ask-options";
    for (const option of question.options ?? []) {
      const button = chip(option.label, () => {
        const chosen = picked.get(question.id);
        if (!question.multiSelect) {
          chosen.clear();
          for (const other of options.querySelectorAll(".run-chip")) other.classList.remove("chosen");
        }
        if (chosen.has(option.label)) chosen.delete(option.label);
        else chosen.add(option.label);
        button.classList.toggle("chosen", chosen.has(option.label));
      }, option.description ?? "");
      options.append(button);
    }
    const own = document.createElement("input");
    own.className = "run-ask-own";
    own.placeholder = question.options?.length ? "Or say it in your own words" : "Your answer";
    own.setAttribute("aria-label", `Answer to: ${question.question}`);
    words.set(question.id, own);
    part.append(options, own);
  }
  if (asked.outcome) return li;
  const actions = document.createElement("div");
  actions.className = "run-queued-actions";
  actions.append(
    chip("Send", () => answer({ answers: [...picked].map(([id, chosen]) => ({ id, selected: [...chosen], ...(words.get(id).value.trim() ? { custom: words.get(id).value.trim() } : {}) })) })),
    chip("Dismiss", () => answer({ cancelled: true }), "Answer nothing: the agent is told you dismissed it"),
  );
  body.append(actions);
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

/** Bytes of a file's start read to tell text from binary. */
const SNIFF_BYTES = 8000;

/**
 * Read a file the user attaches: an image a model reads as `{kind: "image", name, mimeType, data}` (base64), a text
 * file as `{kind: "text", name, text}`; anything else, or one too large, as `{error}`, a sentence.
 * @param {File} file
 */
export async function readAttachment(file) {
  if (IMAGE_TYPES.includes(file.type)) {
    if (file.size > LIMITS.imageBytes) return { error: `${file.name} is larger than ${LIMITS.imageBytes / 1024 / 1024} MB, so it cannot be attached.` };
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { kind: "image", name: file.name, mimeType: file.type, data: btoa(binary) };
  }
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  if (file.type.startsWith("image/") || head.includes(0)) return { error: `${file.name} is neither an image (PNG, JPEG, GIF, WebP) nor a text file, so it cannot be attached.` };
  const text = await file.text();
  if (text.length > LIMITS.fileChars) return { error: `${file.name} is longer than ${LIMITS.fileChars / 1024 / 1024} MB of text, so it cannot be attached.` };
  return { kind: "text", name: file.name, text };
}

/** A message as the server takes it (`POST /api/runs/<id>/messages`), from its text and the files read for it. */
export function messageBody(text, attachments = []) {
  const images = attachments.filter((item) => item.kind === "image").map(({ name, mimeType, data }) => ({ name, mimeType, data }));
  const files = attachments.filter((item) => item.kind === "text").map(({ name, text: content }) => ({ name, text: content }));
  return { text, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) };
}

/** The commands that match what the user typed after "/", or none once a space ends the name. */
export function matchingCommands(commands, text) {
  const match = /^\/([a-z0-9_-]*)$/.exec(text);
  if (!match) return [];
  return commands.filter((command) => command.name.startsWith(match[1]));
}

/**
 * Wire a composer: Enter sends (Shift+Enter breaks the line), the box grows with its text, and the stop button or
 * Escape calls `stop`. Files attach with the attach button or by dropping them; typing "/" offers the commands of
 * `commands()` (a promise of `[{name, usage, description}]`), picked with the arrows and Enter or Tab, or a click.
 * `send(text, attachments)` returns true when the message went, and the box empties.
 */
export function wireComposer(composer, { send, stop, commands = async () => [] }) {
  const textarea = composer.elements.text;
  const stopButton = composer.querySelector(".run-stop");
  const attachedList = composer.querySelector(".run-attached");
  const attachNote = composer.querySelector(".run-attach-note");
  const fileInput = composer.querySelector(".run-attach-input");
  const commandList = composer.querySelector(".run-commands");
  let attached = [];
  let offered = [];
  let active = 0;
  let known = null;
  const fit = () => {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  };
  const say = (text) => {
    attachNote.textContent = text;
    attachNote.hidden = !text;
  };
  const drawAttached = () => {
    attachedList.replaceChildren(
      ...attached.map((item, index) => {
        const li = document.createElement("li");
        li.className = "run-attached-item";
        li.append(Object.assign(document.createElement("span"), { textContent: `${item.kind === "image" ? "🖼" : "📄"} ${item.name}` }));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Remove ${item.name}`);
        remove.addEventListener("click", () => {
          attached.splice(index, 1);
          drawAttached();
        });
        li.append(remove);
        return li;
      }),
    );
    attachedList.hidden = !attached.length;
  };
  const attach = async (files) => {
    const refused = [];
    for (const file of files) {
      if (attached.length >= LIMITS.attachments) {
        refused.push(`At most ${LIMITS.attachments} files go with one message.`);
        break;
      }
      const read = await readAttachment(file);
      if (read.error) refused.push(read.error);
      else attached.push(read);
    }
    say(refused.join(" "));
    drawAttached();
  };
  composer.querySelector(".run-attach").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    attach([...fileInput.files]);
    fileInput.value = "";
  });
  composer.addEventListener("dragover", (event) => event.preventDefault());
  composer.addEventListener("drop", (event) => {
    event.preventDefault();
    attach([...(event.dataTransfer?.files ?? [])]);
  });

  const drawCommands = () => {
    commandList.replaceChildren(
      ...offered.map((command, index) => {
        const li = document.createElement("li");
        li.className = "run-command";
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(index === active));
        const name = document.createElement("span");
        name.className = "run-command-usage";
        name.textContent = command.usage ?? `/${command.name}`;
        const detail = document.createElement("span");
        detail.className = "run-command-detail";
        detail.textContent = command.description ?? "";
        li.append(name, detail);
        li.addEventListener("mousedown", (event) => {
          event.preventDefault();
          pick(command);
        });
        return li;
      }),
    );
    commandList.hidden = !offered.length;
  };
  const pick = (command) => {
    textarea.value = `/${command.name} `;
    offered = [];
    drawCommands();
    textarea.focus();
    fit();
  };
  const offer = async () => {
    if (!textarea.value.startsWith("/")) {
      known = null;
      if (offered.length) {
        offered = [];
        drawCommands();
      }
      return;
    }
    known ??= commands().catch(() => []);
    const list = await known;
    offered = matchingCommands(list, textarea.value);
    active = Math.min(active, Math.max(0, offered.length - 1));
    drawCommands();
  };
  textarea.addEventListener("input", fit);
  textarea.addEventListener("input", offer);
  textarea.addEventListener("blur", () => {
    offered = [];
    drawCommands();
  });
  textarea.addEventListener("keydown", (event) => {
    if (offered.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      active = (active + (event.key === "ArrowDown" ? 1 : -1) + offered.length) % offered.length;
      drawCommands();
      return;
    }
    if (offered.length && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !event.isComposing))) {
      event.preventDefault();
      pick(offered[active]);
      return;
    }
    if (offered.length && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      offered = [];
      drawCommands();
      return;
    }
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
    if (!text && !attached.length) return;
    if (await send(text, attached)) {
      textarea.value = "";
      attached = [];
      drawAttached();
      say("");
      fit();
    }
  });
  return {
    /** Show the composer for `mode`, with `placeholder`. */
    set(mode, placeholder, { attachments = true } = {}) {
      composer.querySelector(".run-attach").hidden = !attachments;
      composer.hidden = mode === "none";
      composer.dataset.mode = mode;
      stopButton.hidden = mode !== "queue";
      textarea.placeholder = placeholder;
    },
  };
}
