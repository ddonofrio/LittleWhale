// The browser tools' model-facing descriptions and parameters, read from the tool library: most are kept as Unsloth
// Studio defines them (tools/vendor/unsloth-studio/web/browser-*.json, prompts/vendor/unsloth-studio/tools/
// browser-*.md); the three whose Studio text speaks of its browser panel beside the chat, and of file tools the engine
// does not offer, browser_scroll, which turns a real wheel, browser_press_key, which presses any key, and
// browser_screenshot, which can keep its picture in a file, are LittleWhale's adaptations, and browser_hold_key is its own
// (tools/littlewhale/web, prompts/littlewhale/tools). A parameter whose
// library type lists its values (`"Enter" | "Escape"`) becomes a string with an enum.
import { readFileSync } from "node:fs";
import { descriptionOf } from "../agents/texts.mjs";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** The family's tools, by id, in the order Studio offers them. */
export const TOOL_IDS = [
  "browser_navigate", "browser_snapshot", "browser_find", "browser_click", "browser_move_mouse", "browser_drag", "browser_type",
  "browser_select", "browser_scroll", "browser_press_key", "browser_hold_key", "browser_evaluate", "browser_screenshot", "browser_history", "browser_tabs",
];

/** The tools whose descriptions are LittleWhale's: its adaptations of Studio's, and browser_hold_key, its own. */
export const OWN_TEXTS = ["browser_navigate", "browser_scroll", "browser_press_key", "browser_hold_key", "browser_screenshot", "browser_history", "browser_tabs"];

/**
 * A tool's library file and prompt file, relative to the repository's root and to prompts/.
 * @param {string} id
 * @returns {{ file: string, prompt: string }}
 */
export function libraryFiles(id) {
  const slug = id.replace(/_/g, "-");
  if (OWN_TEXTS.includes(id)) return { file: `tools/littlewhale/web/${slug}.json`, prompt: `littlewhale/tools/${slug}.md` };
  return { file: `tools/vendor/unsloth-studio/web/${slug}.json`, prompt: `vendor/unsloth-studio/tools/${slug}.md` };
}

/**
 * A library parameter as DeepSeek Harness's `defineTool` takes it.
 * @param {{ type: string, required?: boolean, description: string }} parameter
 * @returns {Record<string, unknown>}
 */
export function parameterSchema(parameter) {
  const values = /^"[^"]*"(?: \| "[^"]*")+$/.test(parameter.type) ? [...parameter.type.matchAll(/"([^"]*)"/g)].map((match) => match[1]) : null;
  return {
    type: values ? "string" : parameter.type,
    ...(values ? { enum: values } : {}),
    ...(parameter.required ? { required: true } : {}),
    description: parameter.description,
  };
}

/**
 * A tool's description and parameters, read from the library.
 * @param {string} id
 * @returns {{ description: string, parameters: Record<string, Record<string, unknown>> }}
 */
export function libraryTool(id) {
  const { file, prompt } = libraryFiles(id);
  const description = descriptionOf(readFileSync(new URL(`prompts/${prompt}`, ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL(file, ROOT), "utf8"));
  return { description, parameters: Object.fromEntries(parameters.map((parameter) => [parameter.name, parameterSchema(parameter)])) };
}

/** Added to browser_evaluate's description when the agent's browserFileScripts is allow: Studio's text says the user
 *  is asked every time, which a page of the agent's own folder no longer does. LittleWhale's own. */
export const FILE_SCRIPTS_NOTE = "In a page opened from a file of the workspace, the script runs without asking the user.";

/**
 * A tool's description and parameters as the agent is offered them: the library's, with browser_evaluate's saying
 * when a script runs without asking.
 * @param {string} id
 * @param {{ fileScripts?: string }} settings
 * @returns {{ description: string, parameters: Record<string, Record<string, unknown>> }}
 */
export function toolText(id, { fileScripts } = {}) {
  const tool = libraryTool(id);
  if (id !== "browser_evaluate" || fileScripts !== "allow") return tool;
  return { ...tool, description: `${tool.description} ${FILE_SCRIPTS_NOTE}` };
}
