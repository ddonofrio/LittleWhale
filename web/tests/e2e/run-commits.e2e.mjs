// The commits a run's agent makes in a git checkout, on the real server, engine, and sandbox, against the engine's
// scripted model: they are the person's, by the git identity the server reads, with LittleWhale as the committer; and
// with no identity anywhere git refuses the commit and the run says what to set.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { call, say, startScriptedModel, systemText, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { NO_IDENTITY_NOTE } from "../../git-identity.mjs";
import { SERVER } from "./web-server.mjs";

const skip = process.platform !== "darwin" && "the OS sandbox is tested on macOS";
const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));

/** Poll until `check()` gives something. */
async function until(check, what, ms = 120_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

/** Run one agent that commits in a new repository, for a person whose git configuration is `config`. */
async function commitInRun(t, config) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "littlewhale-commits-")));
  const repository = join(root, "project");
  await mkdir(repository);
  await writeFile(join(root, "gitconfig"), config);
  const gitEnv = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))), GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args) => execFileSync("git", args, { cwd: repository, env: gitEnv, encoding: "utf8" });
  git("init", "-q");
  const model = await startScriptedModel({
    models: { lead: { contextWindow: 64_000, maxOutput: 4096, script: [call("bash", { description: "Commit", command: "echo fixed > fix.txt && git add fix.txt && git commit -q -m 'Fix it'" }), say("Committed.")] } },
    routes: [{ match: isTitle, respond: say("Committing") }],
  });
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const server = spawn(process.execPath, [SERVER], { env: { ...gitEnv, PORT: String(port), HOST: "127.0.0.1", LITTLEWHALE_HOME: join(root, "home") }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(async () => {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    if (server.exitCode === null && server.kill("SIGTERM")) await exited;
    await model.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("exit", () => reject(new Error("The server did not start.")));
  });
  const api = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const provider = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const agent = await api("POST", "/api/agents", { name: "Fixer", models: [{ providerId: provider.id, modelId: "lead" }], prompts: [{ text: "You fix." }], tools: ["vendor/deepseek-harness/shell/bash.json"] });
  const swarm = await api("POST", "/api/swarms", { name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true }] });
  const values = structuredClone((await api("GET", "/api/harness/options")).presets.find((preset) => preset.id === "littlewhale").values);
  values["permission-modes"].permissionMode = "full";
  const harness = await api("POST", "/api/harnesses", { name: "Doer", swarmIds: [swarm.id], options: values });
  const workflow = await api("POST", "/api/workflows", {
    name: "Chat",
    startId: "u",
    nodes: [{ id: "u", kind: "user", label: "User", x: 0, y: 0 }, { id: "h", kind: "harness", harnessId: harness.id, label: "Doer", x: 200, y: 0 }],
    edges: [{ from: "u", to: "h" }, { from: "h", to: "u" }],
  });
  const run = await api("POST", "/api/runs", { workflowId: workflow.id, name: "Chat", logGroup: { name: "Chat" }, environment: { name: "Project", folder: repository } });
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Fix it and commit." });
  const ended = await until(async () => {
    const current = (await api("GET", "/api/runs")).runs.find((item) => item.id === run.id);
    return current.turn === "u" && current.messages.at(-1).from === "h" ? current : null;
  }, "the answer");
  const requests = model.requestsFor("lead").filter((request) => !isTitle(request));
  return { git, said: JSON.stringify(ended), result: toolResults(requests[1])?.at(-1)?.text ?? ended.messages.at(-1).text };
}

test("an agent's commit in a run's git checkout is the person's, with LittleWhale as the committer", { skip }, async (t) => {
  const { git, said, result } = await commitInRun(t, "[user]\n\tname = Ada Person\n\temail = ada@example.com\n");
  assert.equal(git("log", "--format=%an <%ae> | %cn <%ce> | %B").trim(), "Ada Person <ada@example.com> | LittleWhale <agent@littlewhale.invalid> | Fix it", result);
  assert.ok(!said.includes("git does not know who you are"));
});

test("with no git identity anywhere, the commit is refused by git and the run says what to set", { skip }, async (t) => {
  const { git, said, result } = await commitInRun(t, "");
  assert.match(result, /Please tell me who you are/);
  assert.throws(() => git("log"), /does not have any commits yet/);
  assert.ok(said.includes(JSON.stringify(NO_IDENTITY_NOTE).slice(1, -1)));
});
