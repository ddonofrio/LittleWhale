// The scripted model as a client reaches it: over HTTP on 127.0.0.1, with OpenAI's Chat Completions protocol.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  call, callRaw, disconnect, empty, fail, hang, lastUserText, overflow, rateLimit, raw, say, serverError, startScriptedModel,
} from "./index.mjs";

const messages = [{ role: "user", content: "Hello" }];

/** POST a chat request. */
function chat(model, body, init = {}) {
  return fetch(`${model.baseURL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...init.headers },
    body: JSON.stringify({ messages, stream: true, ...body }),
    signal: init.signal,
  });
}

/** The `data:` payloads of an SSE body: objects parsed, `[DONE]` kept as the string. */
function payloads(text) {
  return text.split("\n\n").filter(Boolean).map((event) => {
    assert.match(event, /^data: /);
    const data = event.slice("data: ".length);
    return data === "[DONE]" ? data : JSON.parse(data);
  });
}

/** Read an SSE stream event by event, keeping each payload as it arrives. */
async function readEvents(response, seen) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of response.body) {
    buffer += decoder.decode(bytes, { stream: true });
    let end;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      seen.push(...payloads(buffer.slice(0, end + 2)));
      buffer = buffer.slice(end + 2);
    }
  }
}

/** Wait until `check()` is true, looking every few milliseconds. */
async function until(check) {
  while (!check()) await new Promise((resolve) => setTimeout(resolve, 5));
}

/** Start a scripted model for one test and close it after. */
async function withModel(options, body) {
  const model = await startScriptedModel(options);
  try {
    await body(model);
  } finally {
    await model.close();
  }
}

test("the server listens on 127.0.0.1 and gives its /v1 base URL", async () => {
  await withModel({ models: {} }, async (model) => {
    assert.match(model.baseURL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  });
});

test("a streamed text answer is OpenAI's chunks, then data: [DONE]", async () => {
  await withModel({ models: { lead: { script: [say("Hi there.", { reasoning: "Greet." })] } } }, async (model) => {
    const response = await chat(model, { model: "lead" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
    const events = payloads(await response.text());
    assert.equal(events.at(-1), "[DONE]");
    assert.deepEqual(events.slice(0, -2).map((item) => item.choices[0].delta), [{ role: "assistant", reasoning_content: "Greet." }, { content: "Hi there." }]);
    const last = events.at(-2);
    assert.equal(last.object, "chat.completion.chunk");
    assert.equal(last.model, "lead");
    assert.equal(last.choices[0].finish_reason, "stop");
    assert.equal(last.usage.completion_tokens, 4);
  });
});

test("chunkSize and delayMs send a text in timed pieces", async () => {
  await withModel({ models: { lead: { script: [say("abcdef", { chunkSize: 2, delayMs: 20 })] } } }, async (model) => {
    const started = Date.now();
    const events = payloads(await (await chat(model, { model: "lead" })).text());
    assert.deepEqual(events.slice(0, 3).map((item) => item.choices[0].delta.content), ["ab", "cd", "ef"]);
    assert.ok(Date.now() - started >= 60, "three pauses of 20 ms between four chunks");
  });
});

test("a non-streamed request gets one chat.completion", async () => {
  await withModel({ models: { lead: { script: [say("Hi.")] } } }, async (model) => {
    const response = await chat(model, { model: "lead", stream: false });
    assert.equal(response.headers.get("content-type"), "application/json");
    const body = await response.json();
    assert.equal(body.object, "chat.completion");
    assert.deepEqual(body.choices[0].message, { role: "assistant", content: "Hi." });
  });
});

test("a tool call streams as tool_calls deltas and finishes with tool_calls", async () => {
  await withModel({ models: { lead: { script: [call("write", { path: "a.txt" }, { id: "c1" })] } } }, async (model) => {
    const events = payloads(await (await chat(model, { model: "lead" })).text());
    assert.deepEqual(events[0].choices[0].delta.tool_calls, [{ index: 0, id: "c1", type: "function", function: { name: "write", arguments: '{"path":"a.txt"}' } }]);
    assert.equal(events.at(-2).choices[0].finish_reason, "tool_calls");
  });
});

test("callRaw sends malformed arguments exactly as given", async () => {
  await withModel({ models: { lead: { script: [callRaw("write", '{"path": "a.txt",')] } } }, async (model) => {
    const body = await (await chat(model, { model: "lead", stream: false })).json();
    assert.equal(body.choices[0].message.tool_calls[0].function.arguments, '{"path": "a.txt",');
  });
});

test("raw sends its payloads exactly, objects as JSON and strings as they are", async () => {
  await withModel({ models: { lead: { script: [raw([{ odd: true }, "not json", "[DONE]"]), raw([{ whole: 1 }])] } } }, async (model) => {
    assert.equal(await (await chat(model, { model: "lead" })).text(), 'data: {"odd":true}\n\ndata: not json\n\ndata: [DONE]\n\n');
    assert.deepEqual(await (await chat(model, { model: "lead", stream: false })).json(), { whole: 1 });
  });
});

test("fail answers with its status and OpenAI's error envelope", async () => {
  await withModel({ models: { lead: { script: [fail(403, { code: "nope", message: "Forbidden.", type: "permission_error" })] } } }, async (model) => {
    const response = await chat(model, { model: "lead" });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: { message: "Forbidden.", type: "permission_error", param: null, code: "nope" } });
  });
});

test("overflow is a 400 context_length_exceeded naming the model's window", async () => {
  await withModel({ models: { lead: { contextWindow: 1000, script: [overflow()] } } }, async (model) => {
    const response = await chat(model, { model: "lead" });
    assert.equal(response.status, 400);
    const { error } = await response.json();
    assert.equal(error.code, "context_length_exceeded");
    assert.match(error.message, /^This model's maximum context length is 1000 tokens\. However, your messages resulted in 1001 tokens\./);
  });
});

test("rateLimit is a 429 with Retry-After, serverError a 500", async () => {
  await withModel({ models: { lead: { script: [rateLimit(9), serverError()] } } }, async (model) => {
    const limited = await chat(model, { model: "lead" });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("retry-after"), "9");
    assert.equal((await limited.json()).error.code, "rate_limit_exceeded");
    const broken = await chat(model, { model: "lead" });
    assert.equal(broken.status, 500);
    assert.equal((await broken.json()).error.type, "server_error");
  });
});

test("hang keeps the stream open until the client aborts, and the request is marked aborted", async () => {
  await withModel({ models: { lead: { script: [hang({ afterChunks: 1 })] } } }, async (model) => {
    const controller = new AbortController();
    const response = await chat(model, { model: "lead" }, { signal: controller.signal });
    const seen = [];
    const reading = readEvents(response, seen).catch((error) => error);
    await until(() => seen.length === 1);
    assert.equal(seen[0].choices[0].delta.content, "Work");
    assert.equal(model.requests[0].aborted, false);
    controller.abort();
    assert.equal((await reading).name, "AbortError");
    await until(() => model.requests[0].aborted);
  });
});

test("a non-streamed hang sends nothing until the client aborts", async () => {
  await withModel({ models: { lead: { script: [hang()] } } }, async (model) => {
    const controller = new AbortController();
    const answer = chat(model, { model: "lead", stream: false }, { signal: controller.signal }).catch((error) => error);
    await until(() => model.requests.length === 1);
    controller.abort();
    assert.equal((await answer).name, "AbortError");
    await until(() => model.requests[0].aborted);
  });
});

test("disconnect drops the connection after its chunks", async () => {
  await withModel({ models: { lead: { script: [disconnect({ afterChunks: 2 })] } } }, async (model) => {
    const response = await chat(model, { model: "lead" });
    const seen = [];
    await assert.rejects(readEvents(response, seen), /terminated/);
    assert.deepEqual(seen.map((item) => item.choices[0].delta.content), ["Work", "ing "]);
    assert.equal(model.requests[0].aborted, false);
  });
});

test("empty ends the stream at once with only [DONE], and a completion with no choices", async () => {
  await withModel({ models: { lead: { script: [empty(), empty()] } } }, async (model) => {
    assert.equal(await (await chat(model, { model: "lead" })).text(), "data: [DONE]\n\n");
    const body = await (await chat(model, { model: "lead", stream: false })).json();
    assert.deepEqual(body.choices, []);
  });
});

test("a function step decides from the recorded request", async () => {
  await withModel({ models: { lead: { script: [(request) => say(`You said ${lastUserText(request)}.`)] } } }, async (model) => {
    const body = await (await chat(model, { model: "lead", stream: false })).json();
    assert.equal(body.choices[0].message.content, "You said Hello.");
  });
});

test("a step with until answers only once the promise it returns resolves", async () => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const seen = [];
  await withModel({ models: { lead: { script: [say("Now.", { until: (request) => (seen.push(lastUserText(request)), held) })] } } }, async (model) => {
    let done = false;
    const answered = chat(model, { model: "lead", stream: false }).then(async (response) => ((done = true), response.json()));
    await until(() => seen.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(done, false);
    release();
    assert.equal((await answered).choices[0].message.content, "Now.");
    assert.deepEqual(seen, ["Hello"]);
  });
  assert.throws(() => say("x", { until: 5 }), /until must be a function/);
});

test("routes answer before the queue and consume nothing", async () => {
  const routes = [{ match: (request) => lastUserText(request).includes("Summarize"), respond: say("summary") }];
  await withModel({ models: { lead: { script: [say("queued")] } }, routes }, async (model) => {
    const summary = await (await chat(model, { model: "lead", stream: false, messages: [{ role: "user", content: "Summarize it" }] })).json();
    assert.equal(summary.choices[0].message.content, "summary");
    assert.equal(model.pending("lead"), 1);
    assert.equal((await (await chat(model, { model: "lead", stream: false })).json()).choices[0].message.content, "queued");
    model.assertDone();
  });
});

test("an exhausted script answers 500 and assertDone names the unscripted request", async () => {
  await withModel({ models: { lead: { script: [] } } }, async (model) => {
    const response = await chat(model, { model: "lead" });
    assert.equal(response.status, 500);
    const { error } = await response.json();
    assert.equal(error.code, "unscripted");
    assert.match(error.message, /The script of model "lead" has no step left/);
    assert.equal(model.requests[0].step, null);
    assert.throws(() => model.assertDone(), /request 1 \(POST \/v1\/chat\/completions, model "lead"\) was not scripted: The script of model "lead" has no step left/);
  });
});

test("with repeat-last, an exhausted script repeats its last step", async () => {
  await withModel({ models: { lead: { script: [say("again")] } }, onExhausted: "repeat-last" }, async (model) => {
    for (let index = 0; index < 3; index += 1) {
      assert.equal((await (await chat(model, { model: "lead", stream: false })).json()).choices[0].message.content, "again");
    }
    model.assertDone();
  });
});

test("assertDone names each model with steps left", async () => {
  await withModel({ models: { lead: { script: [say("a"), say("b")] }, helper: { script: [say("c")] } } }, async (model) => {
    await (await chat(model, { model: "helper" })).text();
    assert.throws(() => model.assertDone(), (error) => error.message === 'The scripted model is not done:\n- model "lead" has 2 steps left');
  });
});

test("with an apiKey, a request without its bearer token gets 401", async () => {
  await withModel({ models: { lead: { script: [say("in")] } }, apiKey: "sk-test" }, async (model) => {
    const refused = await chat(model, { model: "lead" });
    assert.equal(refused.status, 401);
    assert.equal((await refused.json()).error.code, "invalid_api_key");
    assert.equal((await fetch(`${model.baseURL}/models`)).status, 401);
    assert.equal(model.pending("lead"), 1);
    const allowed = await chat(model, { model: "lead", stream: false }, { headers: { authorization: "Bearer sk-test" } });
    assert.equal((await allowed.json()).choices[0].message.content, "in");
    assert.equal(model.requests.at(-1).authorization, "Bearer sk-test");
  });
});

test("two models are served at once, each from its own queue", async () => {
  const models = { lead: { script: [say("slowly", { chunkSize: 1, delayMs: 30 })] }, helper: { script: [say("fast")] } };
  await withModel({ models }, async (model) => {
    const order = [];
    const slow = chat(model, { model: "lead" }).then((response) => response.text()).then(() => order.push("lead"));
    await until(() => model.requests.length === 1);
    const fast = chat(model, { model: "helper" }).then((response) => response.text()).then(() => order.push("helper"));
    await Promise.all([slow, fast]);
    assert.deepEqual(order, ["helper", "lead"]);
    assert.deepEqual(model.requestsFor("lead").map((request) => request.step.text), ["slowly"]);
    assert.deepEqual(model.requestsFor("helper").map((request) => request.step.text), ["fast"]);
    model.assertDone();
  });
});

test("every request is recorded with its method, path, model, body, and step", async () => {
  await withModel({ models: { lead: { script: [say("x")] } } }, async (model) => {
    const before = Date.now();
    await (await chat(model, { model: "lead" }, { headers: { authorization: "Bearer k" } })).text();
    const [request] = model.requests;
    assert.ok(request.at >= before);
    assert.equal(request.method, "POST");
    assert.equal(request.path, "/v1/chat/completions");
    assert.equal(request.model, "lead");
    assert.equal(request.authorization, "Bearer k");
    assert.deepEqual(request.body.messages, messages);
    assert.equal(request.step.text, "x");
    assert.equal(request.aborted, false);
  });
});

test("GET /v1/models lists the scripted models with their limits", async () => {
  await withModel({ models: { lead: { contextWindow: 32000, maxOutput: 4096, input: ["text", "image"] }, helper: {} } }, async (model) => {
    const body = await (await fetch(`${model.baseURL}/models`)).json();
    assert.equal(body.object, "list");
    assert.deepEqual(body.data.map(({ id, object, context_length, max_output, input_modalities }) => ({ id, object, context_length, max_output, input_modalities })), [
      { id: "lead", object: "model", context_length: 32000, max_output: 4096, input_modalities: ["text", "image"] },
      { id: "helper", object: "model", context_length: undefined, max_output: undefined, input_modalities: undefined },
    ]);
    assert.equal(model.requests[0].path, "/v1/models");
  });
});

test("an unknown path is a 404 with an error envelope", async () => {
  await withModel({ models: {} }, async (model) => {
    const response = await fetch(`${model.baseURL}/completions`, { method: "POST", body: "{}" });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, "unknown_url");
  });
});

test("a chat request whose body is not JSON is a 400", async () => {
  await withModel({ models: { lead: { script: [say("x")] } } }, async (model) => {
    const response = await fetch(`${model.baseURL}/chat/completions`, { method: "POST", body: "{oops" });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error.message, /not JSON/);
    assert.equal(model.pending("lead"), 1);
  });
});

test("embeddings answer with a vector derived from the input by default", async () => {
  await withModel({ models: {} }, async (model) => {
    const post = () => fetch(`${model.baseURL}/embeddings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "e", input: "same" }) }).then((response) => response.json());
    const first = await post();
    assert.equal(first.data[0].embedding.length, 16);
    assert.deepEqual((await post()).data[0].embedding, first.data[0].embedding);
    assert.equal(model.requests[0].path, "/v1/embeddings");
  });
});

test("image generation answers with a PNG of one pixel by default", async () => {
  await withModel({ models: {} }, async (model) => {
    const body = await (await fetch(`${model.baseURL}/images/generations`, { method: "POST", body: JSON.stringify({ prompt: "a whale" }) })).json();
    assert.equal(Buffer.from(body.data[0].b64_json, "base64").toString("latin1", 1, 4), "PNG");
  });
});

test("speech answers with a WAV file by default", async () => {
  await withModel({ models: {} }, async (model) => {
    const response = await fetch(`${model.baseURL}/audio/speech`, { method: "POST", body: JSON.stringify({ input: "hi" }) });
    assert.equal(response.headers.get("content-type"), "audio/wav");
    assert.equal(Buffer.from(await response.arrayBuffer()).toString("ascii", 0, 4), "RIFF");
  });
});

test("transcription answers with a fixed text by default, and keeps a form body as text", async () => {
  await withModel({ models: {} }, async (model) => {
    const form = new FormData();
    form.set("model", "whisper-1");
    form.set("file", new Blob([Buffer.from("RIFF")]), "a.wav");
    const body = await (await fetch(`${model.baseURL}/audio/transcriptions`, { method: "POST", body: form })).json();
    assert.deepEqual(body, { text: "This is a scripted transcript." });
    assert.match(model.requests[0].body, /whisper-1/);
  });
});

test("the video jobs API accepts a job, completes it when polled, and serves an MP4, or the test's answers", async () => {
  await withModel({ models: {} }, async (model) => {
    const job = await (await fetch(`${model.baseURL}/videos`, { method: "POST", body: JSON.stringify({ model: "video", prompt: "a cat" }) })).json();
    assert.equal(job.status, "pending");
    const done = await (await fetch(`${model.baseURL}/videos/${job.id}`)).json();
    assert.equal(done.status, "completed");
    const content = await fetch(done.unsigned_urls[0]);
    assert.equal(content.headers.get("content-type"), "video/mp4");
    assert.equal(Buffer.from(await content.arrayBuffer()).toString("ascii", 4, 8), "ftyp");
    assert.deepEqual(model.requests.map((request) => `${request.method} ${request.path}`), ["POST /v1/videos", `GET /v1/videos/${job.id}`, `GET /v1/videos/${job.id}/content`]);
  });
  await withModel({ models: {}, endpoints: { videos: (request) => (request.method === "POST" ? fail(400, { message: "No video." }) : { status: "failed" }) } }, async (model) => {
    const refused = await fetch(`${model.baseURL}/videos`, { method: "POST", body: "{}" });
    assert.equal(refused.status, 400);
    assert.deepEqual(await (await fetch(`${model.baseURL}/videos/x`)).json(), { status: "failed" });
  });
});

test("a test's endpoint functions replace the defaults", async () => {
  const endpoints = {
    embeddings: (request) => ({ object: "list", data: [{ object: "embedding", index: 0, embedding: [request.body.input.length] }] }),
    images: () => fail(400, { code: "content_policy_violation", message: "No." }),
    speech: () => Buffer.from("MP3"),
    transcriptions: () => "plain text",
  };
  await withModel({ models: {}, endpoints }, async (model) => {
    const post = (path, body) => fetch(`${model.baseURL}${path}`, { method: "POST", body: JSON.stringify(body) });
    assert.deepEqual((await (await post("/embeddings", { input: "abc" })).json()).data[0].embedding, [3]);
    const refused = await post("/images/generations", {});
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).error.code, "content_policy_violation");
    const speech = await post("/audio/speech", {});
    assert.equal(speech.headers.get("content-type"), "audio/wav");
    assert.equal(await speech.text(), "MP3");
    assert.equal(await (await post("/audio/transcriptions", {})).text(), "plain text");
  });
});

test("close ends the streams that still hang", async () => {
  const model = await startScriptedModel({ models: { lead: { script: [hang()] } } });
  const response = await chat(model, { model: "lead" });
  const reading = response.text().catch((error) => error);
  await model.close();
  assert.ok((await reading) instanceof Error);
});

test("the server answers OpenAI's Responses API with named events and records the request with the model's", async () => {
  await withModel({ models: { lead: { script: [call("read", { path: "a" }), say("Done.")] } } }, async (model) => {
    const ask = () => fetch(`${model.baseURL}/responses`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "lead", input: [{ role: "user", content: "Hi" }], stream: true }) });
    const first = await (await ask()).text();
    assert.match(first, /^event: response\.created\ndata: /);
    assert.equal(first.includes("[DONE]"), false);
    const events = first.split("\n\n").filter(Boolean).map((block) => JSON.parse(block.split("\n").find((line) => line.startsWith("data: ")).slice(6)));
    assert.equal(events.find((event) => event.type === "response.output_item.done").item.name, "read");
    assert.equal(events.at(-1).type, "response.completed");
    const second = await (await fetch(`${model.baseURL}/responses`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "lead", input: "Hi" }) })).json();
    assert.equal(second.object, "response");
    assert.equal(second.output[0].content[0].text, "Done.");
    assert.deepEqual(model.requestsFor("lead").map((request) => request.path), ["/v1/responses", "/v1/responses"]);
    assert.equal(lastUserText(model.requestsFor("lead")[1]), "Hi");
    model.assertDone();
  });
});
