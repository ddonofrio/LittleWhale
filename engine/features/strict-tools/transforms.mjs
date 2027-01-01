// The strict-tools gateway transform: `strict: true` on the tools of a Chat Completions request that the plugin
// marked (the request field `strictTools`), and on no other: a model that refuses strict tools is not sent them.
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { withStrictTools } from "./rule.mjs";

/** The request field the plugin sets on a request whose tools are declared strict. */
export const FIELD = "strictTools";

/** @type {import("../../gateway/types.mjs").Transform} */
export const strictToolsTransform = {
  id: "strict-tools",
  applies: (context) => isChatCompletions(context) && context.fields?.[FIELD] === true,
  request: (body) => withStrictTools(body),
};
