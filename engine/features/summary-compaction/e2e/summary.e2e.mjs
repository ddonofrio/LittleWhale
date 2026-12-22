// The summary-compaction feature through the public API: one summary then the tail, the merge of a prior summary,
// each style's request, the acknowledgement, the span's boundaries, the summary model, the reply cap, chunking, the
// failure policies, an empty summary, the payload retry, and an agent's own options.
import assert from "node:assert/strict";
import { call, covers, fail, harness, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, isSummaryCall, long, messagesOf, recordsOf, smallAgent, summaryRequests, userTexts, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { KILO_SYSTEM, KILO_TRUNCATED_SUMMARY, UNSLOTH_ACK, UNSLOTH_SYSTEM } from "../texts.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = [...CORE, "summary-compaction", "verbatim-tail"];
const options = (summary = {}, own = {}) => contextOptions({ "compaction-strategy": { compactionStrategy: "summary" }, "summary-compaction": summary, ...own }, FEATURES);
const turns = ["first", "second", "third", "fourth", "fifth"];
/** A route that answers every summary call with one step. */
const summaryRoute = (step = say("## Goal\nKeep going.")) => ({ match: isSummaryCall, respond: step });
const compactions = (h) => recordsOf(h, "compaction-strategy");
const summaries = (h) => h.sessionEvents().filter((event) => event.type === "compaction/summary").map((event) => event.data);
/** The agents of a harness whose summaries another model writes: that model is the second agent's, never started. */
const withSummarizer = [smallAgent(), smallAgent({ id: "summarizer" })];
const allText = (request) => messagesOf(request).map(wireText).join("\n");

/** A harness of five long turns compacting by summary. */
async function fiveTurns(t, { summary = {}, own = {}, route = summaryRoute(), agent = smallAgent(), more = {} } = {}) {
  const h = await harness(t, { features: FEATURES, agents: [agent], options: options(summary, own), routes: [route], script: turns.map((word) => say(`Done ${word}.`)), ...more });
  for (const word of turns) await h.send(long(word));
  return h;
}

test("after a summary the request is node 0, one summary with the acknowledgement, then the tail", async (t) => {
  covers(t, "summary-compaction#one-summary-then-tail", "summary-compaction#unsloth-ack", "summary-compaction.summaryStyle:unsloth", "compaction-strategy.compactionStrategy:summary", "summary-compaction.summaryModel:empty", "summary-compaction.summaryChunking:none");
  const h = await fiveTurns(t);
  const last = messagesOf(agentRequests(h).at(-1));
  assert.equal(last[0].role, "system");
  assert.equal(last[1].role, "user");
  assert.ok(wireText(last[1]).startsWith("[Conversation summary]\n"));
  assert.equal(last[2].role, "assistant");
  assert.equal(wireText(last[2]), UNSLOTH_ACK);
  assert.equal(last.filter((message) => wireText(message).startsWith("[Conversation summary]")).length, 1);
  assert.ok(userTexts(agentRequests(h).at(-1)).some((text) => text.startsWith("fifth")));
  assert.ok(!last.some((message) => wireText(message).startsWith("first")));
  // With no summary model the agent's own model writes it.
  assert.equal(summaries(h)[0].model, "lead");
  assert.equal(summaryRequests(h)[0].body.model, "lead");
  assert.equal(messagesOf(summaryRequests(h)[0])[0].content.includes?.(UNSLOTH_SYSTEM.slice(0, 40)) ?? wireText(messagesOf(summaryRequests(h)[0])[0]).startsWith(UNSLOTH_SYSTEM.slice(0, 40)), true);
});

test("a second compaction leaves one summary, and its summarizer read the first summary", async (t) => {
  covers(t, "summary-compaction#merges-prior-summary");
  let count = 0;
  const route = { match: isSummaryCall, respond: () => say(`## Goal\nSUMMARY-${(count += 1)}`) };
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options(), routes: [route], script: [...turns, ...turns].map((word) => say(`Done ${word}.`)) });
  for (const word of [...turns, ...turns]) await h.send(long(word));
  const calls = summaryRequests(h);
  assert.ok(calls.length >= 2, "two summaries ran");
  assert.ok(allText(calls[1]).includes("SUMMARY-1"), "the second summary call holds the first summary");
  const last = messagesOf(agentRequests(h).at(-1));
  assert.equal(last.filter((message) => wireText(message).startsWith("[Conversation summary]")).length, 1);
});

test("in the deepseek style the summary call replays the conversation, then the directive", async (t) => {
  covers(t, "summary-compaction#deepseek-prefix", "summary-compaction.summaryStyle:deepseek");
  const h = await fiveTurns(t, { summary: { summaryStyle: "deepseek" } });
  const [request] = summaryRequests(h);
  const messages = messagesOf(request);
  assert.equal(messages[0].role, "system");
  assert.ok(messages.some((message) => message.role === "user" && wireText(message).startsWith("first")), "the conversation is replayed");
  assert.equal(messages.at(-1).role, "user");
  assert.match(wireText(messages.at(-1)), /compaction engine/);
  const landed = messagesOf(agentRequests(h).at(-1));
  assert.ok(landed.some((message) => message.role === "user" && /<summary>|summary/i.test(wireText(message))));
});

test("the kilo and unsloth styles send one rendered transcript, a long tool result cut by the style's cap", async (t) => {
  covers(t, "summary-compaction#transcript-caps", "summary-compaction.summaryStyle:kilo");
  const file = Array.from({ length: 100 }, (_, index) => `line ${String(index).padStart(3, "0")} ${"z".repeat(40)}`).join("\n");
  for (const [style, system] of [["kilo", KILO_SYSTEM], ["unsloth", UNSLOTH_SYSTEM]]) {
    const h = await harness(t, {
      features: FEATURES,
      agents: [smallAgent({ contextWindow: 4000, tools: ["read"] })],
      files: { "long.txt": file },
      options: options({ summaryStyle: style, summaryChunking: "none" }),
      routes: [summaryRoute()],
      script: [call("read", { file_path: "long.txt" }), say("Read."), say("Next.")],
    });
    await h.send("Read long.txt.");
    await h.send(long("second", 8000));
    const [request] = summaryRequests(h);
    assert.ok(request, `${style}: a summary ran`);
    const messages = messagesOf(request);
    assert.deepEqual(messages.map((message) => message.role), ["system", "user"], `${style}: one transcript`);
    assert.equal(wireText(messages[0]).slice(0, 40), system.slice(0, 40));
    const transcript = wireText(messages[1]);
    assert.ok(transcript.includes("line 000"), `${style}: the result's start`);
    assert.ok(style === "kilo" ? transcript.includes("[truncated]") && !transcript.includes("line 099") : transcript.includes("\n[...]\n") && !transcript.includes("line 050"), `${style}: the result is cut`);
  }
});

test("the summary never holds node 0, and the span never splits a tool call from its result", async (t) => {
  covers(t, "summary-compaction#span-boundaries");
  const page = "q".repeat(1600);
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ tools: ["read"] })],
    files: { "a.txt": page, "b.txt": page, "c.txt": page },
    options: options(),
    routes: [summaryRoute()],
    script: [say("Hello."), call("read", { file_path: "a.txt" }), call("read", { file_path: "b.txt" }), call("read", { file_path: "c.txt" }), say("Done.")],
  });
  await h.send(long("first", 1200));
  await h.send("Read a, b, and c.");
  assert.ok(summaryRequests(h).length > 0);
  for (const request of summaryRequests(h)) assert.ok(!allText(request).includes("You are lead."), "the system prompt is not summarized");
  for (const request of agentRequests(h)) {
    const messages = messagesOf(request);
    const calls = new Set(messages.flatMap((message) => (message.tool_calls ?? []).map((item) => item.id)));
    for (const message of messages.filter((item) => item.role === "tool")) assert.ok(calls.has(message.tool_call_id), "a result without its call");
  }
});

test("with summaryModel set the summary is written by that model and recorded with it", async (t) => {
  covers(t, "summary-compaction#summary-model", "summary-compaction.summaryModel:set");
  const route = { match: (request) => request.body.model === "summarizer", respond: say("## Goal\nBy the summarizer.") };
  const h = await fiveTurns(t, { summary: { summaryModel: "scripted/summarizer" }, route, more: { agents: withSummarizer } });
  const [summary] = summaries(h);
  assert.equal(summary.model, "summarizer");
  assert.ok(h.requests("summarizer").length > 0);
});

// The cap a summary call asks for is read from the summary's event: pi-ai lowers the request's own field to what it
// estimates the window leaves less 4096 tokens, which on these small windows is 1.
test("the summary's reply cap is the set number, the model's own limit when unlimited, and scaled to the budget when asked", async (t) => {
  covers(t, "summary-compaction.summaryMaxTokens:min", "summary-compaction.summaryMaxTokens:typical", "summary-compaction.summaryMaxTokens:max", "summary-compaction.summaryMaxTokens:unlimited", "summary-compaction.summaryScaleToBudget:on", "summary-compaction.summaryScaleToBudget:off");
  const capOf = async (summary) => summaries(await fiveTurns(t, { summary }))[0].maxTokens;
  assert.equal(await capOf({ summaryMaxTokens: 256 }), 256);
  assert.equal(await capOf({ summaryMaxTokens: 300 }), 300);
  assert.equal(await capOf({ summaryMaxTokens: null }), 400);
  assert.equal(await capOf({ summaryMaxTokens: 1000000 }), 1000000);
  // Scaled: max(1024, min(300, a quarter of the 1600-token budget)).
  assert.equal(await capOf({ summaryMaxTokens: 300, summaryScaleToBudget: true }), 1024);
});

test("mapReduce summarizes a long span in chunk calls and one merge; fold calls one after another, each carrying the summary so far", async (t) => {
  covers(t, "summary-compaction#chunking", "summary-compaction.summaryChunking:mapReduce", "summary-compaction.summaryChunking:fold");
  let count = 0;
  const route = { match: isSummaryCall, respond: () => say(`## Goal\nPART-${(count += 1)}`) };
  const eight = Array.from({ length: 8 }, (_, index) => `turn${index}`);
  const map = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options({ summaryStyle: "kilo", summaryChunking: "mapReduce" }), routes: [route], script: eight.map((word) => say(`Done ${word}.`)) });
  for (const word of eight) await map.send(long(word, 1000));
  // The first compaction: its chunk calls, then its one merge.
  const isChunk = (request) => /Summarize conversation chunk \d+ of \d+\./.test(allText(request));
  const calls = summaryRequests(map);
  const merge = calls.findIndex((request) => !isChunk(request));
  assert.ok(merge >= 2, `${merge} chunk calls before the merge`);
  assert.match(allText(calls[0]), new RegExp(`Summarize conversation chunk 1 of ${merge}\\.`));
  count = 0;
  const fold = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options({ summaryChunking: "fold" }), routes: [route], script: eight.map((word) => say(`Done ${word}.`)) });
  for (const word of eight) await fold.send(long(word, 1000));
  const folds = summaryRequests(fold);
  assert.ok(folds.length >= 2, `${folds.length} fold calls`);
  assert.ok(allText(folds[1]).includes("PART-1"), "the second call carries the first summary");
});

test("a summary cut at its cap fails the compaction (error), ends with Kilo Code's text (retryThenError), or is retried with twice the tokens and then dropped (evict)", async (t) => {
  covers(t, "summary-compaction#failure-policies", "summary-compaction.summaryFailure:error", "summary-compaction.summaryFailure:retryThenError", "summary-compaction.summaryFailure:evict");
  const cut = summaryRoute(say("## Goal\nCut", { finish: "length" }));
  const error = await fiveTurns(t, { summary: { summaryFailure: "error" }, route: cut });
  assert.ok(compactions(error).some((record) => /truncated at the token cap/.test(record.error ?? "")));
  assert.equal(summaries(error).length, 0);
  const retry = await fiveTurns(t, { summary: { summaryFailure: "retryThenError" }, route: cut });
  const failed = compactions(retry).find((record) => record.error);
  assert.equal(failed.error, KILO_TRUNCATED_SUMMARY);
  assert.equal(summaryRequests(retry).filter((request, index, all) => all.indexOf(request) === index).length >= 2, true);
  const evict = await fiveTurns(t, { summary: { summaryFailure: "evict", summaryMaxTokens: 300 }, route: cut });
  assert.ok(summaryRequests(evict).length >= 2, "the cut summary was retried");
  assert.ok(recordsOf(evict, "summary-compaction").some((record) => record.kind === "blocked" && record.reason === "cut" && record.maxTokens === 600));
  assert.ok(compactions(evict).some((record) => record.changed));
  assert.ok(!userTexts(agentRequests(evict).at(-1)).some((text) => text.startsWith("first")), "the span was dropped");
});

test("an empty summary is never landed", async (t) => {
  covers(t, "summary-compaction#empty-never-lands");
  const h = await fiveTurns(t, { route: summaryRoute(say("")) });
  assert.equal(summaries(h).length, 0);
  assert.ok(!messagesOf(agentRequests(h).at(-1)).some((message) => wireText(message).startsWith("[Conversation summary]")));
  assert.ok(compactions(h).some((record) => /no (text summary )?content/.test(record.error ?? "")));
});

test("a payload-limit error on the summary call is retried without tool results, starting with Kilo Code's notice", async (t) => {
  covers(t, "summary-compaction#payload-retry");
  let calls = 0;
  const route = { match: isSummaryCall, respond: () => ((calls += 1) === 1 ? fail(413, { message: "Request Entity Too Large" }) : say("## Goal\nAfter the retry.")) };
  const h = await fiveTurns(t, { route });
  const [, retry] = summaryRequests(h);
  assert.ok(retry, "the summary was retried");
  assert.ok(wireText(messagesOf(retry).at(-1)).startsWith("The previous compaction request exceeded the provider's 4MB payload limit."));
  assert.equal(summaries(h).length, 1);
});

test("an agent's own summary options override the harness's", async (t) => {
  covers(t, "summary-compaction.summaryStyle:per-agent", "summary-compaction.summaryModel:per-agent", "summary-compaction.summaryMaxTokens:per-agent", "summary-compaction.summaryScaleToBudget:per-agent", "summary-compaction.summaryChunking:per-agent", "summary-compaction.summaryFailure:per-agent");
  // The first call is cut: the harness's error policy would fail; the agent's retryThenError tries again.
  let calls = 0;
  const route = { match: (request) => request.body.model === "summarizer", respond: () => ((calls += 1) === 1 ? say("## Goal\nCut", { finish: "length" }) : say("## Goal\nWhole.")) };
  const h = await fiveTurns(t, {
    route,
    more: {
      agents: withSummarizer,
      agentOptions: { lead: { "summary-compaction": { summaryStyle: "kilo", summaryModel: "scripted/summarizer", summaryMaxTokens: 300, summaryScaleToBudget: true, summaryChunking: "none", summaryFailure: "retryThenError" } } },
    },
  });
  const asked = h.requests("summarizer");
  assert.equal(asked.length, 2);
  for (const request of asked) {
    assert.equal(wireText(messagesOf(request)[0]).slice(0, 40), KILO_SYSTEM.slice(0, 40));
    assert.ok(!/Summarize conversation chunk/.test(allText(request)));
  }
  const [summary] = summaries(h);
  assert.equal(summary.model, "summarizer");
  // Scaled to the budget: max(1024, min(300, 1600 / 4)).
  assert.equal(summary.maxTokens, 1024);
});

test("a summary is written with thinking off, even when the reasoning feature turns thinking on, so a thought does not use up its cap", async (t) => {
  covers(t, "summary-compaction#thinking-off");
  const features = [...FEATURES, "reasoning"];
  // A reasoning model: with thinking on it thinks past the cap and writes nothing; with it off it writes the summary.
  const thinker = {
    match: isSummaryCall,
    respond: (request) => (request.body.chat_template_kwargs?.enable_thinking === false ? say("## Goal\nKeep going.") : say("", { reasoning: "Let me think. ".repeat(400), finish: "length" })),
  };
  for (const style of ["unsloth", "kilo", "deepseek"]) {
    const own = contextOptions({ "compaction-strategy": { compactionStrategy: "summary" }, "summary-compaction": { summaryStyle: style }, reasoning: { thinkingDefault: "on" } }, features);
    const h = await harness(t, { features, agents: [smallAgent()], options: own, routes: [thinker], script: turns.map((word) => say(`Done ${word}.`)) });
    for (const word of turns) await h.send(long(word));
    const calls = summaryRequests(h);
    assert.ok(calls.length >= 1, `${style}: a summary ran`);
    for (const request of calls) assert.equal(request.body.chat_template_kwargs?.enable_thinking, false, `${style}: the summary request turns thinking off`);
    // The agent's own requests still think, as the reasoning feature asks.
    assert.equal(agentRequests(h).at(-1).body.chat_template_kwargs?.enable_thinking, true);
    assert.ok(compactions(h).some((record) => record.changed), `${style}: the summary landed`);
    assert.equal(summaries(h).length, calls.length);
  }
});

test("a model blocked under evict stays blocked when a restarted node continues the session", async (t) => {
  covers(t, "summary-compaction#blocked-survives-restart");
  const more = ["sixth", "seventh", "eighth"];
  const cut = summaryRoute(say("## Goal\nCut", { finish: "length" }));
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options({ summaryFailure: "evict", summaryMaxTokens: 300 }), routes: [cut], script: [...turns, ...more].map((word) => say(`Done ${word}.`)) });
  for (const word of turns) await h.send(long(word));
  assert.ok(recordsOf(h, "summary-compaction").some((record) => record.kind === "blocked"));
  const calls = summaryRequests(h).length;
  const evictions = compactions(h).filter((record) => record.changed).length;
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  for (const word of more) await again.send(long(word));
  assert.ok(compactions(h).filter((record) => record.changed).length > evictions, "the continued session compacted again");
  assert.equal(summaryRequests(h).length, calls, "without a summary call");
});

for (const [name, route, options_] of [["summarized", summaryRoute(), {}], ["dropped when its summary fails", summaryRoute(say("")), { summaryFailure: "evict" }]]) {
  test(`a turn in progress that fills the prompt by itself has its work ${name}, and keeps the message that opened it`, async (t) => {
    covers(t, "summary-compaction#turn-in-progress");
    const files = Object.fromEntries([..."abcdefghijklmnopqr"].map((word) => [`${word}.txt`, `${word} ${"y".repeat(400)}`]));
    const asked = "Read every text, and tell me which one is about kerbs.";
    const h = await harness(t, { features: FEATURES, agents: [smallAgent({ tools: ["read"] })], options: options(options_), routes: [route], files, script: [...Object.keys(files).map((path) => call("read", { file_path: path })), say("None.")] });
    assert.equal((await h.send(asked)).text, "None.");
    assert.ok(compactions(h).filter((record) => record.changed).length >= 2, "compacted more than once");
    for (const request of agentRequests(h)) assert.equal(allText(request).split(asked).length, 2, "the message is there, once");
    assert.ok(!allText(agentRequests(h).at(-1)).includes("a yyy"), "the first text made room");
  });
}

test("a provider away while a summary is written is waited for, and the summary lands whatever the failure policy", async (t) => {
  covers(t, "summary-compaction#one-summary-then-tail", "offline-wait#side-request-waits");
  let calls = 0;
  const h = await harness(t, {
    features: [...FEATURES, "offline-wait", "model-request-retry"],
    agents: [smallAgent()],
    options: { ...options({ summaryFailure: "evict" }), "offline-wait": { offlineWait: 5 }, "model-request-retry": { modelRetries: 0 } },
    routes: [{ match: isSummaryCall, respond: () => ((calls += 1) === 1 ? fail(503, { message: "engine is recovering; retry shortly" }) : say("## Goal\nKeep going.")) }],
    script: turns.map((word) => say(`Done ${word}.`)),
  });
  for (const word of turns) await h.send(long(word));
  const [first, second] = summaryRequests(h);
  assert.deepEqual(second.body, first.body);
  assert.ok(summaries(h).length >= 1);
  assert.ok(compactions(h).every((record) => !record.detail?.evicted), "nothing was dropped for it");
  assert.deepEqual(recordsOf(h, "summary-compaction"), [], "and the model is not blocked");
  const waits = recordsOf(h, "offline-wait");
  assert.deepEqual(waits.map((record) => record.state), ["offline", "restored"]);
  assert.match(waits[0].who, /^the summary of .*'s context$/);
});
