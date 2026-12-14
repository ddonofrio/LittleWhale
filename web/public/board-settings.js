// A board's settings window: the directory it works in (with the folder picker) and the command its work folders are
// set up with, how many teams it has at work at once, the human in the loop, the limit of stories waiting for the
// person, the limit of tries without a verdict, the workflow each team runs, and the models of those workflows (the
// models form of board-models.js, on the workflows as chosen in the form, kept by its button or by Confirm, and drawn
// again with the choices not kept yet when the workflows change). A board of the user's own also has
// its name and its columns' names (a column's role is fixed), and Delete; a new board starts from the predefined
// Software development board (its columns, teams and their workflows, and settings), and is created by Create. A
// predefined board shows its definition read-only, with Duplicate, and its settings stay the user's to change. The
// rules check the definition here first (normalizeBoard), so their sentences show before anything is sent; the server
// checks it again. The directory is looked at at every save: a folder with files that is not a repository is a
// question (`saveWithFolder`), and the board makes it one only on yes; a computer without git is told so.
import { request } from "/api.js";
import { builtinNote } from "/boards.js";
import { boardUrl, call, deleteBoard, inspectFolder, makeRepository, refreshBoard, refusalOf } from "/board-client.js";
import { NEW_BOARD_FROM, boardFromSettings, modelChoices, modelsChanged, modelsDraft, newBoard, saveWithFolder, settingsFrom } from "/board-display.js";
import { modelsForm } from "/board-models.js";
import { LIMITS, normalizeBoard } from "/board.js";
import { confirmDialog } from "/dialog.js";
import { folderField } from "/folder-picker.js";
import { closeWindow, openWindow, setWindowCloseHandler, setWindowTitle } from "/window.js";
import { needsModel } from "/workflow-model.js";

const desktop = () => document.getElementById("desktop");
let newBoards = 0; // numbers the windows of boards not yet created, so several can be open
/** Per settings window, what draws its Models section again when the workflows change. */
const modelsRefresh = new WeakMap();

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * Ask, then delete a user's board: answers null when it is deleted or the person kept it, or the sentence of a
 * failure. Its windows (the board's, its settings, its tickets') close on the `board-deleted` that follows.
 */
export async function askDeleteBoard(board) {
  const yes = await confirmDialog({ title: `Delete ${board.name}?`, text: "The board, its tickets, and their history are deleted. This cannot be undone.", confirm: "Delete the board", cancel: "Keep it" });
  return yes ? deleteBoard(board.id) : null;
}

/** Open a board's settings, by its id, or a new board's when `id` is null. */
export async function openBoardSettings(id) {
  const win = openWindow({ id: id ? `board-settings-${id}` : `board-new-${++newBoards}`, title: id ? "Settings" : "New Board", host: desktop() });
  const body = win.querySelector(".window-body");
  if (body.childElementCount || body.dataset.loading) return;
  body.dataset.loading = "true";
  const deleted = (event) => {
    if (id && event.detail?.id === id) closeWindow(`board-settings-${id}`);
  };
  // A model kept elsewhere while the window is open shows in its Models section.
  const changed = () => modelsRefresh.get(win)?.();
  document.addEventListener("board-deleted", deleted);
  document.addEventListener("workflows-changed", changed);
  setWindowCloseHandler(win, () => {
    document.removeEventListener("board-deleted", deleted);
    document.removeEventListener("workflows-changed", changed);
  });
  body.classList.add("provider-form-body");
  let board;
  let workflows = [];
  try {
    if (id) {
      const answer = await call("GET", boardUrl(id));
      if (!answer.ok) throw new Error(refusalOf(answer));
      board = answer.body;
    } else {
      const listed = await call("GET", "/api/boards");
      if (!listed.ok) throw new Error(refusalOf(listed));
      board = newBoard(listed.body.boards.find((item) => item.id === NEW_BOARD_FROM) ?? null);
    }
    workflows = (await request("GET", "/api/workflows")).workflows;
  } catch (error) {
    delete body.dataset.loading;
    body.replaceChildren(element("p", "run-error", `The board could not be read. ${error.message}`));
    return;
  }
  delete body.dataset.loading;
  if (id) setWindowTitle(win, `Settings of ${board.name}`);
  showForm(win, body, board, workflows);
}

/** A select over the workflows, predefined ones grouped by folder, then the user's; "Choose a workflow" first. */
function workflowSelect(workflows, value) {
  const select = element("select");
  select.append(Object.assign(element("option", "", "Choose a workflow"), { value: "" }));
  const groups = new Map();
  for (const workflow of workflows) {
    const label = workflow.builtin ? (workflow.folder ?? []).join(" › ") || "Predefined" : "Yours";
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(workflow);
  }
  for (const [label, items] of groups) {
    const group = element("optgroup");
    group.label = label;
    for (const workflow of items) group.append(Object.assign(element("option", "", workflow.name), { value: workflow.id }));
    select.append(group);
  }
  if (value && !workflows.some((workflow) => workflow.id === value)) select.append(Object.assign(element("option", "", `${value} (missing)`), { value }));
  select.value = value ?? "";
  return select;
}

/** The form, with `notice`, lines said at once under it. */
function showForm(win, body, board, workflows, notice = []) {
  const own = !board.builtin;
  const form = element("form", "provider-form board-settings");
  form.addEventListener("submit", (event) => event.preventDefault());
  const problems = element("ul", "run-error board-problems");
  problems.setAttribute("role", "alert");
  const say = (lines) => problems.replaceChildren(...lines.map((line) => element("li", "", line)));

  // The name, for a board of the user's own.
  const name = element("input");
  name.maxLength = LIMITS.name;
  name.autocomplete = "off";
  name.value = board.id ? board.name : "";
  name.placeholder = board.name;
  if (own) {
    const label = element("label", "", "Name");
    label.append(name);
    form.append(label);
  } else form.append(element("h3", "run-title", board.name));

  // Where it works.
  const folder = folderField({ value: board.source?.folder ?? "", maxLength: LIMITS.folder, onError: (sentence) => say([sentence]) });
  // Not a label: the field holds buttons too.
  const where = element("div", "board-field");
  folder.input.setAttribute("aria-label", "Directory");
  where.append(element("span", "board-field-label", "Directory"), folder.element, element("span", "provider-form-note", "The repository the board works in: a folder with code of yours, or an empty one, which the board makes a repository. A folder with files that is not a repository is made one only if you say so. Teams work on branches of its checked-out branch."));
  form.append(where);
  // The command every work folder is set up with, beside the directory it is run on.
  const setup = element("input");
  setup.maxLength = LIMITS.setup;
  setup.autocomplete = "off";
  setup.spellcheck = false;
  setup.placeholder = "None";
  setup.value = board.source?.setup ?? "";
  const setupLabel = element("label", "", "Setup command");
  setupLabel.append(setup, element("span", "provider-form-note", "Run once in each work folder the board makes for a ticket, before the first team works there, such as npm ci. It runs with a shell, in that folder, as LittleWhale runs. It must change no file git lists: what it makes belongs in the project's .gitignore, or the folder is not used."));
  form.append(setupLabel);
  // How many teams it calls at once.
  const concurrency = element("input");
  concurrency.type = "number";
  concurrency.min = "1";
  concurrency.max = String(LIMITS.concurrency);
  concurrency.value = String(board.settings.concurrency);
  const concurrencyLabel = element("label", "", "Teams at work at once");
  concurrencyLabel.append(concurrency, element("span", "provider-form-note", `How many teams the board calls at the same time, from 1 to ${LIMITS.concurrency}. A model served by this computer may answer each more slowly when two ask at once.`));
  form.append(concurrencyLabel);

  // The person.
  const loop = element("input");
  loop.type = "checkbox";
  loop.checked = board.settings.humanInTheLoop;
  const loopLabel = element("label", "swarm-check board-check");
  loopLabel.append(loop, element("span", "", "Human in the loop: a story its creator approved waits in User review for you to approve or send back"));
  const reviewLimit = element("input");
  reviewLimit.type = "number";
  reviewLimit.min = "1";
  reviewLimit.max = String(LIMITS.reviewLimit);
  reviewLimit.value = String(board.settings.reviewLimit);
  const reviewLabel = element("label", "", "Stories waiting for you, at most");
  reviewLabel.append(reviewLimit, element("span", "provider-form-note", "While this many wait in User review, no new batch is started."));
  const retryLimit = element("input");
  retryLimit.type = "number";
  retryLimit.min = "0";
  retryLimit.max = String(LIMITS.retryLimit);
  retryLimit.placeholder = "No limit";
  retryLimit.value = board.settings.retryLimit === null ? "" : String(board.settings.retryLimit);
  const retryLabel = element("label", "", "Tries of a ticket without a verdict");
  retryLabel.append(retryLimit, element("span", "provider-form-note", "Empty: tried again without limit. Past the limit, the ticket stays where it is, offered to no team, and the board says so."));
  const syncLoop = () => (reviewLimit.disabled = !loop.checked);
  loop.addEventListener("change", syncLoop);
  syncLoop();
  form.append(loopLabel, reviewLabel, retryLabel);

  // The teams and their workflows.
  const teams = element("fieldset", "agent-field board-teams");
  teams.append(element("legend", "", "Teams"));
  const selects = {};
  for (const actor of board.actors.filter((item) => item.kind === "team")) {
    const label = element("label", "board-team", actor.name);
    selects[actor.id] = workflowSelect(workflows, actor.workflowId);
    label.append(selects[actor.id]);
    teams.append(label);
  }
  // A team that works when it has nothing open starts at once: say so before the board is made or changed.
  const idle = board.actors.filter((actor) => actor.kind === "team" && actor.whenIdle).map((actor) => actor.name);
  if (idle.length) {
    teams.append(element("p", "provider-form-note board-idle-note", `${idle.join(", ")} ${idle.length === 1 ? "works" : "work"} whenever ${idle.length === 1 ? "it has" : "they have"} nothing open: once the board has its directory and workflows, ${idle.length === 1 ? "it creates" : "they create"} stories by ${idle.length === 1 ? "itself" : "themselves"}, at once, and every call costs tokens. Pause the board from its window to hold it.`));
  }
  form.append(teams);

  // The models of the teams' workflows, as the selects above choose them; kept by their own button, and by Confirm.
  // Drawn again when a team's workflow changes or a model is kept elsewhere, with the choices not kept yet.
  const models = element("fieldset", "agent-field board-models-field");
  let shownModels = null; // { choices, form }: what the section shows now
  let said = "";
  const drawModels = (sentence) => {
    if (sentence !== undefined) said = sentence;
    const chosen = { ...board, actors: board.actors.map((actor) => (selects[actor.id]?.value ? { ...actor, workflowId: selects[actor.id].value } : actor)) };
    const choices = modelChoices(chosen, workflows, needsModel, { all: true });
    const draft = modelsDraft(choices, shownModels?.choices, shownModels?.form.draft());
    const modelsSection = modelsForm(choices, {
      button: "Keep the models",
      draft,
      topNote: "Every team below runs on it, unless you override its model.",
      said,
      onKept: (keep) => {
        const kept = new Map(keep.map((entry) => [entry.workflowId, entry.model]));
        workflows = workflows.map((workflow) => (kept.has(workflow.id) ? { ...workflow, options: { ...workflow.options, model: kept.get(workflow.id) } } : workflow));
        drawModels(keep.length ? "The models are kept." : "Nothing to change: every workflow keeps these models already.");
      },
    });
    shownModels = { choices, form: modelsSection };
    models.hidden = !choices.items.length;
    models.replaceChildren(element("legend", "", "Models"), modelsSection.element);
  };
  for (const select of Object.values(selects)) select.addEventListener("change", () => drawModels(""));
  drawModels();
  form.append(models);
  // The workflows read again, the latest answer only; a form taken off the page by a newer one is left alone.
  let looks = 0;
  modelsRefresh.set(win, async () => {
    const mine = ++looks;
    let fresh;
    try {
      fresh = (await request("GET", "/api/workflows")).workflows;
    } catch {
      return;
    }
    if (mine !== looks || !form.isConnected) return;
    workflows = fresh;
    drawModels();
  });

  // The columns: names for a board of the user's own; the whole definition, read-only, for a predefined one.
  const columnInputs = {};
  if (own) {
    const columns = element("fieldset", "agent-field board-columns-field");
    columns.append(element("legend", "", "Columns"), element("p", "provider-form-note", "Each column's role is fixed; its name is yours."));
    for (const column of board.columns) {
      const label = element("label", "board-column-name", column.role === "none" ? "Column of your own" : `Role: ${column.role}`);
      const input = element("input");
      input.maxLength = LIMITS.name;
      input.value = column.name;
      columnInputs[column.id] = input;
      label.append(input);
      columns.append(label);
    }
    form.append(columns);
  } else {
    const definition = element("fieldset", "agent-field board-definition");
    definition.append(element("legend", "", "Definition"));
    definition.append(element("p", "provider-form-note", `Columns: ${board.columns.map((column) => column.name).join(", ")}.`));
    const list = element("ul", "board-actors");
    for (const actor of board.actors) {
      const takes = actor.takes.map((take) => `${take.type} from ${take.column}`).join(", ");
      list.append(element("li", "", `${actor.name}${actor.kind === "human" ? " (the person)" : ""}${takes ? `: takes ${takes}` : ""}${actor.creates.length ? `; creates in ${actor.creates.join(", ")}` : ""}${actor.whenIdle ? "; works when it has nothing open" : ""}`));
    }
    definition.append(list);
    form.append(definition);
  }

  const values = () => ({
    name: name.value.trim() || board.name,
    columnNames: Object.fromEntries(Object.entries(columnInputs).map(([key, input]) => [key, input.value])),
    workflows: Object.fromEntries(Object.entries(selects).map(([key, select]) => [key, select.value])),
    humanInTheLoop: loop.checked,
    reviewLimit: reviewLimit.value,
    retryLimit: retryLimit.value,
    concurrency: concurrency.value,
    folder: folder.input.value,
    setup: setup.value,
  });

  const buttons = element("div", "provider-form-buttons");
  if (own && board.id) {
    const remove = element("button", "form-button", "Delete");
    remove.type = "button";
    remove.dataset.action = "delete";
    remove.addEventListener("click", async () => {
      const failure = await askDeleteBoard(board);
      if (failure) say([failure]);
    });
    buttons.append(remove);
  }
  const confirm = element("button", "form-button primary", board.id ? "Confirm" : "Create");
  confirm.type = "submit";
  buttons.append(confirm);
  form.append(problems, buttons);

  form.addEventListener("submit", async () => {
    say([]);
    // The request, once the rules accept the definition here.
    let request;
    if (own) {
      const definition = boardFromSettings(board, values());
      const checked = normalizeBoard(definition, { workflowIds: new Set(workflows.map((workflow) => workflow.id)) });
      if (!checked.board) return say(checked.problems);
      request = board.id ? ["PUT", boardUrl(board.id), definition] : ["POST", "/api/boards", definition];
    } else request = ["PUT", `${boardUrl(board.id)}/settings`, settingsFrom(board, values())];
    // Models chosen and not kept are kept first, or their sentence stops the save.
    if (!models.hidden && modelsChanged(shownModels.choices, shownModels.form.draft())) {
      const { problems: refused } = await shownModels.form.keep();
      if (refused.length) return say(refused);
    }
    // The folder is asked about before anything is saved, and made a repository, on yes, once the board is saved.
    const { stop, saved: answer, failure } = await saveWithFolder({
      folder: folder.input.value,
      id: board.id ?? null,
      inspect: inspectFolder,
      confirm: confirmDialog,
      save: () => call(...request).catch((error) => ({ ok: false, status: 0, body: { error: error.message } })),
      make: makeRepository,
    });
    if (stop) return say([stop]);
    if (!answer.ok) return say([refusalOf(answer)]);
    if (failure) {
      document.dispatchEvent(new Event("boards-changed"));
      // A new board exists now: its form becomes the board's own, so that a second Create makes no second board.
      if (!board.id) {
        setWindowTitle(win, `Settings of ${answer.body.name}`);
        showForm(win, body, answer.body, workflows, [failure]);
      } else say([failure]);
      return;
    }
    document.dispatchEvent(new Event("boards-changed"));
    if (board.id) refreshBoard(board.id);
    closeWindow(win.dataset.windowId);
    if (!board.id) {
      const { openBoard } = await import("/board-view.js");
      openBoard(answer.body.id, answer.body.name);
    }
  });

  if (!own) builtinNote(form, board);
  body.replaceChildren(form);
  say(notice);
}
