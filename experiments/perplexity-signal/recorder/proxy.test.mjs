import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { PROMPT_TOKENS, TOKENS, sendInPieces, startFakeUpstream, streamBytes, streamPayloads, token, wholeReply } from "./fake-upstream.mjs";
import { startRecorder } from "./proxy.mjs";
import { replayRun } from "./replay.mjs";

const BATCH = mkdtempSync(join(tmpdir(), "recorder-"));
after(() => rmSync(BATCH, { recursive: true, force: true }));
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const lines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const until = async (condition) => {
  for (let i = 0; i < 400; i += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`never true: ${condition}`);
};

let folders = 0;
/** A fake upstream, a recorder in front of it, and a run of seed 3 open in a new folder. */
async function start(t, options = {}) {
  const upstream = await startFakeUpstream();
  const recorder = await startRecorder({ upstream: upstream.url, ...options });
  t.after(async () => {
    await recorder.close();
    await upstream.close();
  });
  const folder = join(BATCH, String((folders += 1)), "run-1");
  const control = (method, body) => fetch(`${recorder.url}/__recorder/run`, { method, body: body && JSON.stringify(body) });
  assert.equal((await control("PUT", { folder, run: 1, seed: 3 })).status, 200);
  const chat = (body, init = {}) => fetch(`${recorder.url}/v1/chat/completions`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), ...init });
  return { upstream, recorder, folder, control, chat, at: (n, name) => join(folder, "requests", String(n).padStart(4, "0"), name) };
}
const user = (text) => ({ role: "user", content: text });
const BODY = {
  model: "m", stream: true, stream_options: { include_usage: true }, messages: [{ role: "system", content: "You build." }, user("Pong é")],
  tools: [{ type: "function", function: { name: "write", parameters: {} } }],
};
const ADDED = { logprobs: true, top_logprobs: 20, seed: 300001, max_tokens: 32768, lwie_details: true };

test("a streamed reply split at awkward bytes is recorded as received and handed on without the experiment", async (t) => {
  const { upstream, chat, at, folder } = await start(t);
  let sent;
  upstream.reply = (request, response) => {
    sent = streamBytes(request.json);
    const accent = sent.indexOf(Buffer.from("€")) + 1;
    const data = sent.indexOf("data:", 400) + 2;
    const cuts = [0, data, accent, sent.indexOf("\n\n", accent) + 1, sent.length - 3, sent.length].sort((a, b) => a - b);
    return sendInPieces(response, cuts.slice(1).map((cut, i) => sent.subarray(cuts[i], cut)));
  };
  const reply = await chat(BODY, { headers: { authorization: "Bearer k" } });
  assert.match(reply.headers.get("content-type"), /event-stream/);
  assert.equal(await reply.text(), streamBytes(BODY).toString());

  assert.deepEqual(readFileSync(at(1, "response.sse")), sent);
  assert.deepEqual(readFileSync(at(1, "request.json")), upstream.requests[0].raw);
  assert.deepEqual(upstream.requests[0].json, { ...BODY, ...ADDED });
  assert.equal(upstream.requests[0].headers.authorization, "Bearer k");
  const meta = json(at(1, "meta.json"));
  assert.deepEqual(meta.added, ADDED);
  assert.deepEqual([meta.status, meta.aborted, meta.error, meta.finish_reason, meta.usage.completion_tokens], [200, false, null, "tool_calls", TOKENS.length]);
  assert.ok(Object.values(meta.checks).every(({ ok }) => ok === true));
  assert.equal(lines(at(1, "generated.jsonl")).length, TOKENS.length);
  const [entry] = lines(join(folder, "requests.jsonl"));
  assert.match(entry.system_sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual({ ...entry, at: 0, system_sha256: 0 }, {
    n: 1, at: 0, path: "/v1/chat/completions", status: 200, aborted: false, system_sha256: 0, tools: ["write"], messages: 2, extends: null, seed: 300001,
    prompt_tokens: PROMPT_TOKENS, completion_tokens: TOKENS.length, finish_reason: "tool_calls",
  });
});

test("a reply that is not streamed is recorded as response.json and handed on clean", async (t) => {
  const { chat, at } = await start(t);
  const { stream, ...body } = BODY;
  assert.deepEqual(await (await chat(body)).json(), wholeReply({}));
  assert.deepEqual(json(at(1, "response.json")), wholeReply({ ...body, ...ADDED }));
  assert.ok(Object.values(json(at(1, "meta.json")).checks).every(({ ok }) => ok === true));
});

test("each addition can be switched off, and with all off the body goes out byte for byte", async (t) => {
  const without = ["logprobs", "seed", "max_tokens", "lwie_details"];
  const { upstream, chat, at } = await start(t, { without });
  const text = '{ "messages": [], "temperature": 1.0 }';
  await (await chat(text)).text();
  assert.equal(upstream.requests[0].raw.toString(), text);
  const meta = json(at(1, "meta.json"));
  assert.deepEqual([meta.added, meta.checks.token_count.ok], [{}, null]);
  for (const field of [...without, "top_logprobs"]) {
    const other = await start(t, { without: [field] });
    await (await other.chat(BODY)).text();
    assert.equal(field in other.upstream.requests[0].json, false, field);
    assert.equal(field in json(other.at(1, "meta.json")).added, false, field);
  }
  await assert.rejects(startRecorder({ upstream: upstream.url, without: ["sed"] }), /sed/);
});

test("with strict every declared function goes out as strict, and the record says so", async (t) => {
  const { upstream, chat, at, control } = await start(t, { strict: true });
  const tools = [{ type: "function", function: { name: "write", parameters: {} } }, { type: "function", function: { name: "read", strict: false } }, { type: "other" }];
  await (await chat({ ...BODY, tools })).text();
  const sent = upstream.requests[0].json;
  assert.deepEqual(sent.tools, [{ type: "function", function: { name: "write", parameters: {}, strict: true } }, { type: "function", function: { name: "read", strict: true } }, { type: "other" }]);
  const meta = json(at(1, "meta.json"));
  assert.deepEqual([meta.added["tools.strict"], meta.replaced["tools.strict"], "tools.strict" in sent], [true, { read: false }, false]);
  // What is recorded as sent is what went out, so a replay declares the same.
  assert.deepEqual(json(at(1, "request.json")).tools, sent.tools);
  assert.equal((await (await control("GET")).json()).strict, true);
  // A request without tools has nothing to declare.
  const { tools: none, ...bare } = BODY;
  await (await chat(bare)).text();
  assert.deepEqual(["tools.strict" in json(at(2, "meta.json")).added, "tools" in upstream.requests[1].json], [false, false]);
  // Without the option nothing is declared.
  const plain = await start(t);
  await (await plain.chat(BODY)).text();
  assert.equal("strict" in plain.upstream.requests[0].json.tools[0].function, false);
});

test("a reply limit the client sent, under either name, is kept, and a seed it sent is replaced and noted", async (t) => {
  const { upstream, chat, at } = await start(t);
  await (await chat({ ...BODY, max_tokens: 7, seed: 5 })).text();
  await (await chat({ ...BODY, max_completion_tokens: 8 })).text();
  assert.equal(upstream.requests[0].json.max_tokens, 7);
  assert.equal("max_tokens" in upstream.requests[1].json, false);
  assert.deepEqual(json(at(1, "meta.json")).replaced, { seed: 5 });
  assert.equal(upstream.requests[1].json.seed, 300002);
});

test("a records chunk of several megabytes is recorded whole and never reaches the client", async (t) => {
  const { upstream, chat, at } = await start(t);
  const tokens = [...Array.from({ length: 3000 }, (_, i) => token(i, "word ")), token(9, "", "end")];
  let size;
  upstream.reply = (request, response) => {
    const bytes = streamBytes(request.json, { tokens });
    size = bytes.length;
    return sendInPieces(response, [bytes]);
  };
  assert.equal(await (await chat(BODY)).text(), streamBytes(BODY, { tokens }).toString());
  assert.ok(size > 4_000_000, String(size));
  assert.equal(readFileSync(at(1, "response.sse")).length, size);
  assert.equal(json(at(1, "meta.json")).checks.token_count.records, 3001);
});

test("an error status passes through and is recorded", async (t) => {
  const { upstream, chat, at, folder } = await start(t);
  const refusal = '{"error": {"message": "This route does not support logprobs"}}';
  upstream.reply = (request, response) => response.writeHead(400, { "content-type": "application/json" }).end(refusal);
  const reply = await chat(BODY);
  assert.deepEqual([reply.status, await reply.text()], [400, refusal]);
  assert.equal(readFileSync(at(1, "response.json"), "utf8"), refusal);
  const meta = json(at(1, "meta.json"));
  assert.deepEqual([meta.status, meta.aborted, meta.error], [400, false, "This route does not support logprobs"]);
  assert.equal(lines(join(folder, "requests.jsonl"))[0].status, 400);
});

test("a body that is not JSON goes upstream as it is and is recorded", async (t) => {
  const { upstream, chat, at } = await start(t);
  assert.equal((await chat("{oops")).status, 400);
  assert.equal(upstream.requests[0].raw.toString(), "{oops");
  assert.equal(readFileSync(at(1, "request.json"), "utf8"), "{oops");
});

/** Sends a chat request by hand and closes the connection when `when` resolves. */
async function abortWhen(url, when) {
  const request = httpRequest(`${url}/v1/chat/completions`, { method: "POST" });
  request.on("error", () => {});
  request.on("response", (response) => response.on("error", () => {}).resume());
  request.end(JSON.stringify(BODY));
  await when();
  request.destroy();
}

test("a client abort reaches the upstream and marks the record, before the reply and during it", async (t) => {
  const { upstream, recorder, at, folder } = await start(t);
  const part = streamBytes(ADDED).subarray(0, 900);
  for (const n of [1, 2]) {
    let closed = false;
    upstream.reply = (request, response) => {
      response.on("close", () => (closed = true));
      if (n === 2) response.writeHead(200, { "content-type": "text/event-stream" }).write(part);
    };
    await abortWhen(recorder.url, () => until(() => (n === 1 ? upstream.requests.length === 1 : existsSync(at(2, "response.sse")) && readFileSync(at(2, "response.sse")).length === part.length)));
    await until(() => closed && json(at(n, "meta.json")).ended_at);
    assert.equal(json(at(n, "meta.json")).aborted, true);
  }
  assert.equal(json(at(1, "meta.json")).status, null);
  assert.deepEqual(readFileSync(at(2, "response.sse")), part);
  assert.equal(json(at(2, "meta.json")).checks.token_count.ok, null);
  assert.deepEqual(lines(join(folder, "requests.jsonl")).map(({ aborted }) => aborted), [true, true]);
});

test("an upstream that breaks off, or is not there, is recorded as an error and not as an abort", async (t) => {
  const { upstream, chat, at } = await start(t);
  upstream.reply = (request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" }).write(streamBytes(request.json).subarray(0, 500), () => response.destroy());
  };
  await assert.rejects(chat(BODY).then((reply) => reply.text()));
  await upstream.close();
  assert.equal((await chat(BODY)).status, 502);
  for (const n of [1, 2]) {
    const meta = json(at(n, "meta.json"));
    assert.equal(meta.aborted, false);
    assert.ok(meta.error);
  }
});

test("a client that leaves at [DONE] did not abort", async (t) => {
  const { upstream, chat, at } = await start(t);
  let finish;
  upstream.reply = (request, response) => {
    finish = () => response.end();
    response.writeHead(200, { "content-type": "text/event-stream" }).write(streamBytes(request.json));
  };
  const abort = new AbortController();
  const reply = await chat(BODY, { signal: abort.signal });
  let text = "";
  await assert.rejects(async () => {
    for await (const chunk of reply.body) {
      text += Buffer.from(chunk).toString();
      if (text.includes("[DONE]")) abort.abort();
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  finish();
  await until(() => json(at(1, "meta.json")).ended_at);
  assert.equal(json(at(1, "meta.json")).aborted, false);
});

test("extends names the longest earlier request whose messages begin this one, in two interleaved conversations", async (t) => {
  const { chat, folder } = await start(t);
  const grow = (system, count) => [{ role: "system", content: system }, ...Array.from({ length: count }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `${i}` }))];
  const conversations = [grow("A", 1), grow("B", 1), grow("A", 3), grow("B", 3), grow("A", 5), grow("A", 5), [...grow("B", 2), user("changed")]];
  for (const messages of conversations) await (await chat({ ...BODY, messages })).text();
  const index = lines(join(folder, "requests.jsonl"));
  assert.deepEqual(index.map((entry) => entry.extends), [null, null, 1, 2, 3, 5, 2]);
  assert.equal(index[0].system_sha256, index[2].system_sha256);
  assert.notEqual(index[0].system_sha256, index[1].system_sha256);
});

test("the model list passes through with text-only inputs where a model declares none", async (t) => {
  const { upstream, recorder, folder } = await start(t);
  upstream.models.data.push({ id: "v", input_modalities: ["text", "image"] }, { id: "o", architecture: { input_modalities: ["image"] } });
  const { data } = await (await fetch(`${recorder.url}/v1/models`)).json();
  assert.deepEqual(data.map((model) => model.input_modalities), [["text"], ["text", "image"], undefined]);
  assert.deepEqual(json(join(folder, "recorder.json")).passed[0].input_modalities_added_to, ["m"]);
  const off = await startRecorder({ upstream: upstream.url, without: ["input_modalities"] });
  t.after(() => off.close());
  assert.equal(await (await fetch(`${off.url}/v1/models`)).text(), JSON.stringify(upstream.models));
});

test("any other request passes through and is listed in recorder.json", async (t) => {
  const { recorder, folder } = await start(t);
  const reply = await fetch(`${recorder.url}/v1/other?q=1`, { method: "POST", body: "raw" });
  assert.equal(reply.headers.get("x-own"), "kept");
  assert.deepEqual(await reply.json(), { url: "/v1/other?q=1", got: "raw" });
  const { path, status, count } = json(join(folder, "recorder.json")).passed[0];
  assert.deepEqual([path, status, count], ["/v1/other?q=1", 200, 1]);
  assert.deepEqual(readdirSync(join(folder, "requests")), []);
});

test("a launcher switches runs without a restart, and numbers and seeds begin again", async (t) => {
  const { upstream, chat, control, folder } = await start(t);
  await (await chat(BODY)).text();
  const next = join(folder, "..", "run-2");
  assert.equal((await control("PUT", { folder: next, run: 2, seed: 4 })).status, 200);
  await (await chat(BODY)).text();
  assert.equal(upstream.requests[1].json.seed, 400001);
  assert.deepEqual([lines(join(folder, "requests.jsonl")).length, lines(join(next, "requests.jsonl"))[0].extends], [1, null]);
  const state = await (await control("GET")).json();
  assert.deepEqual([state.run.folder, state.run.run, state.run.seed, state.run.requests, state.run.in_flight, state.run.failed_checks], [next, 2, 4, 1, 0, 0]);
  assert.ok(state.run.last_request_at);
  assert.equal((await control("DELETE")).status, 200);
  assert.ok(json(join(next, "recorder.json")).closed_at);
});

test("a chat request outside any run is refused, so that nothing goes unrecorded", async (t) => {
  const { upstream, chat, control } = await start(t);
  await control("DELETE");
  assert.equal((await chat(BODY)).status, 503);
  assert.equal(upstream.requests.length, 0);
});

test("a run cannot be switched during an exchange, opened over a recording, or opened without its fields", async (t) => {
  const { upstream, chat, control, folder } = await start(t);
  const next = { folder: join(folder, "..", "run-2"), run: 2, seed: 4 };
  let finish;
  upstream.reply = (request, response) => (finish = () => response.end("{}"));
  const pending = chat(BODY);
  await until(() => finish);
  assert.equal((await control("PUT", next)).status, 409);
  assert.equal((await control("DELETE")).status, 409);
  finish();
  await (await pending).text();
  assert.equal((await control("PUT", { ...next, folder })).status, 409);
  for (const wrong of [{ folder: "relative" }, { run: "2" }, { seed: -1 }, { seed: undefined }]) assert.equal((await control("PUT", { ...next, ...wrong })).status, 400);
  assert.equal((await control("GET").then((reply) => reply.json())).run.run, 1);
});

test("replay sends every request again for the read side, once, and stores it beside the original", async (t) => {
  const { upstream, chat, folder, at } = await start(t);
  const { stream, ...whole } = BODY;
  await (await chat({ ...BODY, max_completion_tokens: 50 })).text();
  await (await chat({ ...whole, messages: [...BODY.messages, user("more")] })).text();
  const original = readFileSync(at(1, "response.sse"));
  assert.deepEqual(await replayRun({ folder, upstream: upstream.url }), { sent: 2, skipped: 0, failed: [] });
  const [first, second] = upstream.requests.slice(2);
  const { top_logprobs, max_completion_tokens, ...rest } = upstream.requests[0].json;
  assert.deepEqual(first.json, { ...rest, logprobs: false, max_tokens: 1, lwie_prompt_logprobs: true });
  assert.deepEqual(readFileSync(at(1, "replay/request.json")), first.raw);
  assert.deepEqual(readFileSync(at(1, "replay/response.sse")), streamBytes(first.json));
  assert.deepEqual(json(at(2, "replay/response.json")), wholeReply(second.json));
  assert.deepEqual(readFileSync(at(1, "response.sse")), original);
  assert.deepEqual(lines(at(1, "prompt.jsonl")).map(({ position }) => position), [1, 2, 3, 4]);
  const { checks } = json(at(1, "meta.json"));
  assert.deepEqual([checks.token_count.ok, checks.read_positions.ok, checks.replay_prompt_tokens.ok], [true, true, true]);
  assert.equal(json(at(1, "replay/meta.json")).status, 200);
  assert.deepEqual(await replayRun({ folder, upstream: upstream.url }), { sent: 0, skipped: 2, failed: [] });
});

test("replay can take only the last request of each conversation", async (t) => {
  const { upstream, chat, folder, at } = await start(t);
  const other = [{ role: "system", content: "Other" }, user("x")];
  for (const messages of [BODY.messages, other, [...BODY.messages, user("more")]]) await (await chat({ ...BODY, messages })).text();
  assert.equal((await replayRun({ folder, upstream: upstream.url, lastOnly: true })).sent, 2);
  assert.deepEqual([1, 2, 3].map((n) => existsSync(at(n, "prompt.jsonl"))), [false, true, true]);
});

test("a replay that is refused or falls short is reported, and a refused one is sent again next time", async (t) => {
  const { upstream, chat, folder, at } = await start(t);
  await (await chat(BODY)).text();
  upstream.reply = (request, response) => response.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"no token-scores"}}');
  const refused = await replayRun({ folder, upstream: upstream.url });
  assert.equal(refused.failed[0].n, 1);
  assert.match(refused.failed[0].why, /no token-scores/);
  assert.equal(existsSync(at(1, "prompt.jsonl")), false);
  upstream.reply = (request, response) => {
    const payloads = streamPayloads(request.json);
    const records = payloads.find((payload) => payload.lwie_prompt_logprobs);
    records.lwie_prompt_logprobs.first_position = 0;
    return sendInPieces(response, payloads.map((payload) => Buffer.from(`data: ${typeof payload === "string" ? payload : JSON.stringify(payload)}\n\n`)));
  };
  assert.match((await replayRun({ folder, upstream: upstream.url })).failed[0].why, /read_positions/);
  assert.equal(json(at(1, "meta.json")).checks.read_positions.ok, false);
});

test("both commands run from a shell, and a stopped proxy closes its run", async (t) => {
  const upstream = await startFakeUpstream();
  t.after(() => upstream.close());
  const command = (name, ...options) => spawn(process.execPath, [join(import.meta.dirname, name), "--upstream", upstream.url, ...options]);
  const proxy = command("proxy.mjs", "--port", "0", "--max-tokens", "99", "--without", "seed", "--without", "lwie_details");
  t.after(() => proxy.kill("SIGKILL"));
  const url = /at (\S+),/.exec(String((await once(proxy.stdout, "data"))[0]))[1];
  const folder = join(BATCH, "command", "run-1");
  await fetch(`${url}/__recorder/run`, { method: "PUT", body: JSON.stringify({ folder, run: 1, seed: 1 }) });
  await (await fetch(`${url}/v1/chat/completions`, { method: "POST", body: JSON.stringify(BODY) })).text();
  assert.deepEqual(json(join(folder, "requests", "0001", "meta.json")).added, { logprobs: true, top_logprobs: 20, max_tokens: 99 });
  proxy.kill("SIGTERM");
  assert.deepEqual(await once(proxy, "exit"), [0, null]);
  assert.ok(json(join(folder, "recorder.json")).closed_at);

  const replay = command("replay.mjs", "--folder", folder, "--last-only");
  let output = "";
  replay.stdout.on("data", (chunk) => (output += chunk));
  assert.deepEqual(await once(replay, "close"), [0, null]);
  assert.match(output, /1 sent, 0 skipped, 0 with a problem/);
});

test("a stream that does not ask for its usage is counted for the record and handed on without it", async (t) => {
  const { upstream, chat, at } = await start(t);
  const { stream_options, ...body } = BODY;
  assert.equal(await (await chat(body)).text(), streamBytes(body).toString());
  assert.deepEqual(upstream.requests[0].json.stream_options, { include_usage: true });
  const meta = json(at(1, "meta.json"));
  assert.deepEqual(meta.added, { ...ADDED, stream_options: { include_usage: true } });
  assert.deepEqual([meta.usage.completion_tokens, meta.checks.token_count.ok], [TOKENS.length, true]);

  const other = await start(t, { without: ["stream_options"] });
  await (await other.chat(body)).text();
  assert.equal("stream_options" in other.upstream.requests[0].json, false);
  assert.equal(json(other.at(1, "meta.json")).checks.token_count.ok, null);
});
