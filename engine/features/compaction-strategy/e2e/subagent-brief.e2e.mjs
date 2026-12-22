// What a subagent was launched to do survives the compactions of its work, through the public API on the scripted
// model: with Mini Coder's own compaction options, with each strategy, and after a continuation. The agent that
// launched it does not take a subagent's words for its own turn.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, recordsOf, smallAgent } from "./helpers.mjs";

const TEAM = ["agent-definition", "subagents", "agent-messaging"];
const BRIEF = "Goal: clean every photo of the street. Files: the four texts. Must: keep the kerbs.";
const FILES = Object.fromEntries(["a", "b", "c", "d", "e", "f"].map((name) => [`${name}.txt`, `${name} ${"y".repeat(1600)}`]));
const reads = Object.keys(FILES).map((path) => call("read", { file_path: path }));
const launch = (extra) => call("subagent", { description: "clean the street", agent: "worker", prompt: BRIEF, ...extra });

/** A lead that launches a worker whose window holds a few of the files it reads. */
function team(t, { features, options, window = 2000, script, spec = {} }) {
  return harness(t, {
    features: [...TEAM, ...features],
    agents: [{ id: "lead", tools: ["subagent"] }, smallAgent({ id: "worker", contextWindow: window, tools: ["read"] })],
    swarm: { subagents: { enabled: true, agentIds: ["worker"], parallel: 1, serial: 4, stopOthers: false } },
    options,
    files: FILES,
    script,
    ...spec,
  });
}
const workerOf = (h) => h.eventsOf("agent").find((event) => event.agentId === "worker" && event.change === "started").session;
const compactionsOf = (h) => recordsOf(h, "compaction-strategy", workerOf(h)).filter((record) => record.changed);
const holdsBrief = (request, text = BRIEF) => JSON.stringify(request.body.messages).includes(text);

test("with Mini Coder's compaction options, a subagent that compacts in the middle of its work still has its brief", async (t) => {
  covers(t, "compaction-strategy#subagent-brief");
  const { options } = JSON.parse(await readFile(new URL("../../../../harnesses/littlewhale/mini-coder/mini-coder.json", import.meta.url), "utf8"));
  const features = [...CORE, "checkpoint-reset", "rolling-drop", "summary-compaction", "verbatim-tail", "instruction-pins", "tool-result-limits", "tool-result-pruning", "tool-argument-elision", "compaction-limits-and-refusals", "continue-after-compaction"];
  const h = await team(t, {
    window: 4000,
    features,
    options: Object.fromEntries(features.map((id) => [id, options[id]])),
    script: { lead: [launch(), say("Cleaned.")], worker: [...reads, ...reads, say("All clean.")] },
  });
  assert.equal((await h.send("Clean the street.")).text, "Cleaned.");
  assert.ok(compactionsOf(h).length > 0, "the subagent's context was compacted");
  assert.equal(options["compaction-strategy"].compactionStrategy, "checkpoint");
  agentRequests(h, "worker").forEach((request, index) => assert.ok(holdsBrief(request), `request ${index + 1} holds the brief`));
});

for (const [strategy, feature] of [["checkpoint", "checkpoint-reset"], ["summary", "summary-compaction"], ["middleOut", null]]) {
  test(`a subagent's brief is the turn a ${strategy} compaction keeps`, async (t) => {
    covers(t, "compaction-strategy#subagent-brief");
    const features = [...CORE, "verbatim-tail", ...(feature ? [feature] : [])];
    const h = await team(t, {
      features,
      options: contextOptions({ "compaction-strategy": { compactionStrategy: strategy }, "compaction-triggers": { overflowRetries: 2 } }, features),
      script: { lead: [launch(), say("Cleaned.")], worker: [...reads, say("All clean.")] },
      spec: { routes: [{ match: (request) => /handover summary/.test(JSON.stringify(request.body.messages)), respond: say("Read some texts.") }] },
    });
    assert.equal((await h.send("Clean the street.")).text, "Cleaned.");
    assert.ok(compactionsOf(h).length > 0, "the subagent's context was compacted");
    agentRequests(h, "worker").forEach((request, index) => assert.ok(holdsBrief(request), `request ${index + 1} holds the brief`));
  });
}

test("a rolling drop holds a subagent's brief, though nothing else can make room", async (t) => {
  covers(t, "compaction-strategy#subagent-brief");
  const features = [...CORE, "rolling-drop"];
  const h = await team(t, {
    window: 2400,
    features,
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" } }, features),
    script: { lead: [launch(), say("Cleaned.")], worker: [...reads.slice(0, 4), say("All clean.")] },
  });
  assert.equal((await h.send("Clean the street.")).text, "Cleaned.");
  assert.ok(recordsOf(h, "compaction-strategy", workerOf(h)).length > 0, "a compaction was asked for");
  agentRequests(h, "worker").forEach((request, index) => assert.ok(holdsBrief(request), `request ${index + 1} holds the brief`));
});

test("a continued subagent keeps the prompt it was continued with, and its first brief as an earlier instruction", async (t) => {
  covers(t, "compaction-strategy#subagent-brief");
  const features = [...CORE, "checkpoint-reset"];
  const more = "Now the next street: same photos, and mind the trees.";
  const h = await team(t, {
    features,
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, features),
    script: { lead: [launch(), launch({ task_id: "worker-1", prompt: more }), say("Both.")], worker: [reads[0], say("One."), ...reads, say("Two.")] },
  });
  assert.equal((await h.send("Clean the streets.")).text, "Both.");
  assert.ok(compactionsOf(h).length > 0);
  const last = agentRequests(h, "worker").at(-1);
  assert.ok(holdsBrief(last, more), "the continuation");
  assert.ok(holdsBrief(last, "carried_forward") && holdsBrief(last), "the brief, carried forward");
});

test("a collaborator's message opens no turn of the lead: the user's message stays through a compaction", async (t) => {
  covers(t, "compaction-strategy#subagent-brief");
  const features = [...CORE, "checkpoint-reset"];
  const asked = "Clean the street of Isabel, and leave no smudge.";
  const h = await harness(t, {
    features: [...TEAM, ...features],
    agents: [smallAgent({ id: "lead", tools: ["subagent", "read"] }), { id: "worker", tools: ["send_message"] }],
    swarm: { subagents: { enabled: true, agentIds: ["worker"], parallel: 1, serial: 4, stopOthers: false } },
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, features),
    files: FILES,
    script: { lead: [launch(), ...reads, say("Cleaned.")], worker: [call("send_message", { agent: "lead", message: "Half way." }), say("Done.")] },
  });
  assert.equal((await h.send(asked)).text, "Cleaned.");
  assert.ok(recordsOf(h, "compaction-strategy").some((record) => record.changed));
  assert.ok(agentRequests(h, "lead").some((request) => holdsBrief(request, "Half way.")), "the message was read");
  const last = agentRequests(h, "lead").at(-1).body.messages.filter((message) => message.role === "user").map((message) => JSON.stringify(message.content));
  assert.ok(last.some((text) => text.includes(asked)), "the user's own message, not only a quote of it");
});
