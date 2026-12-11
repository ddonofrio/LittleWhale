// The scheduling feature: schedules an agent sets with the schedule family's tools, which the engine keeps in its
// home and delivers to the agent's session when due, even after the node or the engine was closed (host/
// schedules.mjs; DECISIONS C16). Its options are the limits a new schedule meets (Kilo Code's wakeup minimum,
// horizon, and count), what happens to occurrences missed while nobody could take them, and how a scheduled run
// goes with nobody present: its time limit, its tools, and the notice it starts with. plugin.mjs takes the host's
// deliveries in the runtime; the rules are rules.mjs.
import { unattendedToolsTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The scheduling options an agent's schedules meet: the harness's, with the agent's own `agentWakeups` over them.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {import("../../definition/types.mjs").Agent} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options, as a family's compile gets them
 * @returns {{ agentWakeups: boolean, maxWakeupsPerSession: number | null, wakeupHorizonDays: number | null, minWakeupSeconds: number, missedOccurrences: string,
 *   unattendedRunTimeoutSeconds: number | null, unattendedNotice: boolean }}
 */
export function schedulingOf(definition, agent, options) {
  return {
    agentWakeups: false,
    maxWakeupsPerSession: 10,
    wakeupHorizonDays: 7,
    minWakeupSeconds: 10,
    missedOccurrences: "latest",
    unattendedRunTimeoutSeconds: 1200,
    unattendedNotice: true,
    ...options?.scheduling,
    ...definition.agentOptions?.[agent.id]?.scheduling,
  };
}

const WHEN_WAKEUPS = { option: "agentWakeups", is: [true] };

export default {
  id: "scheduling",
  title: "Scheduled tasks",
  summary: "Tasks an agent schedules for later, which the engine delivers to its session when due, and how such a run goes with nobody present.",
  options: [
    {
      id: "agentWakeups",
      kind: "toggle",
      perAgent: true,
      label: "Agent schedules",
      help: "Whether the agent is offered the schedule tools, to set wakeups and recurring tasks for its own session. A small model's self-scheduled wakeups rarely help.",
      presets: { littlewhale: false, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "tool-schedule (schedule_create, schedule_edit, schedule_list, schedule_view)", kilo: "schedule_wakeup, cancel_wakeup, cron_create", unsloth: "none: scheduled tasks are set in its interface" },
    },
    {
      id: "maxWakeupsPerSession",
      kind: "number",
      min: 1,
      max: 100,
      unlimited: true,
      advanced: true,
      label: "Schedules per session",
      help: "How many active schedules one session may hold; one more is refused.",
      when: WHEN_WAKEUPS,
      presets: { littlewhale: 10, deepseek: null, kilo: 10, unsloth: null },
      from: { deepseek: "no limit", kilo: "MAX_PER_SESSION (10)", unsloth: "none" },
    },
    {
      id: "wakeupHorizonDays",
      kind: "number",
      min: 1,
      max: 366,
      unlimited: true,
      advanced: true,
      label: "Horizon (days)",
      help: "How far ahead a schedule reaches: a one-time task later than this is pulled back to it, and a recurring task ends after it.",
      when: WHEN_WAKEUPS,
      presets: { littlewhale: 7, deepseek: null, kilo: 7, unsloth: null },
      from: { deepseek: "no horizon", kilo: "MAX_HORIZON_MS and CRON_TTL_MS (7 days)", unsloth: "none" },
    },
    {
      id: "minWakeupSeconds",
      kind: "number",
      min: 1,
      max: 3600,
      advanced: true,
      label: "Soonest wakeup (seconds)",
      help: "A one-time task sooner than this is raised to it, and the tool's result says so. A recurring task's occurrences are at least this far apart, and never less than a minute.",
      when: WHEN_WAKEUPS,
      presets: { littlewhale: 10, deepseek: 1, kilo: 10, unsloth: 1 },
      from: { deepseek: "a one-time task needs only a future time", kilo: "MIN_DELAY_MS (10 seconds)", unsloth: "none" },
    },
    {
      id: "missedOccurrences",
      kind: "select",
      label: "Missed occurrences",
      help: "What a recurring task delivers for the occurrences that passed while nobody could take them (the engine was down, or an earlier run was still going). A one-time task that came due meanwhile is always delivered.",
      choices: [
        { id: "skip", label: "Skip", help: "None of them; the task goes on from its next occurrence." },
        { id: "latest", label: "Latest", help: "Only the latest one." },
        { id: "all", label: "All", help: "Each of them, one after another (at most 100)." },
      ],
      presets: { littlewhale: "latest", deepseek: "latest", kilo: "skip", unsloth: "skip" },
      from: { deepseek: "only the latest missed occurrence is delivered", kilo: "missed cron windows are skipped; overdue wakeups fire", unsloth: "missed runs are skipped" },
    },
    {
      id: "unattendedRunTimeoutSeconds",
      kind: "number",
      min: 60,
      max: 86_400,
      unlimited: true,
      label: "Scheduled run limit (seconds)",
      help: "How long a scheduled run may last before the engine stops it and records it as timed out.",
      presets: { littlewhale: 1200, deepseek: null, kilo: null, unsloth: 1200 },
      from: { deepseek: "no limit", kilo: "no limit", unsloth: "scheduled run timeout (1200 seconds)" },
    },
    {
      id: "unattendedTools",
      kind: "select",
      label: "Tools of a scheduled run",
      help: "Which tools a scheduled run may use. Its agent's own tools still meet the permission rules, and a question to the user is always refused.",
      choices: [
        { id: "all", label: "The agent's", help: "Every tool the agent has." },
        { id: "read-only-web-mcp", label: "Web and MCP only", help: "Only web search, web fetch, and MCP tools are offered and run." },
      ],
      presets: { littlewhale: "all", deepseek: "all", kilo: "all", unsloth: "read-only-web-mcp" },
      from: { deepseek: "the session's tools", kilo: "the agent's tools", unsloth: "scheduled runs get web search and MCP only" },
    },
    {
      id: "unattendedNotice",
      kind: "toggle",
      label: "Say nobody is present",
      help: "A scheduled run's message says it was scheduled, by whom, when it was due, and that no user is present. Off, the run starts with the task's prompt alone.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: true },
      from: { deepseek: "the prompt is delivered as a message from the user", kilo: "[scheduled wakeup] … (No user is present…)", unsloth: "a system text for scheduled runs" },
    },
  ],
  behaviors: [
    { id: "min-raised", text: "A one-time task sooner than minWakeupSeconds is raised to it, and the tool's result says so in Kilo Code's words.", on: "scripted" },
    { id: "too-many", text: "With maxWakeupsPerSession active tasks, one more is refused with too_many.", on: "scripted" },
    { id: "fires-message", text: "When a task comes due in an open node, one message starting [scheduled wakeup] and naming its id and due time enters its session, and a turn runs.", on: "scripted" },
    { id: "busy-waits", text: "A task that comes due while its agent works runs as the next turn, after the running one.", on: "scripted" },
    { id: "closed-node-event", text: "A task that comes due while no open node holds its session is announced with the engine's schedule-due event, and is delivered when the client opens the session again.", on: "scripted" },
    { id: "restart-future", text: "After the engine restarts, a task due later fires at its time.", on: "scripted" },
    { id: "restart-overdue", text: "After the engine restarts, a one-time task that came due while it was down is due at once.", on: "scripted" },
    { id: "missed-policy", text: "A recurring task that missed three occurrences while the engine was down owes one under latest, none under skip, and three under all.", on: "scripted" },
    { id: "run-timeout", text: "A scheduled run that outlasts unattendedRunTimeoutSeconds is stopped and recorded with status timeout.", on: "scripted" },
    { id: "run-tools", text: "Under read-only-web-mcp a scheduled run's request offers only web and MCP tools, and another tool's call is refused.", on: "scripted" },
    { id: "no-questions", text: "A scheduled run's ask_user_question is refused with a sentence saying no user is present.", on: "scripted" },
    { id: "delete-idempotent", text: "Deleting a task twice: the second answer is schedule_not_found.", on: "scripted" },
    { id: "client-hold", text: "A task due while the client holds its node's deliveries does not run, and runs once the client releases them.", on: "scripted" },
    { id: "client-cancel", text: "engine.schedules() lists the engine's tasks, and engine.cancelSchedule removes one so it never fires.", on: "scripted" },
  ],
  /**
   * The root row that takes the host's deliveries, and the transform that narrows a scheduled run's tools.
   * @param {{ options: Record<string, any> }} input
   */
  compile({ options }) {
    return {
      root: [{ id: "littlewhale-scheduling", name: PLUGIN, config: { unattendedTools: options.unattendedTools ?? "all" } }],
      gateway: options.unattendedTools === "read-only-web-mcp" ? [unattendedToolsTransform] : [],
    };
  },
};
