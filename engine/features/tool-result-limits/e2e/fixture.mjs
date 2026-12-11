// A test tool standing in for a tool whose result has no bound of its own: `make_text` returns `lines` numbered
// lines, each padded with dots to `width` characters (`line 1....`), joined by line breaks, or `repeat` copies of
// `char` on one line. Mounted in the agent's preset by the fixture family `makeText` (below), which the tests of
// this folder name in `families`.
import { importDsh } from "../../../runtime/dsh.mjs";

export const name = "littlewhale-make-text-fixture";
export const inject = ["tools"];

/**
 * The text `make_text` returns for its arguments; the tests compute what they expect with it.
 * @param {{ lines?: number, width?: number, char?: string, repeat?: number }} args
 * @returns {string}
 */
export function makeText({ lines = 0, width = 0, char = "x", repeat = 0 } = {}) {
  if (repeat) return char.repeat(repeat);
  return Array.from({ length: lines }, (_, index) => `line ${index + 1}`.padEnd(width, ".")).join("\n");
}

/** The fixture family whose one tool is `make_text`. */
export const makeTextFamily = {
  id: "make-text-fixture",
  title: "Make text fixture",
  tools: [{ id: "make_text", classes: [] }],
  compile: () => ({ preset: [{ id: "littlewhale-make-text-fixture", name: import.meta.url }], surface: { make_text: { from: "make_text" } } }),
};

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export async function apply(ctx) {
  const { defineTool } = await importDsh("core/tools/lib/index.js");
  ctx.tools.register(
    defineTool({
      name: "make_text",
      description: "Return generated text.",
      parameters: {
        lines: { type: "number", description: "How many numbered lines." },
        width: { type: "number", description: "The width each line is padded to." },
        char: { type: "string", description: "The character repeated." },
        repeat: { type: "number", description: "How many times to repeat it." },
      },
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args) {
        return makeText(args ?? {});
      },
    }),
  );
}
