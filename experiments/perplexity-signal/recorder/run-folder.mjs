// The folder of one run, as the wire contract lays it out: the raw bytes of each exchange, what is derived from them,
// and the index. Writes are synchronous, so that what was received is on disk before anything reads it.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generatedLines, generationChecks, readReply } from "./parse.mjs";
import { describe } from "./request.mjs";

export const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
export const jsonLines = (items) => items.map((item) => `${JSON.stringify(item)}\n`).join("");

/** Replaces a file in one step, so that a reader never sees half of it. */
export function writeWhole(path, text) {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}
export const writeJson = (path, value) => writeWhole(path, `${JSON.stringify(value, null, 2)}\n`);

/** The folder of request `n`. */
export const requestFolder = (folder, n) => join(folder, "requests", String(n).padStart(4, "0"));
const isStream = (headers) => /text\/event-stream/i.test(headers["content-type"] ?? "");

/** The reply of one exchange, written into `folder` as it arrives. */
export class ReplyFile {
  name = null;
  stream = false;

  constructor(folder) {
    this.folder = folder;
  }

  open(headers) {
    this.stream = isStream(headers);
    this.name = this.stream ? "response.sse" : "response.json";
    writeFileSync(join(this.folder, this.name), "");
  }

  write(bytes) {
    appendFileSync(join(this.folder, this.name), bytes);
  }

  /** What the bytes on disk say, or null when no reply came. */
  read() {
    return this.name && readReply(readFileSync(join(this.folder, this.name)), { stream: this.stream });
  }
}

/** One chat request and its reply. */
export class Exchange {
  constructor(run, { n, path, bytes, body, added, replaced }) {
    this.run = run;
    this.folder = requestFolder(run.folder, n);
    this.asked = body?.logprobs === true;
    mkdirSync(this.folder);
    writeFileSync(join(this.folder, "request.json"), bytes);
    this.reply = new ReplyFile(this.folder);
    const { chain, ...about } = describe(body);
    this.meta = {
      n, run: run.run, run_seed: run.seed, path, started_at: new Date().toISOString(), first_byte_at: null, ended_at: null, status: null, stream: null,
      aborted: false, error: null, added, replaced, finish_reason: null, usage: null, sampling: null, response: null, checks: {},
    };
    this.entry = {
      n, at: this.meta.started_at, path, status: null, aborted: false, system_sha256: about.system_sha256, tools: about.tools, messages: about.messages,
      extends: run.extended(chain, n), seed: about.seed, prompt_tokens: null, completion_tokens: null, finish_reason: null,
    };
    this.#save();
  }

  /** The upstream answered: from now on every byte goes to `write`. */
  open(status, headers) {
    this.reply.open(headers);
    Object.assign(this.meta, { status, stream: this.reply.stream, response: this.reply.name });
  }

  write(bytes) {
    this.meta.first_byte_at ??= new Date().toISOString();
    this.reply.write(bytes);
  }

  /** The exchange is over. Derives what the bytes on disk say; a failure of that is noted and stops nothing. */
  close({ aborted, error }) {
    Object.assign(this.meta, { ended_at: new Date().toISOString(), aborted, error });
    try {
      const reply = this.reply.read();
      if (reply) {
        const { finish_reason, usage, sampling, unparsed } = reply;
        Object.assign(this.meta, { error: error ?? reply.error, finish_reason, usage, sampling, unparsed, checks: generationChecks(reply, { asked: this.asked }) });
        if (reply.records) writeWhole(join(this.folder, "generated.jsonl"), jsonLines(generatedLines(reply)));
      }
    } catch (failure) {
      this.meta.parse_error = failure.stack;
    }
    this.#save();
  }

  get failed() {
    return Boolean(this.meta.parse_error) || Object.values(this.meta.checks).some(({ ok }) => ok === false);
  }

  #save() {
    const { status, aborted, finish_reason, usage } = this.meta;
    Object.assign(this.entry, { status, aborted, finish_reason, prompt_tokens: usage?.prompt_tokens ?? null, completion_tokens: usage?.completion_tokens ?? null });
    writeJson(join(this.folder, "meta.json"), this.meta);
    this.run.index(this.entry);
  }
}

/** A run being recorded. */
export class RunFolder {
  #entries = new Map();
  /** The request each list of messages ended, by the last link of its chain. */
  #ends = new Map();
  #about;
  inFlight = 0;
  failedChecks = 0;

  /** Whether `folder` already holds a recording. */
  static taken(folder) {
    return existsSync(join(folder, "requests"));
  }

  constructor({ folder, run, seed }, about) {
    Object.assign(this, { folder, run, seed });
    this.#about = { run, seed, opened_at: new Date().toISOString(), closed_at: null, ...about };
    mkdirSync(join(folder, "requests"), { recursive: true });
    writeFileSync(join(folder, "requests.jsonl"), "");
    this.describe({});
  }

  /** Writes `recorder.json`: how this run was recorded. */
  describe(changes) {
    Object.assign(this.#about, changes);
    writeJson(join(this.folder, "recorder.json"), this.#about);
  }

  close() {
    this.describe({ closed_at: new Date().toISOString() });
  }

  get next() {
    return this.#entries.size + 1;
  }

  /** Writes the whole index again, in order of arrival. */
  index(entry) {
    this.#entries.set(entry.n, entry);
    writeWhole(join(this.folder, "requests.jsonl"), jsonLines([...this.#entries.values()]));
  }

  /** The latest earlier request whose messages are the longest beginning of these, or null. Remembers request `n`. */
  extended(chain, n) {
    const found = chain.findLast((link) => this.#ends.has(link));
    const earlier = this.#ends.get(found) ?? null;
    if (chain.length) this.#ends.set(chain.at(-1), n);
    return earlier;
  }

  get state() {
    const { folder, run, seed, inFlight: in_flight, failedChecks: failed_checks } = this;
    return { folder, run, seed, requests: this.#entries.size, in_flight, failed_checks, last_request_at: [...this.#entries.values()].at(-1)?.at ?? null };
  }
}
