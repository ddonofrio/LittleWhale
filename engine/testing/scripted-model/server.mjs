// The scripted model's HTTP server: a local OpenAI-compatible endpoint whose every answer a test decides, on Chat
// Completions and on Responses. It reads requests, records them, asks the script (script.mjs) for the step that
// answers, and sends what wire.mjs renders.
// It listens on 127.0.0.1 on a port the system picks and serves several requests at once. It decides nothing
// about what to answer; the script does.
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { embeddingsAnswer, imagesAnswer, speechAudio, transcriptionAnswer, videosAnswer } from "./endpoints.mjs";
import { createScript } from "./script.mjs";
import {
  completionOf, envelope, errorOf, promptTokens, responseOf, responsesEvents, responsesStallEvents, stallChunks, streamChunks,
} from "./wire.mjs";

/** @typedef {import("./types.mjs").RecordedRequest} RecordedRequest */
/** @typedef {import("./types.mjs").EndpointResponse} EndpointResponse */

/** The endpoints other than chat completions, by path: the option that replaces each, and its default answer. */
const ENDPOINTS = {
  "/v1/embeddings": { option: "embeddings", answer: (request) => embeddingsAnswer(request.body) },
  "/v1/images/generations": { option: "images", answer: (request) => imagesAnswer(request.body, Math.floor(request.at / 1000)) },
  "/v1/audio/speech": { option: "speech", answer: () => speechAudio(), binaryType: "audio/wav" },
  "/v1/audio/transcriptions": { option: "transcriptions", answer: () => transcriptionAnswer() },
};

/** The paths a model answers on, by the format of their requests. */
const CHAT_PATHS = { "/v1/chat/completions": "chat", "/v1/responses": "responses" };

/** The paths of the video jobs API: `/v1/videos`, `/v1/videos/{id}`, `/v1/videos/{id}/content`. */
const VIDEO_PATH = /^\/v1\/videos(\/[^/]+(\/content)?)?$/;

const SSE_HEADERS = { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" };

/** Send a JSON body. */
function sendJson(response, status, body, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(body));
}

/** The body of a request, read whole: parsed JSON when it is JSON, else its text, or null when it is empty. */
async function readBody(request) {
  const parts = [];
  for await (const part of request) parts.push(part);
  const text = Buffer.concat(parts).toString("utf8");
  if (!text) return { body: null, json: false };
  try {
    return { body: JSON.parse(text), json: true };
  } catch {
    return { body: text, json: false };
  }
}

/**
 * Start a scripted model.
 * @param {object} options
 * @param {Record<string, import("./types.mjs").ModelScript>} options.models  one queue of steps per model id
 * @param {import("./types.mjs").Route[]} [options.routes]  checked first, in order; they consume no queue
 * @param {"error" | "repeat-last"} [options.onExhausted]  what an empty queue does; "error" by default
 * @param {string} [options.apiKey]  when set, requests without `Authorization: Bearer <apiKey>` get 401
 * @param {{embeddings?: (request: RecordedRequest) => EndpointResponse, images?: (request: RecordedRequest) => EndpointResponse,
 *   speech?: (request: RecordedRequest) => EndpointResponse, transcriptions?: (request: RecordedRequest) => EndpointResponse,
 *   videos?: (request: RecordedRequest) => EndpointResponse}} [options.endpoints]
 * @returns {Promise<{baseURL: string, requests: RecordedRequest[], requestsFor: (id: string) => RecordedRequest[],
 *   pending: (id: string) => number, assertDone: () => void, close: () => Promise<void>}>}
 */
export async function startScriptedModel({ models, routes = [], onExhausted = "error", apiKey, endpoints = {} }) {
  const script = createScript({ models, routes, onExhausted });
  /** @type {RecordedRequest[]} */
  const requests = [];
  /** Requests no step answered: {number, request, error}. */
  const unscripted = [];
  /** Requests whose connection the server dropped on purpose, which are not aborted by the client. */
  const dropped = new WeakSet();
  let closing = false;

  /** Answer a request no step answers: a 500 the test sees, kept for assertDone. */
  function refuse(response, record, error) {
    unscripted.push({ number: requests.indexOf(record) + 1, request: record, error });
    sendJson(response, 500, envelope(error, "scripted_model_error", "unscripted"));
  }

  /**
   * Write SSE payloads one by one, `delayMs` apart, until they end or the connection does. With `named`, an object
   * with a `type` goes under an `event:` line of that name, as the Responses API sends its events.
   */
  async function writeEvents(response, items, delayMs, named = false) {
    for (const [index, item] of items.entries()) {
      if (response.destroyed) return;
      if (index > 0 && delayMs) await sleep(delayMs);
      if (response.destroyed) return;
      const name = named && typeof item === "object" && typeof item?.type === "string" ? `event: ${item.type}\n` : "";
      await new Promise((resolve) => response.write(`${name}data: ${typeof item === "string" ? item : JSON.stringify(item)}\n\n`, resolve));
    }
  }

  /** Resolve when the connection under a response has closed. */
  const closed = (response) => new Promise((resolve) => (response.destroyed ? resolve() : response.once("close", resolve)));

  /** Answer a chat request with a step, in the request's format: `chat` (Chat Completions) or `responses`. */
  async function answer(response, record, step, stream, context, format) {
    const responses = format === "responses";
    const stall = (item) => (responses ? responsesStallEvents(item, context) : stallChunks(item, context));
    switch (step.kind) {
      case "fail": {
        const error = errorOf(step, context);
        return sendJson(response, error.status, error.body, error.headers);
      }
      case "answer":
        if (!stream) return sendJson(response, 200, responses ? responseOf(step, context) : completionOf(step, context));
        response.writeHead(200, SSE_HEADERS);
        if (responses) await writeEvents(response, responsesEvents(step, context), step.delayMs, true);
        else await writeEvents(response, [...streamChunks(step, context), "[DONE]"], step.delayMs);
        return response.end();
      case "raw":
        if (!stream) {
          const [first] = step.payloads;
          response.writeHead(200, { "content-type": typeof first === "string" ? "text/plain" : "application/json" });
          return response.end(typeof first === "string" ? first : JSON.stringify(first ?? null));
        }
        response.writeHead(200, SSE_HEADERS);
        await writeEvents(response, step.payloads, step.delayMs);
        return response.end();
      case "empty":
        if (!stream && responses) return sendJson(response, 200, { id: `resp_scripted_${context.number}`, object: "response", created_at: context.created, model: context.model, status: "completed", output: [] });
        if (!stream) return sendJson(response, 200, { id: `chatcmpl-scripted-${context.number}`, object: "chat.completion", created: context.created, model: context.model, choices: [] });
        response.writeHead(200, SSE_HEADERS);
        return response.end(responses ? "" : "data: [DONE]\n\n");
      case "hang":
        if (stream) {
          response.writeHead(200, SSE_HEADERS);
          response.flushHeaders();
          await writeEvents(response, stall(step), step.from.delayMs, responses);
        }
        return closed(response);
      case "disconnect":
        if (stream) {
          response.writeHead(200, SSE_HEADERS);
          response.flushHeaders();
          await writeEvents(response, stall(step), step.from.delayMs, responses);
        }
        dropped.add(record);
        return response.socket?.destroy();
    }
  }

  /** Answer `POST /v1/chat/completions` (`format` "chat") or `POST /v1/responses` (`format` "responses"). */
  async function chat(response, record, json, format) {
    if (!json || typeof record.body !== "object" || record.body === null) {
      return sendJson(response, 400, envelope(`The request body is not JSON. Send a ${format === "responses" ? "Responses" : "Chat Completions"} request as JSON.`, "invalid_request_error", "invalid_json"));
    }
    const { step, error } = script.choose(record);
    if (!step) return refuse(response, record, error);
    record.step = step;
    const context = {
      number: requests.indexOf(record) + 1,
      model: record.model ?? "",
      created: Math.floor(record.at / 1000),
      promptTokens: promptTokens(record.body),
      contextWindow: script.contextWindow(record.model),
    };
    // A step held until an event the test waits for; a client that goes away meanwhile gets nothing.
    if (step.until) await Promise.race([step.until(record), closed(response)]);
    if (response.destroyed) return;
    return answer(response, record, step, record.body.stream === true, context, format);
  }

  /** Answer one of the other endpoints, with the test's function or the default. */
  async function endpoint(response, record, path) {
    const { option, answer: fallback, binaryType } = ENDPOINTS[path] ?? videoEndpoint(path);
    const result = endpoints[option] ? await endpoints[option](record) : fallback(record);
    if (result?.kind === "fail") {
      const error = errorOf(result, { number: requests.indexOf(record) + 1, model: record.model ?? "", created: 0, promptTokens: 0, contextWindow: null });
      return sendJson(response, error.status, error.body, error.headers);
    }
    if (Buffer.isBuffer(result) || typeof result === "string") {
      response.writeHead(200, { "content-type": binaryType ?? (Buffer.isBuffer(result) ? "application/octet-stream" : "text/plain") });
      return response.end(result);
    }
    return sendJson(response, 200, result);
  }

  /** The video jobs API's entry: its default answer needs the server's address and the request's number. */
  function videoEndpoint(path) {
    return {
      option: "videos",
      answer: (record) => videosAnswer(record, `http://127.0.0.1:${server.address().port}/v1`, requests.indexOf(record) + 1),
      binaryType: path.endsWith("/content") ? "video/mp4" : undefined,
    };
  }

  const server = createServer(async (request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname.replace(/\/+$/, "");
    const { body, json } = await readBody(request);
    /** @type {RecordedRequest} */
    const record = {
      at: Date.now(),
      method: request.method,
      path,
      model: typeof body?.model === "string" ? body.model : null,
      authorization: request.headers.authorization ?? null,
      body,
      step: null,
      aborted: false,
    };
    requests.push(record);
    response.once("close", () => {
      if (!response.writableFinished && !dropped.has(record) && !closing) record.aborted = true;
    });
    try {
      if (apiKey !== undefined && record.authorization !== `Bearer ${apiKey}`) {
        return sendJson(response, 401, envelope("Incorrect API key provided.", "invalid_request_error", "invalid_api_key"));
      }
      const route = `${request.method} ${path}`;
      if (request.method === "POST" && CHAT_PATHS[path]) return await chat(response, record, json, CHAT_PATHS[path]);
      if (route === "GET /v1/models") {
        return sendJson(response, 200, {
          object: "list",
          data: script.models().map(({ id, contextWindow, maxOutput, input }) => ({
            id, object: "model", created: 0, owned_by: "scripted-model",
            ...(contextWindow !== null ? { context_length: contextWindow } : {}),
            ...(maxOutput !== null ? { max_output: maxOutput } : {}),
            ...(input ? { input_modalities: input } : {}),
          })),
        });
      }
      if (request.method === "POST" && ENDPOINTS[path]) return await endpoint(response, record, path);
      if (VIDEO_PATH.test(path) && (request.method === "GET" || path === "/v1/videos")) return await endpoint(response, record, path);
      return sendJson(response, 404, envelope(`The scripted model does not serve ${route}.`, "invalid_request_error", "unknown_url"));
    } catch (error) {
      if (response.headersSent) return response.destroy();
      refuse(response, record, `The scripted model failed to answer: ${error?.message ?? error}`);
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();

  return {
    baseURL: `http://127.0.0.1:${port}/v1`,
    requests,
    requestsFor: (id) => requests.filter((item) => Object.hasOwn(CHAT_PATHS, item.path) && item.model === id),
    pending: (id) => script.pending(id),
    assertDone() {
      const problems = [
        ...script.leftovers().map(({ model, steps }) => `- model "${model}" has ${steps} step${steps === 1 ? "" : "s"} left`),
        ...unscripted.map(({ number, request, error }) => `- request ${number} (${request.method} ${request.path}${request.model === null ? "" : `, model "${request.model}"`}) was not scripted: ${error}`),
      ];
      if (problems.length) throw new Error(`The scripted model is not done:\n${problems.join("\n")}`);
    },
    async close() {
      closing = true;
      const stopped = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await stopped;
    },
  };
}
