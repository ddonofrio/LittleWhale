// The output-cut-recovery feature with the compaction features, through the public API on the scripted model: a reply
// the window cut, inside a tool call, an answer, or a thought, is asked for again after a compaction, in the same step
// and turn; one a cap cut is not; and a compaction that makes no room ends the matter.
import assert from "node:assert/strict";
import { call, callRaw, covers, fail, harness, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, long, recordsOf, smallAgent, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { ACT_NOW_TEXT, CONTINUE_TEXT, CUT_CALL_PROGRESS, CUT_CALL_TEXT, OUTPUT_LENGTH_WARNING } from "../rules.mjs";

const FEATURES = [...CORE, "rolling-drop", "compaction-limits-and-refusals", "output-cut-recovery", "tool-call-repair"];

/** Usage that fills the 2000-token window of `smallAgent`. */
const FULL = { prompt_tokens: 1200, completion_tokens: 800 };
const cutBy = (usage = FULL) => ({ finish: "length", usage });

/** A lead with a 2000-token window whose harness compacts, with two turns behind it and its context under the threshold. */
async function open(t, { script, options = {}, strategy = "rolling", features = FEATURES, before = ["first", "second"], maxOutput = 400 }) {
  const h = await harness(t, {
    features: strategy === "checkpoint" ? [...features, "checkpoint-reset"] : features,
    agents: [smallAgent({ tools: ["write", "read"], maxOutput })],
    options: contextOptions({
      "compaction-strategy": { compactionStrategy: strategy },
      ...options,
      "output-cut-recovery": { lengthContinuations: null, answerContinuation: "message", ...options["output-cut-recovery"] },
    }, features),
    script: [...before.map((word) => say(`Done ${word}.`)), ...script],
  });
  for (const word of before) await h.send(long(word, 1200));
  return h;
}
const compactions = (h) => recordsOf(h, "compaction-strategy").filter((record) => record.reason === "cut-reply");
const cuts = (h) => recordsOf(h, "output-cut-recovery").map((record) => [record.kind, record.what ?? record.why]);
const ending = (h) => h.sessionEvents().findLast((event) => event.type === "turn/end").data.reason.kind;
const wire = (request) => JSON.stringify(request.body.messages);

for (const strategy of ["rolling", "checkpoint"]) {
  test(`a tool call the window cuts is written again after a compaction, and the turn completes (${strategy})`, async (t) => {
    covers(t, "output-cut-recovery#window-cut-call");
    const h = await open(t, {
      strategy,
      script: [
        callRaw("write", `{"file_path": "game.js", "content": "${"half ".repeat(200)}`, { text: "Writing the game.", ...cutBy() }),
        call("write", { file_path: "game.js", content: "part one\n" }),
        say("Written."),
      ],
    });
    const answer = await h.send("Write the game.");
    assert.deepEqual([answer.reason, answer.error, answer.text], ["completed", false, "Written."]);
    assert.equal(ending(h), "completed");
    assert.equal((await h.files())["game.js"], "part one\n");
    assert.equal(compactions(h).length, 1);
    assert.deepEqual(cuts(h), [["continued", "call"]]);
    const again = agentRequests(h).at(-2);
    assert.deepEqual(again.body.messages.slice(-2).map((message) => [message.role, wireText(message)]), [["assistant", "Writing the game."], ["user", CUT_CALL_TEXT]]);
    assert.ok(wire(again).includes("Write the game."), "the user's message stays");
    assert.ok(!wire(again).includes("half half"), "the cut call is not in the context");
    assert.ok(!wire(again).includes("first xxx"), "the oldest turn made room");
    // The step's reply keeps the text written before the cut, and holds one call: the one that ran.
    const reply = h.sessionEvents().filter((event) => event.type === "assistant/message").at(-2).data.message.content;
    assert.deepEqual(reply.map((block) => [block.type, block.text ?? block.name]), [["text", "Writing the game."], ["tool-call", "write"]]);
    assert.ok(!wire(agentRequests(h).at(-1)).includes(CUT_CALL_TEXT), "what the model was told served that request only");
  });
}

test("a cut call with no text before it leaves an assistant message in its place, and the tools offered stay the same", async (t) => {
  covers(t, "output-cut-recovery#window-cut-call");
  const h = await open(t, { script: [callRaw("write", '{"file_path": "a.txt", "content": "ha', cutBy()), call("write", { file_path: "a.txt", content: "half" }), say("Done.")] });
  assert.equal((await h.send("Write a.txt.")).reason, "completed");
  const [cut, again] = agentRequests(h).slice(-3);
  assert.deepEqual(again.body.messages.slice(-2).map(wireText), [CUT_CALL_PROGRESS, CUT_CALL_TEXT]);
  assert.deepEqual(again.body.tools, cut.body.tools);
});

test("an answer the window cuts goes on after a compaction, and the turn's answer is the whole of it", async (t) => {
  covers(t, "output-cut-recovery#window-cut-answer");
  const h = await open(t, { script: [say("The answer is fo", cutBy()), say("ur, and ", cutBy({ prompt_tokens: 900, completion_tokens: 200 })), say("no more.")], options: { "output-cut-recovery": { answerContinuation: "message" } } });
  const answer = await h.send("What is two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "The answer is four, and no more."]);
  assert.equal(compactions(h).length, 1, "the second cut was not the window's");
  const [again, last] = agentRequests(h).slice(-2);
  assert.deepEqual(again.body.messages.slice(-2).map(wireText), ["The answer is fo", CONTINUE_TEXT]);
  assert.deepEqual(last.body.messages.slice(-2).map(wireText), ["The answer is four, and ", CONTINUE_TEXT]);
});

test("under prefill, an answer the window cuts goes on from its last character after a compaction", async (t) => {
  covers(t, "output-cut-recovery#window-cut-answer");
  const h = await open(t, { script: [say("The answer is fo", cutBy()), say("ur.")], options: { "output-cut-recovery": { answerContinuation: "prefill" } } });
  assert.equal((await h.send("What is two plus two?")).text, "The answer is four.");
  const body = agentRequests(h).at(-1).body;
  assert.deepEqual([body.messages.at(-1).role, wireText(body.messages.at(-1)), body.continue_final_message], ["assistant", "The answer is fo", true]);
});

test("a thought the window cuts is retried after a compaction, with thinking off", async (t) => {
  covers(t, "output-cut-recovery#window-cut-thought");
  const h = await open(t, { script: [say("", { reasoning: "Mulling it over.", ...cutBy() }), say("Four.")] });
  const answer = await h.send("What is two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Four."]);
  assert.equal(compactions(h).length, 1);
  const body = agentRequests(h).at(-1).body;
  assert.equal(body.chat_template_kwargs?.enable_thinking, false);
  assert.deepEqual(body.messages.slice(-2).map(wireText), ["Where I had got to:\nMulling it over.", ACT_NOW_TEXT]);
});

test("with no limit, a call cut again when compacting leaves the prompt no smaller ends the turn max-tokens", async (t) => {
  covers(t, "output-cut-recovery#window-cut-stops");
  const cut = callRaw("write", '{"file_path": "a.txt", "content": "ha', cutBy());
  const h = await open(t, { script: [cut, cut, cut, cut] });
  assert.equal((await h.send("Write a.txt.")).reason, "max-tokens");
  assert.deepEqual(cuts(h), [["continued", "call"], ["left-cut", "no-room"]]);
  assert.equal(agentRequests(h).length, 4, "two turns before, the cut request, and one more");
  assert.ok(h.eventsOf("notice").some((event) => event.text === OUTPUT_LENGTH_WARNING));
});

test("a prompt that compacting cannot bring under the budget ends the turn as whenContextCannotFit says", async (t) => {
  covers(t, "output-cut-recovery#window-cut-stops");
  const h = await open(t, {
    before: [],
    options: { "compaction-triggers": { thresholdPercent: 100 }, "compaction-limits-and-refusals": { whenContextCannotFit: "stopWithError" } },
    script: [callRaw("write", '{"file_path": "a.txt", "content": "ha', cutBy({ prompt_tokens: 1700, completion_tokens: 300 }))],
  });
  const answer = await h.send(long("only", 5600));
  assert.equal(answer.error, true);
  assert.match(answer.text, /Compaction exhausted/);
  assert.equal(agentRequests(h).length, 1);
});

test("continuations bound a window's cuts too, and none are made with automatic compaction off", async (t) => {
  covers(t, "output-cut-recovery#window-cut-stops", "output-cut-recovery.lengthContinuations:min");
  const cut = callRaw("write", '{"file_path": "a.txt", "content": "ha', cutBy());
  for (const options of [{ "output-cut-recovery": { lengthContinuations: 0 } }, { "compaction-triggers": { autoCompact: false } }]) {
    const h = await open(t, { options, script: [cut] });
    assert.equal((await h.send("Write a.txt.")).reason, "max-tokens");
    assert.equal(compactions(h).length, 0);
    assert.equal(agentRequests(h).length, 3);
  }
});

test("a reply its own cap cuts is not compacted for; one capped at the room the prompt left is", async (t) => {
  covers(t, "output-cut-recovery#cap-cut-not-compacted");
  const cut = (usage) => callRaw("write", '{"file_path": "a.txt", "content": "ha', cutBy(usage));
  const capped = await open(t, { features: [...FEATURES, "output-token-cap"], options: { "output-token-cap": { maxOutputTokens: 256 } }, script: [cut({ prompt_tokens: 700, completion_tokens: 256 })] });
  assert.equal((await capped.send("Write a.txt.")).reason, "max-tokens");
  assert.equal(compactions(capped).length, 0);
  // The room is an estimate, so a reply capped at it may stop a little before the window is full.
  const roomed = await open(t, {
    maxOutput: 100000,
    features: [...FEATURES, "output-token-cap"],
    options: { "output-token-cap": { maxOutputTokens: 100000 } },
    script: [(request) => cut({ prompt_tokens: 700, completion_tokens: request.body.max_tokens ?? request.body.max_completion_tokens }), call("write", { file_path: "a.txt", content: "half" }), say("Done.")],
  });
  assert.equal((await roomed.send("Write a.txt.")).reason, "completed");
  assert.equal(compactions(roomed).length, 1);
});

test("a provider away when the step is asked for again after a compaction changes nothing of what is asked", async (t) => {
  covers(t, "output-cut-recovery#window-cut-answer");
  const h = await open(t, {
    features: [...FEATURES, "offline-wait", "model-request-retry"],
    script: [say("The answer is fo", cutBy()), fail(503, { message: "engine is recovering; retry shortly" }), say("ur.")],
    options: { "offline-wait": { offlineWait: 5 }, "model-request-retry": { modelRetries: 0, retryAfterOutput: true } },
  });
  assert.equal((await h.send("What is two plus two?")).text, "The answer is four.");
  const [first, second] = agentRequests(h).slice(-2);
  assert.deepEqual(second.body.messages, first.body.messages);
  assert.equal(compactions(h).length, 1);
});
