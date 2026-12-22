// The compaction-triggers feature through the public API: pressure before a request (mid tool loop too), a
// provider overflow and its re-sends, what is not an overflow, autoCompact off, the compact command, a request too
// large in bytes, a model switch, and a thought the window cut.
import assert from "node:assert/strict";
import { call, covers, harness, overflow, rateLimit, raw, say, fail, test } from "../../../testing/index.mjs";
import { SCRIPTED } from "../../../testing/harness.mjs";
import { agentRequests, CORE, contextOptions, long, recordsOf, smallAgent, typesOf, userTexts } from "../../compaction-strategy/e2e/helpers.mjs";

/** Triggers with the rolling drop as the strategy. */
const FEATURES = [...CORE, "rolling-drop"];
const rolling = (own = {}) => contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" }, ...own }, FEATURES);
const compactions = (h) => recordsOf(h, "compaction-strategy");
const turns = ["first", "second", "third", "fourth", "fifth"];

test("over the threshold a compaction is recorded before the step's request, in the same turn, and none below it", async (t) => {
  covers(t, "compaction-triggers#pressure-before-request", "compaction-triggers#below-threshold-nothing", "compaction-triggers#threshold-capped-by-budget", "compaction-triggers.thresholdPercent:max", "compaction-triggers.autoCompact:on");
  // Window 2000, the reply's share 500: at 100% the threshold is the budget, 1500, not the window.
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling({ "compaction-triggers": { thresholdPercent: 100 } }), script: turns.map((word) => say(`Done ${word}.`)) });
  await h.send(long("first", 400));
  assert.equal(compactions(h).length, 0, "a small context is not compacted");
  for (const word of turns.slice(1)) await h.send(long(word));
  const [first] = compactions(h);
  assert.ok(first, "a compaction ran");
  assert.ok(first.before > 1500 && first.before <= 2000 + 500, `compacted at ${first.before} tokens`);
  const events = h.sessionEvents();
  const start = events.findIndex((event) => event.type === "compaction/prune");
  const header = events.findIndex((event, index) => index > start && event.type === "request/header");
  const turnStart = events.findLastIndex((event, index) => index < start && event.type === "turn/start");
  assert.ok(start > turnStart && header > start, "the compaction comes inside the turn, before the request");
});

test("between the steps of a tool loop the check runs too", async (t) => {
  covers(t, "compaction-triggers#mid-tool-loop", "compaction-triggers.thresholdPercent:typical");
  const page = "y".repeat(1600);
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ tools: ["read"] })],
    files: { "a.txt": page, "b.txt": page, "c.txt": page, "d.txt": page },
    options: rolling(),
    script: [call("read", { file_path: "a.txt" }), call("read", { file_path: "b.txt" }), call("read", { file_path: "c.txt" }), call("read", { file_path: "d.txt" }), say("Read them all.")],
  });
  await h.send(long("Read the files.", 600));
  const loop = compactions(h).find((record) => record.step > 1);
  assert.ok(loop, "a compaction ran between the steps of the tool loop");
});

test("an overflow before any output is one compaction, then the step is re-sent with the user's message word for word", async (t) => {
  covers(t, "compaction-triggers#overflow-resends", "compaction-triggers#drop-strategies-recover", "compaction-triggers.overflowRetries:typical");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 4000 })],
    options: rolling(),
    script: [say("One."), say("Two."), overflow(), say("Three.")],
  });
  await h.send(long("first", 1200));
  await h.send(long("second", 1200));
  const answer = await h.send(long("third", 1200));
  assert.equal(answer.error, false, answer.text);
  const records = compactions(h).filter((record) => record.reason === "overflow");
  assert.equal(records.length, 1);
  const resent = agentRequests(h).at(-1);
  assert.ok(userTexts(resent).includes(long("third", 1200)), "the user's message is re-sent word for word");
  assert.ok(!resent.body.messages.some((message) => JSON.stringify(message.content).includes("first x")), "the oldest turn was dropped");
});

test("an overflow pattern after output has streamed is not treated as an overflow", async (t) => {
  covers(t, "compaction-triggers#overflow-after-output");
  const late = raw([
    { id: "c1", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "Partial answer" } }] },
    { error: { message: "This model's maximum context length is 1000 tokens. However, your messages resulted in 1200 tokens.", type: "invalid_request_error", code: "context_length_exceeded" } },
  ]);
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling(), script: [say("One."), late], onExhausted: "repeat-last" });
  await h.send("Hello.");
  await h.send("Again.");
  assert.equal(compactions(h).filter((record) => record.reason === "overflow").length, 0);
  assert.equal(recordsOf(h, "compaction-triggers").filter((record) => record.kind === "overflow").length, 0);
});

test("a 429 or a rate-limit text is never an overflow", async (t) => {
  covers(t, "compaction-triggers#rate-limit-not-overflow");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent()],
    options: rolling(),
    script: [say("One."), rateLimit(1), fail(429, { message: "This model's maximum context length is 10 tokens." })],
  });
  await h.send("Hello.");
  const limited = await h.send("Again.");
  const throttled = await h.send("Once more.");
  assert.equal(limited.error, true);
  assert.equal(throttled.error, true);
  assert.equal(recordsOf(h, "compaction-triggers").filter((record) => record.kind === "overflow").length, 0);
});

test("after its re-sends run out the turn ends with CONTEXT_OVERFLOW and the provider's message", async (t) => {
  covers(t, "compaction-triggers#overflow-retries-run-out");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 4000 })],
    options: rolling({ "compaction-triggers": { overflowRetries: 1 } }),
    script: [say("One."), say("Two."), overflow(), overflow()],
  });
  await h.send(long("first", 1200));
  await h.send(long("second", 1200));
  const answer = await h.send(long("third", 1200));
  assert.equal(answer.error, true);
  assert.match(answer.text, /maximum context length/);
  const errors = h.sessionEvents().filter((event) => JSON.stringify(event.data ?? {}).includes("CONTEXT_OVERFLOW"));
  assert.ok(errors.length > 0, "the turn's error names CONTEXT_OVERFLOW");
  assert.equal(recordsOf(h, "compaction-triggers").filter((record) => record.kind === "overflow").length, 1);
});

test("with overflowRetries 0 the first overflow ends the turn, with no compaction", async (t) => {
  covers(t, "compaction-triggers#overflow-retries-zero", "compaction-triggers.overflowRetries:min");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling({ "compaction-triggers": { overflowRetries: 0 } }), script: [say("One."), overflow()] });
  await h.send("Hello.");
  const answer = await h.send("Again.");
  assert.equal(answer.error, true);
  assert.ok(!typesOf(h).includes("compaction/prune"));
});

test("with overflowRetries at its most an overflow is recovered", async (t) => {
  covers(t, "compaction-triggers.overflowRetries:max");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 4000 })], options: rolling({ "compaction-triggers": { overflowRetries: 10 } }), script: [say("One."), overflow(), say("Two.")] });
  await h.send(long("first", 1200));
  const answer = await h.send(long("second", 1200));
  assert.equal(answer.error, false, answer.text);
});

test("with no limit on the re-sends, a step that overflows again and again is compacted and sent until it fits, and one that nothing makes smaller ends the turn", async (t) => {
  covers(t, "compaction-triggers.overflowRetries:unlimited", "compaction-triggers#overflow-unlimited");
  const free = rolling({ "compaction-triggers": { overflowRetries: null } });
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 16000 })],
    options: free,
    script: [...turns.map((word) => say(`${word} answered.`)), overflow(), overflow(), overflow(), say("Fits.")],
  });
  // Each turn is half the one before, so each compaction, which halves the prompt, drops one.
  for (const [index, word] of turns.entries()) await h.send(long(word, 16000 / 2 ** index));
  const answer = await h.send("Last.");
  assert.equal(answer.error, false, answer.text);
  assert.equal(answer.text, "Fits.");
  assert.equal(recordsOf(h, "compaction-triggers").filter((record) => record.kind === "overflow").length, 3);
  const stuck = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 4000 })], options: free, script: Array.from({ length: 20 }, () => overflow()) });
  const refused = await stuck.send(long("only", 1200));
  assert.equal(refused.error, true);
  assert.ok(stuck.requests().length < 5, `${stuck.requests().length} requests`);
});

test("with autoCompact off nothing compacts at any size and an overflow ends the turn; the compact command still runs one", async (t) => {
  covers(t, "compaction-triggers#auto-off", "compaction-triggers.autoCompact:off");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ contextWindow: 3000 })],
    options: rolling({ "compaction-triggers": { autoCompact: false } }),
    script: [say("One."), say("Two."), say("Three."), overflow()],
  });
  for (const word of turns.slice(0, 3)) await h.send(long(word));
  assert.ok(!typesOf(h).includes("compaction/prune"));
  const answer = await h.send("And now?");
  assert.equal(answer.error, true);
  const done = await h.node.command("compact", { session: h.node.session });
  assert.equal(done.compacted, true);
  assert.equal(typesOf(h).filter((type) => type === "compaction/prune").length, 1);
});

test("the compact command on a context below the threshold runs exactly one compaction", async (t) => {
  covers(t, "compaction-triggers#manual-below-threshold");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 8000 })], options: rolling(), script: [say("One."), say("Two."), say("Three."), say("Four.")] });
  await h.send("first message");
  await h.send("second message");
  const done = await h.node.command("compact", { session: h.node.session });
  assert.equal(done.compacted, true);
  assert.equal(typesOf(h).filter((type) => type === "compaction/prune").length, 1);
  assert.equal(compactions(h)[0].reason, "manual");
  // The agent keeps working after a compaction made while it was idle.
  const after = await h.send("Still there?");
  assert.equal(after.error, false, after.text);
  // A restarted node continues the compacted session.
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  const resumed = await again.send("And after a restart?");
  assert.equal(resumed.error, false, resumed.text);
});

test("a request larger than maxRequestBytes is made smaller before it is sent", async (t) => {
  covers(t, "compaction-triggers#request-bytes", "compaction-triggers.maxRequestBytes:min");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 100000 })], options: rolling({ "compaction-triggers": { maxRequestBytes: 1000 } }), script: [say("One."), say("Two."), say("Three.")] });
  for (const word of turns.slice(0, 3)) await h.send(long(word, 800));
  assert.ok(recordsOf(h, "compaction-triggers").some((record) => record.kind === "payload"));
  const events = h.sessionEvents();
  const prune = events.findIndex((event) => event.type === "compaction/prune");
  assert.ok(prune >= 0 && events.findIndex((event, index) => index > prune && event.type === "request/header") > prune);
});

test("requests under a typical, the largest, or no byte limit are left alone", async (t) => {
  covers(t, "compaction-triggers.maxRequestBytes:typical", "compaction-triggers.maxRequestBytes:max", "compaction-triggers.maxRequestBytes:unlimited");
  for (const limit of [1250000, 100000000, null]) {
    const h = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 100000 })], options: rolling({ "compaction-triggers": { maxRequestBytes: limit } }), script: [say("One."), say("Two.")] });
    await h.send(long("first", 800));
    await h.send(long("second", 800));
    assert.ok(!recordsOf(h, "compaction-triggers").some((record) => record.kind === "payload"), `limit ${limit}`);
  }
});

test("a switch to a model with a smaller window compacts before the first request to it", async (t) => {
  covers(t, "compaction-triggers#model-switch");
  const models = [{ providerId: SCRIPTED.provider, modelId: "lead", contextWindow: 8000, maxOutput: 400 }, { providerId: SCRIPTED.provider, modelId: "small", contextWindow: 2000, maxOutput: 400 }];
  const h = await harness(t, {
    features: [...FEATURES, "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["set_model"], models }, { id: "small" }],
    options: rolling(),
    script: { lead: [say("One."), say("Two."), say("Three."), call("set_model", { model: "small" })], small: [say("Switched.")] },
  });
  for (const word of turns.slice(0, 3)) await h.send(long(word, 2400));
  assert.equal(compactions(h).length, 0);
  await h.send("Switch to the small model.");
  const first = h.requests("small")[0];
  assert.ok(first, "the small model was asked");
  assert.ok(compactions(h).length >= 1, "a compaction ran for the small model");
  const measured = recordsOf(h, "token-budget").filter((record) => record.kind === "request" && record.model === "small")[0];
  assert.ok(measured.measured <= 1600, `the first request to the small model measures ${measured.measured}`);
});

test("a reply cut by the window while thinking makes the next request compacted, with the note that the thinking stopped", async (t) => {
  covers(t, "compaction-triggers#cut-thought", "compaction-triggers.recoverCutThought:on");
  const cut = say("", { reasoning: "Thinking about it ".repeat(20), finish: "length", usage: { prompt_tokens: 1900, completion_tokens: 100 } });
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling({ "compaction-triggers": { recoverCutThought: true } }), script: [say("One."), cut, say("Answered.")] });
  await h.send(long("first", 1000));
  await h.send(long("second", 1000));
  await h.send("Go on.");
  assert.ok(compactions(h).some((record) => record.reason === "cut-thought" || record.reason === "pressure"));
  const last = agentRequests(h).at(-1);
  assert.ok(JSON.stringify(last.body.messages).includes("The previous model stopped thinking before it answered. Continue the work and answer the user's request."));
});

test("with recoverCutThought off a cut thought adds no note", async (t) => {
  covers(t, "compaction-triggers.recoverCutThought:off");
  const cut = say("", { reasoning: "Thinking about it ".repeat(20), finish: "length", usage: { prompt_tokens: 1900, completion_tokens: 100 } });
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling(), script: [cut, say("Answered.")] });
  await h.send("Think.");
  await h.send("Go on.");
  assert.ok(!JSON.stringify(agentRequests(h).at(-1).body.messages).includes("The previous model stopped thinking"));
});

test("at the lowest threshold every request over a tenth of the window compacts", async (t) => {
  covers(t, "compaction-triggers.thresholdPercent:min");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 8000 })], options: rolling({ "compaction-triggers": { thresholdPercent: 10 } }), script: [say("One."), say("Two.")] });
  await h.send(long("first", 1600));
  await h.send(long("second", 1600));
  assert.ok(compactions(h).length >= 1);
});

test("an agent's own trigger options override the harness's", async (t) => {
  covers(t, "compaction-triggers.autoCompact:per-agent", "compaction-triggers.thresholdPercent:per-agent", "compaction-triggers.overflowRetries:per-agent", "compaction-triggers.recoverCutThought:per-agent");
  const off = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling(), agentOptions: { lead: { "compaction-triggers": { autoCompact: false } } }, script: turns.map(() => say("Ok.")) });
  for (const word of turns) await off.send(long(word));
  assert.equal(compactions(off).length, 0, "the agent's autoCompact off wins");
  const low = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 8000 })], options: rolling(), agentOptions: { lead: { "compaction-triggers": { thresholdPercent: 10 } } }, script: [say("One."), say("Two.")] });
  await low.send(long("first", 1600));
  await low.send(long("second", 1600));
  assert.ok(compactions(low).length >= 1, "the agent's low threshold wins");
  const zero = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling(), agentOptions: { lead: { "compaction-triggers": { overflowRetries: 0 } } }, script: [say("One."), overflow()] });
  await zero.send("Hello.");
  assert.equal((await zero.send("Again.")).error, true);
  assert.ok(!typesOf(zero).includes("compaction/prune"), "the agent's 0 re-sends win");
  const cut = say("", { reasoning: "Thinking about it ".repeat(20), finish: "length", usage: { prompt_tokens: 1900, completion_tokens: 100 } });
  const note = await harness(t, { features: FEATURES, agents: [smallAgent()], options: rolling(), agentOptions: { lead: { "compaction-triggers": { recoverCutThought: true } } }, script: [cut, say("Answered.")] });
  await note.send("Think.");
  await note.send("Go on.");
  assert.ok(JSON.stringify(agentRequests(note).at(-1).body.messages).includes("The previous model stopped thinking"), "the agent's recoverCutThought wins");
});
