// The tool-result-notes feature: a note the model reads when a tool that only reads keeps returning the same result, and when a
// result had no room in the context window. The rules are rules.mjs; plugin.mjs applies them in the runtime.
import { agentModels, presetIdOf } from "../provider-connections/agent-models.mjs";
import { placementOf } from "../nudges/notices.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "tool-result-notes",
  title: "Tool result notes",
  summary: "Telling the model that what a tool reads will not change, or that a result had no room in the context window.",
  options: [
    {
      id: "identicalResultLimit",
      kind: "number",
      min: 2,
      max: 100,
      unlimited: true,
      label: "Same result before a note",
      help: "When a tool that only reads returns the very same result this many times in a row (for the same arguments), the model is told it will not change. A tool that acts, such as a command or a key pressed in a page, gets no note: it may do something each time and answer the same. The count then starts over; the call is never stopped. No limit adds no note.",
      presets: { littlewhale: 3, deepseek: null, kilo: null, unsloth: 3 },
      from: { unsloth: "_MAX_IDENTICAL_TOOL_RESULTS = 3" },
    },
    {
      id: "noRoomNote",
      kind: "toggle",
      label: "Note results with no room",
      help: "When a result came back empty, or as the window's notice, because the context window had under 64 tokens of room for it, tell the model that reading again will not help.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "starved_result_message" },
    },
  ],
  behaviors: [
    { id: "identical-noted", text: "The third identical result in a row of a tool that only reads ends with the note naming the tool and 3; the fourth has none; the sixth has it again.", on: "scripted" },
    { id: "acting-not-noted", text: "A tool that acts gets no note however often it returns the same, and a call of it between two reads starts their count over.", on: "scripted" },
    { id: "other-arguments-not-noted", text: "The same result for different arguments, which is not the window's notice, gets no note.", on: "scripted" },
    { id: "no-room-noted", text: "An empty result of a call made when the window had under 64 tokens of room ends with the no-room note.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with the options, where notes go, every agent's models (for their windows), and what its
   * tools declare (which of them only read).
   * @param {{ definition: object, options: { identicalResultLimit: number | null, noRoomNote: boolean }, routes: Record<string, string>,
   *   declarations: (agent: object) => Record<string, import("../../definition/arguments.mjs").Declaration> }} input
   */
  compile({ definition, options, routes, declarations }) {
    if (options.identicalResultLimit === null && !options.noRoomNote) return {};
    return {
      root: [
        {
          id: "littlewhale-tool-result-notes",
          name: PLUGIN,
          config: {
            identicalResultLimit: options.identicalResultLimit,
            noRoomNote: options.noRoomNote,
            placement: placementOf(definition),
            models: agentModels(definition, routes),
            declarations: Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), declarations(agent)])),
          },
        },
      ],
    };
  },
};
