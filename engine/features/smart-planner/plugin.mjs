// The smart-planner feature's Cordis plugin, at the root of a node, so it sees the lead and every agent launched
// under it. It keeps the plan tree (tree.mjs) and, beside each supervised agent that has done enough work for one, a
// planner (planner.mjs). Until it starts, the agent works as one without a planner, and only its place in the tree and
// what it leaves are kept; an answer that goes to the person starts it at once. Once it has:
// - before a step (`agent/pre-step`, after the rest of the chain) it calls the planner when a review is due, or gives
//   the agent its orientation after a compaction, with a warning for a launched one, whose work goes back to its parent
//   after some compactions; the agent waits, and what it is told enters last;
// - after a tool call (`tools/post-execute`) it counts it, and, for a launch, gives the parent what the subagent left;
// - when an agent answers (`agent/turn-stopping`) it holds the answer until a rule or the planner lets it through.
// The agent's own task tools (tools-plugin.mjs) act through the service it provides, `littlewhaleSmartPlanner`, which
// also says which task an agent is on and since when. The rules are rules.mjs; what is said is texts.mjs.
//
// The tree's operations are `plugin:littlewhale/smart-planner` records (`kind: "plan"`) of the root session's log,
// folded by a session projection, so a node that restarts finds the tree again. What the planner and the harness did
// about an agent are records of that agent's own log, each with a line of `text`. The rest is kept in memory, by
// agent, and dropped when the agent is.
import { importDsh } from "../../runtime/dsh.mjs";
import { roleOf, textOf } from "../compaction-strategy/surface.mjs";
import { createClock } from "../date-time/clock.mjs";
import { placeIn } from "../environment-context/texts.mjs";
import { resultText, withNotice } from "../nudges/notices.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { askedText, entryText, isAsking } from "./chat.mjs";
import { decide } from "./decisions.mjs";
import { TASK_TOOLS } from "./feature.mjs";
import { createPlanner, tokensOf } from "./planner.mjs";
import { COMPACTION_HAPPENED, COMPACTION_SPLIT, deliveryHappened, HAPPENED, parentOf, requestHappened, requestsText, returnHappened, reviewText, SPLIT_ASKED, systemText, toolsOf } from "./planner-texts.mjs";
import { answerJudged, asksIn, gateOf, minutesOf, nextLook, oneLine, plannerStarts, reviewDue, startsWork, timesText } from "./rules.mjs";
import {
  askText, compactedText, currentText, cutText, firmText, helpText, leftText, orientationText, reasonText, refusedText, reviewLine, sentBackText, SOURCE, splitText, taskLine, taskOf, TOOL_ANSWERS, withLeft,
} from "./texts.mjs";
import { applyOp, currentTask, emptyTree, isPlanned, leftAlready, openTasks, todosOf } from "./tree.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-smart-planner";

/** The bridge, the model runtime, the live agents, the preset registry, and session projections. */
export const inject = ["littlewhale", "llm", "agents", "agentPresets", "sessionProjections"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/smart-planner";

/** The key of a tree's root agent: not its session's id, so a branch of a conversation keeps the plan. */
export const ROOT = "root";

/** The tool that launches a subagent. */
const LAUNCH = "subagent";

/** What a launch's result says of the subagent: its name and how it ended. */
const TASK_TAG = /<task id="([^"]+)" state="([^"]+)">/;

/** Characters of what an agent was asked that its planner, and an orientation, are given. */
const REQUEST_CHARS = 12_000;

/** The events that add a message to an agent's chat. */
const MESSAGE_EVENTS = new Set(["user/message", "assistant/message", "tool/result"]);

/** The type of the records that say how long a provider was away (offline-wait). */
const OFFLINE = "plugin:littlewhale/offline-wait";

/** Whether an event only replaces what is in the agent's context, as a compaction does. */
const replaces = (event) => event?.surfaceOp && typeof event.surfaceOp === "object" && event.surfaceOp.op === "replace";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, options: object, models: object, clockFile?: string, minuteMs?: number }} config
 *   `table`: which agents have a planner; `options`: the feature's options, the same for every agent; the last two are
 *   a test's own time
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord, pluginRecordOf }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const { options } = config;
  const clock = createClock(config.clockFile);
  const optionsOf = agentOptions(ctx, config.table);
  const supervised = (agent) => Boolean(agent) && optionsOf(agent).smartPlanner === true;
  const ask = await createPlanner(ctx, { models: config.models, options, minuteMs: config.minuteMs });

  const plans = await ctx.sessionProjections.register({
    key: "littlewhaleSmartPlanner",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value && typeof value.agents === "object" ? value : emptyTree()) },
    init: emptyTree,
    apply: (state, event) => {
      const record = pluginRecordOf(event);
      return record?.type === RECORD && record.data?.kind === "plan" ? applyOp(state, record.data.change) : state;
    },
  });

  /** Per tree, by its root's session: the tree, and what planning it has cost. */
  const trees = new Map();
  /** Per agent, by session (`memoryOf`). */
  const memories = new Map();
  /** How each subagent ended, by session, until its parent reads it: `{ split, text }` or `{ left }`. */
  const endings = new Map();
  /** Subagents whose launch returned before they ended. */
  const inBackground = new Set();

  const warn = (what, error) => process.stderr.write(`littlewhale-smart-planner: ${what}: ${error?.message ?? error}\n`);
  const message = (text, summary) => createUserMessage({ content: [{ type: "text", text }], source: { kind: SOURCE, form: "notice", summary } });
  const notice = (level, text) => ctx.littlewhale.emit("notice", { level, feature: "smart-planner", text });

  /** The session of the agent that launched an agent, or null. */
  const parentSession = (agent) => (agent.session.header?.parentSession ? String(agent.session.header.parentSession) : null);
  const keyOf = (agent) => (parentSession(agent) === null ? ROOT : String(agent.session.id));
  const rootOf = (agent) => {
    let root = agent;
    for (let parent = parentSession(root); parent; parent = parentSession(root)) {
      const next = ctx.agents.get(parent);
      if (!next) break;
      root = next;
    }
    return root;
  };

  /** The tree an agent's plan is in, read from its root's log the first time. */
  function treeOf(agent) {
    const root = rootOf(agent);
    const id = String(root.session.id);
    let entry = trees.get(id);
    if (!entry) {
      let tree = emptyTree();
      try {
        tree = plans.stateOf(root.session) ?? tree;
      } catch (error) {
        warn("could not read the plan", error);
      }
      trees.set(id, (entry = { session: root.session, tree, overhead: { reviews: 0, requests: 0, input: 0, output: 0 } }));
    }
    return entry;
  }

  /** Write a record in an agent's own log. */
  function note(agent, data) {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      warn(`could not record ${data.kind}`, error);
    }
  }

  /** What is kept of an agent while it lives; made at its first step, or found again when its session is continued. */
  function memoryOf(agent) {
    const id = String(agent.session.id);
    let memory = memories.get(id);
    if (memory) return memory;
    memory = {
      key: keyOf(agent),
      turn: null,
      /** Its step of the work in hand, from 1. */
      step: 0,
      /**
       * When the work in hand was asked for, moved on by the time nobody worked on it: between a turn that was stopped
       * and the next, and while the provider was away. Of a session continued, when the node opened again.
       */
      workSince: clock.now(),
      /** When its last turn ended, until the next one starts. */
      stoppedAt: null,
      /** Its calls in the work in hand. */
      workCalls: 0,
      /** In the work in hand: whether it ran a tool, whether its planner has started, and whether that has looked at it. */
      worked: false,
      planned: isPlanned(nodeOf(agent)),
      looked: isPlanned(nodeOf(agent)),
      /** What it is told about where it works. */
      place: "",
      /** Whether it ran a tool in this turn, and whether its last reply was cut by the output limit. */
      acted: false,
      cut: false,
      /** Whether the next turn goes on with the work of this one, whose reply was cut. */
      goesOn: false,
      /** Its chat as its planner reads it, and how many older messages are not kept. */
      chat: [],
      chatTokens: 0,
      forgotten: 0,
      /** Since the last review: its calls, the time, and whether the user wrote. Reviews that failed in a row. */
      calls: 0,
      since: clock.now(),
      spoke: false,
      failures: 0,
      /** The current task: which, the calls on it, those since the planner was asked to split it, and corrections. */
      task: null,
      taskCalls: 0,
      splitCalls: 0,
      corrections: 0,
      /** Its answers: refused by rule, tried since a task ended, and sent back in a row with nothing done between. */
      refusals: 0,
      tries: 0,
      held: 0,
      /** Its context was cut and it has not been told where it is. */
      compacted: false,
      /** Of a launched agent: a compaction not counted yet, and one it has not been warned of. */
      uncounted: false,
      unwarned: false,
      /** Its current task as it was last told. */
      told: null,
      reviews: 0,
      /** The review under way: an agent's reviews never run at once. */
      running: Promise.resolve(),
    };
    memories.set(id, memory);
    for (const item of agent.session.deriveMessages()) {
      memory.place = placeIn(item) ?? memory.place;
      remember(memory, item);
    }
    memory.task = currentTask(nodeOf(agent))?.id ?? null;
    return memory;
  }

  const entryOf = (item) => {
    const text = entryText(item, options.plannerResultChars);
    return text ? { text, tokens: tokensOf(text) + 1 } : null;
  };

  /** Add a message to an agent's chat, forgetting the oldest once they are more than a planner could ever read. */
  function remember(memory, item) {
    const entry = entryOf(item);
    if (!entry) return;
    memory.chat.push(entry);
    memory.chatTokens += entry.tokens;
    while (memory.chatTokens > options.plannerWindowTokens && memory.chat.length > 1) {
      memory.chatTokens -= memory.chat.shift().tokens;
      memory.forgotten += 1;
    }
  }

  /** The tools an agent works with, its task tools aside: those its latest request offered. */
  const toolsOfAgent = (agent) => (agent.session.requestHeader()?.tools ?? []).filter((tool) => !TASK_TOOLS.includes(tool.name));

  /** Time nobody worked: neither an agent's work nor the time since its last review has grown by it. */
  function leaveOut(memory, ms) {
    const now = clock.now();
    memory.workSince = Math.min(now, memory.workSince + ms);
    memory.since = Math.min(now, memory.since + ms);
  }

  /** The time a provider was away from an agent, which is not its work, nor that of the agents that wait for it. */
  function leaveOutWait(session, ms) {
    for (let id = session; id; ) {
      const memory = memories.get(id);
      if (memory) leaveOut(memory, ms);
      const agent = inBackground.has(id) ? null : ctx.agents.get(id);
      id = agent ? parentSession(agent) : null;
    }
  }

  /** After how many compactions an agent's work goes back to the one that launched it; null for the lead, or with no limit. */
  const returnsAt = (node) => (node.parent === null ? null : options.compactionsBeforeReturn);

  /** Whether an agent was told, after a compaction, to give back what it cannot finish. */
  const warned = (node) => returnsAt(node) !== null && node.compactions > 0;

  const nodeOf = (agent) => treeOf(agent).tree.agents[keyOf(agent)] ?? null;

  /** The task an agent's planner has it on. Before that has started, a plan there is belongs to earlier work. */
  const taskNow = (agent) => (supervised(agent) && memories.get(String(agent.session.id))?.planned ? currentTask(nodeOf(agent)) : null);

  /** Set when an agent's planner looks again. */
  const lookAgain = (agent, { named = null, idle = false } = {}) => change(agent, [{ op: "review", minutes: nextLook({ named, idle, last: nodeOf(agent).review.minutes }, options) }]);

  /** Apply operations to an agent's plan, record them, and follow what they change for the agent. */
  function change(agent, ops) {
    const entry = treeOf(agent);
    const key = keyOf(agent);
    const memory = memories.get(String(agent.session.id));
    const before = entry.tree.agents[key]?.tasks;
    for (const op of ops) {
      const ending = op.op === "mark" && memory && op.task === currentTask(entry.tree.agents[key])?.id;
      const full = { ...op, ...(ending ? { calls: memory.taskCalls } : {}), agent: key, at: clock.now() };
      entry.tree = applyOp(entry.tree, full);
      try {
        appendPluginRecord(entry.session, RECORD, { kind: "plan", change: full });
      } catch (error) {
        warn(`could not record the plan's ${op.op}`, error);
      }
      const node = entry.tree.agents[key];
      if (op.op === "mark") note(agent, { kind: "task", task: op.task, status: op.status, text: taskLine(node.name, node.tasks.find((task) => task.id === op.task), node) });
    }
    const node = entry.tree.agents[key];
    if (memory && currentTask(node)?.id !== memory.task) Object.assign(memory, { task: currentTask(node)?.id ?? null, taskCalls: 0, splitCalls: 0, corrections: 0, refusals: 0, tries: 0 });
    if (node.tasks !== before && node.tasks.length) {
      try {
        // What draws an agent's plan draws this one; the agent has no tool that writes it.
        agent.session.append("todo/write", { todos: todosOf(node) });
      } catch (error) {
        warn("could not show the plan", error);
      }
    }
    return node;
  }

  /** The agent's node, made when it starts, tied to the task its parent is on. */
  function open(agent) {
    const known = nodeOf(agent);
    if (known) return known;
    const parent = parentSession(agent) === null ? null : ctx.agents.get(parentSession(agent));
    const above = parent ? nodeOf(parent) : null;
    const serving = above && taskNow(parent);
    const instance = ctx.get("littlewhaleAgents")?.instanceOf(agent);
    return change(agent, [{ op: "open", name: instance?.name ?? "the agent", parent: above?.agent ?? (parent ? keyOf(parent) : null), serves: serving ? { agent: above.agent, task: serving.id } : null }]);
  }

  /** The current task as told to an agent, to know whether it reads otherwise now. */
  const tellingOf = (node) => (currentTask(node) ? `${currentTask(node).id}\n${taskOf(currentTask(node))}` : null);

  /**
   * Run one review of an agent. The caller holds the agent.
   * @returns {Promise<{ end: object | null, says: { kind: string, line: string }[], error: string | null, decided: object[] }>}
   */
  async function reviewOf(agent, { kind, why, happened, entering = [], signal }) {
    const memory = memoryOf(agent);
    const previous = memory.running;
    const turn = Promise.withResolvers();
    memory.running = turn.promise;
    await previous;
    try {
      const entry = treeOf(agent);
      const node = nodeOf(agent);
      memory.reviews += 1;
      const number = memory.reviews;
      note(agent, { kind: "reviewing", review: kind, why, activity: `Planner reviewing ${node.name}` });
      const started = Date.now();
      // Tasks still open from earlier work are a plan to judge an answer by.
      const planless = !isPlanned(node) && !openTasks(node).length;
      const tools = toolsOf(kind, { child: node.parent !== null, planless, counted: returnsAt(node) !== null });
      const offered = tools.map((tool) => tool.name);
      const state = { acted: memory.acted };
      const says = [];
      const result = await ask({
        agent,
        name: node.name,
        system: systemText(kind, { name: node.name, parent: parentOf(node, entry.tree), tools: toolsOfAgent(agent), place: memory.place, planless }),
        text: reviewText({ tree: entry.tree, node, calls: memory.taskCalls, now: clock.now(), happened, requestChars: Math.min(REQUEST_CHARS, options.plannerWindowTokens), returnsAt: returnsAt(node) }),
        chat: [...memory.chat, ...entering.map(entryOf).filter(Boolean)],
        forgotten: memory.forgotten,
        tools,
        mustEnd: kind !== "step",
        act(tool, args) {
          const outcome = decide({ node: nodeOf(agent), tool, args, offered, most: node.parent === null ? null : options.mostOpenTasks, review: state });
          if (outcome.ops.length) change(agent, outcome.ops);
          if (outcome.say) says.push(outcome.say);
          return outcome;
        },
        signal,
      });
      const { overhead } = entry;
      overhead.reviews += 1;
      overhead.requests += result.requests;
      overhead.input += result.usage.input;
      overhead.output += result.usage.output;
      const { end, ...shown } = result;
      const data = { kind: "review", review: kind, why, reason: reasonText(why), number, ...shown, ms: Date.now() - started, overhead: { ...overhead } };
      note(agent, { ...data, text: reviewLine({ name: node.name, ...data }) });
      return { ...result, says };
    } finally {
      turn.resolve();
    }
  }

  /** Stop a subagent, whose parent is told to launch its work again in parts (`compacted`: for its compactions). */
  function split(agent, end, { answering = false } = {}) {
    const node = nodeOf(agent);
    const text = splitText(node, end);
    change(agent, [{ op: "ended", how: "split" }]);
    const reader = node.parent === ROOT ? "The lead" : "Whoever launched it";
    if (end.compacted) {
      const why = `its context was compacted ${timesText(node.compactions)}`;
      note(agent, { kind: "split", why, parts: end.parts, compactions: node.compactions, text: `${node.name} was stopped, as ${why}. ${reader} is told to launch its work again, divided: ${end.parts.map(oneLine).join("; ")}` });
      notice("warn", `${node.name} was stopped: ${why}, so its work is too much for one agent. ${reader} is told what it finished and to launch the rest again, divided.`);
    } else {
      note(agent, { kind: "split", why: end.why, parts: end.parts, text: `${node.name} was stopped by its planner, to be split into ${end.parts.length}: ${end.why}` });
      notice("warn", `${node.name} was stopped by its planner: its work is too much for one agent (${end.why}). ${reader} is told to launch it again in ${end.parts.length} parts.`);
    }
    handOver(agent, { split: true, text });
    if (answering) return;
    const parent = ctx.agents.get(parentSession(agent));
    try {
      ctx.get("subagents").interrupt(agent.session.id, { kind: "ancestor", agent: parent });
    } catch (error) {
      warn(`could not stop ${node.name}`, error);
    }
  }

  /** Keep how a subagent ended for its parent, whose launch gives it; one launched in the background is told now. */
  function handOver(agent, ending) {
    const id = String(agent.session.id);
    if (!inBackground.has(id)) return endings.set(id, ending);
    const said = ending.split ? ending.text : ending.left && `${nodeOf(agent).name} leaves this to you.\n\n${ending.left}`;
    const parent = ctx.agents.get(parentSession(agent));
    if (said && parent) parent.inject(message(said, "What a subagent leaves"));
    return undefined;
  }

  /** The planner's messages to an agent after a review, as one text, or null when it has nothing to tell. */
  function tellingAfter(agent, says) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    const lines = says.map(({ kind, line }) => ({ help: helpText, ask: askText, firm: firmText })[kind](line, node));
    const telling = tellingOf(node);
    if (telling && telling !== memory.told) lines.push(currentText(node));
    memory.told = telling;
    // Help is not a correction: the agent is where it should be.
    memory.corrections += says.filter(({ kind }) => kind !== "help").length;
    return lines.length ? lines.join("\n\n") : null;
  }

  /** The review before a step: what the agent is told, if anything. */
  async function beforeStep(agent, due, entering, signal) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    const numbers = { minutes: minutesOf(clock.now() - (due.why === "start" ? memory.workSince : memory.since)), calls: memory.workCalls, taskCalls: memory.taskCalls, corrections: memory.corrections };
    const happened = `${HAPPENED[due.why](numbers)}${due.split ? ` ${node.parent === null ? SPLIT_ASKED.root : SPLIT_ASKED.child}` : ""}`;
    const planOf = () => JSON.stringify([nodeOf(agent).goal, nodeOf(agent).tasks]);
    const before = planOf();
    const result = await reviewOf(agent, { kind: "step", why: due.why, happened, entering, signal });
    const tell = () => {
      const text = tellingAfter(agent, result.says);
      if (text) note(agent, { kind: "told", what: result.says.at(-1)?.kind ?? "task", message: text, text: `${node.name} was told by its planner: ${text}` });
      return text;
    };
    // A planner whose provider is away is waited for (planner.mjs): what ends here is a failure that waiting does not cure.
    if (result.error) {
      memory.failures += 1;
      if (memory.failures === 1) notice("warn", `The planner of ${node.name} failed at review ${memory.reviews}: ${result.error}. ${node.name} goes on, and it is tried again.`);
      // What it had said to the agent before it failed holds: nothing says it again.
      return result.says.length ? tell() : null;
    }
    Object.assign(memory, { looked: true, calls: 0, since: clock.now(), spoke: false, failures: 0, ...(due.split ? { splitCalls: 0, corrections: 0 } : {}) });
    if (result.end?.how === "split") {
      split(agent, result.end);
      return null;
    }
    lookAgain(agent, { named: result.end?.minutes, idle: !result.says.length && planOf() === before });
    return tell();
  }

  /** What an agent whose context was cut is told, its planner's words in it unless the planner failed. */
  async function orient(agent, entering, signal) {
    const memory = memoryOf(agent);
    const happened = returnsAt(nodeOf(agent)) === null ? COMPACTION_HAPPENED : `${COMPACTION_HAPPENED} ${COMPACTION_SPLIT}`;
    const result = await reviewOf(agent, { kind: "compaction", why: "compaction", happened, entering, signal });
    memory.compacted = false;
    if (result.end?.how === "split") {
      split(agent, result.end);
      return null;
    }
    const node = nodeOf(agent);
    // What it was asked is given again only when the compaction took it: the strategy may have kept it.
    const seen = [...agent.session.deriveMessages(), ...entering].map(textOf);
    seen.push(ctx.get("littlewhaleCheckpoint")?.blockOf(agent)?.text ?? "");
    const lost = node.requests.some((request) => !seen.some((text) => text.includes(request.slice(0, 200))));
    const text = orientationText(node, { needed: result.end?.needed ?? "", keep: result.end?.keep ?? "", asked: lost ? requestsText(node.requests, REQUEST_CHARS) : null });
    memory.told = tellingOf(node);
    note(agent, { kind: "told", what: "orientation", planned: !result.error, message: text, text: `${node.name} was oriented after its context was cut${result.error ? `, without its planner (${result.error})` : ""}: ${text}` });
    return text;
  }

  /** Count a compaction of an agent, and say whether its work goes back now. Several before one step are one. */
  function goesBack(agent) {
    const memory = memoryOf(agent);
    const limit = returnsAt(nodeOf(agent));
    const fresh = memory.uncounted;
    memory.uncounted = false;
    if (limit === null) return false;
    if (fresh) {
      memory.unwarned = true;
      change(agent, [{ op: "compacted" }]);
    }
    return memory.unwarned && nodeOf(agent).compactions >= limit;
  }

  /**
   * End an agent whose context was compacted too often: its parent reads what is done, and what is left as parts. Its
   * planner says both from the chat as it stands, in the request the orientation would have taken: the plan is as old as
   * its last review. When that fails they are what there is: the open tasks of the plan, or without one its brief.
   */
  async function giveBack(agent, entering, signal) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    // Before its planner has started, tasks still open are of earlier work.
    const open = memory.planned ? openTasks(node).map(taskOf) : [];
    const { end } = await reviewOf(agent, { kind: "return", why: "return", happened: returnHappened(node.compactions), entering, signal });
    Object.assign(memory, { compacted: false, unwarned: false });
    if (end?.parts.length) split(agent, { parts: end.parts, done: end.done, compacted: true });
    else if (open.length) split(agent, { parts: open, undivided: "plan", compacted: true });
    else split(agent, { parts: [requestsText(node.requests, REQUEST_CHARS)], undivided: "request", compacted: true });
  }

  /** What an agent is told before it goes on, with the warning of a compaction after it. */
  function withWarning(agent, text) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    // One that was just stopped goes on no more.
    if (!memory.unwarned || node.closed === "split") return text;
    memory.unwarned = false;
    const warning = compactedText(node);
    note(agent, { kind: "told", what: "compacted", compactions: node.compactions, message: warning, text: `${node.name} was warned that its context has been compacted ${timesText(node.compactions)}: ${warning}` });
    return text ? `${text}\n\n${warning}` : warning;
  }

  /** Do something for an agent that must never end its work: what goes wrong is told, and the agent goes on. */
  async function guarded(what, signal, work) {
    try {
      return await work();
    } catch (error) {
      // A turn that was stopped ends by itself once its hook returns.
      if (!signal.aborted) warn(what, error);
      return null;
    }
  }

  /** What an agent is told before its next step, if anything. */
  async function onStep(agent, turn, entering, signal) {
    open(agent);
    const memory = memoryOf(agent);
    if (memory.turn !== turn) {
      if (memory.stoppedAt !== null) leaveOut(memory, clock.now() - memory.stoppedAt);
      Object.assign(memory, { turn, stoppedAt: null }, memory.goesOn ? { goesOn: false } : { acted: false, held: 0 });
    }
    const asked = entering.filter(isAsking).map(askedText).filter(Boolean);
    if (asked.length) {
      if (startsWork(nodeOf(agent))) Object.assign(memory, { step: 0, workSince: clock.now(), workCalls: 0, worked: false, planned: false, looked: false, compacted: false });
      change(agent, asked.map((text) => ({ op: "request", text })));
      if (memory.looked) memory.spoke = true;
    }
    memory.step += 1;
    memory.planned ||= plannerStarts({ worked: clock.now() - memory.workSince, calls: memory.workCalls }, options);
    if (goesBack(agent)) {
      await giveBack(agent, entering, signal);
      return null;
    }
    return withWarning(agent, memory.planned ? await fromPlanner(agent, entering, signal) : null);
  }

  /** What an agent's planner tells it before a step: where it is after a compaction, or what a review that is due says. */
  async function fromPlanner(agent, entering, signal) {
    const memory = memoryOf(agent);
    if (memory.compacted) return orient(agent, entering, signal);
    const work = { looked: memory.looked, calls: memory.calls, since: memory.since, taskCalls: memory.splitCalls, corrections: memory.corrections, spoke: memory.spoke, failures: memory.failures };
    const due = reviewDue({ node: nodeOf(agent), work, now: clock.now(), options });
    return due ? beforeStep(agent, due, entering, signal) : null;
  }

  ctx.on(
    "agent/pre-step",
    async (payload, next) => {
      const decision = await next();
      const { agent, turn, signal } = payload;
      if (decision?.kind !== "enter" || !supervised(agent)) return decision;
      watchAnswers();
      const text = await guarded("could not plan a step, which goes on", signal, () => onStep(agent, turn, decision.messages, signal));
      return text ? { ...decision, messages: [...decision.messages, message(text, "From the planner")] } : decision;
    },
    { prepend: true },
  );

  // A compaction in the middle of a step, after the provider found the prompt too long, sends the request again with no
  // step before it: the agent is told where it is in that very request.
  ctx.on(
    "agent/request",
    async (payload, next) => {
      const request = await next();
      const { agent, signal } = payload;
      const memory = supervised(agent) && memories.get(String(agent.session.id));
      if (!memory || !(memory.compacted || memory.uncounted)) return request;
      const text = await guarded("could not say where an agent is", signal, async () => {
        if (goesBack(agent)) return giveBack(agent, [], signal);
        return withWarning(agent, memory.compacted ? await orient(agent, [], signal) : null);
      });
      if (text && !signal.aborted) agent.session.append("user/message", message(text, "From the planner"), { surfaceOp: "append" });
      return request;
    },
    { prepend: true },
  );

  ctx.on("session/event", (session, event) => {
    if (event?.type === OFFLINE && event.data?.waitedMs) leaveOutWait(String(session.id), event.data.waitedMs);
    const memory = memories.get(String(session.id));
    if (!memory) return;
    // An agent whose planner has not started goes on after a compaction as any other does.
    if (event?.type === "plugin:littlewhale/compaction-strategy" && event.data?.changed) Object.assign(memory, { compacted: memory.planned, uncounted: true });
    try {
      if (event?.type === "turn/end") memory.stoppedAt = clock.now();
      if (!MESSAGE_EVENTS.has(event?.type) || replaces(event)) return;
      const item = session.deriveEventMessage(event);
      memory.place = placeIn(item) ?? memory.place;
      remember(memory, item);
    } catch (error) {
      warn(`could not follow ${event.type}`, error);
    }
  });

  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    const memory = memories.get(String(agent.session.id));
    if (!memory) return;
    if (frame.type === "start") memory.cut = false;
    else if (frame.type === "chunk" && frame.chunk.type === "finish") memory.cut = frame.chunk.reason?.kind === "max-tokens";
  });

  /** The launch's result as the parent reads it: what the subagent left, or, when it was stopped, how to go on. */
  function afterLaunch(agent, decision, result) {
    const [, taskName, state] = TASK_TAG.exec(resultText(decision, result)) ?? [];
    const registry = ctx.get("littlewhaleAgents");
    const session = taskName && (registry?.launchedByName?.(taskName) ?? registry?.byName(taskName))?.session;
    if (!session) return decision;
    if (state === "running" || state === "waiting") {
      // It has not taken its first step, so it has no plan yet.
      inBackground.add(session);
      return decision;
    }
    const node = treeOf(agent).tree.agents[session];
    if (!node) return decision;
    let ending = endings.get(session);
    endings.delete(session);
    if (ending?.split) return { ...decision, kind: "accept", content: [{ type: "text", text: ending.text }] };
    if (!ending) {
      // It ended without its answer having been judged: stopped, or its turn failed. What it left is given all the same.
      ending = { left: leftText(node) };
      if (!node.closed) endChild(agent, session);
    }
    if (!ending.left) return decision;
    return withNotice({ decision, result, text: `\n\n${taskName} leaves this to you.\n\n${ending.left}`, placement: "tool-result" });
  }

  /** Close the plan of a subagent that ended without delivering. Its session may be gone, so its parent's tree is used. */
  function endChild(agent, session) {
    const entry = treeOf(agent);
    const full = { op: "ended", how: "stopped", agent: session, at: clock.now() };
    entry.tree = applyOp(entry.tree, full);
    try {
      appendPluginRecord(entry.session, RECORD, { kind: "plan", change: full });
    } catch (error) {
      warn("could not record a subagent's end", error);
    }
  }

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const { agent } = exec;
    if (!agent || exec.parent !== undefined) return decision;
    // An agent without a planner is still told what one it launched leaves.
    if (!supervised(agent)) return exec.name === LAUNCH ? afterLaunch(agent, decision, result) : decision;
    const memory = memoryOf(agent);
    memory.acted = true;
    memory.worked = true;
    memory.held = 0;
    // Its own task tools are no work on the task.
    if (!TASK_TOOLS.includes(exec.name)) {
      memory.calls += 1;
      memory.workCalls += 1;
      memory.taskCalls += 1;
      memory.splitCalls += 1;
    }
    return exec.name === LAUNCH ? afterLaunch(agent, decision, result) : decision;
  });

  /** Send an agent back to work instead of delivering its answer. */
  function hold(agent, by, text) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    memory.held += 1;
    memory.told = tellingOf(node);
    note(agent, { kind: "held", by, message: text, ...(memory.cut ? { turnContinues: true } : {}), text: `The answer of ${node.name} was held by ${by === "rule" ? "a rule" : "its planner"} (try ${memory.tries}, ${openTasks(node).length} tasks open): ${text}` });
    const back = message(text, by === "rule" ? "Not finished yet" : "Sent back by the planner");
    // A turn with a cut reply counts as cut to its end, and stops after each step. So the work goes on in a new one.
    if (memory.cut) {
      memory.goesOn = true;
      agent.followup(back);
    } else agent.steer(back);
  }

  /** Let an agent's answer go to its parent, with what it leaves. */
  function deliver(agent, { how, text, error }) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    // One that goes as it is says nothing of tasks: they are those of earlier work, already given.
    const left = leftText(node, { reviewed: how !== "unreviewed", open: how === "as-is" ? [] : openTasks(node) });
    const tasks = Object.fromEntries(["done", "cancelled", "blocked"].map((status) => [status, node.tasks.filter((task) => task.status === status).length]));
    const line = `The answer of ${node.name} was delivered (${how}, step ${memory.step}): ${tasks.done} tasks done, ${tasks.cancelled} dropped, ${tasks.blocked} blocked, ${openTasks(node).length} open, ${node.pending.length} items waiting.`;
    // The answer to the user is the turn's text as this record gives it: with what waits for them after it.
    const turnEnd = node.parent === null && left ? { turnEnd: { reason: memory.cut ? "max-tokens" : "completed", text: withLeft(text, left) } } : {};
    note(agent, { kind: "delivery", how, tasks: { ...tasks, open: openTasks(node).length }, left, text: line, ...turnEnd });
    if (how === "stuck" || how === "unreviewed") notice("warn", `${line}${how === "stuck" ? " It answered again and again without working, so its answer goes as it is." : ` Its planner failed: ${error}.`}`);
    else if (how === "reviewed" && node.parent === null && node.tasks.length) notice("info", line);
    change(agent, [{ op: "delivered" }]);
    if (node.parent !== null) handOver(agent, { left });
    Object.assign(memory, { refusals: 0, tries: 0, held: 0 });
  }

  /** The gate every final answer passes. */
  async function onAnswer({ agent, signal }) {
    // Another feature already sent the agent on: this answer ends nothing.
    if (!supervised(agent) || agent.inbox.nextStep.length) return;
    const memory = memories.get(String(agent.session.id));
    const node = memory && nodeOf(agent);
    if (!node) return;
    const last = agent.session.deriveMessages().findLast((item) => roleOf(item) === "assistant");
    // A turn a tool ended (a refused approval, a structured answer) is no answer of the agent's.
    if (!memory.cut && last?.content.some((block) => block.type === "tool-call")) return;
    const text = last ? textOf(last) : "";
    const count = openTasks(node).length;
    // Before its planner has started, tasks still open are of earlier work, and no rule holds an answer for them.
    const gate = gateOf({ judged: answerJudged({ planned: memory.planned, parent: node.parent }), worked: memory.worked, acted: memory.acted, open: memory.planned ? count : 0, refusals: memory.refusals, held: memory.held, cut: memory.cut, asks: asksIn(text), warned: warned(node) }, options);
    // An answer nobody judges. Of an agent that only talked nothing is recorded but that this piece of work has ended.
    const asIs = () => {
      if (memory.acted || leftText(node)) deliver(agent, { how: "as-is", text });
      else change(agent, [{ op: "delivered" }]);
    };
    if (gate === "pass") return asIs();
    memory.tries += 1;
    if (gate === "stuck") return deliver(agent, { how: "stuck", text });
    if (gate === "refuse") {
      if (!memory.cut) memory.refusals += 1;
      return hold(agent, "rule", memory.cut ? cutText(node) : refusedText(node));
    }
    // Judging an answer starts the planner, and is its first look: the next one is due by the minutes from here.
    memory.planned = true;
    const result = await reviewOf(agent, { kind: "delivery", why: "delivery", happened: deliveryHappened({ open: count, worked: memory.worked, acted: memory.acted, again: memory.tries, warned: warned(node) }), signal });
    if (result.error && !count && !memory.acted) return asIs();
    // With a planner that failed, work known to be open is held by the rule, up to the answers in a row that let any through.
    if (result.error && count && memory.acted && !warned(node)) return hold(agent, "rule", refusedText(nodeOf(agent)));
    if (result.error) return deliver(agent, { how: "unreviewed", text, error: result.error });
    Object.assign(memory, { looked: true, calls: 0, since: clock.now(), spoke: false });
    if (result.end.how === "split") return split(agent, result.end, { answering: true });
    if (result.end.how === "back") {
      memory.corrections += 1;
      lookAgain(agent);
      const back = nodeOf(agent);
      notice("info", `The planner of ${node.name} sent it back (review ${memory.reviews}, ${openTasks(back).length} tasks open): ${result.end.message}`);
      return hold(agent, "planner", sentBackText(result.end.message, back));
    }
    // Talk with the user goes to the user, and the plan stays as it is, with the work still to do.
    const still = openTasks(nodeOf(agent)).length;
    if (!memory.acted && !still) return asIs();
    if (!memory.acted && node.parent === null) return undefined;
    return deliver(agent, { how: "reviewed", text });
  }

  // Registered at the first step rather than here, so that it comes after the other features' listeners: one that
  // sends the agent on (a nudge, a retry) does so before the answer is judged.
  let watching = false;
  function watchAnswers() {
    if (watching) return;
    watching = true;
    ctx.on("agent/turn-stopping", async (payload) => {
      await guarded("could not judge an answer, which goes through", payload.signal, () => onAnswer(payload));
    });
  }

  ctx.on("agent/disposed", ({ agent }) => {
    const id = String(agent.session.id);
    memories.delete(id);
    inBackground.delete(id);
    if (parentSession(agent) === null) trees.delete(id);
  });

  /** Ask an agent's planner about its current task, for one of its tools. */
  async function request(agent, kind, given, signal) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    const task = currentTask(node);
    if (!task || !memory.planned) return TOOL_ANSWERS.nothingToAsk;
    const result = await reviewOf(agent, { kind, why: kind, happened: requestHappened[kind](given), signal });
    const told = (text) => {
      memory.told = tellingOf(nodeOf(agent));
      return text;
    };
    if (result.error) return told(TOOL_ANSWERS.unanswered(nodeOf(agent)));
    if (result.end.how === "refused") {
      memory.corrections += 1;
      lookAgain(agent);
      return told(TOOL_ANSWERS.refused(result.end.why, nodeOf(agent)));
    }
    if (kind === "change") return told(TOOL_ANSWERS.changed(nodeOf(agent)));
    return told(TOOL_ANSWERS.ended("Dropped", task, change(agent, [{ op: "mark", task: task.id, status: "cancelled", outcome: oneLine(given.reason) }])));
  }

  /** End an agent's current task and tell it the next one. */
  function end(agent, status, outcome, word) {
    const memory = memoryOf(agent);
    const node = nodeOf(agent);
    const task = currentTask(node);
    if (!memory.planned || !node.tasks.length) return TOOL_ANSWERS.nothingToReport(node);
    if (!task) return TOOL_ANSWERS.finished(node);
    const line = oneLine(outcome);
    const after = change(agent, [{ op: "mark", task: task.id, status, outcome: line }]);
    memory.told = tellingOf(after);
    // What was left for the parent is kept whole in its list; what was done is told in the answer.
    return `${status === "done" && line !== outcome.replace(/\s+/g, " ").trim() ? TOOL_ANSWERS.shortened(after) : ""}${TOOL_ANSWERS.ended(word, task, after)}`;
  }

  ctx.provide("littlewhaleSmartPlanner", {
    /**
     * The task an agent is on, or null when it has none, or no planner at work.
     * @param {object} agent
     * @returns {{ id: number, title: string, startedAt: number } | null}
     */
    currentTask(agent) {
      const task = taskNow(agent);
      return task && { id: task.id, title: task.title, startedAt: task.startedAt };
    },
    /** The agent's own tools, each resolving with what the agent reads (tools-plugin.mjs). */
    tools: {
      task_done: async (agent, { outcome }) => end(agent, "done", outcome, "Done"),
      task_cancel_request: (agent, { reason }, signal) => request(agent, "cancel", { reason }, signal),
      task_change_request: (agent, { change: wanted, reason }, signal) => request(agent, "change", { change: wanted, reason }, signal),
      async leave_pending(agent, { item, blocks_task: blocks }) {
        const task = taskNow(agent);
        // Left again, it is kept once; a task that it blocks ends all the same, under the item as it was first left.
        const left = leftAlready(nodeOf(agent), item);
        if (left) return blocks && task ? end(agent, "blocked", left.text, "Left") : TOOL_ANSWERS.alreadyLeft(nodeOf(agent), task);
        const node = change(agent, [{ op: "leave", text: item }]);
        note(agent, { kind: "left", item, blocks, text: `${node.name} leaves for ${node.parent === null ? "the user" : "its parent"}: ${item}` });
        return blocks && task ? end(agent, "blocked", item, "Left") : TOOL_ANSWERS.noted(node, task);
      },
    },
  });
}
