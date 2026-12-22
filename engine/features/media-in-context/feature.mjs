// The media-in-context feature: images in an agent's conversation, from the user and from tools. Where a tool's
// images go in a request, how many images stay, which ones a compaction strips, and what a model that cannot see does
// with one. A route's own image budget, when exceeded, offloads the oldest images and retries in every preset. The
// rules are rules.mjs; plugin.mjs applies them; transforms.mjs places images in each request.
import { optionTable } from "../token-budget/agents.mjs";
import { namesTransform, placementTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** DeepSeek Harness's image-offload plugin, whose own row the platform turns off: this feature mounts its instance. */
export const IMAGE_OFFLOAD = "@deepseek-ai/dsh-compaction-image-offload";

export default {
  id: "media-in-context",
  title: "Images in context",
  summary: "Where the images tools return go, how many images an agent's context keeps, and what a model that cannot see reads.",
  options: [
    {
      id: "toolImagesPlacement",
      kind: "select",
      perAgent: true,
      label: "Images a tool returns",
      help: "Inside the tool's result, after it in a user message only where the provider cannot take images in a tool result (OpenAI-compatible servers cannot), or always after it, with a caption, joined to the next user message so two never touch.",
      choices: [
        { id: "inToolResult", label: "In the tool result", help: "The images stay inside the tool's result. Some servers reject images there." },
        { id: "userTurnIfUnsupported", label: "After it when needed", help: "Where the provider cannot take images in a tool result, they follow in a user message, as the model adapter sends them." },
        { id: "userTurn", label: "Always after it", help: "The images follow in a user message captioned 'Images returned by the tool call above:', at most four a result." },
      ],
      presets: { littlewhale: "userTurnIfUnsupported", deepseek: "userTurnIfUnsupported", kilo: "userTurnIfUnsupported", unsloth: "userTurn" },
      from: { deepseek: "pi-ai's adapters", kilo: "media in tool results moved to a user message when unsupported", unsloth: "MCP image promotion (mcp_images.py)" },
    },
    {
      id: "maxImagesInContext",
      kind: "number",
      min: 1,
      max: 100,
      unlimited: true,
      perAgent: true,
      label: "Images kept in context",
      help: "Past this many images, the oldest are replaced by a line of text naming them, half of this many at once and at least four, so the prompt stays the same between drops: each drop makes the model read most of the conversation again. A 1024x768 picture takes about 800 tokens. Small vision models degrade quickly with many images; a large window has room for more.",
      presets: { littlewhale: 4, deepseek: null, kilo: null, unsloth: 8 },
      from: { deepseek: "route image budget (offload on demand only)", unsloth: "MAX_TOTAL_MODEL_IMAGES" },
    },
    {
      id: "stripImagesAfterCompaction",
      kind: "toggle",
      perAgent: true,
      label: "Drop old images after a compaction",
      help: "After the context is compacted, images older than the newest user message are replaced by a line of text.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "historical media stripped after a summary" },
    },
    {
      id: "imagesForTextOnlyModels",
      kind: "select",
      perAgent: true,
      label: "Images for a model that cannot see",
      help: "Refuse ends the turn with an error naming the model. Placeholder replaces each image with a line naming it, so a text-only agent fed by one that makes images keeps working.",
      choices: [
        { id: "refuse", label: "Refuse", help: "A message with an image fails, naming the model." },
        { id: "placeholder", label: "Placeholder", help: "Each image reads [image <name>: this model cannot see images]." },
      ],
      presets: { littlewhale: "placeholder", deepseek: "refuse", kilo: "refuse", unsloth: "refuse" },
      from: { deepseek: "read_image fails on text-only models", unsloth: "images blocked for non-vision models" },
    },
  ],
  behaviors: [
    { id: "user-turn", text: "Under userTurn, tool results with two images are followed by a user message with Unsloth Studio's caption and both images, merged into a user message right after it, so two never touch.", on: "scripted" },
    { id: "if-unsupported", text: "Under userTurnIfUnsupported, on a Chat Completions route, which cannot take images in a tool result, the images follow the result as the adapter sends them.", on: "scripted" },
    { id: "in-tool-result", text: "Under inToolResult, a tool's images are sent inside its tool message.", on: "scripted" },
    { id: "cap-in-steps", text: "With maxImagesInContext 4 and nine images, a request holds at most four, the others read as placeholders, and they are removed four at a time; with a cap of twelve, six at a time, and between two drops each request begins with the whole of the one before.", on: "scripted" },
    { id: "strip-after-compaction", text: "After a compaction with stripImagesAfterCompaction, no image older than the newest user message is sent.", on: "scripted" },
    { id: "text-only-placeholder", text: "For a text-only model under placeholder, the request has no image and reads [image <name>: this model cannot see images], and read_image answers the same.", on: "scripted" },
    { id: "text-only-refuse", text: "For a text-only model under refuse, a message with an image ends the turn with an error naming the model.", on: "scripted" },
    { id: "budget-offload", text: "A request past the route's image budget offloads the oldest images (image/offload) and the step is sent again, with no compaction.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return {
      root: [
        { id: "littlewhale-media-in-context", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } },
        { id: "lw-image-offload", name: IMAGE_OFFLOAD },
      ],
      gateway: [placementTransform, namesTransform],
    };
  },
};
