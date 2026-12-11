// The schedule family: `schedule_create`, `schedule_edit`, `schedule_list`, and `schedule_view`, DeepSeek Harness's
// tools on the family's own plugin (plugin.mjs), since DeepSeek Harness's scheduler lives in a host process the
// engine does not run: the engine's host keeps the schedules (host/schedules.mjs). The scheduling feature decides
// which agents may schedule (`agentWakeups`, which may differ per agent) and the limits a schedule meets; a tool of an
// agent that may not schedule is left out with a note.
import { schedulingOf } from "../../features/scheduling/feature.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Why a schedule tool is withheld from an agent that may not schedule, as a note gives it. */
export const NO_WAKEUPS = "the harness does not let it schedule tasks (agentWakeups is off)";

const VALID = { id: "valid", on: "scripted" };
const LIVE = { id: "live", on: "live" };

export default {
  id: "schedule",
  title: "Schedules",
  tools: [
    {
      id: "schedule_create", when: "the harness lets it schedule tasks (scheduling agentWakeups)",
      classes: [
        VALID,
        // Without agentWakeups for the agent, the tool is not offered and a note says why.
        { id: "unavailable", on: "scripted" },
        // A rule that cannot be read.
        { id: "invalid-arguments", on: "scripted" },
        // A subagent is refused.
        { id: "boundary", on: "scripted" },
        // The per-session count and the minimum time.
        { id: "limits", on: "scripted" },
        LIVE,
      ],
    },
    { id: "schedule_list", when: "the harness lets it schedule tasks (scheduling agentWakeups)", readOnly: true, classes: [VALID, LIVE] },
    { id: "schedule_view", when: "the harness lets it schedule tasks (scheduling agentWakeups)", readOnly: true, classes: [VALID, { id: "failure", on: "scripted" }, LIVE] },
    { id: "schedule_edit", when: "the harness lets it schedule tasks (scheduling agentWakeups)", classes: [VALID, { id: "invalid-arguments", on: "scripted" }, { id: "failure", on: "scripted" }, LIVE] },
  ],
  /**
   * The row of one agent's preset that registers the schedule tools it has, with its limits, or notes.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    const own = schedulingOf(definition, agent, options);
    if (!own.agentWakeups) return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name}: ${NO_WAKEUPS}.`) };
    const limits = {
      minSeconds: own.minWakeupSeconds,
      horizonDays: own.wakeupHorizonDays,
      maxPerSession: own.maxWakeupsPerSession,
      missed: own.missedOccurrences,
      timeoutSeconds: own.unattendedRunTimeoutSeconds,
      notice: own.unattendedNotice,
    };
    return {
      preset: [{ id: "littlewhale-schedule-tools", name: PLUGIN, config: { tools: [...tools], limits } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
