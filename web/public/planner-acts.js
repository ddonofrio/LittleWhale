// What a planner did, as a run's journal shows it, with no DOM: the records of the Smart Planner feature
// (engine/features/smart-planner) turned into the entries planner-item.js draws. A review is one entry with what
// belongs to it: why it ran, what the planner thought, each thing it decided, and what the agent was told of it. What
// the harness did by its own rules is an entry too. The server picks the records with `isPlannerRecord`.

/** The type of the feature's records in a session's log. */
export const PLANNER_RECORD = "plugin:littlewhale/smart-planner";
/** The kinds the journal shows, and `reviewing`, which says where a review starts. */
const KINDS = new Set(["reviewing", "review", "told", "held", "task", "left"]);
/** An agent stopped by a rule for its compactions is shown; one its planner stopped is shown by that review. */
const isReturn = (data) => data?.kind === "split" && Boolean(data.compactions);
export const isPlannerRecord = (event) => event.type === PLANNER_RECORD && (KINDS.has(event.data?.kind) || isReturn(event.data));

/** What each message to an agent is. */
const TOLD = { help: "Help", ask: "A question", firm: "Firm", task: "Its current task", orientation: "Where it is, after its context was cut", compacted: "Its context was compacted" };

/** Whether a review's record holds what its entry is drawn from. */
export const isWholeReview = (data) => Boolean(data.reason) && Array.isArray(data.thought) && Array.isArray(data.decided) && data.decided.every((item) => !item.ok || item.args);

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A list a planner gave, as one or as its JSON. */
function listOf(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
const titles = (tasks) => listOf(tasks).map((task) => (typeof task === "string" ? task : (task?.title ?? task?.detail ?? ""))).join("; ");

/** The tasks that were not taken because they were only the agent's answer. */
const onlyAnswers = ({ answers }) => (listOf(answers).length ? [`Not taken, as only the answer: ${titles(answers)}`] : []);

/** The tasks beyond the most an agent has, which went back to the one that launched it. */
const wentBack = ({ returned }) => (listOf(returned).length ? [`Went back to the agent that launched it, for others: ${titles(returned)}`] : []);

/** The lines of one decision; `told` when the message it gave the agent is shown whole beside it. */
function linesOf({ tool, args }, told) {
  switch (tool) {
    case "set_goal": return [`Goal: ${args.goal}`];
    case "write_tasks": return [`Wrote ${count(listOf(args.tasks).length, "task")}: ${titles(args.tasks)}`, ...(listOf(args.finished).length ? [`Finished before: ${titles(args.finished)}`] : []), ...onlyAnswers(args), ...wentBack(args)];
    case "add_tasks": return [`Added ${count(listOf(args.tasks).length, "task")}: ${titles(args.tasks)}`, ...onlyAnswers(args), ...wentBack(args)];
    case "mark_task": return [`Task ${args.task} is ${args.status}${args.outcome ? `: ${args.outcome}` : ""}`, ...wentBack(args)];
    case "message_agent": return told ? [] : [`Message to the agent: ${args.line}`];
    case "finish_review": return [args.after_minutes ? `Looks again after ${count(Number(args.after_minutes), "minute")}` : "", args.note ? `Note to itself: ${args.note}` : ""].filter(Boolean);
    case "split_work": {
      const parts = listOf(args.parts);
      return [`Stopped the agent, to be split into ${count(parts.length, "part")}: ${args.why}`, ...(args.done ? [`Done: ${args.done}`] : []), ...parts.map((part, index) => `Part ${index + 1}: ${typeof part === "string" ? part : JSON.stringify(part)}`)];
    }
    case "give_back": {
      const parts = listOf(args.parts);
      return [`Gave its work back in ${count(parts.length, "part")}`, ...(args.done ? [`Done: ${args.done}`] : []), ...parts.map((part, index) => `Part ${index + 1}: ${part}`)];
    }
    case "let_through": return ["Let the answer through"];
    case "send_back": return [told ? "Sent the answer back" : `Sent the answer back: ${args.message}`];
    case "accept": return ["Agreed to drop the task"];
    case "accept_change": return [`Changed the task to: ${args.title}`];
    case "refuse": return [`Refused: ${args.why}`];
    case "orient": return told ? [] : [`What it needs to go on: ${args.needed}`];
    default: return [tool];
  }
}

/** A review as an entry, with what the agent was told of it. */
function reviewOf(event, told) {
  const { data } = event;
  const taken = data.decided.filter((item) => item.ok);
  return {
    kind: "review",
    key: `${event.sessionId}:${event.seq}`,
    session: event.sessionId,
    time: event.time,
    reason: data.reason,
    thought: data.thought.join("\n\n"),
    said: data.said,
    decided: [...taken.flatMap((item) => linesOf(item, Boolean(told))), ...(data.error ? [`Failed: ${data.error}`] : [])],
    told,
    /** Whether the planner looked and changed nothing. */
    idle: data.review === "step" && !data.error && !told && taken.every((item) => item.tool === "finish_review"),
  };
}

/**
 * What the planners did, in order. A review whose record is not whole is a note of the record's own line, and a record
 * with nothing to say is no entry.
 * @param {object[]} events  a trace's events, or the records picked from it
 * @param {string | null} [session]  only what was done about this agent
 * @returns {object[]}  reviews (`reviewOf`), and notes: `{ kind: "note", key, session, time, title, text }`
 */
export function plannerActs(events, session = null) {
  const acts = [];
  const bySession = new Map(); // session -> { tasks: those ended since a review started, or null; last: its latest review }
  const note = (event, title, text) => {
    if (text) acts.push({ kind: "note", key: `${event.sessionId}:${event.seq}`, session: event.sessionId, time: event.time, title, text });
  };
  for (const event of events) {
    if (!isPlannerRecord(event) || (session && event.sessionId !== session)) continue;
    const { data } = event;
    let state = bySession.get(event.sessionId);
    if (!state) bySession.set(event.sessionId, (state = { tasks: null, last: null }));
    // What a review told its agent is recorded right after it.
    const { last } = state;
    state.last = null;
    if (data.kind === "reviewing") {
      // The review before this one was given up, so the tasks that ended since are no decisions of one.
      for (const task of state.tasks ?? []) note(task, "", task.data.text);
      state.tasks = [];
    } else if (data.kind === "review") {
      // The tasks that ended while it ran are those the planner marked: they are among its decisions.
      state.tasks = null;
      if (!isWholeReview(data)) {
        note(event, "", data.text);
        continue;
      }
      state.last = { event, at: acts.length };
      acts.push(reviewOf(event, null));
    } else if (data.kind === "task") {
      if (state.tasks) state.tasks.push(event);
      else note(event, "", data.text);
    } else if (data.kind === "told") {
      const told = { word: TOLD[data.what] ?? "Message", text: data.message };
      if (last) acts[last.at] = reviewOf(last.event, told);
      else note(event, told.word, told.text);
    } else if (data.kind === "held") {
      if (last && data.by === "planner") acts[last.at] = reviewOf(last.event, { word: "Sent back", text: data.message });
      else note(event, data.by === "planner" ? "Answer sent back by the planner" : "Answer held by a rule", data.message);
    } else note(event, "", data.text);
  }
  return acts;
}

/**
 * The entries of a journal with the looks that changed nothing folded: those of one agent with nothing between them
 * are one, `{ kind: "looks", key, session, time, looks }`. Entries with no `act` are left as they are.
 * @template {{ act?: object }} T
 * @param {T[]} entries  in order
 * @returns {T[]}
 */
export function foldLooks(entries) {
  const result = [];
  for (const entry of entries) {
    const { act } = entry;
    const before = result.at(-1)?.act;
    if (!act?.idle) result.push(entry);
    else if (before?.kind === "looks" && before.session === act.session) before.looks.push(act);
    else result.push({ ...entry, act: { kind: "looks", key: act.key, session: act.session, time: act.time, looks: [act] } });
  }
  return result;
}
