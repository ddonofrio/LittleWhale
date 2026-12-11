// The reasoning feature: whether a request thinks when the agent model sets no effort, whether past thoughts are
// kept, a thinking budget that leaves the answer room in the window, and thoughts written inline in the answer's
// text moved to the reasoning. The rules are rule.mjs; plugin.mjs sets the request fields; transforms.mjs holds
// the gateway transforms.
import { PROVIDER_KINDS } from "../../compile/providers.mjs";
import { agentModels, presetIdOf } from "../provider-connections/agent-models.mjs";
import { inlineThinkTransform, windowBudgetTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "reasoning",
  title: "Reasoning",
  summary: "Whether models think by default, whether past thoughts are kept, the thinking budget, and thoughts written inside the answer.",
  options: [
    {
      id: "thinkingDefault",
      kind: "select",
      label: "Thinking when the agent sets no effort",
      help: "Whether a request asks the model to think when the agent's model sets no reasoning effort. Sent as the chat-template argument enable_thinking, which local servers take; an effort set on the agent's model always wins.",
      choices: [
        { id: "provider", label: "The provider's default", help: "Send nothing; the server decides." },
        { id: "on", label: "Think", help: "Ask every model to think." },
        { id: "off", label: "Do not think", help: "Ask every model not to think." },
        { id: "unsloth-families", label: "By model size", help: "Qwen3.5 and Qwen3.6 models of 9B or less do not think; larger ones do; other models keep the server's default (Unsloth Studio)." },
      ],
      presets: { littlewhale: "unsloth-families", deepseek: "provider", kilo: "provider", unsloth: "unsloth-families" },
      from: { deepseek: "the route's default effort", kilo: "the model's default variant", unsloth: "load-time thinking default: Qwen3.5/3.6 of 9B or less off" },
    },
    {
      id: "preserveThinking",
      kind: "select",
      label: "Keep past thoughts",
      help: "Whether the chat template keeps the thoughts of earlier answers in the prompt (the chat-template argument preserve_thinking). The template's default sends nothing.",
      choices: [
        { id: "template", label: "The template's default", help: "Send nothing." },
        { id: "on", label: "Keep", help: "Send preserve_thinking: true." },
        { id: "off", label: "Drop", help: "Send preserve_thinking: false." },
      ],
      advanced: true,
      presets: { littlewhale: "template", deepseek: "template", kilo: "template", unsloth: "off" },
      from: { deepseek: "not sent", kilo: "not sent", unsloth: "preserve_thinking, off unless the template keeps thoughts" },
    },
    {
      id: "windowThinkingBudget",
      kind: "toggle",
      label: "Leave the answer room",
      help: "On a provider no catalog describes, such as a local server, send a thinking budget (thinking_budget_tokens) that leaves the answer at least a quarter of the room the prompt leaves in the window. Needs the model's context window in the definition.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "no budget", kilo: "no budget", unsloth: "cut_thought.window_budget, sent as thinking_budget_tokens" },
    },
    {
      id: "inlineThinkTags",
      kind: "toggle",
      label: "Read thoughts written in the answer",
      help: "Move a thought the model writes at the start of its answer between <think>, <thinking>, or [THINK] tags into the reasoning, for servers that do not separate it. Text that does not start with a tag is the answer and streams as it comes.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "reasoning only from the provider's own field", kilo: "reasoning only from the provider's own field", unsloth: "_text_outside_think" },
    },
    {
      id: "thoughtOpenedByTemplate",
      kind: "toggle",
      perAgent: true,
      when: { option: "inlineThinkTags", is: [true] },
      label: "The template opens the thought",
      help: "The agent's chat template writes the opening thinking tag itself, so the model's text starts inside its thought and only a closing tag appears. When on, a request that thinks streams as reasoning until the closing tag, and a thought never closed is all reasoning. Off is safe: with it on, a model that does not think would have its whole answer read as reasoning.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "no inline thoughts", kilo: "no inline thoughts", unsloth: "prompt_opens_reasoning_channel reads the rendered prompt, which a remote server does not show: off" },
    },
  ],
  behaviors: [
    { id: "small-qwen-no-thinking", text: "Under Unsloth Studio's rule, a Qwen3.5 model of 4B is asked not to think, and one of 35B is asked to think.", on: "scripted" },
    { id: "fixed-thinking", text: "With thinking on or off, every request carries enable_thinking true or false; with the provider's default, none.", on: "scripted" },
    { id: "preserve-thinking", text: "Keep past thoughts on or off sends preserve_thinking true or false; the template's default sends nothing.", on: "scripted" },
    { id: "window-budget", text: "With a window of 8192 tokens, a request whose prompt is estimated at about half of it carries a thinking budget that leaves the answer a quarter of the room.", on: "scripted" },
    { id: "inline-think-split", text: "An answer <think>a</think>b ends as reasoning a and text b; a <think> never closed is all reasoning; text with no opening tag is the answer as written.", on: "scripted" },
    { id: "inline-streams-live", text: "With the split on, an answer without a tag streams to the client while the model writes it, and a stream that breaks after text counts as output.", on: "scripted" },
    { id: "declared-efforts", text: "An agent's model on a custom route, with effort high, is refused without the levels it offers, and sends reasoning_effort high once the definition says it offers low and high.", on: "scripted" },
    { id: "template-opened-thought", text: "For an agent whose template opens the thought, a request that thinks streams reasoning from its first character, then the answer after the closing tag.", on: "scripted" },
  ],
  /**
   * The plugin's root row and the gateway transforms the options turn on.
   * @param {{ definition: object, options: object, optionsFor: (agent: object) => object, routes: Record<string, string> }} input
   */
  compile({ definition, options, optionsFor, routes }) {
    const opened = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), Boolean(optionsFor(agent).thoughtOpenedByTemplate)]));
    const custom = new Set(definition.providers.filter((provider) => !PROVIDER_KINDS[provider.kind]).map((provider) => provider.id));
    return {
      root: [{ id: "littlewhale-reasoning", name: PLUGIN, config: { options: { ...options }, opened, models: agentModels(definition, routes) } }],
      gateway: [...(options.windowThinkingBudget ? [windowBudgetTransform(custom)] : []), ...(options.inlineThinkTags ? [inlineThinkTransform()] : [])],
    };
  },
};
