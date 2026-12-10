// The swarm's episodic memory through the public API: a key one agent writes another reads, an agent hears what
// the memory holds at its first step and of each later change once, an agent without read access hears nothing,
// the option that turns the notices off, and a memory that outlasts its node.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "swarm-shared-state"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 2, serial: 8, stopOthers: false };
const NO_MEMORY = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
const launch = (extra = {}) => call("subagent", { description: "check the colour", prompt: "Check the colour.", agent: "coder", ...extra });

/** The texts of the user messages of a request. */
function userTexts(request) {
  return request.body.messages.filter((message) => message.role === "user").map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join("")));
}

/** How many user messages of a request hold a text. */
const count = (request, pattern) => userTexts(request).filter((text) => pattern.test(text)).length;

test("a key the lead writes, a subagent reads, after hearing the memory before its first step", async (t) => {
  covers(t, "swarm-shared-state#memory-shared", "swarm-shared-state#first-step-notice", "swarm-shared-state.memoryNotices:on");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "subagent"] }, { id: "coder", tools: ["memory_read"] }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [call("memory_write", { key: "colour", value: "teal" }), launch(), say("Done.")], coder: [call("memory_read", { key: "colour" }), say("It is teal.")] },
  });
  await h.send("Remember teal, then have the coder check it.");
  const [first, second] = h.requests("coder");
  assert.equal(count(first, /^The swarm's episodic memory, as it is now:\ncolour: teal$/), 1);
  assert.equal(toolResults(second).at(-1).text, "teal");
  // The lead is never told of its own change.
  for (const request of h.requests()) assert.equal(count(request, /episodic memory/), 0);
});

test("a change made while another agent works reaches it as exactly one notice before its next step", async (t) => {
  covers(t, "swarm-shared-state#change-notice-once");
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "subagent"] }, { id: "coder", tools: ["list_agents"] }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: {
      // The lead's change waits until the coder has started; the coder's first answer waits until the change is
      // made (the lead's next request follows its result), so the change lands while the coder works.
      lead: [launch(), call("memory_write", { key: "plan", value: "ship on Friday" }, { until: () => h.requested(1, "coder") }), say("Launched."), say("Noted.")],
      coder: [call("list_agents", {}, { until: () => h.requested(3) }), call("list_agents", {}), say("Done.")],
    },
  });
  await h.send("Launch the coder, then record the plan.");
  await h.requested(3, "coder");
  const [first, second, third] = h.requests("coder");
  const notice = /^The swarm's episodic memory changed:\n- lead set "plan" to: ship on Friday$/;
  assert.equal(count(first, /episodic memory/), 0);
  assert.equal(count(second, notice), 1);
  assert.equal(count(third, notice), 1, "the notice stays in the conversation once and is not repeated");
});

test("an agent whose swarm gives it no read access to the memory hears nothing of it", async (t) => {
  covers(t, "swarm-shared-state#no-access-no-notice");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS, agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "coder", memory: NO_MEMORY }] },
    script: { lead: [call("memory_write", { key: "colour", value: "teal" }), launch(), say("Done.")], coder: [say("No idea.")] },
  });
  await h.send("Go.");
  assert.equal(count(h.requests("coder")[0], /episodic memory/), 0);
});

test("with memoryNotices off, an agent hears nothing of the memory until it reads it", async (t) => {
  covers(t, "swarm-shared-state.memoryNotices:off");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "subagent"] }, { id: "coder", tools: ["memory_read"] }],
    swarm: { subagents: SUBAGENTS },
    options: { "swarm-shared-state": { memoryNotices: false } },
    script: { lead: [call("memory_write", { key: "colour", value: "teal" }), launch(), say("Done.")], coder: [call("memory_read", {}), say("Teal.")] },
  });
  await h.send("Go.");
  const [first, second] = h.requests("coder");
  assert.equal(count(first, /episodic memory/), 0);
  assert.equal(toolResults(second).at(-1).text, "colour: teal");
});

test("the memory outlasts the node: a later node of the same swarm reads what an earlier one wrote", async (t) => {
  covers(t, "swarm-shared-state#memory-across-runs");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["memory_write", "memory_read"] }],
    script: [call("memory_write", { key: "decision", value: "use SQLite" }), say("Recorded."), call("memory_read", { key: "decision" }), say("We use SQLite.")],
  });
  await h.send("Record the decision.");
  await h.node.close();
  const later = await h.open();
  const answer = await later.send({ text: "What did we decide?" });
  assert.equal(answer.text, "We use SQLite.");
  const [, , third, fourth] = h.requests();
  assert.equal(count(third, /^The swarm's episodic memory, as it is now:\ndecision: use SQLite$/), 1);
  assert.equal(toolResults(fourth).at(-1).text, "use SQLite");
});
