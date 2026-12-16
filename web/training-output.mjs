// What a run's output is: the text of a training run's `output.md`, the record the judge reads. It holds what the
// place gave the outside, in the order it was given: the lead's last answer; when the problem arrives on a board,
// what the run did there (the tickets it created and where they ended, the notes written, the dependencies added, the
// tickets it moved), where a question put to the person on a ticket and the person's answer are notes, and how many
// calls the team was given, how many of them ended in an error, and how the run ended; the questions
// it put to the person in the run itself, each with its answer or the run's end on it; and the files it added, changed and deleted, with their counts:
// for a team that works in a worktree on its ticket's branch, those its commits changed, and apart those it left
// uncommitted. It is built from the run's data alone, and names no model: the judge
// compares work, not who did it. Pure.

/** The width a file's status is padded to, so the paths stand in one column. */
const STATUS_WIDTH = "changed".length;

const list = (items) => (items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`);
const lines = (count) => `${count} ${count === 1 ? "line" : "lines"}`;

/**
 * What the run did on the board, from the board as it was when the run began and as it ended: the tickets that are
 * new and the column each ended in, the notes that are new (the board's own included: they say what the run's acts
 * did, such as a verdict that sends a ticket back to wait), and, for the tickets that were there, the dependencies
 * added and the change of column. In the order of their times; at one time, in the board's order, each ticket's
 * creation before its notes, its dependencies and its move.
 * @param {{ tickets: object[] }} before
 * @param {{ tickets: object[] }} after
 * @returns {string[]}
 */
function boardLines(before, after) {
  const old = new Map(before.tickets.map((ticket) => [ticket.id, ticket]));
  const acts = [];
  for (const ticket of after.tickets) {
    const was = old.get(ticket.id);
    if (!was) {
      const depends = ticket.dependsOn?.length ? `, depends on ${list(ticket.dependsOn)}` : "";
      const head = `Created ${ticket.id}, ${ticket.type}, ${JSON.stringify(ticket.title ?? "")}${depends}, ended in ${ticket.column}`;
      acts.push({ at: ticket.createdAt, text: ticket.description ? `${head}:\n${ticket.description}` : head });
    }
    const known = was?.notes?.length ?? 0;
    for (const note of (ticket.notes ?? []).slice(known)) acts.push({ at: note.at, text: `Note on ${ticket.id} (${note.kind}): ${note.text}` });
    const added = was ? ticket.dependsOn.filter((id) => !was.dependsOn.includes(id)) : [];
    if (added.length) acts.push({ at: ticket.updatedAt, text: `${ticket.id} now depends on ${list(added)}` });
    if (was && was.column !== ticket.column) acts.push({ at: ticket.updatedAt, text: `Moved ${ticket.id} from ${was.column} to ${ticket.column}` });
  }
  // A stable sort: acts at one time, or with no time, keep the board's order.
  acts.sort((a, b) => (a.at && b.at && a.at !== b.at ? (a.at < b.at ? -1 : 1) : 0));
  return acts.length ? acts.map((act) => act.text) : ["Nothing changed on the board."];
}

/** How a run on a board ended, as `# Calls of the team` says it after the count of calls (training-place.mjs `CALL_ENDINGS`). */
const ENDINGS = {
  verdict: () => "The run ended on the team's verdict.",
  person: (ticket) => `The run ended with ${ticket} waiting for the person.`,
  tried: (ticket) => `The run ended when the board offered ${ticket} no more: it was tried too often without a verdict.`,
  waits: (ticket, waits) => (waits ? `The run ended with ${ticket} waiting: ${waits}` : `The run ended with ${ticket} waiting for other tickets.`),
  stopped: () => "The run was stopped by the person after its last call.",
  error: () => "The run ended on a failure of the provider.",
};

/**
 * What the calls that ended in an error were, as `# Calls of the team` says it after the count of calls: how many, and
 * what a board does after one.
 */
function errorsLine(count, errors) {
  if (!errors) return "";
  const which = count === 1 ? "The call" : errors === count ? (count === 2 ? "Both calls" : `All ${count} calls`) : `${errors} of the calls`;
  return ` ${which} ended in an error: the board counts no attempt for one, waits, and calls the team again.`;
}

/**
 * The line of `# Calls of the team`: how many calls the team was given on its ticket, how many of them ended in an
 * error, and how the run ended.
 */
function callsLine({ count, errors, ended, ticket, waits }) {
  return `The team was called ${count} ${count === 1 ? "time" : "times"} on ${ticket}.${errorsLine(count, errors)} ${ENDINGS[ended](ticket, waits)}`;
}

/** One file of the diff: its status, its path, and its counts; a file with no line counts is binary. */
function fileLine({ path, status, added, removed }) {
  const counted = Number.isInteger(added) && Number.isInteger(removed);
  const counts = !counted ? "binary" : status === "added" ? lines(added) : status === "deleted" ? lines(removed) : `+${added} -${removed}`;
  return `${status.padEnd(STATUS_WIDTH)} ${path} (${counts})`;
}

/**
 * The text of a run's `output.md`.
 * - `answer`: the lead's last answer text.
 * - `before`, `after`: the board when the run began and when it ended, `{ tickets }`, each ticket as the boards API
 *   reads it whole (`id`, `type`, `title`, `column`, `dependsOn`, `description`, `notes` of `{at, actor, kind, text}`,
 *   `createdAt`, `updatedAt`); both null when the problem arrives as a message.
 * - `diff`: the files the run added, changed or deleted in its folder, `{ path, status, added, removed }`, `status`
 *   one of `added`, `changed`, `deleted`, and the counts of lines added and removed, null for a binary file.
 * - `uncommitted`: for a run whose team works in a worktree on its ticket's branch, where `diff` is what its commits
 *   changed, what its folder holds beyond its last commit, in the same form; null for a run in the directory.
 * - `calls`: for a run on a board, `{ count, errors, ended, ticket, waits }`: how many calls the team was given, how
 *   many of them ended in an error, how the run ended (training-place.mjs `CALL_ENDINGS`), the ticket of its last call, and the board's sentence of what that
 *   ticket waits for when it ended waiting, else null; null when the problem arrives as a message.
 * - `questions`: the questions an agent put to the person in the run, in order, `{ asked, answer }`: `asked` the
 *   texts of one interaction's questions, `answer` the person's, or null for the one the run ended on.
 * @param {{ answer: string, before: { tickets: object[] } | null, after: { tickets: object[] } | null, diff: object[], uncommitted?: object[] | null, calls?: { count: number, errors: number, ended: string, ticket: string, waits: string | null } | null, questions?: { asked: string[], answer: string | null }[] }} run
 * @returns {string}
 */
export function outputRecord({ answer, before, after, diff, uncommitted = null, calls = null, questions = [] }) {
  const parts = [["# Answer", answer?.trim() ? answer.trim() : "No answer."]];
  if (before && after) parts.push(["# On the board", ...boardLines(before, after)]);
  if (calls) parts.push(["# Calls of the team", callsLine(calls)]);
  if (questions.length) parts.push(["# Questions to the person", ...questions.flatMap((item) => [`Asked: ${item.asked.join(" / ")}`, item.answer === null ? "Not answered: the run ended on this question." : `Answered: ${item.answer}`])]);
  const files = [...diff].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const sorted = (items) => [...items].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (!uncommitted) parts.push(["# Files", ...(files.length ? files.map(fileLine) : ["No file added, changed or deleted."])]);
  else {
    parts.push(["# Files committed on its branch", ...(files.length ? files.map(fileLine) : ["No file added, changed or deleted by a commit."])]);
    parts.push(["# Files not committed", ...(uncommitted.length ? sorted(uncommitted).map(fileLine) : ["Nothing: the folder holds only what was committed."])]);
  }
  return `${parts.map((part) => part.join("\n")).join("\n\n")}\n`;
}
