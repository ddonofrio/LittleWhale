// The text-tool-calls feature: tool calls a model writes as text, in the dialects small models emit, become real
// tool calls of its answer before the runtime reads it, so they run through the normal pipeline and their results
// come back as ordinary tool results. The parser is parse.mjs, the rules rules.mjs, the stream holder stream.mjs,
// the leftover markup of a call leftover.mjs, the gateway transform transforms.mjs, and plugin.mjs applies the per-step limit and the parse-rejection retry.
import { textCallsTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "text-tool-calls",
  title: "Tool calls written as text",
  summary: "Tool calls a model writes in its text, in any of the dialects small models use, run as real tool calls.",
  options: [
    {
      id: "textToolCalls",
      kind: "toggle",
      label: "Run tool calls written as text",
      help: "When the model writes a tool call in its answer's text (<tool_call>, <function=…>, [TOOL_CALLS], and the other dialects small models emit) instead of calling the tool, the call runs as if it had been made properly, and its markup is removed from the answer. Forms without a marker, such as a bare JSON object, are run only for tools that cannot run code or change files. Calls inside a thought or inline code never run. In an answer that calls a tool, a text that is nothing but the closing markup of a call is dropped.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { deepseek: "none: text stays text", kilo: "none: text stays text", unsloth: "auto_heal_tool_calls (tool-call parsing and passthrough healing)" },
    },
    {
      id: "maxTextCallsPerStep",
      kind: "number",
      min: 1,
      max: 64,
      unlimited: true,
      advanced: true,
      when: { option: "textToolCalls", is: [true] },
      label: "Calls from text per step",
      help: "At most this many calls written as text run in one step; the others are not run, and the model is told which, so it can call them again.",
      presets: { littlewhale: 8, deepseek: 8, kilo: 8, unsloth: 8 },
      from: { deepseek: "none", kilo: "none", unsloth: "_MAX_TOOL_CALLS_PER_TURN = 8" },
    },
  ],
  behaviors: [
    { id: "promoted-call-runs", text: "An answer <tool_call>{\"name\":\"read\",…}</tool_call> ending with stop: the logged assistant message holds a call of read, the tool runs, and the next request carries its result as a tool message.", on: "scripted" },
    { id: "dialects", text: "A call of read written in each dialect (Hermes, Qwen3-Coder XML, GLM, Gemma 4, Llama 3, Mistral, DeepSeek, Kimi K2, MiniMax, LFM2, bare JSON, Gemma without its wrapper, NAME[ARGS]) runs.", on: "scripted" },
    { id: "markup-removed", text: "The answer the client gets no longer holds the markup of a call that ran; the prose around it stays.", on: "scripted" },
    { id: "leftover-dropped", text: "An answer with a call whose text is nothing but closing markup of a call: the client and the next request get the call without that text, and a notice quotes it. Without a call, the text stays the answer.", on: "scripted" },
    { id: "prose-streams", text: "An answer with no call streams to the client while the model writes it.", on: "scripted" },
    { id: "unknown-tool-stays-text", text: "A call naming a tool the agent does not have is not run; the text stays the answer.", on: "scripted" },
    { id: "markerless-execution-class", text: "Bare JSON naming bash is not run and stays text; bare JSON naming read runs.", on: "scripted" },
    { id: "code-not-promoted", text: "A call written inside backticks is not run.", on: "scripted" },
    { id: "thought-not-run", text: "A call written inside <think>…</think> is not run.", on: "scripted" },
    { id: "limit-per-step", text: "Ten calls from text in one step: eight run, and the other two get the note naming both.", on: "scripted" },
    { id: "off-stays-text", text: "With the feature off, the same text ends the turn as the answer.", on: "scripted" },
    { id: "parse-rejection-retry", text: "A server error saying it could not parse the answer as tool calls is followed by one request of the same step with tool_choice none, whose text calls then run.", on: "scripted" },
    { id: "pipeline-rules-apply", text: "A call from text passes the tool rules like any call: one the environment refuses is refused.", on: "scripted" },
    { id: "native-call-untouched-live", text: "A live small model's own tool call, and its ordinary prose, reach the runtime untouched.", on: "live" },
  ],
  /**
   * The gateway transform and the plugin's root row, when the feature is on.
   * @param {{ options: { textToolCalls: boolean, maxTextCallsPerStep: number | null } }} input
   */
  compile({ options }) {
    if (!options.textToolCalls) return {};
    return {
      root: [{ id: "littlewhale-text-tool-calls", name: PLUGIN, config: { maxTextCallsPerStep: options.maxTextCallsPerStep ?? null } }],
      gateway: [textCallsTransform()],
    };
  },
};
