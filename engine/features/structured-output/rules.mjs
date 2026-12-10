// The structured-output rules, as plain functions: the schema option read, the lead's final answer read as JSON,
// and what happens when a turn ends without a structured result. plugin.mjs applies them.
//
// DeepSeek Harness's texts are from packages/subagent/subagent/src/structured.ts (MIT); the forced-call refusal is
// Unsloth Studio's `_noop_result` (studio/backend/core/inference/tool_loop_controller.py, AGPL-3.0, commit 2453070);
// the failure is Kilo Code's `StructuredOutputError` message (packages/opencode/src/session/prompt.ts, MIT, commit
// 7c44bcc).

/** The values of `structuredOutputMode`. */
export const MODES = ["tool", "tool-required", "response-format"];

/** The tool the lead calls with its result. DeepSeek Harness's `STRUCTURED_OUTPUT_TOOL`. */
export const TOOL_NAME = "structured_output";

/** The system prompt's instruction in the tool modes. DeepSeek Harness's `STRUCTURED_OUTPUT_INSTRUCTION`. */
export const INSTRUCTION = "When you have your final answer, you MUST report it by calling the `structured_output` tool with arguments matching its parameter schema exactly. Do not finish with a plain text answer: only the tool call counts as your result.";

/** The tool's description. DeepSeek Harness's, from `attachStructuredRuntime`. */
export const TOOL_DESCRIPTION = "Report your final structured result. Call this exactly once, when your answer is complete; the arguments must match this tool's parameter schema exactly.";

/** The tool's result. DeepSeek Harness's render. */
export const RECORDED_TEXT = "Structured output recorded.";

/**
 * The refusal of a call after the result was recorded. DeepSeek Harness's guard text.
 * @param {string} tool
 */
export const alreadyRecordedText = (tool) => `structured output already recorded: the run is complete, so \`${tool}\` is not executed`;

/**
 * The refusal of another tool while the result is forced. Unsloth Studio's `_noop_result`.
 * @param {string} tool
 */
export const notRequiredText = (tool) => `One earlier request to call tool '${tool}' in this batch was not executed because it does not match the required tool choice. Call the required tool instead.`;

/** The turn's error when no structured result came. Kilo Code's `StructuredOutputError` message. */
export const NO_OUTPUT_TEXT = "Model did not produce structured output";

/** Sent when a turn ended without calling the tool. LittleWhale's own words. */
export const TOOL_REPROMPT_TEXT = "You ended without calling the `structured_output` tool. Call it now, with your final answer as its arguments: a plain text answer does not count.";

/**
 * Sent when a final answer under `response-format` was not JSON that fits. LittleWhale's own words.
 * @param {string[]} problems
 */
export const jsonRepromptText = (problems) => `Your answer is not JSON that fits the required schema: ${problems.join("; ")}. Reply again with only the JSON object.`;

/** A plain object, not an array. */
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The schema option read: null when empty, the schema when it is a JSON object whose type is "object".
 * @param {string} text
 * @returns {object | null}
 * @throws {Error} when the text is set but not such a schema
 */
export function schemaOf(text) {
  if (!text || !text.trim()) return null;
  let schema;
  try {
    schema = JSON.parse(text);
  } catch (error) {
    throw new Error(`The structured-output schema is not JSON: ${error.message}.`);
  }
  if (!isObject(schema) || schema.type !== "object") throw new Error('The structured-output schema must be a JSON Schema whose type is "object".');
  return schema;
}

/** A fence around the whole answer, which models add to JSON. */
const FENCE = /^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```$/;

/**
 * The final answer read as the result: its JSON, with one code fence around it removed, checked by `validate`.
 * @param {string} text
 * @param {(value: unknown) => string[]} validate  the schema's violations of a value
 * @returns {{ ok: true, value: unknown } | { ok: false, problems: string[] }}
 */
export function answerValue(text, validate) {
  const trimmed = String(text ?? "").trim();
  const body = FENCE.exec(trimmed)?.[1] ?? trimmed;
  if (!body.trim()) return { ok: false, problems: ["the answer is empty"] };
  let value;
  try {
    value = JSON.parse(body);
  } catch (error) {
    return { ok: false, problems: [`it does not parse: ${error.message}`] };
  }
  const problems = validate(value);
  return problems.length ? { ok: false, problems } : { ok: true, value };
}

/**
 * What a turn that ended without a structured result does next.
 * @param {number} reprompts  re-prompts sent in this turn
 * @param {number} limit  `structuredOutputRetries`
 * @returns {"reprompt" | "fail"}
 */
export function nextAfterMissing(reprompts, limit) {
  return reprompts < limit ? "reprompt" : "fail";
}
