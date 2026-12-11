// The tool-argument-elision gateway transform: on an OpenAI Chat Completions request, the arguments of the tool calls
// the request field `elidedArguments` names are replaced by their receipts (R6), computed here from the arguments
// actually sent, so the receipt of a call is the same in every request. A call whose arguments do not match the
// digest the runtime sent is left whole.
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { applyReceipts } from "./rules.mjs";

/** The request field the plugin sets: `{ calls: { "<call id>": { d: digest, p: "r" | "c" | "n" } } }`. */
export const FIELD = "elidedArguments";

/** @type {import("../../gateway/types.mjs").Transform} */
export const receiptsTransform = {
  id: "tool-argument-elision",
  applies: (context) => isChatCompletions(context) && Boolean(context.fields?.[FIELD]?.calls),
  request: (body, context) => applyReceipts(body, context.fields[FIELD].calls),
};
