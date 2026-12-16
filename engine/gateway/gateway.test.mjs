// The gateway as the runtime and a provider see it: a real HTTP server on the loopback interface between a test
// client and small upstream servers each test starts. No test reaches beyond 127.0.0.1.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { startGateway } from "./index.mjs";

/** An upstream server that records each request, its body read whole, and lets `handler` answer it. */
async function startUpstream(t, handler) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const record = {
      method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks),
      gone: new Promise((resolve) => response.on("close", () => resolve(!response.writableFinished))),
    };
    requests.push(record);
    handler(record, response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${server.address().port}`, requests };
}

/** A gateway closed when the test ends, and the lines it logged. */
async function startTestGateway(t) {
  const logged = [];
  const gateway = await startGateway({ log: (level, message, detail) => logged.push({ level, message, detail }) });
  t.after(() => gateway.close());
  return { gateway, logged };
}

/** A promise of the next summary an access reports. */
const nextSummary = (access) => new Promise((resolve) => { const off = access.on("request", (summary) => { off(); resolve(summary); }); });

/** A JSON answer. */
function json(response, status, value, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(value));
}

/** One chunk of an OpenAI stream carrying `content`. */
const chunk = (content, extra = {}) => ({ id: "c", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content }, finish_reason: null }], ...extra });

/** Writes an OpenAI stream's head. */
function streamHead(response) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.flushHeaders();
}

/** The `data:` payloads of an SSE text, JSON parsed except `[DONE]`. */
function payloads(text) {
  return text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).map((data) => (data === "[DONE]" ? data : JSON.parse(data)));
}

/** A POST of a JSON body. */
const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** The route of an upstream server, speaking OpenAI. */
const routeTo = (upstream, extra = {}) => ({ id: "p", api: "openai", baseURL: `${upstream.url}/v1`, apiKey: "sk-real", headers: {}, ...extra });

test("a request reaches the provider with its method, path, query, and body, and the answer comes back", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, { ok: true, usage: { total_tokens: 5 } }, { "x-provider": "yes" }));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  const summary = nextSummary(access);
  const body = '{"model":"m",  "messages":[]}';
  const response = await fetch(`${access.baseURL("p")}/chat/completions?a=1&b=two`, { method: "POST", headers: { "content-type": "application/json" }, body });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("x-provider"), "yes");
  assert.deepEqual(await response.json(), { ok: true, usage: { total_tokens: 5 } });
  assert.equal(upstream.requests[0].method, "POST");
  assert.equal(upstream.requests[0].url, "/v1/chat/completions?a=1&b=two");
  assert.equal(upstream.requests[0].body.toString(), body);
  assert.deepEqual(await summary, {
    node: "n1", route: "p", path: "/chat/completions", model: "m", session: null, turn: null, step: null, purpose: null, fields: {},
    status: 200, ms: (await summary).ms, stream: false, aborted: false, timeout: null, closed: false,
    usage: { total_tokens: 5 }, malformedLabels: [], transformErrors: [], notes: [],
  });
  assert.equal(gateway.url, new URL(access.baseURL("p")).origin);
  assert.match(access.baseURL("p"), new RegExp(`/${access.token}/p$`));
});

test("each wire format's key reaches the provider in its own header, and a route without a key sends none", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  const apis = ["openai", "anthropic", "google", "azure", "other"];
  const access = gateway.register({ node: "n1", routes: [...apis.map((api) => routeTo(upstream, { id: api, api, apiKey: `key-${api}` })), routeTo(upstream, { id: "none", apiKey: undefined })] });
  for (const id of [...apis, "none"]) await (await fetch(`${access.baseURL(id)}/x`, { headers: { authorization: "Bearer dummy" } })).arrayBuffer();
  const keys = upstream.requests.map((request) => [request.headers.authorization, request.headers["x-api-key"], request.headers["x-goog-api-key"], request.headers["api-key"]]);
  assert.deepEqual(keys, [
    ["Bearer key-openai", undefined, undefined, undefined],
    [undefined, "key-anthropic", undefined, undefined],
    [undefined, undefined, "key-google", undefined],
    [undefined, undefined, undefined, "key-azure"],
    ["Bearer key-other", undefined, undefined, undefined],
    [undefined, undefined, undefined, undefined],
  ]);
});

test("the provider gets the route's headers but never the runtime's credentials or labels", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream, { api: "anthropic", headers: { "anthropic-version": "2023-06-01" } })] });
  await (await post(`${access.baseURL("p")}/messages`, {}, {
    "x-api-key": "dummy", authorization: "Bearer dummy", "x-littlewhale-session": "s", "x-littlewhale-other": "o", "x-custom": "kept",
  })).arrayBuffer();
  const headers = upstream.requests[0].headers;
  assert.equal(headers["x-api-key"], "sk-real");
  assert.equal(headers.authorization, undefined);
  assert.equal(headers["anthropic-version"], "2023-06-01");
  assert.equal(headers["x-custom"], "kept");
  assert.deepEqual(Object.keys(headers).filter((name) => name.startsWith("x-littlewhale-")), []);
});

test("an unknown token is answered 401 in the error envelope", async (t) => {
  const { gateway } = await startTestGateway(t);
  const response = await fetch(`${gateway.url}/not-a-token/p/chat/completions`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    error: { message: "This gateway address belongs to no open node. The node was closed or the address is wrong; open the node again to get a new address.", type: "authentication_error", code: "littlewhale_unknown_node" },
  });
});

test("an unknown route is answered 404 in the error envelope", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  const response = await fetch(`${gateway.url}/${access.token}/nope/chat/completions`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: { message: 'This node has no provider "nope" at the gateway. Its providers are: "p".', type: "invalid_request_error", code: "littlewhale_unknown_route" } });
  assert.equal(upstream.requests.length, 0);
});

test("a provider's error status, headers, and body pass through untouched, without response transforms", async (t) => {
  const raw = '{"error": {"message": "slow down", "type": "rate_limit"}}';
  const upstream = await startUpstream(t, (request, response) => {
    response.writeHead(429, { "content-type": "application/json", "retry-after": "7" });
    response.end(raw);
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], transforms: [{ id: "r", response: () => ({ replaced: true }) }] });
  const summary = nextSummary(access);
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m" });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "7");
  assert.equal(await response.text(), raw);
  assert.equal((await summary).status, 429);
});

test("a provider that cannot be reached is answered 502 upstream_unreachable", async (t) => {
  const closed = createServer();
  closed.listen(0, "127.0.0.1");
  await once(closed, "listening");
  const port = closed.address().port;
  closed.close();
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [{ id: "p", api: "openai", baseURL: `http://127.0.0.1:${port}/v1`, apiKey: "k" }] });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m" });
  assert.equal(response.status, 502);
  const body = await response.json();
  assert.equal(body.error.type, "upstream_unreachable");
  assert.equal(body.error.code, "littlewhale_upstream_unreachable");
  assert.match(body.error.message, new RegExp(`^The provider at http://127.0.0.1:${port} could not be reached \\(ECONNREFUSED\\)\\.`));
});

test("when the runtime drops the connection, the provider request is aborted and the summary says so", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.write(`data: ${JSON.stringify(chunk("a"))}\n\n`);
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  const summary = nextSummary(access);
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true });
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(await upstream.requests[0].gone, true);
  const result = await summary;
  assert.equal(result.aborted, true);
  assert.equal(result.stream, true);
});

test("a provider that does not start answering in time is aborted and the runtime gets 504", async (t) => {
  const upstream = await startUpstream(t, () => {});
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], firstByteTimeoutMs: 50 });
  const summary = nextSummary(access);
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m" });
  assert.equal(response.status, 504);
  assert.deepEqual(await response.json(), { error: { message: "The provider did not start answering within 50 ms, so the gateway gave up on this request. Try again.", type: "timeout_error", code: "littlewhale_timeout" } });
  assert.equal(await upstream.requests[0].gone, true);
  assert.equal((await summary).timeout, "first-byte");
});

test("headers alone do not count as the first byte of an answer", async (t) => {
  const upstream = await startUpstream(t, (request, response) => streamHead(response));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], firstByteTimeoutMs: 50 });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true });
  assert.equal(response.status, 504);
  assert.equal((await response.json()).error.code, "littlewhale_timeout");
});

test("a stream that stops for longer than the idle time-out ends with an error line and no [DONE]", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.write(`data: ${JSON.stringify(chunk("a"))}\n\n`);
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], idleTimeoutMs: 50 });
  const summary = nextSummary(access);
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true });
  assert.equal(response.status, 200);
  assert.deepEqual(payloads(await response.text()), [
    chunk("a"),
    { error: { message: "The provider's answer stopped for more than 50 ms, so the gateway ended it. Try again.", type: "timeout_error", code: "littlewhale_timeout" } },
  ]);
  assert.equal(await upstream.requests[0].gone, true);
  assert.equal((await summary).timeout, "idle");
});

test("a stream from a provider the gateway does not parse also ends with an error line when it stalls", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.write("event: message_start\ndata: {\"type\":\"message_start\"}\n\n");
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream, { api: "anthropic" })], idleTimeoutMs: 50 });
  const response = await post(`${access.baseURL("p")}/messages`, { model: "m", stream: true });
  const text = await response.text();
  assert.equal(text.startsWith("event: message_start\ndata: {\"type\":\"message_start\"}\n\n"), true);
  assert.equal(payloads(text).at(-1).error.code, "littlewhale_timeout");
});

test("request transforms edit the body before it leaves, in the order given", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({
    node: "n1",
    routes: [routeTo(upstream)],
    transforms: [
      { id: "sampling", request: (body) => ({ ...body, top_k: 20, order: ["sampling"] }) },
      { id: "choice", request: async (body, context) => ({ ...body, tool_choice: context.fields.toolChoice, order: [...body.order, "choice"] }) },
    ],
  });
  await (await post(`${access.baseURL("p")}/chat/completions`, { model: "m" }, { "x-littlewhale-request": Buffer.from('{"toolChoice":"none"}').toString("base64url") })).arrayBuffer();
  const sent = upstream.requests[0];
  assert.deepEqual(JSON.parse(sent.body), { model: "m", top_k: 20, order: ["sampling", "choice"], tool_choice: "none" });
  assert.equal(sent.headers["content-length"], String(sent.body.length));
});

test("response transforms edit a JSON answer before the runtime reads it", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, { choices: [{ message: { content: "<think>x</think>hi" } }] }));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({
    node: "n1",
    routes: [routeTo(upstream)],
    transforms: [{ id: "think", response(body) { body.choices[0].message.content = "hi"; return body; } }],
  });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m" });
  const text = await response.text();
  assert.deepEqual(JSON.parse(text), { choices: [{ message: { content: "hi" } }] });
  assert.equal(response.headers.get("content-length"), String(Buffer.byteLength(text)));
});

test("a compressed answer is decoded for transforms and sent back decoded", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    response.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" });
    response.end(gzipSync(JSON.stringify({ n: 1 })));
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], transforms: [{ id: "add", response: (body) => ({ n: body.n + 1 }) }] });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m" });
  assert.equal(response.headers.get("content-encoding"), null);
  assert.deepEqual(await response.json(), { n: 2 });
});

test("a stream transform may hold chunks back and send them when the provider is done", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.end(`: keep-alive\n\ndata: ${JSON.stringify(chunk("a"))}\r\n\r\ndata: ${JSON.stringify(chunk("b"))}\n\ndata: [DONE]\n\n`);
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({
    node: "n1",
    routes: [routeTo(upstream)],
    transforms: [{
      id: "hold",
      stream() {
        const held = [];
        return {
          chunk(payload) { held.push(payload.choices[0].delta.content); return null; },
          end: () => [chunk(held.join(""))],
        };
      },
    }],
  });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true });
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.equal(await response.text(), `: keep-alive\n\ndata: ${JSON.stringify(chunk("ab"))}\n\ndata: [DONE]\n\n`);
});

test("stream transforms see each chunk in the order given", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.end(`data: ${JSON.stringify(chunk("x"))}\n\ndata: [DONE]\n\n`);
  });
  const { gateway } = await startTestGateway(t);
  const append = (id) => ({ id, stream: () => ({ chunk(payload) { payload.choices[0].delta.content += id; return payload; } }) });
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], transforms: [append("1"), append("2"), append("3")] });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true });
  assert.deepEqual(payloads(await response.text()), [chunk("x123"), "[DONE]"]);
});

test("a stream that ends without [DONE] gets one", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.end(`data: ${JSON.stringify(chunk("x"))}\n\n`);
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true });
  assert.deepEqual(payloads(await response.text()), [chunk("x"), "[DONE]"]);
});

test("a throwing transform is logged and reported, and the exchange goes on without it", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.end(`data: ${JSON.stringify(chunk("a"))}\n\ndata: [DONE]\n\n`);
  });
  const { gateway, logged } = await startTestGateway(t);
  const access = gateway.register({
    node: "n1",
    routes: [routeTo(upstream)],
    transforms: [
      { id: "bad", request() { throw new Error("request broke"); }, stream: () => ({ chunk() { throw new Error("chunk broke"); } }) },
      { id: "good", request: (body) => ({ ...body, good: true }) },
    ],
  });
  const summary = nextSummary(access);
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true });
  assert.deepEqual(payloads(await response.text()), [chunk("a"), "[DONE]"]);
  assert.deepEqual(JSON.parse(upstream.requests[0].body), { model: "m", stream: true, good: true });
  assert.deepEqual((await summary).transformErrors, [{ transform: "bad", phase: "request", message: "request broke" }]);
  assert.deepEqual(logged.map((line) => [line.level, line.message]), [["warn", 'The gateway transform "bad" threw during request; this exchange goes on without it.']]);
});

test("the runtime's labels reach the transform context and the summary, and malformed ones are noted", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  let seen;
  const access = gateway.register({
    node: "n1",
    routes: [routeTo(upstream)],
    transforms: [{ id: "look", request(body, context) { seen = { ...context, signal: context.signal instanceof AbortSignal, note: typeof context.note }; return body; } }],
  });
  const summary = nextSummary(access);
  await (await post(`${access.baseURL("p")}/chat/completions`, { model: "m" }, {
    "x-littlewhale-session": "s1", "x-littlewhale-turn": "2", "x-littlewhale-step": "x", "x-littlewhale-purpose": "title",
    "x-littlewhale-request": Buffer.from('{"a":1}').toString("base64url"),
  })).arrayBuffer();
  assert.deepEqual(seen, {
    node: "n1", route: "p", api: "openai", path: "/chat/completions", method: "POST", model: "m",
    session: "s1", turn: 2, step: null, purpose: "title", fields: { a: 1 }, signal: true, note: "function",
  });
  const result = await summary;
  assert.deepEqual([result.session, result.turn, result.step, result.purpose, result.fields, result.malformedLabels], ["s1", 2, null, "title", { a: 1 }, ["x-littlewhale-step"]]);
});

test("a transform reads the node's provider keys from its context, which a copy of the context leaves out", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  let seen;
  const access = gateway.register({
    node: "n1",
    routes: [routeTo(upstream), routeTo(upstream, { id: "q", apiKey: "sk-other" }), routeTo(upstream, { id: "none", apiKey: undefined })],
    transforms: [{ id: "look", request(body, context) { seen = { keys: [...context.keys], copied: Object.hasOwn({ ...context }, "keys"), logged: JSON.stringify({ ...context, signal: null }).includes("sk-real") }; return body; } }],
  });
  await (await post(`${access.baseURL("p")}/chat/completions`, { model: "m" })).arrayBuffer();
  assert.deepEqual(seen, { keys: ["sk-real", "sk-other"], copied: false, logged: false });
});

test("a body that is not JSON is piped through unchanged and not shown to transforms", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, { text: "heard" }));
  const { gateway } = await startTestGateway(t);
  let called = false;
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], transforms: [{ id: "spy", request(body) { called = true; return body; } }] });
  const audio = Buffer.alloc(256 * 1024, 7);
  const response = await fetch(`${access.baseURL("p")}/audio/transcriptions`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: audio });
  assert.deepEqual(await response.json(), { text: "heard" });
  assert.equal(upstream.requests[0].body.equals(audio), true);
  assert.equal(called, false);
});

test("a stream in another provider's format is piped unparsed, and usage is left unread", async (t) => {
  const raw = "event: message_start\ndata: {\"type\":\"message_start\"}\n\nevent: message_stop\ndata: {\"type\":\"message_stop\"}\n\n";
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.end(raw);
  });
  const { gateway } = await startTestGateway(t);
  let called = false;
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream, { api: "anthropic" })], transforms: [{ id: "spy", stream() { called = true; return null; } }] });
  const summary = nextSummary(access);
  const response = await post(`${access.baseURL("p")}/messages`, { model: "m", stream: true });
  assert.equal(await response.text(), raw);
  assert.equal(called, false);
  const result = await summary;
  assert.equal(result.stream, true);
  assert.equal(result.usage, null);
});

test("usage is read from the last chunk of a stream that carries one", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    streamHead(response);
    response.end([chunk("a", { usage: { total_tokens: 1 } }), chunk("b"), chunk("", { usage: { total_tokens: 9 } })].map((item) => `data: ${JSON.stringify(item)}\n\n`).join("") + "data: [DONE]\n\n");
  });
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  const summary = nextSummary(access);
  await (await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true })).text();
  assert.deepEqual((await summary).usage, { total_tokens: 9 });
});

test("a Responses stream goes on byte for byte, unseen by stream transforms, and its usage is read from its last event", async (t) => {
  const usage = { input_tokens: 120, input_tokens_details: { cached_tokens: 100 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 150 };
  const events = [
    { type: "response.created", response: { id: "r", status: "in_progress", usage: null } },
    { type: "response.output_text.delta", output_index: 0, delta: "hi" },
    { type: "response.completed", response: { id: "r", status: "completed", usage } },
  ];
  const raw = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
  for (const encoded of [false, true]) {
    const upstream = await startUpstream(t, (request, response) => {
      response.writeHead(200, { "content-type": "text/event-stream", ...(encoded ? { "content-encoding": "gzip" } : {}) });
      response.flushHeaders();
      response.end(encoded ? gzipSync(raw) : raw);
    });
    const { gateway } = await startTestGateway(t);
    let called = false;
    const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], transforms: [{ id: "spy", stream() { called = true; return null; } }] });
    const summary = nextSummary(access);
    const response = await post(`${access.baseURL("p")}/responses`, { model: "m", stream: true });
    assert.equal(upstream.requests[0].url, "/v1/responses");
    assert.equal(upstream.requests[0].headers.authorization, "Bearer sk-real");
    const body = Buffer.from(await response.arrayBuffer());
    // fetch decodes a compressed body; either way the runtime reads the provider's own events.
    assert.equal(body.toString("utf8"), raw);
    assert.equal(called, false);
    assert.deepEqual((await summary).usage, usage, encoded ? "gzip" : "identity");
  }
});

test("many exchanges of two nodes run at once, each with its own key and transforms", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    const body = JSON.parse(request.body);
    setTimeout(() => {
      streamHead(response);
      response.end(`data: ${JSON.stringify(chunk(`${request.headers.authorization}|${body.n}|${body.tag}`))}\n\ndata: [DONE]\n\n`);
    }, body.n % 5);
  });
  const { gateway } = await startTestGateway(t);
  const nodes = ["a", "b"].map((name) => gateway.register({
    node: name,
    routes: [routeTo(upstream, { apiKey: `key-${name}` })],
    transforms: [{ id: "tag", request: (body) => ({ ...body, tag: name }) }],
  }));
  const results = await Promise.all(Array.from({ length: 40 }, async (_, n) => {
    const access = nodes[n % 2];
    const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m", stream: true, n });
    return payloads(await response.text())[0].choices[0].delta.content;
  }));
  assert.deepEqual(results, Array.from({ length: 40 }, (_, n) => `Bearer key-${n % 2 ? "b" : "a"}|${n}|${n % 2 ? "b" : "a"}`));
});

test("closing a node's access ends its exchanges in flight, and its URLs answer 401 from then on", async (t) => {
  const upstream = await startUpstream(t, () => {});
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  const other = gateway.register({ node: "n2", routes: [routeTo(upstream)] });
  const summary = nextSummary(access);
  const inFlight = post(`${access.baseURL("p")}/chat/completions`, { model: "m" });
  while (!upstream.requests.length) await new Promise((resolve) => setImmediate(resolve));
  await access.close();
  const response = await inFlight;
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "littlewhale_closed");
  assert.equal(await upstream.requests[0].gone, true);
  assert.equal((await summary).closed, true);
  assert.equal((await post(`${access.baseURL("p")}/chat/completions`, {})).status, 401);
  const stillOpen = await fetch(`${gateway.url}/${other.token}/nope/x`);
  assert.equal(stillOpen.status, 404);
});

test("closing the gateway ends every exchange in flight, mid-stream ones with an error line, and stops listening", async (t) => {
  const upstream = await startUpstream(t, (request, response) => {
    if (request.url.endsWith("stream")) {
      streamHead(response);
      response.write(`data: ${JSON.stringify(chunk("a"))}\n\n`);
    }
  });
  const gateway = await startGateway();
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  const waiting = post(`${access.baseURL("p")}/wait`, { model: "m" });
  const streaming = await post(`${access.baseURL("p")}/chat/completions?stream`, { model: "m", stream: true });
  while (upstream.requests.length < 2) await new Promise((resolve) => setImmediate(resolve));
  const text = streaming.text();
  await gateway.close();
  assert.equal((await waiting).status, 503);
  const lines = payloads(await text);
  assert.deepEqual(lines[0], chunk("a"));
  assert.equal(lines.at(-1).error.code, "littlewhale_closed");
  assert.deepEqual(await Promise.all(upstream.requests.map((request) => request.gone)), [true, true]);
  await assert.rejects(fetch(`${gateway.url}/x/y`));
});

test("registering checks the node and its routes", async (t) => {
  const { gateway } = await startTestGateway(t);
  assert.throws(() => gateway.register({ node: "", routes: [] }), /node id/);
  assert.throws(() => gateway.register({ node: "n", routes: [{ id: "p", api: "soap", baseURL: "http://x" }] }), /wire format "soap"/);
  assert.throws(() => gateway.register({ node: "n", routes: [{ id: "p", api: "openai", baseURL: "not a url" }] }), /base URL/);
  assert.throws(() => gateway.register({ node: "n", routes: [{ id: "p", api: "openai", baseURL: "http://x" }, { id: "p", api: "openai", baseURL: "http://y" }] }), /twice/);
  assert.throws(() => gateway.register({ node: "n", routes: [], idleTimeoutMs: 0 }), /idleTimeoutMs/);
  gateway.register({ node: "n", routes: [] });
  assert.throws(() => gateway.register({ node: "n", routes: [] }), /already registered/);
  assert.throws(() => gateway.register({ node: "m", routes: [] }).baseURL("p"), /no route "p"/);
});

test("transforms set after registering apply to the next request", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, { n: 1 }));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  assert.deepEqual(await (await post(`${access.baseURL("p")}/chat/completions`, { model: "m" })).json(), { n: 1 });
  access.setTransforms([{ id: "add", response: (body) => ({ n: body.n + 1 }) }]);
  assert.deepEqual(await (await post(`${access.baseURL("p")}/chat/completions`, { model: "m" })).json(), { n: 2 });
  assert.throws(() => access.setTransforms([{}]), /must be an array of objects, each with a string id/);
});

test("time-outs set after registering apply to the next request, and are checked", async (t) => {
  const upstream = await startUpstream(t, () => {});
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  access.setTimeouts({ firstByteTimeoutMs: 50, idleTimeoutMs: null });
  const response = await post(`${access.baseURL("p")}/chat/completions`, { model: "m" });
  assert.equal(response.status, 504);
  assert.equal((await response.json()).error.code, "littlewhale_timeout");
  assert.throws(() => access.setTimeouts({ idleTimeoutMs: 0 }), /idleTimeoutMs must be null or a positive number/);
});

test("a transform's notes reach the summary once per text", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  const note = (body, context) => {
    context.note("The field was dropped.");
    context.note("The field was dropped.");
  };
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)], transforms: [{ id: "noting", request: note }] });
  const summary = nextSummary(access);
  await (await post(`${access.baseURL("p")}/chat/completions`, { model: "m" })).arrayBuffer();
  assert.deepEqual((await summary).notes, ["The field was dropped."]);
});

test("a route's probe path says whether its provider accepts connections, and forwards nothing", async (t) => {
  const upstream = await startUpstream(t, (request, response) => json(response, 200, {}));
  const { gateway } = await startTestGateway(t);
  const access = gateway.register({ node: "n1", routes: [routeTo(upstream)] });
  assert.deepEqual(await (await fetch(`${access.baseURL("p")}/.littlewhale/probe`)).json(), { reachable: true, reason: null });
  assert.equal(upstream.requests.length, 0);
  // A port nothing listens on: the system refuses the connection.
  const free = await new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  const away = gateway.register({ node: "n2", routes: [{ id: "q", api: "openai", baseURL: `http://127.0.0.1:${free}/v1` }] });
  const result = await (await fetch(`${away.baseURL("q")}/.littlewhale/probe`)).json();
  assert.deepEqual(result, { reachable: false, reason: "ECONNREFUSED" });
});
