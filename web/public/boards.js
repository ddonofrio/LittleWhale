// The Kanban view of My Little Whale: Add Board first, then the predefined boards in their folders, then the user's
// own boards. Each board shows its short summary (tickets per column, and whether it is paused) under its name.
// Opening a board opens its window (board-view.js); its right-click menu offers Open, Settings, Duplicate, and, for
// a board of the user's own, Delete. Add Board opens a new board's settings, from the default columns and actors.
import { builtinFolder } from "/builtin-items.js";
import { boardSvg, openBoard } from "/board-view.js";
import { call, refusalOf } from "/board-client.js";
import { boardSummary } from "/board-display.js";
import { askDeleteBoard, openBoardSettings } from "/board-settings.js";
import { iconItem, onOpen } from "/finder-items.js";
import { openMenu } from "/menu.js";
import { plusSvg } from "/providers.js";

const desktop = () => document.getElementById("desktop");
const REFRESH_MS = 10000;

/** Duplicate a board as the user sees it (its options included); answers null or the sentence of a failure. */
async function duplicate(board) {
  const answer = await call("POST", "/api/boards", { copyOf: board.id }).catch((error) => ({ ok: false, status: 0, body: { error: error.message } }));
  if (!answer.ok) return refusalOf(answer);
  document.dispatchEvent(new Event("boards-changed"));
  return null;
}

/** The note over a predefined board's settings: its definition is read-only; Duplicate makes one of the user's own. */
export function builtinNote(form, board) {
  const note = document.createElement("div");
  note.className = "builtin-note";
  note.innerHTML = `<p></p><button type="button" class="form-button primary">Duplicate</button>`;
  note.querySelector("p").textContent = "This built-in board's definition is read-only; its settings are yours. Duplicate it to change its name and columns.";
  const error = document.createElement("p");
  error.className = "run-error";
  note.querySelector("button").addEventListener("click", async () => {
    error.textContent = (await duplicate(board)) ?? "Duplicated: the copy is in Kanban.";
  });
  note.append(error);
  form.prepend(note);
}

/** Fill the view's item list with Add Board and the boards. */
export function renderBoards(list) {
  let boards = [];
  const folder = builtinFolder(list, "Kanban", () => draw());
  const notice = document.createElement("p");
  notice.className = "run-error";
  notice.setAttribute("role", "alert");
  list.before(notice);

  const refresh = async () => {
    const answer = await call("GET", "/api/boards");
    if (!answer.ok) throw new Error(refusalOf(answer));
    boards = answer.body.boards;
    draw();
  };

  // The same Delete as the settings window's: it closes the board's windows, and boards-changed draws this again.
  async function remove(board) {
    notice.textContent = (await askDeleteBoard(board)) ?? "";
  }

  function draw() {
    const add = iconItem({ label: "Add Board", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openBoardSettings(null));
    const items = folder.items(boards).map((board) => {
      const li = iconItem({ label: board.name, svg: boardSvg() });
      const button = li.firstChild;
      button.dataset.board = board.id;
      const summary = boardSummary(board);
      // The name with the summary under it.
      const text = document.createElement("span");
      text.className = "board-tile-text";
      const detail = document.createElement("span");
      detail.className = "board-summary";
      detail.textContent = summary;
      text.append(button.querySelector(".finder-label"), detail);
      button.append(text);
      button.title = summary;
      button.dataset.paused = String(Boolean(board.summary?.paused));
      onOpen(button, () => openBoard(board.id, board.name));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({
          host: desktop(),
          at: { x: event.clientX, y: event.clientY },
          items: [
            { label: "Open", action: () => openBoard(board.id, board.name) },
            { label: "Settings", action: () => openBoardSettings(board.id) },
            { label: "Duplicate", action: async () => (notice.textContent = (await duplicate(board)) ?? "") },
            ...(board.builtin ? [] : [{ label: "Delete", action: () => remove(board) }]),
          ],
        });
      });
      return li;
    });
    list.replaceChildren(...folder.head(add, boards), ...items);
  }

  const refreshQuietly = () => refresh().catch(() => {});
  const events = ["boards-changed", "workflows-changed"];
  for (const name of events) document.addEventListener(name, refreshQuietly);
  refresh().catch((error) => (notice.textContent = `The boards could not be read. ${error.message}`));
  // The summaries change as teams work, so the view asks again while it is shown.
  const timer = setInterval(refreshQuietly, REFRESH_MS);
  return () => {
    clearInterval(timer);
    for (const name of events) document.removeEventListener(name, refreshQuietly);
    folder.stop();
    notice.remove();
  };
}
