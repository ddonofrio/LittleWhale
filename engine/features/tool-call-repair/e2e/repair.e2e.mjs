// The tool-call-repair feature through the public API, on the scripted model: names matched to the agent's tools,
// broken arguments ending the turn, reported, or healed, calls cut off by the output limit, and calls without an id.
import assert from "node:assert/strict";
import { call, callRaw, covers, harness, raw, say, test, toolResults } from "../../../testing/index.mjs";
import { cutOffArguments, invalidArgumentsText, TRUNCATED_TOOL_TURN_MESSAGE } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["tool-call-repair"];

/** A harness whose lead has `tools`, with the feature's options given and `a.txt` holding two lines. */
function repairing(t, options, script, tools = ["read"]) {
  return harness(t, { features: FEATURES, agents: [{ tools }], files: { "a.txt": "alpha\nbravo" }, options: { "tool-call-repair": options }, script });
}

const HEAL = { repairToolNames: "fuzzy", repairArguments: "heal" };
const REPORT = { repairToolNames: "off", repairArguments: "report" };

/** The tool calls of the lead's logged assistant messages. */
const loggedCalls = (h) => h.sessionEvents().filter((event) => event.type === "assistant/message").flatMap((event) => event.data.message.content.filter((block) => block.type === "tool-call"));

test("under letter case, READ runs read, and READ_FILE gets the unknown-tool error", async (t) => {
  covers(t, "tool-call-repair#case-repair", "tool-call-repair.repairToolNames:case");
  const h = await repairing(t, { repairToolNames: "case", repairArguments: "report" }, [call("READ", { file_path: "a.txt" }), call("READ_FILE", { file_path: "a.txt" }), say("Done.")]);
  await h.send("Read a.txt.");
  assert.deepEqual(loggedCalls(h).map((block) => block.name), ["read", "READ_FILE"]);
  assert.match(toolResults(h.requests()[1]).at(-1).text, /alpha/);
  assert.match(toolResults(h.requests()[2]).at(-1).text, /unknown tool "READ_FILE"/);
});

test("under close match, todo-write runs todo_write", async (t) => {
  covers(t, "tool-call-repair#fuzzy-unique-match", "tool-call-repair.repairToolNames:fuzzy");
  const h = await repairing(t, HEAL, [call("todo-write", { todos: [{ content: "Read a.txt", status: "pending" }] }), say("Done.")], ["todo_write"]);
  await h.send("Plan it.");
  assert.deepEqual(loggedCalls(h).map((block) => block.name), ["todo_write"]);
  assert.equal(h.lastToolResult().error, false);
  assert.ok(h.eventsOf("notice").some((event) => event.text.includes('"todo-write"')));
});

test("under close match, BASH is not sent to bash and gets the unknown-tool error", async (t) => {
  covers(t, "tool-call-repair#fuzzy-never-execution-class");
  const h = await repairing(t, HEAL, [call("BASH", { command: "echo hi > hi.txt", description: "Write hi" }), say("Done.")], ["read", "bash"]);
  await h.send("Say hi.");
  assert.match(h.lastToolResult().text, /unknown tool "BASH"/);
  assert.equal("hi.txt" in (await h.files()), false);
});

test("with repair off, Read gets the unknown-tool error and the turn goes on", async (t) => {
  covers(t, "tool-call-repair#off-unknown-tool", "tool-call-repair.repairToolNames:off");
  const h = await repairing(t, REPORT, [call("Read", { file_path: "a.txt" }), say("I used the wrong name.")]);
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "I used the wrong name.");
  assert.match(h.lastToolResult().text, /unknown tool "Read"/);
});

test("under end the turn, arguments that are not JSON end the turn with MALFORMED_RESPONSE", async (t) => {
  covers(t, "tool-call-repair#fail-turn-ends", "tool-call-repair.repairArguments:fail-turn");
  const h = await repairing(t, { repairToolNames: "off", repairArguments: "fail-turn" }, [callRaw("read", '{"file_path": "a"')]);
  const answer = await h.send("Read a.");
  assert.equal(answer.error, true);
  const end = h.sessionEvents().findLast((event) => event.type === "turn/end");
  assert.equal(end.data.reason.error.code, "MALFORMED_RESPONSE");
});

test("under tell the model, arguments that are not JSON give an error result asking for a rewrite, and the turn goes on", async (t) => {
  covers(t, "tool-call-repair#report-tells-model", "tool-call-repair.repairArguments:report");
  const h = await repairing(t, REPORT, [callRaw("read", '{"file_path": "a"'), say("I will fix it.")]);
  const answer = await h.send("Read a.");
  assert.equal(answer.text, "I will fix it.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.ok(result.text.startsWith("Error: The read tool was called with invalid arguments: "), result.text);
  assert.ok(result.text.endsWith(".\nPlease rewrite the input so it satisfies the expected schema."), result.text);
});

test("under repair, single quotes and a trailing comma are read as JSON", async (t) => {
  covers(t, "tool-call-repair#heal-relaxed-json", "tool-call-repair.repairArguments:heal");
  const h = await repairing(t, HEAL, [callRaw("read", "{'file_path': 'a.txt',}"), say("Done.")]);
  await h.send("Read a.txt.");
  assert.deepEqual(JSON.parse(loggedCalls(h)[0].arguments), { file_path: "a.txt" });
  assert.match(h.lastToolResult().text, /alpha/);
});

test("under repair, a number written as text for a number property runs as a number", async (t) => {
  covers(t, "tool-call-repair#heal-schema-types");
  const h = await repairing(t, HEAL, [call("read", { file_path: "a.txt", limit: "1" }), say("Done.")]);
  await h.send("Read the first line of a.txt.");
  assert.deepEqual(JSON.parse(loggedCalls(h)[0].arguments), { file_path: "a.txt", limit: 1 });
  const result = h.lastToolResult();
  assert.equal(result.error, false, result.text);
  assert.match(result.text, /alpha/);
  assert.doesNotMatch(result.text, /bravo/);
});

test("under repair, raw text given to a tool with one required text argument runs as that argument", async (t) => {
  covers(t, "tool-call-repair#heal-single-string");
  const h = await repairing(t, HEAL, [callRaw("read", "a.txt"), say("Done.")]);
  await h.send("Read a.txt.");
  assert.deepEqual(JSON.parse(loggedCalls(h)[0].arguments), { file_path: "a.txt" });
  assert.match(h.lastToolResult().text, /alpha/);
});

test("under repair, arguments whose brackets do not balance run balanced", async (t) => {
  covers(t, "tool-call-repair#heal-brackets");
  const h = await repairing(t, HEAL, [callRaw("todo_write", '{"todos": [{"content": "Read a.txt", "status": "pending"}}'), say("Done.")], ["todo_write"]);
  await h.send("Plan it.");
  assert.deepEqual(JSON.parse(loggedCalls(h)[0].arguments), { todos: [{ content: "Read a.txt", status: "pending" }] });
  assert.equal(h.lastToolResult().error, false, h.lastToolResult().text);
});

test("under repair, arguments cut off before their end are reported to the model", async (t) => {
  covers(t, "tool-call-repair#heal-irreparable-reported");
  const h = await repairing(t, HEAL, [callRaw("read", '{"file_path": "a.t'), say("I will fix it.")]);
  await h.send("Read a.txt.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /^Error: The read tool was called with invalid arguments: .*\nPlease rewrite the input so it satisfies the expected schema\.$/s);
});

test("arguments that break the tool's schema come back with the rewrite instruction", async (t) => {
  covers(t, "tool-call-repair#schema-violation-text");
  const h = await repairing(t, REPORT, [call("read", { path: "a.txt" }), say("I will fix it.")]);
  await h.send("Read a.txt.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.ok(result.text.startsWith("The read tool was called with invalid arguments: "), result.text);
  assert.ok(result.text.endsWith("\nPlease rewrite the input so it satisfies the expected schema."), result.text);
  assert.equal(result.text, invalidArgumentsText("read", result.text.slice("The read tool was called with invalid arguments: ".length, -".\nPlease rewrite the input so it satisfies the expected schema.".length)));
});

test("an answer cut off by the output limit while writing a call runs no call, and the call replays with a readable error", async (t) => {
  covers(t, "tool-call-repair#cut-off-call-not-run");
  const fragment = '{"file_path": "a.t';
  const h = await repairing(t, HEAL, [callRaw("read", fragment, { finish: "length" }), say("Done.")]);
  await h.send("Read a.txt.");
  assert.equal(h.sessionEvents().filter((event) => event.type === "tool/result").length, 0);
  // DeepSeek Harness drops the calls of an answer cut off by the output limit from the message it logs; the stream
  // it records shows the call as the gateway sent it.
  const message = h.sessionEvents().find((event) => event.type === "assistant/message");
  const ended = message.data.stream.map((entry) => entry.chunk?.block).filter((block) => block?.type === "tool-call");
  assert.deepEqual(ended.map((block) => block.arguments), [cutOffArguments(fragment)]);
  assert.equal(h.sessionEvents().findLast((event) => event.type === "turn/end").data.reason.kind, "max-tokens");
  assert.ok(h.eventsOf("notice").some((event) => event.text === TRUNCATED_TOOL_TURN_MESSAGE));
});

test("a tool call the server sent without an id gets one, and runs", async (t) => {
  covers(t, "tool-call-repair#missing-id-filled");
  const chunk = (delta, finish = null) => ({ id: "x", object: "chat.completion.chunk", created: 0, model: "lead", choices: [{ index: 0, delta, finish_reason: finish }] });
  const noId = raw([
    chunk({ role: "assistant", tool_calls: [{ index: 0, type: "function", function: { name: "read", arguments: '{"file_path": "a.txt"}' } }] }),
    chunk({}, "tool_calls"),
    "[DONE]",
  ]);
  const h = await repairing(t, HEAL, [noId, say("Done.")]);
  await h.send("Read a.txt.");
  assert.match(loggedCalls(h)[0].id, /^call_[0-9a-f]{16}$/);
  assert.match(h.lastToolResult().text, /alpha/);
});
