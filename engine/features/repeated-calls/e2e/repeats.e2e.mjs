// The repeated-calls feature through the public API, on the scripted model: DeepSeek Harness's escalating reminders,
// Kilo Code's doom-loop question (allowed, refused, nobody to answer), Unsloth Studio's skip with its staleness and
// final-answer rules, the tools allowed to repeat, LittleWhale's tool taken after the same call keeps failing while a
// call that succeeded always runs again, and the presets that set each.
import assert from "node:assert/strict";
import { call, calls, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { BREAKER_CODE, breakerText } from "../../malformed-call-breaker/rule.mjs";
import { duplicateNotice, GENTLE_REMINDER, takenNotice } from "../rules.mjs";

const READ_A = call("read", { file_path: "a.txt" });
const FILES = { "a.txt": "alpha\n", "b.txt": "bravo\n" };

/** The features of a test whose reminders go where nudges' noticePlacement says: user messages, under deepseek. */
const WITH_PLACEMENT = ["repeated-calls", "nudges"];

/** The features of a test whose skips force the final pass, which step-limit runs. */
const WITH_FINAL_PASS = ["repeated-calls", "step-limit"];

/** A read of a file that does not exist. */
const READ_MISSING = call("read", { file_path: "index.html" });

/** The records this feature wrote of a kind. */
const recordsOf = (h, kind) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/repeated-calls" && event.data.kind === kind).map((event) => event.data);

/**
 * A harness whose lead has the file tools and runs the script, with repeated-calls alone unless the spec names more.
 * Its preset is unsloth's, whose repeats of a success are skipped, unless the spec names another.
 */
const lead = (t, script, spec = {}) => harness(t, { features: ["repeated-calls"], agents: [{ tools: ["read", "glob", "grep", "edit", "bash"] }], files: FILES, script, preset: "unsloth", ...spec });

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

test("under earlier-success, a failed call made again runs again", async (t) => {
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

test("under littlewhale, a read of a missing file runs twice, the third is denied and takes read until another tool runs", async (t) => {
  covers(t, "repeated-calls#failing-loop-taken", "repeated-calls.repeatFailedTakeAwayAt:typical", "repeated-calls.repeatTakeAwayFor:until-another-tool", "preset:littlewhale");
  const script = [READ_MISSING, READ_MISSING, READ_MISSING, READ_A, call("glob", { pattern: "*.txt" }), READ_A, say("a.txt says alpha.")];
  const h = await lead(t, script, { preset: "littlewhale" });
  const answer = await h.send("Look at index.html.");
  assert.equal(answer.text, "a.txt says alpha.");
  const [first, second, third, other, glob, read] = lastResults(h);
  assert.match(first, /^Error: cannot read ".*index\.html": not found/);
  assert.match(second, /^Error: cannot read ".*index\.html": not found/, "a failed call made again runs again");
  assert.equal(third, takenNotice("read", 3, "until-another-tool"));
  assert.equal(other, takenNotice("read", 3, "until-another-tool"), "a read with other arguments is denied too");
  assert.match(glob, /a\.txt/);
  assert.match(read, /alpha/, "after another tool ran, read is back");
  assert.deepEqual(recordsOf(h, "take-away"), [{ kind: "take-away", tool: "read", turn: 1, count: 3 }]);
  assert.deepEqual(recordsOf(h, "give-back"), [{ kind: "give-back", tool: "read", turn: 1 }]);
  assert.ok(h.requests().every((request) => toolNames(request).includes("read")), "the tools a request offers do not change");
});

test("another call between two identical failing calls starts the count over", async (t) => {
  covers(t, "repeated-calls#failing-chain-broken");
  const h = await lead(t, [READ_MISSING, READ_MISSING, call("glob", { pattern: "*.txt" }), READ_MISSING, READ_MISSING, say("Done.")], { preset: "littlewhale" });
  await h.send("Look at index.html.");
  const results = lastResults(h);
  for (const index of [0, 1, 3, 4]) assert.match(results[index], /^Error: cannot read/);
  assert.deepEqual(recordsOf(h, "take-away"), []);
});

test("a user message starts the count over and gives a taken tool back", async (t) => {
  covers(t, "repeated-calls#failing-user-message");
  const h = await lead(t, [READ_MISSING, READ_MISSING, READ_MISSING, say("It is missing."), READ_MISSING, READ_MISSING, say("Still missing.")], { preset: "littlewhale" });
  await h.send("Look at index.html.");
  await h.send("Try again.");
  assert.equal(lastResults(h)[2], takenNotice("read", 3, "until-another-tool"));
  // Requests 5 and 6 carry the results of the second turn's two reads: both ran.
  for (const request of h.requests().slice(5, 7)) assert.match(toolResults(request).at(-1).text, /^Error: cannot read/);
  assert.deepEqual(recordsOf(h, "give-back").map((record) => record.tool), ["read"]);
});

test("under rest-of-turn, another tool does not give the taken tool back, and the next turn does", async (t) => {
  covers(t, "repeated-calls#taken-rest-of-turn", "repeated-calls.repeatTakeAwayFor:rest-of-turn");
  const script = [READ_MISSING, READ_MISSING, READ_MISSING, call("glob", { pattern: "*.txt" }), READ_A, say("No index.html."), READ_A, say("Alpha.")];
  const h = await lead(t, script, { preset: "littlewhale", options: { "repeated-calls": { repeatTakeAwayFor: "rest-of-turn" } } });
  await h.send("Look at index.html.");
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "Alpha.");
  const results = lastResults(h);
  assert.equal(results[2], takenNotice("read", 3, "rest-of-turn"));
  assert.equal(results[4], takenNotice("read", 3, "rest-of-turn"), "after glob, read is still taken");
  assert.match(toolResults(h.requests().at(-1)).at(-1).text, /alpha/, "the next turn gives it back");
});

test("a tool allowed to repeat is never denied for failing again and again", async (t) => {
  covers(t, "repeated-calls#ignored-never-taken");
  const h = await lead(t, [READ_MISSING, READ_MISSING, READ_MISSING, READ_MISSING, say("Done.")], { preset: "littlewhale", options: { "repeated-calls": { repeatIgnore: ["read"] } } });
  await h.send("Look at index.html.");
  for (const text of lastResults(h).slice(0, 4)) assert.match(text, /^Error: cannot read/);
  assert.deepEqual(recordsOf(h, "take-away"), []);
});

test("with no limit, a failing call made again and again always runs", async (t) => {
  covers(t, "repeated-calls.repeatFailedTakeAwayAt:unlimited");
  const h = await lead(t, [READ_MISSING, READ_MISSING, READ_MISSING, READ_MISSING, say("Done.")], { preset: "littlewhale", options: { "repeated-calls": { repeatFailedTakeAwayAt: null } } });
  await h.send("Look at index.html.");
  for (const text of lastResults(h).slice(0, 4)) assert.match(text, /^Error: cannot read/);
});

test("with the limit at 2, the call runs once and the second is denied", async (t) => {
  covers(t, "repeated-calls.repeatFailedTakeAwayAt:min");
  const h = await lead(t, [READ_MISSING, READ_MISSING, say("Done.")], { preset: "littlewhale", options: { "repeated-calls": { repeatFailedTakeAwayAt: 2 } } });
  await h.send("Look at index.html.");
  assert.equal(lastResults(h)[1], takenNotice("read", 2, "until-another-tool"));
});

test("with the limit at 100, ten failing calls in a row all run", async (t) => {
  covers(t, "repeated-calls.repeatFailedTakeAwayAt:max");
  const h = await lead(t, [...Array.from({ length: 10 }, () => READ_MISSING), say("Done.")], { preset: "littlewhale", options: { "repeated-calls": { repeatFailedTakeAwayAt: 100 } } });
  await h.send("Look at index.html.");
  for (const text of lastResults(h).slice(0, 10)) assert.match(text, /^Error: cannot read/);
});

test("under littlewhale, a call identical to one that succeeded runs every time, with no notice, reminder, or record, and a failing one is still taken at the third", async (t) => {
  covers(t, "repeated-calls#success-never-refused", "repeated-calls#failing-loop-taken", "preset:littlewhale");
  const script = [...Array.from({ length: 10 }, () => READ_A), READ_MISSING, READ_MISSING, READ_MISSING, say("Done.")];
  const h = await lead(t, script, { preset: "littlewhale", features: WITH_PLACEMENT });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "Done.");
  const results = lastResults(h);
  for (const text of results.slice(0, 10)) assert.equal(text, results[0], "the 2nd, 3rd, and 10th read run like the 1st, with nothing added");
  assert.match(results[0], /alpha/);
  assert.ok(h.requests().slice(1, 11).every((request) => noticesAfterLastResult(request).length === 0), "no reminder as a message of its own");
  assert.match(results[10], /^Error: cannot read ".*index\.html": not found/);
  assert.match(results[11], /^Error: cannot read ".*index\.html": not found/);
  assert.equal(results[12], takenNotice("read", 3, "until-another-tool"));
  assert.deepEqual(h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/repeated-calls").map((event) => event.data), [{ kind: "take-away", tool: "read", turn: 1, count: 3 }], "the only record is the failing read's");
});

test("the denial that takes a tool does not force the final pass", async (t) => {
  covers(t, "repeated-calls#taken-not-final");
  const h = await lead(t, [READ_MISSING, READ_MISSING, READ_MISSING, call("glob", { pattern: "*.txt" }), say("Done.")], { preset: "littlewhale", features: WITH_FINAL_PASS });
  const answer = await h.send("Look at index.html.");
  assert.equal(answer.text, "Done.");
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, null, null, null, null]);
  assert.deepEqual(recordsOf(h, "force-final"), []);
});

test("identical calls with invalid arguments are left to the malformed-call breaker, which ends the turn at its limit", async (t) => {
  covers(t, "repeated-calls#refused-left-to-their-rule");
  const bad = call("read", { path: "a.txt" });
  const h = await lead(t, [bad, bad, bad, bad, bad, say("Not reached.")], { preset: "littlewhale", features: ["repeated-calls", "malformed-call-breaker"] });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.error, true);
  assert.equal(h.requests().length, 3);
  const reason = h.sessionEvents().findLast((event) => event.type === "turn/end").data.reason;
  assert.equal(reason.error.code, BREAKER_CODE);
  assert.equal(reason.error.message, breakerText("read", 3));
  assert.deepEqual(recordsOf(h, "take-away"), []);
});
