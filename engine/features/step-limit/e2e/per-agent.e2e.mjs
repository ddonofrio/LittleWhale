// The step-limit feature's limit per agent through the public API: two agents of one swarm, a lead and the subagent
// it launches, each stopping at its own limit; an agent without its own value taking the harness's; and an agent
// with no limit of its own under a harness that has one.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { BUDGET_EXHAUSTED_NUDGE } from "../rule.mjs";

/** Files the agents read, one per call, so no two calls are the same. */
const FILES = { "a.txt": "alpha", "b.txt": "bravo", "c.txt": "charlie", "d.txt": "delta" };

/** A read of one of FILES. */
const read = (name) => call("read", { file_path: name });

/** Counted in tool rounds, under the final pass, so the request after the budget carries `tool_choice: none`. */
const FINAL_PASS = { stepCounting: "tool-rounds", stepLimitAction: "final-pass" };

/** Each request's `tool_choice`, or null when it has none. */
const choices = (requests) => requests.map((request) => request.body.tool_choice ?? null);

/** The final-pass records of a session. */
const finalPasses = (h, session) => h.sessionEvents(session).filter((event) => event.type === "plugin:littlewhale/step-limit" && event.data.kind === "final-pass");

test("a lead and the subagent it launches each stop at their own limit", async (t) => {
  covers(t, "step-limit.maxSteps:per-agent", "step-limit#own-limit-per-agent");
  const h = await harness(t, {
    // The subagent is launched through the agents family's tool, whose services these features provide.
    features: ["step-limit", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent", "read"] }, { id: "coder", tools: ["read"] }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    files: FILES,
    options: { "step-limit": { maxSteps: 5, ...FINAL_PASS } },
    agentOptions: { lead: { "step-limit": { maxSteps: 2 } }, coder: { "step-limit": { maxSteps: 1 } } },
    script: {
      lead: [call("subagent", { description: "read a", prompt: "Read a.txt.", agent: "coder" }), read("b.txt"), say("Lead done.")],
      coder: [read("a.txt"), say("Coder done.")],
    },
  });
  const answer = await h.send("Read the files.");
  assert.equal(answer.text, "Lead done.");
  // The coder: one counted step, then the final pass.
  const coder = h.requests("coder");
  assert.deepEqual(choices(coder), [null, "none"]);
  assert.ok(toolResults(coder[1]).at(-1).text.endsWith(BUDGET_EXHAUSTED_NUDGE));
  // The lead: the launch and the read are two counted steps, then the final pass; the coder's steps are not its own.
  const lead = h.requests("lead");
  assert.deepEqual(choices(lead), [null, null, "none"]);
  assert.ok(toolResults(lead[2]).at(-1).text.endsWith(BUDGET_EXHAUSTED_NUDGE));
  assert.deepEqual(finalPasses(h).map((event) => [event.data.counted, event.data.maxSteps]), [[2, 2]]);
  const started = h.eventsOf("agent").find((event) => event.agentId === "coder" && event.change === "started");
  assert.deepEqual(finalPasses(h, started.session).map((event) => [event.data.counted, event.data.maxSteps]), [[1, 1]]);
});

test("an agent without its own limit takes the harness's", async (t) => {
  covers(t, "step-limit#own-limit-per-agent");
  const h = await harness(t, {
    features: ["step-limit"],
    agents: [{ tools: ["read"] }, { id: "coder", tools: ["read"] }],
    files: FILES,
    options: { "step-limit": { maxSteps: 1, ...FINAL_PASS } },
    agentOptions: { coder: { "step-limit": { maxSteps: 3 } } },
    script: [read("a.txt"), say("Alpha.")],
  });
  const answer = await h.send("Read a.txt.");
  assert.equal(answer.text, "Alpha.");
  const requests = h.requests();
  assert.deepEqual(choices(requests), [null, "none"]);
  assert.deepEqual(toolNames(requests[1]), ["read"]);
  assert.deepEqual(finalPasses(h).map((event) => event.data.maxSteps), [1]);
});

test("an agent whose own value is no limit never meets a final pass under a harness that has one", async (t) => {
  covers(t, "step-limit.maxSteps:per-agent", "step-limit.maxSteps:unlimited");
  const h = await harness(t, {
    features: ["step-limit"],
    agents: [{ tools: ["read"] }],
    files: FILES,
    options: { "step-limit": { maxSteps: 1, ...FINAL_PASS } },
    agentOptions: { lead: { "step-limit": { maxSteps: null } } },
    script: [read("a.txt"), read("b.txt"), read("c.txt"), read("d.txt"), say("Done.")],
  });
  const answer = await h.send("Read the files.");
  assert.equal(answer.text, "Done.");
  const requests = h.requests();
  assert.equal(requests.length, 5);
  assert.deepEqual(choices(requests), [null, null, null, null, null]);
  assert.equal(finalPasses(h).length, 0);
});
