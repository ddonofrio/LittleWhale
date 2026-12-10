// The turn-lifecycle feature through the public API, on the scripted model: how a turn ends, what a message sent
// while the lead works does under each policy, the queue commands, stopping during a tool call or a stream (early,
// for one subagent, or for the whole node), what a stop keeps of the queue and of background jobs, a new message
// dismissing an open question, and a session continued after its runtime died.
import assert from "node:assert/strict";
import { call, covers, harness, hang, lastUserText, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["turn-lifecycle", "agent-definition", "subagents", "agent-messaging"];

const POSIX = { skip: process.platform === "win32" };

/** A family of the fixture's tools: `nap` sleeps, `crash` kills the runtime. */
const fixture = {
  id: "turn-fixture",
  title: "Turn fixture",
  tools: [{ id: "nap", classes: [] }, { id: "crash", classes: [] }],
  compile: ({ tools }) => ({
    preset: [{ id: "turn-fixture", name: new URL("./fixture-plugin.mjs", import.meta.url).href }],
    surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
  }),
};

/** A harness whose lead has the fixture's tools and the given turn-lifecycle options. */
const napping = (t, { options = {}, tools = ["nap"], ...spec }) =>
  harness(t, { features: FEATURES, families: [fixture], agents: [{ tools }], options: { "turn-lifecycle": options }, ...spec });

const turnStarts = (h) => h.sessionEvents().filter((event) => event.type === "turn/start").length;
const messagesOf = (request) => JSON.stringify(request.body.messages);

test("an answer without a tool call ends the turn as completed", async (t) => {
  covers(t, "turn-lifecycle#natural-end");
  const h = await harness(t, { features: FEATURES, script: [say("Hello.")] });
  const answer = await h.send("Hi.");
  assert.equal(answer.reason, "completed");
  assert.equal(h.requests().length, 1);
});

test("an answer that finishes for tool calls but holds none ends the turn, with no further request", async (t) => {
  covers(t, "turn-lifecycle#empty-tool-calls-end");
  const h = await harness(t, { features: FEATURES, script: [say("Nothing to call.", { finish: "tool_calls" })], onExhausted: "error" });
  const answer = await h.send("Hi.");
  assert.equal(answer.text, "Nothing to call.");
  assert.equal(answer.reason, "completed");
  assert.equal(h.requests().length, 1);
});

test("tool calls in an answer that finishes with stop are run, and another request follows", async (t) => {
  covers(t, "turn-lifecycle#calls-with-stop-run");
  const h = await napping(t, { script: [call("nap", { ms: 1 }, { finish: "stop" }), say("Done.")] });
  const answer = await h.send("Nap.");
  assert.equal(answer.text, "Done.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "Slept 1 ms.");
});

test("next-step: a message sent during a tool call is in the same turn's next request, and both sends get its answer", async (t) => {
  covers(t, "turn-lifecycle.incomingMessages:next-step", "turn-lifecycle#answer-per-turn");
  const h = await napping(t, { options: { incomingMessages: "next-step" }, script: [call("nap", { ms: 600 }), say("Both handled.")] });
  const first = h.send("Nap.");
  await h.requested(1);
  const second = h.send("Also say hello.");
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.text, "Both handled.");
  assert.equal(two.text, "Both handled.");
  assert.equal(turnStarts(h), 1);
  assert.equal(h.requests().length, 2);
  assert.match(messagesOf(h.requests()[1]), /Also say hello\./);
});

test("next-turn: a message sent during a turn waits, and each send is answered by its own turn", async (t) => {
  covers(t, "turn-lifecycle.incomingMessages:next-turn", "turn-lifecycle#answer-per-turn");
  const h = await napping(t, { options: { incomingMessages: "next-turn" }, script: [call("nap", { ms: 600 }), say("Napped."), say("Hello.")] });
  const first = h.send("Nap.");
  await h.requested(1);
  const second = h.send("Say hello.");
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.text, "Napped.");
  assert.equal(two.text, "Hello.");
  assert.equal(turnStarts(h), 2);
  assert.doesNotMatch(messagesOf(h.requests()[1]), /Say hello\./);
  assert.equal(lastUserText(h.requests()[2]), "Say hello.");
});

test("supersede: a message sent during a tool call ends the turn once the call returns, without another request", async (t) => {
  covers(t, "turn-lifecycle.incomingMessages:supersede");
  const h = await napping(t, { options: { incomingMessages: "supersede" }, script: [call("nap", { ms: 600 }), say("New task done.")] });
  const first = h.send("Nap.");
  await h.requested(1);
  const second = h.send("Forget that; do this.");
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.reason, "superseded");
  assert.equal(one.text, "");
  assert.equal(two.text, "New task done.");
  assert.equal(h.requests().length, 2);
  const [, next] = h.requests();
  assert.equal(lastUserText(next), "Forget that; do this.");
  assert.equal(toolResults(next).at(-1).text, "Slept 600 ms.");
});

test("a steered message is in the next request of the same turn", async (t) => {
  covers(t, "turn-lifecycle#steer-next-request");
  const h = await napping(t, { script: [call("nap", { ms: 400 }), say("Blue.")] });
  const answered = h.send("Nap.");
  await h.requested(1);
  assert.equal(await h.node.steer("lead", "Mention blue."), true);
  assert.equal((await answered).text, "Blue.");
  assert.match(messagesOf(h.requests()[1]), /Mention blue\./);
  assert.equal(turnStarts(h), 1);
});

test("a message steered while the model writes its final answer adds a step to the same turn", async (t) => {
  covers(t, "turn-lifecycle#steer-at-final-answer");
  // The final answer is held until the message has been steered in, so it arrives while the model writes it.
  const steered = Promise.withResolvers();
  const h = await harness(t, { features: FEATURES, script: [say("A slow final answer.", { chunkSize: 2, until: () => steered.promise }), say("And blue.")] });
  const answered = h.send("Answer slowly.");
  await h.requested(1);
  assert.equal(await h.node.steer("lead", "Mention blue."), true);
  steered.resolve();
  assert.equal((await answered).text, "And blue.");
  assert.equal(h.requests().length, 2);
  assert.equal(turnStarts(h), 1);
});

test("a queued message can be listed, taken out so that it never runs, or promoted into the current turn", async (t) => {
  covers(t, "turn-lifecycle#queue-commands");
  const h = await napping(t, { options: { incomingMessages: "next-turn" }, script: [call("nap", { ms: 1500 }), say("Did both.")] });
  const first = h.send("Nap.");
  await h.requested(1);
  const second = h.send("Promote me.");
  const third = h.send("Drop me.");
  const queue = await queued(h, 2);
  assert.deepEqual(queue.map((entry) => [entry.list, entry.text]), [["next-turn", "Promote me."], ["next-turn", "Drop me."]]);
  assert.deepEqual(await h.node.command("unqueue", { session: h.node.session, id: queue[1].id }), { removed: true });
  assert.deepEqual(await h.node.command("promote", { session: h.node.session, id: queue[0].id }), { promoted: true });
  const [one, two, three] = await Promise.all([first, second, third]);
  assert.equal(one.text, "Did both.");
  assert.equal(two.text, "Did both.");
  assert.equal(three.reason, "removed");
  assert.equal(h.requests().length, 2);
  assert.match(messagesOf(h.requests()[1]), /Promote me\./);
  assert.doesNotMatch(messagesOf(h.requests()[1]), /Drop me\./);
});

test("stopping during a tool call answers the call with an error, ends the turn as stopped, and keeps the history paired", async (t) => {
  covers(t, "turn-lifecycle#stop-during-tool");
  const h = await napping(t, { script: [call("nap", { ms: 20_000 }), say("Back.")] });
  const answered = h.send("Nap long.");
  await h.seen("session", (event) => event.event.type === "tool/call" && event.event.data.name === "nap");
  assert.equal(await h.node.stop("lead"), true);
  const answer = await answered;
  assert.equal(answer.reason, "stopped");
  const result = h.lastToolResult();
  assert.equal(result.name, "nap");
  assert.equal(result.error, true);
  await h.send("Again?");
  const last = h.requests().at(-1);
  const calls = last.body.messages.flatMap((message) => message.tool_calls ?? []).map((item) => item.id);
  const answers = last.body.messages.filter((message) => message.role === "tool").map((message) => message.tool_call_id);
  assert.deepEqual(answers, calls);
});

test("stopping while the model writes keeps the partial answer and reports no error", async (t) => {
  covers(t, "turn-lifecycle#stop-during-stream");
  const h = await harness(t, { features: FEATURES, script: [hang({ afterChunks: 3, from: say("Partial answer here.", { chunkSize: 4 }) }), say("Back.")] });
  const answered = h.send("Write.");
  await h.requested(1);
  await h.next("stream", (event) => event.kind === "text" || event.delta?.kind === "text").catch(() => {});
  assert.equal(await h.node.stop("lead"), true);
  const answer = await answered;
  assert.equal(answer.reason, "stopped");
  assert.equal(answer.error, false);
  await h.send("Go on.");
  assert.match(messagesOf(h.requests().at(-1)), /Partial/);
});

test("a stop sent before the runtime received the message ends its turn before the model is called", async (t) => {
  covers(t, "turn-lifecycle#early-stop");
  const h = await harness(t, { features: FEATURES, script: [say("Too late."), say("Here.")] });
  const answered = h.send("Start.");
  await h.node.stop("lead");
  const answer = await answered;
  assert.equal(answer.reason, "stopped");
  assert.equal(h.requests().length, 0);
  assert.equal((await h.send("Now.")).text, "Too late.");
});

test("cancelKeepsQueue on: messages waiting when the lead is stopped run afterwards", async (t) => {
  covers(t, "turn-lifecycle.cancelKeepsQueue:on");
  const h = await napping(t, { options: { incomingMessages: "next-turn", cancelKeepsQueue: true }, script: [call("nap", { ms: 20_000 }), say("Second ran.")] });
  const first = h.send("Nap long.");
  await h.requested(1);
  const second = h.send("Then this.");
  await queued(h, 1);
  await h.node.stop("lead");
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.reason, "stopped");
  assert.equal(two.text, "Second ran.");
});

test("cancelKeepsQueue off: stopping the lead drops the messages waiting for it", async (t) => {
  covers(t, "turn-lifecycle.cancelKeepsQueue:off");
  const h = await napping(t, { options: { incomingMessages: "next-turn", cancelKeepsQueue: false }, script: [call("nap", { ms: 20_000 }), say("Not this.")] });
  const first = h.send("Nap long.");
  await h.requested(1);
  const second = h.send("Then this.");
  await queued(h, 1);
  await h.node.stop("lead");
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.reason, "stopped");
  assert.equal(two.reason, "removed");
  assert.equal(h.requests().length, 1);
});

/** Resolve once the lead's queue holds `count` messages. */
async function queued(h, count) {
  for (let tries = 0; tries < 500; tries++) {
    const { queue } = await h.node.command("queue", { session: h.node.session });
    if (queue.length === count) return queue;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`The lead's queue did not reach ${count} messages.`);
}

/**
 * Start a background job, hang, stop the lead, and list the jobs in the next turn, sent at once after the stop; then,
 * once the job has settled, send one more message. Resolves with the listing's text and the harness.
 */
async function jobsAfterStop(t, cancelStopsJobs) {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash", "job_list"] }],
    options: { "turn-lifecycle": { cancelStopsJobs } },
    script: [call("bash", { description: "Sleep", command: "sleep 30", run_in_background: true }), hang(), call("job_list", {}), say("Listed."), say("Nothing else.")],
  });
  const answered = h.send("Start a job.");
  await h.requested(2);
  await h.node.stop("lead");
  await answered;
  // The listing is sent at once: it may reach the lead before, while, or after the killed job's notice opens a turn.
  const listed = await h.send("List the jobs.");
  assert.equal(listed.text, "Listed.");
  const text = toolResults(h.requests()[3]).at(-1).text;
  if (cancelStopsJobs) await h.seen("session", (event) => event.event.type === "job/settled");
  return { h, text };
}

test("cancelStopsJobs on: stopping the lead stops its background jobs, whose notice waits for the user's next message", POSIX, async (t) => {
  covers(t, "turn-lifecycle.cancelStopsJobs:on");
  const { h, text } = await jobsAfterStop(t, true);
  assert.match(text, /\] killed/);
  // The notice opened no request of its own: the next message the user sends brings it.
  assert.equal(h.requests().length, 4);
  assert.equal((await h.send("Anything else?")).text, "Nothing else.");
  assert.equal(h.requests().length, 5);
  assert.match(messagesOf(h.requests()[4]), /background job bash-\S+ \(bash: sleep 30\) finished \[status: killed/);
});

test("cancelStopsJobs off: background jobs outlive a stopped turn", POSIX, async (t) => {
  covers(t, "turn-lifecycle.cancelStopsJobs:off");
  assert.match((await jobsAfterStop(t, false)).text, /\] running/);
});

const QUESTION = { questions: [{ id: "colour", question: "Which colour?", header: "Colour", options: [{ label: "Blue", description: "Calm." }, { label: "Red", description: "Loud." }] }] };

test("promptDismissesQuestion on: a message sent while a question waits dismisses it, and the agent is told so", async (t) => {
  covers(t, "turn-lifecycle.promptDismissesQuestion:on");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }],
    client: { questions: true },
    answer: () => new Promise(() => {}),
    options: { "turn-lifecycle": { promptDismissesQuestion: true, incomingMessages: "next-step" } },
    script: [call("ask_user_question", QUESTION), say("Green, then.")],
  });
  const first = h.send("Ask me.");
  await h.next("interaction");
  const second = h.send("Never mind, use green.");
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.text, "Green, then.");
  assert.equal(two.text, "Green, then.");
  const [, next] = h.requests();
  assert.equal(toolResults(next).at(-1).text, "The user dismissed this question");
  assert.match(messagesOf(next), /Never mind, use green\./);
});

test("promptDismissesQuestion off: the question stays open after a new message", async (t) => {
  covers(t, "turn-lifecycle.promptDismissesQuestion:off");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }],
    client: { questions: true },
    answer: () => new Promise(() => {}),
    options: { "turn-lifecycle": { promptDismissesQuestion: false, incomingMessages: "next-step" } },
    script: [call("ask_user_question", QUESTION), say("Answered.")],
  });
  const first = h.send("Ask me.");
  const interaction = await h.next("interaction");
  h.send("Never mind.");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(h.requests().length, 1);
  assert.equal(h.eventsOf("interaction-closed").length, 0);
  await h.answer(interaction.id, { answers: [{ id: "colour", selected: ["Blue"] }] });
  assert.equal((await first).text, "Answered.");
});

test("stopping one subagent leaves its caller working", async (t) => {
  covers(t, "turn-lifecycle#stop-one-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    script: { lead: [call("subagent", { description: "fix", prompt: "Fix it.", agent: "coder" }), say("Lead carried on.")], coder: [hang()] },
  });
  const answered = h.send("Delegate.");
  await h.requested(1, "coder");
  const started = h.eventsOf("agent").find((event) => event.agentId === "coder" && event.change === "started");
  assert.equal(await h.node.stop(started.session), true);
  const answer = await answered;
  assert.equal(answer.text, "Lead carried on.");
  assert.equal(answer.reason, "completed");
});

test("interrupting the node stops every agent and keeps the runtime: the next message runs without a resume", async (t) => {
  covers(t, "turn-lifecycle#interrupt-keeps-runtime");
  const h = await harness(t, { features: FEATURES, script: [hang(), say("Still here.")] });
  const answered = h.send("Start.");
  await h.requested(1);
  await h.node.interrupt();
  assert.equal((await answered).reason, "interrupted");
  assert.equal((await h.send("Again.")).text, "Still here.");
  assert.doesNotMatch(messagesOf(h.requests().at(-1)), /TASK RESUMPTION/);
});

/** Crash the runtime during a tool call, then continue the session on a new node: the new node's first request. */
async function resumeAfterCrash(t, resumeNotice) {
  const h = await napping(t, { tools: ["crash"], options: { resumeNotice }, script: [call("crash", {}), say("Resumed.")] });
  const session = h.node.session;
  const crashed = await h.send("Crash.");
  assert.equal(crashed.error, true);
  const node = await h.open({ session });
  const answer = await node.send({ text: "Continue." });
  assert.equal(answer.text, "Resumed.");
  return { request: h.requests().at(-1) };
}

test("resumeNotice on: a session whose runtime died mid-call continues with the turn closed, the call answered, and a resumption notice", async (t) => {
  covers(t, "turn-lifecycle.resumeNotice:on", "turn-lifecycle#resume-after-crash");
  const { request } = await resumeAfterCrash(t, true);
  const results = toolResults(request);
  assert.equal(results.length, 1);
  assert.match(messagesOf(request), /\[TASK RESUMPTION\] Resume the interrupted task/);
  assert.equal(lastUserText(request), "Continue.");
});

test("resumeNotice off: the continued session gets no resumption notice", async (t) => {
  covers(t, "turn-lifecycle.resumeNotice:off");
  const { request } = await resumeAfterCrash(t, false);
  assert.equal(toolResults(request).length, 1);
  assert.doesNotMatch(messagesOf(request), /TASK RESUMPTION/);
});
