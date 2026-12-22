// The output-cut-recovery feature: what happens when a reply ends because it reached its token limit. A thought
// cut before any answer is retried with thinking off from where it had got to; an answer cut mid-way is continued,
// by assistant prefill or by a message asking to continue, unless it is an echo loop; a reply of any kind that the
// window cut is asked for again after a compaction; and a reply the engine stops recovering is reported. Every recovery happens inside the step that was cut, so the reply the session logs is
// the whole one. The rules are rules.mjs, the joining of the attempts stream.mjs, the plugin plugin.mjs, and the
// gateway transform that turns thinking off transforms.mjs.
import { declaredModels } from "../output-token-cap/feature.mjs";
import { thinkingOffTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The routes of the definition's OpenRouter providers, whose thinking is turned off through OpenRouter's own field.
 * @param {{ providers?: { id: string, kind: string }[] }} definition
 * @param {Record<string, string>} routes  provider id → route
 * @returns {string[]}
 */
export function openrouterRoutes(definition, routes) {
  return (definition.providers ?? []).filter((provider) => provider.kind === "openrouter" && routes?.[provider.id]).map((provider) => routes[provider.id]);
}

export default {
  id: "output-cut-recovery",
  title: "Cut replies",
  summary: "A reply cut by its token limit: a cut thought is retried with thinking off, a cut answer is continued, a reply the full window cut is asked for again after a compaction, and what is not recovered is reported.",
  options: [
    {
      id: "lengthContinuations",
      kind: "number",
      min: 0,
      max: 10,
      unlimited: true,
      label: "Continuations per step",
      help: "How many times one step may be continued after its reply was cut by the token limit: a thought retried with thinking off, an answer continued, or, when the window was full, any reply asked for again after a compaction. 0 ends the turn with the reply as it was cut, and a warning; no limit continues it while there is room, compacting to make it.",
      presets: { littlewhale: 2, deepseek: 0, kilo: 0, unsloth: 2 },
      from: { deepseek: "none: the turn ends max-tokens", kilo: "none: a warning that the response may be incomplete", unsloth: "_MAX_LENGTH_CONTINUATIONS = 2" },
    },
    {
      id: "answerContinuation",
      kind: "select",
      label: "Continuing a cut answer",
      help: "How an answer cut mid-way is continued. Prefill hands the model its own partial answer to carry on, mid-word; only servers that take continue_final_message (llama-server, vLLM) do so, and others may answer anew. A message asks the model to continue where it stopped, which every server takes. Off leaves the answer cut.",
      choices: [
        { id: "prefill", label: "Prefill", help: "The partial answer is the last assistant message, with continue_final_message (Unsloth Studio)." },
        { id: "message", label: "Ask to continue", help: "The partial answer, then a user message asking to continue exactly where it stopped." },
        { id: "off", label: "Off", help: "A cut answer is not continued; a cut thought is still retried." },
      ],
      presets: { littlewhale: "message", deepseek: "off", kilo: "off", unsloth: "prefill" },
      from: { deepseek: "no continuation", kilo: "no continuation", unsloth: "continue_final_message" },
    },
  ],
  behaviors: [
    { id: "thought-retried", text: "A reply cut inside its thought, with no answer and no call, is retried with thinking off: the next request ends with an assistant message starting Where I had got to: and at most 600 characters of the thought, then Unsloth Studio's act-now message.", on: "scripted" },
    { id: "answer-prefilled", text: "Under prefill, an answer cut mid-way is continued by a request whose last message is the partial answer with continue_final_message; the turn's answer is the partial and the continuation joined.", on: "scripted" },
    { id: "answer-asked", text: "Under message, an answer cut mid-way is continued by a request that ends with the partial answer and the message Continue exactly where you stopped.; the turn's answer is the partial and the continuation joined.", on: "scripted" },
    { id: "echo-not-continued", text: "An answer cut mid-way whose text is mostly one 60-character run repeated is not continued; the turn ends max-tokens.", on: "scripted" },
    { id: "continuations-capped", text: "With two continuations, a third cut in the same step is not continued, and the turn ends max-tokens with the output-limit warning.", on: "scripted" },
    { id: "thinking-exhausted", text: "A thought cut again after its retries, with the window full, ends the turn max-tokens with Unsloth Studio's thinking-exhausted message as the answer and a notice.", on: "scripted" },
    { id: "cap-spent", text: "A thought cut again after its retries because the reply's cap was spent, not the window, ends the turn with Unsloth Studio's cap-spent message.", on: "scripted" },
    { id: "off-warns", text: "With no continuations, a cut reply ends the turn max-tokens, never completed, and a notice carries Kilo Code's output-limit warning, or its reasoning variant when only a thought was written.", on: "scripted" },
    { id: "steps-not-counted", text: "Continuations happen inside the cut step: they add no step, so the step limit counts the step once.", on: "scripted" },
    { id: "must-fit", text: "A continuation whose prompt would not fit in the model's window is not sent.", on: "scripted" },
    { id: "window-cut-call", text: "A reply the window cuts inside a tool call, in a harness that compacts, is compacted and asked for again in the same step: the cut call runs nothing and is not in the next request, which ends with what the model is told to do; the call written again runs and the turn completes.", on: "scripted" },
    { id: "window-cut-answer", text: "An answer the window cuts is continued after a compaction, and the turn's answer is the whole of it.", on: "scripted" },
    { id: "window-cut-thought", text: "A thought the window cuts is retried after a compaction, with thinking off.", on: "scripted" },
    { id: "window-cut-stops", text: "A reply the window cuts again when compacting left the prompt no smaller is left cut, whatever the number of continuations.", on: "scripted" },
    { id: "cap-cut-not-compacted", text: "A reply its own cap cuts is not compacted for: a cut answer is continued as it is, and a cut tool call ends the turn max-tokens.", on: "scripted" },
    { id: "live-continued", text: "A live small model with a tiny reply limit, asked for a long answer, is continued until it finishes.", on: "live" },
  ],
  /**
   * The plugin's root row and, while continuations are on, the transform that turns thinking off for a retry.
   * @param {{ definition: object, options: { lengthContinuations: number | null, answerContinuation: string }, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes }) {
    return {
      root: [{ id: "littlewhale-output-cut-recovery", name: PLUGIN, config: { lengthContinuations: options.lengthContinuations, answerContinuation: options.answerContinuation, models: declaredModels(definition, routes) } }],
      gateway: options.lengthContinuations !== 0 ? [thinkingOffTransform(openrouterRoutes(definition, routes))] : [],
    };
  },
};
