// The summary-compaction feature: when an agent compacts by summary, the span before the verbatim tail is condensed
// by a model call into one summary message, in DeepSeek Harness's, Kilo Code's, or Unsloth Studio's style. The texts
// are texts.mjs, the rules rules.mjs; plugin.mjs provides the `littlewhaleSummary` service the compaction-strategy
// feature runs; transforms.mjs adds Unsloth Studio's acknowledgement when the request is built.
import { providerAddress } from "../../compile/providers.mjs";
import { isLocalAddress } from "../compaction-strategy/rules.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { optionTable } from "../token-budget/agents.mjs";
import { CHUNKINGS, FAILURES, STYLES } from "./rules.mjs";
import { ackTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The route a `summaryModel` value names: "" for the agent's own model, else "<provider id>/<model id>".
 * @param {string} value
 * @param {{ providers: { id: string }[] }} definition
 * @param {Record<string, string>} routes  provider id → runtime route
 * @returns {{ provider: string, model: string } | null}
 */
export function summaryRoute(value, definition, routes) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const at = text.indexOf("/");
  const providerId = at > 0 ? text.slice(0, at) : "";
  const model = at > 0 ? text.slice(at + 1) : "";
  if (!providerId || !model || !definition.providers.some((provider) => provider.id === providerId)) {
    throw new Error(`The summary model "${text}" names no provider of this harness. Write it as "<provider id>/<model id>", with a provider the harness defines, or leave it empty for the agent's own model.`);
  }
  const route = routes[providerId] ?? providerId;
  // A provider with no model catalog (its route is LittleWhale's own, `lw-<provider id>`) knows only the models the
  // harness's agents name.
  if (route.startsWith("lw-") && !definition.agents.some((agent) => (agent.models ?? []).some((entry) => entry.providerId === providerId && entry.modelId === model))) {
    throw new Error(`The summary model "${text}" is not a model of any agent of this harness, and its provider has no catalog of models. Add it to an agent's models, or leave the summary model empty for the agent's own model.`);
  }
  return { provider: route, model };
}

export default {
  id: "summary-compaction",
  title: "Summary compaction",
  summary: "Condensing the older part of an agent's conversation into one summary by a model call.",
  options: [
    {
      id: "summaryStyle",
      kind: "select",
      perAgent: true,
      label: "Summary style",
      help: "The summary's instructions, what the summarizer sees, and how the summary is framed.",
      choices: [
        { id: STYLES[0], label: "Directive", help: "The summarizer sees the conversation itself, then a directive; the summary is framed as a checkpoint (DeepSeek Harness)." },
        { id: STYLES[1], label: "Template", help: "The summarizer sees the conversation as serialized lines and fills a template of sections (Kilo Code)." },
        { id: STYLES[2], label: "Record", help: "The summarizer sees a bounded transcript; the summary is labelled a record, not instructions, and acknowledged (Unsloth Studio)." },
      ],
      presets: { littlewhale: "unsloth", deepseek: "deepseek", kilo: "kilo", unsloth: "unsloth" },
      from: { deepseek: "compaction-basic summarizer", kilo: "compaction agent", unsloth: "cloud_compaction" },
    },
    {
      id: "summaryModel",
      kind: "text",
      perAgent: true,
      advanced: true,
      label: "Summary model",
      help: 'The model that writes summaries, as "<provider id>/<model id>". Empty uses the agent\'s own model.',
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      from: { deepseek: "summarizationProvider/summarizationModel" },
    },
    {
      id: "summaryMaxTokens",
      kind: "number",
      min: 256,
      max: 1000000,
      unlimited: true,
      perAgent: true,
      advanced: true,
      label: "Longest summary (tokens)",
      help: "The summary call's reply cap. No limit leaves it to the model's output limit.",
      presets: { littlewhale: 4096, deepseek: 8192, kilo: null, unsloth: 4096 },
      from: { deepseek: "maxTokens 8192", unsloth: "SUMMARY_MAX_TOKENS 4096" },
    },
    {
      id: "summaryScaleToBudget",
      kind: "toggle",
      perAgent: true,
      advanced: true,
      label: "Scale the summary to the budget",
      help: "Cap the summary at a quarter of the prompt budget, at least 1024 tokens, so a small window keeps room for the tail.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "summary_max_tokens" },
    },
    {
      id: "summaryChunking",
      kind: "select",
      perAgent: true,
      advanced: true,
      label: "Long histories",
      help: "How a span too long for one summary call is summarized.",
      choices: [
        { id: CHUNKINGS[0], label: "One call", help: "One call; a span that does not fit fails (DeepSeek Harness)." },
        { id: CHUNKINGS[1], label: "Map and reduce", help: "Chunks summarized three at a time, then merged (Kilo Code)." },
        { id: CHUNKINGS[2], label: "Fold", help: "Chunks summarized one after another, each carrying the summary so far, at most eight (Unsloth Studio)." },
      ],
      presets: { littlewhale: "fold", deepseek: "none", kilo: "mapReduce", unsloth: "fold" },
      from: { kilo: "compaction-chunks", unsloth: "summary_chunks" },
      when: { option: "summaryStyle", is: ["kilo", "unsloth"] },
    },
    {
      id: "summaryFailure",
      kind: "select",
      perAgent: true,
      label: "When a summary fails",
      help: "What a summary that is cut off, empty, or refused does.",
      choices: [
        { id: FAILURES[0], label: "Fail the compaction", help: "The compaction fails; an overflow then ends the turn (DeepSeek Harness)." },
        { id: FAILURES[1], label: "Retry, then fail", help: "One more try, then Kilo Code's error." },
        { id: FAILURES[2], label: "Drop instead", help: "A cut summary is retried with twice the tokens; then the span is dropped, and later automatic compactions for this model drop (Unsloth Studio)." },
      ],
      presets: { littlewhale: "evict", deepseek: "error", kilo: "retryThenError", unsloth: "evict" },
      from: { deepseek: "fail-closed", kilo: "TRUNCATED_SUMMARY", unsloth: "evicting fallback" },
    },
  ],
  behaviors: [
    { id: "one-summary-then-tail", text: "After a compaction the request is node 0, one summary message, then the verbatim tail; nothing of the summarized span.", on: "scripted" },
    { id: "merges-prior-summary", text: "A second compaction leaves one summary, and the summarizer's input held the first one in its style's form.", on: "scripted" },
    { id: "deepseek-prefix", text: "In the deepseek style the summary request replays the conversation's messages before the directive.", on: "scripted" },
    { id: "transcript-caps", text: "In the kilo and unsloth styles the summary request holds one rendered transcript, a 5000-character tool result cut by the style's cap.", on: "scripted" },
    { id: "unsloth-ack", text: "In the unsloth style the model sees a user message starting [Conversation summary], then the acknowledgement, then the tail.", on: "scripted" },
    { id: "turn-in-progress", text: "When the turn in progress fills the prompt by itself, its work is summarized and the message that opened it follows the summary word for word, also after later summaries.", on: "scripted" },
    { id: "span-boundaries", text: "The summary never holds node 0, and the span never splits a tool call from its result.", on: "scripted" },
    { id: "summary-model", text: "With summaryModel set, the summary is written by that model and recorded with it.", on: "scripted" },
    { id: "chunking", text: "mapReduce summarizes a long span in several calls, at most three at once; fold calls one after another, each carrying the summary so far.", on: "scripted" },
    { id: "failure-policies", text: "A summary cut at its cap fails the compaction (error), ends with Kilo Code's text (retryThenError), or is retried with twice the tokens and then dropped (evict).", on: "scripted" },
    { id: "empty-never-lands", text: "An empty summary is never landed.", on: "scripted" },
    { id: "thinking-off", text: "The summary request turns thinking off where the route lets a request do so (the template's enable_thinking on a local server, or the route's off effort), even when the reasoning feature turns it on; a reasoning model's thought does not use up the summary's cap.", on: "scripted" },
    { id: "blocked-survives-restart", text: "A model blocked under evict stays blocked in a session a restarted node continues: its automatic compactions evict without a summary call.", on: "scripted" },
    { id: "payload-retry", text: "A payload-limit error on the summary call is retried without tool results or media, starting with Kilo Code's notice.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor, routes = {} }) {
    const table = optionTable({ definition, options, optionsFor });
    const address = (providerId) => {
      const provider = definition.providers.find((item) => item.id === providerId);
      return provider ? providerAddress(provider) : "";
    };
    return {
      root: [
        {
          id: "littlewhale-summary-compaction",
          name: PLUGIN,
          config: {
            table,
            routes: { options: summaryRoute(options.summaryModel, definition, routes), agents: Object.fromEntries(Object.entries(table.agents).map(([preset, values]) => [preset, summaryRoute(values.summaryModel, definition, routes)])) },
            local: Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), isLocalAddress(address(agent.models?.[0]?.providerId))])),
          },
        },
      ],
      gateway: [ackTransform],
    };
  },
};
