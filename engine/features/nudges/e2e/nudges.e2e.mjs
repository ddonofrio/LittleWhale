// The nudges feature through the public API, on the scripted model: the act nudge after a reply that announces an
// action, its caps before and after a tool ran, the replies it leaves alone, the stall it hides after a nudge, the
// tool-error nudge under each placement, and that no request holds a user message right after a tool result or
// another user message when notices go into the tool result.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { actNudgeText, TOOL_ERROR_NUDGE } from "../rules.mjs";

const TOOLS = ["read", "grep"];
const NUDGE = actNudgeText(TOOLS);

/** The messages of a recorded request. */
const messagesOf = (request) => request.body.messages;

/** The text of a message's content. */
const textOf = (message) => (typeof message.content === "string" ? message.content : message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"));

/** A harness whose lead has `read` and `grep` and runs the script, with the nudges options given. */
const lead = (t, script, nudges = {}, spec = {}) => harness(t, { features: ["nudges"], agents: [{ tools: TOOLS }], options: { nudges }, script, files: { "a.txt": "alpha" }, ...spec });

test("a reply that announces an action is followed by one more request ending with the act nudge", async (t) => {
  covers(t, "nudges#act-nudge-sent", "nudges.actNudge:on");
  const h = await lead(t, [say("I'll search for the file now."), say("The file is missing.")], { actNudge: true });
  const answer = await h.send("Find notes.txt.");
  const requests = h.requests();
  assert.equal(requests.length, 2);
  const last = messagesOf(requests[1]).at(-1);
  assert.equal(last.role, "user");
  assert.equal(textOf(last), NUDGE);
  assert.equal(answer.text, "The file is missing.");
});

test("with the act nudge off, a reply that announces an action is the answer", async (t) => {
  covers(t, "nudges.actNudge:off");
  const h = await lead(t, [say("I'll search for the file now.")], { actNudge: false });
  const answer = await h.send("Find notes.txt.");
  assert.equal(h.requests().length, 1);
  assert.equal(answer.text, "I'll search for the file now.");
});

test("a fourth stall in a row before any tool ran gets no nudge, and its text is the answer", async (t) => {
  covers(t, "nudges#stall-cap-before-tools");
  const stalls = ["I'll search for the file now.", "Let me check the folder first.", "I will look at the logs.", "Now I read the notes."];
  const h = await lead(t, stalls.map((text) => say(text)));
  const answer = await h.send("Find notes.txt.");
  const requests = h.requests();
  assert.equal(requests.length, 4);
  for (const request of requests.slice(1)) assert.equal(textOf(messagesOf(request).at(-1)), NUDGE);
  assert.equal(answer.text, stalls[3]);
});

test("after a tool ran in the turn, a stall is nudged once and the next stall ends the turn", async (t) => {
  covers(t, "nudges#one-nudge-after-tools");
  const h = await lead(t, [call("read", { file_path: "a.txt" }), say("I'll check another file."), say("Let me look at b.txt too.")]);
  const answer = await h.send("Read the files.");
  const requests = h.requests();
  assert.equal(requests.length, 3);
  assert.equal(textOf(messagesOf(requests[2]).at(-1)), NUDGE);
  assert.equal(answer.text, "Let me look at b.txt too.");
});

test("a refusal and a hand-back get no nudge", async (t) => {
  covers(t, "nudges#no-nudge-refusal");
  const h = await lead(t, [say("I will not do that."), say("Let me know if you need anything else.")]);
  assert.equal((await h.send("Delete everything.")).text, "I will not do that.");
  assert.equal((await h.send("Thanks.")).text, "Let me know if you need anything else.");
  assert.equal(h.requests().length, 2);
});

test("a reply of 2,000 characters or more gets no nudge", async (t) => {
  covers(t, "nudges#no-nudge-long");
  const long = `I'll search for the file now. ${"The notes are long. ".repeat(100)}`;
  const h = await lead(t, [say(long)]);
  const answer = await h.send("Find notes.txt.");
  assert.equal(h.requests().length, 1);
  assert.equal(answer.text, long);
});

test("a reply after a nudge that only plans a tool call is not the answer, and a notice says so", async (t) => {
  covers(t, "nudges#stall-suppressed");
  const h = await lead(t, [say("I'll search for the file now."), say("I need to use the search tool.")]);
  const answer = await h.send("Find notes.txt.");
  assert.equal(h.requests().length, 2);
  assert.equal(answer.text, "I'll search for the file now.");
  assert.equal(answer.reason, "completed");
  // The notice comes over the bridge, the answer over the SDK protocol: it may arrive after the answer.
  const notice = await h.seen("notice", (event) => event.feature === "nudges");
  assert.equal(notice.text, "The model's reply after the nudge only announced a tool call again, so it is not shown as the answer.");
  assert.equal(h.eventsOf("notice").filter((event) => event.feature === "nudges").length, 1);
});

test("a reply after a nudge that holds answer words is the answer", async (t) => {
  covers(t, "nudges#answer-kept");
  const h = await lead(t, [say("I'll search for the file now."), say("In summary, the file is missing.")]);
  const answer = await h.send("Find notes.txt.");
  assert.equal(answer.text, "In summary, the file is missing.");
  assert.equal(h.eventsOf("notice").filter((event) => event.feature === "nudges").length, 0);
});

test("under tool-result, a failed read's result ends with the tool-error nudge", async (t) => {
  covers(t, "nudges#error-nudge", "nudges.toolErrorNudge:on", "nudges.noticePlacement:tool-result");
  const h = await lead(t, [call("read", { file_path: "missing.txt" }), say("It is missing.")], { toolErrorNudge: true, noticePlacement: "tool-result" });
  await h.send("Read missing.txt.");
  const result = toolResults(h.requests()[1]).at(-1).text;
  assert.match(result, /^Error: /);
  assert.ok(result.endsWith(TOOL_ERROR_NUDGE), result);
  assert.ok(h.lastToolResult().text.endsWith(TOOL_ERROR_NUDGE), "the logged result is what the model read");
});

test("under user-message, the tool-error nudge is a user message after the failed result", async (t) => {
  covers(t, "nudges#error-nudge", "nudges.noticePlacement:user-message");
  const h = await lead(t, [call("read", { file_path: "missing.txt" }), say("It is missing.")], { toolErrorNudge: true, noticePlacement: "user-message" });
  await h.send("Read missing.txt.");
  const messages = messagesOf(h.requests()[1]);
  const tool = messages.findIndex((message) => message.role === "tool");
  assert.doesNotMatch(textOf(messages[tool]), /encountered an issue/);
  assert.equal(messages[tool + 1].role, "user");
  assert.equal(textOf(messages[tool + 1]), TOOL_ERROR_NUDGE.trim());
});

test("with the tool-error nudge off, a failed result is left as the tool wrote it", async (t) => {
  covers(t, "nudges.toolErrorNudge:off");
  const h = await lead(t, [call("read", { file_path: "missing.txt" }), say("It is missing.")], { toolErrorNudge: false });
  await h.send("Read missing.txt.");
  assert.doesNotMatch(toolResults(h.requests()[1]).at(-1).text, /encountered an issue/);
});

test("a skipped repeat, a harness notice, gets no tool-error nudge", async (t) => {
  covers(t, "nudges#notice-not-nudged");
  const h = await lead(t, [call("read", { file_path: "a.txt" }), call("read", { file_path: "a.txt" }), say("Done.")], { toolErrorNudge: true }, {
    features: ["nudges", "repeated-calls"],
    options: { nudges: { toolErrorNudge: true }, "repeated-calls": { repeatDetection: "earlier-success", repeatAction: "skip", repeatThresholds: [{ count: 2 }] } },
  });
  await h.send("Read a.txt twice.");
  const result = toolResults(h.requests()[2]).at(-1).text;
  assert.match(result, /not executed because an identical call had already completed successfully/);
  assert.doesNotMatch(result, /encountered an issue/);
});

/**
 * Whether a request holds, after the model's first answer, a user message right after a tool result or another user
 * message. Before it are the user's message and DeepSeek Harness's runtime context, which the harness did not write.
 */
function userAfterUserOrTool(request) {
  const messages = messagesOf(request);
  const start = messages.findIndex((message) => message.role === "assistant");
  return start >= 0 && messages.some((message, index) => index > start && message.role === "user" && ["user", "tool"].includes(messages[index - 1].role));
}

test("under tool-result, no request holds a user message right after a tool result or another user message", async (t) => {
  covers(t, "nudges#no-double-user");
  const script = () => [call("read", { file_path: "missing.txt" }), call("read", { file_path: "a.txt" }), say("I'll check another file."), say("Done.")];
  const inResult = await lead(t, script(), { toolErrorNudge: true, actNudge: true, noticePlacement: "tool-result" });
  await inResult.send("Read the files.");
  assert.equal(inResult.requests().length, 4);
  for (const request of inResult.requests()) assert.equal(userAfterUserOrTool(request), false);
  // The same exchange with separate messages does put a user message after a tool result.
  const separate = await lead(t, script(), { toolErrorNudge: true, actNudge: true, noticePlacement: "user-message" });
  await separate.send("Read the files.");
  assert.equal(separate.requests().some(userAfterUserOrTool), true);
});

test("a step that only produced a nudge does not count toward the step limit's tool rounds", async (t) => {
  covers(t, "nudges#nudges-not-counted");
  const h = await lead(t, [say("I'll read a.txt now."), call("read", { file_path: "a.txt" }), call("grep", { pattern: "alpha" }), say("Done.")], { actNudge: true }, {
    features: ["nudges", "step-limit"],
    options: { nudges: { actNudge: true }, "step-limit": { maxSteps: 2, stepCounting: "tool-rounds", stepLimitAction: "final-pass" } },
  });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "Done.");
  // The nudge's step is not a tool round: the final pass comes only after the two rounds that ran a tool.
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice ?? null), [null, null, null, "none"]);
  assert.equal(textOf(messagesOf(h.requests()[1]).at(-1)), NUDGE);
});
