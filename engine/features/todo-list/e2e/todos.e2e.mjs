// The todo-list feature through the public API: a second list replaces the first, several steps in progress are
// refused or accepted by the option (per agent too), a status outside the vocabulary is refused, and a plan
// outlives its node.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "todo-list"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false };
const TWO_ACTIVE = { todos: [{ content: "Read the code", status: "in_progress" }, { content: "Write the test", status: "in_progress" }] };

/** The text of the last tool result in a request of an agent. */
const resultAt = (h, index, agentId = "lead") => toolResults(h.requests(agentId)[index]).at(-1)?.text ?? "";

test("a second todo_write replaces the first list whole", async (t) => {
  covers(t, "todo-list#replaces-whole-list", "tool.todo_write:valid", "tool.read_plans:valid");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["todo_write", "read_plans"] }],
    script: [
      call("todo_write", { todos: [{ content: "Read the code", status: "in_progress" }, { content: "Fix the bug", status: "pending" }] }),
      call("todo_write", { todos: [{ content: "Ship it", status: "pending" }] }),
      call("read_plans", {}),
      say("Planned."),
    ],
  });
  await h.send("Plan the work.");
  assert.equal(resultAt(h, 1), "Updated todo list: 1 pending, 1 in progress, 0 completed.");
  assert.equal(resultAt(h, 3), "lead:\n[ ] Ship it");
  const writes = h.sessionEvents().filter((event) => event.type === "todo/write");
  assert.deepEqual(writes.at(-1).data.todos, [{ content: "Ship it", status: "pending" }]);
});

test("with todoParallelInProgress off, two steps in progress are refused with a reason, and the plan keeps its last list", async (t) => {
  covers(t, "todo-list#parallel-refused", "todo-list.todoParallelInProgress:off", "tool.todo_write:invalid-arguments");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["todo_write", "read_plans"] }],
    options: { "todo-list": { todoParallelInProgress: false } },
    script: [call("todo_write", { todos: [{ content: "Start", status: "completed" }] }), call("todo_write", TWO_ACTIVE), call("read_plans", { agent: "lead" }), say("One at a time.")],
  });
  await h.send("Plan the work.");
  assert.match(resultAt(h, 2), /at most one task may be in_progress \(got 2\)/);
  assert.equal(resultAt(h, 3), "lead:\n[x] Start");
});

test("with todoParallelInProgress on, two steps in progress are accepted", async (t) => {
  covers(t, "todo-list.todoParallelInProgress:on");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["todo_write"] }],
    options: { "todo-list": { todoParallelInProgress: true } },
    script: [call("todo_write", TWO_ACTIVE), say("Both at once.")],
  });
  await h.send("Plan the work.");
  assert.equal(resultAt(h, 1), "Updated todo list: 0 pending, 2 in progress, 0 completed.");
});

test("two agents of one harness keep their own parallel setting, and one reads the other's plan after it finished", async (t) => {
  covers(t, "todo-list.todoParallelInProgress:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["todo_write", "subagent", "read_plans"] }, { id: "coder", tools: ["todo_write"] }],
    swarm: { subagents: SUBAGENTS },
    options: { "todo-list": { todoParallelInProgress: false } },
    agentOptions: { lead: { "todo-list": { todoParallelInProgress: true } } },
    script: {
      lead: [call("todo_write", TWO_ACTIVE), call("subagent", { description: "plan", prompt: "Plan two steps.", agent: "coder" }), call("read_plans", { agent: "coder-1" }), say("Planned.")],
      coder: [call("todo_write", TWO_ACTIVE), call("todo_write", { todos: [{ content: "Write the test", status: "in_progress" }] }), say("One step.")],
    },
  });
  await h.send("Plan.");
  assert.equal(resultAt(h, 1), "Updated todo list: 0 pending, 2 in progress, 0 completed.");
  assert.match(resultAt(h, 1, "coder"), /at most one task may be in_progress/);
  assert.equal(resultAt(h, 3), "coder-1:\n[~] Write the test");
});

test("a step whose status is not pending, in_progress, or completed is refused by the schema", async (t) => {
  covers(t, "todo-list#invalid-status");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["todo_write"] }],
    script: [call("todo_write", { todos: [{ content: "Drop it", status: "cancelled" }] }), say("Refused.")],
  });
  await h.send("Plan.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /status/);
  assert.equal(h.sessionEvents().filter((event) => event.type === "todo/write").length, 0);
});

test("an agent's plan is still its plan after its session is continued", async (t) => {
  covers(t, "todo-list#survives-resume");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["todo_write", "read_plans"] }],
    script: [call("todo_write", { todos: [{ content: "Migrate the database", status: "in_progress" }] }), say("Planned."), call("read_plans", {}), say("Still migrating.")],
  });
  await h.send("Plan.");
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  await again.send({ text: "Where were we?" });
  assert.equal(toolResults(h.requests().at(-1)).at(-1).text, "lead:\n[~] Migrate the database");
});
