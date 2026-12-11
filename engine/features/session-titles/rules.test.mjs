import assert from "node:assert/strict";
import { test } from "node:test";
import feature, { DEFERRED_MAX_TITLE_BYTES, FIRST_PROMPT, TITLE_SERVICE } from "./feature.mjs";
import { childTitle, cleanTitle, emptyInput, foldInput, MAX_ATTEMPTS, shouldTitle, titleRequest } from "./rules.mjs";
import { TITLE_SYSTEM } from "./texts.mjs";

const user = (seq, text, kind = "user") => ({ type: "user/message", seq, data: { content: [{ type: "text", text }], source: { kind } } });
const callOf = (seq, callId, name) => ({ type: "tool/call", seq, data: { callId, name } });
const resultOf = (seq, callId, text, isError = false) => ({ type: "tool/result", seq, data: { message: { toolCallId: callId, content: [{ type: "text", text }], isError } } });
const fold = (events) => events.reduce(foldInput, emptyInput());

test("the input counts human messages, keeps the latest four, and forgets tools at each one", () => {
  const input = fold([user(1, "one"), callOf(2, "c1", "read"), resultOf(3, "c1", "found"), user(4, "two"), user(5, "three"), user(6, "four"), user(7, "five"), user(8, "   "), user(9, "notice", "runtime-context")]);
  assert.equal(input.users, 5);
  assert.deepEqual(input.recent.map((message) => message.seq), [4, 5, 6, 7]);
  assert.deepEqual(input.tools, []);
});

test("a tool that ran without error since the latest message counts, at most two", () => {
  const input = fold([user(1, "go"), callOf(2, "a", "read"), resultOf(3, "a", "x"), callOf(4, "b", "grep"), resultOf(5, "b", "no", true), callOf(6, "c", "glob"), resultOf(7, "c", "y"), callOf(8, "d", "ls"), resultOf(9, "d", "z")]);
  assert.deepEqual(input.tools, [{ name: "read", output: "x" }, { name: "glob", output: "y" }]);
});

test("a deferred title waits for a second message, a tool that ran, or a long first message", () => {
  assert.equal(shouldTitle(fold([user(1, "hi")]), 0), false);
  assert.equal(shouldTitle(fold([user(1, "hi"), user(2, "fix the build")]), 0), true);
  assert.equal(shouldTitle(fold([user(1, "hi"), callOf(2, "a", "read"), resultOf(3, "a", "x")]), 0), true);
  assert.equal(shouldTitle(fold([user(1, "x".repeat(200))]), 0), true);
  assert.equal(shouldTitle(fold([user(1, "x".repeat(199))]), 0), false);
  assert.equal(shouldTitle(emptyInput(), 0), false);
});

test("no title request after four", () => {
  const input = fold([user(1, "a"), user(2, "b")]);
  assert.equal(shouldTitle(input, MAX_ATTEMPTS - 1), true);
  assert.equal(shouldTitle(input, MAX_ATTEMPTS), false);
});

test("the request quotes the latest messages, each cut to 1000 characters, and what the tools found, each cut to 500", () => {
  const input = fold([user(1, "a".repeat(1200)), callOf(2, "c", "read"), resultOf(3, "c", `  ${"b".repeat(600)}`)]);
  const text = titleRequest(input);
  assert.ok(text.startsWith("Generate a title for this conversation:\n\nTitle the task, not the reference."));
  assert.ok(text.includes(`User messages, oldest to newest:\n1. ${"a".repeat(1000)}\n\nWork done so far:\n- read\n${"b".repeat(498)}`));
  assert.ok(!text.includes("a".repeat(1001)));
});

test("an answer loses its thought and keeps its first line, cut past 100 characters", () => {
  assert.equal(cleanTitle("<think>\nhmm\n</think>\n\n  Fixing the build  \nmore"), "Fixing the build");
  assert.equal(cleanTitle("<think>a</think><think>b</think>Title"), "Title");
  assert.equal(cleanTitle("x".repeat(101)), `${"x".repeat(97)}...`);
  assert.equal(cleanTitle("y".repeat(100)), "y".repeat(100));
  assert.equal(cleanTitle("<think>only</think>  \n "), null);
});

test("a subagent's title is its description and its agent", () => {
  assert.equal(childTitle("fix the bug", "Coder"), "fix the bug (@Coder subagent)");
});

test("the system prompt is Kilo Code's title agent's", () => {
  assert.ok(TITLE_SYSTEM.startsWith("You are a title generator. You output ONLY a thread title. Nothing else."));
  assert.ok(TITLE_SYSTEM.endsWith("</examples>"));
});

test("compile mounts nothing when off, the first-prompt provider for first-prompt, and the plugin for deferred", () => {
  const definition = { providers: [{ id: "p", kind: "x" }], agents: [{ models: [{ providerId: "p", modelId: "m" }] }], options: {} };
  assert.deepEqual(feature.compile({ definition, options: { sessionTitles: "off" }, routes: { p: "lw-p" } }), {});
  const first = feature.compile({ definition, options: { sessionTitles: "first-prompt" }, routes: { p: "lw-p" } }).root;
  assert.deepEqual(first.map((row) => row.id), ["lw-session-title", "lw-session-title-llm", "littlewhale-session-titles"]);
  assert.deepEqual(first[0].config, TITLE_SERVICE);
  assert.deepEqual(first[1].config, FIRST_PROMPT);
  const withHelper = feature.compile({ definition: { ...definition, options: { "auxiliary-model": { auxiliaryModel: "p/tiny" } } }, options: { sessionTitles: "first-prompt" }, routes: { p: "lw-p" } }).root;
  assert.deepEqual([withHelper[1].config.provider, withHelper[1].config.model], ["lw-p", "tiny"]);
  const deferred = feature.compile({ definition, options: { sessionTitles: "deferred" }, routes: { p: "lw-p" } }).root;
  assert.deepEqual(deferred.map((row) => row.id), ["lw-session-title", "littlewhale-session-titles"]);
  assert.equal(deferred[0].config.maxTitleBytes, DEFERRED_MAX_TITLE_BYTES);
  assert.deepEqual(deferred[1].config, { mode: "deferred", route: null });
});
