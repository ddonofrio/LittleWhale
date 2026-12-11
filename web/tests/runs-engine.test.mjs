// The runs API drives the harness nodes of a run through the engine, here a stand-in that records what it is asked
// and answers when the test says: opening, answering, steering, interrupting, stopping, interactions, and notices.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { presetValues } from "../../engine/definition/presets.mjs";
import { features } from "../../engine/features/index.mjs";
import { families } from "../../engine/tools/index.mjs";
import { normalizeHarness } from "../public/harness.js";
import { normalizeSwarm } from "../public/swarm.js";
import { normalizeWorkflow } from "../public/workflow.js";
import { CLIENT, cannotStart, engineNodeId } from "../run-nodes.mjs";
import { runsApi } from "../runs-api.mjs";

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
    send(message) {
      node.sent.push(message.text);
      return new Promise((resolve) => node.pending.push(resolve));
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
  return {
    nodes,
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
async function setUp(t, { engine = standInEngine(), agents = [AGENT] } = {}) {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-runs-"));
  let writing = Promise.resolve();
  const api = runsApi({
    home,
    readJson: async (req) => req.body ?? null,
    json: (res, status, value) => Object.assign(res, { status, value }),
    writeState: async (file, value) => {
      const { mkdir, writeFile } = await import("node:fs/promises");
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, JSON.stringify(value));
    },
    serialize: (task) => (writing = writing.catch(() => {}).then(task)),
    readWorkflows: async () => [WORKFLOW],
    runtimeContext: async () => ({ harnesses: [HARNESS], swarms: [SWARM], agents, providers: [PROVIDER], prompts: new Map(), toolIds: new Map([["vendor/deepseek-harness/files/write.json", "write"]]), modelSettings: {}, env: {}, listings: async () => ({}) }),
    engine: async () => engine,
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
    for (let i = 0; i < 500; i++) {
      const current = await run();
      if (current && check(current)) return current;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error("The run never got there.");
  };
  /** The node last opened, once it has been sent its message. */
  const nodeOpened = async () => {
    for (let i = 0; i < 500 && !engine.nodes.at(-1)?.sent.length; i++) await new Promise((resolve) => setImmediate(resolve));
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
