// The sampling feature: the temperature, top P, top K, min P, and penalties a model request is sent with. The
// harness may set each one; an agent model's own settings in the definition come next; then the recommendations
// of a family table, Kilo Code's or Unsloth Studio's; and otherwise the provider keeps its own. The rule is
// rule.mjs, the tables families.mjs; plugin.mjs sets the settings on every request.
import { agentModels } from "../provider-connections/agent-models.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** One per-field option: an integer, null for the agent's or the model's own setting. */
const field = (id, label, min, max, unit, help) => ({
  id,
  kind: "number",
  min,
  max,
  unlimited: true,
  advanced: true,
  label,
  help: `${help} ${unit} No limit leaves it to the agent's model settings, then to the family table.`,
  presets: { littlewhale: null, deepseek: null, kilo: null, unsloth: null },
  from: { deepseek: "not set by the harness", kilo: "not set by the harness", unsloth: "set per model in the Chat UI" },
});

const HUNDREDTHS = "In hundredths: 70 sends 0.7.";

export default {
  id: "sampling",
  title: "Sampling",
  summary: "The sampling settings each model request is sent with, and the recommendations used for a model the agent does not set.",
  options: [
    {
      id: "samplingDefaults",
      kind: "select",
      label: "Recommended settings",
      help: "Where the settings an agent's model does not set come from: nowhere, so the provider keeps its own; Kilo Code's settings for a few model families; or Unsloth Studio's table of model families, with Qwen3's thinking settings.",
      choices: [
        { id: "none", label: "The provider's own", help: "Send only what the harness and the agent set." },
        { id: "kilo-families", label: "Kilo Code's", help: "Kilo Code's temperature, top P, and top K for Gemini, GLM, MiniMax, Kimi, and Ling models." },
        { id: "unsloth-families", label: "Unsloth Studio's", help: "Unsloth Studio's recommended settings for its model families; Qwen3 follows whether the request thinks." },
      ],
      presets: { littlewhale: "unsloth-families", deepseek: "none", kilo: "kilo-families", unsloth: "unsloth-families" },
      from: { deepseek: "only the caller's temperature", kilo: "ProviderTransform.temperature, topP, topK", unsloth: "inference_defaults.json and the Qwen3 thinking settings" },
    },
    field("temperature", "Temperature", 0, 200, HUNDREDTHS, "The temperature sent with every request, overriding the agent's and the table's."),
    field("topP", "Top P", 0, 100, HUNDREDTHS, "The top P sent with every request."),
    field("topK", "Top K", -1, 200, "A whole number; -1 turns it off on servers that take it.", "The top K sent with every request."),
    field("minP", "Min P", 0, 100, HUNDREDTHS, "The min P sent with every request."),
    field("presencePenalty", "Presence penalty", -200, 200, HUNDREDTHS, "The presence penalty sent with every request."),
    field("frequencyPenalty", "Frequency penalty", -200, 200, HUNDREDTHS, "The frequency penalty sent with every request."),
    field("repetitionPenalty", "Repetition penalty", 1, 200, HUNDREDTHS, "The repetition penalty sent with every request, for servers that take it."),
  ],
  behaviors: [
    { id: "agent-settings-sent", text: "An agent model's sampling settings in the definition are sent with its requests.", on: "scripted" },
    { id: "harness-overrides-agent", text: "A harness setting overrides the agent model's setting for the same field, and leaves the others.", on: "scripted" },
    { id: "family-fills-gaps", text: "A field neither the harness nor the agent sets takes the family table's value; a model no table knows sends none.", on: "scripted" },
    { id: "qwen3-thinking", text: "With Unsloth Studio's table, a Qwen3 model gets its thinking settings when the request thinks (its effort, else the reasoning feature's default) and its non-thinking settings when it does not.", on: "scripted" },
    { id: "same-on-retry", text: "A retried request is sent with the same settings as the first.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with the options and every agent's models.
   * @param {{ definition: object, options: object, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes }) {
    return { root: [{ id: "littlewhale-sampling", name: PLUGIN, config: { options: { ...options }, thinkingDefault: definition.options?.reasoning?.thinkingDefault ?? "provider", models: agentModels(definition, routes) } }] };
  },
};
