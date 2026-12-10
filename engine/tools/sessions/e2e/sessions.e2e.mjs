// The sessions family through the public API, on the scripted model: a first node of an engine leaves a session
// behind, and a second node's agent lists, searches, traces, and reads it.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["environment"];

const SESSION_TOOLS = ["list_session", "list_workspace", "session_search", "session_trace", "session_event_read", "session_event_search", "session_event_trace"];

/**
 * Run a first node that talks about narwhals, then a second node of the same engine whose lead makes `calls`
 * (each a step, or a function of the first session's id). Resolves with both sessions' ids and each tool result.
 * @param {{ environment?: string }} [second]  another environment folder for the second node
 */
async function lookBack(t, calls, second = {}) {
  let earlier;
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: SESSION_TOOLS }],
    script: [say("The secret word is narwhal."), ...calls.map((step) => (typeof step === "function" ? () => step(earlier) : step)), say("Done.")],
  });
  earlier = (await h.send("Remember the word narwhal.")).session;
  const node = await h.open(second.environment ? { environment: { folder: second.environment } } : {});
  t.after(() => node.close());
  const answer = await node.send({ text: "Look back at earlier work." });
  const results = toolResults(h.requests().at(-1));
  return { h, earlier, current: answer.session, texts: results.map((result) => result.text) };
}

test("list_session lists the engine's sessions, newest first", async (t) => {
  covers(t, "tool.list_session:valid");
  const { h, earlier, current, texts } = await lookBack(t, [call("list_session", {})]);
  const listed = JSON.parse(texts[0]);
  assert.deepEqual(listed.map((entry) => entry.session_id), [current, earlier]);
  assert.deepEqual(Object.keys(listed[0]).sort(), ["created_at", "session_id", "title", "updated_at"]);
  assert.deepEqual(toolNames(h.requests()[0]).sort(), [...SESSION_TOOLS].sort());
});

test("a page size out of range comes back as an error naming the range", async (t) => {
  covers(t, "tool.list_session:invalid-arguments");
  const { texts } = await lookBack(t, [call("list_session", { limit: 0 })]);
  assert.equal(texts[0], "Error: invalid arguments: limit must be an integer from 1 to 100");
});

test("list_workspace lists the registered workspaces, none in a node of its own", async (t) => {
  covers(t, "tool.list_workspace:valid");
  const { texts } = await lookBack(t, [call("list_workspace", {})]);
  assert.deepEqual(JSON.parse(texts[0]), []);
});

test("session_search finds the earlier session that mentions a word, with the matching excerpt", async (t) => {
  covers(t, "tool.session_search:valid");
  const { earlier, texts } = await lookBack(t, [call("session_search", { query: "narwhal" })]);
  assert.match(texts[0], /^Session search results \(1\):/);
  assert.match(texts[0], new RegExp(`1\\. Session ${earlier} — untitled`));
  assert.match(texts[0], /Snippet: Remember the word narwhal\./);
});

test("session_search without a query comes back as an error naming it", async (t) => {
  covers(t, "tool.session_search:invalid-arguments");
  const { texts } = await lookBack(t, [call("session_search", {})]);
  assert.match(texts[0], /^Error: invalid arguments: .*query/);
});

test("sessions of another environment are not searchable or readable", async (t) => {
  covers(t, "tool.session_search:boundary");
  const elsewhere = await mkdtemp(join(tmpdir(), "lw-elsewhere-"));
  t.after(() => rm(elsewhere, { recursive: true, force: true }));
  const { texts } = await lookBack(t, [call("session_search", { query: "narwhal" }), (earlier) => call("session_trace", { session_id: earlier })], { environment: elsewhere });
  assert.doesNotMatch(texts[0], /narwhal/);
  assert.equal(texts[1], "Error: session target is outside the caller workspace");
});

test("session_trace shows an earlier session's place among its ancestors and descendants", async (t) => {
  covers(t, "tool.session_trace:valid");
  const { earlier, texts } = await lookBack(t, [(id) => call("session_trace", { session_id: id })]);
  assert.match(texts[0], new RegExp(`^Session ${earlier} — untitled`));
  assert.match(texts[0], /Ancestors \(nearest first\):\n- none \(target is a root session\)/);
});

test("session_trace of a session that does not exist is refused like one outside the workspace", async (t) => {
  covers(t, "tool.session_trace:failure");
  const { texts } = await lookBack(t, [call("session_trace", { session_id: "session-00000000000000000000000000000000" })]);
  assert.equal(texts[0], "Error: session target is outside the caller workspace");
});

test("session_event_read returns one event of a session in full, as JSON", async (t) => {
  covers(t, "tool.session_event_read:valid");
  const { earlier, texts } = await lookBack(t, [(id) => call("session_event_read", { session_id: id, seq: 1 })]);
  assert.match(texts[0], new RegExp(`^Session ${earlier} — untitled\\nTarget event seq 1:\\n\`\`\`json\\n`));
  assert.match(texts[0], /"seq": 1/);
});

test("session_event_read of an event that does not exist says so", async (t) => {
  covers(t, "tool.session_event_read:failure");
  const { texts } = await lookBack(t, [(id) => call("session_event_read", { session_id: id, seq: 99_999 })]);
  assert.equal(texts[0], "Error: session event was not found");
});

test("session_event_search finds the events of one session that match a query", async (t) => {
  covers(t, "tool.session_event_search:valid");
  const { texts } = await lookBack(t, [(id) => call("session_event_search", { session_id: id, query: "narwhal" })]);
  assert.match(texts[0], /Event search results \(\d+\):/);
  assert.match(texts[0], /user\/message/);
  assert.match(texts[0], /narwhal/);
});

test("session_event_trace shows what replaced an event and what it cites", async (t) => {
  covers(t, "tool.session_event_trace:valid");
  const { texts } = await lookBack(t, [(id) => call("session_event_trace", { session_id: id, seq: 1 })]);
  assert.match(texts[0], /Target: seq 1 \| /);
  assert.match(texts[0], /Replaced by: none/);
});
