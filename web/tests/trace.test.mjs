// A harness node's trace grouped as DeepSeek Harness shows it: sessions, turns, steps, and entries.
import assert from "node:assert/strict";
import { test } from "node:test";
import { harnessChat, traceTree } from "../public/trace.js";

const event = (sessionId, type, data, time = 1000) => ({ sessionId, type, seq: 0, time, data });

test("events group into sessions, turns, and steps, with tool results on their calls", () => {
  const events = [
    event("root", "turn/start", { turn: 1 }),
    event("root", "step/start", { turn: 1, step: 1 }),
    event("root", "user/message", { content: [{ type: "text", text: "Fix it." }], source: { kind: "user" } }),
    event("root", "user/message", { content: [{ type: "text", text: "<system-reminder>" }], source: { kind: "runtime-context" } }),
    event("root", "assistant/message", { message: { content: [{ type: "reasoning", text: "hmm" }, { type: "tool-call", id: "c1", name: "read", arguments: "{}" }], source: { model: "m" } } }),
    event("root", "tool/call", { callId: "c1", name: "read", arguments: '{"path":"a"}' }),
    event("root", "tool/result", { message: { toolCallId: "c1", content: [{ type: "text", text: "nope" }], isError: true } }),
    event("child", "session/title", { title: "helper" }),
    event("child", "turn/start", { turn: 1 }),
    event("child", "step/start", { turn: 1, step: 1 }),
    event("child", "assistant/message", { message: { content: [{ type: "text", text: "Done." }], source: { model: "m" } } }),
    event("root", "step/start", { turn: 1, step: 2 }),
    event("root", "todo/write", { todos: [{ content: "A", status: "pending" }] }),
    event("root", "turn/end", { turn: 1, reason: { kind: "completed" } }, 4000),
  ];
  const [root, child] = traceTree(events, "root");
  assert.equal(root.root, true);
  assert.equal(child.title, "helper");
  assert.deepEqual([root.turns[0].end, root.turns[0].reason], [4000, "completed"]);
  const [first, second] = root.turns[0].steps;
  assert.deepEqual(first.entries.map((entry) => entry.kind), ["user", "context", "assistant", "tool"]);
  assert.deepEqual(first.entries[2], { kind: "assistant", thinking: "hmm", text: "", model: "m" });
  assert.deepEqual(first.entries[3], { kind: "tool", name: "read", arguments: '{"path":"a"}', result: "nope", error: true });
  assert.deepEqual(second.entries, [{ kind: "plan", todos: [{ content: "A", status: "pending" }] }]);
  assert.equal(child.turns[0].steps[0].entries[0].text, "Done.");
  // The harness's own chat: what it was told, the tools it used, and what it said; not its subagents'.
  events.push(event("root", "assistant/message", { message: { content: [{ type: "text", text: "Fixed." }] } }, 5000));
  assert.deepEqual(harnessChat(events, "root"), [
    { role: "user", text: "Fix it.", time: 1000 },
    { role: "tool", text: "read", time: 1000, error: true },
    { role: "agent", text: "Fixed.", time: 5000 },
  ]);
});

test("what an agent's planner did is a note where it happened, and its bookkeeping shows nothing", () => {
  const type = "plugin:littlewhale/smart-planner";
  const events = [
    event("root", "turn/start", { turn: 1 }),
    event("root", "step/start", { turn: 1, step: 1 }),
    event("root", type, { kind: "plan", change: { op: "request", text: "Go." } }),
    event("root", type, { kind: "reviewing", activity: "Planner reviewing lead" }),
    event("root", type, { kind: "review", text: "Planner of lead, review 1: goal: g.", thought: ["It has", "no goal."] }),
    event("root", type, { kind: "review", text: "Planner of lead, review 2.", thought: [] }),
  ];
  assert.deepEqual(traceTree(events, "root")[0].turns[0].steps[0].entries, [{ kind: "note", text: "Planner of lead, review 1: goal: g.", thinking: "It has\n\nno goal." }, { kind: "note", text: "Planner of lead, review 2." }]);
});

test("a call the agents decided among themselves is a note where it happened, and the user's own answers show none", () => {
  const type = "plugin:littlewhale/approval-flow";
  const events = [
    event("child", "turn/start", { turn: 1 }),
    event("child", "step/start", { turn: 1, step: 1 }),
    event("child", type, { kind: "answer", tool: "bash", choice: "once" }),
    event("child", type, { kind: "decision", outcome: "allowed", text: "lead allowed a call of coder-1." }),
  ];
  assert.deepEqual(traceTree(events, "child")[0].turns[0].steps[0].entries, [{ kind: "note", text: "lead allowed a call of coder-1." }]);
});

test("the harness's own chat holds the pictures each tool call showed the agent, also once compaction pruned the result", () => {
  const image = { type: "image", attachment: { attachmentId: `sha256:${"a".repeat(64)}`, mediaType: "image/png", width: 40, height: 30 } };
  const result = (content) => event("child", "tool/result", { message: { toolCallId: "c1", content } }, 2000);
  const events = [
    event("child", "tool/call", { callId: "c1", name: "browser_screenshot", arguments: "{}" }),
    result([{ type: "text", text: "Page" }, image]),
    result([{ type: "text", text: "(pruned)" }]),
  ];
  assert.deepEqual(harnessChat(events, "child"), [
    { role: "tool", text: "browser_screenshot", time: 1000, error: false, call: "c1", pictures: [{ id: image.attachment.attachmentId, file: `${"a".repeat(64)}.png`, width: 40, height: 30 }] },
  ]);
});
