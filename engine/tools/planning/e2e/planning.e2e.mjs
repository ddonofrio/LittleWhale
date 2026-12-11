// The planning family's classes beyond the todo-list feature's tests: read_plans naming no agent of the node, and
// a swarm whose table gives no access to plans.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "swarm-shared-state", "todo-list"];

test("read_plans naming no agent of the node is refused with a sentence; without a name it says nobody has a plan", async (t) => {
  covers(t, "tool.read_plans:failure");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["read_plans"] }], script: [call("read_plans", { agent: "ghost" }), call("read_plans", {}), say("No plans.")] });
  await h.send("Read the plans.");
  const [, afterGhost, afterAll] = h.requests();
  assert.match(JSON.stringify(afterGhost.body.messages.at(-1)), /No agent is named ghost\./);
  assert.match(JSON.stringify(afterAll.body.messages.at(-1)), /No agent has a plan\./);
});

test("a swarm that gives no access to plans offers neither planning tool, and notes say why", async (t) => {
  covers(t, "tool.todo_write:boundary", "tool.read_plans:boundary");
  const memory = { fullContext: "readwrite", compactedContext: "readwrite", dialogue: "read", episodic: "readwrite", plans: "none" };
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["todo_write", "read_plans", "memory_read"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true, memory }] },
    script: [say("No plans for me.")],
  });
  await h.send("Plan.");
  assert.deepEqual(toolNames(h.requests()[0]), ["memory_read"]);
  assert.deepEqual(h.node.notes, [
    "The tool todo_write is not offered to Lead: its swarm does not give it Write access to Plans.",
    "The tool read_plans is not offered to Lead: its swarm does not give it Read access to Plans.",
  ]);
});
