// What the smart-planner tests share: the harness they open, whose lead has a planner, and the scripted model's
// answers for the agent and for its planner. Both run on the agent's model, so a script is a function of the request:
// a planner's request is known by its system prompt, and each side answers from a queue of its own. Not a test file.
import { call, calls, harness, say, systemText, toolNames, toolResults } from "../../../testing/index.mjs";
import { contextOptions, CORE, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import smartPlanner from "../feature.mjs";

/**
 * The agent has its planner from the start: what these tests ask of a planner needs no work before it starts. When it
 * starts is first-review.e2e.mjs's to test.
 */
export const FROM_THE_START = { plannerStartsAfterMinutes: 0 };

/**
 * The feature on a clock the test moves, from ten o'clock: `mount` is the feature, for `supervise`, `at("10:05", step)`
 * the step answered once the clock says that time, and `set("10:05")` moves it at once.
 * @param {import("node:test").TestContext} t
 */
export async function onClock(t) {
  const clock = await testClock(t, "2026-12-22T10:00:00Z");
  const set = (time) => clock.set(`2026-12-22T${time}:00Z`);
  return { path: clock.path, mount: withClock(smartPlanner, clock.path), set, at: (time, step) => ({ ...step, until: () => set(time) }) };
}

/** Whether a request is a planner's. */
export const isPlanner = (request) => /^You are the planner of one agent/.test(systemText(request));

/** Which agent a planner's request is about. */
export const plannerOf = (request) => /^You are the planner of one agent, ([^.]+)\./.exec(systemText(request))?.[1] ?? null;

/** Which job a planner's request gives. */
export const jobOf = (request) => /# Your job now: ([^\n]+)/.exec(systemText(request))?.[1] ?? null;

/** The review a planner reads: its first user message. */
export const reviewIn = (request) => {
  const { content } = request.body.messages.find((message) => message.role === "user");
  return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");
};

/** The text of a request's last message. */
export const lastText = (request) => {
  const { content } = request.body.messages.at(-1);
  return typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");
};

/** The text of every message of a request but the system prompt. */
export const wholeText = (request) => request.body.messages.filter((message) => message.role !== "system").map((message) => (typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join(""))).join("\n");

/** A task as a planner writes it. */
export const task = (title, more = {}) => ({ title, detail: `Do ${title.toLowerCase()} and see that it works.`, result: "change", ...more });

/** How a planner ends a review: naming when it looks again, or not. */
const finish = (minutes) => ({ name: "finish_review", args: minutes ? { after_minutes: minutes } : {} });

/** A planner's answer that writes the goal and the tasks. `finished`: what was done before; `minutes`: when it looks again. */
export const plan = (titles, { goal = "The work is done.", finished = [], minutes } = {}) =>
  calls([{ name: "set_goal", args: { goal } }, { name: "write_tasks", args: { finished, tasks: titles.map((title) => task(title)) } }, finish(minutes)]);

/** A planner's answer that changes nothing. */
export const goOn = (minutes) => calls([finish(minutes)]);

/** A planner's message to its agent. */
export const tell = (kind, line, minutes) => calls([{ name: "message_agent", args: { kind, line } }, finish(minutes)]);
export const letThrough = () => call("let_through", {});
export const done = (outcome) => call("task_done", { outcome });
/** A step of work. */
export const work = (text = "x") => call("write", { file_path: `${text}.txt`, content: text });

/**
 * Routes that answer an agent's requests from one queue and its planner's from another. Without `planner`, a planner
 * changes nothing at a step and lets every answer through.
 * @param {{ agent: Record<string, unknown[]>, planner?: Record<string, unknown[]> }} scripts  by model id
 */
export function routesOf({ agent, planner = {} }) {
  const queues = { agent: structuredCloneOf(agent), planner: structuredCloneOf(planner) };
  const take = (request) => {
    const side = isPlanner(request) ? "planner" : "agent";
    const queue = queues[side][request.model] ?? [];
    const step = queue.shift();
    if (step !== undefined) return typeof step === "function" ? step(request) : step;
    if (side === "planner") return /may the agent deliver/.test(jobOf(request)) ? letThrough() : /go on/.test(jobOf(request)) ? call("orient", { needed: "Nothing more." }) : goOn();
    throw new Error(`Nothing is scripted for the next request of ${request.model}.`);
  };
  return [{ match: () => true, respond: take }];
}

/** The queues, copied so that a test may read its own again; steps may be functions, so not cloned deeply. */
const structuredCloneOf = (scripts) => Object.fromEntries(Object.entries(scripts).map(([id, steps]) => [id, [...steps]]));

/**
 * A harness whose lead writes files and has a planner.
 * @param {import("node:test").TestContext} t
 * @param {{ lead?: unknown[], planner?: unknown[], options?: object }} scripts  the lead's answers and its planner's
 * @param {object} [spec]  over the harness's own; `features` besides those a planner needs; `mount`: the feature
 *   itself in place of its id, such as one on a test's clock
 */
export function supervise(t, { lead = [], planner = [], options = {}, others = {}, plannersOf = {} }, spec = {}) {
  const { options: more = {}, features = [], mount = "smart-planner", ...rest } = spec;
  return harness(t, {
    features: ["agent-definition", ...features, mount],
    agents: [{ tools: ["write"] }],
    options: { "smart-planner": { smartPlanner: true, ...FROM_THE_START, ...options }, ...more },
    routes: routesOf({ agent: { lead, ...others }, planner: { lead: planner, ...plannersOf } }),
    ...rest,
  });
}

/** A launch of an agent. */
export const launch = (agent, prompt) => call("subagent", { description: "a part", agent, prompt });

/** A harness whose lead launches `coder`, and `coder` launches `tester` when the depth allows. */
export const team = (t, scripts, spec = {}) =>
  supervise(t, scripts, {
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["write", "subagent"] }, { id: "tester", tools: ["write"] }],
    swarm: { subagents: { enabled: true, agentIds: ["coder", "tester"], parallel: 3, serial: null, stopOthers: false } },
    ...spec,
    features: ["subagents", "agent-messaging", ...(spec.features ?? [])],
    options: { ...spec.options, subagents: { maxDepth: 1, resumeChild: false, ...spec.options?.subagents } },
  });

/** The session of the first agent of an id that was launched. */
export const sessionOf = (h, agentId) => h.eventsOf("agent").find((event) => event.agentId === agentId && event.change === "started").session;

/** The tool results an agent's last request holds. */
export const resultsOf = (h, id = "lead") => toolResults(ownRequests(h, id).at(-1)).map((result) => result.text);

/** The features that compact an agent, and the options that make them do it under the checkpoint strategy. */
export const COMPACTING = [...CORE, "checkpoint-reset", "rolling-drop", "compaction-limits-and-refusals"];
export const compacting = (own = {}) => ({ features: COMPACTING, options: { ...contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, COMPACTING), ...own } });

/** A step whose arguments fill the agent's context. */
export const heavy = (name, chars = 6000) => call("write", { file_path: `${name}.txt`, content: `${name} ${"y ".repeat(chars / 2)}` });

/** `team` with a coder whose context is small enough to be compacted by a few heavy steps. */
export const smallTeam = (t, scripts, own = {}) =>
  team(t, scripts, { ...compacting(own), agents: [{ tools: ["subagent"] }, smallAgent({ id: "coder", tools: ["write"], contextWindow: 6000 }), { id: "tester", tools: ["write"] }] });

/** The requests of an agent's own, and those of its planner. */
export const ownRequests = (h, id = "lead") => h.requests(id).filter((request) => !isPlanner(request));
export const plannerRequests = (h, id = "lead") => h.requests(id).filter(isPlanner);

/** This feature's records in a session's log, one kind of them or all. */
export const records = (h, kind, session) => h.sessionEvents(session).filter((event) => event.type === "plugin:littlewhale/smart-planner" && (!kind || event.data.kind === kind)).map((event) => event.data);

export { call, calls, say, systemText, toolNames, toolResults };
