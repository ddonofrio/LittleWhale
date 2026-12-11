// The agents of a harness node and the statistics of their model calls, from its trace.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentTree, contextTotals, emptyStats, headerTools, messageTokens, sessionContext, sumContexts, traceStats } from "../public/trace-stats.js";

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

// What fills a context window: the surface of a session, priced, scaled to what the provider counted.
const say = (sessionId, seq, type, data, extra = {}) => ({ sessionId, type, seq, time: 1000 + seq, data, surfaceOp: "append", ...extra });
const text = (chars) => [{ type: "text", text: "x".repeat(chars) }];
const context = [
  { sessionId: "root", type: "littlewhale/presets", seq: null, time: 999, data: { lead: "lw-lead", presets: { "lw-lead": { name: "Lead", compaction: { auto: true, strategy: "summary", thresholdPercent: 75 } }, "lw-helper": { name: "Helper", compaction: { auto: false, strategy: "summary", thresholdPercent: 90 } } } } },
  say("root", 1, "system/message", { message: { role: "system", content: text(400) } }),
  say("root", 2, "user/message", { content: text(40), source: { kind: "user" } }),
  say("root", 3, "user/message", { content: text(80), source: { kind: "time-context", sections: [{ name: "time-context" }] } }),
  say("root", 4, "user/message", { content: text(120), source: { kind: "littlewhale-swarm", form: "notice", summary: "Memory changed" } }),
  { sessionId: "root", type: "request/header", seq: 5, time: 1005, data: { reason: "initial", tools: [{ name: "read", tokens: 50 }, { name: "memory_read", tokens: 30 }] } },
  { sessionId: "root", type: "request/context", seq: 6, time: 1006, data: { provider: "p", model: "m", contextWindow: 10000 } },
  say("root", 7, "assistant/message", { message: { role: "assistant", content: [{ type: "reasoning", text: "r".repeat(40) }, { type: "tool-call", id: "c1", name: "memory_read", arguments: "{}" }] }, usage: { inputTokens: 100, cacheReadTokens: 200, outputTokens: 30 } }),
  { sessionId: "root", type: "tool/call", seq: 8, time: 1008, data: { callId: "c1", name: "memory_read" } },
  say("root", 9, "tool/result", { message: { toolCallId: "c1", content: text(60) } }),
  say("kid", 1, "agent-preset/selected", { agentPreset: "lw-helper" }, { surfaceOp: undefined }),
  say("kid", 2, "user/message", { content: text(20), source: { kind: "agent-message", senderSessionId: "root" } }),
];

test("a context is priced by what it holds and scaled to the prompt the provider counted", () => {
  const one = sessionContext(context, "root");
  // Priced before the call: system 104, said 18, added 28, memory 38, tools 84 = 272; the provider counted 300.
  assert.equal(one.measured, 300);
  assert.equal(one.window, 10000);
  assert.equal(one.model, "m");
  const scale = 300 / 272;
  assert.equal(one.parts.system, Math.round(104 * scale));
  assert.equal(one.parts.tools, Math.round(84 * scale));
  assert.equal(one.parts.context, Math.round(28 * scale));
  // The memory notice and the memory tool's result are memory.
  assert.equal(one.parts.memory, Math.round((38 + 23) * scale));
  assert.equal(one.parts.toolCalls, Math.round(8 * scale));
  assert.equal(one.parts.thinking, Math.round(14 * scale));
  assert.equal(one.used, Object.values(one.parts).reduce((a, b) => a + b, 0));
  assert.deepEqual(one.items.tools.map((tool) => tool.name), ["read", "memory_read"]);
  assert.deepEqual(one.items.memory.map((item) => item.label), ["Notice", "memory_read"]);
  assert.deepEqual(one.items.context.map((item) => [item.label, item.text]), [["Time context", "time-context"]]);
  assert.deepEqual(one.compaction, { auto: true, strategy: "summary", thresholdPercent: 75, at: 7500 });
  const kid = sessionContext(context, "kid");
  assert.equal(kid.preset, "lw-helper");
  assert.equal(kid.compaction.at, null);
  assert.equal(kid.parts.messages, 13);
});

test("a compaction replaces what it summarized, and several contexts add up with no window", () => {
  const compacted = [...context, say("root", 10, "user/message", { content: text(8), source: { kind: "compaction-summary" } }, { surfaceOp: { op: "replace", startSeq: 2, endSeq: 9 } })];
  const one = sessionContext(compacted, "root");
  assert.deepEqual(Object.entries(one.parts).filter(([, value]) => value).map(([id]) => id), ["system", "tools", "context"]);
  assert.equal(one.compactions, 1);
  const all = contextTotals(context, ["root", "kid", "kid"]);
  assert.equal(all.sessions, 2);
  assert.equal(all.window, null);
  assert.equal(all.used, sessionContext(context, "root").used + sessionContext(context, "kid").used);
  assert.equal(sumContexts([]).used, 0);
});

test("the agents of a node are named by the LittleWhale agent their preset runs", () => {
  const [root, kid] = agentTree([...context, event("root", "subagent/catalog", { childId: "kid", name: "agent-1", label: "Find it" }, 1100)], "root");
  assert.deepEqual([root.agentName, root.name], ["Lead", "Lead"]);
  assert.deepEqual([kid.agentName, kid.name, kid.label], ["Helper", "agent-1", "Find it"]);
});

test("a message is priced as DeepSeek Harness's token meter prices it", () => {
  assert.deepEqual(messageTokens({ type: "system/message", data: { message: { content: text(400) } } }), { text: 104, reasoning: 0, tools: 0 });
  assert.deepEqual(messageTokens({ type: "user/message", data: { content: text(40) } }), { text: 18, reasoning: 0, tools: 0 });
  assert.equal(messageTokens({ type: "tool/call", data: {} }), null);
  assert.deepEqual(headerTools({ tools: [{ name: "a", description: "b", parameters: {} }] }), [{ name: "a", tokens: 12 }]);
});

test("the engine's agent lines name each session's LittleWhale agent and how it compacts", () => {
  const lines = [
    event("root", "littlewhale/agent", { agentId: "a1", name: "Lead", parent: null, compaction: { auto: true, strategy: "summary", thresholdPercent: 50 } }, 900),
    event("kid", "littlewhale/agent", { agentId: "a2", name: "Helper", parent: "root", compaction: { auto: false, strategy: "rolling", thresholdPercent: 80 } }, 1615),
    event("root", "request/context", { contextWindow: 1000, model: "m" }, 950),
    ...events,
  ];
  const [root, kid] = agentTree(lines, "root");
  assert.deepEqual([root.agentName, root.name, kid.agentName, kid.parent], ["Lead", "Lead", "Helper", "root"]);
  assert.deepEqual(sessionContext(lines, "root").compaction, { auto: true, strategy: "summary", thresholdPercent: 50, at: 500 });
  assert.equal(sessionContext(lines, "kid").compaction.at, null);
});
