// One exchange at the gateway: a request from a node's runtime forwarded to its provider, and the provider's answer
// brought back. It reads the request's labels, runs the node's transforms over a JSON body and over the answer,
// keeps the two time-outs, and ends the exchange early when the runtime leaves, a time-out passes, or the node
// closes. It decides nothing itself: forwarding.mjs says what to send, transforms.mjs runs the transforms, sse.mjs
// reads and writes streams, errors.mjs words the errors. Routing a request to its node is index.mjs's job.
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import { performance } from "node:perf_hooks";
import { Readable, pipeline } from "node:stream";
import { finished } from "node:stream/promises";
import zlib from "node:zlib";
import { closed, firstByteTimeout, idleTimeout, unreachable } from "./errors.mjs";
import {
  downstreamHeaders, isEventStream, isJSONType, modelFromPath, parsesStream, readsStreamUsage, upstreamHeaders, upstreamURL,
} from "./forwarding.mjs";
import { readLabels } from "./labels.mjs";
import { DONE, createEventReader, formatComment, formatData, formatEvent } from "./sse.mjs";
import { createTransformRun } from "./transforms.mjs";

/** @typedef {import("./types.mjs").Route} Route */
/** @typedef {import("./types.mjs").Summary} Summary */
/** @typedef {import("./types.mjs").Transform} Transform */

/** Content encodings the gateway can decode when it must read an answer, as streams and whole. */
const DECODERS = {
  gzip: { stream: () => zlib.createGunzip(), whole: zlib.gunzipSync },
  "x-gzip": { stream: () => zlib.createGunzip(), whole: zlib.gunzipSync },
  deflate: { stream: () => zlib.createInflate(), whole: zlib.inflateSync },
  br: { stream: () => zlib.createBrotliDecompress(), whole: zlib.brotliDecompressSync },
  ...(zlib.createZstdDecompress ? { zstd: { stream: () => zlib.createZstdDecompress(), whole: zlib.zstdDecompressSync } } : {}),
};

/** The decoder of a content encoding: `identity` when there is none, null when the gateway cannot decode it. */
function decoderOf(encoding) {
  const name = (encoding ?? "").trim().toLowerCase();
  if (!name || name === "identity") return "identity";
  return DECODERS[name] ?? null;
}

/**
 * A reader of the usage in a stream that goes on untouched: fed the raw bytes as they pass, it decodes them, reads
 * the events, and calls `found` with the usage of each event that carries one, its own (`usage`) or its response's
 * (`response.usage`, as OpenAI's Responses stream sends it in its last event).
 * @param {"identity" | { stream: () => import("node:stream").Transform }} decoder
 * @param {(usage: object) => void} found
 * @returns {{ push: (chunk: Buffer) => void, end: () => Promise<void> }}
 */
function usageTap(decoder, found) {
  const reader = createEventReader();
  const read = (items) => {
    for (const item of items) {
      if (item.type !== "event") continue;
      let payload;
      try {
        payload = JSON.parse(item.data);
      } catch {
        continue;
      }
      const usage = payload?.usage ?? payload?.response?.usage;
      if (usage && typeof usage === "object") found(usage);
    }
  };
  if (decoder === "identity") return { push: (chunk) => read(reader.push(chunk)), end: async () => read(reader.end()) };
  const decoding = decoder.stream();
  decoding.on("data", (piece) => read(reader.push(piece)));
  // A stream the gateway cannot decode is still passed on; only its usage goes unread.
  decoding.on("error", () => {});
  return {
    push: (chunk) => decoding.write(chunk),
    end: async () => {
      decoding.end();
      await finished(decoding).catch(() => {});
      read(reader.end());
    },
  };
}

/** Whether a request carries a body. */
function hasBody(request) {
  if (request.method === "GET" || request.method === "HEAD") return false;
  const length = request.headers["content-length"];
  return length !== undefined ? length !== "0" : request.headers["transfer-encoding"] !== undefined;
}

/** A request's body read whole; rejects when `signal` aborts first. */
function readWhole(request, signal) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const onAbort = () => reject(new Error("The exchange ended while its request was being read."));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("error", reject);
    request.on("end", () => {
      signal.removeEventListener("abort", onAbort);
      resolve(Buffer.concat(chunks));
    });
  });
}

/**
 * Starts one exchange. The returned `done` resolves with its summary once the runtime's response is finished or
 * gone; it never rejects. `close` ends the exchange early, as when its node closes.
 * @param {object} options
 * @param {import("node:http").IncomingMessage} options.request
 * @param {import("node:http").ServerResponse} options.response
 * @param {{name: string, routes?: Map<string, Route>, transforms: Transform[], firstByteTimeoutMs: number | null, idleTimeoutMs: number | null}} options.node
 * @param {Route} options.route
 * @param {{rest: string, query: string}} options.target  the path below the route, and the query
 * @param {{http: import("node:http").Agent, https: import("node:https").Agent}} options.agents
 * @param {(level: string, message: string, detail?: unknown) => void} options.log
 * @returns {{done: Promise<Summary>, close: () => void}}
 */
export function openExchange({ request, response, node, route, target, agents, log }) {
  const started = performance.now();
  const path = `/${target.rest}`;
  const controller = new AbortController();
  /** Why the exchange ended early: "client", "first-byte", "idle", or "closed". */
  let ending = null;
  let timer = null;
  let headSent = false;
  let streaming = false;
  let parsing = false;
  let upstreamRequest = null;
  let upstreamResponse = null;

  const stop = (why) => {
    if (ending) return;
    ending = why;
    clearTimeout(timer);
    controller.abort(new Error(`The exchange ended early: ${why}.`));
    upstreamRequest?.destroy();
    upstreamResponse?.destroy();
  };
  const arm = (ms, why) => {
    clearTimeout(timer);
    timer = ms == null ? null : setTimeout(() => stop(why), ms);
  };
  const checkEnding = () => {
    if (ending) throw new Error(`The exchange ended early: ${ending}.`);
  };

  request.on("error", () => {});
  response.on("error", () => {});
  response.on("close", () => {
    if (!response.writableFinished) stop("client");
  });

  const labels = readLabels(request.headers);
  /** @type {import("./types.mjs").TransformContext} */
  const context = {
    node: node.name, route: route.id, api: route.api, path, method: request.method ?? "GET", model: modelFromPath(path),
    session: labels.session, turn: labels.turn, step: labels.step, purpose: labels.purpose, fields: labels.fields, signal: controller.signal,
    note: (text) => {
      if (typeof text === "string" && text && !summary.notes.includes(text)) summary.notes.push(text);
    },
  };
  // The node's provider keys, for a transform that keeps them out of what a model reads (secret-redaction). Not
  // enumerable, so a transform that copies or logs its context does not carry them.
  Object.defineProperty(context, "keys", { value: Object.freeze([...(node.routes?.values() ?? [])].map((each) => each.apiKey).filter(Boolean)), enumerable: false });
  /** @type {Summary} */
  const summary = {
    node: node.name, route: route.id, path, model: null, session: labels.session, turn: labels.turn, step: labels.step, purpose: labels.purpose, fields: labels.fields,
    status: 0, ms: 0, stream: false, aborted: false, timeout: null, closed: false, usage: null, malformedLabels: labels.malformed, transformErrors: [], notes: [],
  };
  const onError = (id, phase, error) => {
    const message = error instanceof Error ? error.message : String(error);
    summary.transformErrors.push({ transform: id, phase, message });
    log("warn", `The gateway transform "${id}" threw during ${phase}; this exchange goes on without it.`, { node: node.name, route: route.id, error });
  };

  function writeHead(status, headers) {
    response.writeHead(status, headers);
    headSent = true;
  }

  async function write(data) {
    checkEnding();
    if (!response.write(data)) await once(response, "drain", { signal: controller.signal });
  }

  /** Ends the runtime's response with an error: a whole response, a last SSE line, or a broken connection. */
  function endWith(error) {
    if (response.destroyed || response.writableEnded) return;
    if (!headSent) {
      writeHead(error.status, { "content-type": "application/json" });
      response.end(JSON.stringify(error.body));
    } else if (streaming) {
      // A stream the gateway did not parse may have stopped inside an event: blank lines end that event first.
      response.end(`${parsing ? "" : "\n\n"}${formatData(error.body)}`);
    } else {
      response.destroy();
    }
  }

  /** Sends the request to the provider; resolves with its answer's head. */
  function send(url, headers, body) {
    return new Promise((resolve, reject) => {
      const secure = url.protocol === "https:";
      const outgoing = (secure ? https : http).request(url, { method: request.method, headers, agent: secure ? agents.https : agents.http });
      upstreamRequest = outgoing;
      outgoing.on("response", resolve);
      outgoing.on("error", reject);
      outgoing.on("close", () => reject(new Error("The provider's connection closed before it answered.")));
      if (ending) return outgoing.destroy();
      if (Buffer.isBuffer(body)) outgoing.end(body);
      else if (body) {
        body.pipe(outgoing);
        outgoing.on("error", () => body.unpipe(outgoing));
      } else outgoing.end();
    });
  }

  /** The answer's raw chunks, keeping the time-outs: the first chunk ends the first-byte wait, each one restarts the idle wait. */
  async function* rawChunks() {
    for await (const chunk of upstreamResponse) {
      clearTimeout(timer);
      yield chunk;
      arm(node.idleTimeoutMs, "idle");
    }
    clearTimeout(timer);
    checkEnding();
  }

  async function run() {
    let transforms;
    let body = null;
    if (hasBody(request) && isJSONType(request.headers["content-type"])) {
      const raw = await readWhole(request, controller.signal);
      let parsed;
      try {
        parsed = JSON.parse(raw.toString("utf8"));
      } catch {
        // A body that says it is JSON but is not goes to the provider as it is, and its answer says what is wrong.
      }
      const isObject = parsed !== null && typeof parsed === "object";
      if (isObject && typeof parsed.model === "string") context.model = parsed.model;
      transforms = createTransformRun(node.transforms, context, onError);
      body = isObject && transforms.has("request") ? Buffer.from(JSON.stringify(await transforms.request(parsed))) : raw;
    } else {
      transforms = createTransformRun(node.transforms, context, onError);
      body = hasBody(request) ? request : null;
    }
    summary.model = context.model;
    checkEnding();

    const url = new URL(upstreamURL(route.baseURL, target.rest, target.query));
    const outgoing = upstreamHeaders(request.headers, route);
    if (Buffer.isBuffer(body)) outgoing["content-length"] = String(body.length);
    else if (body && request.headers["content-length"] !== undefined) outgoing["content-length"] = request.headers["content-length"];
    arm(node.firstByteTimeoutMs, "first-byte");
    try {
      upstreamResponse = await send(url, outgoing, body);
    } catch (error) {
      checkEnding();
      return endWith(unreachable(url.origin, error.code ?? error.message));
    }
    checkEnding();

    const status = upstreamResponse.statusCode ?? 502;
    const incoming = upstreamResponse.headers;
    const ok = status >= 200 && status < 300;
    const decoder = decoderOf(incoming["content-encoding"]);
    streaming = isEventStream(incoming["content-type"]);
    summary.stream = streaming;
    parsing = streaming && ok && decoder !== null && parsesStream(route.api, path);

    if (!streaming && isJSONType(incoming["content-type"])) {
      const chunks = [];
      for await (const chunk of rawChunks()) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      let parsed = null;
      try {
        parsed = JSON.parse((decoder === "identity" ? bytes : decoder.whole(bytes)).toString("utf8"));
      } catch {
        // An answer the gateway cannot decode or parse goes back as it came.
      }
      let rewritten = null;
      if (parsed !== null && typeof parsed === "object") {
        summary.usage = parsed.usage ?? parsed.usageMetadata ?? null;
        if (ok && transforms.has("response")) rewritten = Buffer.from(JSON.stringify(await transforms.response(parsed)));
      }
      checkEnding();
      if (rewritten) {
        writeHead(status, { ...downstreamHeaders(incoming, { rewritten: true }), "content-length": String(rewritten.length) });
        return response.end(rewritten);
      }
      writeHead(status, downstreamHeaders(incoming, { rewritten: false }));
      return response.end(bytes);
    }

    if (parsing) {
      let source = rawChunks();
      if (decoder !== "identity") {
        const decoding = decoder.stream();
        pipeline(Readable.from(source), decoding, () => {});
        source = decoding;
      }
      const reader = createEventReader();
      const stream = transforms.stream();
      let done = false;
      const emit = async (item) => {
        if (item.type === "comment") return write(formatComment(item.text));
        if (done) return;
        if (item.data.trim() === "[DONE]") {
          done = true;
          return;
        }
        let payload;
        try {
          payload = JSON.parse(item.data);
        } catch {
          return write(formatEvent(item));
        }
        if (item.event !== null && item.event !== "message") return write(formatEvent(item));
        if (payload !== null && typeof payload === "object" && payload.usage) summary.usage = payload.usage;
        for (const out of await stream.chunk(payload)) await write(formatData(out));
      };
      const headers = downstreamHeaders(incoming, { rewritten: true });
      for await (const piece of source) {
        if (!headSent) writeHead(status, headers);
        for (const item of reader.push(piece)) await emit(item);
      }
      checkEnding();
      if (!headSent) writeHead(status, headers);
      for (const item of reader.end()) await emit(item);
      for (const out of await stream.end()) await write(formatData(out));
      await write(DONE);
      return response.end();
    }

    const passed = downstreamHeaders(incoming, { rewritten: false });
    const tap = streaming && ok && decoder !== null && readsStreamUsage(route.api, path) ? usageTap(decoder, (usage) => (summary.usage = usage)) : null;
    for await (const chunk of rawChunks()) {
      if (!headSent) writeHead(status, passed);
      await write(chunk);
      tap?.push(chunk);
    }
    await tap?.end();
    if (!headSent) writeHead(status, passed);
    response.end();
  }

  async function exchange() {
    try {
      await run();
    } catch (error) {
      if (ending === "first-byte") endWith(firstByteTimeout(node.firstByteTimeoutMs));
      else if (ending === "idle") endWith(idleTimeout(node.idleTimeoutMs));
      else if (ending === "closed") endWith(closed());
      else if (ending !== "client") {
        log("warn", "The provider's answer broke off before it ended.", { node: node.name, route: route.id, error });
        endWith(unreachable(new URL(route.baseURL).origin, error.code ?? error.message));
      }
    } finally {
      clearTimeout(timer);
      if (!response.writableEnded && !response.destroyed) response.destroy();
      try {
        await finished(response);
      } catch {
        // The runtime left before the response finished; the summary says so.
      }
      if (!ending && upstreamResponse && !upstreamResponse.complete) upstreamResponse.destroy();
      summary.status = headSent ? response.statusCode : 0;
      summary.ms = Math.round(performance.now() - started);
      summary.aborted = ending === "client";
      summary.timeout = ending === "first-byte" || ending === "idle" ? ending : null;
      summary.closed = ending === "closed";
    }
    return summary;
  }

  return { done: exchange(), close: () => stop("closed") };
}
