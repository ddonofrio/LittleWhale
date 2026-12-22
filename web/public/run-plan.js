// The plan section of a run: the goal, the tasks, and the agents launched for each, above the messages of the journal
// and, in a line, above those of a chat. One component for both, mounted by run-view.js; plan-outline.js says what is
// shown of the plan tree, and this module loads the tree, draws it, and keeps what the user opened. While the run's
// harnesses work it asks the server for what changed; each line keeps its element, so that nothing the user reads,
// has open, or has the focus on moves when the plan changes.
import { request } from "/api.js";
import { LEAD, mergePlans, planOutline } from "/plan-outline.js";
import { plannerActs } from "/planner-acts.js";
import { isActive } from "/run.js";

const POLL_MS = 1000;
const MARKS = { done: "✓", current: "●", pending: "○", blocked: "!", cancelled: "–", unfinished: "○" };

let sections = 0;

function make(tag, className, ...children) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
}

/** Set an element's text only when it differs, and hide it when there is none. */
function say(el, text) {
  if (el.textContent !== text) el.textContent = text;
  el.hidden = !text;
}

/** The elements of each line, made once: `update(row)` writes what the row says now. */
const LINES = {
  goal: (li) => (row) => say(li, row.text),
  task(li) {
    const mark = make("span", "run-plan-mark");
    mark.setAttribute("aria-hidden", "true");
    const word = make("span", "run-plan-word");
    const title = make("span", "run-plan-title");
    const outcome = make("p", "run-plan-outcome");
    const list = make("ul", "run-plan-list");
    li.append(mark, make("div", "run-plan-text", word, " ", title, outcome), list);
    return (row, context) => {
      li.dataset.state = row.state;
      mark.textContent = MARKS[row.state];
      say(word, row.word);
      say(title, row.title);
      say(outcome, row.outcome);
      sync(list, row.agents, context);
    };
  },
  agent(li) {
    const head = headOf("run-plan-agent-head");
    const list = make("ul", "run-plan-list");
    li.append(head.button, list);
    return (row, context) => {
      li.dataset.state = row.state;
      head.update(row, `${row.name} · ${row.word}`, context);
      sync(list, row.items, context);
    };
  },
  others(li) {
    const title = make("span", "run-plan-label");
    const list = make("ul", "run-plan-list");
    li.append(title, list);
    return (row, context) => {
      say(title, row.title);
      sync(list, row.agents, context);
    };
  },
  left(li) {
    const title = make("span", "run-plan-label");
    const list = make("ul", "run-plan-left");
    li.append(title, list);
    return (row) => {
      say(title, row.title);
      if (list.dataset.drawn === JSON.stringify(row.items)) return;
      list.dataset.drawn = JSON.stringify(row.items);
      list.replaceChildren(...row.items.map((text) => make("li", "", text)));
    };
  },
  more(li) {
    const button = make("button", "run-plan-more");
    button.type = "button";
    li.append(button);
    return (row, context) => {
      say(button, row.label);
      button.onclick = () => context.ask(row.key, row.asks, button);
    };
  },
  less(li) {
    const button = make("button", "run-plan-more");
    button.type = "button";
    li.append(button);
    return (row, context) => {
      say(button, row.label);
      button.onclick = () => context.ask(row.of, 0, button);
    };
  },
};

/** The button that opens and folds a plan: whose it is, the goal, the task at hand, and the count. */
function headOf(className) {
  const name = make("span", "run-plan-name");
  const goal = make("span", "run-plan-goal");
  const now = make("span", "run-plan-now");
  const count = make("span", "run-plan-count");
  const arrow = make("span", "run-plan-arrow", "▸");
  arrow.setAttribute("aria-hidden", "true");
  // The spaces are read, not seen: they part the lines for a screen reader.
  const button = make("button", className, arrow, make("span", "run-plan-lines", name, " ", goal, " ", now, " ", count));
  button.type = "button";
  return {
    button,
    update(row, called, context) {
      button.setAttribute("aria-expanded", String(row.open));
      button.onclick = () => context.open(row.key, !row.open);
      say(name, called);
      say(goal, row.goal);
      say(now, row.now);
      say(count, row.count);
    },
  };
}

const drawn = new WeakMap(); // a line's element -> { key, update }

/** Make `list` show `rows`: a row's element stays as long as its key does, where it is. */
function sync(list, rows, context) {
  const had = new Map([...list.children].map((li) => [drawn.get(li).key, li]));
  const wanted = new Set(rows.map((row) => row.key));
  for (const [key, li] of had) if (!wanted.has(key)) li.remove();
  rows.forEach((row, index) => {
    let li = had.get(row.key);
    if (!li) {
      li = make("li", `run-plan-${row.kind}`);
      drawn.set(li, { key: row.key, update: LINES[row.kind](li) });
    }
    if (list.children[index] !== li) list.insertBefore(li, list.children[index] ?? null);
    drawn.get(li).update(row, context);
  });
  list.hidden = !rows.length;
}

/**
 * The plan section of a run, hidden while there is no plan to show.
 * @param {string} runId
 * @param {{ onActs?: () => void }} [options]  `onActs` hears that the planners did something more
 * @returns {{ element: HTMLElement, show: (run: object, targets: { node: string, agent: string }[]) => void, refresh: () => Promise<void>, stop: () => void, acts: () => { node: string, act: object }[], nameOf: (node: string, session: string) => string | null }}
 *   `show` draws the plans of these agents (plan-outline.js) as the run is now; `refresh` asks the server for what
 *   changed; `stop` ends the asking; `acts` gives what the planners did (planner-acts.js), the same list until there is
 *   more; `nameOf` a subagent's name in its run, such as `mini-builder-3`
 */
export function runPlan(runId, { onActs = () => {} } = {}) {
  const element = make("section", "run-plan");
  element.setAttribute("aria-label", "Plan");
  element.hidden = true;
  let plans = {};
  let acts = [];
  let run = null;
  let targets = [];
  // What the user opened or folded, and how many more agents they asked for, by line, for as long as the window is open.
  const opened = new Map();
  const more = new Map();
  const views = new Map(); // `<node>/<agent>` -> its part of the section

  const atWork = (node) => isActive(run) && (run.waitingOn.includes(node) || Boolean(run.activity?.[node]));

  /** A harness node's agents may have the keys of another's: what the user opened is kept by node. */
  const ofNode = (map, node) => ({ get: (key) => map.get(`${node} ${key}`) });

  function viewOf(node, agent) {
    const id = `${node}/${agent}`;
    if (views.has(id)) return views.get(id);
    const head = headOf("run-plan-head");
    const list = make("ul", "run-plan-list");
    list.id = `run-plan-${(sections += 1)}`;
    head.button.setAttribute("aria-controls", list.id);
    const view = { box: make("div", "run-plan-view", head.button, list), head, list };
    views.set(id, view);
    return view;
  }

  function draw() {
    if (!run) return;
    const kept = place();
    const parts = [];
    for (const { node, agent } of targets) {
      const outline = planOutline(plans[node], agent, { active: atWork(node), over: !isActive(run), opened: ofNode(opened, node), more: ofNode(more, node) });
      if (outline) parts.push({ node, agent, outline });
    }
    for (const { node, agent, outline } of parts) {
      const view = viewOf(node, agent);
      const context = {
        open: (key, open) => (opened.set(`${node} ${key}`, open), draw()),
        ask(key, count, button) {
          const list = button.closest("ul");
          more.set(`${node} ${key}`, count);
          draw();
          // The button goes once there is nothing more to list: the keyboard goes on from the list.
          if (!button.isConnected) list.querySelector("button")?.focus();
        },
      };
      const label = parts.length > 1 ? run.workflow.nodes.find((item) => item.id === node).label : "";
      view.head.update(outline, agent === LEAD ? label : "", context);
      sync(view.list, outline.items, context);
      view.list.hidden = !outline.open;
    }
    const boxes = parts.map(({ node, agent }) => viewOf(node, agent).box);
    if (boxes.length !== element.children.length || boxes.some((box, index) => element.children[index] !== box)) element.replaceChildren(...boxes);
    element.hidden = !boxes.length;
    kept();
  }

  /** Remember what is at the top of what the user reads; the function returned puts it back there. */
  function place() {
    if (!element.scrollTop) return () => {};
    const top = element.getBoundingClientRect().top;
    const line = [...element.querySelectorAll(".run-plan-list > li")].find((li) => li.getBoundingClientRect().top >= top);
    const before = line?.getBoundingClientRect().top;
    return () => {
      if (line?.isConnected && line.offsetParent) element.scrollTop += line.getBoundingClientRect().top - before;
    };
  }

  let asking = null;
  let again = false;
  /** Ask for what changed; a call while one is on its way is answered by another after it. */
  function refresh() {
    if (asking) {
      again = true;
      return asking;
    }
    asking = (async () => {
      do {
        again = false;
        const seen = Object.entries(plans).map(([node, plan]) => `seen=${encodeURIComponent(`${node}:${plan.id}:${plan.changes}:${plan.seen}`)}`);
        const answer = await request("GET", `/api/runs/${runId}/plan${seen.length ? `?${seen.join("&")}` : ""}`).catch(() => null);
        if (!answer) continue;
        const merged = mergePlans(plans, answer.nodes);
        plans = merged.plans;
        if (merged.changed) draw();
        if (merged.acted) {
          acts = Object.entries(plans).flatMap(([node, plan]) => plannerActs(plan.records).map((act) => ({ node, act })));
          onActs();
        }
      } while (again);
    })().finally(() => (asking = null));
    return asking;
  }

  const timer = setInterval(() => {
    if (run?.status === "running" && run.workflow.nodes.some((node) => atWork(node.id))) refresh();
  }, POLL_MS);

  let shownAs = "";
  return {
    element,
    show(latest, wanted) {
      run = latest;
      targets = wanted;
      const key = JSON.stringify([targets, run.status, targets.map(({ node }) => atWork(node))]);
      if (key === shownAs) return;
      shownAs = key;
      draw();
    },
    refresh,
    stop: () => clearInterval(timer),
    acts: () => acts,
    nameOf: (node, session) => plans[node]?.agents.get(session)?.name ?? null,
  };
}
