// The smart-planner feature: an agent's goal, tasks, and progress are kept outside it, by a planner beside it and by
// rules of the harness, so that the agent spends itself on its current task. It mounts the root plugin (plugin.mjs)
// and gives each supervised agent its four task tools (tools-plugin.mjs). It is off in every preset.
import { declaredModels } from "../output-token-cap/feature.mjs";
import { optionTable } from "../token-budget/agents.mjs";

/** The plugins' file URLs, as the patch names them. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;
export const TOOLS_PLUGIN = new URL("./tools-plugin.mjs", import.meta.url).href;

/** The tools a supervised agent is given. */
export const TASK_TOOLS = ["task_done", "task_cancel_request", "task_change_request", "leave_pending"];

/**
 * Whether an agent has a planner: its `smartPlanner`, else the harness's.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {{ id: string }} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options, as a family's compile gets them
 * @returns {boolean}
 */
export function plannerOf(definition, agent, options) {
  return Boolean({ smartPlanner: false, ...options?.["smart-planner"], ...definition.agentOptions?.[agent.id]?.["smart-planner"] }.smartPlanner);
}

const WHEN = { option: "smartPlanner", is: [true] };
const same = (value) => ({ littlewhale: value, deepseek: value, kilo: value, unsloth: value });
const option = (declaration, value) => ({ ...declaration, when: WHEN, presets: same(value) });

/** The plugin's names for the options whose own say more to a person than the rules need. */
const pluginOptions = (options) => ({
  startsAfterMinutes: options.plannerStartsAfterMinutes,
  startsAfterCalls: options.plannerStartsAfterCalls,
  reviewAfterMinutes: options.reviewAfterMinutes,
  longestMinutes: options.longestUnreviewedMinutes,
  ruleRefusals: options.answersRefusedByRule,
  stuckAnswers: options.answersWithoutWork,
  callsBeforeSplit: options.callsBeforeSplit,
  correctionsBeforeSplit: options.correctionsBeforeSplit,
  mostOpenTasks: options.mostOpenTasks,
  compactionsBeforeReturn: options.compactionsBeforeReturn,
  plannerWindowTokens: options.plannerWindowTokens,
  plannerReplyTokens: options.plannerReplyTokens,
  plannerResultChars: options.plannerResultChars,
  plannerThinking: options.plannerThinking,
  plannerRetries: options.plannerRetries,
  plannerTimeoutMinutes: options.plannerTimeoutMinutes,
});

export default {
  id: "smart-planner",
  title: "Smart Planner",
  summary: "A planner beside each agent that holds its goal and its tasks, tells it one task at a time, and reads its answer before it is delivered.",
  options: [
    {
      id: "smartPlanner",
      kind: "toggle",
      perAgent: true,
      label: "Smart Planner",
      help: "Whether the agent has a planner of its own. The planner writes the goal and the tasks as the work shows them, the agent is told one task at a time and reports it, its answer is held while there is work it can still do, and after its context is compacted it is told where it is. For long work with small models: it starts only once the work has taken some minutes or tool calls. Each review is a model request more.",
      presets: same(false),
    },
    option({ id: "plannerStartsAfterMinutes", kind: "number", min: 0, max: 1440, unlimited: true, label: "Planner starts after (minutes)", help: "How long an agent works on what it was asked before its planner starts, unless its tool calls start it sooner. Until then it works as an agent without one: no plan, no review, no message, and the answer it gives to the agent that launched it goes as it is. An answer that goes to you is always judged, as you may be away for hours, but for plain talk. The time the provider is away does not count. 0 has the planner from the start; no limit leaves the start to the tool calls." }, 5),
    option({ id: "plannerStartsAfterCalls", kind: "number", min: 1, max: 10_000, unlimited: true, label: "Or after more than (tool calls)", help: "The planner also starts once the agent has made more tool calls than this on what it was asked, if that comes before the minutes. The calls count for the start only: after it the planner looks by time. No limit leaves the start to the minutes." }, 20),
    option({ id: "reviewAfterMinutes", kind: "number", min: 1, max: 1440, label: "Review after (minutes)", help: "After how many minutes the planner looks again, when it did not name a time itself. Each look that changes nothing doubles the time to the next one, and one that corrects something brings it back to this. It looks between two steps, never during one." }, 10),
    option({ id: "longestUnreviewedMinutes", kind: "number", min: 1, max: 1440, unlimited: true, label: "Longest without a review (minutes)", help: "The planner looks after this many minutes at the latest, however often it found nothing to change and whatever time it named." }, 30),
    option({ id: "answersRefusedByRule", kind: "number", min: 0, max: 100, label: "Answers refused by rule", help: "How many answers given with open tasks are sent back at once, naming the current task, before the planner is asked. The count starts again when a task ends." }, 1),
    option({ id: "answersWithoutWork", kind: "number", min: 1, max: 100, label: "Answers in a row before one goes through", help: "After this many answers sent back in a row, with no tool call between them, the next one is delivered as it is, with the open tasks named as not finished. It keeps an agent that can only answer from going round forever." }, 3),
    option({ id: "callsBeforeSplit", kind: "number", min: 1, max: 100_000, unlimited: true, label: "Tool calls on one task before asking to split", help: "After this many tool calls on one task the planner is asked whether the work is too much for the agent. A subagent whose planner says so is stopped, and whoever launched it is told to launch the work again in parts." }, 100),
    option({ id: "correctionsBeforeSplit", kind: "number", min: 1, max: 1000, unlimited: true, label: "Corrections before asking to split", help: "After this many corrections of the agent on one task (a question or a firm message, a refused request, an answer sent back) the planner is asked the same." }, 3),
    option({ id: "mostOpenTasks", kind: "number", min: 1, max: 1000, unlimited: true, label: "Open tasks of a launched agent at most", help: "How many open tasks the planner of an agent that another one launched may give it. The agent keeps the first ones, in their order, and works on; the rest go back with its answer to the agent that launched it, each for a fresh agent. Finished tasks do not count. The lead has no limit: it takes its tasks one after another and launches agents for them." }, 10),
    option({ id: "compactionsBeforeReturn", kind: "number", min: 1, max: 100, unlimited: true, label: "Compactions before the work goes back", help: "When the context of an agent that another one launched has been compacted this many times, the agent is stopped, and the one that launched it reads what was finished and what is left, as its planner finds them at that moment, to launch again divided among several. At each compaction before that the agent and its planner are told how many there were, and the agent that it may give the work back itself. The lead is never stopped so. No limit turns it off." }, 3),
    option({ id: "plannerWindowTokens", kind: "number", min: 8000, max: 2_000_000, label: "Planner's window (tokens)", help: "The most tokens one review takes, its reply included; the model's own window when that is smaller. The agent's chat is given whole while it fits; past that its oldest messages are left out. A planner is never compacted." }, 100_000),
    option({ id: "plannerReplyTokens", kind: "number", min: 1000, max: 200_000, advanced: true, label: "Kept for the planner's reply (tokens)", help: "How much of the planner's window is kept free for its thinking and its answer, at most a quarter of the window." }, 16_000),
    option({ id: "plannerResultChars", kind: "number", min: 100, max: 100_000, advanced: true, label: "Tool results the planner reads (characters)", help: "How much of each tool result, and of each call's arguments, the planner reads. What the agent and the user write is given whole, and so is what an agent that it launched answered, left, or gave back." }, 800),
    option({ id: "plannerThinking", kind: "toggle", advanced: true, label: "The planner thinks", help: "Whether the planner thinks before it answers, as the agent does. Off, a model that can answer without thinking does, which is faster." }, true),
    option({ id: "plannerRetries", kind: "number", min: 0, max: 100, unlimited: true, advanced: true, label: "Useless planner answers asked again", help: "How many answers in a row that are of no use (cut by the output limit, or with no tool called when one was needed) the planner is asked again after, before the review is given up and the agent goes on without it. With no limit, a model that never gives a useful answer holds its agent. A request that fails because the provider is away or in trouble does not count: it is waited for and sent again as the agent's own requests are." }, 3),
    option({ id: "plannerTimeoutMinutes", kind: "number", min: 1, max: 1440, unlimited: true, advanced: true, label: "Longest review (minutes)", help: "After the planner's model has worked this long on one review, the review is given up, and the agent goes on without it. The time the provider is away does not count." }, 30),
  ],
  behaviors: [
    { id: "task-by-task", text: "The agent is told its tasks one at a time: when it reports one done it reads the next, until none is left and it is told to answer.", on: "scripted" },
    { id: "nothing-planned-first", text: "The agent's first request goes out before its planner is called.", on: "scripted" },
    { id: "short-work-unplanned", text: "An agent another one launched that ends before the minutes and the tool calls its planner starts after makes no planner request, and its answer goes as it is, with what it left.", on: "scripted" },
    { id: "starts-by-calls", text: "An agent that has made more tool calls than the option says is reviewed before its next step, however few minutes it took.", on: "scripted" },
    { id: "user-answer-judged", text: "An answer that goes to the user is judged by the planner whenever it comes, when the agent ran a tool in this piece of work or asks something.", on: "scripted" },
    { id: "judging-starts", text: "An answer to the user sent back before the planner had started goes on with the goal and tasks that review wrote, and the next review is due by the minutes from there.", on: "scripted" },
    { id: "starts-by-time", text: "An agent that has worked those minutes is reviewed before its next step and gets a goal and tasks, with what it had finished as done.", on: "scripted" },
    { id: "counts-each-work", text: "The minutes and the calls count from the start of each piece of work: what is asked after a delivery starts one, and what is asked before it belongs to the work in hand.", on: "scripted" },
    { id: "counts-only-work", text: "The time between a turn that was stopped and the next, and the time a provider was away, are not work.", on: "scripted" },
    { id: "plans-at-once", text: "A planner that would end its first review without a plan is told once to write it.", on: "scripted" },
    { id: "longer-when-idle", text: "Each review that changed nothing doubles the time to the next, up to the longest; one that told the agent something or changed the plan brings it back.", on: "scripted" },
    { id: "talk-passes", text: "An agent that only talked, and asks nothing, answers without a review.", on: "scripted" },
    { id: "question-sent-back", text: "An answer that asks its parent something while there is work the agent can do is judged by the planner, before any work too, and sent back; the question reaches the parent with the final answer.", on: "scripted" },
    { id: "early-answer-held", text: "An answer given with open tasks is sent back by rule the first time and judged by the planner the next; the work goes on, and its final answer is delivered.", on: "scripted" },
    { id: "question-answered", text: "With tasks open, an answer to the user's question that ran no tool goes to the user when the planner lets it, and the tasks stay open.", on: "scripted" },
    { id: "open-tasks-settled", text: "A planner that lets an answer through with tasks open is told to settle them first.", on: "scripted" },
    { id: "pending-to-parent", text: "What a subagent leaves reaches the agent that launched it, after the subagent's answer.", on: "scripted" },
    { id: "pending-to-user", text: "What the lead leaves reaches the user, after its answer.", on: "scripted" },
    { id: "left-once", text: "What an agent leaves again before its answer is delivered, the same but for case and spacing, is kept once, and the agent is told so and to go on with its other tools; a task it says that blocks still ends.", on: "scripted" },
    { id: "cancel-accepted", text: "A task the planner agrees to drop is dropped, and the agent reads its next one.", on: "scripted" },
    { id: "cancel-refused", text: "A task the planner does not agree to drop stands, and the agent reads why.", on: "scripted" },
    { id: "change-accepted", text: "A task the planner agrees to change reads as the planner wrote it.", on: "scripted" },
    { id: "oriented-after-compaction", text: "The request after each compaction ends with the goal, what is done, the current task, and what the planner adds; what the agent was asked is in it when the compaction took it.", on: "scripted" },
    { id: "oriented-in-the-same-step", text: "After a compaction the provider forced in the middle of a step, the request sent again already says where the agent is.", on: "scripted" },
    { id: "own-cadence", text: "The planner is called again after the minutes it named, and not before, however many calls the agent makes.", on: "scripted" },
    { id: "called-out-of-turn", text: "A delivery, a compaction, and a message of the user call the planner whatever it asked.", on: "scripted" },
    { id: "asks-about-scope", text: "A planner that suspects the agent left its task asks it, in a message that names the task.", on: "scripted" },
    { id: "firm-about-scope", text: "A planner that is sure sends a firm message that sends the agent back to its task.", on: "scripted" },
    { id: "helps-on-task", text: "A planner that helps an agent on its task sends its advice in a message that says so, which is no correction.", on: "scripted" },
    { id: "says-what-was-not-taken", text: "What a planner writes that its tool does not take, or a call of it that had no effect, is told to it before the review can end.", on: "scripted" },
    { id: "knows-the-tools", text: "Each review says what each tool of its agent does, whom it may launch, and what the agent is told about where it works, the same in every review of one kind.", on: "scripted" },
    { id: "answer-arrives-whole", text: "An agent whose last task ended, or whose answer was held, is told that only its last message arrives; an answer that points elsewhere is sent back by its planner to be written whole.", on: "scripted" },
    { id: "outcome-is-a-line", text: "A long outcome of a task is kept as a line, and the agent is told that its findings belong in its answer.", on: "scripted" },
    { id: "splits-work", text: "A subagent whose planner says its work is too much is stopped, and its parent reads the parts to launch, with no offer to resume it.", on: "scripted" },
    { id: "too-many-tasks-go-back", text: "A launched agent whose planner gives it more open tasks than the option says keeps the first ones and works on, and the agent that launched it reads the others under its answer, each for a fresh agent.", on: "scripted" },
    { id: "lead-keeps-its-tasks", text: "The lead keeps every task its planner writes, however many.", on: "scripted" },
    { id: "gone-back-stays-gone", text: "A task that went back is not taken again when room opens in the plan, and the planner is told why.", on: "scripted" },
    { id: "warned-at-compaction", text: "At each compaction before the number of the option, a launched agent reads how many there were and that it may give the work back, with or without a planner at work.", on: "scripted" },
    { id: "gives-back-itself", text: "A warned agent that answers with tasks open is refused by no rule: its planner is told that it may give work back, and judges.", on: "scripted" },
    { id: "goes-back-after-compactions", text: "At the number of compactions a launched agent is stopped, and the agent that launched it reads what was finished and what is left, divided, as its planner says from the chat at that moment.", on: "scripted" },
    { id: "undivided-when-planner-fails", text: "When the planner of an agent stopped for its compactions fails, the agent that launched it reads the open tasks of the plan, or without one the brief, and that they may be out of date and are still to be divided.", on: "scripted" },
    { id: "planner-knows-compactions", text: "The planner of a launched agent reads at each review how often its context was compacted and at how many its work goes back, and may split the work right after a compaction.", on: "scripted" },
    { id: "lead-compacts-on", text: "The lead goes on after any number of compactions.", on: "scripted" },
    { id: "planner-away", text: "With a planner that fails, the agent goes on with its work, its requests are answered, and its answer is delivered, marked as not reviewed.", on: "scripted" },
    { id: "outage-waited", text: "A provider that is away while a planner is at work is waited for: the review goes on from where it was, what it had decided holds once, and the agent does not go on, or deliver, without it.", on: "scripted" },
    { id: "launched-answer-whole", text: "What a launched agent answered reaches the planner of the agent that launched it whole, however long; another tool's long result reaches it cut.", on: "scripted" },
    { id: "nested-plan", text: "A subagent's subagent has a planner of its own, under the task it was launched for.", on: "scripted" },
    { id: "planner-fits-window", text: "A chat longer than the planner's window reaches it without its oldest messages, and nothing of it is compacted.", on: "scripted" },
    { id: "found-after-restart", text: "A session continued in a new node finds its goal, its tasks, and the current one.", on: "scripted" },
    { id: "stop-is-a-stop", text: "The user's stop ends the turn, also while a planner is at work.", on: "scripted" },
    { id: "cut-answer-goes-on", text: "A reply the output limit cut is not taken for the answer: the agent goes on, and the answer it ends with counts as whole.", on: "scripted" },
    { id: "never-asks", text: "No permission mode asks the user about a task tool.", on: "scripted" },
    { id: "recorded", text: "Each review, held answer, message, task that ended, and delivery is a record in the agent's log with a line that says what happened.", on: "scripted" },
  ],
  /**
   * The root plugin when some agent has a planner, and each such agent's task tools.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any>, routes?: Record<string, string> }} input
   */
  compile({ definition, options, optionsFor, routes = {} }) {
    const on = (agent) => Boolean(optionsFor(agent).smartPlanner);
    if (!definition.agents.some(on)) return {};
    return {
      root: [{ id: "littlewhale-smart-planner", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), options: pluginOptions(options), models: declaredModels(definition, routes) } }],
      preset: (agent) => (on(agent) ? [{ id: "littlewhale-task-tools", name: TOOLS_PLUGIN, config: { tools: TASK_TOOLS } }] : []),
      tools: (agent) => (on(agent) ? Object.fromEntries(TASK_TOOLS.map((id) => [id, { from: id }])) : {}),
    };
  },
  /** The task tools change nothing but the plan. An agent that lists them has the family's declaration of them. */
  declareTools: ({ agent, optionsFor }) => (optionsFor(agent).smartPlanner ? Object.fromEntries(TASK_TOOLS.filter((id) => !agent.tools.includes(id)).map((id) => [id, { readOnly: true }])) : {}),
};
