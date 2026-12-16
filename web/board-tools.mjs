// The board's tools for agents: the five client tools (engine/docs/api.md, "Client tools") the server offers the lead
// of a team in a run a board launched, through which it reads the board and acts on its ticket. The server knows the
// run, so the actor (`run.board.actor`) and the ticket worked on (`run.board.ticket`, the current ticket) are never
// taken from the model: where a tool can address another ticket (`board_read` of one ticket, `ticket_note` and
// `ticket_ask` on the parent) that is a checked parameter. A ticket a team creates is a user story in parts, each a
// parameter of `ticket_create`, written as its description by board-messages.mjs `ticketText`. Every call's arguments are checked and bounded here; then the change goes
// through the boards API's `act`, the one authority, whose rules (web/public/board.js) answer a refusal the model
// reads as it is. A refusal of this module names the value that is wrong, says in a few words why, and offers what a
// right value is from the board's state (for an id that is no ticket, the tickets the caller could mean), so that the
// next call can be right without guessing; a wrong call with one evident meaning that harms nothing is done instead
// (a single id for a list, a ticket named by its own id, a note "on the parent" of a ticket that has none, on the
// ticket itself, said in the answer). A model pays for every word of a description in every call, and every optional
// parameter is a way to go wrong, so both are kept few. The person is "the person" in every answer, whatever name the interface shows
// for it: a model that read "You" could take itself for the person. What a team writes on the board (a ticket's title
// and description, a note, a question) is kept with its paths made relative to the project's root (`relativePaths`):
// a team reads the board from its own folder, a work folder that is gone once its ticket is merged, or the person's
// directory. See web/README.md, "The board's tools for agents".
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { TICKET_ID } from "./boards-api.mjs";
import { ticketText } from "./board-messages.mjs";
import { ABORTS } from "./board-workspaces.mjs";
import { CLOSED, LIMITS, PERSON, actorWords, allowedActions, decide, heldDependencies, roleOf, workOf } from "./public/board.js";

/**
 * The verdicts `ticket_finish` gives: the rules' actions that end a team's work on a ticket. A team that does not go
 * on asks the ticket's creator, with `ticket_ask`.
 */
export const VERDICTS = ["advance", "return", "approve", "reopen", "cancel"];
/** The tools, in the order they are offered. */
export const TOOL_NAMES = ["board_read", "ticket_create", "ticket_note", "ticket_finish", "ticket_ask"];
/** How much of the board a read answers: characters of a description and of a note, notes of a ticket, lines of a list, and the whole. */
export const READ_LIMITS = { description: 4000, note: 1000, notes: 10, lines: 40, text: 16000, search: 200 };
/** How many other tickets a cancel may name (`also`), and how many uncommitted files a refusal names. */
export const FINISH_LIMITS = { also: 20, files: 10 };
/** What the person is called in every text a model reads: the rules' own word. */
export { PERSON };

const STOP = "Your work on it is over: end your turn with one line.";
const FAILED = "The board could not be read just now. End your turn with one line.";
const CUT = "… (cut)";
const NO_TICKET = "You have no current ticket: you were woken with nothing open. Read the board with board_read, and create stories with ticket_create.";
const ID_PROPERTY = { type: "string", description: "A ticket id, such as T-3." };
/** How many tickets a refusal offers by id and title; the rest are counted. */
const OFFERED = 10;
/** How an operation a work folder was left in half way is abandoned: the workspaces' own command, or null for none. */
const abortOf = (what) => (Object.hasOwn(ABORTS, what) ? `git ${ABORTS[what].join(" ")}` : null);
/**
 * What a team does with files it did not commit, one fixed text: in a board's teams `rm -r` is refused by the engine
 * and a `.gitignore` line is itself a change to the product, so what does not belong to the ticket is moved into the
 * run's own temporary folder (`$TMPDIR`, `.littlewhale/tmp` in the work folder), which git does not list.
 */
export const UNCOMMITTED = 'move what does not out of the work with mv <path> "$TMPDIR"/ (git does not list that folder)';

/** What a path that names the project's directory itself, or a work folder itself, becomes on the board. */
export const PROJECT_ROOT = "the project's root";
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A character that may be part of a path: what may stand just before a root that is a path's start, or just after a root that goes on. */
const PATH_CHAR = /[A-Za-z0-9._~\-\/\\%+@]/;
/** What may follow a root named alone: the text's end, a space, a quote, a bracket, or punctuation that ends a sentence. */
const AFTER_ALONE = /^(?:$|[\s"'`)\]>,;:]|[.!?](?:$|[\s"'`)\]>]))/;

/**
 * A text with the paths it names under the project's directory or under one of the board's work folders made
 * relative to the project's root: `<directory>/js/main.js` and `<work root>/<ticket>/js/main.js` become `js/main.js`,
 * and the directory or a work folder named alone becomes "the project's root". A path is taken whether it stands in
 * quotes or backticks, is followed by punctuation, has its spaces escaped with a backslash or not, or is a `file://`
 * URL (its spaces as `%20` or not). A path that only shares a prefix with a root (`<directory>-old`, `<directory>s`,
 * `/tmp<directory>`) is left as it is. `roots`: `{ directories, workRoots }`, absolute paths, each given as it is
 * known and as its real path when a link is in the way; a work root is `<home>/boards/<board>/work`. Pure.
 * @param {string} text
 * @param {{ directories?: string[], workRoots?: string[] }} roots
 * @returns {string}
 */
export function relativePaths(text, { directories = [], workRoots = [] } = {}) {
  if (typeof text !== "string" || !text) return text;
  const spellings = (path) => [...new Set([path, path.replaceAll(" ", "\\ "), encodeURI(path)])];
  const roots = [];
  for (const [list, work] of [[directories, false], [workRoots, true]]) {
    for (const given of list) {
      const path = typeof given === "string" ? given.replace(/\/+$/, "") : "";
      if (!path.startsWith("/")) continue;
      for (const spelling of spellings(path)) roots.push({ spelling, work });
    }
  }
  // The longest first, so that a root inside another is taken whole.
  roots.sort((a, b) => b.spelling.length - a.spelling.length);
  let result = text;
  for (const { spelling, work } of roots) {
    // The root (a work root with the ticket's folder after it), from `file://` when it is a URL, and its slash.
    const pattern = new RegExp(`(?:file://)?${escapeRegExp(spelling)}${work ? "/[A-Za-z0-9_-]+" : ""}(/)?`, "g");
    result = result.replace(pattern, (found, slash, offset, whole) => {
      // Inside another path (`/tmp<root>`): not this root.
      if (offset > 0 && PATH_CHAR.test(whole[offset - 1])) return found;
      const rest = whole.slice(offset + found.length);
      // A path below the root: what follows the slash is that path from the project's root.
      if (slash && rest && PATH_CHAR.test(rest[0]) && rest[0] !== "/") return "";
      // The root named alone, followed by nothing that would make it another path (`<root>-old`, `<root>s`).
      return AFTER_ALONE.test(rest) ? PROJECT_ROOT : found;
    });
  }
  return result;
}

/** The parts of a ticket `ticket_create` takes (board-messages.mjs `TICKET_PARTS`), and those it requires. */
const PARTS = ["story", "builds", "untouched", "accepted", "evidence"];
const REQUIRED_PARTS = PARTS.filter((part) => part !== "evidence");

/** The tools' declarations as the engine takes them, and as a model reads them; `types` are the board's ticket types. */
export function boardToolDeclarations(types) {
  const object = (properties, required = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
  const text = (description) => ({ type: "string", description });
  return [
    {
      name: "board_read",
      description: "Read the board: its columns and the tickets of your story. Give ticket to read one ticket whole, or search to find closed tickets by words.",
      parameters: object({ ticket: ID_PROPERTY, search: text("Words that closed tickets hold.") }),
    },
    {
      name: "ticket_create",
      description: "Create a ticket in your own column, under your story, written as a user story. It answers the new ticket's id.",
      parameters: object({
        type: { type: "string", enum: types },
        title: text("A short title."),
        story: text("The user story this ticket serves: As <who>, I want <what>, so that <why>."),
        builds: text("Which part of the story this ticket builds; for a ticket that checks work, which part it checks."),
        untouched: text("What is not to be touched."),
        accepted: text("What the user can do or see when it is done."),
        evidence: text("What was seen that shows why: a command and its output, a link, or how to see the fault."),
        dependsOn: { type: "array", items: ID_PROPERTY, description: "The ids ticket_create answered for tickets beside this one that must be merged first. Your story is not one of them: this ticket is under it already." },
      }, ["type", "title", ...REQUIRED_PARTS]),
    },
    {
      name: "ticket_note",
      description: "Add a note to your ticket, or to its parent with on: parent. Use kind drift for something you did other than what was asked, saying what and why.",
      parameters: object({ text: text("The note."), kind: { type: "string", enum: ["note", "drift"] }, on: { type: "string", enum: ["parent"] } }, ["text"]),
    },
    {
      name: "ticket_finish",
      description: "Give your verdict on your ticket: this ends your work on it. Return and reopen need a note that says why. With cancel, also names other tickets you created to cancel too.",
      parameters: object({
        verdict: { type: "string", enum: VERDICTS },
        note: text("Why, for whoever reads the ticket next."),
        also: { type: "array", items: ID_PROPERTY, maxItems: FINISH_LIMITS.also, description: "Only with cancel: other tickets you created that are cancelled with this one." },
      }, ["verdict"]),
    },
    {
      name: "ticket_ask",
      description: "Send your ticket, or with on: parent the ticket it is under, to its creator with your questions and your opinion. The creator answers and sends it back to you, or cancels it. Stop after this call.",
      parameters: object({ questions: text("Your questions, numbered, and your opinion with its reasons."), on: { type: "string", enum: ["parent"] } }, ["questions"]),
    },
  ];
}

/** The parameters each tool takes, as said to a model that gave another. */
const TAKES = Object.fromEntries(boardToolDeclarations([]).map((tool) => [tool.name, Object.keys(tool.parameters.properties)]));
/** The tools that always work on the current ticket, so that the ticket named by its own id means nothing more. */
const ON_CURRENT = ["ticket_note", "ticket_finish", "ticket_ask"];

const list = (items) => (items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** A text of at most `limit` characters, the cut said. */
const cut = (value, limit) => (value.length > limit ? `${value.slice(0, limit - CUT.length)}${CUT}` : value);

/**
 * An answer that ends the run's work on its ticket: the model is to write its one line and stop, so the answer says
 * that tool use is over for this turn (the engine's `finalAnswer`, docs/api.md "Client tools"), and the engine makes
 * the next request the final pass whether or not the model obeys the sentence.
 */
const ended = (text) => ({ text, finalAnswer: true });

/** A refusal of this module: the call is answered with it, and nothing is changed. */
class Refused extends Error {}
const refuse = (text) => {
  throw new Refused(text);
};

/** A value a model gave, as a refusal names it: a text in quotes, anything else as JSON, cut short. */
const shown = (value) => cut(typeof value === "string" ? `"${value}"` : (JSON.stringify(value) ?? String(value)), 60);
/** What kind of value a model gave, in a word or two. */
const kindOf = (value) => (Array.isArray(value) ? "a list" : value === null ? "null" : typeof value === "object" ? "an object" : `a ${typeof value}`);
/** Tickets offered in a refusal, by id and title, at most `OFFERED`, the rest counted. */
function offered(tickets) {
  const named = tickets.slice(0, OFFERED).map((ticket) => `${ticket.id} "${ticket.title}"`);
  return tickets.length > OFFERED ? `${named.join(", ")}, and ${tickets.length - OFFERED} more` : list(named);
}
/** The story a ticket is under: its topmost ancestor, or itself. */
function storyOf(byId, ticket) {
  let story = ticket;
  for (const seen = new Set(); story.parent && byId.has(story.parent) && !seen.has(story.id); story = byId.get(story.parent)) seen.add(story.id);
  return story;
}
/** Every ticket under a ticket, at any depth, in the order they were created. */
const under = (state, id) => {
  const found = [];
  for (let ids = [id]; ids.length;) {
    const next = state.tickets.filter((item) => ids.includes(item.parent) && !found.includes(item));
    found.push(...next);
    ids = next.map((item) => item.id);
  }
  return found.sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
};
/** The open stories, the latest first, as the board's overview lists them. */
const openStories = (state) => state.tickets.filter((item) => !item.parent && !CLOSED.includes(roleOf(item.column))).sort((a, b) => b.arrival - a.arrival);

/**
 * A list of ticket ids, trimmed, each once, at most `limit`; null when left out or empty, as small models fill it. A
 * single id is a list of one, its evident meaning. Ids are checked against the board by their caller.
 */
function idsArg(args, name, limit) {
  const value = args[name];
  if (value === undefined || value === null || (Array.isArray(value) && !value.length)) return null;
  const given = typeof value === "string" ? [value] : value;
  if (!Array.isArray(given)) refuse(`${name} is a list of ticket ids, such as ["T-3"], not ${shown(value)}.`);
  const ids = [...new Set(given.map((id) => (typeof id === "string" ? id.trim() : id)))];
  if (ids.length > limit) refuse(`${name} lists at most ${limit} tickets; yours lists ${ids.length}.`);
  return ids;
}

/** The values of `ids` that are no ticket of the board: not an id, or an id nothing has. */
const notTickets = (state, ids) => ids.filter((id) => typeof id !== "string" || !TICKET_ID.test(id) || !state.tickets.some((item) => item.id === id));
/** A refusal of `name`'s values that are no ticket of the board, followed by `offer`, what the caller could mean. */
const notTicketsRefusal = (name, wrong, offer) => `${name}: ${list(wrong.map(shown))} ${wrong.length === 1 ? "is not a ticket" : "are not tickets"} of this board. ${offer}`;

/**
 * Why a verdict of advance must wait, from `uncommitted`'s answer: an operation left half way, or files not committed.
 * The same answer gives the same text, so a model that reads it twice does the same thing twice. Null when clean,
 * and for no answer. An abort is offered only when every operation has one; files are named when the answer names them.
 */
function notCommitted(ticket, answer) {
  const halfway = (Array.isArray(answer?.halfway) ? answer.halfway : []).filter((what) => typeof what === "string" && what);
  const files = (Array.isArray(answer?.files) ? answer.files : []).filter((file) => typeof file === "string" && file);
  const count = Math.max(Number.isInteger(answer?.count) ? answer.count : 0, files.length);
  const again = "Then call ticket_finish again.";
  if (halfway.length) {
    const aborts = halfway.every(abortOf) ? [...new Set(halfway.map(abortOf))] : [];
    const out = aborts.length ? `Resolve what is left and commit it, or abort it with ${list(aborts)}.` : "Resolve what is left and commit it.";
    return `${ticket.id} is not advanced: ${list(halfway)} ${halfway.length === 1 ? "is" : "are"} not finished in your work folder. ${out} ${again}`;
  }
  if (!count) return null;
  const shown = files.slice(0, FINISH_LIMITS.files);
  const names = !shown.length ? "" : count > shown.length ? `: ${shown.join(", ")}, and ${count - shown.length} more` : `: ${shown.join(", ")}`;
  const these = count === 1 ? "1 file in your work folder is" : `${count} files in your work folder are`;
  return `${ticket.id} is not advanced: ${these} not committed${names}. Commit what belongs to ${ticket.id}, and ${UNCOMMITTED}. ${again}`;
}

/** A text argument: trimmed, required or not, at most `limit` characters. */
function textArg(args, name, limit, required) {
  const value = args[name];
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
    if (required) refuse(`${name} is required.`);
    return null;
  }
  if (typeof value !== "string") refuse(`${name} must be text, not ${kindOf(value)}.`);
  if (value.length > limit) refuse(`${name} has at most ${limit} characters; yours has ${value.length}. Shorten it.`);
  return value.trim();
}

/** A call's arguments as an object: as the engine gives them, or JSON text of one. `tool` names the example. */
function argsOf(raw, tool) {
  let args = raw === undefined ? {} : raw;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args || "{}");
    } catch {
      args = null;
    }
  }
  if (!isObject(args)) refuse(`The arguments must be an object, such as {"${TAKES[tool][0]}": "..."}, not ${shown(raw)}.`);
  return { ...args };
}

/**
 * The board's tools. `boards` is the boards API's handler (`act`, `readBoard`, `readState`, `readTicket`,
 * `searchTickets`), or a function answering it, for a server that makes it after the runs. `uncommitted(run)`, when
 * given, answers what a run's work folder holds that is not committed, `{ files, count, halfway }` (empty for a run
 * that works in no work folder or may not commit); `ticket_finish` with advance waits until it is empty. Answers
 * `{ declarations(run), answer(run, nodeId, call) }`: the tools a run is offered (none without a board link), and
 * what one call does, `{ text, isError, finalAnswer? }`, the text being what the model reads, and `finalAnswer: true`
 * on an answer that ends the run's work (a verdict, an ask, a refusal because the work is over). `home`, LittleWhale's home, when
 * given, is where the board's work folders are (`<home>/boards/<board>/work/<ticket>`): paths under them are made
 * relative as those under the board's directory are (`relativePaths`); without it, only the directory's are.
 */
export function boardTools({ boards, uncommitted = null, home = null }) {
  // The handler is itself a function (the route handler), so a getter is told apart by what it carries.
  const api = () => (typeof boards?.act === "function" ? boards : boards());
  /**
   * The ticket each run asked about, by run id: an ask hands that ticket over, and with it the call's work, even when
   * the run's own ticket stays where it was (an ask about the parent), as the board pump judges the call's end.
   */
  const asked = new Map();

  /** The tools a run's team is offered: the five for a run a board launched, whose board exists; none otherwise. */
  async function declarations(run) {
    if (!run?.board?.id) return [];
    const board = await api().readBoard(run.board.id).catch(() => null);
    return board ? boardToolDeclarations(board.types) : [];
  }

  /** One call of a tool, `call` the engine's interaction (`tool`, `arguments`): `{ text, isError }`. */
  async function answer(run, nodeId, call) {
    try {
      if (!run?.board?.id) refuse("This run is not on a board, so it has no board tools.");
      const tool = call?.tool;
      if (!TOOL_NAMES.includes(tool)) refuse(`There is no board tool ${String(tool).slice(0, 64)}. The tools are: ${TOOL_NAMES.join(", ")}.`);
      const args = argsOf(call.arguments, tool);
      const context = await contextOf(run);
      // The run's work is over (its verdict, its ask, or another's act on its ticket): nothing it could read changes
      // what it does, since what comes next comes in a later call, so reading is refused as writing is. Reading the
      // board again is how a model waits inside a turn for what will not come in it.
      if (context.over) return { text: overText(context), isError: true, finalAnswer: true };
      // A tool that works on the current ticket, given that ticket's own id as `ticket`: what it does anyway.
      if (ON_CURRENT.includes(tool) && context.ticket && typeof args.ticket === "string" && args.ticket.trim() === context.ticket.id) delete args.ticket;
      const extra = Object.keys(args).find((name) => !TAKES[tool].includes(name));
      if (extra !== undefined) {
        const where = tool === "board_read" ? "" : context.ticket ? ` It always works on your current ticket, ${context.ticket.id}, as ${nameOf(context.board, context.actor)}.` : ` It always works as ${nameOf(context.board, context.actor)}.`;
        refuse(`${tool} has no parameter ${cut(extra, 40)}: it takes only ${list(TAKES[tool])}.${where}`);
      }
      const done = await TOOLS[tool](context, args, { run });
      return typeof done === "string" ? { text: done, isError: false } : { ...done, isError: false };
    } catch (error) {
      if (error instanceof Refused) return { text: error.message, isError: true };
      // A stored file that does not read, or another failure: logged for the person, and a fixed sentence for the
      // model, which could do nothing with the raw error (and its paths).
      console.error("LittleWhale: a board tool call failed.", error);
      return { text: FAILED, isError: true };
    }
  }

  /**
   * What every call works from: the board, its state, the actor, the current ticket (null for an idle run), and
   * whether the run's work is `over`, by the board pump's test: the ticket arrived again since the run began, is no
   * longer the actor's, or is closed (its verdict was given); or the run asked about another ticket (`asked`), which
   * is then `handed`, the ticket the refusal speaks of.
   */
  async function contextOf(run) {
    const { id, actor, ticket: ticketId } = run.board;
    const board = await api().readBoard(id);
    if (!board) refuse("The board of this run no longer exists. End your turn.");
    const state = await api().readState(id);
    const ticket = ticketId ? (state.tickets.find((item) => item.id === ticketId) ?? null) : null;
    if (ticketId && !ticket) refuse(`Your ticket ${ticketId} is no longer on the board. End your turn.`);
    const own = Boolean(ticket) && (ticket.arrival !== run.board.arrival || ticket.assignee !== actor || CLOSED.includes(roleOf(ticket.column)));
    const runId = typeof run.id === "string" ? run.id : null;
    const handed = !own && ticket && runId && asked.has(runId) ? (state.tickets.find((item) => item.id === asked.get(runId)) ?? null) : null;
    return { boardId: id, board, state, actor, ticket, over: own || Boolean(handed), handed, run: runId };
  }

  /**
   * The refusal of every tool once a run's work is over: where the ticket it let go is now and with whom, that what
   * comes next comes in a later call, not in this turn, so that reading again shows nothing new, and to end the turn.
   */
  function overText({ board, actor, ticket, handed }) {
    const gone = handed ?? ticket;
    const lead = handed ? `Your work on ${ticket.id} is over: you asked about ${gone.id}, which` : `Your work on ${ticket.id} is over: it`;
    const column = columnName(board, gone.column);
    if (CLOSED.includes(roleOf(gone.column))) return `${lead} is closed, in ${column}. Reading the board again shows nothing new. End your turn with one line.`;
    const waiting = gone.assignee && gone.assignee !== actor ? `, waiting for ${nameOf(board, gone.assignee)}` : "";
    return `${lead} is in ${column}${waiting}. If ${gone.id} comes back to you, that is in a later call, not in this turn: reading the board again shows nothing new. End your turn with one line.`;
  }

  /** A path as it is given and as its real path, when it has one. */
  const spellings = async (path) => {
    if (typeof path !== "string" || !path.startsWith("/")) return [];
    const found = await realpath(path).catch(() => null);
    return found && found !== path ? [path, found] : [path];
  };
  /** The roots `relativePaths` takes for the run's board: its directory, and its work folders' root. */
  async function rootsOf(context) {
    context.roots ??= {
      directories: await spellings(context.board.source?.folder),
      workRoots: home ? await spellings(join(home, "boards", context.boardId, "work")) : [],
    };
    return context.roots;
  }
  /**
   * Text a team writes on the board, its paths made relative to the project's root; kept as written when the relative
   * text would pass `limit` (a short root named alone grows into "the project's root"), which the team kept to.
   */
  const written = async (context, value, limit) => {
    if (!value) return value;
    const relative = relativePaths(value, await rootsOf(context));
    return relative.length <= limit ? relative : value;
  };

  /**
   * Apply an action as the run's actor, carrying the run, which the rules record on what it creates and approves; a
   * refusal is the rules' sentence.
   */
  async function act(context, action) {
    const result = await api().act(context.boardId, { ...action, actor: context.actor, run: context.run });
    if (result.refusal) refuse(result.refusal);
    return result;
  }

  const columnName = (board, id) => board.columns.find((column) => column.id === id)?.name ?? id;
  const nameOf = actorWords;
  const needTicket = (context) => context.ticket ?? refuse(NO_TICKET);
  const line = (board, ticket, withAssignee = true) => `- ${ticket.id} ${ticket.type} "${ticket.title}": ${columnName(board, ticket.column)}${withAssignee ? `, ${nameOf(board, ticket.assignee)}` : ""}`;
  const bounded = (lines, limit = READ_LIMITS.lines) => (lines.length > limit ? [...lines.slice(0, limit), `(${lines.length - limit} more not shown)`] : lines);

  /** The board in a few lines: the columns with their counts, and the tickets of the caller's story. */
  function overview({ board, state, ticket }) {
    const counts = board.columns.map((column) => `${column.name} ${state.tickets.filter((item) => item.column === column.id).length}`);
    const lines = [`Columns: ${counts.join(", ")}.`];
    if (!ticket) {
      const stories = state.tickets.filter((item) => !item.parent && !CLOSED.includes(roleOf(item.column))).sort((a, b) => b.arrival - a.arrival);
      lines.push("You have no current ticket.", stories.length ? "Open stories:" : "No story is open.", ...bounded(stories.map((item) => line(board, item))));
      lines.push("Use search to find closed tickets.");
      return lines.join("\n");
    }
    const byId = new Map(state.tickets.map((item) => [item.id, item]));
    const story = storyOf(byId, ticket);
    const under = [story];
    for (let index = 0; index < under.length; index += 1) under.push(...state.tickets.filter((item) => item.parent === under[index].id && !under.includes(item)));
    lines.push(`Your ticket: ${ticket.id}. Its story, ${story.id}, and the tickets under it:`, ...bounded(under.map((item) => line(board, item))));
    return lines.join("\n");
  }

  /** What a caller that names no ticket of the board could mean: its own ticket and those under it, or the open stories. */
  function ownOffer({ state, ticket }) {
    if (!ticket) return storiesOffer(state);
    const below = state.tickets.filter((item) => item.parent === ticket.id);
    return `Your ticket: ${ticket.id} "${ticket.title}"${below.length ? `; under it: ${offered(below)}` : ""}.`;
  }
  const storiesOffer = (state) => {
    const stories = openStories(state);
    return stories.length ? `Open stories: ${offered(stories)}.` : "No story is open.";
  };

  /**
   * `dependsOn` of a new ticket: ids of tickets of the board; the rules judge the rest. A refusal names the wrong
   * values and offers the tickets under the caller's story (an idle run: the open stories).
   */
  function dependsOnArg({ state, ticket }, args) {
    const ids = idsArg(args, "dependsOn", LIMITS.dependsOn) ?? [];
    const byId = new Map(state.tickets.map((item) => [item.id, item]));
    const story = ticket ? storyOf(byId, ticket) : null;
    const candidates = story ? under(state, story.id).filter((item) => roleOf(item.column) !== "cancelled") : [];
    const offer = !story ? storiesOffer(state) : candidates.length ? `Tickets under your story ${story.id}: ${offered(candidates)}.` : `Your story ${story.id} has no tickets under it yet.`;
    const wrong = notTickets(state, ids);
    if (wrong.length) refuse(notTicketsRefusal("dependsOn", wrong, offer));
    return ids;
  }

  /**
   * The ticket `on` names: the current ticket (left out, or its own id), or its parent ("parent", or the parent's id).
   * "parent" for a ticket with no parent means the highest ticket there is, the ticket itself: `noParent` says so.
   * Anything else is refused with where the call can go. `doing`: "note on" or "ask about".
   */
  function onArg(ticket, args, doing) {
    const on = typeof args.on === "string" ? args.on.trim() : args.on;
    if (on === undefined || on === null || on === "" || on === ticket.id) return { target: ticket.id };
    if (on === "parent" || (ticket.parent && on === ticket.parent)) return ticket.parent ? { target: ticket.parent } : { target: ticket.id, noParent: true };
    return refuse(`on: ${shown(args.on)} is not a ticket you can ${doing}. Leave on out to ${doing} your ticket, ${ticket.id}${ticket.parent ? `, or give on: "parent" to ${doing} ${ticket.parent}` : ""}.`);
  }

  /** One ticket whole, bounded: its fields, dependencies, children, description, and latest notes. */
  async function whole(context, id) {
    const { boardId, board, state } = context;
    const ticket = await api().readTicket(boardId, id);
    if (!ticket) refuse(notTicketsRefusal("ticket", [id], ownOffer(context)));
    const byId = new Map(state.tickets.map((item) => [item.id, item]));
    const parent = ticket.parent ? byId.get(ticket.parent) : null;
    const lines = [
      `${ticket.id} ${ticket.type} "${ticket.title}"`,
      `Column: ${columnName(board, ticket.column)}. Creator: ${nameOf(board, ticket.creator)}. Assignee: ${nameOf(board, ticket.assignee)}. Parent: ${parent ? `${parent.id} "${parent.title}"` : "none"}.`,
    ];
    if (ticket.dependsOn.length) lines.push(`Depends on: ${ticket.dependsOn.map((dep) => `${dep} (${byId.has(dep) ? columnName(board, byId.get(dep).column) : "missing"})`).join(", ")}.`);
    if (ticket.branch) lines.push(`Branch: ${ticket.branch}.`);
    const children = state.tickets.filter((item) => item.parent === ticket.id);
    if (children.length) lines.push("Tickets under it:", ...bounded(children.map((item) => line(board, item, false))));
    lines.push("Description:", cut(ticket.description || "(none)", READ_LIMITS.description));
    const notes = ticket.notes.slice(-READ_LIMITS.notes);
    if (notes.length) {
      const hidden = ticket.notes.length - notes.length;
      lines.push(hidden ? `Notes (the last ${notes.length}; ${hidden} earlier notes not shown):` : "Notes:");
      for (const note of notes) lines.push(`- ${nameOf(board, note.actor)}, ${note.kind}: ${cut(String(note.text ?? ""), READ_LIMITS.note)}`);
    }
    return cut(lines.join("\n"), READ_LIMITS.text);
  }

  /** Closed tickets that hold every word. */
  async function search({ boardId, board }, words) {
    const found = await api().searchTickets(boardId, words);
    if (!found.length) return `No closed ticket holds all of: ${words}.`;
    const lines = [];
    for (const ticket of found) {
      lines.push(line(board, ticket, false));
      if (ticket.description) lines.push(`  ${ticket.description.replaceAll("\n", " ")}`);
      for (const note of ticket.notes) lines.push(`  ${nameOf(board, note.actor)}, ${note.kind}: ${String(note.text ?? "").replaceAll("\n", " ")}`);
    }
    return cut(lines.join("\n"), READ_LIMITS.text);
  }

  const TOOLS = {
    async board_read(context, args) {
      const id = textArg(args, "ticket", 40, false);
      const words = textArg(args, "search", READ_LIMITS.search, false);
      if (id && words) refuse("Give ticket or search, not both.");
      if (id) {
        if (notTickets(context.state, [id]).length) refuse(notTicketsRefusal("ticket", [id], ownOffer(context)));
        return whole(context, id);
      }
      return words ? search(context, words) : overview(context);
    },

    async ticket_create(context, args) {
      const type = textArg(args, "type", LIMITS.id, true);
      const title = await written(context, textArg(args, "title", LIMITS.title, true), LIMITS.title);
      const parts = Object.fromEntries(PARTS.map((part) => [part, textArg(args, part, LIMITS.description, REQUIRED_PARTS.includes(part))]));
      const composed = ticketText(parts, workOf(type) === "checks");
      if (composed.length > LIMITS.description) refuse(`A ticket's parts have at most ${LIMITS.description} characters in all; yours have ${composed.length}. Shorten them.`);
      const description = await written(context, composed, LIMITS.description);
      const given = dependsOnArg(context, args);
      // No column: the rules give the actor's own. The current ticket gives the default parent, its story.
      const action = { type: "create", ticketType: type, title, description, dependsOn: given, working: context.ticket?.id ?? null };
      // A dependency the board already holds another way (a ticket the new one will be under, or the ticket an issue
      // is filed from) is what the model meant and harms nothing: it is left out, and the answer says so.
      const held = heldDependencies(context.board, context.state, context.actor, action);
      const dependsOn = given.filter((id) => !held.some((item) => item.id === id));
      const { state, events } = await act(context, { ...action, dependsOn });
      const created = state.tickets.find((item) => item.id === events.find((event) => event.type === "created").ticket);
      const leftOut = held.map(({ id, held: how }) => ` ${id} was left out of dependsOn: ${how === "ancestor" ? `${created.id} is under ${id} already` : `${id} waits for ${created.id} already`}.`).join("");
      // An issue filed from the current ticket: the ticket now waits for it. A team that may advance it advances it
      // to wait; any other (a creator reviewing its own ticket) ends its turn, and the ticket waits where it is.
      const working = context.ticket && events.some((event) => event.type === "dependency" && event.ticket === context.ticket.id);
      if (!working) return `Created ${created.id} in ${columnName(context.board, created.column)}${created.parent ? `, under ${created.parent}` : ""}.${leftOut}`;
      const id = context.ticket.id;
      const now = state.tickets.find((item) => item.id === id);
      return allowedActions(context.board, state, now, context.actor).includes("advance")
        ? `Created ${created.id}. Your ticket ${id} now waits for it and stays yours: file any other fault as its own issue, then advance ${id} with your note; it comes back to you when ${created.id} is in its branch.${leftOut}`
        : `Created ${created.id}. Your ticket ${id} now waits for it: file any other fault as its own issue, then end your turn with one line; ${id} comes back to you, where you left it, when ${created.id} is in its branch.${leftOut}`;
    },

    async ticket_note(context, args) {
      const ticket = needTicket(context);
      const text = await written(context, textArg(args, "text", LIMITS.note, true), LIMITS.note);
      const kind = args.kind ?? "note";
      if (kind !== "note" && kind !== "drift") refuse(`kind is note or drift, not ${shown(kind)}.`);
      const { target, noParent } = onArg(ticket, args, "note on");
      await act(context, { type: "note", ticket: target, kind, note: text });
      return noParent ? `${target} has no parent ticket, so the note was added to ${target} itself.` : `Note added to ${target}.`;
    },

    async ticket_finish(context, args, { run }) {
      const verdict = textArg(args, "verdict", 20, true);
      if (!VERDICTS.includes(verdict)) refuse(`verdict ${shown(verdict)} is not one of ${VERDICTS.join(", ")}; to ask the ticket's creator, call ticket_ask.`);
      const note = await written(context, textArg(args, "note", LIMITS.note, false), LIMITS.note);
      const ticket = needTicket(context);
      const also = idsArg(args, "also", FINISH_LIMITS.also);
      if (also && verdict !== "cancel") refuse("also is only for cancel: it names other tickets you created that are cancelled with this one.");
      // An id that is no ticket of the board is refused before anything changes, with the tickets also can name.
      const wrong = notTickets(context.state, also ?? []);
      if (wrong.length) {
        const mine = context.state.tickets.filter((item) => item.creator === context.actor && item.id !== ticket.id && !CLOSED.includes(roleOf(item.column)));
        refuse(notTicketsRefusal("also", wrong, mine.length ? `Open tickets you created: ${offered(mine)}.` : "You created no other open ticket."));
      }
      const action = { type: verdict, ticket: ticket.id, ...(note ? { note } : {}) };
      if (verdict === "advance" && uncommitted) {
        // The rules first, so a verdict the actor may not give is told as the rules say it; then the work folder.
        const decision = decide(context.board, context.state, ticket, context.actor, action);
        if (decision) refuse(decision.refusal);
        const why = notCommitted(ticket, await uncommitted(run));
        if (why) refuse(why);
      }
      let { state, events } = await act(context, action);
      const now = state.tickets.find((item) => item.id === ticket.id);
      // Advanced while tickets it depends on are not in the branch (the issues the team filed): it went back to wait.
      const waits = verdict === "advance" ? events.find((event) => event.type === "waits" && event.ticket === ticket.id)?.dependsOn : null;
      if (waits?.length) {
        const one = waits.length === 1;
        return ended(`${ticket.id} is now in ${columnName(context.board, now.column)}: it waits for ${list(waits)}, which ${one ? "is" : "are"} not in the branch yet. Your work on it is over for now: it comes back to you when ${one ? "it is" : "they are"}. End your turn with one line.`);
      }
      const moved = `${ticket.id} is now in ${columnName(context.board, now.column)}.`;
      const others = (also ?? []).filter((id) => id !== ticket.id);
      if (!others.length) return ended(`${moved} ${STOP}`);
      // Each by its own action through the one authority: what the rules refuse stays refused. A refusal is said in a
      // fixed reason, not the rules' sentence, whose "instead" would tell a model whose work is over to go on; a
      // failure to write is said too, so the report stays true for the tickets already cancelled.
      const lines = [moved, "The other tickets you named:"];
      let missed = false;
      for (const id of others) {
        // `state` follows each cancel, so a ticket that fell with an earlier one reads as cancelled already.
        const found = state.tickets.find((item) => item.id === id);
        if (found && roleOf(found.column) === "cancelled") {
          lines.push(`- ${id}: cancelled already.`);
          continue;
        }
        let result;
        try {
          result = await api().act(context.boardId, { type: "cancel", ticket: id, actor: context.actor, run: context.run, ...(note ? { note } : {}) });
        } catch (error) {
          console.error(`LittleWhale: cancelling ${id} with ${ticket.id} failed.`, error);
          result = null;
        }
        if (result && !result.refusal) {
          state = result.state;
          lines.push(`- ${id}: cancelled.`);
          continue;
        }
        missed = true;
        const reason = !result
          ? "The board could not be written just now."
          : !found
            ? "There is no such ticket on this board."
            : found.creator !== context.actor
              ? "You did not create it."
              : CLOSED.includes(roleOf(found.column))
                ? `It is closed already, in ${columnName(context.board, found.column)}.`
                : "The board's rules do not let you cancel it as it stands.";
        lines.push(`- ${id}: not cancelled. ${reason}`);
      }
      if (missed) lines.push("Not every ticket you named is cancelled: those marked not cancelled stay as they are.");
      lines.push(STOP);
      return ended(lines.join("\n"));
    },

    async ticket_ask(context, args) {
      const questions = await written(context, textArg(args, "questions", LIMITS.note, true), LIMITS.note);
      const current = needTicket(context);
      const { board, state, actor } = context;
      // On the parent: the ticket the caller's ticket is under, which the rules let its holder ask about.
      const { target, noParent } = onArg(current, args, "ask about");
      const ticket = target === current.id ? current : (state.tickets.find((item) => item.id === target) ?? refuse(`There is no ticket ${target} on this board.`));
      if (ticket.creator === actor) refuse(`You created ${ticket.id} yourself, so there is nobody to ask. Decide, and give your verdict with ticket_finish.`);
      // One action: the questions are its note, so a refused ask leaves nothing behind. The board saves the caller's
      // context, once, when its call ends, on every ticket the call handed over, the parent included (board-pump.mjs).
      await act(context, { type: "ask", ticket: ticket.id, note: questions });
      if (context.run) asked.set(context.run, ticket.id);
      const where = noParent ? `${ticket.id} has no parent ticket, so your questions are on ${ticket.id} itself` : `Your questions are on ${ticket.id}`;
      return ended(`${where}, sent to ${nameOf(board, ticket.creator)}. When they answer, ${ticket.id} comes back to you in this conversation, in a later call, not in this turn. End your turn now with one line.`);
    },
  };

  return { declarations, answer };
}
