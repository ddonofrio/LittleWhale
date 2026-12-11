import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import workflow, { GROUP_ID, PROVIDER, RALPH_MAX_ROUNDS, workflowRows } from "./family.mjs";

test("the workflow family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(workflow), []);
});

test("workflow and ralph run on an isolated workflow engine of their own that starts children with spawn", () => {
  const [group] = workflowRows({ agent: { tools: ["workflow", "ralph", "structured_output"] }, tools: ["workflow", "ralph"] });
  assert.equal(group.id, GROUP_ID);
  assert.deepEqual(group.isolate, { workflowEngine: true });
  assert.deepEqual(group.config, [
    { id: "lw-workflow-engine", name: "@deepseek-ai/dsh-workflow-ptc", config: { provider: PROVIDER } },
    { id: "lw-tool-workflow", name: "@deepseek-ai/dsh-tool-workflow", config: { enableRunInBackground: false } },
    { id: "lw-tool-ralph", name: "@deepseek-ai/dsh-tool-ralph", config: { subagentProvider: PROVIDER, maxRounds: RALPH_MAX_ROUNDS } },
  ]);
});

test("a workflow runs in the background only for an agent with job tools", () => {
  const [group] = workflowRows({ agent: { tools: ["workflow", "job_output"] }, tools: ["workflow"] });
  assert.deepEqual(group.config.find((row) => row.id === "lw-tool-workflow").config, { enableRunInBackground: true });
});

test("ralph is offered only to an agent with structured_output, and the reason is noted", () => {
  const out = workflow.compile({ agent: { id: "lead", name: "Lead", tools: ["workflow", "ralph"] }, tools: ["workflow", "ralph"] });
  assert.deepEqual(out.surface, { workflow: { from: "workflow" } });
  assert.deepEqual(out.notes, ["The tool ralph is not offered to Lead: its rounds report through structured_output, which the agent does not have."]);
  const alone = workflow.compile({ agent: { id: "lead", name: "Lead", tools: ["ralph"] }, tools: ["ralph"] });
  assert.equal(alone.preset, undefined);
  assert.equal(alone.surface, undefined);
});
