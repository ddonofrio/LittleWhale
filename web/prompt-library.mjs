// The prompt library behind /api/prompts: the repository's prompts/ folder. A prompt is a Markdown file whose
// front matter gives its name, source, kind, and when it is used (see prompts/README.md).
import { fileURLToPath } from "node:url";
import { createLibrary } from "./library.mjs";

const FIELDS = ["name", "source", "kind", "used"];

export const prompts = createLibrary({
  root: fileURLToPath(new URL("../prompts/", import.meta.url)),
  type: "prompt",
  extension: ".md",
  parse,
  entry: (prompt) => ({ ...(prompt.name && { label: prompt.name }), kind: prompt.kind ?? null }),
});

/** Split a prompt file into its front matter fields and its text; null for a file without front matter. */
function parse(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    if (FIELDS.includes(key)) fields[key] = line.slice(colon + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { ...fields, text: match[2].trim() };
}

/** One prompt with a name: its own, or its file's. */
export async function readPrompt(path) {
  return withName(await prompts.read(path));
}

/**
 * A prompt as the library read it, with the name it shows: its own, or its file's label when its front matter has no
 * name or an empty one (`name:` with nothing after it), as the list of prompts shows it.
 */
export function withName(prompt) {
  return prompt && { ...prompt, name: prompt.name || prompt.trail.at(-1).label };
}

export const listPrompts = (path) => prompts.list(path);

/** Every prompt, each with the labels of its folders. */
export const allPrompts = () => prompts.all();
