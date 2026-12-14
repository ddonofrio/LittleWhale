// The tool-texts feature: a tool's description, and a parameter's, as one agent reads them, while every other agent
// reads the library's. The rules are rules.mjs; plugin.mjs marks each request of an agent that has texts of its
// own, and transforms.mjs rewrites that request's tool list at the gateway, client tools included.
import { rulesTable } from "./rules.mjs";
import { toolTextsTransform } from "./transforms.mjs";

/** The plugin's file URL, as the root row names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "tool-texts",
  title: "Tool texts",
  summary: "A tool's description, and its parameters' descriptions, as one agent reads them.",
  options: [
    {
      id: "toolTexts",
      kind: "rules",
      perAgent: true,
      advanced: true,
      label: "Tool texts",
      help: "Each rule gives the agent its own text for a tool's description, or for one of its parameters' descriptions, in place of the library's. Leave the parameter empty for the tool's own description; name a parameter inside another with dots (todos.content). Other agents keep the library's texts.",
      fields: [
        { id: "tool", kind: "text", label: "Tool" },
        { id: "parameter", kind: "text", label: "Parameter" },
        { id: "text", kind: "text", label: "Text" },
      ],
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { deepseek: "none", kilo: "none", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "tool-description", text: "The agent's requests offer a tool with the rule's text as its description, and nothing else of the tool changes.", on: "scripted" },
    { id: "parameter-description", text: "A parameter's rule changes that parameter's description only.", on: "scripted" },
    { id: "client-tool", text: "A tool the client declares takes the rule's text as the engine's own tools do.", on: "scripted" },
  ],
  /**
   * The root row and the gateway transform, when some agent has rules.
   * @param {{ definition: { agents: { id: string }[] }, optionsFor: (agent: object) => { toolTexts?: object[] } }} input
   */
  compile({ definition, optionsFor }) {
    const table = rulesTable({ definition, optionsFor });
    if (!Object.keys(table).length) return {};
    return {
      root: [{ id: "littlewhale-tool-texts", name: PLUGIN, config: { presets: Object.keys(table) } }],
      gateway: [toolTextsTransform(table)],
    };
  },
};
