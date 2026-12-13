// A workflow that loops, on the real server and engine, against the engine's scripted model: one harness with an
// arrow to itself that starts a new conversation runs cycle after cycle, each on a new session that holds only the
// cycle's own conversation, its earlier traces set aside, until Stop ends it; and a harness whose model keeps failing
// pauses its run after three errors in a row instead of trying again at once, forever.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fail, hang, say, startScriptedModel, systemText } from "../../../engine/testing/scripted-model/index.mjs";

const SERVER = fileURLToPath(new URL("../../server.mjs", import.meta.url));

/** Whether a request titles the session (session-titles), which a preset may make beside the turn's. */
const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));

/** Start the server on `home` and `port`; resolves once it listens, with a function that stops it. */
async function startServer(home, port) {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", LITTLEWHALE_HOME: home },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", () => reject(new Error(`The server did not start.\n${errors}`)));
  });
  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await exited;
  };
  return Object.assign(stop, { errors: () => errors });
}

/** Wait until `check()` gives something, polling every 50 ms, for at most `ms`. */
async function until(check, what, ms = 120_000, more = () => "") {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.\n${more()}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A server on a scripted model, with a provider, a Kilo Code harness on `modelId`, and a helper for its API. */
async function setUp(t, models, modelId) {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-loop-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const model = await startScriptedModel({
    models,
    routes: [
      { match: isTitle, respond: say("Looping") },
      // A model that is down answers every request with an error, however often the runtime retries.
      { match: (request) => request.model === "broken", respond: fail(401, { code: "invalid_api_key", message: "No credit left.", type: "invalid_request_error" }) },
    ],
  });
  t.after(() => model.close());
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const base = `http://127.0.0.1:${port}`;
  const api = async (method, path, body) => {
    const response = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const stop = await startServer(home, port);
  t.after(() => stop());
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const agent = await api("POST", "/api/agents", { name: "Improver", models: [{ providerId: provider.id, modelId }], prompts: [{ text: "You improve things, one at a time." }], tools: [] });
  const swarm = await api("POST", "/api/swarms", { name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true }] });
  const kilo = (await api("GET", "/api/harness/options")).presets.find((preset) => preset.id === "kilo").values;
  const harness = await api("POST", "/api/harnesses", { name: "Improver", swarmIds: [swarm.id], options: kilo });
  const workflow = await api("POST", "/api/workflows", {
    name: "Loop",
    startId: "h",
    nodes: [{ id: "h", kind: "harness", harnessId: harness.id, label: "Improver", x: 0, y: 0 }],
    edges: [{ from: "h", to: "h", fresh: true }],
  });
  const run = await api("POST", "/api/runs", { workflowId: workflow.id, name: "Loop", logGroup: { name: "Loop" }, environment: { name: "Loop" } });
  const readRun = async () => (await api("GET", "/api/runs")).runs.find((item) => item.id === run.id);
  return { home, model, api, run, readRun, stop };
}

test("a harness with a fresh arrow to itself runs cycle after cycle, each in a new conversation, until Stop", async (t) => {
  const gates = [];
  const gate = (n) => new Promise((resolve) => (gates[n] = resolve));
  const held = [gate(1), gate(2), gate(3)];
  const { home, model, api, run, readRun, stop } = await setUp(
    t,
    {
      lead: {
        contextWindow: 32_000,
        maxOutput: 4096,
        script: [say("Cycle 1 done.", { until: () => held[0] }), say("Cycle 2 done.", { until: () => held[1] }), say("Cycle 3 done.", { until: () => held[2] }), hang()],
      },
    },
    "lead",
  );
  const turns = () => model.requestsFor("lead").filter((request) => !isTitle(request));

  // Each cycle is one request on a session of its own; the session is saved before the cycle answers.
  const sessions = [];
  for (let cycle = 1; cycle <= 3; cycle++) {
    await until(async () => {
      if (turns().length >= cycle) return true;
      const last = (await readRun()).messages.at(-1);
      if (last?.error) throw new Error(`The harness could not work: ${last.text}`);
      return false;
    }, `the request of cycle ${cycle}`, undefined, () => stop.errors());
    sessions.push(await until(async () => (await readRun()).sessions.h ?? null, `the session of cycle ${cycle}`));
    gates[cycle]();
    await until(async () => (await readRun()).messages.some((message) => message.text === `Cycle ${cycle} done.`), `the answer of cycle ${cycle}`);
  }
  await until(() => turns().length === 4, "the request of cycle 4", undefined, () => stop.errors());
  const fourth = await until(async () => {
    const current = await readRun();
    return current.sessions.h !== sessions[2] ? current : null;
  }, "the session of cycle 4");
  sessions.push(fourth.sessions.h);
  assert.equal(new Set(sessions).size, 4, `every cycle has a session of its own: ${sessions}`);
  assert.deepEqual([fourth.status, fourth.waitingOn], ["running", ["h"]]);

  // Each cycle's request holds that cycle's conversation only: it opens with the previous answer, and holds no turn
  // before it (a preset adds its own reminders as user messages, after the first).
  const textOf = (message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join(""));
  turns().forEach((request, index) => {
    const said = request.body.messages.filter((message) => message.role !== "system");
    assert.ok(!said.some((message) => message.role === "assistant" || message.role === "tool"), `cycle ${index + 1} holds no earlier turn`);
    assert.ok(textOf(said[0]).startsWith(index ? `Cycle ${index} done.` : "Begin the work"), `cycle ${index + 1} opens with what it works on`);
    for (let earlier = 1; earlier < index; earlier++) assert.ok(!JSON.stringify(said).includes(`Cycle ${earlier} done.`), `cycle ${index + 1} does not hold cycle ${earlier}`);
  });

  // The traces of the earlier conversations are set aside; the node's trace holds the current one.
  const folder = join(home, "logs", "Loop", run.id);
  assert.deepEqual((await readdir(join(folder, "conversations", "h"))).sort(), ["1.trace.jsonl", "2.trace.jsonl", "3.trace.jsonl"]);
  const setAside = await readFile(join(folder, "conversations", "h", "2.trace.jsonl"), "utf8");
  assert.ok(setAside.includes("Cycle 2 done."), "the second conversation's trace was set aside");
  const current = await readFile(join(folder, "h.trace.jsonl"), "utf8").catch(() => "");
  assert.ok(!current.includes("Cycle 2 done."), "the node's trace holds its current conversation only");

  // Stop ends the loop.
  await api("POST", `/api/runs/${run.id}/stop`);
  const stopped = await readRun();
  assert.deepEqual([stopped.status, stopped.waitingOn], ["stopped", []]);
  model.assertDone();
});

test("a harness whose model fails pauses its run after three errors in a row", async (t) => {
  const { api, run, readRun, stop } = await setUp(t, { broken: { contextWindow: 32_000, maxOutput: 4096, script: [] } }, "broken");
  const paused = await until(async () => {
    const current = await readRun();
    return current.status === "paused" ? current : null;
  }, "the pause", undefined, () => stop.errors());
  const answers = paused.messages.filter((message) => message.from === "h" && !message.notice);
  assert.equal(answers.length, 3);
  assert.ok(answers.every((message) => message.error), "each answer was an error");
  assert.equal(paused.messages.at(-1).text, "Paused: three answers in a row were errors. Resume the run to try again.");
  assert.deepEqual(paused.waitingOn, ["h"]);
  // It stays paused: no fourth try.
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal((await readRun()).messages.filter((message) => message.from === "h" && message.error).length, 3);
  await api("POST", `/api/runs/${run.id}/stop`);
});
