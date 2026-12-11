// The system-prompt-assembly feature: how each agent's system prompt is put together. Its options choose the
// harness identity it opens with, the prompt an agent without one falls back to, whether Unsloth Studio's prompt
// variables are resolved, the order the sections take, and the project whose wording every prompt feature uses
// (`promptStyle`, read through style.mjs). The texts and rules are prompts.mjs, the sections and their orders
// sections.mjs (the seam other prompt features register through), and plugin.mjs applies them in each preset.
import { resolveTimeZone } from "../date-time/rules.mjs";
import { PROMPT_STYLES } from "./style.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The zone a configured name stands for, or "" (the machine's) when it is empty or not a zone: the date-time
 * feature refuses a wrong one when it is mounted.
 * @param {unknown} name
 * @returns {string}
 */
function zoneOf(name) {
  if (typeof name !== "string" || !name) return "";
  try {
    return resolveTimeZone(name);
  } catch {
    return "";
  }
}

/** The text of a style's choice, for its label. */
const STYLE_LABELS = { littlewhale: "LittleWhale", deepseek: "DeepSeek Harness", kilo: "Kilo Code", unsloth: "Unsloth Studio" };

export default {
  id: "system-prompt-assembly",
  title: "System prompt",
  summary: "How each agent's system prompt is put together: the identity it opens with, the agent's own prompt, and the order of its sections.",
  options: [
    {
      id: "promptStyle",
      kind: "select",
      perAgent: true,
      label: "Wording of harness texts",
      help: "Which project's wording the harness's own texts take: instruction files, the environment, reminders. Each preset uses its own.",
      choices: PROMPT_STYLES.map((id) => ({ id, label: STYLE_LABELS[id], help: id === "littlewhale" ? "Short, direct texts written for small models." : `The texts ${STYLE_LABELS[id]} sends.` })),
      presets: { littlewhale: "littlewhale", deepseek: "deepseek", kilo: "kilo", unsloth: "unsloth" },
      from: { deepseek: "DeepSeek Harness's own texts", kilo: "Kilo Code's own texts", unsloth: "Unsloth Studio's own texts" },
    },
    {
      id: "harnessIdentity",
      kind: "select",
      perAgent: true,
      label: "Harness identity",
      help: "A line or block before the agent's prompt that says what runs it. Small models do best with none: the agent's prompt is its persona.",
      choices: [
        { id: "none", label: "None", help: "The system prompt starts with the agent's prompt (or the date, when the date line is on)." },
        { id: "deepseek", label: "One line", help: "\"You are an AI agent powered by DeepSeek Harness.\"" },
        { id: "kilo-soul", label: "Persona block", help: "A persona: a skilled software engineer, direct, not conversational (Kilo Code)." },
      ],
      presets: { littlewhale: "none", deepseek: "deepseek", kilo: "kilo-soul", unsloth: "none" },
      from: { deepseek: "includeHarnessIdentity", kilo: "soul.txt", unsloth: "no identity" },
    },
    {
      id: "fallbackPrompt",
      kind: "select",
      perAgent: true,
      advanced: true,
      label: "Prompt for an agent without one",
      help: "What an agent whose prompt is empty is told instead.",
      choices: [
        { id: "name-only", label: "Its name", help: "\"You are <agent name>.\"" },
        { id: "deepseek-persona", label: "A coding agent", help: "\"You are a coding agent powered by the <model> model.\"" },
        { id: "per-model", label: "Long prompt by model family", help: "A long prompt for the model's family (Claude, GPT, Gemini, Kimi, …), chosen from the model's id (Kilo Code)." },
      ],
      presets: { littlewhale: "name-only", deepseek: "deepseek-persona", kilo: "per-model", unsloth: "name-only" },
      from: { deepseek: "sdk persona prefix", kilo: "provider prompt by model id", unsloth: "no system prompt" },
    },
    {
      id: "sectionOrder",
      kind: "select",
      perAgent: true,
      advanced: true,
      label: "Section order",
      help: "The order of the system prompt's sections. The date line, when on, always comes first.",
      choices: [
        { id: "littlewhale", label: "Agent's prompt last", help: "Harness texts first, then the agent's prompt, then skills and memory: the agent's own words come last for a small model." },
        { id: "deepseek", label: "Agent's prompt, then tools", help: "Identity, the agent's prompt, then tool guidance (DeepSeek Harness)." },
        { id: "kilo", label: "Agent's prompt, then context", help: "Identity, the agent's prompt, the environment, memory, instructions, tools, skills (Kilo Code)." },
        { id: "unsloth", label: "Instruction files first", help: "Instruction files, the agent's prompt, then memory, tool guidance, and skills (Unsloth Studio)." },
      ],
      presets: { littlewhale: "littlewhale", deepseek: "deepseek", kilo: "kilo", unsloth: "unsloth" },
      from: { deepseek: "section orders", kilo: "system array order", unsloth: "client prompt, then server additions" },
    },
    {
      id: "promptVariables",
      kind: "toggle",
      label: "Prompt variables",
      help: "Replace {{$date}}, {{$time}}, and {{$now}} in agents' prompts with the date and time when each request is built. Off, a prompt reaches the model exactly as written. {{$time}} changes every request, so the provider cannot reuse its cache.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "{{$date}}, {{$time}}, {{$now}} system variables" },
    },
  ],
  behaviors: [
    { id: "identity-first", text: "With harnessIdentity deepseek, the system message's first line is DeepSeek Harness's identity sentence; with none, the system message starts with the agent's prompt.", on: "scripted" },
    { id: "prompt-trimmed", text: "The agent's prompt reaches the model trimmed, as one section.", on: "scripted" },
    { id: "braces-literal", text: "With promptVariables off, a prompt holding {{foo}} reaches the model byte for byte: no zero-width space, no substitution.", on: "scripted" },
    { id: "variables-resolved", text: "With promptVariables on, {{$date}} becomes the date as YYYY-MM-DD and an unknown {{x}} stays as written.", on: "scripted" },
    { id: "stable-across-steps", text: "Two steps with no change in between send byte-identical system messages.", on: "scripted" },
    { id: "section-order", text: "Under sectionOrder littlewhale the agent's prompt follows the instructions and tool guidance; under kilo it follows the identity; under unsloth it follows the instructions and precedes tool guidance; under deepseek tool guidance follows it.", on: "scripted" },
    { id: "one-update-per-change", text: "The session log holds one system message for each change of the assembled sections, and none for a step that changed nothing.", on: "scripted" },
  ],
  /**
   * The row of each agent's preset.
   * @param {{ definition: object, optionsFor: (agent: object) => Record<string, unknown>, routes: Record<string, string> }} input  `routes`: provider id →
   *   runtime route; the date-time feature's `timeZone` is the variables' zone
   */
  compile({ definition, optionsFor, routes = {} }) {
    const providers = Object.fromEntries(Object.entries(routes).map(([providerId, route]) => [route, providerId]));
    return {
      preset(agent) {
        const own = optionsFor(agent);
        return [{
          id: "littlewhale-system-prompt-assembly",
          name: PLUGIN,
          config: {
            harnessIdentity: own.harnessIdentity,
            fallbackPrompt: own.fallbackPrompt,
            sectionOrder: own.sectionOrder,
            promptVariables: own.promptVariables,
            prompt: agent.prompt ?? "",
            agentName: agent.name,
            providers,
            timeZone: zoneOf(definition?.options?.["date-time"]?.timeZone),
          },
        }];
      },
    };
  },
};
