// The long-commands gateway transform: on a request of an agent with a shell (the request field `longCommands`, which
// plugin.mjs sets), the arguments that set a wait or start a command in the background say what they mean here. It
// rewrites the tool list with the tool-texts feature's rules.
import { applyToolTexts } from "../tool-texts/rules.mjs";
import { waitTexts } from "./rules.mjs";

/** The request field the plugin sets on each request of an agent with a shell. */
export const FIELD = "longCommands";

/**
 * @param {{ waitMs: number, longestMs: number }} limits
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function longCommandsTransform(limits) {
  const texts = waitTexts(limits);
  return { id: "long-commands", applies: (context) => context.fields?.[FIELD] === true, request: (body) => applyToolTexts(body, texts) };
}
