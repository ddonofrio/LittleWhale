// The Agent training view of My Little Whale: New Training first, then the person's trainings, then the predefined
// ones in the LittleWhale folder. Each tile holds the training's name with its line (training-display.js, `lineOf`)
// under it, and a status dot: running, stopped, finished with its gain shown, finished without. Opening a training
// opens its window (training-window.js); its right-click menu offers Open, Duplicate, and, for the person's own that
// is not running, Delete. The view reads the trainings again on `trainings-changed` and every 10 s while shown.
import { request } from "/api.js";
import { builtinFolder } from "/builtin-items.js";
import { iconItem, onOpen } from "/finder-items.js";
import { openMenu } from "/menu.js";
import { plusSvg } from "/providers.js";
import { dotOf } from "/training-display.js";
import { deleteTraining, duplicateTraining, openNewTraining, openTraining, trainingSvg } from "/training-window.js";

export { trainingSvg };

const desktop = () => document.getElementById("desktop");
const REFRESH_MS = 10000;

/** Open My Little Whale on Agent training: what the desktop icon does. */
export function openAgentTraining() {
  document.dispatchEvent(new CustomEvent("show-location", { detail: "training" }));
}

/** Fill the view's item list with New Training and the trainings. */
export function renderTrainings(list) {
  let trainings = [];
  const folder = builtinFolder(list, "Agent training", () => draw());
  const notice = document.createElement("p");
  notice.className = "run-error";
  notice.setAttribute("role", "alert");
  list.before(notice);

  const refresh = async () => {
    trainings = (await request("GET", "/api/trainings")).trainings;
    draw();
  };

  // What a menu entry did shows only when it failed.
  const tell = (promise) => promise.then(() => (notice.textContent = ""), (error) => (notice.textContent = error.message));

  function draw() {
    const add = iconItem({ label: "New Training", svg: plusSvg(), className: "finder-add" });
    onOpen(add.firstChild, () => openNewTraining({}));
    const items = folder.items(trainings).map((training) => {
      const li = iconItem({ label: training.name, svg: trainingSvg() });
      const button = li.firstChild;
      button.dataset.training = training.id;
      const dot = document.createElement("span");
      dot.className = "status-dot";
      button.append(dot);
      button.dataset.trainingState = dotOf(training) ?? "set-up";
      const text = document.createElement("span");
      text.className = "training-tile-text";
      const line = document.createElement("span");
      line.className = "training-line";
      line.textContent = training.line;
      text.append(button.querySelector(".finder-label"), line);
      button.append(text);
      button.title = training.line;
      onOpen(button, () => openTraining(training.id));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const running = training.state === "training" || training.state === "stopping";
        openMenu({
          host: desktop(),
          at: { x: event.clientX, y: event.clientY },
          items: [
            { label: "Open", action: () => openTraining(training.id) },
            { label: "Duplicate", action: () => tell(duplicateTraining(training)) },
            ...(training.builtin || running ? [] : [{ label: "Delete", action: () => tell(deleteTraining(training)) }]),
          ],
        });
      });
      return li;
    });
    list.replaceChildren(...folder.head(add, trainings), ...items);
  }

  const refreshQuietly = () => refresh().catch(() => {});
  const events = ["trainings-changed", "workflows-changed", "agents-changed"];
  for (const name of events) document.addEventListener(name, refreshQuietly);
  refresh().catch((error) => (notice.textContent = `The trainings could not be read. ${error.message}`));
  // A running training's line changes round by round, so the view asks again while it is shown.
  const timer = setInterval(refreshQuietly, REFRESH_MS);
  return () => {
    clearInterval(timer);
    for (const name of events) document.removeEventListener(name, refreshQuietly);
    folder.stop();
    notice.remove();
  };
}
