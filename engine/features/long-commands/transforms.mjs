// The long-commands gateway transform: on a request of an agent with a shell (the request field `longCommands`, which
// plugin.mjs sets), the arguments that set a wait say what they mean here, and `run_in_background` is not offered to
// an agent whose definition gives it no job tools. It rewrites the tool list with the tool-texts feature's rules.
import { applyToolTexts, withoutParameter } from "../tool-texts/rules.mjs";
import { SHELL_TOOLS, waitTexts } from "./rules.mjs";

/** The request field the plugin sets: `background` when the agent may start commands in the background, else `wait`. */
export const FIELD = "longCommands";

/**
 * @param {{ waitMs: number, longestMs: number }} limits
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function longCommandsTransform(limits) {
  const texts = waitTexts(limits);
  return {
    id: "long-commands",
    applies: (context) => ["background", "wait"].includes(context.fields?.[FIELD]),
    request: (body, context) => {
      const worded = applyToolTexts(body, texts);
      return context.fields[FIELD] === "wait" ? SHELL_TOOLS.reduce((current, tool) => withoutParameter(current, tool, "run_in_background"), worded) : worded;
    },
  };
}
