// A batch: the runs of Mini Coder, one after another, each recorded in its own folder, and the replay of what they
// recorded. A run that fails is written down and the next one starts; everything started here is stopped here.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startRecorder } from "../recorder/proxy.mjs";
import { replayRun } from "../recorder/replay.mjs";
import { readJson, requestFolder, writeJson } from "../recorder/run-folder.mjs";
import { nameAgents } from "./agents.mjs";
import { LittleWhale } from "./littlewhale.mjs";
import { Lwie, modelsAt } from "./lwie.mjs";
import { versionsOf } from "./versions.mjs";

const PROBE = {
  stream: true, max_tokens: 1024,
  messages: [{ role: "system", content: "You answer in one short sentence." }, { role: "user", content: "Say hello." }],
  tools: [{ type: "function", function: { name: "write", description: "Writes a file.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } }],
};

const runFolders = (folder) => readdirSync(folder).filter((name) => /^run-\d+$/.test(name)).sort((a, b) => a.slice(4) - b.slice(4)).map((name) => join(folder, name));
const minutes = (from) => `${((Date.now() - from) / 60_000).toFixed(1)} min`;
const round = (value) => Math.round(value * 1000) / 1000;

/** Opens and closes runs over the proxy's own address, as any client of it would. */
async function control(recorder, method, body) {
  const reply = await fetch(`${recorder.url}/__recorder/run`, { method, body: body && JSON.stringify(body) });
  const answer = await reply.json();
  if (!reply.ok) throw new Error(`The recording proxy answered ${reply.status}: ${answer.error.message}`);
  return answer.run;
}

export class Batch {
  /** @param {object} settings  launch.mjs's @param {{signal: AbortSignal, say?: (line: string) => void}} options */
  constructor(settings, { signal, say = console.log }) {
    this.settings = settings;
    this.folder = settings.batch;
    this.signal = signal;
    mkdirSync(this.folder, { recursive: true });
    this.log = (line) => {
      say(line);
      writeFileSync(join(this.folder, "launcher.log"), `${new Date().toISOString()} ${line}\n`, { flag: "a" });
    };
    this.lwie = new Lwie(settings, this);
  }

  /** Waits, unless the launcher was told to stop: then it throws. */
  sleep = (ms) =>
    new Promise((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer);
        reject(new Error("Interrupted"));
      };
      const timer = setTimeout(() => {
        this.signal.removeEventListener("abort", stop);
        resolve();
      }, ms);
      if (this.signal.aborted) stop();
      else this.signal.addEventListener("abort", stop, { once: true });
    });

  /** The numbers of the runs of this command: `--runs` of them, from `--first-run`. A run's number is its seed. */
  #numbers() {
    return Array.from({ length: this.settings.runs }, (_, i) => this.settings.firstRun + i);
  }

  /** The numbers of the runs still to do. A run is done when its `run.json` is there. */
  #pending() {
    const numbers = this.#numbers();
    const folder = (n) => join(this.folder, `run-${n}`);
    const broken = numbers.filter((n) => existsSync(folder(n)) && !existsSync(join(folder(n), "run.json")));
    if (broken.length) throw new Error(`${broken.map(folder).join(", ")}: a run that was cut off without its run.json. Move it out of the batch and give the command again`);
    return numbers.filter((n) => !existsSync(join(folder(n), "run.json")));
  }

  /** Records the runs. Returns whether every one of them ended with an answer. */
  async record() {
    const pending = this.#pending();
    const manifestPath = join(this.folder, "manifest.json");
    const earlier = existsSync(manifestPath) ? readJson(manifestPath) : null;
    const { batch, runs, firstRun, probeOnly, replay, lastOnly, ...fixed } = this.settings;
    const { prompt, ...task } = this.settings.task;
    fixed.task = prompt;
    if (this.settings.dry) fixed.lwie = "the dry model";
    const { programs, computer } = await versionsOf(this.settings);
    if (earlier) {
      for (const [name, before, now] of [["settings", earlier.settings, fixed], ["programs", earlier.programs, programs]]) {
        if (JSON.stringify(before) !== JSON.stringify(JSON.parse(JSON.stringify(now)))) throw new Error(`This batch was begun with other ${name}: ${JSON.stringify(before)}, now ${JSON.stringify(now)}. Use a new folder`);
      }
    }
    let recorder;
    const manifest = earlier ?? { created_at: new Date().toISOString(), ended_at: null, command: null, programs, computer, task, settings: fixed, seeds: null, context: null, model: null, lwie: null, littlewhale: null, runs: [] };
    Object.assign(manifest, { command: process.argv, ended_at: null, seeds: this.#numbers() });
    const save = (more = {}) => writeJson(manifestPath, Object.assign(manifest, more));
    save();
    try {
      const model = await this.lwie.ready();
      save({ model, lwie: await this.lwie.info(), context: { asked: this.settings.context, given: model.context_length, set_by: "LWIE's load setting (-c); LittleWhale reads it from the model list" } });
      this.log(`LWIE serves ${model.id} with a context of ${model.context_length} tokens at ${this.settings.lwie}`);
      recorder = await startRecorder({ upstream: this.settings.lwie, port: this.settings.proxyPort, maxTokens: this.settings.maxTokens, without: this.settings.without, strict: this.settings.strict });
      this.log(`recording proxy at ${recorder.url}`);
      await this.#probe(recorder, model);
      if (probeOnly) return true;
      for (const n of pending) {
        await this.lwie.ready();
        await this.#run(recorder, model, n, (littlewhale) => save({ littlewhale }));
        save({ runs: runFolders(this.folder).filter((folder) => existsSync(join(folder, "run.json"))).map((folder) => readJson(join(folder, "run.json"))) });
        if (this.signal.aborted) break;
      }
      return this.#numbers().every((n) => manifest.runs.find(({ run }) => run === n)?.outcome === "answered");
    } finally {
      await recorder?.close();
      save({ ended_at: new Date().toISOString() });
    }
  }

  /** One short request through the proxy and its replay, so that what would spoil a run is known before it starts. */
  async #probe(recorder, model) {
    let folder = join(this.folder, "probe");
    for (let k = 2; existsSync(folder); k += 1) folder = join(this.folder, `probe-${k}`);
    const { thought, without, ignoreCheck, lwie } = this.settings;
    await control(recorder, "PUT", { folder, run: 0, seed: 0 });
    const started = Date.now();
    const reply = await fetch(`${recorder.url}/v1/chat/completions`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: model.id, ...PROBE }), signal: this.signal,
    });
    await reply.text();
    const wrote = (Date.now() - started) / 1000;
    await control(recorder, "DELETE");
    const own = join(folder, "requests", "0001");
    const meta = () => readJson(join(own, "meta.json"));
    if (meta().status !== 200 || meta().error) throw new Error(`The probe was refused: ${meta().error ?? `status ${meta().status}`}. See ${own}`);
    const again = Date.now();
    const { failed } = await replayRun({ folder, upstream: lwie, signal: this.signal });
    const read = (Date.now() - again) / 1000;
    const { checks, usage, sampling, added } = meta();
    const bad = Object.entries(checks).filter(([name, { ok }]) => !ignoreCheck.includes(name) && ok !== true && !(ok === null && without.length)).map(([name, check]) => `${name} ${JSON.stringify(check)}`);
    if (failed.length && !Object.keys(checks).includes("read_positions")) bad.push(`replay: ${failed[0].why}`);
    if (added.seed !== undefined && sampling && sampling.seed !== added.seed) bad.push(`seed: sent ${added.seed}, used ${sampling.seed}`);
    const text = this.#wire(own);
    if (thought === "template" && text.reasoning) bad.push("thought: LWIE gives it apart, so LittleWhale would take the whole answer for a thought. Use --thought apart");
    if (thought === "apart" && text.content.includes("</think>")) bad.push("thought: LWIE leaves it in the text, so LittleWhale would take it for the answer. Use --thought template");
    if (bad.length) throw new Error(`The probe found what would spoil the runs:\n${bad.map((line) => `  ${line}`).join("\n")}\nSee ${own}`);
    this.log(`probe ok: ${usage?.completion_tokens} tokens written in ${wrote.toFixed(1)} s, ${usage?.prompt_tokens} read again in ${read.toFixed(1)} s; thought ${text.reasoning ? "apart" : text.content.includes("</think>") ? "in the text, ended by </think>" : "not seen"}; sampling ${JSON.stringify(sampling)}`);
  }

  #wire(folder) {
    const deltas = readFileSync(join(folder, "response.sse"), "utf8").split("\n").filter((line) => line.startsWith("data: {")).map((line) => JSON.parse(line.slice(6)).choices?.[0]?.delta ?? {});
    return { reasoning: deltas.some((delta) => delta.reasoning_content), content: deltas.map((delta) => delta.content ?? "").join("") };
  }

  /** One run. Whatever happens, what was recorded is kept and `run.json` says how it ended. */
  async #run(recorder, model, n, describe) {
    const folder = join(this.folder, `run-${n}`);
    const home = join(this.folder, "home");
    if (existsSync(home)) renameSync(home, join(this.folder, `home-left-${Date.now()}`));
    mkdirSync(folder);
    const started = Date.now();
    const about = { run: n, seed: n, task: this.settings.task.code, expected_file: this.settings.task.file, started_at: new Date().toISOString(), ended_at: null, outcome: null, detail: null, stopped_by_launcher: false, littlewhale_run: null, problems: [] };
    this.log(`run ${n}: starting LittleWhale`);
    let littlewhale = null;
    let project = null;
    const attempt = async (what, work) => {
      try {
        await work();
      } catch (failure) {
        about.problems.push(`${what}: ${failure.message}`);
        this.log(`run ${n}: ${what}: ${failure.message}`);
      }
    };
    try {
      await control(recorder, "PUT", { folder, run: n, seed: n });
      littlewhale = await LittleWhale.start({ root: this.settings.littlewhale, home, log: join(folder, "littlewhale-server.log"), sleep: this.sleep });
      const ready = await littlewhale.setUp({ baseURL: `${recorder.url}/v1`, modelId: model.id, context: model.context_length, thought: this.settings.thought, strictTools: this.settings.strictTools });
      describe(ready.about);
      const run = await littlewhale.launch({ ...ready, task: this.settings.task.prompt });
      project = run.folder;
      about.littlewhale_run = run.id;
      this.log(`run ${n}: Mini Coder is at work; watch it at ${littlewhale.url}, without touching it`);
      Object.assign(about, await littlewhale.follow(run.id, this.#ender(recorder, n, started)));
      about.stopped_by_launcher = !["answered", "failed", "ended", "littlewhale-gone"].includes(about.outcome);
      if (about.outcome !== "littlewhale-gone") await attempt("stopping the run", () => littlewhale.api("POST", `/api/runs/${run.id}/stop`));
    } catch (failure) {
      Object.assign(about, this.signal.aborted ? { outcome: "interrupted", detail: null } : { outcome: "error", detail: failure.message });
    }
    await attempt("stopping LittleWhale", async () => littlewhale?.stop());
    await attempt("closing the recording", () => this.#close(recorder));
    await attempt("keeping LittleWhale's data", () => {
      if (project && existsSync(project)) renameSync(project, join(folder, "environment"));
      if (existsSync(home)) renameSync(home, join(folder, "littlewhale"));
    });
    let requests = [];
    await attempt("naming the agents", () => (requests = nameAgents(folder)));
    const metas = requests.map(({ n: number }) => readJson(join(requestFolder(folder, number), "meta.json")));
    const sum = (field) => requests.reduce((total, request) => total + (request[field] ?? 0), 0);
    Object.assign(about, {
      ended_at: new Date().toISOString(), requests: requests.length, prompt_tokens: sum("prompt_tokens"), completion_tokens: sum("completion_tokens"),
      aborted_requests: requests.filter(({ aborted }) => aborted).map((request) => request.n),
      refused_requests: requests.filter(({ status, aborted }) => status !== 200 && !aborted).map((request) => request.n),
      failed_checks: metas.flatMap(({ n: number, checks, parse_error }) => [...(parse_error ? [{ n: number, check: "parse_error" }] : []), ...Object.entries(checks).filter(([, { ok }]) => ok === false).map(([check]) => ({ n: number, check }))]),
      files: existsSync(join(folder, "environment")) ? readdirSync(join(folder, "environment"), { recursive: true }).filter((name) => !name.startsWith(".littlewhale") && statSync(join(folder, "environment", name), { throwIfNoEntry: false })?.isFile()) : [],
    });
    writeJson(join(folder, "run.json"), about);
    this.log(`run ${n}: ${about.outcome} after ${minutes(started)}: ${about.requests} requests, ${about.completion_tokens} tokens written, ${about.failed_checks.length} failed checks, files: ${about.files.join(", ") || "none"}${about.outcome === "answered" && !this.settings.dry ? "" : `; ${about.detail ?? ""}`}`);
  }

  /** What `follow` asks before each look at a run: why it must end now, or null. Also tells the progress. */
  #ender(recorder, n, started) {
    const silence = this.settings.lwieSilence * 1000;
    const cap = started + this.settings.minutes * 60_000;
    let heard = Date.now();
    let asked = 0;
    let told = Date.now();
    return async () => {
      if (this.signal.aborted) return { outcome: "interrupted", detail: null };
      if (Date.now() > cap) return { outcome: "time-cap", detail: `the cap of ${this.settings.minutes} minutes passed` };
      if (Date.now() - asked > silence / 6) {
        if ((await modelsAt(this.settings.lwie))?.length) heard = Date.now();
        else if (Date.now() - heard > silence) return { outcome: "lwie-gone", detail: `LWIE listed no model for ${this.settings.lwieSilence} seconds` };
        asked = Date.now();
      }
      if (Date.now() - told > 60_000) {
        const { requests, failed_checks } = await control(recorder, "GET");
        this.log(`run ${n}: ${minutes(started)}, ${requests} requests, ${failed_checks} with a failed check`);
        told = Date.now();
      }
      return null;
    };
  }

  /** Closes the run once its last exchange is over: LittleWhale is gone, so what is in progress ends as aborted. */
  async #close(recorder) {
    for (let i = 0; i < 300 && (await control(recorder, "GET"))?.in_flight; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    await control(recorder, "DELETE");
  }

  /**
   * Replays every run: first the last request of each conversation of every run, which hold most of what was read, then
   * the others, unless `lastOnly`. What was answered is never sent again. Returns whether nothing had a problem.
   */
  async replay() {
    const folders = runFolders(this.folder);
    if (!folders.length) throw new Error(`No run-N folder in ${this.folder}`);
    await this.lwie.ready();
    const failed = [];
    for (const lastOnly of this.settings.lastOnly ? [true] : [true, false]) {
      for (const folder of folders) {
        if (this.signal.aborted) return false;
        const started = Date.now();
        const result = await replayRun({ folder, upstream: this.settings.lwie, lastOnly, signal: this.signal, log: (line) => this.log(`replay of ${folder.slice(this.folder.length + 1)}: ${line}`) });
        failed.push(...result.failed.map((item) => ({ ...item, run: folder })));
        this.log(`replay of ${folder.slice(this.folder.length + 1)}, ${lastOnly ? "last requests" : "all requests"}: ${result.sent} sent, ${result.skipped} skipped, ${result.failed.length} with a problem, ${round((Date.now() - started) / 60_000)} min`);
      }
    }
    return failed.length === 0;
  }
}
