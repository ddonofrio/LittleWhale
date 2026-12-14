// A ticket's window: its id, type, column, title, and who has it; the actions the rules let the person take on it as
// buttons, each saying where the ticket goes (Approve and "Send back to <creator>" first when it waits in User review;
// a send-back asks for the person's questions and opinion, and the answer to a team's questions is "Answer"), with
// its moves in a "Move to" menu; its description, its four parts (Story, Builds, Not touched, Accepted when, and the
// Evidence) each under its label, and any other text as Markdown; its parent, children, dependencies, and the tickets that wait for it
// as links that open their own windows; its notes in order, with who wrote each and when, a drift and a question
// standing out; and its calls, each with its team, whether it started fresh or resumed, its tokens and cost, opening
// its run. It follows its board (board-client.js), so it is drawn again whenever the board changes.
import { readTicket, sendAction, watchBoard } from "/board-client.js";
import { actionBody, callView, cardOf, columnName, noteView, storyParts, ticketActions, ticketLinks } from "/board-display.js";
import { confirmDialog, formDialog } from "/dialog.js";
import { renderMarkdown } from "/markdown.js";
import { openMenu } from "/menu.js";
import { openRunView } from "/run-view.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";
import { LIMITS } from "/board.js";

const desktop = () => document.getElementById("desktop");
const when = (at) => (at ? new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * Do one entry of `ticketActions` on a ticket: ask for the note the rules need (and confirm a cancel, which takes
 * the open tickets under it too), then send it with the ticket's revision. Answers null, or the refusal's sentence.
 */
export async function perform(boardId, ticket, entry, board) {
  let note;
  if (entry.action === "cancel") {
    const yes = await confirmDialog({ title: `Cancel ${ticket.id}?`, text: "It goes to Cancelled, and the open tickets under it are cancelled with it.", confirm: "Cancel the ticket", cancel: "Keep it" });
    if (!yes) return null;
  }
  if (entry.note) {
    // An action that sends the ticket to someone says to whom in its own words (`entry.dialog`).
    const words = entry.dialog ?? { title: `${entry.label}: ${ticket.id}`, text: entry.action === "note" ? `A note on “${ticket.title}”.` : `Say why, in a note on “${ticket.title}”: it is kept with the ticket.`, field: "Note" };
    const values = await formDialog({
      title: words.title,
      text: words.text,
      fields: [{ name: "note", label: words.field, multiline: true, required: true, maxLength: LIMITS.note }],
      confirm: entry.label,
    });
    if (!values) return null;
    note = values.note;
  }
  const answer = await sendAction(boardId, actionBody(ticket, entry, note));
  return answer.refusal ?? null;
}

/** Open a ticket's window; it is brought to the front when it is already open. */
export function openTicket(boardId, ticketId) {
  const win = openWindow({ id: `ticket-${boardId}-${ticketId}`, title: ticketId, host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount) return;
  win.style.width = `${Math.max(420, Math.min(720, desktop().clientWidth - win.offsetLeft - 24))}px`;
  win.style.height = `${Math.max(320, Math.min(760, desktop().clientHeight - win.offsetTop - 24))}px`;
  body.classList.add("ticket-body");
  body.innerHTML = `
    <header class="ticket-head">
      <p class="ticket-meta"></p>
      <h3 class="run-title ticket-title"></h3>
      <p class="ticket-who"></p>
      <div class="ticket-actions"></div>
      <p class="run-error ticket-error" role="alert"></p>
    </header>
    <section class="ticket-section ticket-description" aria-label="Description"></section>
    <section class="ticket-section ticket-links" aria-label="Links"></section>
    <section class="ticket-section" aria-label="Notes"><h4>Notes</h4><ol class="ticket-notes"></ol></section>
    <section class="ticket-section" aria-label="Calls"><h4>Calls</h4><ul class="ticket-calls"></ul></section>`;
  const error = body.querySelector(".ticket-error");
  let view = null; // { board, state }
  let text = null; // the ticket with its text
  let version = 0;

  async function act(entry) {
    const ticket = view.state.tickets.find((item) => item.id === ticketId);
    if (!ticket) return;
    error.textContent = (await perform(boardId, ticket, entry, view.board)) ?? "";
  }

  function draw() {
    const { board, state } = view;
    const ticket = state.tickets.find((item) => item.id === ticketId);
    if (!ticket) {
      body.querySelector(".ticket-title").textContent = `${ticketId} is no longer on this board.`;
      return;
    }
    const shown = cardOf(board, ticket);
    setWindowTitle(win, `${ticket.id} · ${board.name}`);
    body.querySelector(".ticket-meta").textContent = `${ticket.id} · ${ticket.type} · ${columnName(board, ticket.column)}`;
    body.querySelector(".ticket-title").textContent = ticket.title;
    body.querySelector(".ticket-who").textContent = `${shown.who === "Nobody" ? "Assigned to nobody" : `With ${shown.who}`}${shown.waits ? " · Waits for you" : ""}`;
    body.querySelector(".ticket-who").classList.toggle("waits", shown.waits);

    // The actions: buttons, the moves in one menu.
    const entries = ticketActions(board, state, ticket, text?.notes);
    const actions = body.querySelector(".ticket-actions");
    const buttons = entries.filter((entry) => entry.action !== "move").map((entry) => {
      const button = element("button", `form-button${entry.primary ? " primary" : ""}`, entry.label);
      button.type = "button";
      button.addEventListener("click", () => act(entry));
      return button;
    });
    const moves = entries.filter((entry) => entry.action === "move");
    if (moves.length) {
      const move = element("button", "form-button", "Move to…");
      move.type = "button";
      move.setAttribute("aria-haspopup", "menu");
      move.addEventListener("click", () => {
        const rect = move.getBoundingClientRect();
        const host = desktop().getBoundingClientRect();
        openMenu({ host: desktop(), at: { x: rect.left - host.left, y: rect.bottom - host.top }, items: moves.map((entry) => ({ label: entry.label.replace(/^Move to /, ""), action: () => act(entry) })) });
      });
      buttons.push(move);
    }
    actions.replaceChildren(...buttons);

    // Links.
    const links = ticketLinks(state, ticket);
    const linkSection = body.querySelector(".ticket-links");
    linkSection.replaceChildren();
    const row = (label, ids) => {
      if (!ids.length) return;
      const line = element("p", "ticket-link-row");
      line.append(element("span", "ticket-link-label", `${label}: `));
      for (const id of ids) {
        const other = state.tickets.find((item) => item.id === id);
        const link = element("button", "run-file ticket-link", other ? `${id} ${other.title}` : `${id} (missing)`);
        link.type = "button";
        link.title = other ? `${columnName(board, other.column)}` : "";
        link.addEventListener("click", () => openTicket(boardId, id));
        line.append(link);
      }
      linkSection.append(line);
    };
    row("Parent", links.parent ? [links.parent] : []);
    row("Children", links.children);
    row("Depends on", links.dependsOn);
    row("Needed by", links.dependents);
    linkSection.hidden = !linkSection.childElementCount;

    // Its text, once read.
    const description = body.querySelector(".ticket-description");
    description.replaceChildren(element("h4", "", "Description"));
    if (text?.description) {
      const { before, parts } = storyParts(text.description);
      if (before) {
        const markdown = element("div", "ticket-markdown");
        markdown.append(renderMarkdown(before));
        description.append(markdown);
      }
      if (parts.length) {
        const list = element("dl", "ticket-parts");
        for (const part of parts) {
          const value = element("dd", "ticket-markdown");
          value.append(renderMarkdown(part.text));
          list.append(element("dt", "", part.label), value);
        }
        description.append(list);
      }
    } else description.append(element("p", "provider-form-note", text ? "No description." : "Loading…"));
    const notes = body.querySelector(".ticket-notes");
    notes.replaceChildren(...(text?.notes ?? []).map((note) => {
      const shownNote = noteView(board, note);
      const li = element("li", `ticket-note kind-${note.kind}${shownNote.standsOut ? " stands-out" : ""}`);
      const head = element("p", "ticket-note-head");
      head.append(element("strong", "", shownNote.kind), ` · ${shownNote.who} · ${when(shownNote.at)}`);
      const textEl = element("div", "ticket-markdown");
      textEl.append(renderMarkdown(shownNote.text));
      li.append(head, textEl);
      return li;
    }));
    if (text && !text.notes?.length) notes.replaceChildren(element("li", "provider-form-note", "No notes yet."));
    const calls = body.querySelector(".ticket-calls");
    calls.replaceChildren(...(text?.calls ?? []).map((item) => {
      const shownCall = callView(board, item);
      const li = element("li", "ticket-call");
      const open = element("button", "run-file", `${shownCall.team} · ${shownCall.start}`);
      open.type = "button";
      open.title = "Open its run";
      open.addEventListener("click", () => openRunView(shownCall.run));
      li.append(open, element("span", "ticket-call-facts", [shownCall.tokens, shownCall.cost, when(shownCall.at)].filter(Boolean).join(" · ")));
      return li;
    }));
    if (text && !text.calls?.length) calls.replaceChildren(element("li", "provider-form-note", "No team has been called on it."));
  }

  const stop = watchBoard(boardId, async (next) => {
    if (next.error) {
      error.textContent = `The board could not be read. ${next.error}`;
      return;
    }
    view = next;
    draw();
    const current = ++version;
    const answer = await readTicket(boardId, ticketId);
    if (current !== version) return;
    if (answer.error) error.textContent = answer.error;
    else text = answer.ticket;
    draw();
  });
  // A deleted board takes its tickets' windows with it.
  const deleted = (event) => {
    if (event.detail?.id === boardId) closeWindow(`ticket-${boardId}-${ticketId}`);
  };
  document.addEventListener("board-deleted", deleted);
  setWindowCloseHandler(win, () => {
    stop();
    document.removeEventListener("board-deleted", deleted);
  });
}
