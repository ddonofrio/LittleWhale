import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { foldTodos, NO_PLANS_TEXT, noPlanText, plansText, planText } from "./rules.mjs";

const LIST = [{ content: "Read", status: "completed" }, { content: "Fix", status: "in_progress" }, { content: "Test", status: "pending" }];

test("a todo/write replaces the plan whole; other events, a new turn included, leave it", () => {
  const first = foldTodos(null, { type: "todo/write", data: { todos: LIST } });
  assert.deepEqual(first, LIST);
  const second = foldTodos(first, { type: "todo/write", data: { todos: [{ content: "Ship", status: "pending" }] } });
  assert.deepEqual(second, [{ content: "Ship", status: "pending" }]);
  assert.equal(foldTodos(second, { type: "turn/start", data: {} }), second);
  assert.equal(foldTodos(second, { type: "todo/write", data: {} }), second);
});

test("a plan reads as one marked line per step under the agent's name", () => {
  assert.equal(planText("lead", LIST), "lead:\n[x] Read\n[~] Fix\n[ ] Test");
  assert.equal(planText("lead", []), null);
  assert.equal(planText("lead", null), null);
});

test("read_plans gives each plan, or says that none or the named agent has none", () => {
  assert.equal(plansText([{ name: "lead", todos: LIST }, { name: "coder-1", todos: null }]), "lead:\n[x] Read\n[~] Fix\n[ ] Test");
  assert.equal(plansText([{ name: "coder-1", todos: null }]), NO_PLANS_TEXT);
  assert.equal(plansText([{ name: "coder-1", todos: null }], "coder-1"), noPlanText("coder-1"));
  assert.equal(noPlanText("coder-1"), "coder-1 has no plan.");
});

test("the todo-list feature is a sound declaration, its option per agent", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.equal(feature.options[0].perAgent, true);
  assert.deepEqual(feature.options[0].presets, { littlewhale: false, deepseek: true, kilo: true, unsloth: false });
});

test("compile mounts the plans plugin only when an agent writes or reads a plan", () => {
  assert.deepEqual(feature.compile({ definition: { agents: [{ tools: ["read"] }] } }), {});
  assert.deepEqual(feature.compile({ definition: { agents: [{ tools: ["read"] }, { tools: ["read_plans"] }] } }), { root: [{ id: "littlewhale-todos", name: PLUGIN }] });
});
