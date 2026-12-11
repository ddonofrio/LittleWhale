// The knowledge-injection feature: before the first step of a turn, the engine searches the agent's folder for the
// newest user message and, when a passage is close enough in meaning, gives the agent the passages without a tool
// call, as a knowledge_search exchange or a block before the message; documents attached to the session go in whole
// when they fit. The rules are rules.mjs; plugin.mjs retrieves and records each injection; transforms.mjs adds an
// injected exchange to every request that still holds its message. It uses the knowledge index
// (tools/knowledge/service.mjs).
import { knowledgeRow } from "../../tools/knowledge/family.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { optionTable } from "../token-budget/agents.mjs";
import { injectionTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

const ACTIVE = { option: "knowledgeAutoInject", is: ["on", "smallModels"] };

export default {
  id: "knowledge-injection",
  title: "Knowledge injection",
  summary: "Passages of the agent's folder that match a new message, and documents attached to the session, given to the agent before it answers, without a tool call.",
  options: [
    {
      id: "knowledgeAutoInject",
      kind: "select",
      perAgent: true,
      label: "Inject matching passages",
      help: "Before an agent answers a new message, the passages of its folder that match it in meaning (similarity 0.70 or more, which needs an embeddings service) are given to it without a tool call. Small models: only for a model of at most 9 billion parameters, or one whose size its id does not say; larger models search for themselves.",
      choices: [
        { id: "off", label: "Off", help: "Nothing is injected; documents attached to a session are not injected whole either." },
        { id: "on", label: "On", help: "Every model gets matching passages." },
        { id: "smallModels", label: "Small models", help: "Models of at most 9B parameters, or of unknown size, get matching passages." },
      ],
      presets: { littlewhale: "smallModels", deepseek: "off", kilo: "off", unsloth: "smallModels" },
      from: { deepseek: "none", kilo: "none", unsloth: "ragAutoInject (auto, on, off; auto is on for models of 9B or less)" },
    },
    {
      id: "wholeDocumentMaxTokens",
      kind: "number",
      min: 0,
      max: 1_000_000,
      perAgent: true,
      advanced: true,
      when: ACTIVE,
      label: "Whole attached documents up to",
      help: "Documents attached to the session go in whole, in order, instead of matching passages, when together they take at most this many tokens and fit the room left less 512. 0 turns it off.",
      presets: { littlewhale: 6000, deepseek: 0, kilo: 0, unsloth: 6000 },
      from: { deepseek: "none", kilo: "none", unsloth: "RAG_WHOLE_DOC_MAX_TOKENS" },
    },
    {
      id: "knowledgeInjection",
      kind: "select",
      perAgent: true,
      advanced: true,
      when: ACTIVE,
      label: "Injected as",
      help: "How injected passages reach the model: as a knowledge_search call and its result, or as a block before the user's message. A forged tool call can break a strict chat template; the default makes it a tool call only when the agent has knowledge_search.",
      choices: [
        { id: "toolExchange", label: "A tool exchange", help: "Always a knowledge_search call and its result, as Unsloth Studio injects them." },
        { id: "inline", label: "A block before the message", help: "Always a <retrieved_knowledge> block before the user's text." },
        { id: "toolWhenOffered", label: "A tool exchange when the agent has the tool", help: "A knowledge_search exchange for an agent that has knowledge_search, a block before the message for one that does not." },
      ],
      presets: { littlewhale: "toolWhenOffered", deepseek: "toolWhenOffered", kilo: "toolWhenOffered", unsloth: "toolExchange" },
      from: { deepseek: "none", kilo: "none", unsloth: "synthetic search_knowledge_base exchange" },
    },
  ],
  behaviors: [
    { id: "small-model-injects", text: "For a 3B model with a passage of similarity 0.70 or more, the first request has a knowledge_search call (id rag_auto_…) and its result after the user's message, before any model output.", on: "scripted" },
    { id: "below-floor", text: "When the best passage's similarity is 0.65, nothing is injected.", on: "scripted" },
    { id: "large-model-skips", text: "Under smallModels, a 70B model gets no injection.", on: "scripted" },
    { id: "whole-documents", text: "Two attached documents of 3000 tokens together go in whole, in order, in the injected result.", on: "scripted" },
    { id: "whole-documents-over-cap", text: "Attached documents of 7000 tokens together are over the cap, and their best passages go in instead.", on: "scripted" },
    { id: "not-archived", text: "An injection is absent from the conversation archive and from a search of the conversation.", on: "scripted" },
    { id: "stable-exchange", text: "An injected exchange is in every later request that still holds its message, the same each time, and only the turn's first step injects.", on: "scripted" },
  ],
  /**
   * The knowledge index and the feature's plugin at the root, and the transform that adds injected exchanges.
   * @param {{ definition: object, options: object, optionsFor: (agent: object) => object, paths: { environment: string, node: string } }} input
   */
  compile({ definition, options, optionsFor, paths }) {
    const tools = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), (agent.tools ?? []).includes("knowledge_search")]));
    return {
      root: [knowledgeRow(definition, paths), { id: "littlewhale-knowledge-injection", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), hasTool: tools, node: paths.node } }],
      gateway: [injectionTransform(paths.node)],
    };
  },
};
