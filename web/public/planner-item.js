// The entries of a run's journal that say what a planner did (planner-acts.js), drawn: a review with its thoughts
// folded to two lines, its decisions, and what it told the agent; the looks that changed nothing, one line; and what
// the harness did by rule. Each keeps its element while it says the same, and what the user opened stays open.
import { harnessSvg } from "/harnesses.js";

function element(tag, className, ...children) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
}
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * What draws the planners' entries of one journal.
 * @returns {(act: object, name: string) => { key: string, make: () => HTMLElement }}  an entry for live-thread.js's
 *   `drawEntries`; `name` is the agent's
 */
export function plannerItems() {
  const opened = new Set(); // the folds the user opened, by the entry's key

  /** A fold whose summary is `summary`; it is as the user left it. */
  function fold(key, className, summary, ...body) {
    const details = element("details", className, element("summary", "", ...summary), ...body);
    details.open = opened.has(key);
    details.addEventListener("toggle", () => (details.open ? opened.add(key) : opened.delete(key)));
    return details;
  }

  const thoughtOf = (act) =>
    act.thought
      ? [fold(`${act.key} thought`, "run-planner-thought", [element("span", "run-planner-label", "Thinking"), " ", element("span", "run-planner-preview", act.thought.slice(0, 400))], element("div", "run-planner-whole", act.thought))]
      : [];
  const listOf = (lines) => (lines.length ? [element("ul", "run-planner-decided", ...lines.map((line) => element("li", "", line)))] : []);
  const saidOf = (act) => (act.said ? [element("p", "run-planner-said", act.said)] : []);

  function bodyOf(act, name) {
    if (act.kind === "note") return [element("span", "run-message-meta", `${name} · ${clock(act.time)}`), element("div", "run-planner-text", ...(act.title ? [element("span", "run-planner-label", act.title), " "] : []), act.text)];
    if (act.kind === "looks") {
      const { looks } = act;
      const times = looks.length === 1 ? "looked" : `looked ${looks.length} times`;
      const when = looks.length === 1 ? `${looks[0].reason} · ${clock(act.time)}` : `${clock(act.time)} to ${clock(looks.at(-1).time)}`;
      const each = looks.map((look) => element("li", "", element("span", "run-message-meta", `${look.reason} · ${clock(look.time)}`), ...thoughtOf(look), ...saidOf(look), ...listOf(look.decided)));
      return [fold(act.key, "run-planner-looks", [`Planner of ${name} ${times}, nothing to change · ${when}`], element("ul", "", ...each))];
    }
    return [
      element("span", "run-message-meta", `Planner of ${name} · ${act.reason} · ${clock(act.time)}`),
      ...thoughtOf(act),
      ...saidOf(act),
      ...listOf(act.decided),
      ...(act.told ? [element("div", "run-planner-told", element("span", "run-planner-label", `Told the agent · ${act.told.word}`), element("div", "run-planner-text", act.told.text))] : []),
    ];
  }

  return (act, name) => ({
    // What may still be added to an entry is in its key: the message after a review, and one more look.
    key: `planner ${act.kind} ${act.key} ${name} ${act.told ? "told" : ""} ${act.looks?.length ?? ""}`,
    make() {
      const li = element("li", `run-message from-harness run-planner ${act.kind}`);
      const avatar = element("span", "run-message-avatar");
      avatar.innerHTML = harnessSvg();
      li.append(avatar, element("div", "run-message-body", ...bodyOf(act, name)));
      return li;
    },
  });
}
