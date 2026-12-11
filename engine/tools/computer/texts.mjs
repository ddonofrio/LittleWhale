// The computer tool's model-facing description and parameters, read from the tool library, where they are kept as
// Unsloth Studio defines them (tools/vendor/unsloth-studio/computer-use/computer.json,
// prompts/vendor/unsloth-studio/tools/computer.md): the description of the coordinates the agent's model answers in,
// with the system's name and its shortcut key filled in, and Studio's JSON Schema, `then`'s items spelled out because
// some providers reject a bare object. It reads files and decides nothing.
import { readFileSync } from "node:fs";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** The tool's library file and prompt file. */
export const LIBRARY = { file: "tools/vendor/unsloth-studio/computer-use/computer.json", prompt: "prompts/vendor/unsloth-studio/tools/computer.md" };

/** The prompt file's section for each coordinate mode. */
const SECTIONS = { pixels: "Pixel coordinates", grid: "Grid coordinates (0 to 1000)" };

/**
 * The tool's description for a coordinate mode, a system, and its shortcut key.
 * @param {"pixels" | "grid"} mode
 * @param {{ os: string, shortcutModifier: string }} system
 * @returns {string}
 */
export function description(mode, { os, shortcutModifier }) {
  const markdown = readFileSync(new URL(LIBRARY.prompt, ROOT), "utf8");
  const heading = `## ${SECTIONS[mode]}\n`;
  const start = markdown.indexOf(heading);
  if (start === -1) throw new Error(`${LIBRARY.prompt} has no section "${SECTIONS[mode]}".`);
  const body = markdown.slice(start + heading.length).split(/\n## /)[0].trim();
  return fill(body, { os, shortcutModifier });
}

/** A library text with `{{os_name}}` and `{{mod}}` filled in. */
function fill(text, { os, shortcutModifier }) {
  return text.replaceAll("{{os_name}}", os).replaceAll("{{mod}}", shortcutModifier);
}

/**
 * A library parameter's JSON Schema.
 * @param {{ type: string, description?: string }} parameter
 * @param {Record<string, unknown>} [items]  the schema of an array's object items
 * @returns {Record<string, unknown>}
 */
export function parameterSchema(parameter, items) {
  const values = /^"[^"]*"(?: \| "[^"]*")+$/.test(parameter.type) ? [...parameter.type.matchAll(/"([^"]*)"/g)].map((match) => match[1]) : null;
  let schema;
  if (values) schema = { type: "string", enum: values };
  else if (parameter.type === "array<number>") schema = { type: "array", items: { type: "number" } };
  else if (parameter.type === "array<object>") schema = { type: "array", items };
  else schema = { type: parameter.type };
  return parameter.description ? { ...schema, description: parameter.description } : schema;
}

/**
 * The tool's parameters as a JSON Schema object.
 * @param {{ os: string, shortcutModifier: string }} system
 * @returns {Record<string, unknown>}
 */
export function parameters(system) {
  const { parameters: list } = JSON.parse(readFileSync(new URL(LIBRARY.file, ROOT), "utf8"));
  const described = list.map((parameter) => ({ ...parameter, description: fill(parameter.description ?? "", system) }));
  const inner = described.filter((parameter) => parameter.name.startsWith("then[]."));
  const items = {
    type: "object",
    properties: Object.fromEntries(inner.map((parameter) => [parameter.name.slice("then[].".length), parameterSchema(parameter)])),
    required: inner.filter((parameter) => parameter.required).map((parameter) => parameter.name.slice("then[].".length)),
  };
  const outer = described.filter((parameter) => !parameter.name.includes("[]"));
  return {
    type: "object",
    properties: Object.fromEntries(outer.map((parameter) => [parameter.name, parameterSchema(parameter, items)])),
    required: outer.filter((parameter) => parameter.required).map((parameter) => parameter.name),
  };
}
