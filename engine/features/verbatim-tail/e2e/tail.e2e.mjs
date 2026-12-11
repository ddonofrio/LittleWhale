// The verbatim-tail feature through the public API: what a summary keeps word for word after it. The tail's
// target (a share of the budget, clamped, kept under the threshold), its user turns, where it may start, and the
// summary with no tail when the tail would leave nothing to summarize.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, isSummaryCall, long, messagesOf, recordsOf, smallAgent, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { UNSLOTH_ACK } from "../../summary-compaction/texts.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = [...CORE, "summary-compaction", "verbatim-tail"];
const options = (tail = {}) => contextOptions({ "compaction-strategy": { compactionStrategy: "summary" }, "verbatim-tail": tail }, FEATURES);
const route = { match: isSummaryCall, respond: say("## Goal\nKeep going.") };
const turns = ["first", "second", "third", "fourth", "fifth"];
const summaries = (h) => recordsOf(h, "compaction-strategy").filter((record) => record.strategy === "summary" && record.changed);
/** The messages after the summary and its acknowledgement in the request after the first compaction. */
const tailOf = (h) => {
  const messages = messagesOf(agentRequests(h).find((request) => messagesOf(request).some((message) => wireText(message).startsWith("[Conversation summary]"))));
  const at = messages.findIndex((message) => wireText(message) === UNSLOTH_ACK);
  return messages.slice(at + 1);
};
/** The user turns among messages: user messages that start with a word of the test. */
const userTurns = (messages) => messages.filter((message) => message.role === "user" && /^(first|second|third|fourth|fifth|Read|Short)/.test(wireText(message)));

/** Five long turns compacting by summary under some tail options. */
async function fiveTurns(t, tail = {}, more = {}) {
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options(tail), routes: [route], script: turns.map((word) => say(`Done ${word}.`)), ...more });
  for (const word of turns) await h.send(long(word));
  return h;
}

test("the first message after the summary opens the tail, which holds what fits of the retain target", async (t) => {
  covers(t, "verbatim-tail#tail-after-summary", "verbatim-tail.retainPercent:typical", "verbatim-tail.tailCut:turnStart", "verbatim-tail.retainMinTokens:min", "verbatim-tail.retainMaxTokens:unlimited", "verbatim-tail.tailTurns:unlimited");
  const h = await fiveTurns(t, { retainPercent: 50 });
  const [record] = summaries(h);
  // Half of the 1600-token budget.
  assert.equal(record.detail.tailTarget, 800);
  assert.equal(record.detail.tailZero, false);
  const tail = tailOf(h);
  assert.equal(tail[0].role, "user");
  assert.ok(/^(third|fourth)/.test(wireText(tail[0])), "an earlier turn is kept word for word");
});

test("the target is the budget's share clamped between retainMinTokens and retainMaxTokens", async (t) => {
  covers(t, "verbatim-tail#retain-clamp", "verbatim-tail.retainMinTokens:typical", "verbatim-tail.retainMaxTokens:typical", "verbatim-tail.retainMaxTokens:min", "verbatim-tail.retainPercent:min");
  const target = async (tail) => summaries(await fiveTurns(t, tail))[0].detail.tailTarget;
  assert.equal(await target({ retainPercent: 25, retainMinTokens: 1000 }), 1000);
  assert.equal(await target({ retainPercent: 25, retainMaxTokens: 100 }), 100);
  assert.equal(await target({ retainPercent: 25, retainMaxTokens: 0 }), 0);
  assert.equal(await target({ retainPercent: 0 }), 0);
});

test("a retain share at or above the threshold is taken as one point below it", async (t) => {
  covers(t, "verbatim-tail#retain-below-threshold", "verbatim-tail.retainPercent:max", "verbatim-tail.retainMaxTokens:max");
  const h = await fiveTurns(t, { retainPercent: 90, retainMaxTokens: 1000000 });
  // The threshold is 80%: 79% of 1600.
  assert.equal(summaries(h)[0].detail.tailTarget, 1264);
});

test("when the tail would leave nothing to summarize, the summary keeps no tail but the current message", async (t) => {
  covers(t, "verbatim-tail#nothing-to-summarize", "verbatim-tail.retainMinTokens:max");
  const h = await fiveTurns(t, { retainMinTokens: 1000000 });
  const [record] = summaries(h);
  assert.equal(record.detail.tailZero, true);
  const tail = tailOf(h);
  assert.equal(userTurns(tail).length, 1, "only the current message");
});

test("with tailTurns the tail holds at most that many user turns", async (t) => {
  covers(t, "verbatim-tail#tail-turns", "verbatim-tail.tailTurns:typical", "verbatim-tail.tailTurns:min", "verbatim-tail.tailTurns:max");
  for (const [limit, most] of [[2, 2], [0, 1], [100, 4]]) {
    const h = await fiveTurns(t, { retainPercent: 79, tailTurns: limit });
    const kept = userTurns(tailOf(h)).length;
    assert.ok(kept <= most && kept >= 1, `tailTurns ${limit}: ${kept} user turns`);
    if (limit === 2) assert.equal(kept, 2);
  }
});

/** Turn 1 reads a file (call, result, answer), turn 2 is short, turn 3 is long: the compaction runs before turn 3. */
async function splitScenario(t, tail, more = {}) {
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ tools: ["read"] })],
    files: { "a.txt": "r".repeat(2000) },
    options: options({ retainPercent: 75, ...tail }),
    routes: [route],
    script: [call("read", { file_path: "a.txt" }), say("Read a."), say("Short done."), say("Long done.")],
    ...more,
  });
  await h.send("Read a.txt.");
  await h.send("Short question.");
  await h.send(long("Long", 4000));
  return h;
}

test("turnStart opens the tail at a user message; splitTurn and anyMessage may open it inside the older turn, never between a call and its result", async (t) => {
  covers(t, "verbatim-tail#tail-cuts", "verbatim-tail.tailCut:splitTurn", "verbatim-tail.tailCut:anyMessage");
  const turnStart = tailOf(await splitScenario(t, { tailCut: "turnStart" }));
  assert.equal(turnStart[0].role, "user");
  for (const cut of ["splitTurn", "anyMessage"]) {
    const tail = tailOf(await splitScenario(t, { tailCut: cut }));
    assert.equal(tail[0].role, "assistant", `${cut} opens the tail inside the older turn`);
    assert.equal(wireText(tail[0]), "Read a.");
    const calls = new Set(tail.flatMap((message) => (message.tool_calls ?? []).map((item) => item.id)));
    for (const message of tail.filter((item) => item.role === "tool")) assert.ok(calls.has(message.tool_call_id), `${cut}: a result without its call`);
  }
});

test("an agent's own tail options override the harness's", async (t) => {
  covers(t, "verbatim-tail.retainPercent:per-agent", "verbatim-tail.retainMinTokens:per-agent", "verbatim-tail.retainMaxTokens:per-agent", "verbatim-tail.tailTurns:per-agent", "verbatim-tail.tailCut:per-agent");
  const clamp = await fiveTurns(t, {}, { agentOptions: { lead: { "verbatim-tail": { retainPercent: 50, retainMinTokens: 900, retainMaxTokens: 1000 } } } });
  assert.equal(summaries(clamp)[0].detail.tailTarget, 900);
  const capped = await fiveTurns(t, {}, { agentOptions: { lead: { "verbatim-tail": { retainPercent: 79, retainMaxTokens: 100 } } } });
  assert.equal(summaries(capped)[0].detail.tailTarget, 100);
  const two = await fiveTurns(t, { retainPercent: 79 }, { agentOptions: { lead: { "verbatim-tail": { tailTurns: 2 } } } });
  assert.equal(userTurns(tailOf(two)).length, 2);
  const split = tailOf(await splitScenario(t, { tailCut: "turnStart" }, { agentOptions: { lead: { "verbatim-tail": { tailCut: "splitTurn" } } } }));
  assert.equal(split[0].role, "assistant");
});
