// The launcher with the real programs on each side of the proxy, as far as this can go without the model. Chain A:
// LittleWhale and its scripted model server, which shows what LittleWhale sends. Chain B: LittleWhale and LWIE's own
// daemon with its test module. Both need LittleWhale's setup and its Node; chain B also a checkout of LWIE built with
// `cargo build --workspace`, named by LWIE_CHECKOUT.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { raw, startScriptedModel } from "../../../engine/testing/scripted-model/index.mjs";
import { streamPayloads } from "../recorder/fake-upstream.mjs";
import { startRecorder } from "../recorder/proxy.mjs";
import { replayRun } from "../recorder/replay.mjs";
import { dryReply } from "./dry-model.mjs";
import { launch, settingsOf } from "./launch.mjs";
import { runShell, startProgram } from "./processes.mjs";

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
/** The checks of a run's requests; one cut off by the end of the run has nothing to check. */
const checksIn = (run) => readdirSync(join(run, "requests")).map((n) => json(join(run, "requests", n, "meta.json"))).filter(({ aborted }) => !aborted).map(({ checks }) => checks);
const sound = (checks) => Object.values(checks).every(({ ok }) => ok === true) && Object.keys(checks).length === 5;
/** What a test has to stop before its folders go. */
const stopping = [];
function folder(t) {
  // Short, because LWIE's control socket lies in it.
  const path = mkdtempSync(join(tmpdir(), "ps-"));
  t.after(async () => {
    for (const stop of stopping.splice(0)) await stop();
    rmSync(path, { recursive: true, force: true, maxRetries: 5 });
  });
  return path;
}

test("chain A: Mini Coder works through the proxy, and what LittleWhale sends is what the proxy counts on", { timeout: 180_000 }, async (t) => {
  let number = 0;
  const answer = (request) => raw(streamPayloads(request.body, dryReply(request.body, (number += 1))));
  const model = await startScriptedModel({ models: { "omnicoder-9b": { contextWindow: 32_768 } }, routes: [{ match: () => true, respond: answer }] });
  t.after(() => model.close());
  const batch = join(folder(t), "batch");
  const settings = settingsOf(["--batch", batch, "--runs", "1", "--minutes", "2", "--lwie", model.baseURL.replace(/\/v1$/, "")]);
  assert.equal(await launch(settings, { signal: new AbortController().signal, say: () => {} }), 0, readFileSync(join(batch, "launcher.log"), "utf8"));

  const run = join(batch, "run-1");
  assert.equal(json(join(run, "run.json")).outcome, "answered");
  assert.match(readFileSync(join(run, "environment", "pong.html"), "utf8"), /Pong/);
  assert.ok(existsSync(join(run, "littlewhale", "logs")) && existsSync(join(run, "littlewhale", "dsh", "sessions")));
  assert.ok(checksIn(run).every(sound));

  const requests = readdirSync(join(run, "requests")).map((n) => ({ ...json(join(run, "requests", n, "request.json")), added: json(join(run, "requests", n, "meta.json")).added }));
  const agents = readFileSync(join(run, "requests.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).agent);
  assert.deepEqual([...new Set(agents)], ["lead", "builder", "checker", "planner"]);
  const planner = ({ tools }) => tools.some((tool) => tool.function.name === "let_through");
  assert.ok(requests.some(planner), "the planner's requests pass here too");
  for (const { messages, tools, added, ...rest } of requests) {
    // The fields LittleWhale sends, with the proxy's added ones taken away: none of them needs another remedy.
    const own = Object.fromEntries(Object.entries(rest).filter(([name]) => !(name in added)));
    assert.deepEqual(own, { model: "omnicoder-9b", stream: true, stream_options: { include_usage: true }, store: false, ...(planner({ tools }) ? { tool_choice: "auto" } : {}) });
    assert.deepEqual(Object.keys(added), ["logprobs", "top_logprobs", "seed", "max_tokens", "lwie_details"]);
    // Every tool is declared strict, whoever makes the request: an agent's loop, or the planner beside it.
    for (const { function: declared } of tools) assert.equal(declared.strict, true, declared.name);
    assert.deepEqual(messages.map(({ role }) => role).filter((role) => role === "system" || role === "developer"), ["system"]);
    assert.equal(messages[0].role, "system");
    // The thought came as text, and went back as a thought: the harness knew that the template opens it.
    for (const { role, reasoning_content, content } of messages) if (role === "assistant") assert.ok(reasoning_content && !content?.includes("</think>"));
    assert.ok(!JSON.stringify(messages).includes("image_url"));
  }
});

test("chain A: with --strict-tools off no agent's tool is declared strict, nor the planner's", { timeout: 180_000 }, async (t) => {
  const batch = join(folder(t), "batch");
  const settings = settingsOf(["--dry", "--batch", batch, "--runs", "1", "--minutes", "2", "--no-replay", "--strict-tools", "off"]);
  assert.equal(await launch(settings, { signal: new AbortController().signal, say: () => {} }), 0, readFileSync(join(batch, "launcher.log"), "utf8"));
  assert.equal(json(join(batch, "manifest.json")).settings.strictTools, "off");
  const run = join(batch, "run-1");
  const agents = readFileSync(join(run, "requests.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).agent);
  assert.deepEqual([...new Set(agents)], ["lead", "builder", "checker", "planner"]);
  for (const n of readdirSync(join(run, "requests"))) {
    const { tools } = json(join(run, "requests", n, "request.json"));
    assert.ok(tools.length);
    for (const { function: declared } of tools) assert.ok(!("strict" in declared), declared.name);
  }
});

/** A home for LWIE's daemon with the test module's model, and the shell line that sets it. */
function lwieHome(t, checkout, port) {
  const home = folder(t);
  chmodSync(home, 0o700);
  for (const name of ["profiles", "models"]) mkdirSync(join(home, name));
  writeFileSync(join(home, "profiles", "first.json"), JSON.stringify({ ...json(join(checkout, "profiles", "omnicoder-9b.json")), id: "first", model: "test/first", header_sha256: "first", architecture: "fixture" }));
  writeFileSync(join(home, "models", "first.gguf"), "first");
  writeFileSync(join(home, "config.json"), JSON.stringify({ listen: `127.0.0.1:${port}`, embeddings: { enabled: false } }));
  const module = join(checkout, "target", "debug", `liblwie_test_fixture.${process.platform === "darwin" ? "dylib" : "so"}`);
  const env = `HOME=${home} LWIE_HOME=${home} LWIE_MODULE_PATH=${module} LWIE_PROFILE_DIR=${home}/profiles LWIE_MODEL_PATH=${home}/models`;
  return (args) => `${env} ${join(checkout, "target", "debug", "lwie")} ${args}`;
}

/** A port nothing listens on: LWIE's address is a setting of its home, so it has to be known before. */
const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const checkout = process.env.LWIE_CHECKOUT;
test("chain B: LWIE's daemon is started, serves Mini Coder through the proxy until the cap, and passes every check", { timeout: 180_000, skip: !checkout && "LWIE_CHECKOUT is not set" }, async (t) => {
  const port = await freePort();
  const lwie = lwieHome(t, checkout, port);
  const batch = join(folder(t), "batch");
  const settings = settingsOf([
    "--batch", batch, "--runs", "1", "--minutes", "0.2", "--lwie", `http://127.0.0.1:${port}`, "--thought", "apart",
    "--lwie-start", lwie("-m first -c 32768"), "--lwie-stop", lwie("stop"), "--lwie-info", lwie("export"),
  ]);
  assert.equal(await launch(settings, { signal: new AbortController().signal, say: () => {} }), 1);
  const run = json(join(batch, "run-1", "run.json"));
  assert.deepEqual([run.outcome, run.failed_checks, run.refused_requests, run.problems], ["time-cap", [], [], []]);
  const checks = checksIn(join(batch, "run-1"));
  assert.ok(checks.length > 5 && checks.every(sound), "the replay is done, and every check holds");
  await assert.rejects(fetch(`http://127.0.0.1:${port}/v1/models`), "LWIE was stopped");
});

test("chain B: thoughts, calls, cuts and whole replies of LWIE's daemon pass every check, and its errors are kept", { timeout: 60_000, skip: !checkout && "LWIE_CHECKOUT is not set" }, async (t) => {
  const port = await freePort();
  const lwie = lwieHome(t, checkout, port);
  const place = folder(t);
  const program = await startProgram("/bin/sh", ["-c", lwie("-m first -c 32768")], { log: join(place, "lwie.log") });
  // Before the hooks of `folder`, which take LWIE's home away: hooks run in the order they were given.
  stopping.push(async () => {
    await runShell(lwie("stop"));
    await program.stop();
  });
  const upstream = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100 && !(await fetch(`${upstream}/v1/models`).then((reply) => reply.json(), () => null))?.data.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  const recorder = await startRecorder({ upstream });
  t.after(() => recorder.close());
  const run = join(place, "run-1");
  await fetch(`${recorder.url}/__recorder/run`, { method: "PUT", body: JSON.stringify({ folder: run, run: 1, seed: 1 }) });
  const tools = [{ type: "function", function: { name: "write", parameters: { type: "object" } } }];
  const ask = async (content, more = {}) => {
    const reply = await fetch(`${recorder.url}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "first", stream: true, messages: [{ role: "user", content }], ...more }) });
    assert.doesNotMatch(await reply.text(), /lwie_/);
  };
  for (const more of [{}, { tools }, { stream: false }, { max_tokens: 2 }]) for (const content of ["hello", "think", "é€"]) await ask(content, more);
  const good = 12;
  for (const content of ["think fail", "refuse", "break"]) await ask(content);
  await fetch(`${recorder.url}/__recorder/run`, { method: "DELETE" });
  const { failed } = await replayRun({ folder: run, upstream });
  assert.deepEqual(failed.map(({ n }) => n), [13, 14, 15]);
  assert.ok(checksIn(run).slice(0, good).every(sound));
  const errors = [13, 14, 15].map((n) => json(join(run, "requests", `00${n}`, "meta.json")).error);
  assert.deepEqual(errors, ["The fixture failed", "The fixture refused", "The fixture broke"]);
});
