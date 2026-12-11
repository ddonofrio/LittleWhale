// The structured-output feature: the lead agent's answer is a JSON object that fits a schema. In the tool modes
// the lead reports it by calling `structured_output` (DeepSeek Harness's tool, texts, and capture), optionally with
// every request requiring a tool call (Kilo Code); in the response-format mode the server is asked for JSON under
// the schema when the request offers no tools (Unsloth Studio, DECISIONS C20.1) and the final text is checked. A
// turn that ends without a result is re-prompted a few times, then ends with Kilo Code's error. The rules are
// rules.mjs; plugin.mjs applies them in the lead's preset.
import { presetId } from "../../compile/baseline.mjs";
import { leadOf } from "../../definition/check.mjs";
import { MODES, schemaOf, TOOL_NAME } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "structured-output",
  title: "Structured output",
  summary: "The lead's answer is a JSON object that fits a schema, reported through a tool or asked of the server.",
  options: [
    {
      id: "schema",
      kind: "text",
      maxLength: 65_536,
      label: "Answer schema",
      help: "A JSON Schema whose type is \"object\" that the lead's final answer must fit. Empty leaves the answer as free text.",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      from: { deepseek: "the subagent's outputSchema", kilo: "the prompt's format json_schema", unsloth: "response_format json_schema" },
    },
    {
      id: "structuredOutputMode",
      kind: "select",
      label: "How the answer is asked for",
      help: "How the lead is made to answer in JSON.",
      choices: [
        { id: "tool", label: "A tool to call", help: "The lead calls structured_output with its answer (DeepSeek Harness)." },
        { id: "tool-required", label: "A tool call on every request", help: "As a tool to call, and every request requires a tool call, so the lead cannot end in text (Kilo Code)." },
        { id: "response-format", label: "The server's JSON mode", help: "The server is asked for JSON under the schema when the request offers no tools, and the final answer is checked (Unsloth Studio)." },
      ],
      presets: { littlewhale: "tool", deepseek: "tool", kilo: "tool-required", unsloth: "response-format" },
      from: { deepseek: "structured_output tool", kilo: "StructuredOutput tool with toolChoice required", unsloth: "response_format" },
    },
    {
      id: "structuredOutputRetries",
      kind: "number",
      min: 0,
      max: 10,
      label: "Re-prompts for a missing answer",
      help: "How many times a turn that ended without a fitting answer is asked again, with the tool required. Past it, the turn ends with an error.",
      presets: { littlewhale: 2, deepseek: 0, kilo: 0, unsloth: 0 },
      from: { deepseek: "STRUCTURED_OUTPUT_MISSING, no retry", kilo: "StructuredOutputError, no retry", unsloth: "no check" },
    },
  ],
  behaviors: [
    { id: "tool-captured", text: "Under tool, a valid structured_output call ends the turn, and the answer is the JSON of its arguments.", on: "scripted" },
    { id: "tool-invalid-args", text: "A structured_output call whose arguments do not fit is an error result the model reads, and the turn goes on.", on: "scripted" },
    { id: "reprompted", text: "A turn that ends in text without the tool is re-prompted with the tool required, and other tools are refused with Unsloth Studio's text.", on: "scripted" },
    { id: "no-output-error", text: "With no re-prompts left, a turn without a result ends as an error whose text is Kilo Code's.", on: "scripted" },
    { id: "after-recorded-refused", text: "A call after the result was recorded is refused with DeepSeek Harness's text.", on: "scripted" },
    { id: "tool-required-choice", text: "Under tool-required, every request of the lead requires a tool call.", on: "scripted" },
    { id: "response-format-sent", text: "Under response-format, a request that offers no tools asks for JSON under the schema.", on: "scripted" },
    { id: "response-format-checked", text: "Under response-format, a final answer that does not fit is re-prompted without tools, and one that fits is the answer, without its code fence.", on: "scripted" },
    { id: "live-json", text: "A small live model asked for JSON under a schema returns JSON that fits it.", on: "live" },
  ],
  /**
   * The lead's preset row and its tool, when a schema is set.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: { schema: string, structuredOutputMode: string, structuredOutputRetries: number } }} input
   */
  compile({ definition, options }) {
    const schema = schemaOf(options.schema);
    const lead = leadOf(definition);
    if (!schema || !lead) return {};
    if (!MODES.includes(options.structuredOutputMode)) throw new Error(`The structured-output mode "${options.structuredOutputMode}" is not one of ${MODES.join(", ")}.`);
    const toolMode = options.structuredOutputMode !== "response-format";
    const row = { id: "littlewhale-structured-output", name: PLUGIN, config: { preset: presetId(lead.id), schema, mode: options.structuredOutputMode, retries: options.structuredOutputRetries } };
    return {
      preset: (agent) => (agent.id === lead.id ? [row] : []),
      tools: (agent) => (toolMode && agent.id === lead.id ? { [TOOL_NAME]: { from: TOOL_NAME } } : {}),
    };
  },
};
