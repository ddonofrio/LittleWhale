// OpenAI's own API on its Responses route, through the public API and the real runtime: a provider of the openai kind
// is called on `/responses`, where a reasoning effort and function tools go together, and the gateway rewrites the
// request fields features set into the Responses format and reads the usage of its stream. An OpenAI-compatible
// provider of another kind stays on Chat Completions.
import assert from "node:assert/strict";
import { call, harness, say, test, toolNames, toolResults } from "../../testing/index.mjs";

const COST = "plugin:littlewhale/cost-accounting";
/** The cost-accounting request records of the lead's session. */
const costRecords = (h) => h.sessionEvents().filter((event) => event.type === COST && event.data.kind === "request").map((event) => event.data);
/** The text of the reasoning blocks of the lead's last answer. */
const reasoningOf = (h) => {
  const message = h.sessionEvents().findLast((event) => event.type === "assistant/message");
  return (message?.data?.message?.content ?? []).filter((block) => block.type === "reasoning" || block.type === "thinking").map((block) => block.text ?? block.thinking).join("");
};

/** A lead on a scripted provider of `kind`, with the read tool, answering `script`. */
function lead(t, { kind = "openai", model = {}, features = [], options = {}, script, tools = ["read"] }) {
  return harness(t, {
    providerKind: kind,
    features,
    agents: [{ tools, models: [{ providerId: "scripted", modelId: "lead", contextWindow: 32000, maxOutput: 4096, ...model }] }],
    files: { "a.txt": "alpha" },
    options,
    script,
  });
}

test("a harness with tools and a reasoning effort on OpenAI's own API is called on Responses, and reads back the call, the answer, and the usage", async (t) => {
  const usage = { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 600 }, completion_tokens_details: { reasoning_tokens: 20 } };
  const h = await lead(t, {
    model: { effort: "high", efforts: ["none", "low", "medium", "high"] },
    features: ["cost-accounting"],
    options: { "cost-accounting": { costAccounting: "tokens" } },
    script: [call("read", { file_path: "a.txt" }, { usage }), say("It says alpha.", { reasoning: "The file holds one word.", usage })],
  });
  const answer = await h.send("What does a.txt say?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "It says alpha."]);
  const requests = h.requests();
  assert.deepEqual(requests.map((request) => request.path), ["/v1/responses", "/v1/responses"]);
  assert.equal(h.model.requests.some((request) => request.path === "/v1/chat/completions"), false);
  const [first, second] = requests.map((request) => request.body);
  assert.equal(first.stream, true);
  assert.deepEqual(first.reasoning, { effort: "high", summary: "auto" });
  assert.equal(first.reasoning_effort, undefined);
  assert.ok(first.tools.every((tool) => tool.type === "function" && typeof tool.name === "string" && tool.function === undefined));
  assert.ok(toolNames(requests[0]).includes("read"));
  // The call came back as a call the runtime ran, and its result went out as a function_call_output.
  assert.deepEqual(toolResults(requests[1]).map((result) => result.id), ["call_1_0"]);
  assert.match(toolResults(requests[1])[0].text, /alpha/);
  assert.ok(second.input.some((item) => item.type === "function_call" && item.call_id === "call_1_0" && item.name === "read"));
  assert.equal(reasoningOf(h), "The file holds one word.");
  // The gateway read the usage of each stream: the provider's own count, its cache and reasoning split.
  const records = costRecords(h);
  assert.equal(records.length, 2);
  for (const record of records) {
    assert.equal(record.counted, "provider");
    assert.deepEqual(record.tokens, { input: 400, cacheRead: 600, cacheWrite: 0, output: 30, reasoning: 20 });
  }
});

test("a model that does not say it reasons is sent no reasoning on Responses", async (t) => {
  const h = await lead(t, { script: [say("Hi.")] });
  await h.send("Hello.");
  const [request] = h.requests();
  assert.equal(request.path, "/v1/responses");
  assert.equal(request.body.reasoning, undefined);
  assert.equal(request.body.include, undefined);
});

test("an OpenAI-compatible provider of another kind stays on Chat Completions", async (t) => {
  for (const kind of ["groq", "custom"]) {
    const h = await lead(t, { kind, script: [call("read", { file_path: "a.txt" }), say("Hi.")] });
    await h.send("Read a.txt.");
    const requests = h.requests();
    assert.deepEqual(requests.map((request) => request.path), ["/v1/chat/completions", "/v1/chat/completions"], kind);
    assert.ok(Array.isArray(requests[0].body.messages) && requests[0].body.input === undefined, kind);
    assert.ok(requests[0].body.tools.every((tool) => tool.function?.name), kind);
  }
});

test("structured output under tool-required is the Responses tool choice, and its call is the answer", async (t) => {
  const schema = { type: "object", properties: { answer: { type: "integer" } }, required: ["answer"], additionalProperties: false };
  const h = await lead(t, {
    model: { effort: "medium", efforts: ["low", "medium", "high"] },
    features: ["structured-output"],
    options: { "structured-output": { schema: JSON.stringify(schema), structuredOutputMode: "tool-required", structuredOutputRetries: 2 } },
    script: [call("read", { file_path: "a.txt" }), call("structured_output", { answer: 4 })],
  });
  const answer = await h.send("Read a.txt, then answer.");
  assert.equal(answer.text, '{"answer":4}');
  const bodies = h.requests().map((request) => request.body);
  assert.deepEqual(bodies.map((body) => body.tool_choice), ["required", "required"]);
  assert.ok(toolNames(h.requests()[0]).includes("structured_output"));
  assert.deepEqual(bodies[0].reasoning, { effort: "medium", summary: "auto" });
});

test("structured output under response-format asks Responses for the schema as text.format", async (t) => {
  const schema = { type: "object", properties: { answer: { type: "integer" } }, required: ["answer"], additionalProperties: false };
  const h = await lead(t, {
    tools: [],
    features: ["structured-output"],
    options: { "structured-output": { schema: JSON.stringify(schema), structuredOutputMode: "response-format", structuredOutputRetries: 2 } },
    script: [say('{"answer": 4}')],
  });
  const answer = await h.send("Two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", '{"answer":4}']);
  const [body] = h.requests().map((request) => request.body);
  assert.deepEqual(body.text?.format, { type: "json_schema", name: "structured_output", schema, strict: true });
  assert.equal(body.response_format, undefined);
});

test("the sampling settings Responses takes and the output cap reach the request in its own fields", async (t) => {
  const h = await lead(t, {
    model: { sampling: { temperature: 0.3, topP: 0.8, topK: 20 } },
    features: ["sampling", "output-token-cap"],
    options: {
      sampling: { samplingDefaults: "none", temperature: null, topP: null, topK: null, minP: null, presencePenalty: null, frequencyPenalty: null, repetitionPenalty: null },
      "output-token-cap": { maxOutputTokens: 1000 },
    },
    script: [say("Hi.")],
  });
  await h.send("Hello.");
  const [body] = h.requests().map((request) => request.body);
  assert.equal(body.temperature, 0.3);
  assert.equal(body.top_p, 0.8);
  assert.equal(body.top_k, undefined);
  assert.equal(body.max_output_tokens, 1000);
  assert.equal(body.max_tokens, undefined);
});
