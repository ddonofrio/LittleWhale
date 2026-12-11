// The repeated-calls feature through the public API, on the scripted model: DeepSeek Harness's escalating reminders,
// Kilo Code's doom-loop question (allowed, refused, nobody to answer), Unsloth Studio's skip with its staleness and
// final-answer rules, the tools allowed to repeat, and the presets that set each.
import assert from "node:assert/strict";
import { call, calls, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { duplicateNotice, GENTLE_REMINDER } from "../rules.mjs";

const READ_A = call("read", { file_path: "a.txt" });
const FILES = { "a.txt": "alpha\n", "b.txt": "bravo\n" };

/** The features of a test whose reminders go where nudges' noticePlacement says: user messages, under deepseek. */
const WITH_PLACEMENT = ["repeated-calls", "nudges"];

/** The features of a test whose skips force the final pass, which step-limit runs. */
const WITH_FINAL_PASS = ["repeated-calls", "step-limit"];

/** A harness whose lead has the file tools and runs the script, with repeated-calls alone unless the spec names more. */
const lead = (t, script, spec = {}) => harness(t, { features: ["repeated-calls"], agents: [{ tools: ["read", "glob", "grep", "edit", "bash"] }], files: FILES, script, ...spec });

/** The messages of a recorded request. */
const messagesOf = (request) => request.body.messages;

/** The text of a message's content. */
const textOf = (message) => (typeof message.content === "string" ? message.content : (message.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n"));

/** The texts of the user messages after the last tool result of a request: notices placed as messages of their own. */
function noticesAfterLastResult(request) {
  const messages = messagesOf(request);
  const last = messages.findLastIndex((message) => message.role === "tool");
  return messages.slice(last + 1).filter((message) => message.role === "user").map(textOf);
}

/** The text of the last tool result each request carries, from the second request on: the result of each call in turn. */
const lastResults = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1)?.text ?? null);

/** A reminder's kind, for comparing a run of calls. */
const kindOf = (texts) => (texts.includes(GENTLE_REMINDER) ? "gentle" : texts.some((text) => text.startsWith("Repeated tool call detected:")) ? "detailed" : null);

test("under deepseek, the 3rd identical call gets the gentle reminder, the 5th and 8th the detailed one, the 4th none", async (t) => {
  covers(t, "repeated-calls#remind-escalates", "repeated-calls.repeatAction:remind", "repeated-calls.repeatDetection:consecutive", "repeated-calls.repeatThresholds:many", "preset:deepseek");
  const h = await lead(t, [...Array.from({ length: 8 }, () => READ_A), say("Done.")], { features: WITH_PLACEMENT, preset: "deepseek" });
  await h.send("Read a.txt.");
  const kinds = h.requests().slice(1).map((request) => kindOf(noticesAfterLastResult(request)));
  assert.deepEqual(kinds, [null, null, "gentle", null, "detailed", null, null, "detailed"]);
  const detailed = noticesAfterLastResult(h.requests()[5]).find((text) => text.startsWith("Repeated tool call detected:"));
  assert.equal(detailed.split("\n").slice(0, 4).join("\n"), 'Repeated tool call detected:\n- tool: read\n- consecutive_calls: 5\n- arguments: {"file_path":"a.txt"}');
  assert.match(lastResults(h)[2], /alpha/, "the reminded call ran");
});

test("a user message between identical calls starts the count over", async (t) => {
  covers(t, "repeated-calls#user-message-resets");
  const h = await lead(t, [READ_A, READ_A, say("Read twice."), READ_A, say("Read again.")], { features: WITH_PLACEMENT, preset: "deepseek" });
  await h.send("Read a.txt twice.");
  await h.send("Read it once more.");
  assert.ok(h.requests().every((request) => kindOf(noticesAfterLastResult(request)) === null));
});

test("arguments that differ only in key order are the same call", async (t) => {
  covers(t, "repeated-calls#key-order-ignored");
  const h = await lead(t, [call("grep", { pattern: "alpha", path: "." }), call("grep", { path: ".", pattern: "alpha" }), call("grep", { pattern: "alpha", path: "." }), say("Done.")], { features: WITH_PLACEMENT, preset: "deepseek" });
  await h.send("Search.");
  assert.equal(kindOf(noticesAfterLastResult(h.requests()[3])), "gentle");
});

test("under kilo, a repeat the user refuses does not run and the turn ends blocked", async (t) => {
  covers(t, "repeated-calls#ask-refused-blocks", "repeated-calls.repeatAction:ask", "repeated-calls.repeatThresholds:one", "preset:kilo");
  const h = await lead(t, [READ_A, READ_A, READ_A, say("Not reached.")], { preset: "kilo", client: { approvals: true }, answer: () => ({ choice: "reject" }) });
  const answer = await h.send("Read a.txt.");
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.kind, "approval");
  assert.equal(interaction.tool, "read");
  assert.match(interaction.reason, /^Continue after repeated failures: read was called 3 times in a row with the same input \{"file_path":"a.txt"\}/);
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /rejected/);
  assert.equal(h.requests().length, 3);
  assert.equal(answer.reason, "blocked");
});

test("under ask, a repeat the user allows runs and the turn goes on", async (t) => {
  covers(t, "repeated-calls#ask-allowed-runs", "repeated-calls.repeatAction:ask");
  const h = await lead(t, [READ_A, READ_A, READ_A, say("Done.")], { preset: "kilo", client: { approvals: true }, answer: () => ({ choice: "once" }) });
  const answer = await h.send("Read a.txt.");
  assert.equal(h.eventsOf("interaction").length, 1);
  assert.match(lastResults(h)[2], /alpha/);
  assert.equal(answer.text, "Done.");
  assert.equal(answer.reason, "completed");
});

test("under ask, with no client able to answer, the repeat does not run and the turn ends blocked", async (t) => {
  covers(t, "repeated-calls#ask-no-approver-blocks");
  const h = await lead(t, [READ_A, READ_A, READ_A, say("Not reached.")], { preset: "kilo" });
  const answer = await h.send("Read a.txt.");
  assert.equal(h.eventsOf("interaction").length, 0);
  assert.match(h.lastToolResult().text, /no approval channel is available/);
  assert.equal(answer.reason, "blocked");
});

test("under unsloth, read a, glob, read a: the second read does not run, and its result is the duplicate notice", async (t) => {
  covers(t, "repeated-calls#skip-earlier-success", "repeated-calls.repeatAction:skip", "repeated-calls.repeatDetection:earlier-success", "preset:unsloth");
  const h = await lead(t, [READ_A, call("glob", { pattern: "*.txt" }), READ_A, say("Done.")], { preset: "unsloth" });
  await h.send("Read a.txt.");
  assert.equal(lastResults(h)[2], duplicateNotice("read"));
  const result = h.lastToolResult();
  assert.equal(result.text, duplicateNotice("read"));
  assert.equal(result.error, true);
});

test("under littlewhale, a repeat of a successful read is skipped", async (t) => {
  covers(t, "repeated-calls#skip-earlier-success", "preset:littlewhale");
  const h = await lead(t, [READ_A, READ_A, say("Done.")], { preset: "littlewhale" });
  await h.send("Read a.txt.");
  assert.match(lastResults(h)[1], /^One earlier request to call tool 'read' in this batch was not executed/);
});

test("a failed earlier call does not make a later identical call a repeat", async (t) => {
  covers(t, "repeated-calls#failed-not-repeat");
  const missing = call("read", { file_path: "missing.txt" });
  const h = await lead(t, [missing, missing, say("Done.")]);
  await h.send("Read missing.txt.");
  for (const text of lastResults(h).slice(0, 2)) assert.match(text, /^Error: cannot read/);
});

test("a command, an edit, then the same command: the command runs again", async (t) => {
  covers(t, "repeated-calls#rerun-after-new-work");
  const cat = call("bash", { command: "cat a.txt", description: "Show a.txt" });
  const h = await lead(t, [cat, call("edit", { file_path: "a.txt", old_string: "alpha", new_string: "beta" }), cat, say("Done.")]);
  await h.send("Change a.txt.");
  assert.match(lastResults(h)[0], /alpha/);
  assert.match(lastResults(h)[2], /beta/);
});

test("a read, an edit, the read again, then the same edit: the read runs, the edit is skipped", async (t) => {
  covers(t, "repeated-calls#identical-edit-skipped");
  const edit = call("edit", { file_path: "a.txt", old_string: "alpha", new_string: "beta" });
  const h = await lead(t, [READ_A, edit, READ_A, edit, say("Done.")]);
  await h.send("Change a.txt.");
  const results = lastResults(h);
  assert.match(results[2], /beta/);
  assert.equal(results[3], duplicateNotice("edit"));
});

test("after two skipped repeats of one call, the next request is the final pass", async (t) => {
  covers(t, "repeated-calls#force-final", "repeated-calls.repeatForceFinalAfter:typical");
  const h = await lead(t, [READ_A, READ_A, READ_A, say("Done.")], { features: WITH_FINAL_PASS, options: { "repeated-calls": { repeatForceFinalAfter: 2 } } });
  const answer = await h.send("Read a.txt.");
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, null, null, "none"]);
  const results = lastResults(h);
  assert.match(results[1], /Answer from the results you have/);
  assert.match(results[2], /Provide the final answer now without calling more tools\.$/);
  assert.equal(answer.text, "Done.");
  assert.equal(h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/repeated-calls" && event.data.kind === "force-final").length, 1);
});

test("with repeatForceFinalAfter 1, the first skipped repeat asks for the final answer", async (t) => {
  covers(t, "repeated-calls.repeatForceFinalAfter:min");
  const h = await lead(t, [READ_A, READ_A, say("Done.")], { features: WITH_FINAL_PASS, options: { "repeated-calls": { repeatForceFinalAfter: 1 } } });
  await h.send("Read a.txt.");
  assert.match(lastResults(h)[1], /Provide the final answer now/);
  assert.equal(h.requests()[2].body.tool_choice, "none");
});

test("with repeatForceFinalAfter 100, skipped repeats do not ask for the final answer", async (t) => {
  covers(t, "repeated-calls.repeatForceFinalAfter:max");
  const h = await lead(t, [READ_A, READ_A, READ_A, READ_A, say("Done.")], { features: WITH_FINAL_PASS, options: { "repeated-calls": { repeatForceFinalAfter: 100 } } });
  await h.send("Read a.txt.");
  for (const text of lastResults(h).slice(1, 4)) assert.match(text, /Answer from the results you have/);
  assert.ok(h.requests().every((request) => request.body.tool_choice === undefined));
});

test("with no limit on skips, the final answer is never asked for", async (t) => {
  covers(t, "repeated-calls.repeatForceFinalAfter:unlimited");
  const h = await lead(t, [READ_A, READ_A, READ_A, READ_A, say("Done.")], { features: WITH_FINAL_PASS, options: { "repeated-calls": { repeatForceFinalAfter: null } } });
  await h.send("Read a.txt.");
  for (const text of lastResults(h).slice(1, 4)) assert.doesNotMatch(text, /final answer/);
  assert.ok(h.requests().every((request) => request.body.tool_choice === undefined));
});

test("a tool allowed to repeat is never reminded, and does not break another call's run", async (t) => {
  covers(t, "repeated-calls#ignored-tools", "repeated-calls.repeatIgnore:one");
  const glob = call("glob", { pattern: "*.txt" });
  const script = [READ_A, glob, glob, glob, READ_A, glob, glob, glob, READ_A, glob, glob, glob, glob, say("Done.")];
  const h = await lead(t, script, {
    options: { "repeated-calls": { repeatDetection: "consecutive", repeatAction: "remind", repeatThresholds: [{ count: 3 }], repeatIgnore: ["glob"] } },
  });
  await h.send("Look around.");
  const results = lastResults(h);
  const reminded = results.map((text, index) => (text?.includes(GENTLE_REMINDER) ? index : -1)).filter((index) => index >= 0);
  assert.deepEqual(reminded, [8], "only the third read, after ten globs around it");
  assert.ok(results[8].startsWith("<path>"), "the reminder follows the read's own result");
});

test("several tools allowed to repeat, by wildcard, are all left alone", async (t) => {
  covers(t, "repeated-calls.repeatIgnore:many");
  const script = [call("glob", { pattern: "*" }), call("glob", { pattern: "*" }), call("grep", { pattern: "a" }), call("grep", { pattern: "a" }), say("Done.")];
  const h = await lead(t, script, { options: { "repeated-calls": { repeatIgnore: ["gl*", "grep"] } } });
  await h.send("Look around.");
  for (const text of lastResults(h).slice(0, 4)) assert.doesNotMatch(text, /not executed/);
});

test("with no tools allowed to repeat, a repeated glob is skipped", async (t) => {
  covers(t, "repeated-calls.repeatIgnore:empty");
  const script = [call("glob", { pattern: "*" }), call("glob", { pattern: "*" }), say("Done.")];
  const h = await lead(t, script, { options: { "repeated-calls": { repeatIgnore: [] } } });
  await h.send("Look around.");
  assert.equal(lastResults(h)[1], duplicateNotice("glob"));
});

test("two identical calls in one response: the second does not run and gets the duplicate notice", async (t) => {
  covers(t, "repeated-calls#in-batch-collapsed");
  const h = await lead(t, [calls([{ name: "read", args: { file_path: "a.txt" } }, { name: "read", args: { file_path: "a.txt" } }]), say("Done.")]);
  await h.send("Read a.txt.");
  const [first, second] = toolResults(h.requests()[1]);
  assert.match(first.text, /alpha/);
  assert.equal(second.text, duplicateNotice("read"));
});

test("with detection off, identical calls all run without a reminder", async (t) => {
  covers(t, "repeated-calls.repeatDetection:off");
  const h = await lead(t, [READ_A, READ_A, READ_A, say("Done.")], { preset: "deepseek", options: { "repeated-calls": { repeatDetection: "off" } } });
  await h.send("Read a.txt.");
  assert.ok(h.requests().every((request) => kindOf(noticesAfterLastResult(request)) === null));
  for (const text of lastResults(h).slice(0, 3)) assert.match(text, /alpha/);
});

test("with no thresholds, identical calls get no reminder", async (t) => {
  covers(t, "repeated-calls.repeatThresholds:empty");
  const h = await lead(t, [READ_A, READ_A, READ_A, say("Done.")], { preset: "deepseek", options: { "repeated-calls": { repeatThresholds: [] } } });
  await h.send("Read a.txt.");
  assert.ok(h.requests().every((request) => kindOf(noticesAfterLastResult(request)) === null));
});
