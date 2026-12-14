// The models form of a board: one field, Model for every team, then for each workflow the board's teams run a box,
// Override the model, that shows that workflow's own Model field when ticked. Nothing is kept while the person
// chooses: its one button keeps each workflow not overridden on the model for every team and each overridden one on
// its own (`modelsToKeep` in board-display.js), then sends `workflows-changed` once. What it shows comes from
// `modelChoices`, as `modelsDraft` fills it: the board's window shows the workflows that lack a model before the board
// (`Open the board`), and a board's settings show every team workflow as their Models section (`Keep the models`),
// drawn again with the person's choices not kept yet, and kept by Confirm too. Beside each workflow's teams, a dumbbell
// says whether that workflow is trained for the model it will run on (training-mark.js); in yellow when it is not, it
// offers the training and blocks nothing.
import { request } from "/api.js";
import { modelsDraft, modelsToKeep } from "/board-display.js";
import { modelMark } from "/training-mark.js";
import { modelField } from "/workflow-model.js";

/** What the form says of where a model is kept. */
export const MODELS_NOTE = "A model is kept with its workflow, and every board that uses the workflow uses it.";

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * The form, for `choices` as `modelChoices` gives them, showing `draft` (`modelsDraft`; what is kept when none):
 * `button` is its button's text, `topNote` a line under the field for every team, `said` a sentence shown under the
 * button at once, and `onKept(keep)` hears what its button kept once every model is. Answers `{ element, draft(),
 * keep() }`: `draft()` reads what it shows now, and `keep()` keeps it as the button does and answers `{ keep,
 * problems }`, the sentences of what stopped it. A workflow whose section was taken out of the page
 * (`[data-models-workflow]`) is left out of both.
 */
export function modelsForm(choices, { button, draft = modelsDraft(choices), topNote = "", said = "", onKept } = {}) {
  const root = element("div", "board-models");
  const top = modelField({ agentsWithoutModel: [], options: { model: draft.top } }, { onChange: () => showMarks() });
  top.element.classList.add("board-models-top");
  top.element.querySelector("legend").textContent = "Model for every team";
  const note = top.element.querySelector(".provider-form-note");
  note.textContent = topNote;
  note.hidden = !topNote;
  root.append(element("p", "provider-form-note", MODELS_NOTE), top.element);

  const rows = [];
  for (const item of choices.items) {
    const shown = draft.own[item.workflow.id] ?? { override: item.override, model: item.model };
    const section = element("section", "board-gate-workflow");
    section.dataset.modelsWorkflow = item.workflow.id;
    const name = element("h4", "", item.teams.join(", "));
    name.title = `Workflow: ${item.workflow.name}`;
    const mark = modelMark();
    name.append(mark.element);
    section.append(name);
    const box = element("input");
    box.type = "checkbox";
    box.checked = shown.override;
    const label = element("label", "swarm-check board-check");
    label.append(box, element("span", "", "Override the model"));
    const own = modelField({ ...item.workflow, options: { model: shown.model } }, { onChange: () => showMarks() });
    const sync = () => {
      own.element.hidden = !box.checked;
      showMarks();
    };
    box.addEventListener("change", sync);
    section.append(label, own.element);
    root.append(section);
    rows.push({ item, section, box, own, mark });
  }
  /** Each workflow's mark, for the model it will run on: its own when overridden, else the one for every team. */
  function showMarks() {
    for (const row of rows) row.mark.show(row.item.workflow, row.box.checked ? row.own.value : top.value);
  }
  for (const row of rows) row.own.element.hidden = !row.box.checked;
  showMarks();

  const error = element("p", "run-error");
  error.setAttribute("role", "alert");
  const status = element("p", "provider-form-note board-models-status", said);
  status.setAttribute("role", "status");
  const keepButton = element("button", "form-button primary", button);
  keepButton.type = "button";
  const buttons = element("div", "provider-form-buttons");
  buttons.append(keepButton);
  root.append(error, status, buttons);

  const shownRows = () => rows.filter((row) => row.section.isConnected);
  const read = () => ({ top: top.value, own: Object.fromEntries(shownRows().map((row) => [row.item.workflow.id, { override: row.box.checked, model: row.own.value }])) });

  /** Keep what the form shows; `workflows-changed` is sent once, when anything was kept. */
  async function keep() {
    const shown = shownRows();
    const own = Object.fromEntries(shown.filter((row) => row.box.checked).map((row) => [row.item.workflow.id, row.own.value]));
    const answer = modelsToKeep({ ...choices, items: shown.map((row) => row.item) }, { top: top.value, own });
    if (answer.problems.length) return answer;
    try {
      for (const { workflowId, model } of answer.keep) await request("PUT", `/api/workflows/${workflowId}/options`, { model });
    } catch (failure) {
      return { keep: [], problems: [`The models could not be kept (${failure.message}).`] };
    } finally {
      if (answer.keep.length) document.dispatchEvent(new Event("workflows-changed"));
    }
    return answer;
  }

  keepButton.addEventListener("click", async () => {
    error.textContent = "";
    status.textContent = "";
    keepButton.disabled = true;
    const answer = await keep();
    keepButton.disabled = false;
    if (answer.problems.length) error.textContent = answer.problems.join(" ");
    else onKept?.(answer.keep);
  });
  return { element: root, draft: read, keep };
}
