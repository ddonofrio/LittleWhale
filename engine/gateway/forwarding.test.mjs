// The rules of forwarding: which address a request goes to, which headers go with it, and which come back.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  APIS, downstreamHeaders, isEventStream, isJSONType, modelFromPath, parseGatewayPath, parsesStream, readsStreamUsage, upstreamHeaders, upstreamURL,
} from "./forwarding.mjs";

test("a gateway path names a token, a route, the rest of the path, and the query", () => {
  assert.deepEqual(parseGatewayPath("/tok/openrouter/chat/completions?a=1&b=2"), { token: "tok", routeId: "openrouter", rest: "chat/completions", query: "?a=1&b=2" });
  assert.deepEqual(parseGatewayPath("/tok/my%20route"), { token: "tok", routeId: "my route", rest: "", query: "" });
  assert.deepEqual(parseGatewayPath("/tok"), { token: "tok", routeId: "", rest: "", query: "" });
  assert.equal(parseGatewayPath("/"), null);
  assert.equal(parseGatewayPath("*"), null);
});

test("the provider's address is its base URL, the rest of the path, and the query as sent", () => {
  assert.equal(upstreamURL("https://openrouter.ai/api/v1", "chat/completions", ""), "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(upstreamURL("https://openrouter.ai/api/v1/", "models", "?x=a+b"), "https://openrouter.ai/api/v1/models?x=a+b");
  assert.equal(upstreamURL("https://example.com/v1", "", ""), "https://example.com/v1");
  assert.equal(upstreamURL("https://example.com/openai?api-version=1", "chat/completions", "?x=2"), "https://example.com/openai/chat/completions?api-version=1&x=2");
});

test("each wire format sends the key in its own header", () => {
  const sent = Object.fromEntries(APIS.map((api) => [api, upstreamHeaders({}, { id: "p", api, baseURL: "http://x", apiKey: "k", headers: {} })]));
  assert.deepEqual(sent, {
    openai: { authorization: "Bearer k" },
    anthropic: { "x-api-key": "k" },
    google: { "x-goog-api-key": "k" },
    azure: { "api-key": "k" },
    other: { authorization: "Bearer k" },
  });
});

test("a route without a key sends none", () => {
  assert.deepEqual(upstreamHeaders({ authorization: "Bearer runtime" }, { id: "p", api: "openai", baseURL: "http://x", headers: {} }), {});
});

test("credentials, labels, hop-by-hop headers, host, and length are not forwarded", () => {
  const incoming = {
    host: "127.0.0.1:1", "content-length": "10", connection: "keep-alive, x-drop", "x-drop": "1", "keep-alive": "timeout=5",
    "transfer-encoding": "chunked", te: "trailers", upgrade: "h2c", "proxy-authorization": "p", expect: "100-continue",
    authorization: "Bearer dummy", "x-api-key": "dummy", "api-key": "dummy", "x-goog-api-key": "dummy",
    "x-littlewhale-session": "s", "x-littlewhale-anything": "a",
    "content-type": "application/json", accept: "text/event-stream", "anthropic-version": "2023-06-01", "x-multi": ["a", "b"],
  };
  assert.deepEqual(upstreamHeaders(incoming, { id: "p", api: "anthropic", baseURL: "http://x", apiKey: "real", headers: { "X-Route": "r" } }), {
    "content-type": "application/json", accept: "text/event-stream", "anthropic-version": "2023-06-01", "x-multi": "a, b",
    "x-route": "r", "x-api-key": "real",
  });
});

test("an answer passed as it came keeps its length and encoding; a rewritten one loses them", () => {
  const incoming = { "content-type": "application/json", "content-length": "5", "content-encoding": "gzip", connection: "close", "transfer-encoding": "chunked", "set-cookie": ["a=1", "b=2"] };
  assert.deepEqual(downstreamHeaders(incoming, { rewritten: false }), { "content-type": "application/json", "content-length": "5", "content-encoding": "gzip", "set-cookie": ["a=1", "b=2"] });
  assert.deepEqual(downstreamHeaders(incoming, { rewritten: true }), { "content-type": "application/json", "set-cookie": ["a=1", "b=2"] });
});

test("a model is read from a Gemini-style path", () => {
  assert.equal(modelFromPath("/models/gemini-2.0-flash:streamGenerateContent"), "gemini-2.0-flash");
  assert.equal(modelFromPath("/chat/completions"), null);
});

test("content types are told apart", () => {
  assert.equal(isJSONType("application/json; charset=utf-8"), true);
  assert.equal(isJSONType("application/problem+json"), true);
  assert.equal(isJSONType("multipart/form-data; boundary=x"), false);
  assert.equal(isJSONType(undefined), false);
  assert.equal(isEventStream("text/event-stream; charset=utf-8"), true);
  assert.equal(isEventStream("application/json"), false);
});

test("only OpenAI Chat Completions streams are parsed", () => {
  assert.equal(parsesStream("openai", "/chat/completions"), true);
  assert.equal(parsesStream("openai", "/v1/chat/completions/"), true);
  assert.equal(parsesStream("openai", "/responses"), false);
  assert.equal(parsesStream("other", "/chat/completions"), false);
  assert.equal(parsesStream("anthropic", "/messages"), false);
});

test("the usage of a Responses stream on a route of OpenAI's protocols is read; other streams passed on are not", () => {
  assert.equal(readsStreamUsage("openai", "/responses"), true);
  assert.equal(readsStreamUsage("azure", "/openai/v1/responses"), true);
  assert.equal(readsStreamUsage("openai", "/chat/completions"), false);
  assert.equal(readsStreamUsage("anthropic", "/v1/messages"), false);
});
