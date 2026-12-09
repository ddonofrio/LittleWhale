// The agents of a harness node and the statistics of their model calls, from its trace.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentTree, emptyStats, traceStats } from "../public/trace-stats.js";

const event = (sessionId, type, data, time) => ({ sessionId, type, seq: 0, time, data });
const answer = (sessionId, time, { content, usage, chunks, model = "m" }) =>
  event(sessionId, "assistant/message", { message: { content, source: { model } }, usage, stream: chunks.map((at) => ({ type: "chunk", time: at })) }, time);

const events = [
  event("root", "turn/start", { turn: 1 }, 1000),
  event("root", "step/start", { turn: 1, step: 1 }, 1000),
  answer("root", 1600, { content: [{ type: "reasoning", text: "x".repeat(30) }, { type: "tool-call", id: "c1", name: "subagent", arguments: "y".repeat(60) }], usage: { inputTokens: 100, outputTokens: 90, cacheReadTokens: 400 }, chunks: [1200, 1600] }),
  event("root", "tool/call", { callId: "c1", name: "subagent", arguments: "{}" }, 1600),
  event("root", "subagent/catalog", { childId: "kid", name: "pong", label: "Pong, plain" }, 1610),
  event("root", "tool/result", { message: { toolCallId: "c1", content: [], isError: false } }, 1700),
  event("kid", "subagent/descriptor", { label: "Pong, plain", agentModel: "small" }, 1620),
  event("kid", "turn/start", { turn: 1 }, 1620),
  event("kid", "step/start", { turn: 1, step: 1 }, 1620),
  answer("kid", 2620, { content: [{ type: "text", text: "Done." }], usage: { inputTokens: 50, outputTokens: 10, reasoningTokens: 4 }, chunks: [1720, 2620], model: "small" }),
  event("root", "step/start", { turn: 1, step: 2 }, 1700),
];

test("the agents of a node: its own first, then each subagent with the agent that launched it", () => {
  const [root, kid] = agentTree(events, "root");
  assert.deepEqual([root.id, root.root, root.active, root.model], ["root", true, true, "m"]);
  assert.deepEqual([kid.id, kid.parent, kid.name, kid.label, kid.model, kid.active], ["kid", "root", "pong", "Pong, plain", "small", true]);
  const ended = agentTree([...events, event("kid", "turn/end", { turn: 1, reason: { kind: "completed" } }, 2700)], "root");
  assert.equal(ended[1].active, false);
});

test("tokens are split by what they were spent on, and times come from the streamed chunks", () => {
  const stats = traceStats(events);
  assert.deepEqual([stats.calls, stats.steps, stats.turns, stats.toolCalls, stats.agents], [2, 3, 2, 1, 2]);
  const t = stats.tokens;
  assert.deepEqual([t.input, t.cacheRead, t.prompt, t.output, t.total], [150, 400, 550, 100, 650]);
  // The root's 90 are split by characters, 30 of thinking to 68 of tool call; the child's reasoning is counted.
  assert.deepEqual([t.reasoning, t.tools, t.text], [28 + 4, 62, 6]);
  assert.equal(t.estimated, true);
  assert.deepEqual([stats.times.firstToken, stats.times.call, stats.times.generation], [150, 800, 1300]);
  assert.equal(Math.round(stats.times.tokensPerSecond), Math.round((100 / 1300) * 1000));
  assert.equal(stats.times.tools, 100);
  assert.deepEqual(stats.models.small, { calls: 1, prompt: 50, output: 10 });
  assert.equal(traceStats(events, { sessions: ["kid"] }).calls, 1);
  assert.deepEqual(traceStats([]), emptyStats());
});
