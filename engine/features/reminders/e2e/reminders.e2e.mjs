// The reminders feature through the public API, on the scripted model: one test for each moment a reminder may
// name, the context-over reminder sent once, the placement as a user message, an agent's own rules over the
// harness's, and no rule changing nothing.
import assert from "node:assert/strict";
import { SCRIPTED } from "../../../testing/harness.mjs";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import reminders from "../feature.mjs";

/** Files the agent reads, one per call. */
const FILES = { "a.txt": "alpha", "b.txt": "bravo", "c.txt": "charlie", "d.txt": "delta" };

/** A reminder rule, with the fields a moment ignores at a value. */
const rule = (when, text, tool = "", percent = 0) => ({ when, text, tool, percent });

/** A harness whose lead reads and greps, with the reminders given and other features named. */
function lead(t, rules, script, spec = {}) {
  const { features = [], options = {}, ...rest } = spec;
  return harness(t, { features: [...features, reminders], agents: [{ tools: ["read", "grep"] }], files: FILES, options: { ...options, reminders: { reminders: rules } }, script, ...rest });
}

/** The messages of a recorded request. */
const messagesOf = (request) => request.body.messages;

/** The text of a message's content. */
const textOf = (message) => (typeof message.content === "string" ? message.content : message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"));

/** For each request, the text of its last tool result, or "" when it has none. */
const lastResults = (h) => h.requests().map((request) => toolResults(request).at(-1)?.text ?? "");

test("a session-start reminder ends the first message of the session, and no later one", async (t) => {
  covers(t, "reminders#session-start", "reminders.reminders:one");
  const h = await lead(t, [rule("session-start", "Read the brief before anything else.")], [say("First."), say("Second.")]);
  await h.send("Hello.");
  await h.send("Again.");
  const [first, second] = h.requests();
  const opening = messagesOf(first).filter((message) => message.role === "user");
  assert.ok(textOf(opening[0]).startsWith("Hello."), textOf(opening[0]));
  assert.ok(textOf(opening[0]).endsWith("Read the brief before anything else."), textOf(opening[0]));
  const later = messagesOf(second).filter((message) => message.role === "user");
  assert.equal(textOf(later.at(-1)), "Again.");
  assert.equal(messagesOf(second).filter((message) => /Read the brief/.test(textOf(message))).length, 1);
});

test("an after-tool reminder ends the results of its tool's calls only, and one with no tool every call's", async (t) => {
  covers(t, "reminders#after-tool", "reminders.reminders:many");
  const rules = [rule("after-tool", "Note what the file holds.", "read"), rule("after-tool", "Keep going.")];
  const h = await lead(t, rules, [call("read", { file_path: "a.txt" }), call("grep", { pattern: "alpha" }), say("Done.")]);
  await h.send("Look at the files.");
  const results = lastResults(h);
  assert.match(results[1], /alpha/);
  assert.ok(results[1].endsWith("\n\nNote what the file holds.\n\nKeep going."), results[1]);
  assert.doesNotMatch(results[2], /Note what the file holds/);
  assert.ok(results[2].endsWith("\n\nKeep going."), results[2]);
});

test("an after-tool-error reminder ends the result of a failed call, and not of a call that did not fail", async (t) => {
  covers(t, "reminders#after-tool-error");
  const h = await lead(t, [rule("after-tool-error", "List the folder before reading again.", "read")], [call("read", { file_path: "missing.txt" }), call("read", { file_path: "a.txt" }), say("Done.")]);
  await h.send("Read the files.");
  const results = lastResults(h);
  assert.match(results[1], /^Error/);
  assert.ok(results[1].endsWith("\n\nList the folder before reading again."), results[1]);
  assert.match(results[2], /alpha/);
  assert.doesNotMatch(results[2], /List the folder/);
});

test("a steps-left reminder ends the result of the step after which stepsLeftNotice steps remain, once", async (t) => {
  covers(t, "reminders#steps-left");
  const reads = ["a.txt", "b.txt", "c.txt", "d.txt"].map((name) => call("read", { file_path: name }));
  const h = await lead(t, [rule("steps-left", "Write your notes to the file now.")], [...reads, say("Done.")], {
    features: ["step-limit"],
    options: { "step-limit": { maxSteps: 4, stepCounting: "tool-rounds", stepLimitAction: "final-pass", stepsLeftNotice: 2 } },
  });
  await h.send("Read the files.");
  const results = lastResults(h);
  // Request 3 carries the result of the second read: two of four steps remain.
  assert.match(results[2], /bravo/);
  assert.match(results[2], /Write your notes to the file now\./);
  for (const index of [1, 3, 4]) assert.doesNotMatch(results[index] ?? "", /Write your notes/);
});

test("with no step limit, a steps-left reminder is never sent", async (t) => {
  covers(t, "reminders#steps-left");
  const h = await lead(t, [rule("steps-left", "Write your notes to the file now.")], [call("read", { file_path: "a.txt" }), call("read", { file_path: "b.txt" }), say("Done.")]);
  await h.send("Read the files.");
  assert.ok(lastResults(h).every((text) => !/Write your notes/.test(text)));
});

test("a context-over reminder ends the result of the call that takes the context past its share, once", async (t) => {
  covers(t, "reminders#context-over-once");
  const usage = (prompt) => ({ usage: { prompt_tokens: prompt, completion_tokens: 10 } });
  const script = [call("read", { file_path: "a.txt" }, usage(1000)), call("read", { file_path: "b.txt" }, usage(4500)), call("read", { file_path: "c.txt" }, usage(5000)), say("Done.")];
  const h = await lead(t, [rule("context-over", "Hand the rest of the work on now.", "", 50)], script, {
    features: ["token-budget"],
    agents: [{ tools: ["read", "grep"], models: [{ providerId: SCRIPTED.provider, modelId: "lead", contextWindow: 8192, maxOutput: 1024 }] }],
    options: { "token-budget": { tokenEstimator: "plain", reserveMaxTokens: null, reserveMaxPercent: 25, assumedContextWindow: null } },
  });
  await h.send("Read the files.");
  const results = lastResults(h);
  assert.match(results[1], /alpha/);
  assert.doesNotMatch(results[1], /Hand the rest/);
  assert.match(results[2], /bravo/);
  assert.ok(results[2].endsWith("\n\nHand the rest of the work on now."), results[2]);
  assert.match(results[3], /charlie/);
  assert.doesNotMatch(results[3], /Hand the rest/);
});

test("under user-message, a reminder after a call is a user message of its own", async (t) => {
  covers(t, "reminders#user-message-placement");
  const h = await lead(t, [rule("after-tool", "Note what the file holds.")], [call("read", { file_path: "a.txt" }), say("Done.")], {
    features: ["nudges"],
    options: { nudges: { actNudge: false, toolErrorNudge: false, noticePlacement: "user-message" } },
  });
  await h.send("Read a.txt.");
  const messages = messagesOf(h.requests()[1]);
  const tool = messages.findIndex((message) => message.role === "tool");
  assert.doesNotMatch(textOf(messages[tool]), /Note what/);
  assert.equal(messages[tool + 1].role, "user");
  assert.equal(textOf(messages[tool + 1]), "Note what the file holds.");
});

test("an agent's own reminders replace the harness's", async (t) => {
  covers(t, "reminders.reminders:per-agent");
  const h = await lead(t, [rule("after-tool", "From the harness.")], [call("read", { file_path: "a.txt" }), say("Done.")], { agentOptions: { lead: { reminders: { reminders: [rule("after-tool", "From the agent.")] } } } });
  await h.send("Read a.txt.");
  const result = lastResults(h)[1];
  assert.ok(result.endsWith("\n\nFrom the agent."), result);
  assert.doesNotMatch(result, /From the harness/);
});

test("with no reminder, requests are as they would be without the feature", async (t) => {
  covers(t, "reminders.reminders:empty");
  const h = await lead(t, [], [call("read", { file_path: "a.txt" }), say("Done.")]);
  await h.send("Read a.txt.");
  assert.match(lastResults(h)[1], /\(End of file - total 1 lines\)\n<\/content>$/);
  assert.equal(textOf(messagesOf(h.requests()[0]).find((message) => message.role === "user")), "Read a.txt.");
});
