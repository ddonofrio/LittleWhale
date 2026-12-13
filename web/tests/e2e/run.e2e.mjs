// A run on the real server and engine, against the engine's scripted model: a workflow from the user to one harness
// is launched over HTTP; its agent writes a file in the run's environment, takes a steered message at its next step,
// asks to write outside the folder and does once the approval is answered, and answers; the node's trace holds the
// turn; and a restarted server continues the same conversation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { call, lastUserText, say, startScriptedModel, systemText } from "../../../engine/testing/scripted-model/index.mjs";
import { WIZARD } from "../../builtins.mjs";

const SERVER = fileURLToPath(new URL("../../server.mjs", import.meta.url));
const WRITE = "vendor/deepseek-harness/files/write.json";

/**
 * Whether a request titles the session (session-titles), which a preset may make beside the turn's. Such requests
 * are answered by a route, so the script holds only the conversation's answers whatever a preset asks besides.
 */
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

/**
 * Wait until `check()` gives something, polling every 50 ms, for at most `ms`: a runtime starts slowly when the
 * end-to-end tests run side by side. `more()` adds what explains a timeout, such as the server's errors.
 */
async function until(check, what, ms = 120_000, more = () => "") {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.\n${more()}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Every file under `folder` whose name is `name`. */
async function findFiles(folder, name) {
  const found = [];
  for (const dirent of await readdir(folder, { withFileTypes: true, recursive: true })) {
    if (dirent.isFile() && dirent.name === name) found.push(join(dirent.parentPath, dirent.name));
  }
  return found;
}

test("a run's harness works on the engine: files, answer, steering, approval, trace, and a restart", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-e2e-"));
  const away = await realpath(await mkdtemp(join(tmpdir(), "littlewhale-away-")));
  t.after(() => Promise.all([rm(home, { recursive: true, force: true, maxRetries: 5 }), rm(away, { recursive: true, force: true })]));

  let release;
  const steered = new Promise((resolve) => (release = resolve));
  const model = await startScriptedModel({
    models: {
      lead: {
        contextWindow: 32_000,
        maxOutput: 4096,
        script: [
          call("write", { file_path: "a.txt", content: "hello" }, { until: () => steered }),
          call("write", { file_path: join(away, "b.txt"), content: "allowed" }),
          say("All done."),
          say("Still here."),
        ],
      },
    },
    routes: [{ match: isTitle, respond: say("Writing files") }],
  });
  /** The model's requests of the conversation, without those a preset makes besides it. */
  const turns = () => model.requestsFor("lead").filter((request) => !isTitle(request));
  t.after(() => model.close());

  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const base = `http://127.0.0.1:${port}`;
  const api = async (method, path, body) => {
    const response = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  let stop = await startServer(home, port);
  t.after(() => stop());

  // A provider on the scripted model, an agent that writes, a harness asking before a call leaves its folder.
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const agent = await api("POST", "/api/agents", { name: "Writer", models: [{ providerId: provider.id, modelId: "lead" }], prompts: [{ text: "You write files." }], tools: [WRITE] });
  const swarm = await api("POST", "/api/swarms", { name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true }] });
  const kilo = (await api("GET", "/api/harness/options")).presets.find((preset) => preset.id === "kilo").values;
  const harness = await api("POST", "/api/harnesses", { name: "Doer", swarmIds: [swarm.id], options: kilo });
  const workflow = await api("POST", "/api/workflows", {
    name: "Chat",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: harness.id, label: "Doer", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "u" },
    ],
  });
  const run = await api("POST", "/api/runs", { workflowId: workflow.id, name: "Chat", logGroup: { name: "Chat" }, environment: { name: "Chat" } });
  const readRun = async () => (await api("GET", "/api/runs")).runs.find((item) => item.id === run.id);

  await api("POST", `/api/runs/${run.id}/messages`, { text: "Write a.txt." });
  // A harness that cannot start answers with why, in red: the test says so at once instead of waiting.
  await until(async () => {
    if (turns().length === 1) return true;
    const last = (await readRun()).messages.at(-1);
    if (last.error) throw new Error(`The harness could not start: ${last.text}`);
    return false;
  }, "the first model request", undefined, () => stop.errors());

  // A message written while the harness works waits in the queue; steered, it reaches the agent's next step.
  const queued = await api("POST", `/api/runs/${run.id}/messages`, { text: "Mention the color blue." });
  await api("POST", `/api/runs/${run.id}/queue/${queued.queue[0].id}/steer`);
  release();

  // The write outside the folder waits for an approval, which the API lists and answers.
  const [approval] = await until(async () => {
    const open = (await api("GET", `/api/runs/${run.id}/interactions`)).interactions;
    return open.length ? open : null;
  }, "the approval");
  // The preset decides what an approval offers; allowing once and rejecting are always among it.
  assert.deepEqual([approval.kind, approval.tool, approval.agentName], ["approval", "write", "Writer"]);
  assert.ok(approval.choices.includes("once") && approval.choices.at(-1) === "reject", `offered ${approval.choices}`);
  await api("POST", `/api/runs/${run.id}/interactions/${approval.id}`, { choice: "once" });

  const answered = await until(async () => {
    const current = await readRun();
    return current.turn === "u" && current.messages.at(-1).from === "h" ? current : null;
  }, "the answer");
  assert.equal(answered.messages.at(-1).text, "All done.");
  assert.equal(answered.interactions[0].outcome, "allowed");
  const environment = (await api("GET", "/api/environments")).environments.find((item) => item.id === run.environmentId);
  assert.equal(await readFile(join(environment.folder, "a.txt"), "utf8"), "hello");
  assert.equal(await readFile(join(away, "b.txt"), "utf8"), "allowed");
  const [, second] = turns();
  assert.ok(JSON.stringify(second.body.messages).includes("Mention the color blue."), "the steered message reached the second step");

  // The node's trace holds the turn, and names the agent behind its session.
  const [trace] = await findFiles(join(home, "logs"), "h.trace.jsonl");
  const lines = (await readFile(trace, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  const types = lines.map((line) => line.type);
  for (const type of ["littlewhale/agent", "turn/start", "tool/call", "assistant/message", "turn/end"]) assert.ok(types.includes(type), `the trace has ${type}`);
  assert.equal(lines.find((line) => line.type === "littlewhale/agent").data.name, "Writer");

  // A restarted server continues the same conversation.
  await stop();
  stop = await startServer(home, port);
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Are you there?" });
  const again = await until(async () => {
    const current = await readRun();
    return current.turn === "u" && current.messages.at(-1).text === "Still here." ? current : null;
  }, "the answer after the restart");
  assert.equal(again.sessions.h, answered.sessions.h);
  const fourth = turns()[3];
  // A preset may add its own context around a message (Kilo's environment details): the message is there.
  assert.ok(lastUserText(fourth).includes("Are you there?"), "the message after the restart reached the model");
  assert.ok(JSON.stringify(fourth.body.messages).includes("Write a.txt."), "the conversation before the restart is still there");
  model.assertDone();
});

test("a workflow whose agent has no model is refused without one, launched with one, and answers", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-e2e-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const model = await startScriptedModel({
    models: { chosen: { contextWindow: 32_000, maxOutput: 4096, script: [say("Hello from the workflow's model.")] } },
    routes: [{ match: isTitle, respond: say("Greeting") }],
  });
  t.after(() => model.close());
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const base = `http://127.0.0.1:${port}`;
  const send = async (method, path, body) => {
    const response = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: await response.json() };
  };
  const api = async (method, path, body) => {
    const answer = await send(method, path, body);
    assert.ok(answer.status < 300, `${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
    return answer.body;
  };
  const stop = await startServer(home, port);
  t.after(() => stop());

  // An agent with no model of its own, as a predefined one comes.
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const agent = await api("POST", "/api/agents", { name: "Greeter", prompts: [{ text: "You greet." }] });
  const swarm = await api("POST", "/api/swarms", { name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true }] });
  const harness = await api("POST", "/api/harnesses", { name: "Greeting", swarmIds: [swarm.id] });
  const workflow = await api("POST", "/api/workflows", {
    name: "Greet",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: harness.id, label: "Greeting", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "u" },
    ],
  });
  const launch = { workflowId: workflow.id, name: "Greet", logGroup: { name: "Greet" }, environment: { name: "Greet" } };
  const refused = await send("POST", "/api/runs", launch);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.needsModel, true);
  assert.deepEqual(refused.body.agents, ["Greeter"]);

  const chosen = { providerId: provider.id, modelId: "chosen", name: "Chosen", vendor: "Other", providerName: "Scripted", effort: null };
  const run = await api("POST", "/api/runs", { ...launch, model: chosen });
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Hi." });
  const answered = await until(async () => {
    const current = (await api("GET", "/api/runs")).runs.find((item) => item.id === run.id);
    const last = current.messages.at(-1);
    if (last.from === "h" && last.error) throw new Error(`The harness could not start: ${last.text}`);
    return current.turn === "u" && last.from === "h" ? current : null;
  }, "the answer", undefined, () => stop.errors());
  assert.equal(answered.messages.at(-1).text, "Hello from the workflow's model.");
  assert.deepEqual((await api("GET", "/api/workflows")).workflows.find((item) => item.id === workflow.id).options.model.modelId, "chosen");
  await api("POST", `/api/runs/${run.id}/stop`);
  model.assertDone();
});

test("a wizard start keeps its model as the Workflow Wizard workflow's option, and the wizard answers on it", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-e2e-"));
  // The wizard works in a folder that holds LittleWhale's source; this one only looks like it.
  const source = await realpath(await mkdtemp(join(tmpdir(), "littlewhale-source-")));
  await mkdir(join(source, "web"));
  await writeFile(join(source, "AGENTS.md"), "# AGENTS.md\n");
  await writeFile(join(source, "web", "server.mjs"), "\n");
  t.after(() => Promise.all([rm(home, { recursive: true, force: true, maxRetries: 5 }), rm(source, { recursive: true, force: true, maxRetries: 5 })]));
  const model = await startScriptedModel({
    models: { wizardly: { contextWindow: 131_072, maxOutput: 4096, script: [say("What should the workflow do?")] } },
    routes: [
      { match: isTitle, respond: say("Wizard") },
      // The model check asks whether the model calls tools.
      { match: (request) => lastUserText(request) === "Call the ping tool.", respond: say("pong") },
    ],
  });
  t.after(() => model.close());
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const api = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.status < 300, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const stop = await startServer(home, port);
  t.after(() => stop());

  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const { run } = await api("POST", "/api/wizard", { providerId: provider.id, modelId: "wizardly", folder: source, goal: "Compare agents" });
  const kept = (await api("GET", "/api/workflows")).workflows.find((item) => item.id === WIZARD.workflowId).options.model;
  assert.deepEqual([kept.providerId, kept.modelId], [provider.id, "wizardly"]);
  assert.equal((await api("GET", "/api/wizard")).model.modelId, "wizardly");
  const answered = await until(async () => {
    const current = (await api("GET", "/api/runs")).runs.find((item) => item.id === run.id);
    const last = current.messages.at(-1);
    if (last.from === WIZARD.wizardNode && last.error) throw new Error(`The wizard could not start: ${last.text}`);
    return current.turn === "user" && last.from === WIZARD.wizardNode && !last.notice ? current : null;
  }, "the wizard's answer", undefined, () => stop.errors());
  assert.equal(answered.messages.at(-1).text, "What should the workflow do?");
  await api("POST", `/api/runs/${run.id}/stop`);
  model.assertDone();
});
