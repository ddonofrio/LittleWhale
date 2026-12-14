// Agent training's marks, drawn: a small dumbbell. In the text's own colour it says what is trained (an agent's tile
// and window, a workflow's tile); in a yellow of its own (--lw-untrained) it stands beside a model a workflow is about
// to run on that it has not been trained for (the run window, the workflow's Options, a board's models form). The
// yellow one is a button, never a dialog, and blocks nothing: its menu offers the training with that workflow and that
// model. What each mark says is decided in training-mark-rule.js; this module only draws it. The training window is
// imported when a mark is used, since it imports the views these marks stand in.
import { openMenu } from "/menu.js";
import { markFor } from "/training-mark-rule.js";

const desktop = () => document.getElementById("desktop");

/** The dumbbell: a 16×16 line drawing in the colour of the text around it. */
export function dumbbellSvg() {
  return `<svg class="training-dumbbell" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 6.5v3M4 4.5v7M12 4.5v7M14.5 6.5v3M4 8h8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
}

/** Open a training's window. */
export async function openTrainingById(id) {
  (await import("/training-window.js")).openTraining(id);
}

/** Open a new set-up with what `setup` chooses: `{ workflowId, model }`. */
export async function openNewTraining(setup) {
  (await import("/training-window.js")).openNewTraining(setup);
}

/**
 * The mark beside a model a workflow is about to run on, as an empty span that `show(workflow, model)` fills: with
 * nothing when there is no model, the dumbbell in the text's colour when the workflow is trained for it, and the
 * yellow button when it is not. Both say in their title which of its agents are trained for that model.
 * @returns {{ element: HTMLElement, show: (workflow: object, model: object | null) => void }}
 */
export function modelMark() {
  const element = document.createElement("span");
  element.className = "training-model-mark";
  return {
    element,
    show(workflow, model) {
      const mark = markFor(workflow, model);
      element.replaceChildren();
      if (!mark) return;
      if (mark.trained) {
        const span = document.createElement("span");
        span.className = "training-mark";
        span.setAttribute("role", "img");
        span.setAttribute("aria-label", mark.title);
        span.title = mark.title;
        span.innerHTML = dumbbellSvg();
        element.append(span);
        return;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "training-mark untrained";
      button.title = mark.title;
      button.setAttribute("aria-label", mark.title);
      button.innerHTML = dumbbellSvg();
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const box = button.getBoundingClientRect();
        openMenu({ host: desktop(), at: { x: box.left, y: box.bottom + 4 }, items: [{ label: mark.offer.label, detail: mark.offer.detail, action: () => openNewTraining(mark.offer.setup) }] });
      });
      element.append(button);
    },
  };
}

/** The mark on a tile, for what `trainedOf` gives (null draws nothing): the dumbbell, its title saying what is trained. */
export function tileMark(trained) {
  if (!trained) return null;
  const span = document.createElement("span");
  span.className = "training-mark training-tile-mark";
  span.title = trained.title;
  span.innerHTML = dumbbellSvg();
  return span;
}

/**
 * The line under an agent's name in its window, for what `trainedOf` gives for that agent (null draws nothing):
 * "Trained in <workflow> for <model>, <model>; in …", each model a link that opens its training.
 */
export function trainedLine(trained) {
  if (!trained) return null;
  const line = document.createElement("p");
  line.className = "provider-form-note training-trained-line";
  line.innerHTML = dumbbellSvg();
  line.firstChild.classList.add("training-mark");
  line.append(" Trained ");
  trained.groups.forEach((group, index) => {
    line.append(`${index ? "; " : ""}in ${group.workflow} for `);
    group.models.forEach((model, at) => {
      if (at) line.append(", ");
      const link = document.createElement("button");
      link.type = "button";
      link.className = "training-link";
      link.textContent = model.name;
      link.title = `Open the training of ${group.workflow} for ${model.name}`;
      link.addEventListener("click", () => openTrainingById(model.trainingId));
      line.append(link);
    });
  });
  return line;
}
