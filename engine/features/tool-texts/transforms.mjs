// The tool-texts gateway transform: on a request whose agent has texts of its own (the request field `toolTexts`,
// the agent's preset id, which plugin.mjs sets), the tool list is rewritten with that agent's texts (rules.mjs). It
// edits the request in any wire format whose body lists `tools`; it decides nothing about which agent sent it.
import { applyToolTexts } from "./rules.mjs";

/** The request field the plugin sets: the preset id of the agent whose texts apply. */
export const FIELD = "toolTexts";

/**
 * The transform, over the node's rules by preset id.
 * @param {Record<string, import("./rules.mjs").ToolTextRule[]>} table
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function toolTextsTransform(table) {
  const rulesOf = (context) => {
    const preset = context.fields?.[FIELD];
    return typeof preset === "string" && Object.hasOwn(table, preset) ? table[preset] : null;
  };
  return {
    id: "tool-texts",
    applies: (context) => rulesOf(context) !== null,
    request: (body, context) => applyToolTexts(body, rulesOf(context)),
  };
}
