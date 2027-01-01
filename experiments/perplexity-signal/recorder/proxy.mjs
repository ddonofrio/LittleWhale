// The recording proxy: it stands between LittleWhale and LWIE, asks for the token records, writes both sides of every
// chat exchange to disk, and hands the client the reply it would have had without the experiment.

import { once } from "node:events";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ADDITIONS, addFields, seedOf } from "./request.mjs";
import { Exchange, RunFolder } from "./run-folder.mjs";
import { parsed } from "./sse.mjs";
import { ReplyStream, cleanBody } from "./strip.mjs";
import { baseOf, handedOn, send } from "./upstream.mjs";

const CONTROL = "/__recorder/run";
/** LWIE ends a larger limit at what is left of its context, so the proposed window means "no limit of its own". */
const MAX_TOKENS = 32_768;

async function bytesOf(message) {
  const chunks = [];
  for await (const chunk of message) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function sendJson(response, status, value) {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}
const refuse = (response, status, message) => sendJson(response, status, { error: { message, type: "recorder_error" } });

/** Writes to the client and waits while it is slow. A client that has left is written nothing. */
async function deliver(response, bytes) {
  if (response.destroyed || response.write(bytes)) return;
  await new Promise((resolve) => {
    const done = () => {
      response.off("drain", done).off("close", done);
      resolve();
    };
    response.on("drain", done).on("close", done);
  });
}

/** Adds `input_modalities: ["text"]` to the models of a list that declare no input kinds. Returns their IDs. */
function declareText(list) {
  const silent = (Array.isArray(list?.data) ? list.data : []).filter(
    (model) => model && !(model.input_modalities ?? model.architecture?.input_modalities ?? model.modalities?.input),
  );
  for (const model of silent) model.input_modalities = ["text"];
  return silent.map(({ id }) => id);
}

class Recorder {
  #upstream;
  #maxTokens;
  #without;
  #strict;
  /** @type {RunFolder | null} */
  #run = null;
  /** The requests that are not chat, by what they have in common, with a count. */
  #passed = new Map();

  constructor({ upstream, maxTokens = MAX_TOKENS, without = [], strict = false }) {
    const unknown = without.filter((name) => !ADDITIONS.includes(name));
    if (unknown.length) throw new Error(`Nothing is added under the name ${unknown.join(", ")}. The names are ${ADDITIONS.join(", ")}`);
    if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) throw new Error("Give the reply limit as a positive integer");
    this.#upstream = baseOf(upstream);
    this.#maxTokens = maxTokens;
    this.#without = without;
    this.#strict = strict === true;
  }

  async handle(request, response) {
    response.on("error", () => {});
    const { pathname } = new URL(request.url, "http://localhost");
    if (pathname === CONTROL) return this.#control(request, response);
    if (request.method === "POST" && pathname.endsWith("/chat/completions")) return this.#chat(request, response);
    return this.#pass(request, response, request.method === "GET" && pathname.endsWith("/models"));
  }

  /** GET tells the state, PUT opens a run, DELETE closes it. */
  async #control(request, response) {
    if (request.method === "GET") return this.#state(response);
    if (!["PUT", "DELETE"].includes(request.method)) return refuse(response, 405, "Use GET, PUT or DELETE");
    const wanted = request.method === "PUT" ? parsed((await bytesOf(request)).toString("utf8")) : null;
    if (request.method === "PUT") {
      const { folder, run, seed } = wanted ?? {};
      if (typeof folder !== "string" || !isAbsolute(folder) || ![run, seed].every((value) => Number.isSafeInteger(value) && value >= 0)) {
        return refuse(response, 400, "Give folder, an absolute path, and run and seed, integers of 0 or more");
      }
      if (RunFolder.taken(folder)) return refuse(response, 409, `${folder} already holds a recording`);
    }
    if (this.#run?.inFlight) return refuse(response, 409, `Run ${this.#run.run} still has ${this.#run.inFlight} exchange(s) in progress`);
    this.#run?.close();
    this.#run = wanted && new RunFolder(wanted, { upstream: this.#upstream, max_tokens: this.#maxTokens, without: this.#without, strict: this.#strict, passed: [...this.#passed.values()] });
    return this.#state(response);
  }

  #state(response) {
    sendJson(response, 200, { upstream: this.#upstream, max_tokens: this.#maxTokens, without: this.#without, strict: this.#strict, run: this.#run?.state ?? null });
  }

  async #chat(request, response) {
    const received = await bytesOf(request);
    const run = this.#run;
    if (!run) return refuse(response, 503, `No run is open, so this request would go unrecorded. Open one with PUT ${CONTROL}`);
    const n = run.next;
    const client = parsed(received.toString("utf8"));
    const { body, added, replaced } = addFields(client, { seed: seedOf(run.seed, n), maxTokens: this.#maxTokens, without: this.#without, strict: this.#strict });
    const bytes = Object.keys(added).length ? Buffer.from(JSON.stringify(body)) : received;
    const exchange = new Exchange(run, { n, path: request.url, bytes, body, added, replaced });
    run.inFlight += 1;
    let end;
    try {
      end = await this.#exchange(exchange, { request, response, bytes, keepLogprobs: client?.logprobs === true, dropUsage: "stream_options" in added });
      run.failedChecks += exchange.failed ? 1 : 0;
    } finally {
      run.inFlight -= 1;
    }
    // Only now, so that a client that has seen the reply's end finds the record complete.
    end();
  }

  /** Carries one exchange out and closes its record. Returns what ends the client's reply. */
  async #exchange(exchange, { request, response, bytes, keepLogprobs, dropUsage }) {
    const upstream = send(this.#upstream + request.url, { method: "POST", headers: handedOn(request.headers, ["host", "content-length", "expect"]), body: bytes });
    const stream = new ReplyStream({ keepLogprobs, dropUsage });
    let aborted = false;
    const leave = () => {
      if (stream.done) return;
      aborted = true;
      upstream.request.destroy();
    };
    if (response.destroyed) leave();
    response.on("close", leave);
    let error = null;
    let end = () => response.destroy();
    try {
      const reply = await upstream.response;
      exchange.open(reply.statusCode, reply.headers);
      const headers = handedOn(reply.headers, ["content-length"]);
      const whole = [];
      if (exchange.meta.stream) response.writeHead(reply.statusCode, headers).flushHeaders();
      for await (const chunk of reply) {
        exchange.write(chunk);
        if (!exchange.meta.stream) whole.push(chunk);
        else for (const piece of stream.push(chunk)) await deliver(response, piece);
      }
      if (exchange.meta.stream) {
        for (const piece of stream.end()) await deliver(response, piece);
        end = () => response.end();
      } else {
        const body = cleanBody(Buffer.concat(whole), { keepLogprobs });
        end = () => response.writeHead(reply.statusCode, { ...headers, "content-length": body.length }).end(body);
      }
    } catch (failure) {
      if (!aborted) {
        error = `${failure.code ?? failure.name}: ${failure.message}`;
        if (exchange.meta.status === null) end = () => refuse(response, 502, `The upstream did not answer: ${error}`);
      }
    }
    response.off("close", leave);
    exchange.close({ aborted, error });
    return end;
  }

  /** Any other request: handed on as it is and only counted. */
  async #pass(request, response, isModelList) {
    const about = { method: request.method, path: request.url, status: null };
    try {
      const upstream = send(this.#upstream + request.url, { method: request.method, headers: handedOn(request.headers, ["host", "content-length", "expect"]), body: await bytesOf(request) });
      response.on("close", () => upstream.request.destroy());
      const reply = await upstream.response;
      about.status = reply.statusCode;
      if (isModelList && !this.#without.includes("input_modalities")) {
        let body = await bytesOf(reply);
        const list = parsed(body.toString("utf8"));
        const ids = declareText(list);
        if (ids.length) {
          about.input_modalities_added_to = ids;
          body = Buffer.from(JSON.stringify(list));
        }
        this.#count(about);
        response.writeHead(reply.statusCode, { ...handedOn(reply.headers), "content-length": body.length }).end(body);
        return;
      }
      this.#count(about);
      response.writeHead(reply.statusCode, handedOn(reply.headers));
      for await (const chunk of reply) await deliver(response, chunk);
      response.end();
    } catch (failure) {
      if (about.status === null) this.#count(about);
      if (response.headersSent) response.destroy();
      else refuse(response, 502, `The upstream did not answer: ${failure.message}`);
    }
  }

  #count(about) {
    const key = JSON.stringify(about);
    this.#passed.set(key, { ...about, count: (this.#passed.get(key)?.count ?? 0) + 1, last_at: new Date().toISOString() });
    this.#run?.describe({ passed: [...this.#passed.values()] });
  }

  /** Closes the open run, when the proxy stops. */
  close() {
    this.#run?.close();
    this.#run = null;
  }
}

/**
 * Starts the proxy.
 * @param {{upstream: string, port?: number, host?: string, maxTokens?: number, without?: string[], strict?: boolean}} options
 * @returns {Promise<{url: string, close(): Promise<void>}>} `close` ends the exchanges in progress as aborted
 */
export async function startRecorder({ port = 0, host = "127.0.0.1", ...options }) {
  const recorder = new Recorder(options);
  const working = new Set();
  const server = createServer((request, response) => {
    const work = recorder.handle(request, response).catch((failure) => {
      // A client that left while it was still sending has no exchange; anything else, such as a full disk, is told.
      if (!request.complete) return;
      console.error(failure);
      response.destroy();
    });
    working.add(work);
    work.finally(() => working.delete(work));
  });
  server.listen(port, host);
  await once(server, "listening");
  return {
    url: `http://${host}:${server.address().port}`,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await Promise.all(working);
      await closed;
      recorder.close();
    },
  };
}

const USAGE = `node proxy.mjs --upstream <URL> [--port <n>] [--max-tokens <n>] [--strict] [--without <name>]...
names for --without: ${ADDITIONS.join(", ")}`;

async function main() {
  const { values } = parseArgs({
    options: { upstream: { type: "string" }, port: { type: "string", default: "8090" }, "max-tokens": { type: "string", default: String(MAX_TOKENS) }, without: { type: "string", multiple: true, default: [] }, strict: { type: "boolean", default: false } },
  });
  if (!values.upstream) throw new Error("Give the address of the server with --upstream");
  const recorder = await startRecorder({ upstream: values.upstream, port: Number(values.port), maxTokens: Number(values["max-tokens"]), without: values.without, strict: values.strict });
  console.log(`Recording proxy at ${recorder.url}, in front of ${values.upstream}`);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => recorder.close().then(() => process.exit(0)));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((failure) => {
    console.error(`${failure.message}\n${USAGE}`);
    process.exit(1);
  });
}
