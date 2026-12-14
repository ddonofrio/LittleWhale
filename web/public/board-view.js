// A Kanban board's window: its columns in order (Feedback and Cancelled, which stand apart, last), each with its
// cards; a status line (every call in progress, each with a button that opens its run, the work folders being set up,
// or what the board waits for, that it is paused, or its problem, with "Make it a repository…" when its folder holds
// files and is not one), with a line under it for each ticket that waits and why while a slot is free; New ticket,
// whose form asks for a story's four parts, Pause or Resume, and Settings. A card shows its ticket's id, type, title, who has it, and a
// mark when it waits for the person; a click opens the ticket's window. A card moves by the browser's own drag and
// drop between columns, or by the button on the card, whose menu lists what the rules let the person do with it, so
// touch and keyboard users can do all a drag does. A drop or a menu entry sends the action with the ticket's
// revision, and the columns are drawn again from the server's answer, never moved by hand here. A refusal's sentence
// shows at the top of the column the person is acting in. Opening a board whose teams' workflows need a model asks
// for those models first: one field for every team, then each workflow's Model field, and keeps each choice as the
// workflow's option.
// Everything the person may do comes from board.js through board-display.js; this file holds no rule.
import { request } from "/api.js";
import { boardUrl, call, inspectFolder, makeRepository, refusalOf, setPaused, sendAction, watchBoard } from "/board-client.js";
import { answerMakeQuestion, cardOf, columnsInOrder, dropAction, everyTeamModel, gateChange, modelGate, newTicketAction, pauseLabel, statusLine, teamsLackingModel, ticketActions, ticketsByColumn } from "/board-display.js";
import { confirmDialog, formDialog } from "/dialog.js";
import { openMenu } from "/menu.js";
import { DEFS } from "/providers.js";
import { openRunView } from "/run-view.js";
import { openTicket, perform } from "/ticket-view.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";
import { keepModel, modelField, needsModel } from "/workflow-model.js";
import { LIMITS } from "/board.js";

const desktop = () => document.getElementById("desktop");
const NOTICE_MS = 15000;

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** Where a menu opens for a button: just under it, in the desktop's coordinates. */
export function menuPoint(button) {
  const rect = button.getBoundingClientRect();
  const host = desktop().getBoundingClientRect();
  return { x: rect.left - host.left, y: rect.bottom - host.top };
}

/** Open a board's window, by its id; it is brought to the front when it is already open. */
export function openBoard(id, name = "Board") {
  const win = openWindow({ id: `board-${id}`, title: name, host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(480, Math.min(1320, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(320, Math.min(800, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("board-body");
  body.innerHTML = `<p class="board-loading provider-form-note" role="status">Loading the board…</p>`;
  let stop = null;
  let closed = false;
  let latest = 0; // numbers each look at the models, so an answer older than a newer one is dropped
  let shown = null; // the ids of the workflows the model step shows, or null while it is not drawn
  const deleted = (event) => {
    if (event.detail?.id === id) closeWindow(`board-${id}`);
  };
  setWindowCloseHandler(win, () => {
    closed = true;
    stop?.();
    document.removeEventListener("workflows-changed", gate);
    document.removeEventListener("board-deleted", deleted);
  });
  document.addEventListener("board-deleted", deleted);

  // First the teams whose workflow needs a model; the board shows once none is missing.
  async function gate() {
    const mine = ++latest;
    let board;
    let workflows;
    try {
      const answer = await call("GET", boardUrl(id));
      if (!answer.ok) throw new Error(refusalOf(answer));
      board = answer.body;
      workflows = (await request("GET", "/api/workflows")).workflows;
    } catch (error) {
      if (!closed && !stop && mine === latest) body.replaceChildren(element("p", "run-error", `The board could not be opened. ${error.message}`));
      return;
    }
    // Once the board shows, or a newer look was started, this answer has nothing left to do.
    if (closed || stop || mine !== latest) return;
    setWindowTitle(win, board.name);
    const { lacking } = teamsLackingModel(board, workflows, needsModel);
    const change = gateChange(shown, lacking);
    if (change === "board") {
      document.removeEventListener("workflows-changed", gate);
      shown = null;
      stop = showBoard(win, body, id);
      return;
    }
    if (change === "trim") trimGate(body, lacking);
    else showGate(body, board, lacking);
    shown = lacking.map((item) => item.workflow.id);
  }
  document.addEventListener("workflows-changed", gate);
  gate();
}

/** The model step drawn already: drop the fields of the workflows that have their model now. */
function trimGate(body, lacking) {
  const left = new Set(lacking.map((item) => item.workflow.id));
  for (const section of body.querySelectorAll("[data-gate-workflow]")) if (!left.has(section.dataset.gateWorkflow)) section.remove();
  const { every } = modelGate(lacking);
  const field = body.querySelector("[data-gate-every]");
  if (!every) field?.remove();
  else if (field) field.querySelector(".provider-form-note").textContent = every.note;
}

/** Keep one model for several workflows at once; the workflows are told changed once, when all are kept. */
async function keepModels(workflowIds, model) {
  try {
    for (const workflowId of workflowIds) await request("PUT", `/api/workflows/${workflowId}/options`, { model });
  } finally {
    document.dispatchEvent(new Event("workflows-changed"));
  }
}

/** The models a board's teams lack: one Model field per workflow that needs one, each kept as soon as it is chosen. */
function showGate(body, board, lacking) {
  body.classList.add("provider-form-body");
  const form = element("form", "provider-form board-gate");
  form.addEventListener("submit", (event) => event.preventDefault());
  form.append(
    element("h3", "run-title", `${board.name} needs models`),
    element("p", "provider-form-note", "These teams run workflows whose agents have no model of their own. Choose one model for every team, or a model for each workflow; it is kept as that workflow's option, and the board opens once none is missing."),
  );
  const error = element("p", "run-error");
  error.setAttribute("role", "alert");
  const { every, each } = modelGate(lacking);
  if (every) {
    // The Model field of the first workflow, worded for all of them: its choice is kept for every one listed.
    const section = element("section", "board-gate-workflow board-gate-every");
    section.dataset.gateEvery = "";
    const field = modelField({ ...each[0].workflow, options: {} }, {
      onChange: async (model) => {
        error.textContent = "";
        if (!model) return;
        try {
          // Kept for the workflows that lack a model now, not those the step was drawn with: never over one chosen below.
          const workflows = (await request("GET", "/api/workflows")).workflows;
          await keepModels(everyTeamModel(board, workflows, needsModel), model);
        } catch (failure) {
          error.textContent = `The model could not be kept for every team (${failure.message}).`;
        }
      },
    });
    field.element.querySelector("legend").textContent = every.label;
    field.element.querySelector(".provider-form-note").textContent = every.note;
    section.append(field.element);
    form.append(section);
  }
  for (const { workflow, teams } of each) {
    const section = element("section", "board-gate-workflow");
    section.dataset.gateWorkflow = workflow.id;
    section.append(element("h4", "", `${workflow.name}`), element("p", "provider-form-note", `Run by: ${teams.join(", ")}.`));
    const field = modelField(workflow, {
      onChange: async (model) => {
        error.textContent = "";
        if (!model) return;
        try {
          await keepModel(workflow.id, model);
        } catch (failure) {
          error.textContent = `The model could not be kept (${failure.message}).`;
        }
      },
    });
    section.append(field.element);
    form.append(section);
  }
  form.append(error);
  body.replaceChildren(form);
}

/** The board itself, followed by polling; answers the function that stops following it. */
function showBoard(win, body, id) {
  body.classList.remove("provider-form-body");
  body.innerHTML = `
    <div class="board-bar">
      <div class="board-status" role="status"><span class="board-status-text"></span><span class="board-status-runs"></span><button type="button" class="form-button board-status-make" hidden>Make it a repository…</button><ul class="board-status-details" hidden></ul></div>
      <div class="board-buttons">
        <button type="button" class="form-button primary" data-action="new">New ticket</button>
        <button type="button" class="form-button" data-action="pause">Pause</button>
        <button type="button" class="form-button" data-action="settings">Settings</button>
      </div>
    </div>
    <p class="run-error board-error" role="alert"></p>
    <div class="board-columns"></div>`;
  const columnsEl = body.querySelector(".board-columns");
  const statusText = body.querySelector(".board-status-text");
  const statusRuns = body.querySelector(".board-status-runs");
  const statusMake = body.querySelector(".board-status-make");
  const statusDetails = body.querySelector(".board-status-details");
  const pauseButton = body.querySelector('[data-action="pause"]');
  const error = body.querySelector(".board-error");
  let view = null; // { board, state, pump }
  let dragged = null; // the ticket being dragged
  let dragging = false; // a card is being dragged: its node must stay until the drag ends
  let held = false; // a redraw that waits for the drag to end
  const notices = new Map(); // column id → { text, at, timer }

  // A refusal's sentence stays NOTICE_MS, then goes, whether or not the board changes meanwhile.
  function notify(columnId, text) {
    clearTimeout(notices.get(columnId)?.timer);
    const timer = setTimeout(() => {
      notices.delete(columnId);
      const column = columnsEl.querySelector(`[data-column="${CSS.escape(columnId)}"]`);
      if (column) drawNotice(column, columnId);
    }, NOTICE_MS);
    notices.set(columnId, { text, at: Date.now(), timer });
    const column = columnsEl.querySelector(`[data-column="${CSS.escape(columnId)}"]`);
    if (column) drawNotice(column, columnId, true);
  }
  function drawNotice(column, columnId, scroll = false) {
    const notice = column.querySelector(".board-column-notice");
    const entry = notices.get(columnId);
    const fresh = entry && Date.now() - entry.at < NOTICE_MS;
    notice.textContent = fresh ? entry.text : "";
    notice.hidden = !fresh;
    if (fresh && scroll) column.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  async function act(ticket, entry, columnId) {
    const refusal = await perform(id, ticket, entry, view.board);
    if (refusal) notify(columnId, refusal);
  }

  function card(ticket) {
    const shown = cardOf(view.board, ticket);
    const li = element("li", `board-card${shown.waits ? " waits" : ""}`);
    li.dataset.ticket = ticket.id;
    li.draggable = true;
    const open = element("button", "board-card-open");
    open.type = "button";
    const head = element("span", "board-card-head");
    head.append(element("span", "board-card-id", shown.id), element("span", "board-card-type", shown.type));
    open.append(head, element("strong", "board-card-title", shown.title));
    const foot = element("span", "board-card-foot");
    foot.append(element("span", "board-card-who", shown.who));
    if (shown.waits) foot.append(element("span", "board-card-waits", "Waits for you"));
    open.append(foot);
    open.addEventListener("click", () => openTicket(id, ticket.id));
    const menu = element("button", "board-card-menu", "⋯");
    menu.type = "button";
    menu.setAttribute("aria-haspopup", "menu");
    menu.setAttribute("aria-label", `Actions for ${ticket.id}`);
    menu.title = "Move or act on this ticket";
    menu.addEventListener("click", () => {
      const entries = ticketActions(view.board, view.state, ticket);
      // Focus goes back to the card's button before acting, so the redraw that follows keeps it on this card.
      const back = () => columnsEl.querySelector(`[data-ticket="${CSS.escape(ticket.id)}"] .board-card-menu`)?.focus({ preventScroll: true });
      const items = [{ label: "Open", action: () => openTicket(id, ticket.id) }, ...entries.map((entry) => ({ label: entry.label, action: () => (back(), act(ticket, entry, ticket.column)) }))];
      openMenu({ host: desktop(), at: menuPoint(menu), items });
    });
    li.addEventListener("dragstart", (event) => {
      dragged = ticket;
      dragging = true;
      event.dataTransfer.setData("text/plain", ticket.id);
      event.dataTransfer.effectAllowed = "move";
      li.classList.add("dragging");
    });
    li.addEventListener("dragend", () => {
      dragged = null;
      dragging = false;
      li.classList.remove("dragging");
      for (const column of columnsEl.querySelectorAll(".drop-target")) column.classList.remove("drop-target");
      if (held) draw();
    });
    li.append(open, menu);
    return li;
  }

  function column(info, tickets) {
    const section = element("section", `board-column${info.apart ? " apart" : ""}`);
    section.dataset.column = info.id;
    section.setAttribute("aria-label", info.name);
    const title = element("h3", "board-column-title", info.name);
    title.append(element("span", "board-column-count", String(tickets.length)));
    const notice = element("p", "board-column-notice");
    notice.setAttribute("role", "alert");
    const list = element("ul", "board-cards");
    list.append(...tickets.map(card));
    section.append(title, notice, list);
    drawNotice(section, info.id);
    // A drop sends a move; the columns are drawn again from the answer, so nothing here moves the card itself.
    section.addEventListener("dragover", (event) => {
      if (!dragged || dragged.column === info.id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      section.classList.add("drop-target");
    });
    section.addEventListener("dragleave", (event) => {
      if (!section.contains(event.relatedTarget)) section.classList.remove("drop-target");
    });
    section.addEventListener("drop", async (event) => {
      event.preventDefault();
      section.classList.remove("drop-target");
      const ticket = dragged;
      dragged = null;
      const body = ticket && dropAction(ticket, info.id);
      if (!body) return;
      const answer = await sendAction(id, body);
      if (answer.refusal) notify(info.id, answer.refusal);
    });
    return section;
  }

  function draw() {
    const { board, state, pump } = view;
    setWindowTitle(win, board.name);
    const status = statusLine(board, state, pump);
    statusText.textContent = status.until ? `${status.text} Tries again at ${new Date(status.until).toLocaleTimeString([], { timeStyle: "short" })}.` : status.text;
    body.querySelector(".board-status").dataset.kind = status.kind;
    statusDetails.replaceChildren(...(status.details ?? []).map((line) => element("li", "", line)));
    statusDetails.hidden = !status.details?.length;
    // One button per call in progress, kept while the same runs go on, so a redraw does not take the focus from it.
    const runs = JSON.stringify(status.runs);
    if (statusRuns.dataset.runs !== runs) {
      statusRuns.dataset.runs = runs;
      statusRuns.replaceChildren(...status.runs.map((entry) => {
        const button = element("button", "form-button board-status-run", entry.label);
        button.type = "button";
        button.addEventListener("click", () => openRunView(entry.run));
        return button;
      }));
    }
    statusMake.hidden = status.ask !== "make";
    statusMake.onclick = status.ask === "make" ? () => makeHere(status.folder) : null;
    pauseButton.textContent = pauseLabel(state);
    // The columns are drawn anew; while a card is dragged that waits for the drag's end, or the drag would lose its card.
    if (dragging) {
      held = true;
      return;
    }
    held = false;
    // Keep where the person is: the focused card's button (found again by its ticket), and every column's scroll.
    const focused = columnsEl.contains(document.activeElement) ? document.activeElement : null;
    const focus = focused?.closest("[data-ticket]") ? { ticket: focused.closest("[data-ticket]").dataset.ticket, menu: focused.classList.contains("board-card-menu") } : null;
    const scrolls = new Map([...columnsEl.querySelectorAll("[data-column]")].map((section) => [section.dataset.column, section.querySelector(".board-cards").scrollTop]));
    const scroll = columnsEl.scrollLeft;
    const grouped = ticketsByColumn(board, state);
    columnsEl.replaceChildren(...columnsInOrder(board).map((info) => column(info, grouped.get(info.id) ?? [])));
    columnsEl.scrollLeft = scroll;
    for (const section of columnsEl.querySelectorAll("[data-column]")) section.querySelector(".board-cards").scrollTop = scrolls.get(section.dataset.column) ?? 0;
    if (focus) {
      const card = columnsEl.querySelector(`[data-ticket="${CSS.escape(focus.ticket)}"]`);
      card?.querySelector(focus.menu ? ".board-card-menu" : ".board-card-open").focus({ preventScroll: true });
    }
  }

  // The question the status line asks when the board's folder holds files and is not a repository: the settings' own.
  async function makeHere(folder) {
    error.textContent = await answerMakeQuestion(folder, id, { inspect: inspectFolder, confirm: confirmDialog, make: makeRepository });
  }

  body.querySelector('[data-action="new"]').addEventListener("click", async () => {
    if (!view) return;
    const values = await formDialog({
      title: "New ticket",
      text: "A story in Backlog, written as a user story in four parts: the teams take it from there.",
      fields: [
        { name: "title", label: "Title", required: true, maxLength: LIMITS.title },
        { name: "story", label: "Story: As <who>, I want <what>, so that <why>", multiline: true, required: true, maxLength: LIMITS.description },
        { name: "builds", label: "Builds: which part of the story this ticket builds", multiline: true, maxLength: LIMITS.description },
        { name: "untouched", label: "Not touched: what is not to be touched", multiline: true, maxLength: LIMITS.description },
        { name: "accepted", label: "Accepted when: what the user can do or see when it is done", multiline: true, required: true, maxLength: LIMITS.description },
      ],
      confirm: "Create",
    });
    if (!values) return;
    const action = newTicketAction(view.board, values);
    const answer = await sendAction(id, action);
    if (answer.refusal) notify(action.column, answer.refusal);
  });
  pauseButton.addEventListener("click", async () => {
    if (!view) return;
    error.textContent = (await setPaused(id, !view.state.paused)) ?? "";
  });
  body.querySelector('[data-action="settings"]').addEventListener("click", async () => {
    const { openBoardSettings } = await import("/board-settings.js");
    openBoardSettings(id);
  });

  return watchBoard(id, (next) => {
    if (next.error) {
      error.textContent = `The board could not be read. ${next.error}`;
      return;
    }
    error.textContent = "";
    view = next;
    draw();
  });
}

/** A board's icon: three columns with cards on them. */
export function boardSvg() {
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${DEFS}
    <rect x="9" y="9" width="50" height="46" rx="3" fill="#3B21A0" stroke="#7A63D0"/>
    <rect x="6" y="6" width="50" height="46" rx="3" fill="url(#lw-face)" stroke="#F0ECFC"/>
    <path d="M22.5 12v34M39.5 12v34" stroke="#7A63D0" stroke-width="1.5"/>
    <rect x="10" y="13" width="9" height="7" rx="1" fill="#3B21A0"/><rect x="10" y="23" width="9" height="7" rx="1" fill="#3B21A0"/><rect x="10" y="33" width="9" height="7" rx="1" fill="#3B21A0"/>
    <rect x="27" y="13" width="9" height="7" rx="1" fill="#3B21A0"/><rect x="27" y="23" width="9" height="7" rx="1" fill="#3B21A0"/>
    <rect x="44" y="13" width="9" height="7" rx="1" fill="#3DDC84"/></svg>`;
}
