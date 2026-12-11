// The skills family's model-facing descriptions and parameters, read from the tool library: `skill` is
// LittleWhale's merged tool (tools/littlewhale/other/skill.json, prompts/littlewhale/tools/skill.md), and
// `create_skill` is Unsloth Studio's, kept as it defines it (tools/vendor/unsloth-studio/other/create-skill.json,
// prompts/vendor/unsloth-studio/tools/create-skill.md). The texts of the tools' results are the skills feature's
// (features/skills/loading.mjs) and create.mjs's.
import { readFileSync } from "node:fs";
import { descriptionOf, parametersOf } from "../agents/texts.mjs";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** Each tool of the family, by id: its prompt file and its library file. */
export const LIBRARY = {
  skill: { prompt: "littlewhale/tools/skill.md", file: "tools/littlewhale/other/skill.json" },
  create_skill: { prompt: "vendor/unsloth-studio/tools/create-skill.md", file: "tools/vendor/unsloth-studio/other/create-skill.json" },
};

/**
 * A tool's description and its parameters as DeepSeek Harness's `defineTool` takes them, read from the library.
 * @param {keyof typeof LIBRARY} id
 * @returns {{ description: string, parameters: Record<string, object> }}
 */
export function libraryTool(id) {
  const entry = LIBRARY[id];
  const description = descriptionOf(readFileSync(new URL(`prompts/${entry.prompt}`, ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL(entry.file, ROOT), "utf8"));
  return { description, parameters: parametersOf(parameters) };
}
