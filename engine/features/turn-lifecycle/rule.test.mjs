import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import turnLifecycle, { PLUGIN } from "./feature.mjs";
import { DISMISSED_TEXT, incomingAction, lastTurnInterrupted, quietsNotice, INCOMING, isUserPrompt, jobsToStop, locate, queueAfterStop, queueOf, RESUME_NOTICE, stoppedByUser, textOf, withNotice } from "./rule.mjs";

const user = (id, text = "hi") => ({ id, source: { kind: "user" }, content: [{ type: "text", text }] });

test("the feature is a sound declaration whose incomingMessages choices are the rule's values", () => {
  assert.deepEqual(problemsOfFeature(turnLifecycle), []);
  assert.deepEqual(turnLifecycle.options.find((option) => option.id === "incomingMessages").choices.map((choice) => choice.id), INCOMING);
});

test("the presets reproduce each harness: deepseek queues, kilo supersedes, littlewhale joins the turn", () => {
  const presets = Object.fromEntries(turnLifecycle.options.map((option) => [option.id, option.presets]));
  assert.deepEqual(presets.incomingMessages, { littlewhale: "next-step", deepseek: "next-turn", kilo: "supersede", unsloth: "next-turn" });
  assert.deepEqual(presets.cancelKeepsQueue, { littlewhale: true, deepseek: false, kilo: false, unsloth: false });
  assert.deepEqual(presets.cancelStopsJobs, { littlewhale: true, deepseek: false, kilo: true, unsloth: true });
  assert.deepEqual(presets.resumeNotice, { littlewhale: true, deepseek: false, kilo: true, unsloth: false });
  assert.deepEqual(presets.promptDismissesQuestion, { littlewhale: true, deepseek: false, kilo: true, unsloth: false });
});

test("compile mounts the plugin at the root with the options", () => {
  const options = { incomingMessages: "supersede", resumeNotice: true, promptDismissesQuestion: false, cancelKeepsQueue: true, cancelStopsJobs: false };
  assert.deepEqual(turnLifecycle.compile({ options }), { root: [{ id: "littlewhale-turn-lifecycle", name: PLUGIN, config: { options } }] });
});

test("only the user's own prompts are user prompts", () => {
  assert.equal(isUserPrompt(user("a")), true);
  assert.equal(isUserPrompt({ source: { kind: "littlewhale-user" } }), false);
  assert.equal(isUserPrompt({ source: { kind: "littlewhale-agent" } }), false);
  assert.equal(isUserPrompt(undefined), false);
});

test("a user's message to a working agent joins the turn, supersedes it, or queues, by policy", () => {
  assert.equal(incomingAction({ policy: "next-step", message: user("a"), running: true }), "join-turn");
  assert.equal(incomingAction({ policy: "supersede", message: user("a"), running: true }), "supersede");
  assert.equal(incomingAction({ policy: "next-turn", message: user("a"), running: true }), "queue");
});

test("a message to an idle agent, and a message that is not the user's, always queue", () => {
  for (const policy of INCOMING) {
    assert.equal(incomingAction({ policy, message: user("a"), running: false }), "queue");
    assert.equal(incomingAction({ policy, message: { source: { kind: "littlewhale-agent" } }, running: true }), "queue");
  }
});

test("a pending message is found in its list by id", () => {
  const inbox = { "next-turn": [user("a"), user("b")], "next-step": [user("c")] };
  assert.deepEqual(locate(inbox, "b"), { list: "next-turn", index: 1 });
  assert.deepEqual(locate(inbox, "c"), { list: "next-step", index: 0 });
  assert.equal(locate(inbox, "z"), null);
});

test("after a stop, a kept queue is taken up and a dropped one cleared; an empty one needs nothing", () => {
  assert.equal(queueAfterStop({ keepQueue: true, pending: 2 }), "wake");
  assert.equal(queueAfterStop({ keepQueue: false, pending: 2 }), "clear");
  assert.equal(queueAfterStop({ keepQueue: true, pending: 0 }), "none");
});

test("only a turn the user aborted is a stop", () => {
  assert.equal(stoppedByUser({ kind: "aborted", reason: { kind: "user" } }), true);
  assert.equal(stoppedByUser({ kind: "aborted", reason: { kind: "disposed" } }), false);
  assert.equal(stoppedByUser({ kind: "completed" }), false);
  assert.equal(stoppedByUser(undefined), false);
});

test("a stop ends the agent's running jobs, not its settled ones", () => {
  assert.deepEqual(jobsToStop([{ id: "a", status: "running" }, { id: "b", status: "exited" }, { id: "c", status: "killed" }, { id: "d", status: "starting" }]), ["a", "d"]);
});

test("the resumption notice comes first in the step, and the texts are Kilo Code's", () => {
  assert.deepEqual(withNotice(["m"], "n"), ["n", "m"]);
  assert.equal(RESUME_NOTICE, "[TASK RESUMPTION] Resume the interrupted task using the existing conversation. Check the current state before retrying interrupted tools. Do not repeat work that already completed.");
  assert.equal(DISMISSED_TEXT, "The user dismissed this question");
});

test("the queue lists next-step messages first, each with its text and source", () => {
  const inbox = { "next-turn": [user("a", "later")], "next-step": [{ id: "s", source: { kind: "littlewhale-user" }, content: [{ type: "text", text: "now" }, { type: "image" }] }] };
  assert.deepEqual(queueOf(inbox), [
    { id: "s", list: "next-step", text: "now", source: "littlewhale-user" },
    { id: "a", list: "next-turn", text: "later", source: "user" },
  ]);
  assert.equal(textOf({}), "");
});

test("only a turn closed as interrupted asks for the resumption notice", () => {
  assert.equal(lastTurnInterrupted({ type: "turn/end", data: { reason: { kind: "interrupted" } } }), true);
  assert.equal(lastTurnInterrupted({ type: "turn/end", data: { reason: { kind: "aborted", reason: { kind: "user" } } } }), false);
  assert.equal(lastTurnInterrupted({ type: "turn/start", data: {} }), false);
});

test("the notice of a job a stop ended waits for the next step only while the agent is idle and such notices are due", () => {
  const notice = { source: { kind: "tool-jobs" } };
  assert.equal(quietsNotice({ message: notice, running: false, expected: 1 }), true);
  assert.equal(quietsNotice({ message: notice, running: true, expected: 1 }), false);
  assert.equal(quietsNotice({ message: notice, running: false, expected: 0 }), false);
  assert.equal(quietsNotice({ message: user("a"), running: false, expected: 1 }), false);
});
