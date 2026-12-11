// The computer family's preset plugin, one per agent given the tool: it registers `computer` with Studio's
// description for the coordinates the agent's model answers in, and runs each call through the root plugin's
// `littlewhaleComputer` service. The tool takes part in a step only when the step's model sees images. Studio reads
// the arguments itself, in any dialect a model writes, so the registry does not check them against the schema: the
// definition is written out rather than made with `defineTool`, whose check would refuse Anthropic's `left_click`.
import { importDsh } from "../../runtime/dsh.mjs";
import { description, parameters } from "./texts.mjs";
import { TOOL } from "./plugin.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-computer-tool";

/** The tool registry and the root plugin's service. */
export const inject = ["tools", "littlewhaleComputer"];

/** What a call returns: the text the model reads and the stored screenshot, when one was taken. */
export const OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { text: { type: "string" }, image: { type: "object", additionalProperties: true } },
  required: ["text"],
};

/**
 * The content blocks a call's value renders to.
 * @param {unknown} _args
 * @param {{ text: string, image?: object }} value
 * @returns {object[]}
 */
export function render(_args, value) {
  return [{ type: "text", text: value.text }, ...(value.image ? [{ type: "image", attachment: value.image }] : [])];
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ mode: "pixels" | "grid" }} config
 */
export async function apply(ctx, config) {
  const service = ctx.littlewhaleComputer;
  if (service.unavailable) return;
  const { HarnessError } = await importDsh("llm/llm/lib/index.js");

  /** Whether the model of a step sees images; a model that declares nothing is taken to see. */
  const seesImages = async ({ modelSelection, signal }) => {
    try {
      const info = await ctx.get("llm")?.resolveModelInfo(modelSelection.provider, modelSelection.model, signal);
      return !info?.inputModalities || info.inputModalities.includes("image");
    } catch {
      return true;
    }
  };

  ctx.tools.register(
    {
      name: TOOL,
      description: description(config.mode, service.system),
      parameters: parameters(service.system),
      output: { schema: OUTPUT_SCHEMA, render },
      async execute(args, exec) {
        const answer = await service.execute(args, exec, config.mode);
        if (!answer.image) return { text: answer.text };
        const attachments = ctx.get("attachments");
        if (!attachments) throw new HarnessError("the screen could not be kept: no attachment store is mounted.");
        const image = await attachments.saveImage({ data: new Uint8Array(answer.image), mediaType: "image/jpeg", name: "screen.jpg" });
        return { text: answer.text, image: JSON.parse(JSON.stringify(image)) };
      },
    },
    { when: seesImages },
  );
}
