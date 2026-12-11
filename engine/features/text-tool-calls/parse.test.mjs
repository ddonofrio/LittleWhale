// Every text dialect parsed from the examples its models write, and what must not be parsed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DIALECTS, maskedSpans, parseTextCalls, withoutSpans } from "./parse.mjs";

/** The one call in a text, as name, arguments, and dialect. */
function only(text) {
  const calls = parseTextCalls(text);
  assert.equal(calls.length, 1, JSON.stringify(calls));
  return { name: calls[0].name, args: calls[0].args, dialect: calls[0].dialect };
}

const cases = [
  ["hermes", '<tool_call>\n{"name": "get_weather", "arguments": {"city": "Paris"}}\n</tool_call>', "get_weather", { city: "Paris" }],
  ["hermes", "<tool_call>{'name': 'get_weather', 'arguments': {'city': 'Paris',}}</tool_call>", "get_weather", { city: "Paris" }],
  ["function-xml", "<tool_call>\n<function=get_weather>\n<parameter=city>\nParis\n</parameter>\n</function>\n</tool_call>", "get_weather", { city: "Paris" }],
  ["function-xml", "<function=get_weather>\n<parameter=city>\nParis\n</parameter>\n</function>", "get_weather", { city: "Paris" }],
  ["glm", "<tool_call>get_weather\n<arg_key>city</arg_key>\n<arg_value>Paris</arg_value>\n</tool_call>", "get_weather", { city: "Paris" }],
  ["gemma", '<|tool_call>call:get_weather{city:<|"|>Paris<|"|>,days:3}<tool_call|>', "get_weather", { city: "Paris", days: 3 }],
  ["python-tag", '<|python_tag|>{"name": "get_weather", "parameters": {"city": "Paris"}}', "get_weather", { city: "Paris" }],
  ["python-tag", '<|python_tag|>get_weather.call(city="Paris")', "get_weather", { city: "Paris" }],
  ["mistral", '[TOOL_CALLS][{"name": "get_weather", "arguments": {"city": "Paris"}}]', "get_weather", { city: "Paris" }],
  ["mistral", '[TOOL_CALLS]get_weather[ARGS]{"city": "Paris"}', "get_weather", { city: "Paris" }],
  ["deepseek", '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>get_weather\n```json\n{"city": "Paris"}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>', "get_weather", { city: "Paris" }],
  ["deepseek", '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>get_weather<｜tool▁sep｜>{"city": "Paris"}<｜tool▁call▁end｜><｜tool▁calls▁end｜>', "get_weather", { city: "Paris" }],
  ["kimi", '<|tool_calls_section_begin|><|tool_call_begin|>functions.get_weather:0<|tool_call_argument_begin|>{"city": "Paris"}<|tool_call_end|><|tool_calls_section_end|>', "get_weather", { city: "Paris" }],
  ["minimax", '<minimax:tool_call>\n<invoke name="get_weather">\n<parameter name="city">Paris</parameter>\n</invoke>\n</minimax:tool_call>', "get_weather", { city: "Paris" }],
  ["lfm", '<|tool_call_start|>[get_weather(city="Paris")]<|tool_call_end|>', "get_weather", { city: "Paris" }],
  ["bare-json", '{"name": "get_weather", "arguments": {"city": "Paris"}}', "get_weather", { city: "Paris" }],
  ["bare-json", '```json\n{"name": "get_weather", "arguments": {"city": "Paris"}}\n```', "get_weather", { city: "Paris" }],
  ["gemma-bare", 'call:get_weather{city:<|"|>Paris<|"|>}', "get_weather", { city: "Paris" }],
  ["rehearsal", 'get_weather[ARGS]{"city": "Paris"}', "get_weather", { city: "Paris" }],
];

for (const [dialect, text, name, args] of cases) {
  test(`${dialect}: ${JSON.stringify(text).slice(0, 70)}`, () => {
    const found = only(text);
    assert.equal(found.dialect, dialect);
    assert.equal(found.name, name);
    assert.deepEqual(typeof found.args === "string" ? JSON.parse(found.args) : found.args, args);
  });
}

test("every dialect has an example", () => {
  assert.deepEqual(new Set(cases.map(([dialect]) => dialect)), new Set(DIALECTS));
});

test("several calls in one envelope or one after another are all found, in order", () => {
  const mistral = parseTextCalls('[TOOL_CALLS][{"name": "a", "arguments": {}}, {"name": "b", "arguments": {"x": 1}}]');
  assert.deepEqual(mistral.map((call) => call.name), ["a", "b"]);
  const hermes = parseTextCalls('<tool_call>{"name": "a", "arguments": {}}</tool_call>\n<tool_call>{"name": "b", "arguments": {}}</tool_call>');
  assert.deepEqual(hermes.map((call) => call.name), ["a", "b"]);
  const deepseek = parseTextCalls('<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>a<｜tool▁sep｜>{}<｜tool▁call▁end｜><｜tool▁call▁begin｜>b<｜tool▁sep｜>{}<｜tool▁call▁end｜><｜tool▁calls▁end｜>');
  assert.deepEqual(deepseek.map((call) => call.name), ["a", "b"]);
});

test("the prose around a call stays when its span is removed", () => {
  const text = 'Checking.\n<tool_call>{"name": "a", "arguments": {}}</tool_call>\nDone.';
  assert.equal(withoutSpans(text, parseTextCalls(text)), "Checking.\n\nDone.");
});

test("a call in inline code or a thought is not found, and a markerless one in a fence is not either", () => {
  const call = '<tool_call>{"name": "a", "arguments": {}}</tool_call>';
  assert.deepEqual(parseTextCalls(`Write \`${call}\` to call.`), []);
  assert.deepEqual(parseTextCalls(`<think>${call}</think>No.`), []);
  assert.deepEqual(parseTextCalls(`I thought ${call}</think>No.`), []);
  assert.deepEqual(parseTextCalls('```python\ncall:a{x:1}\n```'), []);
});

test("prose with braces is not a call", () => {
  assert.deepEqual(parseTextCalls('The object {"name": "Ada"} has no arguments.'), []);
  assert.deepEqual(parseTextCalls("Use a dict like {'a': 1} here."), []);
  assert.deepEqual(parseTextCalls("Plain prose with no markup."), []);
});

test("masked spans find thoughts, fences, and inline code", () => {
  const masks = maskedSpans("<think>x</think> `y`\n```\nz\n```");
  assert.equal(masks.think.length, 1);
  assert.equal(masks.inline.length, 1);
  assert.equal(masks.fenced.length, 1);
});
