// The abnormal-finish feature: a reply that ended without usable output. An empty reply, or one the provider ended
// without saying why and without writing anything usable, is discarded and asked for again, a few times, with its
// own counter; a reply that only thought and stopped is accepted, asked for again, or shown with its thought as the
// answer; a reply the provider's content filter stopped ends the turn with an error, never retried. The rules are
// rules.mjs; plugin.mjs applies them.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "abnormal-finish",
  title: "Empty and blocked replies",
  summary: "A reply with no usable output is asked for again; a reply that only thought is accepted, retried, or shown as the answer; a filtered reply ends the turn.",
  options: [
    {
      id: "emptyResponseRetries",
      kind: "number",
      min: 0,
      max: 20,
      unlimited: true,
      label: "Retries of an empty reply",
      help: "How many times a reply with no usable output (nothing written, or ended by the provider without a reason and with no answer) is discarded and asked for again at once, in one step. Counted apart from other failed requests. Past it, the turn ends with an error; no limit asks until a reply is usable or the turn is stopped.",
      presets: { littlewhale: 2, deepseek: 5, kilo: 2, unsloth: 0 },
      from: { deepseek: "EMPTY_RESPONSE in the default retryable codes, 5 retries shared with every failure", kilo: "INCOMPLETE_RESPONSE_RETRIES = 2", unsloth: "no retry" },
    },
    {
      id: "reasoningOnlyAnswer",
      kind: "select",
      label: "A reply that only thought",
      help: "What happens when a reply stops cleanly with a thought and no answer. Small models often put the whole answer inside their thought.",
      choices: [
        { id: "accept", label: "Accept", help: "The turn ends with an empty answer (DeepSeek Harness)." },
        { id: "retry", label: "Ask again", help: "The reply is discarded and asked for again, as an empty reply (Kilo Code)." },
        { id: "promote", label: "Show the thought", help: "The thought becomes the answer, as written (Unsloth Studio). Not for a reply cut by its token limit." },
      ],
      presets: { littlewhale: "promote", deepseek: "accept", kilo: "retry", unsloth: "promote" },
      from: { deepseek: "a reasoning-only message is a completed answer", kilo: "reasoning without text or tools is replayable", unsloth: "_finalize_reasoning_only_cumulative" },
    },
  ],
  behaviors: [
    { id: "empty-retried", text: "An empty reply followed by a good one leaves one assistant/attempt in the log, then the good answer, and the turn completes.", on: "scripted" },
    { id: "empty-exhausted", text: "Three empty replies with two retries end the turn with an error whose text is Kilo Code's incomplete-response message.", on: "scripted" },
    { id: "unfinished-empty", text: "A stream that ends without a finish reason and without output counts as an empty reply and is asked for again.", on: "scripted" },
    { id: "promoted", text: "Under promote, a reply that only thought and stopped answers with its thought's text, logged as the reply's text.", on: "scripted" },
    { id: "not-promoted-when-cut", text: "A reply that only thought and was cut by its token limit is not promoted.", on: "scripted" },
    { id: "reasoning-only-retried", text: "Under retry, a reply that only thought is discarded and asked for again.", on: "scripted" },
    { id: "content-filtered", text: "A reply the provider's content filter stopped ends the turn with an error carrying Kilo Code's content-filter text, and is not asked for again.", on: "scripted" },
  ],
  /**
   * The plugin's root row.
   * @param {{ options: { emptyResponseRetries: number | null, reasoningOnlyAnswer: string } }} input
   */
  compile({ options }) {
    return { root: [{ id: "littlewhale-abnormal-finish", name: PLUGIN, config: { emptyResponseRetries: options.emptyResponseRetries, reasoningOnlyAnswer: options.reasoningOnlyAnswer } }] };
  },
};
