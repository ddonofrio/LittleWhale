// A harness node's trace as a tree, with no DOM: DeepSeek Harness's session events grouped into sessions, turns,
// and steps, each step's events turned into the entries run-trace.js shows. Shared by the browser and the tests.

import { picturesIn } from "./pictures.js";

/** Message sources that a person or another agent wrote; any other user-role message is context the harness added. */
const SAID = new Set(["user", "agent-message", "littlewhale-user"]);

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
    const entry = ["turn/end", "step/start", "step/end", "tool/result"].includes(event.type) ? null : entryOf(event, results);
    if (!entry && !["turn/end", "step/start"].includes(event.type)) continue;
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
    let step = turn.steps.at(-1);
    if (!step) {
      step = { step: 0, entries: [] };
      turn.steps.push(step);
    }
    step.entries.push(entry);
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
    case "plugin:littlewhale/smart-planner": {
      // What an agent's planner and the harness's rules did about it (Smart Planner), in the words the engine wrote, and
      // what the planner thought in a review.
      const thinking = data.thought?.join("\n\n");
      return data.text ? { kind: "note", text: data.text, ...(thinking ? { thinking } : {}) } : null;
    }
    case "plugin:littlewhale/approval-flow":
      // How the agents decided a call that needed approval, in the words the engine wrote.
      return data.text ? { kind: "note", text: data.text } : null;
    default:
      return null;
  }
}

/**
 * A harness's own chat, from its trace: what its agent was told and what it answered, in order, with each tool it
 * used named. Only the harness's own agent, not its subagents.
 * @returns {{role: "user" | "agent" | "tool", text: string, time: number, error?: boolean, from?: string, call?: string, pictures?: object[]}[]}
 *   `from` is the session of the agent that sent a message, when another agent sent it; `pictures`, with the call's id,
 *   what a tool showed the agent (pictures.js)
 */
export function harnessChat(events, rootId = null) {
  const root = rootId ?? events[0]?.sessionId;
  const failed = new Set(events.filter((event) => event.type === "tool/result" && event.data?.message?.isError).map((event) => event.data.message.toolCallId));
  // Compaction writes a result again without its pictures: what the agent was shown is in the first.
  const shown = new Map();
  for (const event of events) {
    if (event.sessionId !== root || event.type !== "tool/result" || shown.has(event.data?.message?.toolCallId)) continue;
    shown.set(event.data?.message?.toolCallId, picturesIn(event.data?.message?.content));
  }
  const chat = [];
  for (const event of events) {
    if (event.sessionId !== root) continue;
    if (event.type === "user/message" && SAID.has(event.data?.source?.kind ?? "user")) {
      const source = event.data.source ?? {};
      chat.push({ role: "user", text: textOf(event.data.content), time: event.time, ...(source.kind === "agent-message" && source.senderSessionId ? { from: source.senderSessionId } : {}) });
    } else if (event.type === "assistant/message") {
      const text = textOf(event.data?.message?.content);
      if (text.trim()) chat.push({ role: "agent", text, time: event.time });
    } else if (event.type === "tool/call") {
      chat.push({ role: "tool", text: event.data?.name ?? "a tool", time: event.time, error: failed.has(event.data?.callId), ...(shown.get(event.data?.callId)?.length ? { call: event.data.callId, pictures: shown.get(event.data.callId) } : {}) });
    }
  }
  return chat;
}
