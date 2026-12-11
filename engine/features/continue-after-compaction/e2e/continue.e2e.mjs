// The continue-after-compaction feature through the public API: after an automatic compaction mid tool loop that
// leaves the conversation ending with the summary, the next request ends with Kilo Code's continue message, a
// harness notice in the log; off, at a new turn, or after an overflow's re-send, there is none.
import assert from "node:assert/strict";
import { call, covers, harness, overflow, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, isSummaryCall, long, messagesOf, recordsOf, smallAgent, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { CONTINUE_TEXT } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = [...CORE, "summary-compaction", "verbatim-tail", "continue-after-compaction"];
const options = (on, own = {}) =>
  contextOptions({ "compaction-strategy": { compactionStrategy: "summary" }, "verbatim-tail": { tailTurns: 0 }, "summary-compaction": { summaryChunking: "fold" }, "continue-after-compaction": { continueAfterCompaction: on }, ...own }, FEATURES);
const route = { match: isSummaryCall, respond: say("## Goal\nRead the files.") };
// The runtime sends touching user messages as one, so its context reminder may come before the message's text.
const endsWithContinue = (request) => messagesOf(request).at(-1).role === "user" && wireText(messagesOf(request).at(-1)).endsWith(CONTINUE_TEXT);

/** A turn of five reads in a 2000-token window: a compaction runs between two of its steps. */
async function readLoop(t, on, more = {}) {
  const files = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`f${index}.txt`, "r".repeat(2000)]));
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ tools: ["read"] })],
    files,
    options: options(on),
    routes: [route],
    script: [...Object.keys(files).map((file) => call("read", { file_path: file })), say("Read them all.")],
    ...more,
  });
  await h.send("Read the five files.");
  return h;
}

test("after a compaction mid tool loop that ends the conversation with the summary, the next request ends with the continue message", async (t) => {
  covers(t, "continue-after-compaction#continue-message", "continue-after-compaction#harness-sourced", "continue-after-compaction.continueAfterCompaction:on");
  const h = await readLoop(t, true);
  assert.ok(recordsOf(h, "compaction-strategy").some((record) => record.changed && record.reason === "pressure"));
  const after = agentRequests(h).find(endsWithContinue);
  assert.ok(after, "a request ends with the continue message");
  assert.ok(messagesOf(after).some((message) => wireText(message).startsWith("[Conversation summary]")));
  const logged = h.sessionEvents().filter((event) => event.type === "user/message" && event.data.content?.[0]?.text === CONTINUE_TEXT);
  assert.equal(logged.length, 1);
  assert.deepEqual(logged[0].data.source, { kind: "littlewhale-continue-after-compaction", form: "notice", summary: "Continue after compaction" });
});

test("off, at a new turn, or after an overflow's re-send, no continue message is added", async (t) => {
  covers(t, "continue-after-compaction#no-continue", "continue-after-compaction.continueAfterCompaction:off");
  const off = await readLoop(t, false);
  assert.ok(recordsOf(off, "compaction-strategy").some((record) => record.changed));
  assert.ok(!agentRequests(off).some(endsWithContinue));
  const turns = ["first", "second", "third", "fourth", "fifth"];
  const newTurn = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options(true), routes: [route], script: turns.map((word) => say(`Done ${word}.`)) });
  for (const word of turns) await newTurn.send(long(word));
  assert.ok(recordsOf(newTurn, "compaction-strategy").some((record) => record.changed));
  assert.ok(!agentRequests(newTurn).some(endsWithContinue));
  const resent = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 4000 })], options: options(true), routes: [route], script: [say("One."), say("Two."), overflow(), say("Three.")] });
  for (const word of turns.slice(0, 3)) await resent.send(long(word, 1200));
  assert.ok(recordsOf(resent, "compaction-strategy").some((record) => record.reason === "overflow" && record.changed));
  assert.ok(!agentRequests(resent).some(endsWithContinue));
});

test("an agent's own continueAfterCompaction overrides the harness's", async (t) => {
  covers(t, "continue-after-compaction.continueAfterCompaction:per-agent");
  const h = await readLoop(t, false, { agentOptions: { lead: { "continue-after-compaction": { continueAfterCompaction: true } } } });
  assert.ok(agentRequests(h).some(endsWithContinue));
});
