// The step-limit feature: how many steps a turn may take, what counts as a step, and what happens when the limit is
// reached: Kilo Code's last-step prompt, or Unsloth Studio's final pass, which asks for an answer without tools.
// The rule is rule.mjs; plugin.mjs applies it in the runtime.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "step-limit",
  title: "Step limit",
  summary: "How many steps a turn may take, which steps count, and how the model is brought to answer when they run out.",
  options: [
    {
      id: "maxSteps",
      kind: "number",
      min: 0,
      max: 10000,
      unlimited: true,
      label: "Steps per turn",
      help: "How many counted steps a turn may take before the model is told to answer. Counted in tool rounds, 0 turns tools off. No limit lets a turn go on as long as the model calls tools, which a small model stuck in a loop never stops doing.",
      presets: { littlewhale: 30, deepseek: null, kilo: null, unsloth: 50 },
      from: { deepseek: "no step limit", kilo: "agent steps (no limit by default)", unsloth: "max_tool_calls_per_message (default 50; 0 turns tools off)" },
    },
    {
      id: "stepCounting",
      kind: "select",
      advanced: true,
      label: "What counts as a step",
      help: "Every model request, or only the steps in which a tool actually ran: then nudges, continuations, retries, and steps whose calls were all refused do not use up the budget.",
      choices: [
        { id: "requests", label: "Every request", help: "Each model request is a step (Kilo Code)." },
        { id: "tool-rounds", label: "Tool rounds", help: "A step counts only when at least one tool ran in it (Unsloth Studio)." },
      ],
      presets: { littlewhale: "tool-rounds", deepseek: "requests", kilo: "requests", unsloth: "tool-rounds" },
      from: { deepseek: "none (no limit)", kilo: "steps: each model request", unsloth: "tool rounds in which a real tool ran" },
    },
    {
      id: "stepLimitAction",
      kind: "select",
      label: "At the limit",
      help: "What happens when the steps run out. A prompt tells the model to stop and leaves the tools, with no hard stop: small models often keep calling tools. The final pass sends one more request whose tools cannot be called, retries once without tools, and ends the turn without an answer if the model still asks for one.",
      choices: [
        { id: "prompt", label: "Last-step prompt", help: "Each step at or past the limit gets Kilo Code's last-step message; the tools stay." },
        { id: "final-pass", label: "Final pass", help: "One request with tool_choice none, then one without tools (Unsloth Studio)." },
      ],
      presets: { littlewhale: "final-pass", deepseek: "prompt", kilo: "prompt", unsloth: "final-pass" },
      from: { deepseek: "none (no limit)", kilo: "MAX_STEPS_PROMPT on the last step", unsloth: "final pass with tool_choice none" },
    },
  ],
  behaviors: [
    { id: "prompt-at-limit", text: "Under prompt, counting requests, request maxSteps and every later one end with a logged user message holding Kilo Code's last-step prompt, and still offer the tools.", on: "scripted" },
    { id: "prompt-no-hard-stop", text: "Under prompt, a model that keeps calling tools past the limit keeps running them: the turn goes on.", on: "scripted" },
    { id: "no-op-steps-not-counted", text: "Counting tool rounds, a step whose calls were all refused, or which only answered a nudge, does not use up a step.", on: "scripted" },
    { id: "final-pass-tool-choice-none", text: "Under final-pass, the request after the budget is used keeps the tools with tool_choice none, and the last tool result before it ends with Unsloth Studio's budget notice.", on: "scripted" },
    { id: "final-pass-retry-without-tools", text: "A final-pass reply that only calls a tool runs no tool, and exactly one more request follows, without tools, after Unsloth Studio's retry notice.", on: "scripted" },
    { id: "final-pass-no-answer", text: "A reply to the retry that still calls a tool is not run; the turn ends with the reason tool-limit-no-answer and Unsloth Studio's message.", on: "scripted" },
    { id: "zero-tools-off", text: "With maxSteps 0 counted in tool rounds, the first request carries no tools.", on: "scripted" },
  ],
  /**
   * The root row that applies the rule to every agent.
   * @param {{ options: { maxSteps: number | null, stepCounting: string, stepLimitAction: string } }} input
   */
  compile({ options }) {
    return { root: [{ id: "littlewhale-step-limit", name: PLUGIN, config: { options: { maxSteps: options.maxSteps, stepCounting: options.stepCounting, stepLimitAction: options.stepLimitAction } } }] };
  },
};
