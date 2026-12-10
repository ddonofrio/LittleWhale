// The media-in-context gateway transforms, on OpenAI Chat Completions requests: the images a tool returned put where
// the agent's `toolImagesPlacement` says (the request field `toolImages`: `{ mode, counts }`), and the placeholder a
// text-only model reads for an image named after it (the request field `textOnlyImages`: `{ names }`).
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { nameTextOnlyImages, placeToolImages } from "./rules.mjs";

/** The request field of the placement. */
export const PLACEMENT_FIELD = "toolImages";

/** The request field of the text-only placeholders. */
export const NAMES_FIELD = "textOnlyImages";

/** @type {import("../../gateway/types.mjs").Transform} */
export const placementTransform = {
  id: "media-in-context-placement",
  applies: (context) => isChatCompletions(context) && typeof context.fields?.[PLACEMENT_FIELD]?.mode === "string",
  request: (body, context) => placeToolImages(body, context.fields[PLACEMENT_FIELD]),
};

/** @type {import("../../gateway/types.mjs").Transform} */
export const namesTransform = {
  id: "media-in-context-text-only",
  applies: (context) => isChatCompletions(context) && Boolean(context.fields?.[NAMES_FIELD]?.names),
  request: (body, context) => nameTextOnlyImages(body, context.fields[NAMES_FIELD].names),
};
