import assert from "node:assert/strict";
import { test } from "node:test";
import { alreadyRecordedText, answerValue, INSTRUCTION, jsonRepromptText, nextAfterMissing, NO_OUTPUT_TEXT, notRequiredText, schemaOf, TOOL_DESCRIPTION } from "./rules.mjs";

test("the texts are DeepSeek Harness's, Unsloth Studio's, and Kilo Code's, word for word", () => {
  assert.equal(INSTRUCTION, "When you have your final answer, you MUST report it by calling the `structured_output` tool with arguments matching its parameter schema exactly. Do not finish with a plain text answer: only the tool call counts as your result.");
  assert.equal(TOOL_DESCRIPTION, "Report your final structured result. Call this exactly once, when your answer is complete; the arguments must match this tool's parameter schema exactly.");
  assert.equal(alreadyRecordedText("read"), "structured output already recorded: the run is complete, so `read` is not executed");
  assert.equal(notRequiredText("read"), "One earlier request to call tool 'read' in this batch was not executed because it does not match the required tool choice. Call the required tool instead.");
  assert.equal(NO_OUTPUT_TEXT, "Model did not produce structured output");
});

test("the schema option is empty, or a JSON object schema; anything else is refused", () => {
  assert.equal(schemaOf(""), null);
  assert.equal(schemaOf("  "), null);
  assert.deepEqual(schemaOf('{"type":"object"}'), { type: "object" });
  assert.throws(() => schemaOf("{"), /not JSON/);
  assert.throws(() => schemaOf('{"type":"array"}'), /type is "object"/);
});

test("a final answer is read as JSON, with one fence removed, and checked", () => {
  const validate = (value) => (typeof value?.n === "number" ? [] : ["value.n must be a number"]);
  assert.deepEqual(answerValue('{"n": 4}', validate), { ok: true, value: { n: 4 } });
  assert.deepEqual(answerValue('```json\n{"n": 4}\n```', validate), { ok: true, value: { n: 4 } });
  assert.deepEqual(answerValue('{"n": "4"}', validate), { ok: false, problems: ["value.n must be a number"] });
  assert.equal(answerValue("four", validate).ok, false);
  assert.deepEqual(answerValue("", validate), { ok: false, problems: ["the answer is empty"] });
  assert.equal(jsonRepromptText(["a", "b"]), "Your answer is not JSON that fits the required schema: a; b. Reply again with only the JSON object.");
});

test("a missing result is re-prompted while re-prompts are left", () => {
  assert.equal(nextAfterMissing(0, 2), "reprompt");
  assert.equal(nextAfterMissing(2, 2), "fail");
  assert.equal(nextAfterMissing(0, 0), "fail");
});
