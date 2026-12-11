// The rules of a run: names, folders, and whose turn it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  START_TEXT,
  defaultRunName,
  folderName,
  freeName,
  harnessAnswer,
  closeInteraction,
  harnessNote,
  harnessNotice,
  inputFor,
  interactionResponse,
  openInteraction,
  openInteractions,
  interruptRun,
  nodeMessage,
  normalizeRun,
  planTargetsOf,
  queueMessage,
  restartRun,
  sendFromUser,
  startState,
  steerMessage,
  targetsOf,
  unqueue,
} from "../public/run.js";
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
  // The user has no arrow out: the workflow ends there, and the run finishes with the answers delivered.
  const coded = harnessAnswer(planned, "b", "Code", "t2", { error: true }).run;
  assert.deepEqual([coded.waitingOn, coded.turn, coded.status], [[], null, "finished"]);
  assert.equal(coded.messages[1].error, true);
  // A user with an arrow out gets the turn instead.
  const talking = { ...planned, workflow: { ...chain, edges: [...chain.edges, { from: "u", to: "a" }] } };
  const answered = harnessAnswer(talking, "b", "Code", "t2").run;
  assert.deepEqual([answered.waitingOn, answered.turn, answered.status], [[], "u", "running"]);
  const alone = { ...run, workflow: chain, turn: null, waitingOn: ["c"], replyTo: null };
  assert.equal(harnessAnswer(alone, "c", "Done").run.status, "finished");
});

test("while harnesses work, the user queues, steers, deletes, and stops", () => {
  const working = sendFromUser({ ...run, workflow: { ...workflow, edges: [...workflow.edges, { from: "a", to: "u" }] } }, "Build it", "t0", { context: "for agents" }).run;
  assert.equal(inputFor(working, "a"), "Build it\n\nfor agents");
  const one = queueMessage(working, "Also tests", "t1").run;
  const two = queueMessage(one, "And docs", "t2").run;
  assert.deepEqual(two.queue.map((item) => item.id), ["q1", "q2"]);
  assert.deepEqual(unqueue(two, "q2").run.queue.map((item) => item.text), ["Also tests"]);
  // Steering sends a queued message to the working harnesses now; it does not become their next input.
  const steered = steerMessage(two, "q1", "t3");
  assert.deepEqual(steered.nodes, ["a", "b"]);
  assert.equal(steered.run.messages.at(-1).steer, true);
  assert.equal(inputFor(steered.run, "a"), "Build it\n\nfor agents");
  // When the turn comes back, what is still queued goes out as the user's message.
  const answered = harnessAnswer(harnessAnswer(steered.run, "a", "Done A", "t4").run, "b", "Done B", "t5").run;
  assert.deepEqual([answered.turn, answered.waitingOn, answered.queue], [null, ["a", "b"], []]);
  assert.equal(answered.messages.at(-1).text, "And docs");
  // Stopping: each working harness says so, and the turn goes to the user.
  const stopped = interruptRun(answered, "t6").run;
  assert.deepEqual([stopped.turn, stopped.waitingOn], ["u", []]);
  assert.ok(stopped.messages.slice(-2).every((message) => message.stopped));
  assert.ok(interruptRun(stopped).error);
  assert.deepEqual(normalizeRun(two, normalizeWorkflow).queue, two.queue);
});

test("a run whose outcome is set finishes when its harnesses have answered", () => {
  const talking = sendFromUser(run, "Make it").run;
  const done = harnessAnswer(harnessAnswer({ ...talking, outcome: { workflowId: ID } }, "a", "Built").run, "b", "Checked").run;
  assert.deepEqual([done.status, done.turn], ["finished", null]);
});

test("a working harness gets a message of its own, and a stopped one says so", () => {
  const talking = sendFromUser(run, "Make it", "t0").run;
  const told = nodeMessage(talking, "a", "Use tabs", "t1");
  assert.deepEqual(told.run.messages.at(-1), { id: "m2", from: "u", to: ["a"], text: "Use tabs", at: "t1", steer: true });
  assert.equal(inputFor(told.run, "a"), "Make it");
  assert.ok(nodeMessage(talking, "u", "Hi").error);
  assert.ok(nodeMessage(talking, "a", " ").error);
  const stopped = harnessAnswer(told.run, "a", "Stopped by the user.", "t2", { stopped: true }).run;
  assert.equal(stopped.messages.at(-1).stopped, true);
});

test("a working harness's note reaches its users and leaves the run as it was", () => {
  const talking = sendFromUser(run, "Make it", "t0").run;
  const noted = harnessNote(talking, "a", "Plan: two steps.", "t1").run;
  assert.deepEqual(noted.messages.at(-1), { id: "m2", from: "a", to: ["u"], text: "Plan: two steps.", at: "t1", note: true });
  assert.deepEqual([noted.turn, noted.waitingOn], [talking.turn, talking.waitingOn]);
  assert.equal(inputFor(noted, "a"), "Make it");
  assert.ok(harnessNote(noted, "u", "Hi").error);
});

test("the engine's notes about a harness show once each, as its own, and are nobody's input", () => {
  const talking = sendFromUser(run, "Make it", "t0").run;
  const noticed = harnessNotice(talking, "a", "Coder: the engine does not run no_family_tool yet.", { level: "warn", at: "t1" }).run;
  assert.deepEqual(noticed.messages.at(-1), { id: "m2", from: "a", to: ["u"], text: "Coder: the engine does not run no_family_tool yet.", at: "t1", notice: "warn" });
  assert.equal(harnessNotice(noticed, "a", "Coder: the engine does not run no_family_tool yet.").run.messages.length, 2);
  assert.equal(inputFor(noticed, "a"), "Make it");
  assert.deepEqual([noticed.turn, noticed.waitingOn], [talking.turn, talking.waitingOn]);
});

test("a run holds a harness's approval until it is answered, and checks the answer", () => {
  const talking = sendFromUser(run, "Make it", "t0").run;
  const request = {
    id: "i1",
    kind: "approval",
    session: "s",
    parent: null,
    agent: "a1",
    agentName: "Coder",
    tool: "write",
    call: "c1",
    reason: "write wants to reach /etc",
    permission: "external_directory",
    patterns: ["/etc/x"],
    always: ["/etc/*"],
    lasts: "environment",
    choices: ["once", "always", "reject"],
    feedback: true,
    expiresAt: "2026-12-11T10:05:00.000Z",
  };
  const asked = openInteraction(talking, "a", request, "t1").run;
  const [approval] = openInteractions(asked);
  assert.deepEqual(approval, {
    id: "x1",
    node: "a",
    engineId: "i1",
    session: "s",
    kind: "approval",
    at: "t1",
    agent: "a1",
    agentName: "Coder",
    parent: null,
    tool: "write",
    reason: "write wants to reach /etc",
    permission: "external_directory",
    patterns: ["/etc/x"],
    always: ["/etc/*"],
    lasts: "environment",
    choices: ["once", "always", "reject"],
    feedback: true,
    expiresAt: "2026-12-11T10:05:00.000Z",
    outcome: null,
    answer: null,
  });
  assert.deepEqual(interactionResponse(approval, { choice: "always", lasts: "turn" }), { response: { choice: "always", lasts: "turn" } });
  assert.deepEqual(interactionResponse(approval, { choice: "reject", feedback: " not there " }), { response: { choice: "reject", feedback: "not there" } });
  // Only what the approval offers: no answer it does not list, no feedback but on a rejection, no lasts but with always.
  assert.ok(interactionResponse(approval, { choice: "allow-rest-full" }).error);
  assert.ok(interactionResponse(approval, { choice: "once", feedback: "ok" }).error);
  assert.ok(interactionResponse(approval, { choice: "once", lasts: "turn" }).error);
  assert.ok(interactionResponse(approval, { choice: "always", lasts: "forever" }).error);
  assert.ok(interactionResponse({ ...approval, feedback: false }, { choice: "reject", feedback: "why" }).error);
  const answered = closeInteraction(asked, "x1", "allowed", { choice: "once" }).run;
  assert.deepEqual(openInteractions(answered), []);
  assert.deepEqual([answered.interactions[0].outcome, answered.interactions[0].answer], ["allowed", { choice: "once" }]);
  assert.equal(closeInteraction(answered, "x1", "cancelled").run.interactions[0].outcome, "allowed");
  assert.deepEqual(normalizeRun(answered, normalizeWorkflow).interactions, answered.interactions);
  assert.deepEqual(restartRun(answered, workflow).interactions, []);
});

test("an approval offers what the engine says, reject always, and closes as expired or cancelled", () => {
  const asked = openInteraction(run, "a", { id: "i2", kind: "approval", session: "s", tool: "bash", choices: ["once", "sometimes"] }, "t1").run;
  const [approval] = openInteractions(asked);
  assert.deepEqual([approval.choices, approval.feedback, approval.patterns, approval.agentName], [["once", "reject"], false, [], null]);
  assert.equal(closeInteraction(asked, "x1", "expired").run.interactions[0].outcome, "expired");
  assert.equal(closeInteraction(asked, "x1", "vanished").run.interactions[0].outcome, "cancelled");
});

test("questions are answered with options and words of one's own, or dismissed", () => {
  const asked = openInteraction(run, "a", { id: "i2", kind: "question", session: "s", questions: [{ id: "q1", question: "Which?", options: [{ label: "A" }, { label: "B" }] }] }, "t1").run;
  const [question] = openInteractions(asked);
  assert.deepEqual(interactionResponse(question, { answers: [{ id: "q1", selected: ["A"], custom: " and more " }] }), { response: { answers: [{ id: "q1", selected: ["A"], custom: "and more" }] } });
  assert.deepEqual(interactionResponse(question, { cancelled: true }), { response: { cancelled: true } });
  assert.ok(interactionResponse(question, { answers: [{ id: "q9", selected: [] }] }).error);
});

test("a message may carry attachments; one with only attachments stands for them, and a queued one goes out with them", async () => {
  const { inputMessageFor, normalizeAttachments, queueMessage: queue, sendFromUser: send, unaskedAnswer, scheduledMessage, harnessShow } = await import("../public/run.js");
  const attachments = normalizeAttachments([{ id: "a1", name: "notes.txt", kind: "text", size: 4 }]);
  assert.equal(normalizeAttachments([{ id: "a1", name: "x.pdf", kind: "image", mimeType: "application/pdf" }]), null);
  const sent = send(run, "", "2026-12-09T12:01:00Z", { attachments }).run;
  assert.equal(sent.messages[0].text, "(notes.txt)");
  assert.deepEqual(inputMessageFor(sent, "a"), { text: "", attachments });
  const queued = queue({ ...sent }, "More.", "2026-12-09T12:02:00Z", { attachments }).run;
  assert.deepEqual(queued.queue[0].attachments, attachments);
  // A turn nobody asked for: the schedule's message is nobody's input, and its answer follows the arrows.
  const asked = scheduledMessage(run, "a", { schedule: { id: "s1", title: "Nightly" }, text: "Check." }).run;
  assert.equal(inputMessageFor(asked, "a").text, "Begin the work you are here to do.");
  const answered = unaskedAnswer(asked, "a", "Checked.", "2026-12-09T12:03:00Z", { scheduled: { id: "s1", title: "Nightly" } }).run;
  assert.deepEqual([answered.waitingOn, answered.turn, answered.messages.at(-1).to], [["c"], null, ["c"]]);
  const shown = harnessShow(run, "a", { kind: "file", files: [{ path: "plot.png", mediaType: "image/png" }, { nope: true }] }).run;
  assert.deepEqual(shown.messages.at(-1).show, { kind: "file", files: [{ path: "plot.png", mediaType: "image/png" }] });
  assert.equal(harnessShow(run, "a", { kind: "chart", title: "Sales", description: null, spec: { type: "bar", data: {} } }).run.messages.at(-1).text, "Chart: Sales");
  assert.deepEqual(harnessShow(run, "a", { kind: "html", title: null, htmlId: "p1", network: true, bytes: 9 }).run.messages.at(-1).show, { kind: "html", title: null, htmlId: "p1", network: true, bytes: 9 });
  assert.ok(harnessShow(run, "a", { kind: "video" }).error);
});

test("a plan the user approves for a new session follows the harness's plan arrows; its answers, the others", () => {
  const flow = normalizeWorkflow({
    name: "Plan then code",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User" },
      { id: "p", kind: "harness", harnessId: H, label: "Plan" },
      { id: "c", kind: "harness", harnessId: H, label: "Code" },
    ],
    edges: [
      { from: "u", to: "p" },
      { from: "p", to: "u" },
      { from: "p", to: "c", on: "plan" },
      { from: "c", to: "u" },
    ],
  });
  const started = { ...run, workflow: flow, ...startState(flow) };
  assert.deepEqual(planTargetsOf(flow, "p"), ["c"]);
  assert.deepEqual(targetsOf(flow, "p"), ["u"], "an answer does not follow a plan arrow");
  const asked = sendFromUser(started, "Plan a contact page", "t1").run;
  const handed = harnessAnswer(asked, "p", "Plan file: .littlewhale/plans/x.md", "t2", { handover: true }).run;
  assert.deepEqual([handed.waitingOn, handed.turn, handed.replyTo], [["c"], null, "u"]);
  assert.deepEqual(handed.messages[1], { id: "m2", from: "p", to: ["c"], text: "Plan file: .littlewhale/plans/x.md", at: "t2", handover: true });
  assert.equal(inputFor(handed, "c"), "Plan file: .littlewhale/plans/x.md");
  const coded = harnessAnswer(handed, "c", "Done", "t3").run;
  assert.deepEqual([coded.waitingOn, coded.turn], [[], "u"]);
});
