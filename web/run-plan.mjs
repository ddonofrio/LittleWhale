// The plan tree of a run's harness node, as a page draws it (public/run-plan.js): the goal, tasks, and items left of
// each agent with a Smart Planner, and the task of its parent it was launched for. It is folded from the planner's own
// records in the node's trace (`kind: "plan"`, engine/features/smart-planner), with the operations the planner folds
// them with (tree.mjs), so it is there after a restart and for a run that has ended. A trace only grows, so each look
// reads what was added since the last one; a page says what it has seen and is given the agents that changed. With the
// plan go the records of what the planners did, the newest ones, which the journal shows (public/planner-acts.js).
import { open } from "node:fs/promises";
import { applyOp } from "../engine/features/smart-planner/tree.mjs";
import { isPlannerRecord, isWholeReview, PLANNER_RECORD } from "./public/planner-acts.js";
import { RECORDS_KEPT } from "./public/plan-outline.js";

/** Bytes read from a trace at a time: a long run's holds many megabytes. */
const CHUNK = 4 * 1024 * 1024;
/** Characters of what an agent was asked that a page shows while it has no goal. */
const ASKED = 200;

const NEWLINE = 10;

/** Nothing read yet of the file with this inode. */
const unread = (ino) => ({ ino, offset: 0, id: null, changes: 0, agents: new Map(), seen: 0, records: [] });

/** One change of the plan. An operation touches one agent, whose node keeps the number of the change (`changed`). */
function follow(plan, op) {
  const known = plan.agents.get(op.agent);
  const node = applyOp({ agents: known ? { [op.agent]: known.node } : {} }, op).agents[op.agent];
  if (!node) return;
  // The planner's tree gives what was left away with the answer; it waits for the user until they write again.
  const given = op.op === "request" ? [] : [...(known?.given ?? []), ...(op.op === "delivered" ? known.node.pending.map((item) => item.text) : [])];
  plan.id ??= String(op.at);
  plan.changes += 1;
  plan.agents.set(op.agent, { node, given, changed: plan.changes });
}

/** An agent of the plan as a page gets it. */
const shown = ({ node, given }) => ({
  agent: node.agent,
  name: node.name,
  parent: node.parent,
  serves: node.serves,
  asked: (node.requests.at(-1) ?? "").replace(/\s+/g, " ").trim().slice(0, ASKED),
  goal: node.goal,
  tasks: node.tasks.map(({ id, title, status, outcome }) => ({ id, title, status, outcome })),
  left: [...given, ...node.pending.map((item) => item.text)],
  closed: node.closed,
});

/** A record as a page gets it: of a review, what the journal shows; the answers its planner read stay in the trace. */
function slim(event) {
  const { sessionId, type, seq, time, data } = event;
  if (data.kind !== "review") return { sessionId, type, seq, time, data };
  if (!isWholeReview(data)) return { sessionId, type, seq, time, data: { kind: data.kind, text: data.text } };
  const { kind, review, reason, thought, said, error } = data;
  return { sessionId, type, seq, time, data: { kind, review, reason, thought, said, error, decided: data.decided.map(({ tool, args, ok }) => ({ tool, args, ok })) } };
}

/** Follow the changes and the records in some whole lines of a trace. */
function followLines(plan, text) {
  for (const line of text.split("\n")) {
    if (!line.includes(PLANNER_RECORD)) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === PLANNER_RECORD && event.data?.kind === "plan" && event.data.change) follow(plan, event.data.change);
    else if (isPlannerRecord(event)) {
      plan.seen += 1;
      plan.records.push(slim(event));
    }
  }
  plan.records.splice(0, plan.records.length - RECORDS_KEPT);
}

/** The plans of the traces read, each kept as far as its trace was read. */
export function createRunPlans() {
  const plans = new Map(); // trace file -> its plan
  const reading = new Map(); // trace file -> the look under way: two never read the same lines

  /** Read what was added to a trace; null when there is none. */
  async function catchUp(file) {
    const handle = await open(file).catch(() => null);
    if (!handle) {
      plans.delete(file);
      return null;
    }
    try {
      const { ino, size } = await handle.stat();
      let plan = plans.get(file);
      // Another file under the name: the node started a new conversation, or the run started over.
      if (!plan || plan.ino !== ino || size < plan.offset) plans.set(file, (plan = unread(ino)));
      let rest = Buffer.alloc(0);
      for (let at = plan.offset; at < size; ) {
        const { bytesRead, buffer } = await handle.read(Buffer.alloc(Math.min(CHUNK, size - at)), 0, null, at);
        if (!bytesRead) break;
        at += bytesRead;
        rest = Buffer.concat([rest, buffer.subarray(0, bytesRead)]);
        const end = rest.lastIndexOf(NEWLINE) + 1;
        if (!end) continue;
        followLines(plan, rest.toString("utf8", 0, end));
        rest = rest.subarray(end);
        plan.offset = at - rest.length;
      }
      return plan;
    } finally {
      await handle.close();
    }
  }

  /**
   * The plan in a node's trace, or null when its agents have no planner.
   * @param {string} file  the trace (trace-log.mjs `traceFile`)
   * @param {string | null} [seen]  what the page has, `<id>:<changes>:<seen>`: only the agents changed and the
   *   records written since are given, or all of them when it is another plan's
   * @returns {Promise<{ id: string, changes: number, agents: object[], seen: number, records: object[] } | null>}
   *   `seen`: how many records there have been, of which the newest are kept
   */
  async function read(file, seen = null) {
    const look = (reading.get(file) ?? Promise.resolve()).catch(() => {}).then(() => catchUp(file));
    reading.set(file, look);
    const plan = await look.finally(() => reading.get(file) === look && reading.delete(file));
    if (!plan?.changes) return null;
    const [id, changes, records] = seen?.split(":") ?? [];
    const same = id === plan.id;
    const after = same ? Number(changes) || 0 : 0;
    const fresh = plan.seen - (same ? Number(records) || 0 : 0);
    return { id: plan.id, changes: plan.changes, agents: [...plan.agents.values()].filter((agent) => agent.changed > after).map(shown), seen: plan.seen, records: fresh > 0 ? plan.records.slice(-fresh) : [] };
  }

  /** Forget the traces of a run's log folder, which is cleared. */
  function forget(folder) {
    for (const file of plans.keys()) if (file.startsWith(folder)) plans.delete(file);
  }

  return { read, forget };
}
