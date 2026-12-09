// The rules of a run: names, folders, and whose turn it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { START_TEXT, defaultRunName, folderName, freeName, harnessAnswer, inputFor, normalizeRun, restartRun, sendFromUser, startState } from "../public/run.js";
import { normalizeWorkflow } from "../public/workflow.js";

const H = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const workflow = normalizeWorkflow({
  name: "Review",
  startId: "u",
  nodes: [
    { id: "u", kind: "user", label: "User" },
    { id: "a", kind: "harness", harnessId: H, label: "Coders" },
    { id: "b", kind: "harness", harnessId: H, label: "Testers" },
    { id: "c", kind: "harness", harnessId: H, label: "Unreached" },
  ],
  edges: [
    { from: "u", to: "a" },
    { from: "u", to: "b" },
    { from: "a", to: "c" },
  ],
});
const run = { id: ID, workflowId: ID, name: "Review", logGroupId: ID, environmentId: ID, status: "running", startedAt: "2026-12-09T12:00:00Z", workflow, ...startState(workflow), messages: [] };

test("default names carry the date and time, and folders drop what a file system may refuse", () => {
  assert.equal(defaultRunName("Review", new Date(2026, 11, 9, 8, 5)), "Review 2026-12-09 08:05");
  assert.equal(folderName("Review 2026-12-09 08:05"), "Review 2026-12-09 08-05");
  assert.equal(folderName("../.."), "environment");
  assert.equal(folderName("a/b\\c"), "a-b-c");
  assert.equal(freeName("Review", ["Review"]), "Review (1)");
});

test("a run starts with the user's turn when the start is a user, or with the start harness working", () => {
  assert.deepEqual(startState(workflow), { turn: "u", waitingOn: [], replyTo: null });
  assert.deepEqual(startState({ ...workflow, startId: "a" }), { turn: null, waitingOn: ["a"], replyTo: null });
});

test("the user's message goes to every node its arrows reach, and the turn comes back when all have answered", () => {
  const sent = sendFromUser(run, "  Fix the bug  ", "t1").run;
  assert.deepEqual(sent.messages, [{ id: "m1", from: "u", to: ["a", "b"], text: "Fix the bug", at: "t1" }]);
  assert.deepEqual([sent.turn, sent.waitingOn, sent.replyTo], [null, ["a", "b"], "u"]);
  assert.match(sendFromUser(sent, "again").error, /turn/);
  const one = harnessAnswer(sent, "a", "Fixed", "t2").run;
  assert.deepEqual([one.turn, one.waitingOn], [null, ["b"]]);
  assert.deepEqual(one.messages[1].to, ["u"]);
  const both = harnessAnswer(one, "b", "Tested", "t3").run;
  assert.deepEqual([both.turn, both.waitingOn, both.replyTo], ["u", [], null]);
  assert.match(harnessAnswer(both, "c", "x").error, /not waiting/);
});

test("a message needs a running run, text, and an arrow to follow", () => {
  assert.match(sendFromUser({ ...run, status: "paused" }, "Hi").error, /not running/);
  assert.match(sendFromUser(run, "   ").error, /characters/);
  const lonely = normalizeWorkflow({ ...workflow, edges: [] });
  assert.match(sendFromUser({ ...run, workflow: lonely }, "Hi").error, /No arrow/);
});

test("a restart clears the messages and goes back to the start; a stored run is checked", () => {
  const sent = sendFromUser(run, "Hi").run;
  const restarted = restartRun({ ...sent, status: "paused" }, workflow);
  assert.deepEqual([restarted.status, restarted.turn, restarted.messages], ["running", "u", []]);
  assert.deepEqual(normalizeRun(sent, normalizeWorkflow).messages, sent.messages);
  assert.equal(normalizeRun({ ...sent, status: "done" }, normalizeWorkflow), null);
  assert.equal(normalizeRun({ ...sent, turn: "zz" }, normalizeWorkflow), null);
});

test("a run that starts at a harness follows its arrows, and finishes when nothing is left to do", () => {
  const chain = normalizeWorkflow({
    name: "Chain",
    startId: "a",
    nodes: [
      { id: "a", kind: "harness", harnessId: H, label: "Planner" },
      { id: "b", kind: "harness", harnessId: H, label: "Coder" },
      { id: "u", kind: "user", label: "User" },
      { id: "c", kind: "harness", harnessId: H, label: "Alone" },
    ],
    edges: [
      { from: "a", to: "b" },
      { from: "a", to: "u" },
    ],
  });
  const started = { ...run, workflow: chain, ...startState(chain) };
  assert.equal(inputFor(started, "a"), START_TEXT);
  const planned = harnessAnswer(started, "a", "Plan", "t1").run;
  assert.deepEqual([planned.waitingOn, planned.turn, planned.replyTo], [["b"], null, "u"]);
  assert.equal(inputFor(planned, "b"), "Plan");
  const coded = harnessAnswer(planned, "b", "Code", "t2", { error: true }).run;
  assert.deepEqual([coded.waitingOn, coded.turn, coded.status], [[], "u", "running"]);
  assert.equal(coded.messages[1].error, true);
  const alone = { ...run, workflow: chain, turn: null, waitingOn: ["c"], replyTo: null };
  assert.equal(harnessAnswer(alone, "c", "Done").run.status, "finished");
});
