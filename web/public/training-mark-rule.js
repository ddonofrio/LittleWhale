// The rule of Agent training's marks, without DOM, so it is tested alone (web/tests/training-mark.test.mjs):
// whether a workflow is trained for a model, by which trainings, and what each mark says. training-mark.js and the
// views only draw what these return. A training here is an entry of GET /api/trainings, and a workflow one of
// GET /api/workflows, with its `trainings` (those entries) and `trainedFor` (the keys of the models of those in use).
// A training counts when it is `inUse`: finished, its gain shown, its place unchanged, the newest of its triple.
import { modelKey } from "./model-key.js";

const listed = (items) => items.join(", ");
const nameOf = (model) => model?.name || model?.modelId || "";

/**
 * The mark beside a model a workflow is about to run on (`model`, a model entry as the Model field gives it, or null):
 * null when there is no model; otherwise whether the workflow is trained for it (one training of it in use for that
 * model's key is enough), the title, the agents that run on that model and are trained for it and those that are not,
 * and `offer`: the menu item that opens a new set-up with that workflow and that model.
 * @returns {{ trained: boolean, title: string, trainedAgents: string[], untrainedAgents: string[], offer: { label: string, detail: string, setup: { workflowId: string, model: object } } } | null}
 */
export function markFor(workflow, model) {
  if (!model) return null;
  const key = modelKey(model.vendor ?? "", model.modelId);
  const trained = workflow.trainedFor.includes(key);
  const trainedAgents = [...new Set(workflow.trainings.filter((item) => item.inUse && item.model?.key === key).map((item) => item.agentName ?? item.agentId))];
  const untrainedAgents = workflow.agentsWithoutModel.filter((name) => !trainedAgents.includes(name));
  const name = nameOf(model);
  const title = trained
    ? [`${workflow.name} is trained for ${name}.`, `Agents trained for it: ${listed(trainedAgents)}.`, untrainedAgents.length ? `Not trained for it: ${listed(untrainedAgents)}.` : ""].filter(Boolean).join(" ")
    : `${workflow.name} has not been trained for ${name}. It runs, untrained. Agents trained for it: ${trainedAgents.length ? listed(trainedAgents) : "none"}.`;
  return { trained, title, trainedAgents, untrainedAgents, offer: { label: `Train it for ${name}`, detail: title, setup: { workflowId: workflow.id, model } } };
}

/**
 * The mark of what is trained, over `trainings` (entries): for `{agentId}`, the workflows and models that agent is
 * trained for ("Trained in <workflow> for <model>, <model>; in <workflow> for <model>"), each model with the training
 * that opens; for `{workflowId}`, the models its agents are trained for ("Agents trained for <model>, <model>"). Null
 * when no training of it is in use.
 * @returns {{ title: string, groups: { workflowId: string, workflow: string, models: { key: string, name: string, trainingId: string }[] }[] } | null}
 */
export function trainedOf(trainings, { agentId, workflowId }) {
  const using = trainings.filter((item) => item.inUse && (agentId !== undefined ? item.agentId === agentId : item.workflowId === workflowId));
  if (!using.length) return null;
  const groups = [];
  for (const item of using) {
    let group = groups.find((entry) => entry.workflowId === item.workflowId);
    if (!group) groups.push((group = { workflowId: item.workflowId, workflow: item.workflowName ?? item.workflowId, models: [] }));
    if (!group.models.some((model) => model.key === item.model.key)) group.models.push({ key: item.model.key, name: nameOf(item.model), trainingId: item.id });
  }
  const models = (group) => listed(group.models.map((model) => model.name));
  const title = agentId !== undefined ? `Trained ${groups.map((group) => `in ${group.workflow} for ${models(group)}`).join("; ")}` : `Agents trained for ${models(groups[0])}`;
  return { title, groups };
}

/** The lines of the workflow's Options window: one per training of it, in the order the server gives them. */
export const trainingsOf = (workflow) => workflow.trainings.map((item) => ({ id: item.id, line: item.line }));

/**
 * What the workflow's delete asks, as `confirmDialog` takes it, when trainings of the person's go with it (a
 * predefined training is not theirs and stays); null when none do, and the workflow is deleted without a question.
 */
export function deleteNotice(workflow) {
  const count = workflow.trainings.filter((item) => !item.builtin).length;
  if (!count) return null;
  return { title: `Delete ${workflow.name}?`, text: count === 1 ? "Its training is deleted with it." : `Its ${count} trainings are deleted with it.`, confirm: "Delete", cancel: "Keep it" };
}
