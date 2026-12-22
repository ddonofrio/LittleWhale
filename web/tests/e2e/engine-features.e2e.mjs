// What the Web offers of the engine, on the real server (in this process, so the test moves the engine's clock) and
// the engine, against its scripted model: a message's attached files reach the model; a turn's changes are listed and
// reverted, and the conversation goes on from before that turn after a restart; a scheduled task comes due and its
// answer reaches the run, held while the run is paused; a permission-mode change takes effect on the next call; and a harness with an MCP server
// and an embeddings model opens, and its agent calls a tool of each, the server getting its secret; and a page an
// agent draws with render_html is kept in the run's journal; and the effort chosen for a model the user declared to
// take one reaches the provider, on Chat Completions and on Responses.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { manualClock } from "../../../engine/features/scheduling/clock.mjs";
import { call, lastUserText, say, startScriptedModel, systemText, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { startWebServer } from "./web-server.mjs";

const WRITE = "vendor/deepseek-harness/files/write.json";
const SCHEDULE = "vendor/deepseek-harness/schedule/schedule-create.json";
const EMBED = "vendor/unsloth-studio/knowledge/embed.json";
const RENDER_HTML = "vendor/unsloth-studio/media/render-html.json";
const FIXTURE = fileURLToPath(new URL("../../../engine/features/mcp/e2e/fixture-server.mjs", import.meta.url));

/** Requests that title a session, which a preset may make beside the conversation's: a route answers them. */
const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));

/** Wait until `check()` gives something, polling every 50 ms, for at most two minutes. */
async function until(check, what, ms = 120_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The API of a started server. */
function client(server) {
  return async (method, path, body) => {
    const response = await fetch(server.url + path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const answer = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
    return answer;
  };
}

/**
 * A provider on the scripted model (or `provider`, one saved already), one agent on its model `lead` (or `agentModel`),
 * its swarm, a harness, and a workflow from the user to it; then a run.
 */
async function launch(api, model, { tools, options = {}, agentOptions = {}, harness = () => ({}), provider: saved = null, agentModel = null }) {
  const provider = saved ?? (await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" }));
  const agent = await api("POST", "/api/agents", { name: "Worker", models: [agentModel ?? { providerId: provider.id, modelId: "lead" }], prompts: [{ text: "You work." }], tools });
  const swarm = await api("POST", "/api/swarms", { name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true }] });
  const kilo = (await api("GET", "/api/harness/options")).presets.find((preset) => preset.id === "kilo").values;
  for (const [featureId, values] of Object.entries(options)) kilo[featureId] = { ...kilo[featureId], ...values };
  const doer = await api("POST", "/api/harnesses", { name: "Doer", swarmIds: [swarm.id], options: kilo, agentOptions: agentOptions[0] ? { [agent.id]: agentOptions[0] } : {}, ...harness(provider) });
  const workflow = await api("POST", "/api/workflows", {
    name: "Chat",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: doer.id, label: "Doer", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "u" },
    ],
  });
  return { run: await api("POST", "/api/runs", { workflowId: workflow.id, name: "Chat", logGroup: { name: "Chat" }, environment: { name: "Chat" } }), harness: doer };
}

/** Wait until the run's last message is the harness's `text` and the turn is the user's; fail at once on an error. */
async function answered(api, runId, text) {
  return until(async () => {
    const run = (await api("GET", "/api/runs")).runs.find((item) => item.id === runId);
    const last = run.messages.at(-1);
    if (last?.error) throw new Error(`The harness answered with an error: ${last.text}`);
    return last?.from === "h" && last.text === text && run.turn === "u" ? run : null;
  }, `the answer "${text}"`);
}

/** DTSTART's form of a time: 20261211T090500Z. */
const dtstart = (ms) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

test("attachments, a turn's changes reverted across a restart, a scheduled task, and a permission-mode change", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-e2e-features-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const clock = manualClock(Date.now());
  const due = clock.now() + 5 * 60_000;
  const model = await startScriptedModel({
    models: {
      lead: {
        contextWindow: 32_000,
        maxOutput: 4096,
        script: [
          call("write", { file_path: "a.txt", content: "one" }),
          say("Wrote a.txt."),
          call("write", { file_path: "c.txt", content: "two" }),
          say("Wrote c.txt."),
          call("schedule_create", { title: "Check the build", prompt: "Check the build.", rrule: `DTSTART:${dtstart(due)}\nRRULE:FREQ=DAILY;COUNT=1`, target: "this_session" }),
          say("Scheduled."),
          say("Build checked."),
          call("write", { file_path: "b.txt", content: "three" }),
          say("Could not."),
        ],
      },
    },
    routes: [{ match: isTitle, respond: say("Working") }],
  });
  t.after(() => model.close());
  const turns = () => model.requestsFor("lead").filter((request) => !isTitle(request));

  let server = await startWebServer({ home, port: 0, clock });
  t.after(() => server.close());
  let api = client(server);
  const { run } = await launch(api, model, {
    tools: [WRITE, SCHEDULE],
    // The agent starts allowed everything, and no rule of its own overrides a mode the user sets later.
    options: { "permission-modes": { permissionMode: "full", sessionModeOverride: true }, "permission-rules": { permissionRules: [] }, "media-in-context": { imagesForTextOnlyModels: "placeholder" }, scheduling: { agentWakeups: true } },
  });

  // A message's files reach the model: a text file's text, and an image (by name, to a model that cannot see).
  const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Write a.txt from my notes.", files: [{ name: "notes.txt", text: "The code is ZEPHYR-42." }], images: [{ name: "pixel.png", mimeType: "image/png", data: pixel }] });
  await answered(api, run.id, "Wrote a.txt.");
  const first = JSON.stringify(turns()[0].body.messages);
  assert.ok(first.includes("ZEPHYR-42"), "the attached file's text reached the model");
  assert.ok(first.includes("pixel.png"), "the attached image reached the model");

  // A second turn writes c.txt; its changes are listed, and reverting to before it takes them back.
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Write c.txt." });
  const second = await answered(api, run.id, "Wrote c.txt.");
  const environment = (await api("GET", "/api/environments")).environments.find((item) => item.id === run.environmentId);
  const command = (name, params = {}) => api("POST", `/api/runs/${run.id}/nodes/h/command`, { name, params }).then((answer) => answer.result);
  const changes = await command("file-changes");
  const turnOfC = changes.turns.find((turn) => turn.files.some((file) => file.path === "c.txt"));
  assert.ok(turnOfC, `c.txt is listed among the turns' changes: ${JSON.stringify(changes.turns)}`);
  const dry = await command("file-revert", { turn: turnOfC.turn, dryRun: true });
  assert.ok(JSON.stringify(dry).includes("c.txt"), "the dry run names c.txt");
  assert.equal(await readFile(join(environment.folder, "c.txt"), "utf8"), "two", "a dry run changes nothing");
  await command("file-revert", { turn: turnOfC.turn });
  await assert.rejects(stat(join(environment.folder, "c.txt")), "the revert removed c.txt");
  assert.equal(await readFile(join(environment.folder, "a.txt"), "utf8"), "one");
  const branched = await until(async () => {
    const current = (await api("GET", "/api/runs")).runs.find((item) => item.id === run.id);
    return current.sessions.h !== second.sessions.h ? current : null;
  }, "the run to save the branch the revert made");

  // After a restart, the conversation goes on from before the reverted turn; the agent schedules a task.
  await server.close();
  server = await startWebServer({ home, port: 0, clock });
  api = client(server);
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Are you there? Schedule a check of the build." });
  const scheduled = await answered(api, run.id, "Scheduled.");
  assert.equal(scheduled.sessions.h, branched.sessions.h);
  const third = turns()[4];
  assert.ok(lastUserText(third).includes("Are you there?"));
  assert.ok(JSON.stringify(third.body.messages).includes("Write a.txt from my notes."), "the turn before the revert is there");
  assert.ok(!JSON.stringify(third.body.messages).includes("Write c.txt."), "the reverted turn is not");
  const [task] = (await api("GET", "/api/schedules")).schedules;
  assert.deepEqual([task.title, task.run.id, task.harness.node], ["Check the build", run.id, "h"]);

  // The task comes due while the run is paused: nothing runs. Resumed, the open node takes it, and its answer
  // reaches the run, naming the schedule.
  await api("POST", `/api/runs/${run.id}/pause`);
  const before = turns().length;
  clock.advance(6 * 60_000);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(turns().length, before, "a paused run's harness does not take the task");
  assert.equal((await api("GET", "/api/schedules")).schedules[0].due.length, 1, "the task waits");
  await api("POST", `/api/runs/${run.id}/resume`);
  const checked = await answered(api, run.id, "Build checked.");
  const [asked, reply] = checked.messages.slice(-2);
  assert.equal(asked.scheduled.title, "Check the build");
  assert.deepEqual([reply.unasked, reply.scheduled.title], [true, "Check the build"]);

  // A permission-mode change takes effect on the next call: in read-only, the write is refused.
  await command("permission-mode", { mode: "read-only" });
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Write b.txt." });
  await answered(api, run.id, "Could not.");
  const refused = toolResults(turns().at(-1));
  assert.ok(refused.length && !/success|wrote|written/i.test(refused.at(-1).text), `the write was refused: ${JSON.stringify(refused)}`);
  await assert.rejects(stat(join(environment.folder, "b.txt")), "b.txt was not written");
  model.assertDone();
});

test("a harness with an MCP server and an embeddings model opens, and its agent calls a tool of each", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-e2e-mcp-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const model = await startScriptedModel({
    models: {
      lead: { contextWindow: 32_000, maxOutput: 4096, script: [call("embed", { texts: ["whales sing"] }), call("mcp__store__show_env", {}), say("Both worked.")] },
      bge: { script: [] },
    },
    routes: [{ match: isTitle, respond: say("Working") }],
  });
  t.after(() => model.close());
  const server = await startWebServer({ home, port: 0 });
  t.after(() => server.close());
  const api = client(server);
  const { run, harness } = await launch(api, model, {
    tools: [EMBED],
    options: { mcp: { mcpToolLoading: "eager", mcpApproval: "never" } },
    harness: (provider) => ({
      services: { embeddings: { providerId: provider.id, modelId: "bge" } },
      mcpServers: [{ name: "store", transport: "stdio", command: process.execPath, args: [FIXTURE, "stdio"], env: { FIXTURE_SECRET: "from-the-web" } }],
    }),
  });
  assert.deepEqual(harness.mcpServers[0].secrets.env, ["FIXTURE_SECRET"]);
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Embed, then ask the store." });
  await answered(api, run.id, "Both worked.");
  const requests = model.requestsFor("lead").filter((request) => !isTitle(request));
  const embedded = toolResults(requests[1]).at(-1);
  assert.match(embedded.text, /"dimensions"/, `embed answered with vectors: ${embedded.text}`);
  const shown = toolResults(requests[2]).at(-1);
  assert.match(shown.text, /from-the-web/, `the MCP server ran and got its secret: ${shown.text}`);
  assert.ok(model.requests.some((request) => request.path.endsWith("/embeddings")), "the embeddings model was asked");
  model.assertDone();
});

test("an agent draws a page with render_html, and the run's journal holds it", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-e2e-page-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const page = "<!doctype html><html><head><title>Hello</title></head><body><p>Hello, whale.</p></body></html>";
  const model = await startScriptedModel({
    models: { lead: { contextWindow: 32_000, maxOutput: 4096, script: [call("render_html", { code: page, title: "Hello" }), say("Drawn.")] } },
    routes: [{ match: isTitle, respond: say("Working") }],
  });
  t.after(() => model.close());
  const server = await startWebServer({ home, port: 0 });
  t.after(() => server.close());
  const api = client(server);
  const { run } = await launch(api, model, { tools: [RENDER_HTML] });
  await api("POST", `/api/runs/${run.id}/messages`, { text: "Draw a page." });
  const done = await answered(api, run.id, "Drawn.");
  const shown = done.messages.find((message) => message.show?.kind === "html");
  assert.ok(shown, `the journal holds the page: ${JSON.stringify(done.messages.map((message) => message.text))}`);
  assert.deepEqual([shown.show.title, shown.show.network], ["Hello", false]);
  const response = await fetch(`${server.url}/api/runs/${run.id}/page?id=${shown.show.htmlId}`);
  assert.equal(await response.text(), page);
  assert.equal(response.headers.get("content-security-policy"), "sandbox", "the page is never served as a page of the Web's");
  model.assertDone();
});

test("the effort chosen for a model the user declared to take one reaches the provider, on Chat Completions and on Responses", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-e2e-declared-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const model = await startScriptedModel({
    models: { "invented-thinker": { contextWindow: 32_000, maxOutput: 4096, script: [say("Thought on chat."), say("Thought on responses.")] } },
    routes: [{ match: isTitle, respond: say("Working") }],
  });
  t.after(() => model.close());
  const server = await startWebServer({ home, port: 0 });
  t.after(() => server.close());
  const api = client(server);
  // A custom provider is called on Chat Completions; one of the openai kind, on Responses. The key is a test value.
  const chat = await api("POST", "/api/providers", { kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai" });
  const responses = await api("POST", "/api/providers", { kind: "openai", name: "Scripted Responses", baseURL: model.baseURL, apiKey: "test-key" });
  const listed = (await api("GET", "/api/models")).vendors.flatMap((group) => group.models).find((item) => item.providers.some((serving) => serving.modelId === "invented-thinker"));
  assert.ok(listed.providers.every((serving) => !serving.effort.supportsReasoning), "no table knows the model");
  await api("PUT", "/api/models/settings", { key: listed.key, values: {}, reasoning: "effort" });
  const turns = () => model.requestsFor("invented-thinker").filter((request) => !isTitle(request));

  for (const [provider, text, path] of [[chat, "Thought on chat.", "/v1/chat/completions"], [responses, "Thought on responses.", "/v1/responses"]]) {
    const { run } = await launch(api, model, { tools: [], provider, agentModel: { providerId: provider.id, modelId: "invented-thinker", vendor: listed.vendor, effort: "high" } });
    await api("POST", `/api/runs/${run.id}/messages`, { text: "Think." });
    await answered(api, run.id, text);
    const request = turns().at(-1);
    assert.equal(request.path, path);
    if (path === "/v1/responses") assert.equal(request.body.reasoning?.effort, "high");
    else assert.equal(request.body.reasoning_effort, "high");
  }
  model.assertDone();
});
