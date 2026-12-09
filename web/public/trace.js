// A harness node's trace as a tree, with no DOM: DeepSeek Harness's session events grouped into sessions, turns,
// and steps, each step's events turned into the entries run-trace.js shows. Shared by the browser and the tests.

/** Message sources that a person or another agent wrote; any other user-role message is context the harness added. */
const SAID = new Set(["user", "agent-message"]);

/**
 * Group trace events into sessions, turns, and steps.
 * @param {object[]} events  `{sessionId, type, seq, time, data}`, in the order they came
 * @param {string | null} rootId  the harness's own session; the first session seen when null
 * @returns {{id: string, title: string, root: boolean, turns: {turn: number, start: number, end: number | null,
 *   reason: string | null, steps: {step: number, entries: object[]}[]}[]}[]}
 */
export function traceTree(events, rootId = null) {
  const sessions = new Map();
  const results = new Map(); // callId -> tool/result data
  for (const event of events) if (event.type === "tool/result") results.set(event.data?.message?.toolCallId ?? event.data?.message?.source?.callId, event.data);
  for (const event of events) {
    if (!sessions.has(event.sessionId)) sessions.set(event.sessionId, { id: event.sessionId, title: "", root: false, turns: [] });
    const session = sessions.get(event.sessionId);
    if (event.type === "session/title") {
      session.title = event.data?.title ?? session.title;
      continue;
    }
    if (event.type === "turn/start") {
      session.turns.push({ turn: event.data?.turn ?? session.turns.length + 1, start: event.time, end: null, reason: null, steps: [] });
      continue;
    }
    let turn = session.turns.at(-1);
    if (!turn) {
      turn = { turn: 0, start: event.time, end: null, reason: null, steps: [] };
      session.turns.push(turn);
    }
    if (event.type === "turn/end") {
      turn.end = event.time;
      turn.reason = event.data?.reason?.kind ?? null;
      continue;
    }
    if (event.type === "step/start") {
      turn.steps.push({ step: event.data?.step ?? turn.steps.length + 1, entries: [] });
      continue;
    }
    if (event.type === "step/end" || event.type === "tool/result") continue;
    let step = turn.steps.at(-1);
    if (!step) {
      step = { step: 0, entries: [] };
      turn.steps.push(step);
    }
    const entry = entryOf(event, results);
    if (entry) step.entries.push(entry);
  }
  const list = [...sessions.values()];
  const root = list.find((session) => session.id === rootId) ?? list[0];
  if (root) root.root = true;
  return root ? [root, ...list.filter((session) => session !== root)] : list;
}

const textOf = (content) =>
  (content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");

/** One thing a step shows, or null for events with nothing to show. */
function entryOf(event, results) {
  const data = event.data ?? {};
  switch (event.type) {
    case "system/message":
      return { kind: "system", text: textOf(data.message?.content) };
    case "user/message": {
      const kind = data.source?.kind ?? "user";
      return { kind: SAID.has(kind) ? "user" : "context", label: SAID.has(kind) ? null : kind, text: textOf(data.content) };
    }
    case "assistant/message": {
      const content = data.message?.content ?? [];
      const thinking = content.filter((block) => block.type === "reasoning").map((block) => block.text).join("\n");
      const text = textOf(content);
      if (!thinking && !text) return null;
      return { kind: "assistant", thinking, text, model: data.message?.source?.model ?? null };
    }
    case "tool/call": {
      const result = results.get(data.callId);
      return { kind: "tool", name: data.name, arguments: data.arguments ?? "", result: result ? textOf(result.message?.content) : null, error: Boolean(result?.message?.isError) };
    }
    case "model/selection":
      return { kind: "note", text: `Model set to ${data.model}${data.reasoningEffort ? ` (${data.reasoningEffort})` : ""}` };
    case "todo/write":
      return { kind: "plan", todos: data.todos ?? [] };
    case "compaction/summary":
      return { kind: "note", text: "Context compacted into a summary" };
    case "compaction/prune":
      return { kind: "note", text: "Old tool results pruned" };
    default:
      return null;
  }
}
