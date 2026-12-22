// The runs API drives the harness nodes of a run through the engine, here a stand-in that records what it is asked
// and answers when the test says: opening, answering, steering, interrupting, stopping, interactions, and notices.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { presetValues } from "../../engine/definition/presets.mjs";
import { features } from "../../engine/features/index.mjs";
import { families } from "../../engine/tools/index.mjs";
import { normalizeHarness } from "../public/harness.js";
import { normalizeSwarm } from "../public/swarm.js";
import { normalizeWorkflow } from "../public/workflow.js";
import { CLIENT, cannotStart, createRunNodes, engineNodeId } from "../run-nodes.mjs";
import { modelKey } from "../public/model-key.js";
import { startVersion } from "../training-version.mjs";
import { indexKey } from "../training-store.mjs";
import { OFFLINE_POLICY } from "../public/show-page.js";
import { BOARD_NO_ANSWER, BOARD_RUN_OPTIONS, boardHarness, runsApi } from "../runs-api.mjs";

const PROVIDER = { id: "11111111-1111-4111-8111-111111111111", kind: "custom", name: "Local", baseURL: "http://127.0.0.1:9/v1", apiKey: "", api: "openai" };
const AGENT = { id: "22222222-2222-4222-8222-222222222222", name: "Coder", description: "", toolDescription: "", models: [{ providerId: PROVIDER.id, modelId: "lead", vendor: "Other", effort: null }], prompts: [{ text: "You code." }], tools: ["vendor/deepseek-harness/files/write.json"] };
const SWARM = { id: "33333333-3333-4333-8333-333333333333", ...normalizeSwarm({ name: "Solo", agents: [{ agentId: AGENT.id }] }, new Set([AGENT.id])) };
const HARNESS = { id: "44444444-4444-4444-8444-444444444444", ...normalizeHarness({ name: "Doer", swarmIds: [SWARM.id] }) };
const WORKFLOW = {
  id: "55555555-5555-4555-8555-555555555555",
  ...normalizeWorkflow({
    name: "Chat",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: HARNESS.id, label: "Doer", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "u" },
    ],
  }),
};

/** A node as the engine hands it out, whose turns the test ends with `finish`. */
function standInNode(request) {
  const listeners = new Map();
  const node = {
    id: request.id,
    session: request.session ?? `session-${request.id}`,
    request,
    sent: [],
    steered: [],
    stopped: [],
    answered: [],
    interrupted: 0,
    closed: false,
    pending: [],
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
      return () => listeners.get(type).delete(listener);
    },
    emit(type, data) {
      for (const listener of listeners.get(type) ?? []) listener({ type, at: Date.now(), ...data });
    },
    messages: [],
    commands: [],
    send(message) {
      node.sent.push(message.text);
      node.messages.push(message);
      return new Promise((resolve) => node.pending.push(resolve));
    },
    held: [],
    holdSchedules(held) {
      node.held.push(held);
      return { held };
    },
    async command(name, params) {
      node.commands.push([name, params]);
      if (name === "commands") return { commands: [{ name: "compact", kind: "control", usage: "/compact", description: "Compact the conversation now." }] };
      if (name === "file-revert" && params.turn === 9) throw Object.assign(new Error("An agent is working."), { code: "BUSY" });
      return { ok: true, name };
    },
    finish(fields) {
      node.pending.shift()?.({ text: "", error: false, stopped: false, interrupted: false, reason: "completed", session: node.session, usage: { input: 0, output: 0, cached: 0 }, ...fields });
    },
    async steer(target, text) {
      node.steered.push([target, text]);
      return true;
    },
    async stop(target) {
      node.stopped.push(target);
      return true;
    },
    async interrupt() {
      node.interrupted += 1;
      for (const resolve of node.pending.splice(0)) resolve({ text: "", error: false, stopped: false, interrupted: true, reason: "interrupted", session: node.session });
    },
    answer(id, response) {
      node.answered.push([id, response]);
      node.emit("interaction-closed", { id, outcome: response.choice === "reject" ? "rejected" : "allowed" });
      return true;
    },
    async close() {
      node.closed = true;
      node.emit("closed", { reason: "closed" });
    },
  };
  return node;
}

/** An engine stand-in: the real definition check, and nodes the test drives. */
function standInEngine({ missingSessions = new Set() } = {}) {
  const nodes = [];
  const listeners = new Map();
  const schedules = [];
  const sessions = [];
  return {
    nodes,
    schedules: () => schedules.map((task) => ({ ...task })),
    tasks: schedules,
    sessionList: sessions,
    cancelSchedule: (id) => {
      const at = schedules.findIndex((task) => task.id === id);
      if (at >= 0) schedules.splice(at, 1);
      return { cancelled: at >= 0 };
    },
    async sessions() {
      return sessions;
    },
    on(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
      return () => listeners.get(type).delete(listener);
    },
    emit(type, data) {
      for (const listener of listeners.get(type) ?? []) listener(data);
    },
    tools: () => families.map((family) => ({ id: family.id, title: family.title, tools: family.tools.map((tool) => ({ id: tool.id, needs: tool.needs ?? {} })) })),
    options: () => features.map((feature) => ({ id: feature.id, options: feature.options })),
    check: (definition) => checkDefinition(definition, { features, families }),
    async open(request) {
      if (request.session && missingSessions.has(request.session)) throw Object.assign(new Error("no such session"), { code: "SESSION_UNAVAILABLE" });
      const node = standInNode(request);
      nodes.push(node);
      return node;
    },
  };
}

/** The runs API over a temporary home, the stand-in engine, and saved items the test gives. */
async function setUp(t, { engine = standInEngine(), agents = [AGENT], swarms = [SWARM], workflow = WORKFLOW, workflowOptions = {}, home: given = null, clientTools, showInFileManager, harness = HARNESS, trainings = new Map() } = {}) {
  const home = given ?? (await mkdtemp(join(tmpdir(), "littlewhale-runs-")));
  let writing = Promise.resolve();
  const api = runsApi({
    home,
    readJson: async (req) => req.body ?? null,
    json: (res, status, value) => Object.assign(res, { status, value }),
    // As the server writes its state: a whole file or none. The runs API reads the list outside its queue of
    // writes, so a file written in place could be read empty, and the run it holds taken for gone.
    writeState: async (file, value) => {
      const { mkdir, rename, writeFile } = await import("node:fs/promises");
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(value));
      await rename(`${file}.tmp`, file);
    },
    serialize: (task) => (writing = writing.catch(() => {}).then(task)),
    readWorkflows: async () => [workflow],
    runtimeContext: async () => ({ harnesses: [harness], swarms, agents, providers: [PROVIDER], prompts: new Map(), toolIds: new Map([["vendor/deepseek-harness/files/write.json", "write"]]), modelSettings: {}, env: {}, listings: async () => ({}), workflowOptions, trainings }),
    engine: async () => engine,
    ...(clientTools ? { clientTools } : {}),
    ...(showInFileManager ? { showInFileManager } : {}),
  });
  t.after(async () => {
    await api.closeAll();
    await writing;
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  const call = async (method, url, body) => {
    const res = {};
    await api({ method, body, url }, res, url.split("?")[0]);
    return res;
  };
  const run = async () => (await api.readRuns())[0];
  /** Wait until the saved run satisfies `check`; the runs API answers the engine's events as they come. */
  const until = async (check) => {
    for (const end = Date.now() + 10_000; Date.now() < end; ) {
      const current = await run();
      if (current && check(current)) return current;
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    throw new Error("The run never got there.");
  };
  /** The node last opened, once it has been sent its message. */
  const nodeOpened = async () => {
    for (const end = Date.now() + 10_000; Date.now() < end && !engine.nodes.at(-1)?.sent.length; ) await new Promise((resolve) => setTimeout(resolve, 2));
    return engine.nodes.at(-1);
  };
  const launched = await call("POST", "/api/runs", { workflowId: WORKFLOW.id, name: "Chat", logGroup: { name: "Chat" }, environment: { name: "Chat" } });
  return { api, call, run, until, nodeOpened, engine, home, runId: launched.value.id };
}

test("a message opens the harness's node on the engine, and its answer comes back to the user", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Write a.txt." });
  const node = await s.nodeOpened();
  assert.equal(node.request.id, engineNodeId(s.runId, "h"));
  assert.deepEqual(node.request.client, CLIENT);
  assert.equal(node.request.environment.folder, join(s.home, "environments", "Chat"));
  assert.deepEqual(node.request.definition.agents[0].tools, ["write"]);
  assert.deepEqual(node.sent, ["Write a.txt."]);
  await s.until((run) => run.sessions.h === node.session);
  node.finish({ text: "Written." });
  const answered = await s.until((run) => run.turn === "u");
  assert.deepEqual(answered.messages.map((message) => [message.from, message.text]), [["u", "Write a.txt."], ["h", "Written."]]);
});

test("a node opens on the session the run saved, and starts a new one when that cannot continue", async (t) => {
  const engine = standInEngine({ missingSessions: new Set(["session-gone"]) });
  const s = await setUp(t, { engine });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "One." });
  const first = await s.nodeOpened();
  first.finish({ text: "Done." });
  await s.until((run) => run.turn === "u");
  await s.api.closeAll();
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Two." });
  await s.until(() => engine.nodes.length === 2);
  assert.equal(engine.nodes[1].request.session, first.session);
});

test("the engine's session events go to the node's trace, with a line naming the agent behind each session", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  node.emit("agent", { session: node.session, parent: null, name: "Coder", agentId: AGENT.id, change: "started" });
  node.emit("session", { session: node.session, event: { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } } });
  node.emit("session", { session: node.session, event: { type: "agent/inbox/spliced", seq: 2, time: 2, data: {} } });
  node.finish({ text: "Ok." });
  const run = await s.until((current) => current.turn === "u");
  const trace = (await s.call("GET", `/api/runs/${run.id}/trace?node=h`)).value.events;
  assert.deepEqual(trace.map((line) => line.type), ["littlewhale/agent", "turn/start"]);
  const littlewhale = presetValues(features, "littlewhale");
  const compaction = { auto: littlewhale["compaction-triggers"].autoCompact, strategy: littlewhale["compaction-strategy"].compactionStrategy, thresholdPercent: littlewhale["compaction-triggers"].thresholdPercent };
  assert.deepEqual(trace[0].data, { agentId: AGENT.id, name: "Coder", parent: null, compaction });
  const insight = (await s.call("GET", `/api/runs/${run.id}/insight`)).value;
  assert.equal(insight.nodes.h.agents[0].agentName, "Coder");
});

test("the pictures the agents are shown are kept in the run's logs, listed with who saw them, and served; a restart clears them", async (t) => {
  const engine = standInEngine();
  const id = `sha256:${"a".repeat(64)}`;
  const file = `${"a".repeat(64)}.png`;
  engine.image = async (asked) => (asked === id ? Buffer.from("the picture") : null);
  const s = await setUp(t, { engine });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Look." });
  const node = await s.nodeOpened();
  const event = (session, type, data, time) => node.emit("session", { session, event: { type, seq: time, time, data } });
  const shown = (callId, time) => event("child", "tool/result", { message: { toolCallId: callId, content: [{ type: "text", text: "Page" }, { type: "image", attachment: { attachmentId: id, mediaType: "image/png", width: 4, height: 3 } }] } }, time);
  node.emit("agent", { session: node.session, parent: null, name: "Coder", agentId: AGENT.id, change: "started" });
  node.emit("agent", { session: "child", parent: node.session, name: "Checker", agentId: null, change: "started" });
  event("child", "tool/call", { callId: "c1", name: "browser_screenshot", arguments: "{}" }, 1000);
  shown("c1", 2000);
  // Compaction writes a result again, shortened: the agent is shown nothing new.
  shown("c1", 3000);
  event(node.session, "tool/call", { callId: "c1", name: "read_image", arguments: "{}" }, 4000);
  event(node.session, "tool/result", { message: { toolCallId: "c1", content: [{ type: "image", attachment: { attachmentId: id, mediaType: "image/png", width: 4, height: 3 } }] } }, 5000);
  node.finish({ text: "Seen." });
  await s.until((run) => run.turn === "u");
  const list = async (after = "") => (await s.call("GET", `/api/runs/${s.runId}/pictures${after}`)).value.pictures;
  assert.deepEqual(await list(), [
    { at: "1970-01-01T00:00:02.000Z", node: "h", session: "child", agent: "Checker", tool: "browser_screenshot", file, width: 4, height: 3 },
    { at: "1970-01-01T00:00:05.000Z", node: "h", session: node.session, agent: null, tool: "read_image", file, width: 4, height: 3 },
  ]);
  assert.deepEqual((await list("?after=1")).map((item) => item.tool), ["read_image"]);
  assert.deepEqual(await readdir(join(s.home, "environments", "Chat")), [], "nothing is written where the agents work");
  const sent = { writeHead: (status, headers) => Object.assign(sent, { status, headers }), end: (data) => (sent.data = data) };
  const path = `/api/runs/${s.runId}/picture`;
  await s.api({ method: "GET", url: `${path}?file=${file}` }, sent, path);
  assert.deepEqual([sent.status, sent.headers["content-type"], String(sent.data)], [200, "image/png", "the picture"]);
  for (const other of ["index.jsonl", "../run.json", `${"b".repeat(64)}.png`, ""]) assert.equal((await s.call("GET", `${path}?file=${encodeURIComponent(other)}`)).status, 404, other);
  await s.call("POST", `/api/runs/${s.runId}/restart`);
  assert.deepEqual(await list(), []);
});

test("a steered message reaches the working harness's own agent", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Also b.txt." });
  const queued = (await s.run()).queue[0];
  await s.call("POST", `/api/runs/${s.runId}/queue/${queued.id}/steer`);
  assert.deepEqual(node.steered, [["lead", "Also b.txt."]]);
  const run = await s.run();
  assert.deepEqual([run.queue, run.messages.at(-1).steer], [[], true]);
});

test("an interrupt stops the harness and keeps its node; the turn comes back to the user", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  await s.until((run) => run.sessions.h);
  const answer = await s.call("POST", `/api/runs/${s.runId}/interrupt`);
  assert.equal(answer.value.turn, "u");
  assert.equal(answer.value.messages.at(-1).text, "Stopped by the user.");
  assert.deepEqual([node.interrupted, node.closed], [1, false]);
  // The next message goes to the same node.
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Again." });
  assert.equal(s.engine.nodes.length, 1);
  assert.deepEqual(node.sent, ["Go.", "Again."]);
});

test("stopping the harness's own agent ends its work, and its answer says it was stopped", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  await s.until((run) => run.sessions.h);
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/nodes/h/stop`, {})).status, 200);
  assert.deepEqual(node.stopped, [node.session]);
  node.finish({ text: "Half", stopped: true, reason: "stopped" });
  const run = await s.until((current) => current.turn === "u");
  assert.deepEqual([run.messages.at(-1).text, run.messages.at(-1).stopped], ["Half\n\n(Stopped by the user.)", true]);
});

test("an approval is held by the run, listed, answered, and marked once answered", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  node.emit("interaction", { id: "i1", kind: "approval", session: node.session, parent: null, agent: AGENT.id, tool: "write", reason: "write wants to reach /etc/x", permission: "external_directory", patterns: ["/etc/x"], always: [], lasts: null, choices: ["once", "always", "reject"], feedback: false, expiresAt: null });
  await s.until((run) => run.interactions.length === 1);
  const listed = (await s.call("GET", `/api/runs/${s.runId}/interactions`)).value.interactions;
  assert.deepEqual(listed.map((item) => [item.id, item.kind, item.agentName, item.tool, item.patterns]), [["x1", "approval", "Coder", "write", ["/etc/x"]]]);
  assert.equal((await s.call("GET", "/api/runs")).value.runs[0].activity.h, "Waiting for your answer");
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/interactions/x1`, { choice: "sometimes" })).status, 400);
  const answered = await s.call("POST", `/api/runs/${s.runId}/interactions/x1`, { choice: "once" });
  assert.equal(answered.status, 200);
  assert.deepEqual(node.answered, [["i1", { choice: "once" }]]);
  const run = await s.until((current) => current.interactions[0].outcome);
  assert.deepEqual([run.interactions[0].outcome, run.interactions[0].answer], ["allowed", { choice: "once" }]);
  assert.deepEqual((await s.call("GET", `/api/runs/${s.runId}/interactions`)).value.interactions, []);
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/interactions/x1`, { choice: "once" })).status, 409);
  // One nobody answers expires, and the run says so.
  node.emit("interaction", { id: "i2", kind: "approval", session: node.session, tool: "bash", choices: ["once", "reject"], expiresAt: "2026-12-11T10:00:00.000Z" });
  await s.until((current) => current.interactions.length === 2);
  node.emit("interaction-closed", { id: "i2", outcome: "expired" });
  const expired = await s.until((current) => current.interactions[1].outcome);
  assert.equal(expired.interactions[1].outcome, "expired");
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/interactions/x2`, { choice: "once" })).status, 409);
});

test("what the engine says about a node shows in the run, once per text", async (t) => {
  const s = await setUp(t, { agents: [{ ...AGENT, tools: [...AGENT.tools, "test/made-up/no-family-tool.json"] }] });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  node.emit("notice", { level: "warn", text: "The provider ignored top_k.", feature: null });
  node.emit("notice", { level: "warn", text: "The provider ignored top_k.", feature: null });
  const said = (run) => run.messages.filter((message) => message.notice);
  const run = await s.until((current) => said(current).length === 2);
  assert.deepEqual(
    said(run).map((message) => [message.from, message.notice, message.text]),
    [
      ["h", "info", "Coder: the engine does not run no_family_tool yet, so it is left out."],
      ["h", "warn", "The provider ignored top_k."],
    ],
  );
});

test("a harness whose definition has problems says them all in the chat", async (t) => {
  const s = await setUp(t, { agents: [{ ...AGENT, models: [] }] });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const run = await s.until((current) => current.turn === "u");
  const answer = run.messages.at(-1);
  assert.equal(answer.error, true);
  assert.match(answer.text, /^This harness cannot start: its definition has \d+ problems?\./);
  assert.equal(s.engine.nodes.length, 0);
  assert.equal(cannotStart([{ path: "agents[0].models", message: "Give it a model." }]), "This harness cannot start: its definition has 1 problem.\n- `agents[0].models`: Give it a model.");
});

test("a node opened for a run gives its agents without a model the workflow's model, the one kept when it opens", async (t) => {
  const workflowOptions = { [WORKFLOW.id]: { model: { providerId: PROVIDER.id, modelId: "first", name: "First", vendor: "Other", providerName: "Local", effort: null } } };
  const s = await setUp(t, { agents: [{ ...AGENT, models: [] }], workflowOptions });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "One." });
  const first = await s.nodeOpened();
  assert.deepEqual(first.request.definition.agents[0].models.map((model) => model.modelId), ["first"]);
  first.finish({ text: "Done." });
  await s.until((run) => run.turn === "u");
  // A change applies to the next conversation: the node opened afterwards gets the new model.
  workflowOptions[WORKFLOW.id].model = { ...workflowOptions[WORKFLOW.id].model, modelId: "second" };
  await s.api.closeAll();
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Two." });
  await s.until(() => s.engine.nodes.length === 2);
  assert.deepEqual(s.engine.nodes[1].request.definition.agents[0].models.map((model) => model.modelId), ["second"]);
});

test("stopping a run closes its nodes", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  await s.until((run) => run.sessions.h);
  await s.call("POST", `/api/runs/${s.runId}/stop`);
  assert.equal(node.closed, true);
  const events = (await readFile(join(s.home, "logs", "Chat", s.runId, "events.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line).event);
  assert.ok(events.includes("stop"));
});

test("a message's images and text files reach the node, and the run keeps what they were", async (t) => {
  const s = await setUp(t);
  const png = Buffer.from("not really a png").toString("base64");
  const sent = await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Look.", images: [{ name: "a.png", mimeType: "image/png", data: png }], files: [{ name: "notes.txt", text: "The code is 42." }] });
  assert.equal(sent.status, 200, JSON.stringify(sent.value));
  const node = await s.nodeOpened();
  assert.deepEqual(node.messages[0].images, [{ data: png, mimeType: "image/png", name: "a.png" }]);
  assert.deepEqual(node.messages[0].files, [{ name: "notes.txt", text: "The code is 42." }]);
  assert.deepEqual((await s.run()).messages[0].attachments.map((item) => [item.name, item.kind]), [["a.png", "image"], ["notes.txt", "text"]]);
  const refused = await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "And this.", images: [{ name: "doc.pdf", mimeType: "application/pdf", data: png }] });
  assert.equal(refused.status, 400);
  assert.match(refused.value.error, /doc\.pdf is neither an image .* nor a text file/);
});

test("the files a tool shows go to the journal and open from the environment, and a lead that moves to another session is saved there", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Plot it." });
  const node = await s.nodeOpened();
  // What the python tool shows of a plot it saved: the engine's one shape of a shown file, its path absolute.
  const folder = await realpath(join(s.home, "environments", "Chat"));
  await writeFile(join(folder, "plot.png"), "png-bytes!");
  node.emit("show", { session: node.session, what: "file", files: [{ path: join(folder, "plot.png"), mediaType: "image/png", description: null, size: 10 }] });
  node.emit("lead-session", { session: "branch-1", previous: node.session });
  const run = await s.until((current) => current.messages.some((message) => message.show) && current.sessions.h === "branch-1");
  const [shown] = run.messages.find((message) => message.show).show.files;
  assert.deepEqual(shown, { path: "plot.png", mediaType: "image/png", size: 10 });
  const url = `/api/runs/${s.runId}/file?path=${encodeURIComponent(shown.path)}`;
  const res = { writeHead(status, headers) { Object.assign(this, { status, headers }); }, end(data) { this.body = data; } };
  await s.api({ method: "GET", url }, res, url.split("?")[0]);
  assert.equal(res.status, 200);
  assert.equal(res.headers["content-type"], "image/png");
  assert.equal(String(res.body), "png-bytes!");
});

/** A run whose harness presented `files` (paths in its environment, or absolute), and how the test asks about them. */
async function presented(t, files, options = {}) {
  const s = await setUp(t, options);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Make it." });
  const node = await s.nodeOpened();
  const folder = await realpath(join(s.home, "environments", "Chat"));
  node.emit("show", { session: node.session, what: "file", files: files.map((path) => ({ path: resolve(folder, path), mediaType: "text/html", description: null, size: 1 })) });
  const message = (await s.until((current) => current.messages.some((item) => item.show))).messages.find((item) => item.show);
  const send = async (request) => {
    const res = { writeHead(status, headers) { Object.assign(this, { status, headers }); }, end(data) { this.value = String(data); } };
    await s.api(request, res, request.url.split("?")[0]);
    return res;
  };
  const page = (file = 0, id = message.id) => send({ method: "GET", url: `/api/runs/${s.runId}/page?message=${id}&file=${file}` });
  const openFolder = (body = {}, { origin = "http://127.0.0.1:5173", host = "127.0.0.1:5173", remote = "127.0.0.1" } = {}) =>
    send({ method: "POST", url: `/api/runs/${s.runId}/folder`, body: { message: message.id, file: 0, ...body }, headers: { host, ...(origin ? { origin } : {}) }, socket: { remoteAddress: remote, localAddress: "127.0.0.1" } });
  return { ...s, folder, message, page, openFolder };
}

test("a presented page is read from its file as it is now, sandboxed, without network unless its code reaches it", async (t) => {
  const s = await presented(t, ["game.html", "notes.txt", "/etc/hosts"]);
  await writeFile(join(s.folder, "game.html"), "<h1>One</h1>");
  await writeFile(join(s.folder, "notes.txt"), "notes");
  const first = await s.page();
  assert.deepEqual([first.status, first.value, first.headers["content-type"]], [200, "<h1>One</h1>", "text/html; charset=utf-8"]);
  assert.equal(first.headers["content-security-policy"], `sandbox allow-scripts; ${OFFLINE_POLICY}`);
  assert.equal(first.headers["x-littlewhale-network"], "false");
  await writeFile(join(s.folder, "game.html"), "<script>fetch('https://example.com')</script>");
  const second = await s.page();
  assert.equal(second.headers["content-security-policy"], "sandbox allow-scripts");
  assert.equal(second.headers["x-littlewhale-network"], "true");
  assert.equal((await s.page(1)).status, 404, "a text file is not a page");
  assert.equal((await s.page(2)).status, 404, "a file outside the environment is not served");
  assert.equal((await s.page(9)).status, 404);
  assert.equal((await s.page(0, "m999")).status, 404);
  await writeFile(join(s.folder, "game.html"), "x".repeat(2 * 1024 * 1024 + 1));
  assert.equal((await s.page()).status, 413);
});

test("the folder of a presented file opens at the user's click, found from the run and not from the request", async (t) => {
  const shown = [];
  const s = await presented(t, ["out/game.html"], { showInFileManager: async (file) => (shown.push(file), { opened: true }) });
  await mkdir(join(s.folder, "out"));
  await writeFile(join(s.folder, "out", "game.html"), "<h1>Hi</h1>");
  const answer = await s.openFolder({ path: "/etc", folder: "/etc" });
  assert.deepEqual([answer.status, answer.value], [200, { folder: join(s.folder, "out") }]);
  assert.deepEqual(shown, [join(s.folder, "out", "game.html")]);
});

test("a folder is not opened for another site, a sandboxed page, or a file that is not the run's to show", async (t) => {
  const s = await presented(t, ["game.html", "/etc/hosts", "gone.html", "link/secret.html"], { showInFileManager: () => assert.fail("nothing opens") });
  const away = await mkdtemp(join(tmpdir(), "littlewhale-away-"));
  t.after(() => rm(away, { recursive: true, force: true }));
  await writeFile(join(s.folder, "game.html"), "<h1>Hi</h1>");
  await writeFile(join(away, "secret.html"), "secret");
  await symlink(away, join(s.folder, "link"));
  for (const origin of [null, "null", "https://evil.example", "http://127.0.0.1:9999"]) {
    const refused = await s.openFolder({}, { origin });
    assert.equal(refused.status, 403, String(origin));
    assert.equal(refused.value.folder, undefined);
  }
  for (const file of [1, 2, 3, 4, -1, "0", "__proto__", null]) assert.equal((await s.openFolder({ file })).status, 404, String(file));
  assert.equal((await s.openFolder({ message: "m999" })).status, 404);
  assert.equal((await s.page(3)).status, 404, "a link that leaves the environment is not followed");
});

test("a server that cannot open a file manager, or a user on another computer, gets the folder to copy", async (t) => {
  const s = await presented(t, ["game.html"], { showInFileManager: async () => ({ error: "This computer has no desktop to open a folder on." }) });
  await writeFile(join(s.folder, "game.html"), "<h1>Hi</h1>");
  const headless = await s.openFolder();
  assert.deepEqual([headless.status, headless.value], [501, { error: "This computer has no desktop to open a folder on.", folder: s.folder }]);
  const remote = await s.openFolder({}, { origin: "http://10.0.0.2:5173", host: "10.0.0.2:5173", remote: "10.0.0.9" });
  assert.equal(remote.status, 501);
  assert.match(remote.value.error, /another computer/);
  assert.equal(remote.value.folder, s.folder);
});

test("a chart, a page, and files given by absolute paths are kept with the run's journal", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Show me." });
  const node = await s.nodeOpened();
  const folder = await realpath(join(s.home, "environments", "Chat"));
  const spec = { type: "bar", data: { labels: ["a"], datasets: [{ data: [1] }] } };
  node.emit("show", { session: node.session, what: "chart", call: "c1", library: "chart.js@4", title: "Sales", description: null, spec });
  node.emit("show", { session: node.session, what: "html", call: "c2", title: "Game", html: "<!doctype html><p>hi</p>", sandbox: "allow-scripts", network: false });
  node.emit("show", { session: node.session, what: "file", files: [{ path: join(folder, "out", "song.mp3"), mediaType: "audio/mpeg" }, { path: "/etc/hosts", mediaType: "text/plain" }] });
  const run = await s.until((current) => current.messages.filter((message) => message.show).length === 3);
  const shows = Object.fromEntries(run.messages.filter((message) => message.show).map((message) => [message.show.kind, message.show]));
  assert.deepEqual(shows.chart, { kind: "chart", title: "Sales", description: null, spec });
  assert.deepEqual([shows.html.title, shows.html.network], ["Game", false]);
  assert.equal(await readFile(join(s.home, "logs", "Chat", s.runId, "shows", `${shows.html.htmlId}.html`), "utf8"), "<!doctype html><p>hi</p>");
  assert.deepEqual(shows.file.files, [{ path: join("out", "song.mp3"), mediaType: "audio/mpeg" }, { path: "/etc/hosts", mediaType: "text/plain", outside: true }]);
});

test("a plan handed to a new session: the node goes on in a new conversation that starts with it", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Plan a page." });
  const first = await s.nodeOpened();
  await s.until((run) => run.sessions.h === first.session);
  first.emit("feature", { feature: "plan-mode", name: "plan-handover", data: { feature: "plan-mode", session: first.session, text: "Implement the plan in .littlewhale/plans/p.md." } });
  first.finish({ text: "" });
  await s.until(() => s.engine.nodes.length === 2 && s.engine.nodes[1].sent.length);
  const second = s.engine.nodes[1];
  assert.equal(first.closed, true);
  assert.equal(second.request.session, undefined, "a new conversation");
  assert.deepEqual(second.sent, ["Implement the plan in .littlewhale/plans/p.md."]);
  second.finish({ text: "Built it." });
  const run = await s.until((current) => current.turn === "u");
  assert.equal(run.sessions.h, second.session);
  assert.ok(run.messages.some((message) => message.notice && /goes on in a new conversation/.test(message.text)));
  assert.equal(run.messages.at(-1).text, "Built it.");
});

test("a plan handed to a new session follows the node's plan arrows, and the node keeps its conversation", async (t) => {
  const workflow = {
    ...WORKFLOW,
    ...normalizeWorkflow({
      name: "Chat",
      startId: "u",
      nodes: [...WORKFLOW.nodes, { id: "c", kind: "harness", harnessId: HARNESS.id, label: "Builder", x: 400, y: 0 }],
      edges: [...WORKFLOW.edges, { from: "h", to: "c", on: "plan" }, { from: "c", to: "u" }],
    }),
  };
  const s = await setUp(t, { workflow });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Plan a page." });
  const planner = await s.nodeOpened();
  await s.until((run) => run.sessions.h === planner.session);
  planner.emit("feature", { feature: "plan-mode", name: "plan-handover", data: { feature: "plan-mode", session: planner.session, text: "Implement the plan in .littlewhale/plans/p.md." } });
  planner.finish({ text: "" });
  await s.until(() => s.engine.nodes.length === 2 && s.engine.nodes[1].sent.length);
  const builder = s.engine.nodes[1];
  assert.equal(planner.closed, false, "the planner keeps its conversation");
  assert.deepEqual(builder.sent, ["Implement the plan in .littlewhale/plans/p.md."]);
  const handed = (await s.until((run) => run.waitingOn.includes("c"))).messages.find((message) => message.handover);
  assert.deepEqual([handed.from, handed.to], ["h", ["c"]]);
  builder.finish({ text: "Built it." });
  const run = await s.until((current) => current.turn === "u");
  assert.equal(run.messages.at(-1).text, "Built it.");
});

/** The events of a turn of the lead nobody in the run asked for. */
function unaskedTurn(node, { source = null, text }) {
  node.emit("session", { session: node.session, event: { type: "turn/start", seq: 1, time: 1, data: {} } });
  node.emit("session", { session: node.session, event: { type: "user/message", seq: 2, time: 2, data: { id: "u1", content: [{ type: "text", text: "Check the build." }], ...(source ? { source } : {}) } } });
  node.emit("session", { session: node.session, event: { type: "assistant/message", seq: 3, time: 3, data: { message: { content: [{ type: "text", text }] } } } });
  node.emit("session", { session: node.session, event: { type: "turn/end", seq: 4, time: 4, data: { reason: { kind: "completed" } } } });
}

test("a scheduled task delivered to the open node shows which schedule sent it, and its answer follows the arrows", async (t) => {
  const engine = standInEngine();
  engine.tasks.push({ id: "sched-1", title: "Check the build", prompt: "Check the build.", status: "active", due: [], history: [] });
  const s = await setUp(t, { engine });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  node.finish({ text: "Scheduled." });
  await s.until((run) => run.turn === "u");
  unaskedTurn(node, { source: { kind: "littlewhale-scheduling", summary: "Scheduled task sched-1" }, text: "The build passes." });
  const run = await s.until((current) => current.messages.at(-1).text === "The build passes.");
  const [asked, answer] = run.messages.slice(-2);
  assert.deepEqual([asked.scheduled, asked.text], [{ id: "sched-1", title: "Check the build" }, "Check the build."]);
  assert.deepEqual([answer.from, answer.to, answer.unasked, answer.scheduled], ["h", ["u"], true, { id: "sched-1", title: "Check the build" }]);
  assert.equal(run.turn, "u");
});

test("a task due while no node holds its session opens it; one for a new session goes into the node's own; an ended run's waits", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  node.finish({ text: "Ok." });
  await s.until((run) => run.turn === "u");
  await s.api.closeAll();
  s.engine.emit("schedule-due", { schedule: { id: "sched-2", title: "Ping" }, node: engineNodeId(s.runId, "h"), session: node.session, scheduledAt: "2026-12-11T09:05:00.000Z", text: "Ping." });
  await s.until(() => s.engine.nodes.length === 2);
  assert.equal(s.engine.nodes[1].request.session, node.session, "the node opens on the task's session, which takes it");
  s.engine.emit("schedule-due", { schedule: { id: "sched-3", title: "Fresh" }, node: engineNodeId(s.runId, "h"), session: null, scheduledAt: "2026-12-11T09:06:00.000Z", text: "Start fresh." });
  for (const end = Date.now() + 10_000; Date.now() < end && !s.engine.nodes[1].sent.length; ) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.deepEqual(s.engine.nodes[1].sent, ["Start fresh."]);
  unaskedTurn(s.engine.nodes[1], { text: "Fresh done." });
  const run = await s.until((current) => current.messages.at(-1).text === "Fresh done.");
  assert.equal(run.messages.at(-2).scheduled.title, "Fresh");
  // Once the run has stopped, a task still due waits for it, and says so.
  await s.call("POST", `/api/runs/${s.runId}/stop`);
  s.engine.tasks.push({ id: "sched-4", title: "Later", prompt: "Later.", status: "active", session: node.session, due: ["2026-12-11T10:00:00.000Z"], history: [] });
  const listed = (await s.call("GET", "/api/schedules")).value.schedules;
  assert.deepEqual([listed[0].run.id, listed[0].harness.node, listed[0].waitingForRun], [s.runId, "h", true]);
  assert.deepEqual((await s.call("DELETE", "/api/schedules/sched-4")).value, { cancelled: true });
});

test("a command a feature offers runs on the harness node, naming its session", async (t) => {
  const s = await setUp(t);
  const answered = await s.call("POST", `/api/runs/${s.runId}/nodes/h/command`, { name: "permission-mode", params: { mode: "read-only" } });
  assert.equal(answered.status, 200, JSON.stringify(answered.value));
  const node = s.engine.nodes[0];
  assert.deepEqual(node.commands[0], ["permission-mode", { mode: "read-only", session: node.session }]);
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/nodes/h/command`, { name: "shutdown" })).status, 400);
  const busy = await s.call("POST", `/api/runs/${s.runId}/nodes/h/command`, { name: "file-revert", params: { turn: 9 } });
  assert.deepEqual([busy.status, busy.value.code], [409, "BUSY"]);
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/nodes/h/command`, { name: "commands" })).value.result.commands[0].name, "compact");
});

test("a research run's start and report show in the journal", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Research whales." });
  const node = await s.nodeOpened();
  node.emit("feature", { feature: "deep-research-mode", name: "research", data: { feature: "deep-research-mode", phase: "started", question: "How do whales sing?" } });
  node.emit("feature", { feature: "deep-research-mode", name: "research", data: { feature: "deep-research-mode", phase: "finished", status: "completed", text: "They sing at dawn." } });
  const run = await s.until((current) => current.messages.filter((message) => message.notice).length === 2);
  assert.deepEqual(run.messages.filter((message) => message.notice).map((message) => message.text), ["Researching: How do whales sing?", "**Research report**\n\nThey sing at dawn."]);
});

test("the statistics say what the run, each harness node, and each agent cost, and the agent's conversation title", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  node.emit("agent", { session: node.session, parent: null, name: "Coder", agentId: AGENT.id, change: "started" });
  node.emit("session", { session: node.session, event: { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } } });
  node.finish({ text: "Ok." });
  await s.until((run) => run.turn === "u");
  const totals = (cost) => ({ requests: 2, tokens: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 0 }, cost, unpriced: cost === null ? ["local/lead"] : [], estimated: 0 });
  s.engine.sessionList.push({ id: node.session, title: "Writing files", cost: { ...totals(0.25), own: totals(0.25), all: totals(0.5) } });
  const insight = (await s.call("GET", `/api/runs/${s.runId}/insight`)).value;
  assert.equal(insight.nodes.h.cost.cost, 0.5);
  assert.equal(insight.nodes.h.agents[0].cost.cost, 0.25);
  assert.equal(insight.nodes.h.agents[0].title, "Writing files");
  assert.equal(insight.cost.cost, 0.5);
});

test("a paused run holds its nodes' scheduled tasks; resumed, a task's turn runs and its answer reaches the run", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  node.finish({ text: "Ok." });
  await s.until((run) => run.turn === "u");
  await s.call("POST", `/api/runs/${s.runId}/pause`);
  assert.deepEqual(node.held, [true]);
  // A node opened while the run is paused is held too.
  await s.api.closeAll();
  await s.call("POST", `/api/runs/${s.runId}/nodes/h/command`, { name: "cost" });
  assert.deepEqual(s.engine.nodes[1].held, [true]);
  await s.call("POST", `/api/runs/${s.runId}/resume`);
  assert.deepEqual(s.engine.nodes[1].held, [true, false]);
  unaskedTurn(s.engine.nodes[1], { source: { kind: "littlewhale-scheduling", summary: "Scheduled task sched-9" }, text: "Done after resume." });
  const run = await s.until((current) => current.messages.at(-1).text === "Done after resume.");
  assert.equal(run.messages.at(-1).unasked, true);
});

test("an arrow that starts a new conversation closes the node, sets its trace aside, and opens it on a new session", async (t) => {
  const { readdir } = await import("node:fs/promises");
  const loop = { id: WORKFLOW.id, ...normalizeWorkflow({ name: "Loop", startId: "h", nodes: [{ id: "h", kind: "harness", harnessId: HARNESS.id, label: "Doer", x: 0, y: 0 }], edges: [{ from: "h", to: "h", fresh: true }] }) };
  const engine = standInEngine();
  const open = engine.open;
  let opened = 0;
  engine.open = async (request) => {
    const node = await open(request);
    node.session = request.session ?? `fresh-${++opened}`;
    return node;
  };
  const s = await setUp(t, { engine, workflow: loop });
  const first = await s.nodeOpened();
  first.emit("session", { session: first.session, event: { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } } });
  first.finish({ text: "Cycle 1 done." });
  await s.until((run) => run.sessions.h === "fresh-2");
  const second = await s.nodeOpened();
  assert.equal(first.closed, true);
  assert.equal(second.request.session, undefined, "the new conversation continues no session");
  assert.deepEqual(second.sent, ["Cycle 1 done."]);
  const folder = join(s.home, "logs", "Chat", s.runId);
  assert.deepEqual(await readdir(join(folder, "conversations", "h")), ["1.trace.jsonl"]);
  assert.deepEqual((await s.call("GET", `/api/runs/${s.runId}/trace?node=h`)).value.events, [], "the trace holds the new conversation only");
  // Three errors in a row pause the loop, and hold its scheduled tasks.
  second.finish({ text: "No credit.", error: true });
  const third = await (async () => {
    await s.until((run) => run.sessions.h === "fresh-3");
    return s.nodeOpened();
  })();
  third.finish({ text: "No credit.", error: true });
  await s.until((run) => run.sessions.h === "fresh-4");
  const fourth = await s.nodeOpened();
  fourth.finish({ text: "No credit.", error: true });
  const paused = await s.until((run) => run.status === "paused");
  assert.equal(paused.messages.at(-1).text, "Paused: three answers in a row were errors. Resume the run to try again.");
  assert.deepEqual(paused.waitingOn, ["h"]);
  // The pause is saved before the node is told to hold its scheduled tasks: wait for that call.
  await eventually(() => fourth.held.length > 0);
  assert.deepEqual(fourth.held, [true]);
  // Resumed, the harness tries again in a new conversation.
  await s.call("POST", `/api/runs/${s.runId}/resume`);
  await s.until((run) => run.sessions.h === "fresh-5");
  assert.deepEqual((await s.nodeOpened()).sent, ["No credit."]);
  await s.call("POST", `/api/runs/${s.runId}/stop`);
});

/** A one-harness loop of fresh arrows over a stand-in engine whose first node's close waits for `release`. */
async function gatedLoop(t, { user = false } = {}) {
  const harness = { id: "h", kind: "harness", harnessId: HARNESS.id, label: "Doer", x: 200, y: 0 };
  const shape = user
    ? { startId: "u", nodes: [{ id: "u", kind: "user", label: "User", x: 0, y: 0 }, harness], edges: [{ from: "u", to: "h" }, { from: "h", to: "h", fresh: true }, { from: "h", to: "u" }] }
    : { startId: "h", nodes: [harness], edges: [{ from: "h", to: "h", fresh: true }] };
  const loop = { id: WORKFLOW.id, ...normalizeWorkflow({ name: "Loop", ...shape }) };
  const engine = standInEngine();
  const open = engine.open;
  let opened = 0;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let closing;
  const closingStarted = new Promise((resolve) => (closing = resolve));
  engine.open = async (request) => {
    const node = await open(request);
    node.session = request.session ?? `fresh-${++opened}`;
    if (opened === 1) {
      const close = node.close;
      node.close = async () => {
        closing();
        await gate;
        return close();
      };
    }
    return node;
  };
  const s = await setUp(t, { engine, workflow: loop });
  if (user) await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Write a.txt." });
  const first = await s.nodeOpened();
  first.finish({ text: "Cycle 1 done." });
  await closingStarted;
  return { ...s, first, release };
}

test("a run stopped while a looping harness starts its new conversation leaves no node open", async (t) => {
  const s = await gatedLoop(t);
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/stop`)).status, 200);
  s.release();
  await s.until((run) => run.status === "stopped");
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(s.engine.nodes.map((node) => node.closed), s.engine.nodes.map(() => true));
});

test("a node opened for a command while a looping harness starts its new conversation is the new one", async (t) => {
  const s = await gatedLoop(t);
  const commanding = s.call("POST", `/api/runs/${s.runId}/nodes/h/command`, { name: "commands" });
  s.release();
  await commanding;
  const second = await s.nodeOpened();
  assert.equal(s.engine.nodes.length, 2);
  assert.equal(second.request.session, undefined, "the cycle continues no earlier session");
  assert.deepEqual(second.sent, ["Cycle 1 done."]);
  await s.call("POST", `/api/runs/${s.runId}/stop`);
});

test("a steer sent while a looping harness starts its new conversation reaches the new conversation", async (t) => {
  const s = await gatedLoop(t, { user: true });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Also b.txt." });
  const queued = (await s.run()).queue?.at(-1);
  assert.ok(queued, "the message waits in the queue");
  const steered = await s.call("POST", `/api/runs/${s.runId}/queue/${queued.id}/steer`);
  assert.equal(steered.status, 200);
  s.release();
  await s.until(() => s.engine.nodes.length === 2 && s.engine.nodes[1].sent.length);
  const second = s.engine.nodes[1];
  assert.equal(second.sent.length, 1);
  assert.match(second.sent[0], /Cycle 1 done\./);
  assert.match(second.sent[0], /Also b\.txt\./);
  await s.call("POST", `/api/runs/${s.runId}/stop`);
});

test("restarting or deleting a run removes the traces of its nodes' earlier conversations", async (t) => {
  const { readdir } = await import("node:fs/promises");
  const s = await gatedLoop(t);
  s.first.emit("session", { session: s.first.session, event: { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } } });
  s.release();
  await s.until((run) => run.sessions.h === "fresh-2");
  const folder = join(s.home, "logs", "Chat", s.runId);
  assert.deepEqual(await readdir(join(folder, "conversations", "h")), ["1.trace.jsonl"]);
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/restart`)).status, 200);
  await assert.rejects(readdir(join(folder, "conversations")), { code: "ENOENT" });
  // A cycle of the restarted run sets a trace aside again; deleting the run removes it.
  await s.until(() => s.engine.nodes.length >= 3 && s.engine.nodes.at(-1).sent.length);
  const node = s.engine.nodes.at(-1);
  node.emit("session", { session: node.session, event: { type: "turn/start", seq: 1, time: 1, data: { turn: 1 } } });
  node.finish({ text: "Again." });
  await s.until(() => s.engine.nodes.at(-1) !== node && s.engine.nodes.at(-1).sent.length);
  assert.deepEqual(await readdir(join(folder, "conversations", "h")), ["1.trace.jsonl"]);
  await s.call("DELETE", `/api/runs/${s.runId}`);
  await assert.rejects(readdir(join(folder, "conversations")), { code: "ENOENT" });
});

// ---- Runs a board launches: linked, quiet, small, resumable ----

const BOARD = "66666666-6666-4666-8666-666666666666";
const LINK = { id: BOARD, ticket: "T-12", arrival: 3, actor: "developer", start: "fresh" };
/**
 * A team as a board's workflow: the board's user gives it a job, and its harness works. In a board's run its answer
 * follows the arrow to the end (run.js, `harnessAnswer`), so the run finishes.
 */
const TEAM = {
  ...WORKFLOW,
  ...normalizeWorkflow({
    name: "Team",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "Board", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: HARNESS.id, label: "Doer", x: 200, y: 0 },
      { id: "e", kind: "user", label: "Done", x: 400, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "e" },
    ],
  }),
};
/** A harness that works on its own answers: three errors in a row pause its run. */
const LOOP = {
  ...WORKFLOW,
  ...normalizeWorkflow({
    name: "Loop",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "Board", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: HARNESS.id, label: "Doer", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "h" },
      { from: "h", to: "u" },
    ],
  }),
};
/** A board's launch of the workflow, with its job. */
const linked = (fields = {}) => ({ workflowId: WORKFLOW.id, name: "T-12 Developer", logGroup: { name: "Board" }, environment: { name: "Board" }, board: LINK, message: { text: "Work on T-12.", context: "Hidden." }, ...fields });
/** Wait until `check` holds. */
const eventually = async (check) => {
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("It never happened.");
};

test("a board launches a run with its job in the same change, and the one-run rule binds only the user's runs", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const own = { workflowId: WORKFLOW.id, name: "Mine", logGroup: { name: "Chat" }, environment: { name: "Chat" } };
  assert.equal((await s.call("POST", "/api/runs", own)).status, 409, "the user's own run is in progress");
  const launched = await s.call("POST", "/api/runs", linked());
  assert.equal(launched.status, 201);
  assert.deepEqual([launched.value.board, launched.value.turn, launched.value.waitingOn], [LINK, null, ["h"]]);
  assert.deepEqual(launched.value.messages.map((message) => [message.from, message.text, message.context]), [["u", "Work on T-12.", "Hidden."]]);
  // The run was never written without its message: its log's first line already has the harness at work.
  const events = (await readFile(join(s.home, "logs", "Board", launched.value.id, "events.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual([events[0].event, events[0].waitingOn], ["launched", ["h"]]);
  const node = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(launched.value.id, "h") && item.sent.length));
  assert.deepEqual(node.sent, ["Work on T-12.\n\nHidden."]);
  // Another board run of the same workflow is the board's business, not this rule's.
  assert.equal((await s.call("POST", "/api/runs", linked({ board: { ...LINK, ticket: "T-13" } }))).status, 201);
  // The run is listed, marked by its link.
  const listed = (await s.call("GET", "/api/runs")).value.runs;
  assert.deepEqual(listed.map((run) => run.board?.ticket ?? null).sort(), ["T-12", "T-13", null].sort());
  // A malformed link or job is refused, and nothing is launched.
  for (const wrong of [{ board: { ...LINK, start: "later" } }, { message: { text: "" } }, { message: { text: "Go.", context: 7 } }, { message: "Go." }]) {
    const refused = await s.call("POST", "/api/runs", linked(wrong));
    assert.equal(refused.status, 400, JSON.stringify(wrong));
    assert.match(refused.value.error, /\./);
  }
  assert.equal((await s.api.readRuns()).length, 3);
});

test("a linked run's swarms keep a memory of the board's own; the user's run keeps the swarm's", async (t) => {
  const s = await setUp(t);
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const mine = await s.nodeOpened();
  const launched = await s.call("POST", "/api/runs", linked());
  const theirs = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(launched.value.id, "h")));
  assert.equal(mine.request.definition.swarms[0].id, SWARM.id);
  assert.equal(theirs.request.definition.swarms[0].id, `${SWARM.id}.${BOARD}`);
});

test("a board's run never turns its message into a file: no limit for pasted text, for the lead and every collaborator; a user's run keeps the harness's", async (t) => {
  const pasting = { ...HARNESS, options: { "attachments-in-context": { attachmentDelivery: "inlineWithPathNote", pastedTextAsFileOverChars: 4000, cutOversizedAttachments: true } } };
  const s = await setUp(t, { harness: pasting });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const mine = await s.nodeOpened();
  const launched = await s.call("POST", "/api/runs", linked());
  const theirs = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(launched.value.id, "h")));
  assert.equal(mine.request.definition.options["attachments-in-context"].pastedTextAsFileOverChars, 4000);
  const options = theirs.request.definition.options["attachments-in-context"];
  assert.deepEqual(options, { attachmentDelivery: "inlineWithPathNote", pastedTextAsFileOverChars: null, cutOversizedAttachments: true });
  // The option is the harness's, for every agent of it: no agent keeps a value of its own.
  for (const own of Object.values(theirs.request.definition.agentOptions ?? {})) assert.equal(own["attachments-in-context"]?.pastedTextAsFileOverChars, undefined);
});

test("a board's harness drops an agent's own value of a board option and keeps the agent's other values", () => {
  const saved = {
    id: "h1",
    options: { "attachments-in-context": { pastedTextAsFileOverChars: 4000, attachmentDelivery: "inline" } },
    agentOptions: { helper: { "attachments-in-context": { pastedTextAsFileOverChars: 4000, attachmentDelivery: "pathNote" } } },
  };
  const opened = boardHarness(saved);
  assert.deepEqual(opened.options["attachments-in-context"], { pastedTextAsFileOverChars: null, attachmentDelivery: "inline" });
  assert.deepEqual(opened.agentOptions.helper["attachments-in-context"], { attachmentDelivery: "pathNote" });
  assert.equal(saved.agentOptions.helper["attachments-in-context"].pastedTextAsFileOverChars, 4000, "the saved harness is not changed");
  assert.deepEqual(Object.keys(BOARD_RUN_OPTIONS), ["attachments-in-context"]);
});

test("a linked run resumes its team's saved session, on a branch when asked, and starts fresh with a note when that cannot be", async (t) => {
  const engine = standInEngine({ missingSessions: new Set(["session-gone"]) });
  const s = await setUp(t, { engine, workflow: TEAM });
  const resumed = await s.call("POST", "/api/runs", linked({ board: { ...LINK, start: "resumed" }, session: { node: "h", id: "session-saved", fork: true } }));
  assert.equal(resumed.status, 201);
  const node = await eventually(() => engine.nodes.find((item) => item.request.id === engineNodeId(resumed.value.id, "h")));
  assert.deepEqual([node.request.session, node.request.fork], ["session-saved", true]);
  assert.equal((await s.api.readRuns()).find((run) => run.id === resumed.value.id).board.start, "resumed");
  // Without fork the node continues the session itself.
  const continued = await s.call("POST", "/api/runs", linked({ board: { ...LINK, ticket: "T-2", start: "resumed" }, session: { node: "h", id: "session-other", fork: false } }));
  const same = await eventually(() => engine.nodes.find((item) => item.request.id === engineNodeId(continued.value.id, "h")));
  assert.deepEqual([same.request.session, "fork" in same.request], ["session-other", false]);
  // A session the engine cannot give back: a new conversation, and the run says it started fresh, and why.
  const gone = await s.call("POST", "/api/runs", linked({ board: { ...LINK, ticket: "T-3", start: "resumed" }, session: { node: "h", id: "session-gone", fork: true } }));
  const fresh = await eventually(() => engine.nodes.find((item) => item.request.id === engineNodeId(gone.value.id, "h")));
  assert.equal(fresh.request.session, undefined);
  const run = await eventually(async () => (await s.api.readRuns()).find((item) => item.id === gone.value.id && item.board.start === "fresh" && item.messages.some((message) => message.notice)));
  assert.match(run.messages.find((message) => message.notice).text, /session-gone could not be continued/);
  // Only a harness of the workflow can be resumed.
  assert.equal((await s.call("POST", "/api/runs", linked({ session: { node: "u", id: "session-saved", fork: false } }))).status, 400);
});

test("the listener hears a linked run pause after errors, and end; never the user's runs, nor an approval or question the server answers", async (t) => {
  const s = await setUp(t, { workflow: LOOP });
  const heard = [];
  s.api.onChange(() => {
    throw new Error("A listener that fails changes nothing.");
  });
  s.api.onChange(({ kind, reason, run }) => heard.push([kind, reason, run.board?.ticket ?? "mine"]));
  // The user's own run comes to their turn: nothing is heard.
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  (await s.nodeOpened()).finish({ text: "Mine." });
  await s.until((run) => run.messages.some((message) => message.text === "Mine."));
  const launched = await s.call("POST", "/api/runs", linked());
  const id = launched.value.id;
  const node = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(id, "h") && item.sent.length));
  // Nobody answers on a board: the server answers at once, and the run never waits on them.
  node.emit("interaction", { id: "i1", kind: "approval", session: node.session, tool: "write", choices: ["once", "reject"], feedback: true });
  node.emit("interaction", { id: "i2", kind: "question", session: node.session, questions: [{ id: "q1", question: "Which?", options: [] }] });
  await eventually(() => node.answered.length === 2);
  assert.deepEqual(node.answered, [["i1", { choice: "reject", feedback: BOARD_NO_ANSWER }], ["i2", { cancelled: true }]]);
  const asked = await eventually(async () => {
    const run = (await s.call("GET", `/api/runs/${id}`)).value;
    return run.interactions?.length === 2 && run.interactions.every((item) => item.outcome) ? run.interactions : null;
  });
  assert.deepEqual(asked.map((item) => [item.kind, item.outcome]), [["approval", "rejected"], ["question", "cancelled"]]);
  assert.deepEqual((await s.call("GET", `/api/runs/${id}/interactions`)).value.interactions, []);
  // Three error answers going round the loop pause the run.
  for (let n = 1; n <= 3; n++) {
    await eventually(() => node.sent.length === n);
    node.finish({ text: "Provider down.", error: true });
  }
  await eventually(() => heard.length === 1);
  assert.equal((await s.call("POST", `/api/runs/${id}/stop`)).status, 200);
  await eventually(() => heard.length === 2);
  assert.deepEqual(heard, [
    ["paused", "errors", "T-12"],
    ["ended", "stopped", "T-12"],
  ]);
});

test("the listener hears a linked run come to the user's turn, and a team's run finish", async (t) => {
  const s = await setUp(t);
  const heard = [];
  s.api.onChange(({ kind, reason }) => heard.push([kind, reason]));
  // The user's own run comes to their turn: nothing is heard.
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  (await s.nodeOpened()).finish({ text: "Mine." });
  await s.until((run) => run.turn === "u" && run.messages.some((message) => message.text === "Mine."));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(heard, []);
  const launched = await s.call("POST", "/api/runs", linked());
  const node = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(launched.value.id, "h") && item.sent.length));
  node.finish({ text: "What now?" });
  await eventually(() => heard.length === 1);
  assert.deepEqual(heard, [["waiting", "turn"]]);
  const team = await setUp(t, { workflow: TEAM });
  const ended = [];
  team.api.onChange(({ kind, reason }) => ended.push([kind, reason]));
  const done = await team.call("POST", "/api/runs", linked());
  const worker = await eventually(() => team.engine.nodes.find((item) => item.request.id === engineNodeId(done.value.id, "h") && item.sent.length));
  await team.api.setOutcome(done.value.id, { workflowId: WORKFLOW.id });
  worker.finish({ text: "Done." });
  await eventually(() => ended.length === 1);
  assert.deepEqual(ended, [["ended", "finished"]]);
});

test("a linked run that has ended is kept with its board, read-only, and the board reads its runs in short", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const launched = await s.call("POST", "/api/runs", linked());
  const id = launched.value.id;
  const node = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(id, "h") && item.sent.length));
  const totals = { requests: 1, tokens: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 0 }, cost: 0.5, unpriced: [], estimated: 0 };
  s.engine.sessionList.push({ id: node.session, cost: { ...totals, own: totals, all: totals } });
  await s.api.setOutcome(id, { workflowId: WORKFLOW.id });
  node.finish({ text: "Done." });
  const file = join(s.home, "boards", BOARD, "runs", `${id}.json`);
  await eventually(async () => !(await s.api.readRuns()).some((run) => run.id === id) && (await readFile(file, "utf8").catch(() => null)));
  // The user's own run stays where it was.
  assert.ok((await s.api.readRuns()).some((run) => run.id === s.runId));
  assert.ok(!(await s.call("GET", "/api/runs")).value.runs.some((run) => run.id === id));
  // By id it is still found, with what it said, and its log is where logs go.
  const one = await s.call("GET", `/api/runs/${id}`);
  assert.deepEqual([one.status, one.value.status, one.value.board, one.value.messages.at(-1).text], [200, "finished", LINK, "Done."]);
  assert.equal((await s.call("GET", `/api/runs/${id}/trace?node=h`)).status, 200);
  assert.ok(await readFile(join(s.home, "logs", "Board", id, "run.json"), "utf8"));
  // Nothing changes it any more, and it is told in a sentence.
  for (const [url, body] of [[`/api/runs/${id}/messages`, { text: "More." }], [`/api/runs/${id}/stop`, undefined]]) {
    const refused = await s.call("POST", url, body);
    assert.equal(refused.status, 409);
    assert.match(refused.value.error, /has ended.*board/);
  }
  // The board's runs: the ended one in short, with what it cost, and the one at work from runs.json.
  const active = await s.call("POST", "/api/runs", linked({ board: { ...LINK, ticket: "T-13", arrival: 4 } }));
  const records = await eventually(async () => {
    const found = await s.api.readBoardRuns(BOARD);
    return found.length === 2 && found.find((record) => record.id === id).tokens ? found : null;
  });
  const ended = records.find((record) => record.id === id);
  assert.deepEqual(Object.keys(ended).sort(), ["active", "actor", "arrival", "cost", "endedAt", "id", "start", "startedAt", "status", "ticket", "tokens"]);
  assert.deepEqual([ended.ticket, ended.arrival, ended.actor, ended.start, ended.status, ended.active, ended.tokens, ended.cost], ["T-12", 3, "developer", "fresh", "finished", false, { input: 10, output: 5 }, 0.5]);
  assert.ok(Date.parse(ended.endedAt) >= Date.parse(ended.startedAt));
  const working = records.find((record) => record.id === active.value.id);
  assert.deepEqual([working.ticket, working.arrival, working.status, working.active, working.endedAt, working.tokens, working.cost], ["T-13", 4, "running", true, null, null, null]);
  assert.deepEqual(await s.api.readBoardRuns("77777777-7777-4777-8777-777777777777"), []);
  assert.deepEqual(await s.api.readBoardRuns("../x"), []);
});

test("a linked run that ended before the server stopped, still in runs.json, is kept with its board at the next start", async (t) => {
  const first = await setUp(t, { workflow: TEAM });
  const launched = await first.call("POST", "/api/runs", linked());
  await first.api.closeAll();
  const stored = JSON.parse(await readFile(join(first.home, "runs.json"), "utf8"));
  stored.runs = stored.runs.map((run) => (run.id === launched.value.id ? { ...run, status: "stopped", waitingOn: [] } : run));
  await writeFile(join(first.home, "runs.json"), JSON.stringify(stored));
  const second = await setUp(t, { workflow: TEAM, home: first.home });
  await eventually(async () => !(await second.api.readRuns()).some((run) => run.id === launched.value.id));
  assert.equal((await second.call("GET", `/api/runs/${launched.value.id}`)).value.status, "stopped");
});

test("at the next start, the environment of a board's run that left runs.json goes with it, and a board's environment no run uses goes too", async (t) => {
  const first = await setUp(t, { workflow: TEAM });
  const launched = await first.call("POST", "/api/runs", linked({ environment: { name: "Board T-12" } }));
  assert.equal(launched.status, 201);
  const environmentId = launched.value.environmentId;
  await first.api.closeAll();
  const stored = JSON.parse(await readFile(join(first.home, "runs.json"), "utf8"));
  stored.runs = stored.runs.map((run) => (run.id === launched.value.id ? { ...run, status: "stopped", waitingOn: [] } : run));
  await writeFile(join(first.home, "runs.json"), JSON.stringify(stored));
  // A board's environment that no run uses, as a crash after the run left runs.json leaves it, and the person's own.
  const places = JSON.parse(await readFile(join(first.home, "environments.json"), "utf8"));
  places.environments.push({ id: "00000000-0000-4000-8000-0000000000e1", name: "Orphan", folder: join(first.home, "orphan"), createdAt: "2026-12-13T10:00:00.000Z", board: BOARD });
  await writeFile(join(first.home, "environments.json"), JSON.stringify(places));
  const second = await setUp(t, { workflow: TEAM, home: first.home });
  await eventually(async () => !(await second.api.readRuns()).some((run) => run.id === launched.value.id));
  await eventually(async () => !(await second.api.readEnvironments()).some((item) => item.board));
  const left = await second.api.readEnvironments();
  assert.ok(!left.some((item) => item.id === environmentId));
  assert.ok(left.some((item) => item.name === "Chat"), "the person's own stays");
});

/** Launch a board's run of TEAM and wait until its harness has its job; returns the run's id and its node. */
async function launchTeam(s, fields = {}) {
  const launched = await s.call("POST", "/api/runs", linked(fields));
  assert.equal(launched.status, 201, JSON.stringify(launched.value));
  const node = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(launched.value.id, "h") && item.sent.length));
  return { id: launched.value.id, node };
}

test("a user's run is launched while a board's run of the same workflow is in progress", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  assert.equal((await s.call("POST", `/api/runs/${s.runId}/stop`)).status, 200);
  await launchTeam(s);
  const own = await s.call("POST", "/api/runs", { workflowId: WORKFLOW.id, name: "Mine again", logGroup: { name: "Chat" }, environment: { name: "Chat" } });
  assert.equal(own.status, 201, own.value.error);
});

test("a team's run a board launched finishes by itself; an answer that is an error comes back to the board's user", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const heard = [];
  s.api.onChange(({ kind, reason, run }) => heard.push([kind, reason, run.board.ticket]));
  const done = await launchTeam(s);
  done.node.finish({ text: "Done." });
  await eventually(() => heard.length === 1);
  const failed = await launchTeam(s, { board: { ...LINK, ticket: "T-13" } });
  failed.node.finish({ text: "Provider down.", error: true });
  await eventually(() => heard.length === 2);
  assert.deepEqual(heard, [
    ["ended", "finished", "T-12"],
    ["waiting", "turn", "T-13"],
  ]);
  assert.equal((await s.api.findRun(done.id)).status, "finished");
});

test("a person's pause of a board's run is heard as theirs, and a board's run cannot be restarted", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const heard = [];
  s.api.onChange(({ kind, reason }) => heard.push([kind, reason]));
  const { id } = await launchTeam(s);
  assert.equal((await s.call("POST", `/api/runs/${id}/pause`)).status, 200);
  await eventually(() => heard.length === 1);
  assert.deepEqual(heard, [["paused", "user"]]);
  const restart = await s.call("POST", `/api/runs/${id}/restart`);
  assert.equal(restart.status, 409);
  assert.match(restart.value.error, /board/);
  const run = await s.api.findRun(id);
  assert.deepEqual([run.messages.length, run.board.start], [1, "fresh"]);
});

test("a board's run kept with its board and still active in runs.json, as a crash between the writes leaves it, is not resumed", async (t) => {
  const first = await setUp(t, { workflow: TEAM });
  const { id } = await launchTeam(first);
  // The state a crash can leave: the kept copy (and its short record) written, runs.json not yet rewritten.
  const stored = JSON.parse(await readFile(join(first.home, "runs.json"), "utf8"));
  const active = stored.runs.find((run) => run.id === id);
  const ended = { ...active, status: "stopped", turn: null, waitingOn: [], replyTo: null };
  const folder = join(first.home, "boards", BOARD, "runs");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, `${id}.json`), JSON.stringify({ run: ended, endedAt: "2026-12-13T10:00:00.000Z", tokens: null, cost: null }));
  const record = { id, ticket: "T-12", arrival: 3, actor: "developer", start: "fresh", status: "stopped", startedAt: active.startedAt, endedAt: "2026-12-13T10:00:00.000Z", tokens: null, cost: null };
  await writeFile(join(folder, "index.json"), JSON.stringify({ runs: [record] }));
  // While both are there, every reader takes the kept copy, and the board sees the run once.
  assert.equal((await first.api.findRun(id)).status, "stopped");
  assert.deepEqual((await first.api.readBoardRuns(BOARD)).map((item) => [item.id, item.status, item.active]), [[id, "stopped", false]]);
  await first.api.closeAll();
  const engine = standInEngine();
  const second = await setUp(t, { workflow: TEAM, home: first.home, engine });
  await eventually(async () => !(await second.api.readRuns()).some((run) => run.id === id));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(!engine.nodes.some((node) => node.request.id === engineNodeId(id, "h")), "the ended run's harness is not sent work again");
  assert.equal((await second.call("GET", `/api/runs/${id}`)).value.status, "stopped");
  assert.deepEqual((await second.api.readBoardRuns(BOARD)).map((item) => item.id), [id]);
});

test("the board reads its runs from short records, not from each whole run", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const heard = [];
  s.api.onChange(({ kind }) => heard.push(kind));
  const { id, node } = await launchTeam(s);
  node.finish({ text: "Done." });
  const file = join(s.home, "boards", BOARD, "runs", `${id}.json`);
  // The end is heard once every write of it is done.
  await eventually(() => heard.includes("ended"));
  await rm(file);
  const records = await s.api.readBoardRuns(BOARD);
  assert.deepEqual(records.map((item) => [item.id, item.ticket, item.status, item.active]), [[id, "T-12", "finished", false]]);
});

test("a board's run that has ended refuses every change with a sentence, and is not deleted", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const { id, node } = await launchTeam(s);
  node.emit("interaction", { id: "i1", kind: "approval", session: node.session, tool: "write", choices: ["once", "reject"] });
  await eventually(async () => (await s.api.findRun(id)).interactions.length === 1);
  assert.equal((await s.call("POST", `/api/runs/${id}/stop`)).status, 200);
  const file = join(s.home, "boards", BOARD, "runs", `${id}.json`);
  await eventually(async () => !(await s.api.readRuns()).some((run) => run.id === id));
  const image = { data: Buffer.from("png").toString("base64"), mimeType: "image/png", name: "a.png" };
  for (const [method, url, body] of [
    ["POST", `/api/runs/${id}/messages`, { text: "More.", images: [image] }],
    ["POST", `/api/runs/${id}/interactions/x1`, { choice: "once" }],
    ["POST", `/api/runs/${id}/nodes/h/command`, { name: "compact" }],
    ["POST", `/api/runs/${id}/nodes/h/import`, { transcript: "{}" }],
    ["POST", `/api/runs/${id}/nodes/h/message`, { text: "Hi." }],
    ["POST", `/api/runs/${id}/interrupt`, undefined],
    ["PATCH", `/api/runs/${id}`, { name: "Renamed" }],
    ["DELETE", `/api/runs/${id}`, undefined],
  ]) {
    const refused = await s.call(method, url, body);
    assert.equal(refused.status, 409, `${method} ${url}`);
    assert.match(refused.value.error ?? "", /has ended.*board/, `${method} ${url}`);
  }
  assert.ok(await readFile(file, "utf8"));
  assert.equal((await s.call("GET", `/api/runs/${id}`)).value.name, "T-12 Developer");
});

test("what a resumed call cost is what it spent, not what its saved session had spent before", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const usage = (input, output, cost) => {
    const totals = { requests: 1, tokens: { input, cacheRead: 0, cacheWrite: 0, output, reasoning: 0 }, cost, unpriced: [], estimated: 0 };
    return { ...totals, own: totals, all: totals };
  };
  s.engine.sessionList.push({ id: "session-saved", cost: usage(100, 50, 2) });
  const environment = (await s.api.readEnvironments())[0];
  const { id, node } = await launchTeam(s, { environment: { id: environment.id }, board: { ...LINK, start: "resumed" }, session: { node: "h", id: "session-saved", fork: false } });
  s.engine.sessionList[0].cost = usage(110, 55, 2.5);
  node.finish({ text: "Done." });
  const record = await eventually(async () => (await s.api.readBoardRuns(BOARD)).find((item) => item.id === id && item.tokens));
  assert.deepEqual([record.tokens, record.cost], [{ input: 10, output: 5 }, 0.5]);
});

test("what a call resumed on a branch cost is the branch's own, which the engine counts alone, even where the saved session is", async (t) => {
  const engine = standInEngine();
  const open = engine.open;
  // As the engine does: a branch is a new session, whose cost counts its own turns only.
  engine.open = async (request) => {
    const node = await open(request);
    if (request.fork) node.session = `branch-of-${request.session}`;
    return node;
  };
  const s = await setUp(t, { workflow: TEAM, engine });
  const usage = (input, output, cost) => {
    const totals = { requests: 1, tokens: { input, cacheRead: 0, cacheWrite: 0, output, reasoning: 0 }, cost, unpriced: [], estimated: 0 };
    return { ...totals, own: totals, all: totals };
  };
  s.engine.sessionList.push({ id: "session-saved", cost: usage(191_468, 50, 2) });
  const environment = (await s.api.readEnvironments())[0];
  const { id, node } = await launchTeam(s, { environment: { id: environment.id }, board: { ...LINK, start: "resumed" }, session: { node: "h", id: "session-saved", fork: true } });
  s.engine.sessionList.push({ id: "branch-of-session-saved", cost: usage(1_000, 20, 0.25) });
  node.finish({ text: "Done." });
  const record = await eventually(async () => (await s.api.readBoardRuns(BOARD)).find((item) => item.id === id && item.tokens));
  assert.deepEqual([record.tokens, record.cost], [{ input: 1_000, output: 20 }, 0.25]);
});

test("a branch the engine refuses as a malformed request is an error, not a fresh start; a session it cannot give back is heard as one", async (t) => {
  const engine = standInEngine({ missingSessions: new Set(["session-gone"]) });
  const open = engine.open;
  engine.open = async (request) => {
    if (request.fork && request.session === "session-bad") throw Object.assign(new Error("fork must be a boolean"), { code: "INVALID_REQUEST" });
    return open(request);
  };
  const s = await setUp(t, { workflow: TEAM, engine });
  const heard = [];
  s.api.onChange(({ kind, reason, run }) => heard.push([kind, reason, run.board.ticket]));
  const bad = await s.call("POST", "/api/runs", linked({ board: { ...LINK, start: "resumed" }, session: { node: "h", id: "session-bad", fork: true } }));
  const run = await eventually(async () => {
    const found = await s.api.findRun(bad.value.id);
    return found.messages.some((message) => message.error) ? found : null;
  });
  assert.match(run.messages.at(-1).text, /fork must be a boolean/);
  assert.equal(run.board.start, "resumed");
  assert.ok(!engine.nodes.some((node) => node.request.id === engineNodeId(bad.value.id, "h")));
  await s.call("POST", "/api/runs", linked({ board: { ...LINK, ticket: "T-2", start: "resumed" }, session: { node: "h", id: "session-gone", fork: true } }));
  await eventually(() => heard.some(([kind]) => kind === "fresh"));
  assert.deepEqual(heard.find(([kind]) => kind === "fresh"), ["fresh", "unavailable", "T-2"]);
});

/** Client tools as a board offers them: one tool for a linked run, and every call it answers recorded. */
function standInClientTools() {
  const asked = [];
  const answered = [];
  const tool = { name: "board_read", description: "Read the board.", parameters: { type: "object", properties: {} } };
  return {
    asked,
    answered,
    tool,
    // A tool for every run: whether a run is offered it is run-nodes' choice, by the run's board link.
    async declarations(run) {
      asked.push(run.id);
      return [tool];
    },
    async answer(run, nodeId, call) {
      answered.push([run.board.ticket, nodeId, call.session, call.tool, call.arguments]);
      return call.arguments?.fail ? { text: "Refused.", isError: true } : { text: "Columns: To do 1.", isError: false };
    },
  };
}

test("a board's run opens its team's node with the board's tools, and each call is answered for the run, never as a person's question", async (t) => {
  const clientTools = standInClientTools();
  const s = await setUp(t, { workflow: TEAM, clientTools });
  const heard = [];
  s.api.onChange(({ kind, reason }) => heard.push([kind, reason]));
  const { id, node } = await launchTeam(s);
  assert.deepEqual(node.request.client, { ...CLIENT, tools: [clientTools.tool] });
  assert.ok(clientTools.asked.includes(id));
  node.emit("interaction", { id: "i7", kind: "tool", session: "session-lead", tool: "board_read", call: "call_1", arguments: {}, expiresAt: null });
  await eventually(() => node.answered.length === 1);
  node.emit("interaction", { id: "i8", kind: "tool", session: "session-lead", tool: "board_read", call: "call_2", arguments: { fail: true }, expiresAt: null });
  await eventually(() => node.answered.length === 2);
  assert.deepEqual(node.answered, [["i7", { text: "Columns: To do 1.", error: false }], ["i8", { text: "Refused.", error: true }]]);
  assert.deepEqual(clientTools.answered, [["T-12", "h", "session-lead", "board_read", {}], ["T-12", "h", "session-lead", "board_read", { fail: true }]]);
  // The run holds no interaction for the calls, and the board hears no wait for a person.
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual((await s.api.findRun(id)).interactions ?? [], []);
  assert.deepEqual(heard, []);
});

test("a run without a board link opens its node as before, with no client tools", async (t) => {
  const clientTools = standInClientTools();
  const s = await setUp(t, { clientTools });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  assert.deepEqual(node.request.client, CLIENT);
  assert.deepEqual(clientTools.asked, [], "an unlinked run never consults the client tools");
  assert.deepEqual(clientTools.answered, []);
});

test("a board's run environment is made for it and removed once the run has ended; one another run still uses, or the person's own, stays", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const folder = join(s.home, "boards", BOARD, "work", "T-12");
  const own = (await s.api.readEnvironments()).find((item) => item.name === "Chat");
  const heard = [];
  s.api.onChange(({ kind, run }) => heard.push([kind, run.board.ticket]));
  const first = await launchTeam(s, { environment: { name: "Board T-12", folder } });
  first.run = await s.api.findRun(first.id);
  const second = await launchTeam(s, { board: { ...LINK, ticket: "T-13" }, environment: { id: first.run.environmentId } });
  const inOwn = await launchTeam(s, { board: { ...LINK, ticket: "T-14" }, environment: { id: own.id } });
  assert.equal((await s.api.readEnvironments()).find((item) => item.id === first.run.environmentId).board, BOARD, "made for the board");
  assert.ok(!(await s.call("GET", "/api/environments")).value.environments.some((item) => item.board), "the person's list holds no board's environment");
  first.node.finish({ text: "Done." });
  await eventually(() => heard.length === 1);
  assert.ok((await s.api.readEnvironments()).some((item) => item.id === first.run.environmentId), "still used by the second run");
  second.node.finish({ text: "Done." });
  inOwn.node.finish({ text: "Done." });
  await eventually(() => heard.length === 3);
  const left = await s.api.readEnvironments();
  assert.ok(!left.some((item) => item.id === first.run.environmentId), "gone once no run uses it");
  assert.ok(left.some((item) => item.id === own.id), "the person's own environment stays");
});

test("the runs handler stops a run as its Stop button does, and answers why it cannot", async (t) => {
  const s = await setUp(t, { workflow: TEAM });
  const { id } = await launchTeam(s);
  const stopped = await s.api.stop(id);
  assert.equal(stopped.run.status, "stopped");
  assert.match((await s.api.stop(id)).error, /has ended|already stopped/);
  assert.equal((await s.api.stop("00000000-0000-4000-8000-00000000ffff")).error, "No such run.");
});

/** The workflow's model a training was made for, and another one. */
const TRAINED_MODEL = { providerId: PROVIDER.id, modelId: "acme/Tiny-Coder-7B", name: "Tiny Coder", vendor: "Acme", providerName: "Local", effort: null };
const OTHER_MODEL = { ...TRAINED_MODEL, modelId: "acme/other-model", name: "Other" };
const UNMODELLED = { ...AGENT, models: [] };
/**
 * A training of the Coder for the trained model, whose version is `change` over the workflow as it is: `agent` over
 * the Coder's agent.json, `entry` over its folder, `options` for its harness's, `agents` added beside it, each a
 * member of its swarm.
 */
function trainingOfCoder(change = {}, agent = UNMODELLED, harness = HARNESS, swarm = SWARM, others = [], workflow = WORKFLOW) {
  const version = startVersion({ workflow, harnesses: [harness], swarms: [swarm], agents: [agent, ...others], prompts: new Map(), agentId: agent.id });
  const coder = version.agents.coder;
  coder.prompt = "You code, as trained.";
  Object.assign(coder, change.entry ?? {});
  Object.assign(coder.agent, change.agent ?? {});
  if (change.options) version.harnesses.doer.options = change.options;
  Object.assign(version.agents, change.agents ?? {});
  const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
  for (const slug of Object.keys(change.agents ?? {})) Object.values(version.swarms)[0].swarm.agents.push({ agent: slug, starts: false, memory });
  return new Map([[indexKey(WORKFLOW.id, AGENT.id, modelKey(TRAINED_MODEL.vendor, TRAINED_MODEL.modelId)), { training: { id: "77777777-7777-4777-8777-777777777777", name: "Coder training" }, version, problems: [] }]]);
}
const modelOption = (model) => ({ [WORKFLOW.id]: { model } });
const notices = (run) => run.messages.filter((message) => message.notice).map((message) => [message.notice, message.text]);

test("a run with the trained model opens on the version", async (t) => {
  const s = await setUp(t, { agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings: trainingOfCoder({ agent: { tools: ["vendor/deepseek-harness/files/write.json", "vendor/deepseek-harness/files/read.json"] } }) });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  const [coder] = node.request.definition.agents;
  assert.equal(coder.prompt, "You code, as trained.");
  assert.deepEqual(coder.tools, ["write", "read"]);
  assert.deepEqual(coder.models.map((model) => model.modelId), [TRAINED_MODEL.modelId]);
});

/** A workflow that starts at the Coder's harness and gives its answer to an end. */
const CHAIN = {
  ...WORKFLOW,
  ...normalizeWorkflow({
    name: "Chain",
    startId: "h",
    nodes: [
      { id: "h", kind: "harness", harnessId: HARNESS.id, label: "Doer", x: 0, y: 0 },
      { id: "e", kind: "user", label: "Done", x: 200, y: 0 },
    ],
    edges: [{ from: "h", to: "e" }],
  }),
};

test("a run launched with the trained model runs on the version's nodes and arrows, its work through each; with another model, on the saved ones", async (t) => {
  const trainings = trainingOfCoder({}, UNMODELLED, HARNESS, SWARM, [], CHAIN);
  const { version } = [...trainings.values()][0];
  version.workflow.nodes.splice(1, 0, { id: "check", kind: "harness", label: "Check", harness: "doer" });
  version.workflow.edges = [{ from: "h", to: "check" }, { from: "check", to: "e" }];
  const trained = await setUp(t, { workflow: CHAIN, agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings });
  const launched = await trained.run();
  assert.deepEqual(launched.workflow.nodes.map((node) => [node.id, node.harnessId ?? null]), [["h", HARNESS.id], ["check", HARNESS.id], ["e", null]]);
  assert.deepEqual(launched.workflow.edges, version.workflow.edges);
  const first = await trained.nodeOpened();
  assert.equal(first.request.id, engineNodeId(trained.runId, "h"));
  first.finish({ text: "Made." });
  const second = await eventually(() => trained.engine.nodes.find((node) => node.request.id === engineNodeId(trained.runId, "check") && node.sent.length));
  assert.equal(second.request.definition.agents[0].prompt, "You code, as trained.");
  second.finish({ text: "Checked." });
  const finished = await trained.until((current) => current.status === "finished");
  assert.deepEqual(finished.messages.filter((message) => !message.notice).map((message) => [message.from, message.to, message.text]), [["h", ["check"], "Made."], ["check", ["e"], "Checked."]]);
  const other = await setUp(t, { workflow: CHAIN, agents: [UNMODELLED], workflowOptions: modelOption(OTHER_MODEL), trainings });
  assert.deepEqual((await other.run()).workflow.nodes.map((node) => node.id), ["h", "e"]);
});

test("a run with another model opens on the agent as it is", async (t) => {
  const s = await setUp(t, { agents: [UNMODELLED], workflowOptions: modelOption(OTHER_MODEL), trainings: trainingOfCoder() });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  assert.equal(node.request.definition.agents[0].prompt, "You code.");
  node.finish({ text: "Done." });
  const run = await s.until((current) => current.turn === "u");
  assert.deepEqual(notices(run), []);
});

test("the run shows which training applied", async (t) => {
  const s = await setUp(t, { agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings: trainingOfCoder() });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  await s.nodeOpened();
  const run = await s.until((current) => notices(current).length === 1);
  assert.deepEqual(notices(run), [["info", 'Coder runs as trained for Tiny Coder (training "Coder training").']]);
});

test("a version's effort and sampling reach only the trained agent's requests", async (t) => {
  const reviewer = { ...UNMODELLED, id: "66666666-6666-4666-8666-666666666666", name: "Reviewer", prompts: [{ text: "You review." }] };
  const pair = { ...SWARM, ...normalizeSwarm({ name: "Pair", agents: [{ agentId: AGENT.id, startOnLaunch: true }, { agentId: reviewer.id }] }, new Set([AGENT.id, reviewer.id])) };
  const s = await setUp(t, { agents: [UNMODELLED, reviewer], swarms: [pair], workflowOptions: modelOption({ ...TRAINED_MODEL, effort: "low" }), trainings: trainingOfCoder({ agent: { effort: "high", sampling: { temperature: 0.2, topK: 20 } } }, UNMODELLED, HARNESS, pair, [reviewer]) });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  const byName = Object.fromEntries(node.request.definition.agents.map((agent) => [agent.name, agent.models[0]]));
  // The other agent on the same model keeps the workflow's effort and the model's own sampling; the trained one gets
  // the version's over that sampling.
  assert.equal(byName.Reviewer.effort, "low");
  assert.notEqual(byName.Reviewer.sampling.temperature, 0.2);
  assert.equal(byName.Reviewer.sampling.topK, undefined);
  assert.equal(byName.Coder.effort, "high");
  assert.deepEqual(byName.Coder.sampling, { ...byName.Reviewer.sampling, temperature: 0.2, topK: 20 });
});

test("a version that no longer validates is not applied, with a warn note", async (t) => {
  const s = await setUp(t, { agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings: trainingOfCoder({ agent: { tools: ["vendor/deepseek-harness/files/gone.json"] } }) });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  assert.equal(node.request.definition.agents[0].prompt, "You code.");
  const run = await s.until((current) => notices(current).length === 1);
  assert.deepEqual(notices(run), [["warn", 'Coder runs as it is: its training "Coder training" for Tiny Coder does not apply. version/agents/coder/agent.json: tools names "vendor/deepseek-harness/files/gone.json", which the tool library does not hold.']]);
});

test("a version whose definition the engine refuses is not applied: the node opens on the agent as it is, with a warn note", async (t) => {
  const s = await setUp(t, { agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings: trainingOfCoder({ agent: { sampling: { temperature: 5 } } }) });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  assert.equal(node.request.definition.agents[0].prompt, "You code.");
  assert.notEqual(node.request.definition.agents[0].models[0].sampling.temperature, 5);
  const run = await s.until((current) => notices(current).length === 1);
  const [[level, text]] = notices(run);
  assert.equal(level, "warn");
  assert.match(text, /^Coder runs as it is: its training "Coder training" for Tiny Coder does not apply\. The engine refuses the definition it makes: .*temperature/);
});

/** A training of the Coder whose version adds an alias that calls the board's board_read. */
const trainingWithBoardAlias = (workflow = WORKFLOW) => trainingOfCoder({ entry: { aliases: [{ name: "look_at_board", description: "Look at the board.", parameters: { type: "object", properties: {} }, calls: "board_read", arguments: {}, replaces: false }] } }, UNMODELLED, HARNESS, SWARM, [], workflow);

test("a run a board launched opens on a version whose alias calls one of the board's tools", async (t) => {
  const clientTools = standInClientTools();
  const s = await setUp(t, { workflow: TEAM, clientTools, agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings: trainingWithBoardAlias(TEAM) });
  const { id, node } = await launchTeam(s);
  assert.equal(node.request.definition.agents[0].prompt, "You code, as trained.");
  const run = await s.api.findRun(id);
  assert.ok(!notices(run).some(([level]) => level === "warn"), JSON.stringify(notices(run)));
});

test("a run no board launched refuses that version: its alias calls a tool the agent lacks", async (t) => {
  const clientTools = standInClientTools();
  const s = await setUp(t, { clientTools, agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings: trainingWithBoardAlias() });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  assert.equal(node.request.definition.agents[0].prompt, "You code.");
  const run = await s.until((current) => notices(current).length === 1);
  const [[level, text]] = notices(run);
  assert.equal(level, "warn");
  assert.match(text, /the tool alias "look_at_board" calls board_read, which Coder does not have/);
});

test("the saved items are unchanged after a run", async (t) => {
  const agents = [structuredClone(UNMODELLED)];
  const swarms = [structuredClone(SWARM)];
  const harness = structuredClone(HARNESS);
  const trainings = trainingOfCoder({ agent: { options: { "step-limit": { maxSteps: 9 } } }, agents: { checker: { prompt: "You check.", agent: { name: "Checker", toolDescription: "Checks.", tools: ["vendor/deepseek-harness/files/write.json"], effort: null, sampling: {}, options: {} }, toolTexts: {}, reminders: [], sanitizer: [], aliases: [] } } });
  const before = structuredClone({ agents, swarms, harness, trainings: [...trainings.values()] });
  const s = await setUp(t, { agents, swarms, harness, workflowOptions: modelOption(TRAINED_MODEL), trainings });
  await s.call("POST", `/api/runs/${s.runId}/messages`, { text: "Go." });
  const node = await s.nodeOpened();
  assert.equal(node.request.definition.agents.length, 2);
  assert.equal(node.request.definition.agentOptions[AGENT.id]["step-limit"].maxSteps, 9);
  node.finish({ text: "Done." });
  await s.until((current) => current.turn === "u");
  assert.deepEqual({ agents, swarms, harness, trainings: [...trainings.values()] }, before);
});

test("a board's run with a training applied still opens with the board's options", async (t) => {
  const pasting = { ...HARNESS, options: { "attachments-in-context": { attachmentDelivery: "inlineWithPathNote", pastedTextAsFileOverChars: 4000, cutOversizedAttachments: true } } };
  // Version 0 holds the saved harness's value, as it holds every option of the place.
  const trainings = trainingOfCoder({}, UNMODELLED, pasting, SWARM, [], TEAM);
  assert.equal([...trainings.values()][0].version.harnesses.doer.options["attachments-in-context"].pastedTextAsFileOverChars, 4000);
  const s = await setUp(t, { harness: pasting, workflow: TEAM, agents: [UNMODELLED], workflowOptions: modelOption(TRAINED_MODEL), trainings });
  const launched = await s.call("POST", "/api/runs", linked());
  const node = await eventually(() => s.engine.nodes.find((item) => item.request.id === engineNodeId(launched.value.id, "h")));
  const { definition } = node.request;
  assert.equal(definition.agents[0].prompt, "You code, as trained.");
  assert.equal(definition.options["attachments-in-context"].pastedTextAsFileOverChars, null);
  for (const own of Object.values(definition.agentOptions ?? {})) assert.equal(own["attachments-in-context"]?.pastedTextAsFileOverChars, undefined);
});

/** Open the Coder's node with `trainings` on the trained model; answers what the node told of its trainings. */
async function trainingsOfOpenNode(t, trainings) {
  const engine = standInEngine();
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-told-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const told = [];
  const nodes = createRunNodes({
    engine: async () => engine,
    context: async () => ({ harnesses: [HARNESS], swarms: [SWARM], agents: [UNMODELLED], providers: [PROVIDER], environments: [{ id: "env", folder }], prompts: new Map(), toolIds: new Map([["vendor/deepseek-harness/files/write.json", "write"]]), modelSettings: {}, env: {}, listings: async () => ({}), workflowOptions: modelOption(TRAINED_MODEL), trainings }),
    logFolder: async () => folder,
    onAnswer: async () => {},
    onTrainings: async (runId, nodeId, report) => told.push([runId, nodeId, report]),
  });
  t.after(() => nodes.closeAll?.());
  const run = { id: "88888888-8888-4888-8888-888888888888", workflowId: WORKFLOW.id, workflow: WORKFLOW, environmentId: "env", sessions: {} };
  nodes.send(run, "h", { text: "Go." });
  await eventually(() => told.length);
  assert.deepEqual(told.map(([runId, nodeId]) => [runId, nodeId]), [[run.id, "h"]]);
  return told[0][2];
}

test("the node tells its caller which trainings applied and which were refused", async (t) => {
  const key = modelKey(TRAINED_MODEL.vendor, TRAINED_MODEL.modelId);
  const training = "77777777-7777-4777-8777-777777777777";
  assert.deepEqual(await trainingsOfOpenNode(t, trainingOfCoder()), { applied: [{ trainingId: training, agentId: AGENT.id, modelKey: key }], refused: [] });
  // A version the engine refuses at open is refused, not applied, so a training's run is not taken for the candidate's.
  const refused = await trainingsOfOpenNode(t, trainingOfCoder({ agent: { sampling: { temperature: 5 } } }));
  assert.deepEqual(refused.applied, []);
  assert.deepEqual(refused.refused.map(({ trainingId, agentId, modelKey: model }) => ({ trainingId, agentId, modelKey: model })), [{ trainingId: training, agentId: AGENT.id, modelKey: key }]);
  assert.match(refused.refused[0].problems.join(" "), /^The engine refuses the definition it makes: .*temperature/);
});

test("a node opens with the variables of whom its commits belong to, and a missing identity is told in the run", async (t) => {
  const engine = standInEngine();
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-identity-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const told = [];
  const nodes = createRunNodes({
    engine: async () => engine,
    context: async () => ({ harnesses: [HARNESS], swarms: [SWARM], agents: [AGENT], providers: [PROVIDER], environments: [{ id: "env", folder }], prompts: new Map(), toolIds: new Map([["vendor/deepseek-harness/files/write.json", "write"]]), modelSettings: {}, env: {}, listings: async () => new Map() }),
    logFolder: async () => folder,
    onAnswer: async () => {},
    onNotice: async (runId, nodeId, notice) => told.push(notice),
    identityOf: async (run, where) => ({ env: { GIT_AUTHOR_NAME: `author in ${where}` }, note: "Say who you are." }),
  });
  t.after(() => nodes.closeAll?.());
  nodes.send({ id: "88888888-8888-4888-8888-888888888888", workflowId: WORKFLOW.id, workflow: WORKFLOW, environmentId: "env", sessions: {} }, "h", { text: "Go." });
  await eventually(() => told.some((notice) => notice.text === "Say who you are." && notice.level === "warn"));
  assert.deepEqual(engine.nodes[0].request.environment, { folder, variables: { GIT_AUTHOR_NAME: `author in ${folder}` } });
});

test("a message run with its own memory scope opens on a scoped swarm id", async (t) => {
  const engine = standInEngine();
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-scope-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const nodes = createRunNodes({
    engine: async () => engine,
    context: async () => ({ harnesses: [HARNESS], swarms: [SWARM], agents: [AGENT], providers: [PROVIDER], environments: [{ id: "env", folder }], prompts: new Map(), toolIds: new Map([["vendor/deepseek-harness/files/write.json", "write"]]), modelSettings: {}, env: {}, listings: async () => ({}), workflowOptions: {} }),
    logFolder: async () => folder,
    onAnswer: async () => {},
  });
  t.after(() => nodes.closeAll?.());
  const run = { id: "88888888-8888-4888-8888-888888888888", workflowId: WORKFLOW.id, workflow: WORKFLOW, environmentId: "env", memoryScope: "trial-1", sessions: {} };
  nodes.send(run, "h", { text: "Go." });
  for (const end = Date.now() + 10_000; Date.now() < end && !engine.nodes.length; ) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.equal(engine.nodes[0].request.definition.swarms[0].id, `${SWARM.id}.trial-1`);
});
