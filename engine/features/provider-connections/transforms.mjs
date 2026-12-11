// The provider-connections gateway transform: the output cap under the name the provider takes, once the plugin
// learned it from a rejected request (the request field `tokenField`).
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { renameTokenField, TOKEN_FIELDS } from "./rule.mjs";

/** The request field the plugin sets. */
export const FIELD = "tokenField";

/** @type {import("../../gateway/types.mjs").Transform} */
export const tokenFieldTransform = {
  id: "provider-token-field",
  applies: (context) => isChatCompletions(context) && TOKEN_FIELDS.includes(context.fields?.[FIELD]),
  request: (body, context) => renameTokenField(body, context.fields[FIELD]),
};
