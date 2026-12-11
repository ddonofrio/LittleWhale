// The malformed-call-breaker feature: a turn in which the model keeps sending tool calls with invalid arguments,
// after any repair, ends with an error naming the tool instead of spending more requests. The rule is rule.mjs;
// plugin.mjs counts and ends the turn.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "malformed-call-breaker",
  title: "Malformed call breaker",
  summary: "A turn ends after the model sends invalid tool arguments too many times in a row.",
  options: [
    {
      id: "malformedCallLimit",
      kind: "number",
      min: 1,
      max: 100,
      unlimited: true,
      label: "Invalid calls in a row before the turn ends",
      help: "After this many tool calls in a row whose arguments were invalid (counted after any repair, within one turn), the turn ends with an error naming the tool. Any other result, a success or another error, starts the count over. No limit lets a model that cannot form the call go on until the step limit.",
      presets: { littlewhale: 3, deepseek: null, kilo: 3, unsloth: null },
      from: { deepseek: "none", kilo: "REPEATED_TOOL_FAILURE_LIMIT = 3 (malformedToolGuard)", unsloth: "none: arguments are healed instead" },
    },
  ],
  behaviors: [
    { id: "ends-turn-at-limit", text: "Three invalid-argument results in a row in one turn end it with an error naming the tool; no fourth request is sent.", on: "scripted" },
    { id: "success-resets", text: "Invalid, valid, invalid, invalid: the turn goes on.", on: "scripted" },
    { id: "other-error-resets", text: "Invalid, another error (an unknown tool), invalid, invalid: the turn goes on.", on: "scripted" },
    { id: "new-turn-resets", text: "Two invalid results at the end of one turn and one at the start of the next do not end it.", on: "scripted" },
  ],
  /**
   * The plugin's root row, unless there is no limit.
   * @param {{ options: { malformedCallLimit: number | null } }} input
   */
  compile({ options }) {
    if (options.malformedCallLimit === null || options.malformedCallLimit === undefined) return {};
    return { root: [{ id: "littlewhale-malformed-call-breaker", name: PLUGIN, config: { malformedCallLimit: options.malformedCallLimit } }] };
  },
};
