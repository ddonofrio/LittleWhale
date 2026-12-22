// The agents family's model-facing texts. Each tool's description is the body of its prompt file under
// prompts/littlewhale/tools (the file's front matter and its "Parameters" section left out), so the prompt library
// shows exactly what the model reads; the parameters are the tool's library file under tools/littlewhale/agents.
// The harness appends lists to some descriptions where a paragraph starts "The harness appends" (ported from
// web/runtime/swarm-state.mjs `withModels`, `withEfforts`).
import { readFileSync } from "node:fs";
import { schemaOfType } from "../library.mjs";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** Each tool of the family by id: its prompt file and its library file. */
export const LIBRARY = {
  subagent: { prompt: "littlewhale/tools/subagent.md", file: "tools/littlewhale/agents/subagent.json" },
  subagent_fork: { prompt: "littlewhale/tools/subagent-fork.md", file: "tools/littlewhale/agents/subagent-fork.json" },
  list_subagent_models: { prompt: "littlewhale/tools/list-subagent-models.md", file: "tools/littlewhale/agents/list-subagent-models.json" },
  send_message: { prompt: "littlewhale/tools/send-message.md", file: "tools/littlewhale/agents/send-message.json" },
  list_agents: { prompt: "littlewhale/tools/list-agents.md", file: "tools/littlewhale/agents/list-agents.json" },
  wait_agent: { prompt: "littlewhale/tools/wait-agent.md", file: "tools/littlewhale/agents/wait-agent.json" },
  interrupt_agent: { prompt: "littlewhale/tools/interrupt-agent.md", file: "tools/littlewhale/agents/interrupt-agent.json" },
  set_model: { prompt: "littlewhale/tools/set-model.md", file: "tools/littlewhale/agents/set-model.json" },
  set_reasoning_effort: { prompt: "littlewhale/tools/set-reasoning-effort.md", file: "tools/littlewhale/agents/set-reasoning-effort.json" },
};

/**
 * The description a prompt file gives: its body without front matter and without its "## Parameters" section.
 * @param {string} markdown
 * @returns {string}
 */
export function descriptionOf(markdown) {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, "");
  return body.split(/\n## Parameters\b/)[0].trim();
}

/**
 * A tool's description and parameters, read from the library.
 * @param {keyof typeof LIBRARY} id
 * @returns {{ description: string, parameters: { name: string, type: string, required?: boolean, description: string, enum?: string[] }[] }}
 */
export function libraryTool(id) {
  const entry = LIBRARY[id];
  const description = descriptionOf(readFileSync(new URL(`prompts/${entry.prompt}`, ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL(entry.file, ROOT), "utf8"));
  return { description, parameters };
}

/**
 * Put a text in place of the paragraph that starts "The harness appends", or after the description when it has
 * none. From web/runtime/swarm-state.mjs.
 * @param {string} description
 * @param {string} text
 * @returns {string}
 */
export function replaceAppendix(description, text) {
  const paragraphs = description.split(/\n\n/);
  const at = paragraphs.findIndex((paragraph) => paragraph.startsWith("The harness appends"));
  if (at === -1) return `${description}\n\n${text}`;
  paragraphs[at] = text;
  return paragraphs.join("\n\n");
}

/** How the paragraph starts that tells a model its launches in all are limited. */
const LAUNCH_LIMIT = "Your swarm limits how many subagents it launches in all";

/**
 * The subagent description for an agent whose swarms set no limit in all: without the paragraph on that limit,
 * which would have it spare launches it need not spare.
 * @param {string} description
 * @returns {string}
 */
export function withoutLaunchLimit(description) {
  return description.split(/\n\n/).filter((paragraph) => !paragraph.startsWith(LAUNCH_LIMIT)).join("\n\n");
}

/**
 * The set_model description with the agent's models, the current one marked. From web/runtime/swarm-state.mjs.
 * @param {string} description
 * @param {{ id: string, name: string, provider: string }[]} models
 * @param {string | undefined} current
 * @returns {string}
 */
export function withModels(description, models, current) {
  const list = models.map((model) => `${model.id}: ${model.name} (${model.provider})${model.id === current ? " [current]" : ""}`).join("\n");
  return replaceAppendix(description, `Your models:\n${list}`);
}

/**
 * The set_reasoning_effort description with the levels of the current model. From web/runtime/swarm-state.mjs.
 * @param {string} description
 * @param {string[]} levels
 * @param {string | null | undefined} current
 * @returns {string}
 */
export function withEfforts(description, levels, current) {
  const list = levels.length ? levels.map((level) => `${level}${level === current ? " [current]" : ""}`).join("\n") : "Your current model reports no levels.";
  return replaceAppendix(description, `Levels of your current model:\n${list}`);
}

/**
 * set_model's refusal of a model the agent does not have. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} model
 * @param {string[]} ids
 * @returns {string}
 */
export function notYourModelText(model, ids) {
  return `"${model}" is not one of your models: ${ids.join(", ")}.`;
}

/**
 * set_model's confirmation. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name
 * @param {string} provider
 * @returns {string}
 */
export function modelSetText(name, provider) {
  return `From your next step you run on ${name} (${provider}).`;
}

/**
 * set_reasoning_effort's refusal of a level the current model lacks. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} effort
 * @param {string[]} levels
 * @returns {string}
 */
export function notALevelText(effort, levels) {
  return levels.length ? `"${effort}" is not a level of your current model: ${levels.join(", ")}.` : "Your current model has no reasoning levels to choose from.";
}

/** set_reasoning_effort's refusal before the agent's model is known. From web/runtime/cordis/swarm-tools.mjs. */
export const MODEL_UNKNOWN_TEXT = "Your model is not known yet.";

/**
 * set_reasoning_effort's confirmation. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} effort
 * @returns {string}
 */
export function effortSetText(effort) {
  return `From your next step your reasoning effort is ${effort}.`;
}

/**
 * The parameters of DeepSeek Harness's `defineTool` from a library file's parameters, keeping only the names given.
 * A library type (`"a" | "b"`, `array<string>`) becomes its schema (../library.mjs `schemaOfType`).
 * @param {{ name: string, type: string, required?: boolean, description: string, additionalProperties?: boolean }[]} parameters
 * @param {(name: string) => boolean} [keep]
 * @returns {Record<string, object>}
 */
export function parametersOf(parameters, keep = () => true) {
  return Object.fromEntries(
    parameters
      .filter((item) => keep(item.name))
      .map((item) => [
        item.name,
        {
          ...schemaOfType(item.type),
          ...(item.required ? { required: true } : {}),
          ...(item.additionalProperties !== undefined ? { additionalProperties: item.additionalProperties } : {}),
          description: item.description,
        },
      ]),
  );
}
