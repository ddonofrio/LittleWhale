// The marks of Agent training (training-mark-rule.js): whether a workflow is trained for the model it is about to
// run on, what its marks say, the trainings a workflow's Options list, and what its delete dialog says. The data is
// built by hand in the shape GET /api/workflows and GET /api/trainings give it; the models' names are invented.
import assert from "node:assert/strict";
import { test } from "node:test";
import { modelKey } from "../public/model-key.js";
import { deleteNotice, markFor, trainedOf, trainingsOf } from "../public/training-mark-rule.js";

const SMALL = { providerId: "p1", providerName: "Local", modelId: "acme/Tiny-7B", name: "Tiny 7B", vendor: "Acme", effort: null };
const OTHER = { providerId: "p1", providerName: "Local", modelId: "Wide-30B", name: "Wide 30B", vendor: "Acme", effort: null };
const STRONG = { providerId: "p2", providerName: "Cloud", modelId: "big-1", name: "Big One", vendor: "Bigco", effort: null };
const onSheet = (model) => ({ ...model, key: modelKey(model.vendor, model.modelId) });
const AGENTS = { architect: "Architect", developer: "Developer" };
const WORKFLOWS = { w1: "Software", w2: "Docs" };

/**
 * A training as GET /api/trainings lists it: `inUse` when it is the one that applies to its workflow, agent and
 * model, `outdated` when its place changed, and the names of its agent and workflow.
 */
function training(id, { workflowId = "w1", agentId = "architect", model = SMALL, state = "finished", applied = true, outdated = false, builtin = false } = {}) {
  const trained = onSheet(model);
  return {
    id,
    name: `Training ${id}`,
    state,
    builtin,
    workflowId,
    agentId,
    agentName: AGENTS[agentId],
    workflowName: WORKFLOWS[workflowId],
    model: trained,
    applied,
    outdated,
    inUse: state === "finished" && applied && !outdated,
    line: `line of ${id}`,
  };
}

/** A workflow as GET /api/workflows lists it: its trainings, and `trainedFor` the keys of those in use. */
function workflow(trainings, { id = "w1", agentsWithoutModel = ["Architect", "Developer"] } = {}) {
  const own = trainings.filter((item) => item.workflowId === id);
  return { id, name: WORKFLOWS[id] ?? "Other", agentsWithoutModel, trainings: own, trainedFor: [...new Set(own.filter((item) => item.inUse).map((item) => item.model.key))] };
}

test("untrained for a model: the mark", () => {
  const trainings = [training("t1", { model: OTHER })];
  const mark = markFor(workflow(trainings), SMALL);
  assert.equal(mark.trained, false);
  assert.equal(mark.title, "Software has not been trained for Tiny 7B. It runs, untrained. Agents trained for it: none.");
  assert.equal(markFor(workflow([]), SMALL).trained, false, "a workflow with no training at all is untrained");
  assert.equal(markFor(workflow([]), null), null, "no model chosen: no mark");
});

test("trained for it: none", () => {
  const trainings = [training("t1")];
  const mark = markFor(workflow(trainings), { ...SMALL, providerId: "p9", providerName: "Elsewhere", modelId: "Tiny-7B" });
  assert.equal(mark.trained, true, "the same model through another provider is the trained model");
  assert.doesNotMatch(mark.title, /has not been trained/);
});

test("a training on an earlier form of the place does not count", () => {
  const trainings = [training("t1", { outdated: true })];
  const mark = markFor(workflow(trainings), SMALL);
  assert.equal(mark.trained, false);
  assert.match(mark.title, /Agents trained for it: none\.$/);
  assert.equal(trainedOf(trainings, { agentId: "architect" }), null, "nor does it mark the agent");
  assert.equal(trainedOf(trainings, { workflowId: "w1" }), null, "nor the workflow");
  const unapplied = [training("t2", { applied: false })];
  assert.equal(markFor(workflow(unapplied), SMALL).trained, false, "nor does one that showed no gain");
});

test("the title lists the agents trained for that model", () => {
  const trainings = [training("t1"), training("t2", { model: OTHER, agentId: "developer" })];
  const mark = markFor(workflow(trainings), SMALL);
  assert.equal(mark.trained, true);
  assert.equal(mark.title, "Software is trained for Tiny 7B. Agents trained for it: Architect. Not trained for it: Developer.");
  assert.deepEqual(mark.trainedAgents, ["Architect"]);
  assert.deepEqual(mark.untrainedAgents, ["Developer"]);
  const both = [...trainings, training("t3", { agentId: "developer" })];
  assert.equal(markFor(workflow(both), SMALL).title, "Software is trained for Tiny 7B. Agents trained for it: Architect, Developer.");
});

test("the menu offers the training with that workflow and model", () => {
  const mark = markFor(workflow([]), SMALL);
  assert.equal(mark.offer.label, "Train it for Tiny 7B");
  assert.equal(mark.offer.detail, mark.title);
  assert.deepEqual(mark.offer.setup, { workflowId: "w1", model: SMALL });
});

test("an agent's mark lists the workflows and models it is trained for", () => {
  const trainings = [
    training("t1"),
    training("t2", { model: OTHER }),
    training("t3", { workflowId: "w2" }),
    training("t4", { agentId: "developer" }),
    training("t5", { model: STRONG, state: "training", applied: false }),
    training("t6", { model: STRONG, applied: false }),
  ];
  const mark = trainedOf(trainings, { agentId: "architect" });
  assert.equal(mark.title, "Trained in Software for Tiny 7B, Wide 30B; in Docs for Tiny 7B");
  assert.deepEqual(
    mark.groups.map((group) => [group.workflow, group.models.map((model) => `${model.name}:${model.trainingId}`)]),
    [
      ["Software", ["Tiny 7B:t1", "Wide 30B:t2"]],
      ["Docs", ["Tiny 7B:t3"]],
    ],
    "each pair opens its training",
  );
  assert.equal(trainedOf(trainings, { agentId: "nobody" }), null, "an agent with no training that applies carries no mark");
});

test("a workflow's tile names the models of its applied trainings", () => {
  const trainings = [training("t1"), training("t2", { agentId: "developer" }), training("t3", { model: OTHER, applied: false }), training("t4", { model: STRONG, workflowId: "w2" })];
  assert.equal(trainedOf(workflow(trainings).trainings, { workflowId: "w1" }).title, "Agents trained for Tiny 7B");
  const two = [...trainings, training("t5", { model: OTHER, agentId: "developer" })];
  assert.equal(trainedOf(two, { workflowId: "w1" }).title, "Agents trained for Tiny 7B, Wide 30B");
  assert.equal(trainedOf(trainings, { workflowId: "w3" }), null, "a workflow with none carries no mark");
});

test("the Options window lists every training of the workflow, as the server orders them", () => {
  const trainings = [training("t2", { applied: false }), training("t1"), training("t3", { workflowId: "w2" }), training("t9", { builtin: true })];
  assert.deepEqual(trainingsOf(workflow(trainings)), [
    { id: "t2", line: "line of t2" },
    { id: "t1", line: "line of t1" },
    { id: "t9", line: "line of t9" },
  ]);
});

test("the delete dialog names the number of trainings that go with the workflow", () => {
  const two = [training("t1"), training("t2", { model: OTHER }), training("t9", { builtin: true })];
  assert.deepEqual(deleteNotice(workflow(two)), { title: "Delete Software?", text: "Its 2 trainings are deleted with it.", confirm: "Delete", cancel: "Keep it" });
  assert.equal(deleteNotice(workflow([training("t1")])).text, "Its training is deleted with it.");
  assert.equal(deleteNotice(workflow([training("t9", { builtin: true })])), null, "a predefined training stays: it is not the person's to lose");
  assert.equal(deleteNotice(workflow([])), null, "a workflow with no training is deleted without a question");
});
