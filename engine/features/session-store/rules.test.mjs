import assert from "node:assert/strict";
import { test } from "node:test";
import feature from "./feature.mjs";
import { DAY_MS, describeSession, expiredRoots, FORK_RECORD, treeOf } from "./rules.mjs";
import { parseTranscript, TranscriptError, transcriptEvents, UNPAIRED_RESULT } from "./transcript.mjs";

const now = 100 * DAY_MS;

test("a session idle past the retention is expired, and a fresh one is not", () => {
  const rows = [{ id: "old", updated: now - 31 * DAY_MS }, { id: "new", updated: now - 29 * DAY_MS }];
  const { expired, roots } = expiredRoots(rows, { maxAgeDays: 30, busy: new Set(), now });
  assert.deepEqual([...expired], ["old"]);
  assert.deepEqual(roots, ["old"]);
});

test("a tree is as fresh as its freshest session, and a child as its top", () => {
  const rows = [
    { id: "top", updated: now - 40 * DAY_MS },
    { id: "kid", parent: "top", updated: now - 1 * DAY_MS },
    { id: "lone", updated: now - 40 * DAY_MS },
    { id: "lone-kid", parent: "lone", updated: now - 40 * DAY_MS },
  ];
  const { expired, roots } = expiredRoots(rows, { maxAgeDays: 30, busy: new Set(), now });
  assert.deepEqual([...expired].sort(), ["lone", "lone-kid"]);
  assert.deepEqual(roots, ["lone"]);
});

test("a tree with a busy session is kept whole", () => {
  const rows = [{ id: "top", updated: 0 }, { id: "kid", parent: "top", updated: 0 }];
  const { expired, skipped } = expiredRoots(rows, { maxAgeDays: 1, busy: new Set(["kid"]), now });
  assert.equal(expired.size, 0);
  assert.deepEqual(skipped.sort(), ["kid", "top"]);
});

test("a session's tree is itself and everything below it", () => {
  const rows = [{ id: "a" }, { id: "b", parent: "a" }, { id: "c", parent: "b" }, { id: "d" }];
  assert.deepEqual(treeOf("a", rows), ["a", "b", "c"]);
  assert.deepEqual(treeOf("d", rows), ["d"]);
});

test("a session is described by its latest title, its turns, and its cost", () => {
  const header = { id: "s", cwd: "/w", parentSession: "p", origin: "subagent", createdAt: 5 };
  const record = { type: "plugin:littlewhale/cost-accounting", data: { kind: "request", provider: "p", model: "m", tokens: { input: 3, cacheRead: 0, cacheWrite: 0, output: 1, reasoning: 0 }, counted: "provider", cost: 0.5, costFrom: "provider" } };
  const described = describeSession(header, [
    { type: "session/title", data: { title: "First" } },
    { type: "turn/start", data: {} },
    record,
    { type: "session/title", data: { title: "Second" } },
    { type: "turn/start", data: {} },
  ]);
  assert.deepEqual([described.id, described.folder, described.parent, described.subagent, described.title, described.turns, described.cost.cost], ["s", "/w", "p", true, "Second", 2, 0.5]);
  assert.equal(describeSession({ id: "x", createdAt: 1 }, []).cost, null);
  assert.equal(describeSession({ id: "x", createdAt: 1 }, []).forkedFrom, null);
});

test("a branch is described by its own turns and cost, after the inherited prefix, and names the session it was branched from", () => {
  const record = (cost) => ({ type: "plugin:littlewhale/cost-accounting", data: { kind: "request", provider: "p", model: "m", tokens: { input: 3, cacheRead: 0, cacheWrite: 0, output: 1, reasoning: 0 }, counted: "provider", cost, costFrom: "provider" } });
  const inherited = [
    { type: "session/title", data: { title: "Saved" } },
    { type: "turn/start", data: {} },
    record(0.25),
    { type: "turn/end", data: {} },
    { type: "session/end-seed", data: { inherited: true } },
    { type: FORK_RECORD, data: { from: "saved", endSeq: 4 } },
  ];
  const fresh = describeSession({ id: "b", createdAt: 1, isSeeded: true }, inherited);
  assert.deepEqual([fresh.title, fresh.turns, fresh.cost, fresh.forkedFrom], ["Saved", 0, null, "saved"]);
  const ran = describeSession({ id: "b", createdAt: 1, isSeeded: true }, [...inherited, { type: "turn/start", data: {} }, record(0.5), { type: "turn/end", data: {} }]);
  assert.deepEqual([ran.turns, ran.cost.cost, ran.cost.own.requests], [1, 0.5, 1]);
  // A restored log's marker is not inherited: an imported session counts every turn as its own.
  const imported = describeSession({ id: "i", createdAt: 1 }, [{ type: "turn/start", data: {} }, record(0.25), { type: "session/end-seed", data: {} }]);
  assert.deepEqual([imported.turns, imported.cost.cost, imported.forkedFrom], [1, 0.25, null]);
});

test("the import plugin is mounted only when transcripts may be imported", () => {
  assert.deepEqual(feature.compile({ options: { transcriptImport: false } }), {});
  assert.equal(feature.compile({ options: { transcriptImport: true } }).root[0].id, "littlewhale-session-store");
});

/** A Claude Code transcript: a question, a tool call and its result, an answer, and a second question. */
const CLAUDE = [
  { type: "summary", summary: "ignored" },
  { type: "user", version: "2.1.3", message: { role: "user", content: "What is in notes.txt?" } },
  { type: "assistant", version: "2.1.3", message: { role: "assistant", model: "claude-sonnet-4", content: [{ type: "thinking", thinking: "Read it." }, { type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "notes.txt" } }] } },
  { type: "user", version: "2.1.3", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: [{ type: "text", text: "buy milk" }] }] } },
  { type: "assistant", version: "2.1.3", message: { role: "assistant", content: [{ type: "text", text: "It says: buy milk." }] } },
  { type: "user", version: "2.1.3", isSidechain: true, message: { role: "user", content: "ignored" } },
  { type: "user", version: "2.1.3", message: { role: "user", content: [{ type: "text", text: "Thanks." }] } },
].map((line) => JSON.stringify(line)).join("\n");

test("a Claude Code transcript is read into user and assistant steps with paired tool calls", () => {
  const transcript = parseTranscript(CLAUDE);
  assert.equal(transcript.format, "claude");
  assert.deepEqual(transcript.sourceModel, { providerID: "anthropic", modelID: "claude-sonnet-4" });
  assert.deepEqual(transcript.steps.map((step) => step.role), ["user", "assistant", "assistant", "user"]);
  assert.deepEqual(transcript.steps[1].parts.map((part) => part.type), ["reasoning", "tool_call", "tool_result"]);
});

test("a Codex transcript is read, with its function calls and outputs", () => {
  const lines = [
    { type: "session_meta", payload: { cli_version: "0.42.0", model_provider: "openai" } },
    { type: "turn_context", payload: { model: "gpt-5-codex" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "List files." }] } },
    { type: "response_item", payload: { type: "function_call", call_id: "c1", name: "shell", arguments: "{\"command\":[\"ls\"]}" } },
    { type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: "a.txt" } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "One file: a.txt." }] } },
  ].map((line) => JSON.stringify(line)).join("\n");
  const transcript = parseTranscript(lines);
  assert.equal(transcript.format, "codex");
  assert.deepEqual(transcript.sourceModel, { providerID: "openai", modelID: "gpt-5-codex" });
  assert.deepEqual(transcript.steps.map((step) => step.role), ["user", "assistant", "assistant"]);
  assert.deepEqual(transcript.steps[1].parts[0].input, { command: ["ls"] });
});

test("a transcript that cannot be read says why", () => {
  assert.throws(() => parseTranscript(""), new TranscriptError("Empty input"));
  assert.throws(() => parseTranscript("{"), /Line 1: invalid JSON/);
  assert.throws(() => parseTranscript(JSON.stringify({ type: "other" })), /Unrecognized session format/);
  assert.throws(() => parseTranscript(JSON.stringify({ type: "user", version: "1.0", message: { role: "user", content: "x" } })), /Unsupported Claude major version: 1/);
  assert.throws(() => parseTranscript(JSON.stringify({ type: "response_item", payload: {} })), /Missing session_meta/);
});

test("a transcript becomes one turn per user message, one step per assistant message, each call with its result", () => {
  let n = 0;
  const { events, messages, dropped } = transcriptEvents(parseTranscript(CLAUDE), { preset: "lw-lead", id: () => `id-${(n += 1)}` });
  assert.deepEqual(events.map(([type]) => type), [
    "agent-preset/selected",
    "turn/start", "step/start", "system/message", "user/message",
    "assistant/message", "tool/call", "tool/result", "step/end",
    "step/start", "assistant/message", "step/end", "turn/end",
    "turn/start", "step/start", "user/message", "step/end", "turn/end",
  ]);
  assert.equal(messages, 4);
  assert.deepEqual(dropped, ["reasoning, which cannot be replayed to another model"]);
  const call = events.find(([type]) => type === "assistant/message")[1].message.content[0];
  assert.deepEqual(call, { type: "tool-call", id: "toolu_1", name: "Read", arguments: "{\"file_path\":\"notes.txt\"}" });
  const result = events.find(([type]) => type === "tool/result");
  assert.deepEqual(result[1].message.content, [{ type: "text", text: "buy milk" }]);
  assert.deepEqual(result[2], { surfaceOp: "append" });
  const system = events.find(([type]) => type === "system/message")[1].message;
  assert.deepEqual([system.content, system.source], [[], { kind: "system-prompt" }]);
});

test("a call the transcript left unanswered gets an error result", () => {
  const lines = [
    { type: "user", version: "2.0.0", message: { role: "user", content: "Go." } },
    { type: "assistant", version: "2.0.0", message: { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Bash", input: {} }] } },
  ].map((line) => JSON.stringify(line)).join("\n");
  const { events } = transcriptEvents(parseTranscript(lines));
  const result = events.find(([type]) => type === "tool/result")[1].message;
  assert.deepEqual([result.content[0].text, result.isError], [UNPAIRED_RESULT, true]);
});

test("a transcript without a user message, or starting with an assistant's, is refused", () => {
  const assistantFirst = [{ type: "assistant", version: "2.0.0", message: { role: "assistant", content: [{ type: "text", text: "Hi." }] } }, { type: "user", version: "2.0.0", message: { role: "user", content: "x" } }].map((line) => JSON.stringify(line)).join("\n");
  assert.throws(() => transcriptEvents(parseTranscript(assistantFirst)), /starts with an assistant message/);
  const noUser = JSON.stringify({ type: "assistant", version: "2.0.0", message: { role: "assistant", content: [{ type: "text", text: "Hi." }] } });
  assert.throws(() => transcriptEvents(parseTranscript(noUser)), /contains no user messages/);
});
