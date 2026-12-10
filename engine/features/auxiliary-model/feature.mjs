// The auxiliary-model feature: the model that auxiliary requests, such as titles and summaries, go to. The rule is
// rule.mjs; plugin.mjs provides the `littlewhaleAuxiliary` service the features that make those requests read.
import { auxiliaryRoute } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "auxiliary-model",
  title: "Auxiliary model",
  summary: "The model that titles, summaries, and other auxiliary requests go to.",
  options: [
    {
      id: "auxiliaryModel",
      kind: "text",
      label: "Auxiliary model",
      help: "The model for titles, summaries, and other auxiliary requests, as the provider id and the model id joined by \"/\". Empty uses the calling agent's own model; \"auto\" picks a small model among the agents' models (Gemini Flash, then GPT nano, then Claude Haiku).",
      presets: { littlewhale: "", deepseek: "", kilo: "auto", unsloth: "" },
      from: { deepseek: "the title provider's optional provider/model, else the current route", kilo: "small_model, else the small-model family priority", unsloth: "the same model" },
    },
  ],
  behaviors: [
    { id: "set-model-used", text: "With an auxiliary model set, auxiliary requests go to it, and the agent's own requests do not.", on: "scripted" },
    { id: "unset-uses-agent", text: "With no auxiliary model, auxiliary requests go to the calling agent's current model.", on: "scripted" },
    { id: "auto-picks-flash", text: "With auto, an agent model whose id names Gemini Flash is picked.", on: "scripted" },
  ],
  /**
   * The plugin's root row, with the resolved route.
   * @param {{ definition: object, options: { auxiliaryModel: string }, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes }) {
    return { root: [{ id: "littlewhale-auxiliary-model", name: PLUGIN, config: { route: auxiliaryRoute(options.auxiliaryModel, definition, routes) } }] };
  },
};
