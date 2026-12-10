// The structured-output feature through the public API, on the scripted model: the tool modes (a captured result,
// invalid arguments, re-prompts, the forced tool, the error when none comes) and the response-format mode (the JSON
// format on a request without tools, the final answer checked).
import assert from "node:assert/strict";
import { call, calls, covers, harness, say, test } from "../../../testing/index.mjs";
import { alreadyRecordedText, NO_OUTPUT_TEXT, notRequiredText, RECORDED_TEXT, TOOL_REPROMPT_TEXT } from "../rules.mjs";

const SCHEMA = { type: "object", properties: { answer: { type: "integer" } }, required: ["answer"], additionalProperties: false };
const MODEL = { providerId: "scripted", modelId: "lead", contextWindow: 32000, maxOutput: 4096 };

/** A lead with the feature's options, the read tool unless `tools` says otherwise, answering with `script`. */
function structured(t, { options = {}, script, tools = ["read"] }) {
  return harness(t, {
    features: ["structured-output"],
    agents: [{ tools, models: [MODEL] }],
    files: { "a.txt": "alpha" },
    options: { "structured-output": { schema: JSON.stringify(SCHEMA), structuredOutputMode: "tool", structuredOutputRetries: 2, ...options } },
    script,
  });
}

const records = (h, kind) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/structured-output" && (!kind || event.data.kind === kind)).map((event) => event.data);
const toolNamesOf = (body) => (body.tools ?? []).map((tool) => tool.function?.name ?? tool.name);
const textOf = (message) => (typeof message?.content === "string" ? message.content : (message?.content ?? []).map((part) => part.text ?? "").join(""));

test("under tool a valid structured_output call ends the turn with its arguments as the answer", async (t) => {
  covers(t, "structured-output#tool-captured", "structured-output.structuredOutputMode:tool", "structured-output.schema:set", "structured-output.structuredOutputRetries:typical");
  const h = await structured(t, { script: [call("structured_output", { answer: 4 }), say("never")] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", '{"answer":4}']);
  assert.equal(h.requests().length, 1);
  const body = h.requests()[0].body;
  assert.ok(toolNamesOf(body).includes("structured_output"));
  assert.match(textOf(body.messages[0]), /you MUST report it by calling the `structured_output` tool/);
  assert.equal(body.tool_choice, undefined);
  assert.deepEqual([h.lastToolResult().name, h.lastToolResult().text], ["structured_output", RECORDED_TEXT]);
});

test("a call whose arguments do not fit is an error the model reads, and a fitting call follows", async (t) => {
  covers(t, "structured-output#tool-invalid-args");
  const h = await structured(t, { script: [call("structured_output", { answer: "four" }), call("structured_output", { answer: 4 })] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", '{"answer":4}']);
  const results = h.requests()[1].body.messages.filter((message) => message.role === "tool").map(textOf);
  assert.match(results.at(-1), /invalid arguments/);
});

test("a call after the result in the same reply is refused with DeepSeek Harness's text", async (t) => {
  covers(t, "structured-output#after-recorded-refused");
  const h = await structured(t, {
    script: [calls([{ name: "structured_output", args: { answer: 4 } }, { name: "read", args: { file_path: "a.txt" } }])],
  });
  const answer = await h.send("Two plus two?");
  assert.equal(answer.text, '{"answer":4}');
  const refused = h.lastToolResult();
  assert.equal(refused.name, "read");
  assert.equal(refused.error, true);
  assert.ok(refused.text.includes(alreadyRecordedText("read")), refused.text);
});

test("a turn ending in text is re-prompted with the tool forced, and another tool is refused with Unsloth Studio's text", async (t) => {
  covers(t, "structured-output#reprompted");
  const h = await structured(t, { script: [say("It is 4."), call("read", { file_path: "a.txt" }), call("structured_output", { answer: 4 })] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", '{"answer":4}']);
  const second = h.requests()[1].body;
  assert.deepEqual(second.tool_choice, { type: "function", function: { name: "structured_output" } });
  assert.equal(textOf(second.messages.at(-1)), TOOL_REPROMPT_TEXT);
  const third = h.requests()[2].body;
  assert.ok(textOf(third.messages.findLast((message) => message.role === "tool")).endsWith(notRequiredText("read")));
  assert.deepEqual(records(h, "reprompt").map((record) => record.reprompt), [1]);
});

test("with no re-prompts a turn ending in text ends as an error in Kilo Code's words", async (t) => {
  covers(t, "structured-output#no-output-error", "structured-output.structuredOutputRetries:min");
  const h = await structured(t, { options: { structuredOutputRetries: 0 }, script: [say("It is 4."), say("never")] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.error, answer.text], ["error", true, NO_OUTPUT_TEXT]);
  assert.equal(h.requests().length, 1);
});

test("with the most re-prompts, the turn is asked again", async (t) => {
  covers(t, "structured-output.structuredOutputRetries:max");
  const h = await structured(t, { options: { structuredOutputRetries: 10 }, script: [say("It is 4."), call("structured_output", { answer: 4 })] });
  assert.equal((await h.send("Two plus two?")).text, '{"answer":4}');
});

test("under tool-required every request of the lead requires a tool call", async (t) => {
  covers(t, "structured-output#tool-required-choice", "structured-output.structuredOutputMode:tool-required");
  const h = await structured(t, { options: { structuredOutputMode: "tool-required" }, script: [call("read", { file_path: "a.txt" }), call("structured_output", { answer: 4 })] });
  const answer = await h.send("Read a.txt, then answer.");
  assert.equal(answer.text, '{"answer":4}');
  assert.deepEqual(h.requests().map((request) => request.body.tool_choice), ["required", "required"]);
});

test("under response-format a request without tools asks for JSON under the schema, and the fenced answer is read", async (t) => {
  covers(t, "structured-output#response-format-sent", "structured-output.structuredOutputMode:response-format");
  const h = await structured(t, { tools: [], options: { structuredOutputMode: "response-format" }, script: [say('```json\n{"answer": 4}\n```')] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", '{"answer":4}']);
  const body = h.requests()[0].body;
  assert.deepEqual(body.response_format, { type: "json_schema", json_schema: { name: "structured_output", schema: SCHEMA, strict: true } });
  assert.equal(toolNamesOf(body).includes("structured_output"), false);
});

test("under response-format an answer that does not fit is re-prompted without tools", async (t) => {
  covers(t, "structured-output#response-format-checked");
  const h = await structured(t, { options: { structuredOutputMode: "response-format" }, script: [say("It is four."), say('{"answer": 4}')] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", '{"answer":4}']);
  const [first, second] = h.requests().map((request) => request.body);
  assert.equal(first.response_format, undefined);
  assert.ok(toolNamesOf(first).includes("read"));
  assert.equal(second.tools, undefined);
  assert.equal(second.response_format?.type, "json_schema");
  assert.match(textOf(second.messages.at(-1)), /^Your answer is not JSON that fits the required schema/);
});

test("with no schema the lead answers in text and is offered no structured_output tool", async (t) => {
  covers(t, "structured-output.schema:empty");
  const h = await structured(t, { options: { schema: "" }, script: [say("It is 4.")] });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "It is 4."]);
  assert.equal(toolNamesOf(h.requests()[0].body).includes("structured_output"), false);
});
