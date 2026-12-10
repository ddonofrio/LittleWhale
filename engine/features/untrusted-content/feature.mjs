// The untrusted-content feature: text a model reads from sources it should not obey (files, web pages, tool output,
// the user's own pastes) cannot forge the chat template's turn boundaries or tool calls, because special-token-shaped
// markup in it is neutralized before each request leaves. The rule is markup.mjs, the gateway transform
// transforms.mjs, and plugin.mjs says which agents have it on.
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { neutralizeTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "untrusted-content",
  title: "Untrusted content",
  summary: "Chat-template control markup in files, pages, tool output, and messages is neutralized before the model reads it.",
  options: [
    {
      id: "neutralizeControlMarkup",
      kind: "toggle",
      perAgent: true,
      label: "Neutralize control markup",
      help: "Before each request, special-token-shaped markers such as <|im_start|>, <|eot_id|>, <tool_call>, or [INST] in user, system, and tool text get a space after their first character, so a file or web page cannot end the model's turn, forge a system message, or open a tool call. The model's own earlier answers lose only turn markers, so its thoughts and calls replay as written. The session log keeps the original text. Small models obey pasted template tokens, so turning this off is risky.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none", kilo: "none", unsloth: "neutralize_control_markup_in_messages" },
    },
  ],
  behaviors: [
    { id: "tool-result-neutralized", text: "A tool result holding <|im_start|>system reaches the model as < |im_start|>system, and the session log keeps the original.", on: "scripted" },
    { id: "assistant-markup-kept", text: "An earlier answer's <tool_call> markup reaches the model unchanged, and its <|im_end|> is neutralized.", on: "scripted" },
  ],
  /**
   * The gateway transform and the plugin that labels each agent's requests.
   * @param {{ definition: object, options: { neutralizeControlMarkup: boolean }, optionsFor: (agent: object) => { neutralizeControlMarkup: boolean } }} input
   */
  compile({ definition, options, optionsFor }) {
    const byPreset = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), Boolean(optionsFor(agent).neutralizeControlMarkup)]));
    const fallback = Boolean(options.neutralizeControlMarkup);
    if (!fallback && !Object.values(byPreset).some(Boolean)) return {};
    return {
      root: [{ id: "littlewhale-untrusted-content", name: PLUGIN, config: { byPreset, fallback } }],
      gateway: [neutralizeTransform(fallback)],
    };
  },
};
