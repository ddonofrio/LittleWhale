// A stand-in for LWIE that the tests start themselves: it keeps every request it receives and answers with what the
// test scripted. The reply builders write the shapes of the wire contract, with or without the experiment's data.

import { once } from "node:events";
import { createServer } from "node:http";

/** A token of a scripted reply. `phase` is `thinking`, `text`, `tool_call` or `end`. */
export const token = (id, text, phase = "text") => ({ id, bytes: [...Buffer.from(text)], phase });

/** A reply that thinks, answers with a character split over two tokens, calls a tool and ends. */
export const TOKENS = [
  token(11, "Let me ", "thinking"),
  token(12, "see", "thinking"),
  token(13, "</think>", "thinking"),
  token(14, "\n\n"),
  token(15, "Hi "),
  { id: 16, bytes: [0xe2, 0x82], phase: "text" },
  { id: 17, bytes: [0xac], phase: "text" },
  token(18, "<tool_call>", "tool_call"),
  token(19, "{}", "tool_call"),
  { id: 20, bytes: [], phase: "end" },
];
export const PROMPT_TOKENS = 5;
const CALL = { id: "call_1", type: "function", function: { name: "write", arguments: '{"text":"lwie_ é"}' } };
const sampling = ({ seed = 0 }) => ({ temperature: 0.6, top_k: 20, top_p: 0.95, min_p: 0, seed, rule: false });
const lossy = (bytes) => Buffer.from(bytes).toString("utf8");

/** The record of token `i`, as an item of `choices[0].logprobs.content`. */
export function item({ id, bytes, phase }, i, top) {
  const alternative = { token: lossy(bytes), bytes, logprob: -0.25, lwie_id: id };
  return {
    token: lossy(bytes), bytes, logprob: -0.25, top_logprobs: Array.from({ length: top }, () => alternative),
    lwie_id: id, lwie_position: PROMPT_TOKENS + i, lwie_rank: 1, lwie_entropy: 0.5, lwie_margin: 1.5, lwie_phase: phase,
  };
}

/** The read side of a prompt of `count` tokens: one entry for each position but the first. */
export function promptColumns(count) {
  const column = (value) => Array.from({ length: count - 1 }, (_, i) => value(i));
  return {
    first_position: 1, ids: column((i) => 100 + i), bytes: column(() => [97]), logprob: column((i) => -1 - i), rank: column((i) => i + 1),
    entropy: column(() => 0.1), margin: column(() => 0.2), text: column(() => "a"),
  };
}

/** What `asked` leaves on in the reply: the request's own fields decide, as in LWIE. */
const wants = (body) => ({
  logprobs: body.logprobs === true, top: body.top_logprobs ?? 0, prompt: body.lwie_prompt_logprobs === true, details: body.lwie_details === true,
});

/**
 * The visible text of each token: thinking up to its end mark, then the answer without its first line breaks. With
 * `marked` false, a thought stays in the content with its end mark, as LWIE leaves it for a Qwen3.5 model.
 */
function deltas(tokens, marked) {
  const decoder = new TextDecoder();
  let thinking = marked && tokens[0]?.phase === "thinking";
  let fresh = false;
  return tokens.map(({ bytes, phase }) => {
    if (phase === "tool_call" || phase === "end") return {};
    const text = decoder.decode(Uint8Array.from(bytes), { stream: true });
    if (thinking && text === "</think>") {
      [thinking, fresh] = [false, true];
      return {};
    }
    if (thinking) return { reasoning_content: text };
    const answer = fresh ? text.replace(/^\n+/, "") : text;
    fresh &&= !answer;
    return answer ? { content: answer } : {};
  });
}

/** The payloads of a streamed reply, `[DONE]` included. */
export function streamPayloads(body, { tokens = TOKENS, promptTokens = PROMPT_TOKENS, call = CALL, marked = true } = {}) {
  const asked = wants(body);
  const chunk = (delta, finish_reason = null) => ({
    id: "chatcmpl-1", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, logprobs: null, finish_reason }],
  });
  const calls = tokens.some(({ phase }) => phase === "tool_call");
  const payloads = [chunk({ role: "assistant", content: "" }), chunk({})];
  deltas(tokens, marked).forEach((delta, i) => payloads.push(asked.details ? { ...chunk(delta), lwie_token_id: tokens[i].id } : chunk(delta)));
  if (calls) payloads.push(chunk({ tool_calls: [{ index: 0, ...call }] }));
  if (asked.logprobs || asked.prompt) {
    const records = chunk({});
    if (asked.logprobs) records.choices[0].logprobs = { content: tokens.map((entry, i) => item(entry, i, asked.top)) };
    if (asked.prompt) records.lwie_prompt_logprobs = promptColumns(promptTokens);
    payloads.push({ ...records, lwie_sampling: sampling(body) });
  }
  const finish = chunk({}, calls ? "tool_calls" : "stop");
  payloads.push(asked.details ? { ...finish, lwie_timing: { queue_ms: 1 } } : finish);
  if (body.stream_options?.include_usage) payloads.push({ ...chunk({}), choices: [], usage: usage(tokens, promptTokens) });
  return [...payloads, "[DONE]"];
}

const usage = (tokens, promptTokens) => ({ prompt_tokens: promptTokens, completion_tokens: tokens.length, total_tokens: promptTokens + tokens.length });
export const sse = (payloads) => Buffer.from(payloads.map((payload) => `data: ${typeof payload === "string" ? payload : JSON.stringify(payload)}\n\n`).join(""));

/** A streamed reply as bytes, with a comment as a second kind of keep-alive. */
export const streamBytes = (body, options) => Buffer.concat([Buffer.from(": alive\n\n"), sse(streamPayloads(body, options))]);

/** A reply that is not streamed. */
export function wholeReply(body, { tokens = TOKENS, promptTokens = PROMPT_TOKENS } = {}) {
  const asked = wants(body);
  const pieces = deltas(tokens, true);
  const join = (key) => pieces.map((piece) => piece[key] ?? "").join("");
  const calls = tokens.some(({ phase }) => phase === "tool_call");
  const message = { role: "assistant", content: join("content"), reasoning_content: join("reasoning_content"), ...(calls ? { tool_calls: [CALL] } : {}) };
  const logprobs = asked.logprobs ? { content: tokens.map((entry, i) => item(entry, i, asked.top)) } : null;
  return {
    id: "chatcmpl-1", object: "chat.completion", created: 1, model: "m",
    choices: [{ index: 0, finish_reason: calls ? "tool_calls" : "stop", logprobs, message }], usage: usage(tokens, promptTokens),
    ...(asked.details ? { lwie_token_ids: tokens.map(({ id }) => id), lwie_timing: { queue_ms: 1 } } : {}),
    ...(asked.prompt ? { lwie_prompt_logprobs: promptColumns(promptTokens) } : {}),
    ...(asked.logprobs || asked.prompt ? { lwie_sampling: sampling(body) } : {}),
  };
}

/** Answers as LWIE does: streamed or whole, as the request says. */
export async function answer(request, response) {
  if (request.json.stream) return sendInPieces(response, [streamBytes(request.json)]);
  response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(wholeReply(request.json)));
}

/** Sends pieces so that each reaches the reader on its own. */
export async function sendInPieces(response, pieces) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.socket.setNoDelay(true);
  for (const piece of pieces) {
    response.write(piece);
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
  response.end();
}

/**
 * Starts the server. `state.reply(request, response)` answers a chat request and can be replaced by a test; every
 * request is kept in `state.requests` as `{method, url, headers, raw, json}`.
 */
export async function startFakeUpstream(reply = answer, port = 0) {
  const state = { reply, requests: [], models: { object: "list", data: [{ id: "m", context_length: 32768 }] } };
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const received = { method: request.method, url: request.url, headers: request.headers, raw };
    state.requests.push(received);
    if (!request.url.includes("/chat/completions")) {
      response.writeHead(200, { "content-type": "application/json", "x-own": "kept" }).end(JSON.stringify(request.url.includes("/models") ? state.models : { url: request.url, got: raw.toString() }));
      return;
    }
    try {
      received.json = JSON.parse(raw);
    } catch {
      response.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"not JSON"}}');
      return;
    }
    await state.reply(received, response);
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  state.url = `http://127.0.0.1:${server.address().port}`;
  state.close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return state;
}
