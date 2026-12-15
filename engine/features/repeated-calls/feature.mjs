// The repeated-calls feature: what the harness does when an agent makes the same tool call again. It chooses what
// counts as a repeat, at which counts to act, and whether to remind the model, ask the user, or skip the call with a
// notice; and, apart from those, after how many identical failing calls in a row the tool is taken from the agent,
// and for how long. The rules are rules.mjs; plugin.mjs applies them in the runtime.
import { placementOf } from "../nudges/notices.mjs";
import { thresholdsOf } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Unsloth Studio's tools that act anew on every call (browser and computer actions, media generators) and its MCP tool search. */
const UNSLOTH_REPEATABLE = ["browser_*", "computer", "generate_image", "generate_video", "generate_audio", "mcp_tool_search"];

/** Whether repeats are detected at all: the other options matter only then. */
const DETECTING = { option: "repeatDetection", is: ["consecutive", "earlier-success"] };

export default {
  id: "repeated-calls",
  title: "Repeated tool calls",
  summary: "What happens when an agent makes the same tool call again: when repeats are watched, a reminder, a question to the user, or the call skipped with a notice; and, apart from that, a tool taken away when the same call keeps failing.",
  options: [
    {
      id: "repeatDetection",
      kind: "select",
      label: "What counts as a repeat",
      help: "Two calls are the same when the tool and its arguments are the same (the order of keys aside). Calls that succeeded are watched here; a tool taken away after the same call fails is a separate option, which holds whatever is chosen here.",
      choices: [
        { id: "off", label: "Off", help: "Calls that succeeded are never reminded, asked about, or skipped, however often they repeat." },
        { id: "consecutive", label: "In a row", help: "The same call as the agent's previous one. A user message starts the count over." },
        {
          id: "earlier-success",
          label: "After an earlier success",
          help: "The same call as one that already succeeded in this turn, in a row or not. After a call that changes the environment (an edit, a command), earlier results of file and shell tools are stale, so the same call runs again.",
        },
      ],
      presets: { littlewhale: "off", deepseek: "consecutive", kilo: "consecutive", unsloth: "earlier-success" },
      from: { deepseek: "repeat-tool-reminder (consecutive chain)", kilo: "doom loop: the last three tool calls identical", unsloth: "deduplicate_tool_calls (any earlier success)" },
    },
    {
      id: "repeatAction",
      kind: "select",
      when: DETECTING,
      label: "What happens to a repeat",
      help: "Applied when the count of a repeated call reaches the thresholds.",
      choices: [
        { id: "remind", label: "Remind", help: "The call runs, and the model is reminded it repeats itself: gently at the first threshold, in detail at the later ones." },
        { id: "ask", label: "Ask the user", help: "From the first threshold on, the user is asked whether the call may run. Refused, or with nobody to answer, the call does not run and the turn ends." },
        { id: "skip", label: "Skip", help: "From the first threshold on, the call does not run; the model is told its earlier result still holds." },
      ],
      presets: { littlewhale: "remind", deepseek: "remind", kilo: "ask", unsloth: "skip" },
      from: { deepseek: "repeat-tool-reminder", kilo: "doom_loop permission (ask)", unsloth: "duplicate no-op result" },
    },
    {
      id: "repeatThresholds",
      kind: "rules",
      maxItems: 16,
      when: DETECTING,
      advanced: true,
      label: "Thresholds",
      help: "The counts of the same call at which the action applies: the first is where asking and skipping start; reminders come at each one. With none, nothing happens.",
      fields: [{ id: "count", kind: "number", min: 2, max: 1000, label: "Count", help: "How many times the same call has been made, this one included." }],
      presets: { littlewhale: [{ count: 3 }], deepseek: [{ count: 3 }, { count: 5 }, { count: 8 }], kilo: [{ count: 3 }], unsloth: [{ count: 2 }] },
      from: { deepseek: "thresholds [3, 5, 8]", kilo: "DOOM_LOOP_THRESHOLD = 3", unsloth: "the first repeat of a success" },
    },
    {
      id: "repeatForceFinalAfter",
      kind: "number",
      min: 1,
      max: 100,
      unlimited: true,
      when: { option: "repeatAction", is: ["skip"] },
      advanced: true,
      label: "Skips before the final answer",
      help: "After this many skipped repeats of one call, the model is told to give its final answer without calling more tools. No limit never asks for it.",
      presets: { littlewhale: null, deepseek: null, kilo: null, unsloth: 2 },
      from: { unsloth: "duplicate_noop_limit = 2" },
    },
    {
      id: "repeatFailedTakeAwayAt",
      kind: "number",
      min: 2,
      max: 100,
      unlimited: true,
      advanced: true,
      label: "Failing calls before the tool is taken away",
      help: "When the same call has failed every time in a row and is made this many times, this one is denied and its tool is taken from the agent. At 3, the call runs twice, and the third is denied. Another call in between, a call that succeeds, or a user message starts the count over. It holds whatever counts as a repeat, Off included. No limit never takes a tool away.",
      presets: { littlewhale: 3, deepseek: null, kilo: null, unsloth: null },
      from: { deepseek: "none: its reminder never takes a tool away", kilo: "none: its doom-loop question never takes a tool away", unsloth: "none: a failed call runs again" },
    },
    {
      id: "repeatTakeAwayFor",
      kind: "select",
      advanced: true,
      label: "How long a tool stays taken away",
      help: "While a tool is taken away, every call of it, with any arguments, is denied with a notice that says why and what to do instead.",
      choices: [
        { id: "until-another-tool", label: "Until another tool runs", help: "The tool is back once the agent runs a call of another tool, or at a user message or a new turn." },
        { id: "rest-of-turn", label: "For the rest of the turn", help: "The tool is back at a user message or a new turn." },
      ],
      presets: { littlewhale: "until-another-tool", deepseek: "until-another-tool", kilo: "until-another-tool", unsloth: "until-another-tool" },
      from: {},
    },
    {
      id: "repeatIgnore",
      kind: "list",
      maxItems: 64,
      maxLength: 128,
      label: "Tools allowed to repeat",
      help: "Tool names, with * as a wildcard, that are meant to repeat (polling, browser actions, media generators): their calls neither count nor break a run of another call, and they are never taken away.",
      presets: { littlewhale: ["todo_write", "wait_agent", "job_output", "terminal_read", "terminal_send", ...UNSLOTH_REPEATABLE], deepseek: [], kilo: [], unsloth: UNSLOTH_REPEATABLE },
      from: { deepseek: "exclude", unsloth: "repeatable tools and mcp_tool_search" },
    },
  ],
  behaviors: [
    { id: "remind-escalates", text: "Under consecutive remind with thresholds 3, 5, 8, the 3rd identical call runs and is followed by the gentle reminder, the 5th and 8th by the detailed reminder naming the tool, the count, and the arguments, and the 4th by none.", on: "scripted" },
    { id: "user-message-resets", text: "A user message between two identical calls starts the count over.", on: "scripted" },
    { id: "key-order-ignored", text: "Arguments that differ only in the order of their keys count as identical.", on: "scripted" },
    { id: "ask-refused-blocks", text: "Under ask, a repeat the user refuses does not run, and the turn ends blocked.", on: "scripted" },
    { id: "ask-allowed-runs", text: "Under ask, a repeat the user allows runs.", on: "scripted" },
    { id: "ask-no-approver-blocks", text: "Under ask, with no client able to answer, the repeat does not run and the turn ends blocked.", on: "scripted" },
    { id: "skip-earlier-success", text: "Under earlier-success skip with threshold 2, read a, glob, read a: the second read does not run, and its result is the duplicate notice.", on: "scripted" },
    { id: "failed-not-repeat", text: "A failed earlier call does not make a later identical call a repeat: under earlier-success, a failed call made again runs again.", on: "scripted" },
    { id: "rerun-after-new-work", text: "A command, an edit, then the same command: the command runs again, since the edit made its earlier result stale.", on: "scripted" },
    { id: "identical-edit-skipped", text: "A read, an edit, the read again, then the same edit again: the read runs, the second identical edit is skipped.", on: "scripted" },
    { id: "force-final", text: "After repeatForceFinalAfter skipped repeats of one call, the next request is the final pass.", on: "scripted" },
    { id: "ignored-tools", text: "A tool in repeatIgnore called ten times in a row is never reminded or skipped, and does not break another call's run.", on: "scripted" },
    { id: "in-batch-collapsed", text: "Two identical calls in one response under earlier-success: the second does not run and gets the duplicate notice.", on: "scripted" },
    { id: "success-never-refused", text: "Under littlewhale, a call identical to one that succeeded runs the 2nd, 3rd, and 10th time with no notice, no reminder, and no record; the same failing call is still denied at the third and its tool taken.", on: "scripted" },
    { id: "failing-loop-taken", text: "Under littlewhale, a read of a missing file made again and again: the 1st and 2nd run and fail, the 3rd is denied with the notice and takes read away (recorded), a read with other arguments is denied too, a call of another tool runs and gives read back (recorded), and a read of a file that exists then runs.", on: "scripted" },
    { id: "failing-chain-broken", text: "Another call between two identical failing calls starts the count over: no call is denied.", on: "scripted" },
    { id: "failing-user-message", text: "A user message starts the count over and gives a taken tool back.", on: "scripted" },
    { id: "taken-rest-of-turn", text: "Under rest-of-turn, a call of another tool does not give the taken tool back; the next turn does.", on: "scripted" },
    { id: "ignored-never-taken", text: "A tool in repeatIgnore whose identical call fails again and again is never denied.", on: "scripted" },
    { id: "refused-left-to-their-rule", text: "Identical calls with invalid arguments, refused before they run, are not counted as failures: under littlewhale, the malformed-call breaker ends the turn at its own limit and no tool is taken.", on: "scripted" },
    { id: "taken-not-final", text: "A denial that takes a tool does not count toward repeatForceFinalAfter and does not force the final pass.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with the options and where reminders go.
   * @param {{ definition: object, options: { repeatDetection: string, repeatAction: string, repeatThresholds: { count: number }[], repeatForceFinalAfter: number | null, repeatFailedTakeAwayAt: number | null, repeatTakeAwayFor: string, repeatIgnore: string[] } }} input
   */
  compile({ definition, options }) {
    if (options.repeatDetection === "off" && options.repeatFailedTakeAwayAt === null) return {};
    return {
      root: [
        {
          id: "littlewhale-repeated-calls",
          name: PLUGIN,
          config: {
            detection: options.repeatDetection,
            action: options.repeatAction,
            thresholds: thresholdsOf(options.repeatThresholds),
            forceFinalAfter: options.repeatForceFinalAfter,
            takeAwayAt: options.repeatFailedTakeAwayAt,
            takeAwayFor: options.repeatTakeAwayFor,
            ignore: [...options.repeatIgnore],
            placement: placementOf(definition),
          },
        },
      ],
    };
  },
};
