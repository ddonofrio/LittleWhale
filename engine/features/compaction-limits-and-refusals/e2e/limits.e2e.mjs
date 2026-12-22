// The compaction-limits-and-refusals feature through the public API: the compactions a turn may run, what a
// prompt that still does not fit does (sent with a warning, Kilo Code's error, Unsloth Studio's advice), the rescue
// of a prompt that came back under the window, and a tool call refused for lack of room to reply.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { CORE, contextOptions, long, recordsOf, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = [...CORE, "rolling-drop", "compaction-limits-and-refusals"];
const options = (limits = {}, own = {}) => contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" }, "compaction-limits-and-refusals": limits, ...own }, FEATURES);
const records = (h) => recordsOf(h, "compaction-limits-and-refusals");
const compactions = (h) => recordsOf(h, "compaction-strategy");

/** A turn of eight reads, each result about 550 tokens in a 2000-token window: several steps need a compaction. */
async function readLoop(t, limits = {}, more = {}) {
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`f${index}.txt`, "r".repeat(2000)]));
  const script = [...Object.keys(files).map((file) => call("read", { file_path: file })), say("Read them all.")];
  const h = await harness(t, { features: FEATURES, agents: [smallAgent({ tools: ["read"] })], files, options: options(limits), script, ...more });
  await h.send("Read the eight files.");
  return h;
}

test("a turn runs at most compactionAttempts compactions", async (t) => {
  covers(t, "compaction-limits-and-refusals#attempts-cap", "compaction-limits-and-refusals.compactionAttempts:min", "compaction-limits-and-refusals.compactionAttempts:typical", "compaction-limits-and-refusals.compactionAttempts:max");
  const one = await readLoop(t, { compactionAttempts: 1 });
  assert.equal(compactions(one).length, 1);
  const three = await readLoop(t, { compactionAttempts: 3 });
  assert.equal(compactions(three).length, 3);
  const ten = await readLoop(t, { compactionAttempts: 10 });
  assert.ok(compactions(ten).length > 3, `${compactions(ten).length} compactions`);
});

test("with no limit a turn compacts whenever it needs to, and a prompt no compaction makes smaller is still decided at once", async (t) => {
  covers(t, "compaction-limits-and-refusals.compactionAttempts:unlimited", "compaction-limits-and-refusals#no-attempts-cap");
  const files = Object.fromEntries(Array.from({ length: 24 }, (_, index) => [`f${index}.txt`, "r".repeat(2000)]));
  const script = [...Object.keys(files).map((file) => call("read", { file_path: file })), say("Read them all.")];
  // The checkpoint strategy, which also drops the older tool exchanges of the turn in progress.
  const checkpoint = { "compaction-strategy": { compactionStrategy: "checkpoint" } };
  const features = [...FEATURES, "checkpoint-reset"];
  const h = await harness(t, { features, agents: [smallAgent({ tools: ["read"] })], files, options: contextOptions({ ...checkpoint, "compaction-limits-and-refusals": { compactionAttempts: null, whenContextCannotFit: "refuseWithAdvice" } }, features), script });
  assert.equal((await h.send("Read the files.")).text, "Read them all.");
  assert.ok(compactions(h).length > 10, `${compactions(h).length} compactions in one turn`);
  const huge = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options({ whenContextCannotFit: "stopWithError", compactionAttempts: null }), script: [say("Never.")] });
  assert.match((await huge.send(long("huge", 8000))).text, /Compaction exhausted: context still exceeds model limits after \d+ attempts?\./);
});

test("refuseWithAdvice ends the turn with Unsloth Studio's advice naming the message just sent", async (t) => {
  covers(t, "compaction-limits-and-refusals#refuse-with-advice", "compaction-limits-and-refusals.whenContextCannotFit:refuseWithAdvice");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options({ whenContextCannotFit: "refuseWithAdvice" }), script: [say("Never.")] });
  const answer = await h.send(long("huge", 8000));
  assert.equal(answer.error, true);
  assert.match(answer.text, /Message too long: \d+ tokens exceeds the 2000-token context window\. The message just sent does not fit on its own, so shortening the conversation will not help\. Increase the Context Length in Model settings, or send it in smaller pieces\./);
  assert.equal(h.requests().length, 0, "nothing was sent");
  assert.ok(records(h).some((record) => record.kind === "refused"));
});

test("stopWithError ends the turn with Kilo Code's 'Compaction exhausted' error", async (t) => {
  covers(t, "compaction-limits-and-refusals#stop-with-error", "compaction-limits-and-refusals.whenContextCannotFit:stopWithError");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options({ whenContextCannotFit: "stopWithError", compactionAttempts: 3 }), script: [say("Never.")] });
  const answer = await h.send(long("huge", 8000));
  assert.equal(answer.error, true);
  assert.match(answer.text, /Compaction exhausted: context still exceeds model limits after 3 attempts\. Start a new session to continue\./);
});

test("sendAnyway sends the request and records a warning", async (t) => {
  covers(t, "compaction-limits-and-refusals#send-anyway", "compaction-limits-and-refusals.whenContextCannotFit:sendAnyway");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent({ contextWindow: 3000 })], options: options({ whenContextCannotFit: "sendAnyway" }), script: [say("Sent.")] });
  const answer = await h.send(long("big", 11000));
  assert.equal(h.requests().length, 1, "the request was sent");
  assert.ok(answer.text === "Sent." || answer.error, answer.text);
  assert.ok(records(h).some((record) => record.kind === "sent-anyway"));
  assert.ok(h.eventsOf("notice").some((event) => event.feature === "compaction-limits-and-refusals" && /sent anyway/.test(event.text)));
});

test("a prompt that was over the whole window and, compacted, leaves the reply its floor is sent, not refused", async (t) => {
  covers(t, "compaction-limits-and-refusals#rescue");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options({ whenContextCannotFit: "refuseWithAdvice" }), script: [say("One."), say("Two."), say("Rescued.")] });
  await h.send(long("first"));
  await h.send(long("second"));
  const answer = await h.send(long("third", 6600));
  assert.equal(answer.error, false, answer.text);
  const rescue = records(h).find((record) => record.kind === "rescued");
  assert.ok(rescue, "the rescue is recorded");
  assert.ok(rescue.initial >= 2000 && rescue.after > 1600 && rescue.after + 125 <= 2000);
});

test("a tool call that would leave the reply too little room does not run, and its result says nothing was written", async (t) => {
  covers(t, "compaction-limits-and-refusals#tool-refused", "compaction-limits-and-refusals.refuseToolCallsWithoutRoom:on", "compaction-limits-and-refusals.refuseToolCallsWithoutRoom:off");
  const run = async (refuse) => {
    const h = await harness(t, {
      features: FEATURES,
      agents: [smallAgent({ tools: ["write"] })],
      options: options({ refuseToolCallsWithoutRoom: refuse, whenContextCannotFit: "sendAnyway" }, { "compaction-triggers": { autoCompact: false } }),
      script: [call("write", { file_path: "out.txt", content: "Written." }), say("Done.")],
    });
    await h.send(long("full", 6900));
    return h;
  };
  const refused = await run(true);
  const [, after] = refused.requests();
  assert.match(toolResults(after).at(-1).text, /Not enough context left to run write: the next request would be about \d+ tokens of a 2000-token window, leaving no room to reply\. Nothing was written\. Increase the Context Length in Model settings, or ask for a smaller file, then try again\./);
  assert.deepEqual(await refused.files(), {});
  const ran = await run(false);
  assert.deepEqual(await ran.files(), { "out.txt": "Written." });
});

test("an agent's own limits override the harness's", async (t) => {
  covers(t, "compaction-limits-and-refusals.compactionAttempts:per-agent", "compaction-limits-and-refusals.whenContextCannotFit:per-agent", "compaction-limits-and-refusals.refuseToolCallsWithoutRoom:per-agent");
  const one = await readLoop(t, { compactionAttempts: 10 }, { agentOptions: { lead: { "compaction-limits-and-refusals": { compactionAttempts: 1 } } } });
  assert.equal(compactions(one).length, 1);
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent()],
    options: options({ whenContextCannotFit: "sendAnyway" }),
    agentOptions: { lead: { "compaction-limits-and-refusals": { whenContextCannotFit: "stopWithError" } } },
    script: [say("Never.")],
  });
  assert.match((await h.send(long("huge", 8000))).text, /Compaction exhausted/);
  const tool = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ tools: ["write"] })],
    options: options({ refuseToolCallsWithoutRoom: false, whenContextCannotFit: "sendAnyway" }, { "compaction-triggers": { autoCompact: false } }),
    agentOptions: { lead: { "compaction-limits-and-refusals": { refuseToolCallsWithoutRoom: true } } },
    script: [call("write", { file_path: "out.txt", content: "Written." }), say("Done.")],
  });
  await tool.send(long("full", 6900));
  assert.deepEqual(await tool.files(), {});
});
