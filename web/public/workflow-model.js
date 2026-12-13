// A workflow's Model option: the model its agents that have no model of their own run on. The run window
// (runs.js) and the workflow's Options (workflows.js) show it as a field, with the selector the agent form uses
// (agents.js) choosing one model of an online provider. The option belongs to the user, not to the workflow, and the
// server keeps it (PUT /api/workflows/<id>/options).
import { request } from "/api.js";
import { loadModels, modelOption } from "/agents.js";
import { createSearchSelect } from "/search-select.js";

/** What a workflow that needs a model and keeps none says in its title. */
export const NEEDS_MODEL = "Needs a model: choose it when you launch";

/**
 * Whether a workflow, as GET /api/workflows lists it, cannot start without its model (no agent that starts on launch
 * has a model of its own) and keeps none.
 */
export const needsModel = (workflow) => Boolean(workflow.needsModel) && !workflow.options?.model;

/** The help of the Model field: which agents run on it. */
export const modelHelp = (workflow) => `The agents of this workflow that have no model of their own run on it: ${workflow.agentsWithoutModel.join(", ")}.`;

/**
 * The Model field of a workflow whose agents include some without a model: a fieldset with the selector, the kept
 * model chosen, and the help. `onChange` hears each choice. `value` is the chosen model entry, or null.
 * @param {object} workflow  as GET /api/workflows lists it
 * @param {{ onChange?: (model: object | null) => void }} [options]
 * @returns {{ element: HTMLElement, readonly value: object | null, note: HTMLElement }}
 */
export function modelField(workflow, { onChange } = {}) {
  const kept = workflow.options?.model ?? null;
  const element = document.createElement("fieldset");
  element.className = "agent-field workflow-model";
  element.innerHTML = `<legend>Model</legend><p class="provider-form-note"></p><p class="provider-form-note workflow-model-note" hidden></p>`;
  element.querySelector(".provider-form-note").textContent = modelHelp(workflow);
  const select = createSearchSelect({
    placeholder: "Search models by name, vendor, or provider",
    selected: kept ? [modelOption(kept)] : [],
    load: loadModels,
    emptyText: "No model is available. Add an online provider in Providers.",
    onChange: () => onChange?.(entry()),
  });
  element.querySelector("legend").after(select.element);
  // The kept model's effort stays while it is the one chosen; another model takes its own default.
  const entry = () => {
    const option = select.value[0];
    if (!option) return null;
    const { effortCaps, ...model } = option.value;
    const same = kept && kept.providerId === model.providerId && kept.modelId === model.modelId;
    return { ...model, effort: same ? (kept.effort ?? null) : null };
  };
  return {
    element,
    get value() {
      return entry();
    },
    note: element.querySelector(".workflow-model-note"),
  };
}

/** Keep `model` (or null) as a workflow's Model option; resolves with the options the server kept. */
export async function keepModel(workflowId, model) {
  const options = await request("PUT", `/api/workflows/${workflowId}/options`, { model });
  document.dispatchEvent(new Event("workflows-changed"));
  return options;
}
