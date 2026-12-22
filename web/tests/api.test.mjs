// The agents' description for tools and the swarms API, against a server with its own home folder.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createEngine } from "../../engine/index.mjs";
import { WIZARD } from "../builtins.mjs";

/** The predefined Product workflow, the Self-Improvement board's Product team, and its four agents. */
const PRODUCT = {
  workflowId: "1e0a0230-0000-4000-8000-000000000010",
  agentIds: ["1e0a0200-0000-4000-8000-000000000019", "1e0a0200-0000-4000-8000-000000000020", "1e0a0200-0000-4000-8000-000000000021", "1e0a0200-0000-4000-8000-000000000022"],
};

const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
let home;
let server;
/** A model entry as an agent keeps one, of a provider that does not need to exist to be kept. */
const QWEN = { providerId: "99999999-9999-4999-8999-999999999999", modelId: "qwen3", name: "Qwen3", vendor: "Qwen", providerName: "Local", effort: null };

/** Start a server on `folder` at `at`; resolves with the child process once it listens. */
async function startServer(folder, at) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: String(at), HOST: "127.0.0.1", LITTLEWHALE_HOME: folder },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", () => reject(new Error("The server did not start.")));
  });
  return child;
}

before(async () => {
  home = await mkdtemp(join(tmpdir(), "littlewhale-test-"));
  server = await startServer(home, port);
});

after(async () => {
  server.kill();
  await rm(home, { recursive: true, force: true });
});

/** A request to the server; lists leave out the predefined items, which `callRaw` keeps. */
async function call(method, path, body) {
  const answer = await callRaw(method, path, body);
  for (const key of ["agents", "swarms", "harnesses", "workflows"]) {
    if (Array.isArray(answer.body?.[key]) && path.startsWith(`/api/${key}`)) answer.body[key] = answer.body[key].filter((item) => !item.builtin);
  }
  return answer;
}

async function callRaw(method, path, body) {
  const response = await fetch(base + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, body: await response.json() };
}

test("a fresh home has Kanban after Runs", async () => {
  const fresh = await mkdtemp(join(tmpdir(), "littlewhale-test-"));
  const child = await startServer(fresh, port + 5);
  try {
    const { favorites } = await (await fetch(`http://127.0.0.1:${port + 5}/api/desktop`)).json();
    assert.equal(favorites[favorites.indexOf("runs") + 1], "kanban");
  } finally {
    child.kill();
    await rm(fresh, { recursive: true, force: true });
  }
});

test("desktop favorites keep their order and an empty list across independent layout edits", async () => {
  const icons = { "my-little-whale": { x: 30, y: 40 } };
  await writeFile(join(home, "desktop.json"), JSON.stringify({ icons }));
  const layout = () => call("GET", "/api/desktop").then((answer) => answer.body);
  const favorite = (method, id, body) => call(method, `/api/desktop/favorites/${id}`, body);
  const original = ["providers", "models", "prompts", "tools", "agents", "swarms", "harnesses", "workflows", "runs", "kanban", "logs"];
  assert.deepEqual(await layout(), { icons, favorites: original });

  await favorite("PUT", "schedules", { before: "models" });
  await favorite("PUT", "schedules", {});
  assert.deepEqual((await layout()).favorites.slice(0, 3), ["providers", "schedules", "models"]);
  await favorite("PUT", "schedules", { before: null });
  assert.deepEqual((await layout()).favorites, [...original, "schedules"]);
  assert.equal((await favorite("PUT", "workspace", {})).status, 400);
  assert.equal((await favorite("PUT", "providers", { before: "unknown" })).status, 400);

  await Promise.all([...original, "schedules"].map((id) => favorite("DELETE", id)));
  assert.deepEqual(await layout(), { icons, favorites: [] });
  await Promise.all([favorite("PUT", "models", {}), favorite("PUT", "schedules", {}), call("DELETE", "/api/desktop/icons")]);
  const saved = JSON.parse(await readFile(join(home, "desktop.json"), "utf8"));
  assert.deepEqual(saved.icons, {});
  assert.deepEqual(saved.favorites.toSorted(), ["models", "schedules"]);
});

test("an agent keeps its description for tools", async () => {
  const created = await call("POST", "/api/agents", { name: "Coder", description: "For people", toolDescription: "  Writes and fixes code.  " });
  assert.equal(created.status, 201);
  assert.equal(created.body.toolDescription, "Writes and fixes code.");
  const listed = await call("GET", "/api/agents");
  assert.equal(listed.body.agents[0].toolDescription, "Writes and fixes code.");
});

test("an agent keeps the agents it may launch, and a copy names itself where the original did", async () => {
  const [one, two] = [(await call("POST", "/api/agents", { name: "One" })).body, (await call("POST", "/api/agents", { name: "Two" })).body];
  const saved = await call("PUT", `/api/agents/${one.id}`, { ...one, launches: [one.id, two.id] });
  assert.deepEqual(saved.body.launches, [one.id, two.id]);
  const copy = (await call("POST", "/api/agents", { ...saved.body, name: "One copy", copyOf: one.id })).body;
  assert.deepEqual([copy.launches, copy.copyOf], [[copy.id, two.id], undefined]);
  assert.equal((await call("PUT", `/api/agents/${one.id}`, { ...saved.body, launches: null })).body.launches, undefined);
  assert.equal((await call("PUT", `/api/agents/${one.id}`, { ...one, launches: ["Two"] })).status, 400);
  for (const { id } of [one, two, copy]) await call("DELETE", `/api/agents/${id}`);
});

test("an agent keeps library prompts by path and section, each once", async () => {
  const path = "vendor/deepseek-harness/system-prompt/pair-of-coders-persona.md";
  const prompts = [{ path, section: "Lead (root agent)" }, { path, section: "Lead rules" }, { path, section: "Lead rules" }, { path }, { path: "bad", section: 7 }];
  assert.equal((await call("POST", "/api/agents", { name: "Bad section", prompts })).status, 400);
  const created = await call("POST", "/api/agents", { name: "Lead", prompts: prompts.slice(0, 4) });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.prompts, [{ path, section: "Lead (root agent)" }, { path, section: "Lead rules" }, { path }]);
  await call("DELETE", `/api/agents/${created.body.id}`);
});

test("predefined items show in LittleWhale's folder, then in each project's under Vendor", async () => {
  for (const kind of ["agents", "swarms", "harnesses", "workflows"]) {
    const items = (await callRaw("GET", `/api/${kind}`)).body[kind].filter((item) => item.builtin);
    assert.equal(items[0].folder[0], "LittleWhale", `${kind}: LittleWhale's own come first`);
    assert.deepEqual([...new Set(items.filter((item) => item.folder[0] === "LittleWhale").map((item) => item.folder[1]))], ["Kanban", "Mini Coder", "Self-Improvement", "Training", "Workflow Wizard"], `${kind}: one folder per group`);
    const projects = [...new Set(items.filter((item) => item.folder[0] === "Vendor").map((item) => item.folder[1]))];
    assert.deepEqual(projects, ["DeepSeek Harness", "Kilo", "Unsloth Studio"], `${kind}: one folder per project`);
  }
  const own = (await call("POST", "/api/agents", { name: "Mine" })).body;
  assert.equal(own.folder, undefined, "the user's own items have no folder");
  await call("DELETE", `/api/agents/${own.id}`);
});

test("an agent saved before the description for tools has an empty one", async () => {
  const old = { id: "99999999-9999-4999-8999-999999999999", name: "Old", description: "", models: [], prompts: [], tools: [] };
  const stored = JSON.parse(await readFile(join(home, "agents.json"), "utf8"));
  await writeFile(join(home, "agents.json"), JSON.stringify({ agents: [...stored.agents, old] }));
  const listed = await call("GET", "/api/agents");
  assert.equal(listed.body.agents.find((agent) => agent.id === old.id).toolDescription, "");
});

test("an agent saved with tools the library no longer keeps reads with the tools that do their job now", async () => {
  const old = {
    id: "88888888-8888-4888-8888-888888888888",
    name: "Kilo Coder",
    models: [],
    prompts: [],
    tools: ["vendor/kilo/files/read.json", "vendor/deepseek-harness/files/read.json", "vendor/kilo/other/notify-user.json", "vendor/kilo/agents/task.json"],
  };
  const stored = JSON.parse(await readFile(join(home, "agents.json"), "utf8"));
  await writeFile(join(home, "agents.json"), JSON.stringify({ agents: [...stored.agents, old] }));
  const read = (await call("GET", "/api/agents")).body.agents.find((agent) => agent.id === old.id);
  assert.deepEqual(read.tools, ["vendor/deepseek-harness/files/read.json", "littlewhale/agents/subagent.json"]);
  assert.deepEqual(read.toolChanges.map((change) => [change.id, change.decision]), [["read", "merged"], ["notify_user", "left-out"], ["task", "merged"]]);
  // Another agent's change keeps the note; saving the agent itself ends it.
  await call("POST", "/api/agents", { name: "Bystander" });
  assert.equal((await call("GET", "/api/agents")).body.agents.find((agent) => agent.id === old.id).toolChanges.length, 3);
  const saved = await call("PUT", `/api/agents/${old.id}`, read);
  assert.equal(saved.body.toolChanges, undefined);
  const again = (await call("GET", "/api/agents")).body.agents.find((agent) => agent.id === old.id);
  assert.deepEqual([again.tools, again.toolChanges], [read.tools, undefined]);
  // A new agent given an old path gets the kept tool, without a note.
  const created = await call("POST", "/api/agents", { name: "New", tools: ["vendor/unsloth-studio/shell/terminal.json"] });
  assert.deepEqual([created.body.tools, created.body.toolChanges], [["vendor/deepseek-harness/shell/bash.json"], undefined]);
  for (const id of [old.id, created.body.id]) await call("DELETE", `/api/agents/${id}`);
  const bystander = (await call("GET", "/api/agents")).body.agents.find((agent) => agent.name === "Bystander");
  await call("DELETE", `/api/agents/${bystander.id}`);
});

test("an agent saved with a tool's path from before the tool moved reads with the tool at its new path, without a note", async () => {
  const old = { id: "77777777-7777-4777-8777-777777777777", name: "Notebook Keeper", models: [], prompts: [], tools: ["vendor/kilo/code/notebook-read.json", "vendor/unsloth-studio/web/browser-tabs.json"] };
  const stored = JSON.parse(await readFile(join(home, "agents.json"), "utf8"));
  await writeFile(join(home, "agents.json"), JSON.stringify({ agents: [...stored.agents, old] }));
  const read = (await call("GET", "/api/agents")).body.agents.find((agent) => agent.id === old.id);
  assert.deepEqual([read.tools, read.toolChanges], [["littlewhale/code/notebook-read.json", "littlewhale/web/browser-tabs.json"], undefined]);
  assert.equal((await call("GET", "/api/tools?file=littlewhale/code/notebook-read.json")).body.id, "notebook_read");
  await call("DELETE", `/api/agents/${old.id}`);
});

test("the tool library says what this installation's engine runs", async () => {
  const folder = (await call("GET", "/api/tools?path=vendor/deepseek-harness/files")).body;
  assert.deepEqual(folder.entries.find((entry) => entry.id === "read").engine, { runnable: true, ready: true });
  const read = (await call("GET", "/api/tools?file=vendor/deepseek-harness/files/read.json")).body;
  assert.deepEqual(read.engine, { runnable: true, family: "Files", offered: "To an agent whose tools list it.", needs: [], ready: true, error: null });
  // Each tool of a folder is runnable exactly when one of the engine's families runs it, whichever tools those are.
  const engine = await createEngine({ home: await mkdtemp(join(tmpdir(), "littlewhale-engine-")) });
  const runs = new Set(engine.tools().flatMap((family) => family.tools.map((tool) => tool.id)));
  await engine.close();
  for (const path of ["vendor/unsloth-studio/code", "vendor/kilo/other", "littlewhale/agents"]) {
    for (const entry of (await call("GET", `/api/tools?path=${path}`)).body.entries.filter((item) => item.type !== "folder")) {
      assert.equal(entry.engine.runnable, runs.has(entry.id), `${path}: ${entry.id}`);
    }
  }
  assert.equal((await call("GET", "/api/tools?file=vendor/kilo/files/read.json")).status, 404);
});

test("a description for tools that is too long is rejected", async () => {
  assert.equal((await call("POST", "/api/agents", { name: "Long", toolDescription: "x".repeat(1001) })).status, 400);
  assert.equal((await call("POST", "/api/agents", { name: "Wrong", toolDescription: 5 })).status, 400);
});

test("swarms are added, listed, changed, reordered, and removed", async () => {
  const [coder] = (await call("GET", "/api/agents")).body.agents;
  assert.deepEqual((await call("GET", "/api/swarms")).body, { swarms: [] });

  const created = await call("POST", "/api/swarms", { name: "LittleWhale", agents: [{ agentId: coder.id }] });
  assert.equal(created.status, 201);
  assert.match(created.body.id, /^[a-f0-9-]{36}$/);
  assert.equal(created.body.agents[0].startOnLaunch, true);
  assert.deepEqual(created.body.subagents, { enabled: false, agentIds: [coder.id], parallel: 1, serial: 4, stopOthers: false });

  const second = (await call("POST", "/api/swarms", { name: "Second" })).body;
  const changed = await call("PUT", `/api/swarms/${created.body.id}`, { ...created.body, messaging: true, subagents: { enabled: true, parallel: 2 } });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.messaging, true);
  assert.equal(changed.body.subagents.parallel, 2);
  assert.equal(changed.body.id, created.body.id);

  const ordered = await call("PUT", "/api/swarms/order", { ids: [second.id, created.body.id] });
  assert.deepEqual(ordered.body.swarms.map((swarm) => swarm.name), ["Second", "LittleWhale"]);

  assert.equal((await call("DELETE", `/api/swarms/${second.id}`)).status, 200);
  assert.deepEqual((await call("GET", "/api/swarms")).body.swarms.map((swarm) => swarm.name), ["LittleWhale"]);
  assert.equal((await call("PUT", `/api/swarms/${second.id}`, { name: "Gone" })).status, 404);
});

test("malformed swarms are rejected", async () => {
  assert.equal((await call("POST", "/api/swarms", { name: 5 })).status, 400);
  assert.equal((await call("POST", "/api/swarms", { subagents: { parallel: 0 } })).status, 400);
  assert.equal((await call("PUT", "/api/swarms/order", { ids: "x" })).status, 400);
});

test("a swarm forgets an agent that was deleted", async () => {
  const extra = (await call("POST", "/api/agents", { name: "Extra" })).body;
  const [coder] = (await call("GET", "/api/agents")).body.agents;
  const swarm = (await call("POST", "/api/swarms", { name: "Pair", agents: [{ agentId: extra.id }, { agentId: coder.id }], subagents: { enabled: true, agentIds: [extra.id] } })).body;
  assert.equal(swarm.agents.length, 2);
  await call("DELETE", `/api/agents/${extra.id}`);
  const read = (await call("GET", "/api/swarms")).body.swarms.find((item) => item.id === swarm.id);
  assert.deepEqual(read.agents.map((member) => member.agentId), [coder.id]);
  assert.equal(read.agents[0].startOnLaunch, true);
  assert.deepEqual(read.subagents.agentIds, [coder.id]);
  // An agent that does not exist is not added either.
  const unknown = await call("POST", "/api/swarms", { name: "Ghost", agents: [{ agentId: extra.id }] });
  assert.deepEqual(unknown.body.agents, []);
});

test("the harness form's options come from the engine, with its four presets and no source project", async () => {
  const { status, body } = await call("GET", "/api/harness/options");
  assert.equal(status, 200);
  assert.deepEqual(body.presets.map((preset) => preset.id), ["littlewhale", "deepseek", "kilo", "unsloth"]);
  for (const preset of body.presets) assert.ok(preset.label && preset.summary && preset.values, preset.id);
  assert.ok(body.groups.length > 1);
  const options = body.groups.flatMap((group) => group.features.flatMap((feature) => feature.options));
  assert.ok(options.length > 100);
  for (const option of options) assert.ok(option.id && option.kind && option.label, JSON.stringify(option));
  assert.equal(/"from"|"presets"/.test(JSON.stringify(body.groups)), false);
});

test("harnesses are added, listed, changed, reordered, and removed", async () => {
  const [swarm] = (await call("GET", "/api/swarms")).body.swarms;
  assert.ok(swarm, "an earlier test left a swarm");
  const littlewhale = (await call("GET", "/api/harness/options")).body.presets[0].values;
  assert.deepEqual((await call("GET", "/api/harnesses")).body, { harnesses: [] });
  const created = await call("POST", "/api/harnesses", { name: "Main", swarmIds: [swarm.id] });
  assert.equal(created.status, 201);
  assert.deepEqual(Object.keys(created.body).sort(), ["agentOptions", "id", "mcpServers", "name", "options", "services", "swarmIds"]);
  assert.deepEqual(created.body.swarmIds, [swarm.id]);
  assert.deepEqual(created.body.options, littlewhale, "every option left out takes LittleWhale's value");
  const second = await call("POST", "/api/harnesses", { name: "Short", options: { "step-limit": { maxSteps: 5 } } });
  assert.equal(second.body.options["step-limit"].maxSteps, 5);
  const agentId = swarm.agents[0].agentId;
  const options = { ...created.body.options, "step-limit": { ...created.body.options["step-limit"], maxSteps: 30 } };
  const changed = await call("PUT", `/api/harnesses/${created.body.id}`, { ...created.body, options, agentOptions: { [agentId]: { "compaction-strategy": { compactionStrategy: "rolling" } } } });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.options["step-limit"].maxSteps, 30);
  assert.deepEqual(changed.body.agentOptions, { [agentId]: { "compaction-strategy": { compactionStrategy: "rolling" } } });
  const reordered = await call("PUT", "/api/harnesses/order", { ids: [second.body.id, created.body.id] });
  assert.deepEqual(reordered.body.harnesses.map((harness) => harness.name), ["Short", "Main"]);
  assert.equal((await call("PUT", "/api/harnesses/99999999-9999-4999-8999-999999999999", { name: "Gone" })).status, 404);
  await call("DELETE", `/api/harnesses/${second.body.id}`);
  assert.deepEqual((await call("GET", "/api/harnesses")).body.harnesses.map((harness) => harness.name), ["Main"]);
});

test("a harness's values are checked by the engine when it is saved, and refused saying which", async () => {
  const [swarm] = (await call("GET", "/api/swarms")).body.swarms;
  const refused = async (body) => {
    const answer = await call("POST", "/api/harnesses", { name: "Bad", ...body });
    assert.equal(answer.status, 400, JSON.stringify(body));
    return answer.body;
  };
  const range = await refused({ options: { "tool-call-parallelism": { maxParallelToolCalls: 0 } } });
  assert.match(range.error, /maxParallelToolCalls/);
  assert.deepEqual(range.problems.map((problem) => problem.path), ['options["tool-call-parallelism"].maxParallelToolCalls']);
  assert.match((await refused({ options: { "no-such-feature": { x: 1 } } })).error, /no-such-feature/);
  assert.match((await refused({ agentOptions: { [swarm.agents[0].agentId]: { "turn-lifecycle": { resumeNotice: true } } } })).error, /same for every agent/);
  assert.match((await refused({ preset: "kilo", run: { maxSteps: 3 } })).error, /options/, "the old shape is no longer saved");
  // Incomplete in other ways, it is saved all the same.
  const bare = await call("POST", "/api/harnesses", { name: "No swarm" });
  assert.equal(bare.status, 201);
  await call("DELETE", `/api/harnesses/${bare.body.id}`);
});

test("a harness stored in the old shape reads as its old preset's values with its own over them", async () => {
  const [swarm] = (await call("GET", "/api/swarms")).body.swarms;
  const { presets } = (await call("GET", "/api/harness/options")).body;
  const old = { id: "77777777-7777-4777-8777-777777777777", name: "Old Kilo", preset: "kilo", swarmIds: [swarm.id], run: { maxSteps: 12, maxParallelToolCalls: 0 }, compaction: { scope: "all", all: { thresholdPercent: 60 }, agents: {} } };
  const stored = JSON.parse(await readFile(join(home, "harnesses.json"), "utf8"));
  await writeFile(join(home, "harnesses.json"), JSON.stringify({ harnesses: [...stored.harnesses, old] }));
  const read = (await call("GET", "/api/harnesses")).body.harnesses.find((harness) => harness.id === old.id);
  const expected = structuredClone(presets.find((preset) => preset.id === "kilo").values);
  expected["step-limit"].maxSteps = 12;
  expected["compaction-triggers"].thresholdPercent = 60;
  assert.deepEqual(read, { id: old.id, name: "Old Kilo", swarmIds: [swarm.id], options: expected, agentOptions: {}, services: {}, mcpServers: [] }, "a value the engine refuses stays at the preset's");
  const saved = await call("PUT", `/api/harnesses/${old.id}`, read);
  assert.equal(saved.status, 200);
  const again = JSON.parse(await readFile(join(home, "harnesses.json"), "utf8")).harnesses.find((harness) => harness.id === old.id);
  assert.deepEqual(Object.keys(again).sort(), ["agentOptions", "id", "mcpServers", "name", "options", "services", "swarmIds"]);
  await call("DELETE", `/api/harnesses/${old.id}`);
});

test("a harness forgets a swarm that was deleted", async () => {
  const [harness] = (await call("GET", "/api/harnesses")).body.harnesses;
  await call("DELETE", `/api/swarms/${harness.swarmIds[0]}`);
  assert.deepEqual((await call("GET", "/api/harnesses")).body.harnesses[0].swarmIds, []);
});

test("workflows are added, listed, changed, reordered, and removed, and forget deleted harnesses", async () => {
  const [coder] = (await call("GET", "/api/agents")).body.agents;
  const swarm = (await call("POST", "/api/swarms", { name: "Flowing", agents: [{ agentId: coder.id }] })).body;
  const harness = (await call("POST", "/api/harnesses", { name: "Runner", swarmIds: [swarm.id] })).body;
  const predefined = (await callRaw("GET", "/api/workflows")).body.workflows.filter((workflow) => workflow.builtin);
  assert.deepEqual(predefined.filter((workflow) => workflow.folder[0] === "LittleWhale").map((workflow) => [workflow.name, workflow.builtin]), [["Architect", true], ["Design Review", true], ["Developer", true], ["Documentation", true], ["Merge", true], ["Peer Review", true], ["QA", true], ["Security Review", true], ["Viability", true], ["Mini Coder", true], ["Product", true], ["Adjuster", true], ["Judge", true], ["Matter Lister", true], ["Workflow Wizard", true]]);
  assert.equal((await call("PUT", `/api/workflows/${predefined[0].id}`, { name: "Mine" })).status, 403);
  assert.equal((await call("DELETE", `/api/workflows/${predefined[0].id}`)).status, 403);
  const nodes = [
    { id: "n1", kind: "user", label: "User", x: 20, y: 20 },
    { id: "n2", kind: "harness", harnessId: harness.id, label: "Runner", x: 240, y: 20 },
    { id: "n3", kind: "harness", harnessId: harness.id, label: "Runner", x: 240, y: 140 },
  ];
  const created = await call("POST", "/api/workflows", { name: "Review", startId: "n2", nodes, edges: [{ from: "n1", to: "n2" }, { from: "n2", to: "n3" }] });
  assert.equal(created.status, 201);
  assert.equal(created.body.startId, "n2");
  assert.deepEqual(created.body.nodes.map((node) => node.label), ["User", "Runner", "Runner (1)"]);
  const second = (await call("POST", "/api/workflows", { name: "Empty" })).body;
  assert.equal(second.startId, null);
  const changed = await call("PUT", `/api/workflows/${created.body.id}`, { ...created.body, name: "Reviewed" });
  assert.equal(changed.body.name, "Reviewed");
  const ordered = await call("PUT", "/api/workflows/order", { ids: [second.id, created.body.id] });
  assert.deepEqual(ordered.body.workflows.map((workflow) => workflow.name), ["Empty", "Reviewed"]);
  assert.equal((await call("POST", "/api/workflows", { nodes: [{ id: "n1", kind: "robot" }] })).status, 400);
  assert.equal((await call("PUT", "/api/workflows/99999999-9999-4999-8999-999999999999", { name: "Gone" })).status, 404);
  await call("DELETE", `/api/workflows/${second.id}`);
  await call("DELETE", `/api/harnesses/${harness.id}`);
  const [left] = (await call("GET", "/api/workflows")).body.workflows.filter((workflow) => !workflow.builtin);
  assert.deepEqual(left.nodes.map((node) => node.id), ["n1"]);
  assert.equal(left.startId, "n1");
  assert.deepEqual(left.edges, []);
});

test("a run is launched with a new log group and environment, paused, written to, restarted, and stopped", async () => {
  const [coder] = (await call("GET", "/api/agents")).body.agents;
  const swarm = (await call("POST", "/api/swarms", { name: "Runnable", agents: [{ agentId: coder.id }] })).body;
  const harness = (await call("POST", "/api/harnesses", { name: "Doer", swarmIds: [swarm.id] })).body;
  const workflow = (
    await call("POST", "/api/workflows", {
      name: "Chat",
      startId: "n1",
      nodes: [
        { id: "n1", kind: "user", label: "User", x: 20, y: 20 },
        { id: "n2", kind: "harness", harnessId: harness.id, label: "Doer", x: 240, y: 20 },
      ],
      edges: [{ from: "n1", to: "n2" }],
    })
  ).body;
  const launch = { workflowId: workflow.id, name: "Chat 2026-12-09 12:00", logGroup: { name: "Chat 2026-12-09 12:00" }, environment: { name: "Chat 2026-12-09 12:00" }, model: QWEN };
  const launched = await call("POST", "/api/runs", launch);
  assert.equal(launched.status, 201);
  const run = launched.body;
  assert.equal(run.status, "running");
  assert.equal(run.turn, "n1");
  const { environments, root } = (await call("GET", "/api/environments")).body;
  assert.equal(root, join(home, "environments"));
  assert.equal(environments[0].folder, join(home, "environments", "Chat 2026-12-09 12-00"));
  assert.equal((await stat(environments[0].folder)).isDirectory(), true);
  assert.equal((await call("GET", "/api/log-groups")).body.logGroups[0].id, run.logGroupId);
  assert.equal((await call("POST", "/api/runs", launch)).status, 409);

  assert.equal((await call("POST", `/api/runs/${run.id}/pause`)).body.status, "paused");
  assert.equal((await call("POST", `/api/runs/${run.id}/messages`, { text: "Hi" })).status, 409);
  await call("POST", `/api/runs/${run.id}/resume`);
  const sent = (await call("POST", `/api/runs/${run.id}/messages`, { text: "Hi" })).body;
  assert.deepEqual(sent.waitingOn, ["n2"]);
  assert.equal(sent.turn, null);
  assert.deepEqual(sent.messages.map((message) => [message.from, message.to, message.text]), [["n1", ["n2"], "Hi"]]);
  const restarted = (await call("POST", `/api/runs/${run.id}/restart`)).body;
  assert.deepEqual([restarted.turn, restarted.messages], ["n1", []]);
  assert.equal((await call("POST", `/api/runs/${run.id}/stop`)).body.status, "stopped");

  const again = await call("POST", "/api/runs", { ...launch, logGroup: { id: run.logGroupId }, environment: { id: run.environmentId } });
  assert.equal(again.status, 201);
  assert.equal(again.body.environmentId, run.environmentId);
  assert.equal((await call("GET", "/api/runs")).body.runs.length, 2);
  assert.equal((await call("POST", "/api/runs", { ...launch, environment: { name: "Out", folder: "relative/path" } })).status, 409);
  await call("POST", `/api/runs/${again.body.id}/stop`);
  assert.equal((await call("POST", "/api/runs", { ...launch, environment: { name: "Out", folder: "relative/path" } })).status, 400);
  assert.equal((await call("POST", "/api/runs", { ...launch, logGroup: { id: "99999999-9999-4999-8999-999999999999" } })).status, 400);
});

test("a run's settings change while it runs; environments rename with their folder; files stay inside", async () => {
  const workflow = (await call("GET", "/api/workflows")).body.workflows.find((item) => item.name === "Chat");
  const launched = (await call("POST", "/api/runs", { workflowId: workflow.id, name: "Edit me", logGroup: { name: "Edit me" }, environment: { name: "Edit me" } })).body;
  const place = (await call("GET", "/api/environments")).body.environments.find((item) => item.id === launched.environmentId);
  await writeFile(join(place.folder, "out.txt"), "made by the agent\n");

  // A saved environment renamed: its folder, still where its name put it, follows the name.
  const renamed = await call("PATCH", `/api/environments/${place.id}`, { name: "Edited" });
  assert.equal(renamed.body.folder, join(home, "environments", "Edited"));
  assert.equal(await readFile(join(renamed.body.folder, "out.txt"), "utf8"), "made by the agent\n");
  // The run's logs are in its log group's folder, which follows the log group's name.
  const logs = join(home, "logs", "Edit me", launched.id);
  assert.equal(JSON.parse(await readFile(join(logs, "run.json"), "utf8")).id, launched.id);
  assert.equal(JSON.parse((await readFile(join(logs, "events.jsonl"), "utf8")).trim().split("\n")[0]).event, "launched");
  const group = (await call("PATCH", `/api/log-groups/${launched.logGroupId}`, { name: "Logs" })).body;
  assert.deepEqual([group.name, group.folder], ["Logs", join(home, "logs", "Logs")]);
  assert.equal((await stat(join(home, "logs", "Logs", launched.id, "run.json"))).isFile(), true);

  // Files of the environment: listed, served, and nothing outside it.
  const files = (await call("GET", `/api/runs/${launched.id}/files`)).body;
  assert.equal(files.folder, renamed.body.folder);
  assert.deepEqual(files.files.map((file) => [file.path, file.changed]), [["out.txt", true]]);
  const file = await fetch(`${base}/api/runs/${launched.id}/file?path=out.txt`);
  assert.equal(await file.text(), "made by the agent\n");
  assert.equal((await fetch(`${base}/api/runs/${launched.id}/file?path=../../x`)).status, 404);
  assert.deepEqual((await call("GET", `/api/runs/${launched.id}/trace?node=n2`)).body.events, []);

  // The running run moves to any folder, under a new name.
  const elsewhere = join(home, "elsewhere");
  const moved = await call("PATCH", `/api/runs/${launched.id}`, { name: "Moved", environment: { name: "Anywhere", folder: elsewhere } });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.name, "Moved");
  assert.equal(moved.body.status, "running");
  const lines = (await readFile(join(home, "logs", "Logs", launched.id, "events.jsonl"), "utf8")).trim().split("\n");
  assert.equal(JSON.parse(lines.at(-1)).event, "settings changed");
  assert.equal((await stat(elsewhere)).isDirectory(), true);
  assert.equal((await call("PATCH", `/api/runs/${launched.id}`, { environment: { name: "Bad", folder: "relative" } })).status, 400);

  // Choosing a folder: one that does not exist yet opens at its nearest parent.
  const folders = (await call("GET", `/api/folders?path=${encodeURIComponent(join(home, "missing", "deeper"))}`)).body;
  assert.equal(folders.path, home);
  assert.ok(folders.folders.includes("elsewhere"));
  await call("POST", `/api/runs/${launched.id}/stop`);
});

test("the predefined Workflow Wizard is among LittleWhale's own, cannot change, and duplicates into the user's own", async () => {
  const agents = (await callRaw("GET", "/api/agents")).body.agents;
  const wizard = agents.find((agent) => agent.builtin && agent.name === "Workflow Wizard");
  assert.ok(wizard, "the Workflow Wizard agent is listed");
  assert.deepEqual(wizard.folder, ["LittleWhale", "Workflow Wizard"]);
  assert.deepEqual(wizard.prompts, [{ path: "littlewhale/agents/workflow-wizard/workflow-wizard.md" }]);
  assert.equal((await callRaw("GET", `/api/prompts?file=${wizard.prompts[0].path}`)).status, 200);
  const swarm = (await callRaw("GET", "/api/swarms")).body.swarms.find((item) => item.builtin && item.name === "Workflow Wizard");
  assert.deepEqual(swarm.agents.map((member) => member.agentId), [wizard.id]);
  const harness = (await callRaw("GET", "/api/harnesses")).body.harnesses.find((item) => item.builtin && item.name === "Workflow Wizard");
  assert.deepEqual(harness.swarmIds, [swarm.id]);
  assert.equal(harness.options["text-tool-calls"].textToolCalls, true);
  assert.equal((await callRaw("PUT", `/api/agents/${wizard.id}`, { name: "Mine" })).status, 403);
  assert.equal((await callRaw("DELETE", `/api/swarms/${swarm.id}`)).status, 403);
  assert.equal((await callRaw("PUT", `/api/harnesses/${harness.id}`, { name: "Mine" })).status, 403);
  const { id, builtin, ...fields } = wizard;
  const copy = await callRaw("POST", "/api/agents", { ...fields, name: "Workflow Wizard copy" });
  assert.equal(copy.status, 201);
  assert.equal(copy.body.builtin, undefined);
  // Reordering the user's own keeps the predefined ones first.
  const ordered = await callRaw("PUT", "/api/agents/order", { ids: [copy.body.id] });
  const builtinIds = agents.filter((agent) => agent.builtin).map((agent) => agent.id);
  assert.deepEqual(ordered.body.agents.slice(0, builtinIds.length).map((agent) => agent.id), builtinIds);
  await callRaw("DELETE", `/api/agents/${copy.body.id}`);
});

test("the wizard offers LittleWhale's own folder and refuses what cannot start", async () => {
  const wizard = (await callRaw("GET", "/api/wizard")).body;
  assert.equal(wizard.run, null);
  assert.equal(wizard.minContext, 100000);
  assert.equal(wizard.folder, fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, ""));
  assert.equal((await callRaw("POST", "/api/wizard", { providerId: "x", modelId: "y", folder: wizard.folder })).status, 400);
  const missing = await callRaw("POST", "/api/wizard", { providerId: "99999999-9999-4999-8999-999999999999", modelId: "m", folder: tmpdir(), goal: "Compare agents" });
  assert.equal(missing.status, 400);
  assert.match(missing.body.error, /LittleWhale's source/);
  const unknown = await callRaw("POST", "/api/wizard", { providerId: "99999999-9999-4999-8999-999999999999", modelId: "m", folder: wizard.folder, goal: "Compare agents" });
  assert.equal(unknown.status, 404);
  assert.equal((await callRaw("POST", "/api/wizard/99999999-9999-4999-8999-999999999999/finish", { workflowId: "99999999-9999-4999-8999-999999999999" })).status, 404);
});

/** A workflow from the user to one harness whose swarm runs `agents`, with the harness and the swarm. */
async function workflowOf(name, agents) {
  const swarm = (await call("POST", "/api/swarms", { name, agents: agents.map((agent) => ({ agentId: agent.id, startOnLaunch: true })) })).body;
  const harness = (await call("POST", "/api/harnesses", { name, swarmIds: [swarm.id] })).body;
  const nodes = [
    { id: "n1", kind: "user", label: "User", x: 20, y: 20 },
    { id: "n2", kind: "harness", harnessId: harness.id, label: name, x: 240, y: 20 },
  ];
  const workflow = (await call("POST", "/api/workflows", { name, startId: "n1", nodes, edges: [{ from: "n1", to: "n2" }] })).body;
  return { swarm, harness, workflow };
}
const listedWorkflow = async (id) => (await callRaw("GET", "/api/workflows")).body.workflows.find((item) => item.id === id);
const keptOptions = async () => JSON.parse(await readFile(join(home, "workflow-options.json"), "utf8").catch(() => "{}")).workflows ?? {};

test("a workflow's options are kept, read back, forgotten, refused when malformed, copied, and removed with it", async () => {
  const bare = (await call("POST", "/api/agents", { name: "Bare" })).body;
  const own = (await call("POST", "/api/agents", { name: "Owned", models: [QWEN] })).body;
  const { workflow } = await workflowOf("Optioned", [bare, own, bare]);
  let listed = await listedWorkflow(workflow.id);
  assert.deepEqual(listed.agentsWithoutModel, ["Bare"], "each agent without a model is named once");
  assert.deepEqual(listed.options, { model: null, folder: null });

  const kept = await callRaw("PUT", `/api/workflows/${workflow.id}/options`, { model: { ...QWEN, name: undefined } });
  assert.equal(kept.status, 200);
  assert.deepEqual(kept.body, { model: { ...QWEN, name: "qwen3" }, folder: null }, "a model entry is checked as an agent's is");
  listed = await listedWorkflow(workflow.id);
  assert.deepEqual(listed.options.model.modelId, "qwen3");
  assert.equal((await callRaw("PUT", `/api/workflows/${workflow.id}/options`, { model: { providerId: "nope", modelId: "x" } })).status, 400);
  assert.equal((await callRaw("PUT", `/api/workflows/${workflow.id}/options`, { model: { ...QWEN, effort: "loud" } })).status, 400);
  assert.equal((await callRaw("PUT", `/api/workflows/${workflow.id}/options`, {})).status, 400);
  assert.equal((await callRaw("PUT", "/api/workflows/99999999-9999-4999-8999-999999999999/options", { model: QWEN })).status, 404);
  assert.ok(!(await readFile(join(home, "workflows.json"), "utf8")).includes("qwen3"), "options are not part of the saved workflow");

  // A duplicate takes a copy of the options; a deleted workflow loses its own.
  const { id, builtin, folder, agentsWithoutModel, needsModel, options, ...fields } = listed;
  const copy = (await call("POST", "/api/workflows", { ...fields, name: "Optioned copy", optionsFrom: workflow.id })).body;
  assert.equal((await listedWorkflow(copy.id)).options.model.modelId, "qwen3");
  await call("DELETE", `/api/workflows/${workflow.id}`);
  assert.equal((await keptOptions())[workflow.id], undefined);
  assert.equal((await keptOptions())[copy.id].model.modelId, "qwen3");
  const forgotten = await callRaw("PUT", `/api/workflows/${copy.id}/options`, { model: null });
  assert.deepEqual(forgotten.body, { model: null, folder: null });
  assert.equal((await listedWorkflow(copy.id)).options.model, null);
  await call("DELETE", `/api/workflows/${copy.id}`);
});

test("a predefined workflow keeps options without changing, and names its agents without a model", async () => {
  const before = await listedWorkflow(PRODUCT.workflowId);
  assert.ok(before.builtin);
  assert.deepEqual(before.agentsWithoutModel, ["Product Manager", "Junior Product Manager", "Technical Product Manager", "Work Checker"]);
  const kept = await callRaw("PUT", `/api/workflows/${PRODUCT.workflowId}/options`, { model: QWEN });
  assert.equal(kept.status, 200);
  const after = await listedWorkflow(PRODUCT.workflowId);
  assert.deepEqual(after.options.model, QWEN);
  const { options: beforeOptions, ...beforeFields } = before;
  const { options: afterOptions, ...afterFields } = after;
  assert.deepEqual(afterFields, beforeFields, "the workflow itself does not change");
  // No agent is listed with a model it does not have.
  const agents = new Map((await callRaw("GET", "/api/agents")).body.agents.map((agent) => [agent.id, agent]));
  for (const agentId of [...PRODUCT.agentIds, WIZARD.agentId]) assert.deepEqual(agents.get(agentId).models, []);
  await callRaw("PUT", `/api/workflows/${PRODUCT.workflowId}/options`, { model: null });
});

test("a workflow's working folder is kept beside its model, each changed alone, and refused when it is not a folder there is", async () => {
  const { workflow } = await workflowOf("Placed", [(await call("POST", "/api/agents", { name: "Placed" })).body]);
  const put = (body) => callRaw("PUT", `/api/workflows/${workflow.id}/options`, body);
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-folder-"));
  try {
    assert.deepEqual(await put({ folder }), { status: 200, body: { model: null, folder } });
    assert.deepEqual((await put({ model: QWEN })).body, { model: QWEN, folder });
    assert.deepEqual((await listedWorkflow(workflow.id)).options, { model: QWEN, folder });
    assert.deepEqual((await keptOptions())[workflow.id], { model: QWEN, folder });

    await writeFile(join(folder, "file.txt"), "");
    for (const wrong of ["relative/folder", "", 7, join(folder, "gone"), join(folder, "file.txt")]) {
      const refused = await put({ folder: wrong });
      assert.equal(refused.status, 400, JSON.stringify(wrong));
      assert.match(refused.body.error, /folder/);
    }
    // A change with one malformed part keeps neither.
    assert.equal((await put({ model: null, folder: "relative" })).status, 400);
    assert.deepEqual((await listedWorkflow(workflow.id)).options, { model: QWEN, folder });

    assert.deepEqual((await put({ model: null })).body, { model: null, folder }, "forgetting the model leaves the folder");
    assert.deepEqual((await put({ folder: null })).body, { model: null, folder: null });
    assert.equal((await keptOptions())[workflow.id], undefined);
  } finally {
    await rm(folder, { recursive: true, force: true });
    await call("DELETE", `/api/workflows/${workflow.id}`);
  }
});

test("a launch of a workflow whose agents need a model is refused without one, and keeps the one it carries", async () => {
  const lone = (await call("POST", "/api/agents", { name: "Lone" })).body;
  const { workflow } = await workflowOf("Needy", [lone]);
  const [runsBefore, groupsBefore, placesBefore] = await Promise.all(["/api/runs", "/api/log-groups", "/api/environments"].map(async (path) => JSON.stringify((await call("GET", path)).body)));
  const launch = { workflowId: workflow.id, name: "Needy run", logGroup: { name: "Needy" }, environment: { name: "Needy" } };
  const refused = await call("POST", "/api/runs", launch);
  assert.equal(refused.status, 409);
  assert.deepEqual(refused.body, { error: "Needy has agents without a model (Lone). Choose the model they run on.", needsModel: true, agents: ["Lone"] });
  const [runsAfter, groupsAfter, placesAfter] = await Promise.all(["/api/runs", "/api/log-groups", "/api/environments"].map(async (path) => JSON.stringify((await call("GET", path)).body)));
  assert.deepEqual([runsAfter, groupsAfter, placesAfter], [runsBefore, groupsBefore, placesBefore], "a refused launch creates nothing");
  assert.equal((await call("POST", "/api/runs", { ...launch, model: { providerId: "bad" } })).status, 400);

  const launched = await call("POST", "/api/runs", { ...launch, model: QWEN });
  assert.equal(launched.status, 201, JSON.stringify(launched.body));
  assert.equal(launched.body.workflow.options, undefined, "a run keeps the workflow, not its options");
  assert.deepEqual((await listedWorkflow(workflow.id)).options.model, QWEN);
  await call("POST", `/api/runs/${launched.body.id}/stop`);
  // Kept, the model launches the next run without being given again.
  const again = await call("POST", "/api/runs", { ...launch, logGroup: { id: launched.body.logGroupId }, environment: { id: launched.body.environmentId } });
  assert.equal(again.status, 201);
  await call("POST", `/api/runs/${again.body.id}/stop`);
});

test("a workflow whose lead has a model launches without the workflow's model; its collaborator is still named", async () => {
  const lead = (await call("POST", "/api/agents", { name: "Leader", models: [QWEN] })).body;
  const helper = (await call("POST", "/api/agents", { name: "Aide" })).body;
  const swarm = (await call("POST", "/api/swarms", { name: "Led", agents: [{ agentId: lead.id, startOnLaunch: true }, { agentId: helper.id }] })).body;
  const harness = (await call("POST", "/api/harnesses", { name: "Led", swarmIds: [swarm.id] })).body;
  const nodes = [
    { id: "n1", kind: "user", label: "User", x: 20, y: 20 },
    { id: "n2", kind: "harness", harnessId: harness.id, label: "Led", x: 240, y: 20 },
  ];
  const workflow = (await call("POST", "/api/workflows", { name: "Led", startId: "n1", nodes, edges: [{ from: "n1", to: "n2" }] })).body;
  const listed = await listedWorkflow(workflow.id);
  assert.deepEqual([listed.agentsWithoutModel, listed.needsModel], [["Aide"], false]);
  const launched = await call("POST", "/api/runs", { workflowId: workflow.id, name: "Led run", logGroup: { name: "Led" }, environment: { name: "Led" } });
  assert.equal(launched.status, 201, JSON.stringify(launched.body));
  await call("POST", `/api/runs/${launched.body.id}/stop`);
  // The harness's own model for agents without one serves the collaborator: the workflow's model is not for it.
  await call("PUT", `/api/harnesses/${harness.id}`, { name: "Led", swarmIds: [swarm.id], options: { subagents: { subagentModel: `${QWEN.providerId}/spare` } } });
  assert.deepEqual((await listedWorkflow(workflow.id)).agentsWithoutModel, []);
  const needy = await listedWorkflow(PRODUCT.workflowId);
  assert.equal(needy.needsModel, true, "a workflow whose lead has no model needs one");
});

test("a launch that fails keeps no model, and a deleted workflow's options last while its run goes on", async () => {
  const lone = (await call("POST", "/api/agents", { name: "Solo" })).body;
  const { workflow } = await workflowOf("Fleeting", [lone]);
  const launch = { workflowId: workflow.id, name: "Fleeting run", logGroup: { name: "Fleeting" }, environment: { name: "Fleeting" } };
  assert.equal((await call("POST", "/api/runs", { ...launch, logGroup: { id: "nope" }, model: QWEN })).status, 400);
  assert.equal((await keptOptions())[workflow.id], undefined, "a launch refused for its places keeps nothing");
  const run = (await call("POST", "/api/runs", { ...launch, model: QWEN })).body;
  const other = { ...QWEN, modelId: "other" };
  assert.equal((await call("POST", "/api/runs", { ...launch, name: "Second", logGroup: { id: run.logGroupId }, environment: { id: run.environmentId }, model: other })).status, 409);
  assert.equal((await keptOptions())[workflow.id].model.modelId, "qwen3", "a launch refused for a run in progress keeps nothing");

  // Deleted during its run, the workflow keeps its options for the run's next conversations, until the run ends.
  await call("DELETE", `/api/workflows/${workflow.id}`);
  assert.equal((await keptOptions())[workflow.id].model.modelId, "qwen3");
  await call("POST", `/api/runs/${run.id}/stop`);
  const { workflow: passing } = await workflowOf("Passing", [lone]);
  await call("DELETE", `/api/workflows/${passing.id}`);
  assert.equal((await keptOptions())[workflow.id], undefined, "once the run has ended, the options go");
});

test("a duplicate copies options only from a workflow that has them", async () => {
  const lone = (await call("POST", "/api/agents", { name: "Copied" })).body;
  const { workflow } = await workflowOf("Original", [lone]);
  const { id, builtin, folder, agentsWithoutModel, needsModel, options, ...fields } = await listedWorkflow(workflow.id);
  for (const optionsFrom of ["constructor", "__proto__", "toString"]) {
    const copy = await call("POST", "/api/workflows", { ...fields, name: `Copy ${optionsFrom}`, optionsFrom });
    assert.equal(copy.status, 201, `${optionsFrom}: ${JSON.stringify(copy.body)}`);
    assert.equal(Object.hasOwn(await keptOptions(), copy.body.id), false);
    await call("DELETE", `/api/workflows/${copy.body.id}`);
  }
  await call("DELETE", `/api/workflows/${workflow.id}`);
});

test("a model kept by an earlier version is taken over once as its workflow's option, and a reset forgets the options", async () => {
  const other = await mkdtemp(join(tmpdir(), "littlewhale-test-"));
  const llama = { ...QWEN, modelId: "llama", name: "Llama", vendor: "Meta" };
  await writeFile(join(other, "wizard.json"), JSON.stringify({ model: llama }));
  const otherPort = port + 1;
  const child = await startServer(other, otherPort);
  try {
    const get = async (path) => (await fetch(`http://127.0.0.1:${otherPort}${path}`)).json();
    const kept = JSON.parse(await readFile(join(other, "workflow-options.json"), "utf8")).workflows;
    assert.equal(kept[WIZARD.workflowId].model.modelId, "llama");
    await assert.rejects(stat(join(other, "wizard.json")), "the old file is removed");
    assert.equal((await get("/api/wizard")).model.modelId, "llama");
    const agents = (await get("/api/agents")).agents;
    assert.deepEqual(agents.find((agent) => agent.id === WIZARD.agentId).models, []);
    await fetch(`http://127.0.0.1:${otherPort}/api/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    await assert.rejects(stat(join(other, "workflow-options.json")), "a reset deletes the options");
    assert.equal((await get("/api/wizard")).model, null);
  } finally {
    child.kill();
    await rm(other, { recursive: true, force: true });
  }
});

test("the take-over keeps a model already kept, and removes an old file it cannot read", async () => {
  for (const [offset, options, old, expected] of [
    [2, { workflows: { [WIZARD.workflowId]: { model: QWEN } } }, JSON.stringify({ model: { ...QWEN, modelId: "llama" } }), "qwen3"],
    [3, { workflows: {} }, "{not json", undefined],
  ]) {
    const other = await mkdtemp(join(tmpdir(), "littlewhale-test-"));
    await writeFile(join(other, "workflow-options.json"), JSON.stringify(options));
    await writeFile(join(other, "wizard.json"), old);
    const child = await startServer(other, port + offset);
    try {
      const kept = JSON.parse(await readFile(join(other, "workflow-options.json"), "utf8")).workflows;
      assert.equal(kept[WIZARD.workflowId]?.model.modelId, expected, "a kept option is not overwritten, and a malformed file gives none");
      await assert.rejects(stat(join(other, "wizard.json")), "the old file is removed");
    } finally {
      child.kill();
      await rm(other, { recursive: true, force: true });
    }
  }
});

// What the earlier Self-Improvement workflow left in a home: its workflow's Model option, its runs in Recent runs (one
// ended, one a stop of the server left paused, and one it left running, as the workflow ran until stopped), the
// environment of its working copy, and its log group. The workflow is gone, and nothing migrates them: the server
// starts on them without an error, the running one pauses on its missing harness, its route is gone, and once none of
// its runs is in progress the next start forgets its option.
test("a home with what the earlier Self-Improvement workflow left starts clean", async () => {
  const other = await mkdtemp(join(tmpdir(), "littlewhale-test-"));
  const OLD = "1e0a0180-0000-4000-8000-000000000001";
  const group = "33333333-3333-4333-8333-333333333333";
  const place = "44444444-4444-4444-8444-444444444444";
  const workflow = {
    id: OLD,
    name: "Self-Improvement",
    startId: "improver",
    nodes: [{ id: "improver", kind: "harness", harnessId: "1e0a0170-0000-4000-8000-000000000001", label: "Self-Improvement", x: 200, y: 120 }],
    edges: [{ from: "improver", to: "improver", fresh: true }],
  };
  const run = (id, status, more = {}) => ({ id, workflowId: OLD, name: `Self-Improvement ${status}`, logGroupId: group, environmentId: place, status, startedAt: "2026-12-13T09:05:00.000Z", workflow, ...more });
  const [finished, paused, running] = [
    run("55555555-5555-4555-8555-555555555555", "finished"),
    run("66666666-6666-4666-8666-666666666666", "paused"),
    run("77777777-7777-4777-8777-777777777777", "running", { waitingOn: ["improver"] }),
  ];
  await writeFile(join(other, "workflow-options.json"), JSON.stringify({ workflows: { [OLD]: { model: QWEN } } }));
  await writeFile(join(other, "runs.json"), JSON.stringify({ runs: [finished, paused, running] }));
  await writeFile(join(other, "log-groups.json"), JSON.stringify({ logGroups: [{ id: group, name: "Self-Improvement" }] }));
  await writeFile(join(other, "environments.json"), JSON.stringify({ environments: [{ id: place, name: "LittleWhale Self-Improvement", folder: join(other, "environments", "littlewhale-self-improvement") }] }));
  const at = `http://127.0.0.1:${port + 4}`;
  let output = "";
  const start = async () => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
      env: { ...process.env, PORT: String(port + 4), HOST: "127.0.0.1", LITTLEWHALE_HOME: other },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    await new Promise((resolve, reject) => {
      child.stdout.once("data", resolve);
      child.once("exit", () => reject(new Error(`The server did not start. ${output}`)));
    });
    return child;
  };
  const stop = (child) => new Promise((resolve) => (child.exitCode !== null ? resolve() : (child.once("exit", resolve), child.kill())));
  const get = async (path) => {
    const response = await fetch(at + path);
    return { status: response.status, body: await response.json() };
  };
  const option = async () => JSON.parse(await readFile(join(other, "workflow-options.json"), "utf8")).workflows[OLD];
  let child;
  try {
    child = await start();
    for (const path of ["/api/workflows", "/api/runs", "/api/boards", "/api/log-groups", "/api/environments"]) assert.equal((await get(path)).status, 200, path);
    assert.ok(!(await get("/api/workflows")).body.workflows.some((item) => item.id === OLD), "the workflow is gone");
    assert.equal((await get("/api/self-improvement")).status, 404, "the launcher's route is gone");
    // The run left running is resumed, its node finds no harness, and it pauses after its errors, as any run whose
    // harness was deleted does.
    let resumed;
    for (let tries = 0; tries < 100; tries++) {
      resumed = (await get(`/api/runs/${running.id}`)).body;
      if (resumed.status === "paused") break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(resumed.status, "paused", JSON.stringify(resumed).slice(0, 2000));
    assert.match(JSON.stringify(resumed), /This node's harness no longer exists\./);
    const listed = (await get("/api/runs")).body.runs.filter((item) => item.workflowId === OLD);
    assert.deepEqual(
      listed.map((item) => [item.name, item.status]).sort(),
      [[finished.name, "finished"], [paused.name, "paused"], [running.name, "paused"]].sort(),
      "its runs stay in Recent runs",
    );
    // Its Model option lasts while a run of it is paused, as a deleted workflow's does, and goes once none is.
    assert.ok(await option());
    for (const id of [paused.id, running.id]) {
      const stopped = await fetch(`${at}/api/runs/${id}/stop`, { method: "POST" });
      assert.equal(stopped.status, 200, await stopped.text());
      assert.equal((await get(`/api/runs/${id}`)).body.status, "stopped");
    }
    await stop(child);
    child = await start();
    assert.equal(await option(), undefined, "the next start forgets the option of a workflow that no longer exists");
    assert.equal((await get("/api/runs")).body.runs.filter((item) => item.workflowId === OLD).length, 3, "its runs stay in Recent runs after a restart");
    assert.equal(output, "", "the server writes no error");
  } finally {
    if (child) await stop(child);
    await rm(other, { recursive: true, force: true });
  }
});

test("a harness keeps its MCP servers and models for other jobs, and its servers' secrets apart, saying only which are set", async () => {
  const provider = await call("POST", "/api/providers", { kind: "custom", name: "Local", baseURL: "http://127.0.0.1:9/v1", api: "openai" });
  const created = await call("POST", "/api/harnesses", {
    name: "Tools",
    services: { embeddings: { providerId: provider.body.id, modelId: "bge-small" } },
    mcpServers: [{ name: "files", transport: "stdio", command: "node", args: ["server.mjs"], env: { FILES_TOKEN: "secret-1" } }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(created.body.services, { embeddings: { providerId: provider.body.id, modelId: "bge-small" } });
  assert.deepEqual(created.body.mcpServers[0].secrets, { env: ["FILES_TOKEN"], headers: [] });
  assert.ok(!JSON.stringify((await call("GET", "/api/harnesses")).body).includes("secret-1"), "a secret never leaves the server");
  assert.ok(!(await readFile(join(home, "harnesses.json"), "utf8")).includes("secret-1"), "nor is it kept with the harness");
  assert.deepEqual(JSON.parse(await readFile(join(home, "mcp-secrets.json"), "utf8")).harnesses[created.body.id], { files: { env: { FILES_TOKEN: "secret-1" }, headers: {} } });
  // An empty value keeps the saved one; a name left out drops it; a new one is added.
  const { secrets, ...server } = created.body.mcpServers[0];
  const kept = await call("PUT", `/api/harnesses/${created.body.id}`, { ...created.body, mcpServers: [{ ...server, env: { FILES_TOKEN: "", OTHER: "two" } }] });
  assert.deepEqual(kept.body.mcpServers[0].secrets.env, ["FILES_TOKEN", "OTHER"]);
  assert.deepEqual(JSON.parse(await readFile(join(home, "mcp-secrets.json"), "utf8")).harnesses[created.body.id].files.env, { FILES_TOKEN: "secret-1", OTHER: "two" });
  // The engine's problems with a server are the save's.
  const bad = await call("POST", "/api/harnesses", { name: "Bad", mcpServers: [{ name: "web", transport: "http", url: "ftp://x" }] });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.problems.some((problem) => problem.path.startsWith("mcpServers")), JSON.stringify(bad.body));
  await call("DELETE", `/api/harnesses/${created.body.id}`);
  assert.equal(JSON.parse(await readFile(join(home, "mcp-secrets.json"), "utf8")).harnesses[created.body.id], undefined);
});

test("the option registry lists the services a harness may name, with the tools each enables", async () => {
  const { services } = (await call("GET", "/api/harness/options")).body;
  assert.deepEqual(services.map((service) => service.id), ["embeddings", "image", "video", "speech", "transcription"]);
  assert.ok(services[0].tools.includes("embed"));
});
