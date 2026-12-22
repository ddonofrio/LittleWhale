// A run's trace: each session event as a line, cut for size, and what an event says an agent is doing.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { activityOfEvent, agentLine, readTrace, setTraceAside, traceFile, traceLine } from "../trace-log.mjs";

test("a trace keeps a request's tools by name and price, and each message's place and price", () => {
  const header = traceLine("s", { type: "request/header", seq: 3, time: 1, data: { reason: "initial", header: { config: {}, tools: [{ name: "read", description: "d".repeat(400), parameters: {} }] } } });
  assert.deepEqual(header, { sessionId: "s", type: "request/header", seq: 3, time: 1, data: { reason: "initial", tools: [{ name: "read", tokens: 112 }] } });
  const long = traceLine("s", { type: "user/message", seq: 4, time: 2, surfaceOp: "append", data: { content: [{ type: "text", text: "x".repeat(40_000) }] } });
  assert.deepEqual([long.surfaceOp, long.tokens.text], ["append", 10_008]);
  assert.ok(long.data.content[0].text.length < 40_000);
});

test("an agent line names the session's agent, who launched it, and how it compacts", () => {
  assert.deepEqual(agentLine("s2", { agentId: "a", name: "Helper", parent: "s1", compaction: null }, 5), { sessionId: "s2", type: "littlewhale/agent", seq: null, time: 5, data: { agentId: "a", name: "Helper", parent: "s1", compaction: null } });
});

test("a trace is read line by line, skipping what is not JSON", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-trace-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "n1.trace.jsonl"), '{"type":"turn/start"}\nnot json\n{"type":"turn/end"}\n');
  assert.deepEqual((await readTrace(folder, "n1")).map((line) => line.type), ["turn/start", "turn/end"]);
  assert.deepEqual(await readTrace(folder, "../n1"), []);
});

test("a session event says in a few words what its agent is doing", () => {
  assert.equal(activityOfEvent({ type: "tool/call", data: { name: "write" } }), "Using write");
  assert.equal(activityOfEvent({ type: "subagent/catalog", data: {} }), "Working with subagents");
  assert.equal(activityOfEvent({ type: "compaction/start", data: {} }), "Compacting its context");
  assert.equal(activityOfEvent({ type: "user/message", data: {} }), null);
});

test("while its planner reviews an agent, that is what the agent's line says", () => {
  const type = "plugin:littlewhale/smart-planner";
  assert.equal(activityOfEvent({ type, data: { kind: "reviewing", activity: "Planner reviewing lead" } }), "Planner reviewing lead");
  assert.equal(activityOfEvent({ type, data: { kind: "review", text: "…" } }), null);
});

test("a node's trace is set aside, numbered, when it starts a new conversation", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-trace-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  assert.equal(await setTraceAside(folder, "h"), null);
  await writeFile(traceFile(folder, "h"), "first\n");
  assert.equal(await setTraceAside(folder, "h"), join(folder, "conversations", "h", "1.trace.jsonl"));
  await writeFile(traceFile(folder, "h"), "second\n");
  await setTraceAside(folder, "h");
  assert.deepEqual((await readdir(join(folder, "conversations", "h"))).sort(), ["1.trace.jsonl", "2.trace.jsonl"]);
  assert.equal(await readFile(join(folder, "conversations", "h", "2.trace.jsonl"), "utf8"), "second\n");
  assert.deepEqual(await readTrace(folder, "h"), []);
});
