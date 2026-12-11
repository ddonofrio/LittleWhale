// The scripted model's steps: what each constructor builds, and the mistakes it refuses.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  call, callRaw, calls, disconnect, empty, fail, hang, overflow, rateLimit, raw, say, serverError,
} from "./steps.mjs";

test("say builds a text answer with the shared answer options", () => {
  assert.deepEqual(say("Hi."), {
    kind: "answer", reasoning: "", text: "Hi.", toolCalls: [], finish: "stop", usage: null, chunkSize: null, delayMs: 0,
  });
  const step = say("Hi.", { reasoning: "Greet.", finish: "length", usage: { prompt_tokens: 7 }, chunkSize: 2, delayMs: 5 });
  assert.equal(step.reasoning, "Greet.");
  assert.equal(step.finish, "length");
  assert.deepEqual(step.usage, { prompt_tokens: 7 });
  assert.equal(step.chunkSize, 2);
  assert.equal(step.delayMs, 5);
});

test("call builds one tool call with its arguments as JSON and finishes with tool_calls", () => {
  const step = call("write", { path: "a.txt" }, { id: "call_1", text: "Writing." });
  assert.equal(step.kind, "answer");
  assert.equal(step.text, "Writing.");
  assert.equal(step.finish, "tool_calls");
  assert.deepEqual(step.toolCalls, [{ id: "call_1", name: "write", arguments: '{"path":"a.txt"}' }]);
  assert.deepEqual(call("ls").toolCalls, [{ id: undefined, name: "ls", arguments: "{}" }]);
});

test("calls builds several tool calls in one answer", () => {
  const step = calls([{ name: "read", args: { path: "a" } }, { name: "read", args: { path: "b" }, id: "x" }]);
  assert.deepEqual(step.toolCalls, [
    { id: undefined, name: "read", arguments: '{"path":"a"}' },
    { id: "x", name: "read", arguments: '{"path":"b"}' },
  ]);
  assert.equal(step.finish, "tool_calls");
});

test("callRaw keeps the arguments text exactly as given", () => {
  assert.deepEqual(callRaw("write", '{"path": "a.txt", ').toolCalls, [{ id: undefined, name: "write", arguments: '{"path": "a.txt", ' }]);
});

test("raw keeps its payloads in order", () => {
  assert.deepEqual(raw([{ a: 1 }, "[DONE]"]), { kind: "raw", payloads: [{ a: 1 }, "[DONE]"], delayMs: 0 });
});

test("fail builds an HTTP error with OpenAI's fields", () => {
  assert.deepEqual(fail(403, { code: "forbidden", message: "No.", type: "permission_error", retryAfter: 3 }), {
    kind: "fail", status: 403, code: "forbidden", message: "No.", type: "permission_error", retryAfter: 3,
  });
  assert.deepEqual(fail(400), { kind: "fail", status: 400, code: null, message: "Scripted error 400.", type: "invalid_request_error", retryAfter: null });
});

test("overflow names the model's context window and the request's tokens", () => {
  const step = overflow();
  assert.equal(step.status, 400);
  assert.equal(step.code, "context_length_exceeded");
  assert.equal(step.type, "invalid_request_error");
  assert.equal(
    step.message({ contextWindow: 1000, promptTokens: 1500 }),
    "This model's maximum context length is 1000 tokens. However, your messages resulted in 1500 tokens. Please reduce the length of the messages.",
  );
  // A request that fits is still reported as one past the window.
  assert.match(step.message({ contextWindow: 1000, promptTokens: 20 }), /resulted in 1001 tokens/);
  assert.match(step.message({ contextWindow: null, promptTokens: 20 }), /maximum context length is 19 tokens/);
});

test("rateLimit and serverError are OpenAI's 429 and 500", () => {
  assert.deepEqual(rateLimit(7), {
    kind: "fail", status: 429, code: "rate_limit_exceeded", message: "Rate limit reached for requests. Please try again in 7s.", type: "requests", retryAfter: 7,
  });
  assert.equal(rateLimit().retryAfter, 1);
  assert.deepEqual(serverError(), {
    kind: "fail", status: 500, code: null, message: "The server had an error while processing your request.", type: "server_error", retryAfter: null,
  });
});

test("hang, disconnect, and empty describe a stream that stalls, breaks, or has nothing", () => {
  assert.deepEqual(hang(), { kind: "hang", afterChunks: 0, from: say("Working on it.", { chunkSize: 4 }) });
  assert.deepEqual(disconnect({ afterChunks: 2, from: say("abc") }), { kind: "disconnect", afterChunks: 2, from: say("abc") });
  assert.deepEqual(empty(), { kind: "empty" });
});

test("a step refuses arguments it cannot send", () => {
  assert.throws(() => say(3), /say\(text\) takes a string/);
  assert.throws(() => call(""), /call\(name, args\) needs a tool name/);
  assert.throws(() => calls([]), /calls\(list\) needs at least one/);
  assert.throws(() => callRaw("write", { path: "a" }), /callRaw\(name, argumentsText\) takes the arguments as a string/);
  assert.throws(() => raw("data"), /raw\(payloads\) takes an array/);
  assert.throws(() => fail(200), /fail\(status\) takes an HTTP error status/);
  assert.throws(() => say("x", { chunkSize: 0 }), /chunkSize must be a positive integer/);
  assert.throws(() => hang({ afterChunks: -1 }), /afterChunks must be a whole number/);
});
