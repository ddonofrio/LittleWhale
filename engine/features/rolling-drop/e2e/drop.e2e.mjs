// The rolling-drop feature through the public API: oldest turns dropped first, priced and bracketed, tool pairs
// kept together, the trim target and its headroom, the notice and the placeholder between touching user
// messages, nothing left to drop, and an agent's own options.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, long, messagesOf, recordsOf, smallAgent, typesOf, userTexts, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { OMITTED_TOOL_EXCHANGE } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = [...CORE, "rolling-drop"];
const options = (rolling = {}, own = {}) => contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" }, "rolling-drop": rolling, ...own }, FEATURES);
const turns = ["first", "second", "third", "fourth", "fifth"];
const drops = (h) => recordsOf(h, "compaction-strategy").filter((record) => record.strategy === "rolling");

/** A harness of five long turns under some rolling-drop options. */
async function fiveTurns(t, rolling = {}, more = {}) {
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options(rolling), script: turns.map((word) => say(`Done ${word}.`)), ...more });
  for (const word of turns) await h.send(long(word));
  return h;
}

test("over the threshold the oldest turns go first, each span priced right before it goes, and node 0 and the newest message stay", async (t) => {
  covers(t, "rolling-drop#oldest-first", "rolling-drop#priced-drop", "rolling-drop.dropNotice:off", "rolling-drop.headroomPercent:typical", "compaction-strategy.compactionStrategy:rolling");
  const h = await fiveTurns(t);
  const types = typesOf(h);
  const prune = types.indexOf("compaction/prune");
  assert.ok(prune > 0, "a compaction ran");
  assert.ok(["user/message", "developer/message"].includes(types[prune + 1]), "the span's marker follows its price");
  // A drop holds no summary, so it is not bracketed: DeepSeek Harness would not continue such a session.
  assert.ok(!types.includes("compaction/start"));
  const last = agentRequests(h).at(-1);
  assert.equal(messagesOf(last)[0].role, "system");
  const texts = userTexts(last);
  assert.ok(texts.some((text) => text.startsWith("fifth")));
  assert.ok(!texts.some((text) => text.startsWith("first")), "the oldest turn is gone");
  // With the notice off the marker holds no text: no user message speaks of dropped turns.
  assert.ok(!texts.some((text) => /earlier turns? (was|were) dropped/.test(text)));
});

test("after a drop the prompt is under the trim target, and the next request of about the same size drops nothing", async (t) => {
  covers(t, "rolling-drop#under-trim-target");
  const h = await fiveTurns(t);
  const [first] = drops(h);
  assert.ok(first.after <= first.detail.target, `after ${first.after}, target ${first.detail.target}`);
  // Threshold 1600 less 25% headroom.
  assert.equal(first.detail.target, 1200);
  const count = drops(h).length;
  await h.send("A short follow-up.");
  assert.equal(drops(h).length, count);
});

test("with no headroom a drop stops at the threshold; with the most it drops down to a tenth", async (t) => {
  covers(t, "rolling-drop.headroomPercent:min", "rolling-drop.headroomPercent:max");
  const none = await fiveTurns(t, { headroomPercent: 0 });
  assert.equal(drops(none)[0].detail.target, 1600);
  const most = await fiveTurns(t, { headroomPercent: 90 });
  assert.equal(drops(most)[0].detail.target, 160);
});

test("a tool call and its result are dropped together or kept together", async (t) => {
  covers(t, "rolling-drop#pairs-together");
  const page = "y".repeat(1200);
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ tools: ["read"] })],
    files: { "a.txt": page, "b.txt": page, "c.txt": page, "d.txt": page },
    options: options(),
    script: [call("read", { file_path: "a.txt" }), call("read", { file_path: "b.txt" }), say("Two read."), call("read", { file_path: "c.txt" }), call("read", { file_path: "d.txt" }), say("All read.")],
  });
  await h.send("Read a and b.");
  await h.send("Read c and d.");
  assert.ok(drops(h).length > 0, "a drop ran");
  for (const request of agentRequests(h)) {
    const messages = messagesOf(request);
    const calls = new Set(messages.flatMap((message) => (message.tool_calls ?? []).map((item) => item.id)));
    const results = new Set(messages.filter((message) => message.role === "tool").map((message) => message.tool_call_id));
    for (const id of results) assert.ok(calls.has(id), `a result without its call: ${id}`);
    for (const id of calls) assert.ok(results.has(id) || messages.at(-1)?.tool_calls?.some((item) => item.id === id), `a call without its result: ${id}`);
  }
});

test("with dropNotice on the marker counts the turns dropped, and the placeholder keeps it from touching the next user message", async (t) => {
  covers(t, "rolling-drop#drop-notice", "rolling-drop#placeholder-between-users", "rolling-drop.dropNotice:on");
  const h = await fiveTurns(t, { dropNotice: true });
  const last = agentRequests(h).at(-1);
  const messages = messagesOf(last);
  const marker = messages.findIndex((message) => message.role === "user" && /^\[\d+ earlier turns? (was|were) dropped to free context\.\]$/.test(wireText(message)));
  assert.ok(marker > 0, "the marker is in the request");
  assert.equal(messages[marker + 1].role, "assistant");
  assert.equal(wireText(messages[marker + 1]), OMITTED_TOOL_EXCHANGE);
  assert.equal(messages[marker + 2].role, "user");
  // The marker counts the user's turns dropped, not the runtime's reminders among them.
  const gone = turns.filter((word) => !userTexts(last).some((text) => text.startsWith(word))).length;
  assert.equal(Number(wireText(messages[marker]).match(/\d+/)[0]), gone);
});

test("with nothing left to drop and the prompt still over the budget, the compaction says nothing could be dropped", async (t) => {
  covers(t, "rolling-drop#nothing-to-drop");
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options(), script: [say("Too big.")] });
  await h.send(long("huge", 8000));
  const [record] = drops(h);
  assert.equal(record.changed, false);
  assert.equal(record.detail.nothingToDrop, true);
});

test("an agent's own rolling-drop options override the harness's", async (t) => {
  covers(t, "rolling-drop.headroomPercent:per-agent", "rolling-drop.dropNotice:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent()],
    options: options(),
    agentOptions: { lead: { "rolling-drop": { headroomPercent: 0, dropNotice: true } } },
    script: turns.map((word) => say(`Done ${word}.`)),
  });
  for (const word of turns) await h.send(long(word));
  assert.equal(drops(h)[0].detail.target, 1600);
  assert.ok(userTexts(agentRequests(h).at(-1)).some((text) => /earlier turns? (was|were) dropped/.test(text)));
});
