// The tool library behind /api/tools: the repository's tools/ folder. A tool is a JSON file giving its id, name,
// summary, category, source, availability, parameters, and the prompt library files holding its description and
// guidance (see tools/README.md). Reading a tool brings those prompts along.
import { fileURLToPath } from "node:url";
import { createLibrary } from "./library.mjs";
import { readPrompt } from "./prompt-library.mjs";

const tools = createLibrary({
  root: fileURLToPath(new URL("../tools/", import.meta.url)),
  type: "tool",
  extension: ".json",
  parse,
  entry: (tool) => ({ label: tool.name, id: tool.id, summary: tool.summary, experimental: tool.experimental }),
});

/** A tool file's fields, checked and filled in; null for a file that is not a tool. */
function parse(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || typeof value.id !== "string" || !value.id) return null;
  const string = (x) => (typeof x === "string" && x ? x : null);
  return {
    id: value.id,
    name: string(value.name) ?? value.id,
    summary: string(value.summary),
    category: string(value.category),
    source: string(value.source),
    availability: string(value.availability),
    experimental: value.experimental === true,
    prompt: string(value.prompt),
    guidance: Array.isArray(value.guidance) ? value.guidance.filter((path) => typeof path === "string") : [],
    parameters: Array.isArray(value.parameters)
      ? value.parameters
          .filter((p) => p && typeof p.name === "string")
          .map((p) => ({
            name: p.name,
            type: typeof p.type === "string" ? p.type : "",
            required: p.required === true,
            description: typeof p.description === "string" ? p.description : "",
            ...("default" in p && { default: p.default }),
          }))
      : [],
  };
}

export const listTools = (path) => tools.list(path);

/** Every tool, each with the labels of its folders. */
export const allTools = () => tools.all();

/** One tool, with the text of its description prompt and of its guidance; a missing prompt is left out. */
export async function readTool(path) {
  const tool = await tools.read(path);
  if (!tool) return null;
  const load = async (promptPath) => {
    const prompt = promptPath && (await readPrompt(promptPath));
    return prompt && { path: prompt.path, name: prompt.name, kind: prompt.kind ?? null, text: prompt.text };
  };
  const [prompt, ...guidance] = await Promise.all([load(tool.prompt), ...tool.guidance.map(load)]);
  return { ...tool, prompt, guidance: guidance.filter(Boolean) };
}
