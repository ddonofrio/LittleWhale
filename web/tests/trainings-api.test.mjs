// The routes of Agent training (web/trainings-api.mjs). The routes alone are served on a temporary home and a port
// the system gives, with a stand-in trainer of the trainer's interface (web/trainer.mjs) and LittleWhale's own
// items, board and problem sets; the server itself is started on a home of its own for what it adds: the
// workflows' trainings and trainedFor, a workflow deleted with its trainings, and the trainer it starts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readBuiltins } from "../builtins.mjs";
import { readPrompt } from "../prompt-library.mjs";
import { normalizeBoard } from "../public/board.js";
import { modelKey } from "../public/model-key.js";
import { normalizeSwarm } from "../public/swarm.js";
import { normalizeWorkflow } from "../public/workflow.js";
import { DEFAULTS } from "../public/training-display.js";
import { NEW_NAME, trainingsApi } from "../trainings-api.mjs";
import { TrainingStoreError, appendRound, createTraining, fingerprintOf, placeOf, readTraining, trainingDir } from "../training-store.mjs";
import { startVersion, writeVersion } from "../training-version.mjs";

const PREDEFINED = "1e0a0400-0000-4000-8000-000000000001";
const ARCHITECT_WORKFLOW = "1e0a0230-0000-4000-8000-000000000002";
const ARCHITECT = "1e0a0200-0000-4000-8000-000000000004";
const ONLINE = "11111111-1111-4111-8111-111111111111";
const OFFLINE = "22222222-2222-4222-8222-222222222222";

/** An invented model, served by an invented provider. */
const model = (id, providerId = ONLINE, providerName = "Acme Cloud") => ({ key: modelKey("acme", id), providerId, providerName, modelId: id, name: id.toUpperCase(), vendor: "acme", effort: null });
const MODELS = { trained: model("tiny-1"), reference: model("large-1"), judge: model("judge-1"), adjuster: model("tuner-1") };

/** The predefined training's set-up with its four models: ready to train. */
const readySetup = (models = MODELS) => ({
  workflowId: ARCHITECT_WORKFLOW,
  nodeId: "team",
  agentId: ARCHITECT,
  models,
  problemSet: "3d-spa-creation",
  sides: { "3d-building": "train", "3d-house": "aside" },
  rounds: 5,
  runs: 3,
  certainty: 50,
  patience: 2,
  atOnce: 1,
  othersAtOnce: 4,
  answer: DEFAULTS.answer,
  answered: DEFAULTS.answered,
});
const emptySetup = () => ({ workflowId: null, nodeId: null, agentId: null, models: { trained: null, reference: null, judge: null, adjuster: null }, problemSet: null, sides: {}, rounds: 5, runs: 3, certainty: 50, patience: 2, atOnce: 1, othersAtOnce: 4, answer: DEFAULTS.answer, answered: DEFAULTS.answered });

/** A port no one listens on now. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const fetcher = (base) => async (method, path, body) => {
  const response = await fetch(base + path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
};

/** LittleWhale's own items, as the server lists them for a training. */
async function ownItems() {
  const agents = await readBuiltins("agents");
  const known = new Set(agents.map((agent) => agent.id));
  const harnesses = await readBuiltins("harnesses");
  const swarms = (await readBuiltins("swarms")).flatMap((value) => {
    const fields = normalizeSwarm(value, known);
    return fields ? [{ id: value.id, ...fields }] : [];
  });
  const workflows = (await readBuiltins("workflows")).flatMap((value) => {
    const fields = normalizeWorkflow(value, { harnessIds: new Set(harnesses.map((harness) => harness.id)) });
    return fields ? [{ id: value.id, ...fields }] : [];
  });
  return { workflows, harnesses, swarms, agents, prompts: new Map() };
}

describe("the routes, with a stand-in trainer", () => {
  let home;
  let server;
  let call;
  const calls = [];
  const online = { [ONLINE]: { online: true, name: "Acme Cloud" }, [OFFLINE]: { online: false, name: "Acme Local" } };
  let now = null;
  let lastAgain;
  /** Whether the stand-in trainer finds every problem's reference in the library. */
  let library = true;

  /** A stand-in of web/trainer.mjs, as trainer-interface.md says it answers. */
  const trainer = {
    async start(id, { models, again } = {}) {
      calls.push(["start", id, models]);
      lastAgain = again;
      const training = await readTraining(home, id);
      if (!training) throw new TrainingStoreError(404, "No training has this id.");
      if (training.state !== "set-up") throw new TrainingStoreError(409, "This training has started: its set-up is frozen on its sheet.");
      if (training.builtin) return { id: (await createTraining(home, { name: training.name, setup: { ...training.setup, models } })).id };
      return { id };
    },
    async takes(setup, { again = false } = {}) {
      calls.push(["takes", setup, again]);
      const dirs = Object.entries(setup.sides ?? {}).filter(([, side]) => side !== "out").map(([dir]) => dir);
      const reference = { library: "littlewhale", entry: `${setup.workflowId}/${setup.problemSet}/3d-building`, by: { key: "acme\nlarge-1", modelId: "large-1", name: "large-1", vendor: "acme", effort: null }, at: "2026-12-14T09:00:00.000Z" };
      return Object.fromEntries(dirs.map((dir) => [dir, { name: dir, reference: library && !again ? reference : null, measure: library && !again ? null : again ? "again" : "none", source: null, ceiling: null, runs: null, judgements: null }]));
    },
    async stop(id) {
      calls.push(["stop", id]);
      const training = await readTraining(home, id);
      if (training?.state !== "training") throw new TrainingStoreError(409, "This training is not running.");
      return { ok: true };
    },
    async continue(id) {
      calls.push(["continue", id]);
      const training = await readTraining(home, id);
      if (training?.state !== "stopped") throw new TrainingStoreError(409, "Only a stopped training continues.");
      return { ok: true };
    },
    async status(id, signature) {
      calls.push(["status", id, signature]);
      const training = await readTraining(home, id);
      if (!training) throw new TrainingStoreError(404, "No training has this id.");
      const current = `${training.state}:${now}`;
      return signature === current ? { unchanged: true } : { signature: current, state: training.state, now, summary: training.summary, rounds: [] };
    },
  };

  /** Write a person's training as it stands once Train was pressed, with `fields` over it. */
  async function started(fields) {
    const made = await createTraining(home, { name: "Started", setup: readySetup() });
    const training = { ...made, state: "training", startedAt: "2026-12-14T10:00:00.000Z", base: { fingerprint: "0".repeat(64), optionKeys: [] }, ...fields };
    await writeFile(join(trainingDir(home, made.id), "training.json"), JSON.stringify(training));
    return training;
  }

  before(async () => {
    home = await mkdtemp(join(tmpdir(), "littlewhale-trainings-api-"));
    const items = await ownItems();
    const boards = (await readBuiltins("boards")).map((value) => ({ ...normalizeBoard(value).board, id: value.id }));
    const handle = trainingsApi({
      home,
      readJson: async (req) => {
        let text = "";
        for await (const chunk of req) text += chunk;
        try {
          return JSON.parse(text);
        } catch {
          return null;
        }
      },
      json: (res, status, value) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value)),
      trainer: () => trainer,
      readItems: async () => items,
      readBoard: async (id) => boards.find((board) => board.id === id) ?? null,
      providerStatus: async (ids) => Object.fromEntries(ids.map((id) => [id, online[id] ?? { online: false, name: null }])),
    });
    server = createHttpServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
      handle(req, res, path).then((taken) => taken || res.writeHead(404).end("{}"));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    call = fetcher(`http://127.0.0.1:${server.address().port}`);
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(home, { recursive: true, force: true });
  });

  test("the list holds the predefined training in the LittleWhale folder, with its line, and filters by workflow", async () => {
    const { status, body } = await call("GET", "/api/trainings");
    assert.equal(status, 200);
    const predefined = body.trainings.find((training) => training.id === PREDEFINED);
    assert.equal(predefined.builtin, true);
    assert.deepEqual(predefined.folder, ["LittleWhale"]);
    assert.equal(predefined.state, "set-up");
    assert.equal(predefined.workflowId, ARCHITECT_WORKFLOW);
    assert.equal(predefined.agentId, ARCHITECT);
    assert.equal(predefined.nodeId, "team");
    assert.equal(predefined.model, null);
    assert.equal(predefined.agentName, "Architect");
    assert.equal(predefined.outdated, false);
    assert.equal(predefined.inUse, false);
    assert.equal(predefined.rounds, null);
    assert.match(predefined.line, /^Architect for no model chosen · reference no model chosen/);
    assert.equal((await call("GET", `/api/trainings?workflow=${ARCHITECT_WORKFLOW}`)).body.trainings.some((training) => training.id === PREDEFINED), true);
    assert.deepEqual((await call("GET", "/api/trainings?workflow=00000000-0000-4000-8000-000000000000")).body.trainings, []);
  });

  test("a set-up is made, read, saved, copied and deleted; each refusal says why", async () => {
    const made = await call("POST", "/api/trainings", { setup: emptySetup() });
    assert.equal(made.status, 201);
    const { id } = made.body;
    const read = await call("GET", `/api/trainings/${id}`);
    assert.equal(read.status, 200);
    assert.equal(read.body.name, NEW_NAME);
    assert.equal(read.body.builtin, false);
    assert.deepEqual(read.body.matters, {});
    assert.deepEqual(read.body.versions, []);

    assert.deepEqual((await call("POST", "/api/trainings", { setup: { ...emptySetup(), rounds: 0 } })).body, { error: "setup.rounds is a whole number of 1 or more" });
    assert.equal((await call("POST", "/api/trainings", { setup: { ...emptySetup(), surprise: 1 } })).status, 400);
    assert.equal((await call("POST", "/api/trainings", [])).status, 400);
    assert.equal((await call("POST", "/api/trainings", { name: "x".repeat(81), setup: emptySetup() })).status, 400);

    const saved = await call("PUT", `/api/trainings/${id}`, { name: "Mine", setup: { ...emptySetup(), rounds: 7 } });
    assert.deepEqual(saved, { status: 200, body: { ok: true } });
    assert.equal((await call("GET", `/api/trainings/${id}`)).body.setup.rounds, 7);
    assert.equal((await call("PUT", `/api/trainings/${id}`, { setup: { ...emptySetup(), certainty: 100 } })).status, 400);
    assert.equal((await call("PUT", `/api/trainings/${PREDEFINED}`, { setup: emptySetup() })).status, 403);
    assert.equal((await call("PUT", "/api/trainings/00000000-0000-4000-8000-000000000000", { setup: emptySetup() })).status, 404);

    const copy = await call("POST", "/api/trainings", { from: id });
    assert.equal(copy.status, 201);
    const copied = (await call("GET", `/api/trainings/${copy.body.id}`)).body;
    assert.equal(copied.name, "Mine");
    assert.equal(copied.setup.rounds, 7);
    const fromPredefined = await call("POST", "/api/trainings", { from: PREDEFINED, name: "My 3D" });
    assert.equal((await call("GET", `/api/trainings/${fromPredefined.body.id}`)).body.setup.problemSet, "3d-spa-creation");
    assert.equal((await call("POST", "/api/trainings", { from: "00000000-0000-4000-8000-000000000000" })).status, 404);

    assert.deepEqual(await call("DELETE", `/api/trainings/${copy.body.id}`), { status: 200, body: { ok: true } });
    assert.equal((await call("GET", `/api/trainings/${copy.body.id}`)).status, 404);
    assert.equal((await call("DELETE", `/api/trainings/${PREDEFINED}`)).status, 403);
    assert.equal((await call("DELETE", `/api/trainings/${copy.body.id}`)).status, 404);
  });

  test("a started set-up is frozen, and a running training is not deleted", async () => {
    const training = await started();
    const put = await call("PUT", `/api/trainings/${training.id}`, { setup: readySetup() });
    assert.equal(put.status, 409);
    assert.match(put.body.error, /frozen/);
    assert.equal((await call("DELETE", `/api/trainings/${training.id}`)).status, 409);
    const again = await call("POST", `/api/trainings/${training.id}/start`, {});
    assert.equal(again.status, 409);
  });

  test("start answers what is missing", async () => {
    const { id } = (await call("POST", "/api/trainings", { setup: emptySetup() })).body;
    const answer = await call("POST", `/api/trainings/${id}/start`, {});
    assert.equal(answer.status, 409);
    assert.deepEqual(answer.body.missing, [
      "Choose a workflow",
      "Choose the agent to train",
      "Choose the model to train",
      "Choose the reference model",
      "Choose the judge model",
      "Choose the adjuster model",
      "Choose a problem set",
    ]);
    assert.equal(answer.body.error, "Choose a workflow");

    const setup = readySetup({ ...MODELS, judge: model("judge-1", OFFLINE, "Acme Local") });
    const others = { ...setup, agentId: "1e0a0200-0000-4000-8000-000000000001", sides: { "3d-building": "aside", "3d-house": "out" } };
    const { id: other } = (await call("POST", "/api/trainings", { setup: others })).body;
    const lacking = await call("POST", `/api/trainings/${other}/start`, {});
    assert.deepEqual(lacking.body.missing, ["Choose the agent to train", "Choose a problem to train on", "Start Acme Local"]);

    const broken = { ...readySetup(), problemSet: "no-such-set" };
    const { id: unknown } = (await call("POST", "/api/trainings", { setup: broken })).body;
    assert.deepEqual((await call("POST", `/api/trainings/${unknown}/start`, {})).body.missing, ["Choose a problem set"]);

    const elsewhere = { ...readySetup(), workflowId: (await ownItems()).workflows.find((workflow) => workflow.id !== ARCHITECT_WORKFLOW && workflow.nodes.some((node) => node.id === "team")).id };
    const { id: away } = (await call("POST", "/api/trainings", { setup: elsewhere })).body;
    const far = (await call("POST", `/api/trainings/${away}/start`, {})).body.missing;
    assert.ok(far.length >= 1);
    assert.ok(far.every((sentence) => sentence === "Choose the agent to train" || sentence.startsWith("This set does not reach this agent: ")), far.join(" | "));
    assert.equal(calls.filter(([what]) => what === "start").length, 0, "the trainer is not asked to start what is not ready");
  });

  test("a predefined training starts as the person's own", async () => {
    const before = (await call("GET", "/api/trainings")).body.trainings.length;
    const lacking = await call("POST", `/api/trainings/${PREDEFINED}/start`, { models: { trained: MODELS.trained } });
    assert.equal(lacking.status, 409);
    assert.deepEqual(lacking.body.missing, ["Choose the judge model", "Choose the adjuster model"], "its references are in the library: no reference model is asked for");
    assert.equal((await call("GET", "/api/trainings")).body.trainings.length, before, "nothing is made when it is not ready");

    const answer = await call("POST", `/api/trainings/${PREDEFINED}/start`, { models: MODELS });
    assert.equal(answer.status, 200);
    assert.notEqual(answer.body.id, PREDEFINED);
    assert.deepEqual(calls.at(-1), ["start", PREDEFINED, MODELS]);
    const own = (await call("GET", `/api/trainings/${answer.body.id}`)).body;
    assert.equal(own.builtin, false);
    assert.equal(own.name, "3D SPA creation");
    assert.deepEqual(own.models, MODELS);
    const predefined = (await call("GET", `/api/trainings/${PREDEFINED}`)).body;
    assert.deepEqual(predefined.models, { trained: null, reference: null, judge: null, adjuster: null });
    assert.equal((await call("POST", `/api/trainings/${PREDEFINED}/start`, { models: { somebody: MODELS.trained } })).status, 400);
  });

  test("a person's set-up starts with the models it is given, saved into it", async () => {
    const { id } = (await call("POST", "/api/trainings", { setup: readySetup({ trained: MODELS.trained, reference: null, judge: null, adjuster: null }) })).body;
    const answer = await call("POST", `/api/trainings/${id}/start`, { models: { reference: MODELS.reference, judge: MODELS.judge, adjuster: MODELS.adjuster } });
    assert.deepEqual(answer, { status: 200, body: { id } });
    assert.deepEqual(calls.at(-1), ["start", id, undefined]);
    assert.deepEqual((await call("GET", `/api/trainings/${id}`)).body.models, MODELS);
    assert.equal((await call("POST", "/api/trainings/00000000-0000-4000-8000-000000000000/start", {})).status, 404);
  });

  test("start passes the choice to measure again to the trainer, false unless asked", async () => {
    const { id } = (await call("POST", "/api/trainings", { setup: readySetup() })).body;
    assert.equal((await call("POST", `/api/trainings/${id}/start`, { again: "yes" })).status, 400);
    assert.equal((await call("POST", `/api/trainings/${id}/start`, {})).status, 200);
    assert.equal(lastAgain, false);
    const { id: other } = (await call("POST", "/api/trainings", { setup: readySetup() })).body;
    assert.equal((await call("POST", `/api/trainings/${other}/start`, { again: true })).status, 200);
    assert.equal(lastAgain, true);
  });

  test("what a set-up would take is the trainer's answer, for the preview", async () => {
    const answer = await call("POST", "/api/trainings/taken", { setup: readySetup() });
    assert.equal(answer.status, 200);
    assert.deepEqual(Object.keys(answer.body.taken).sort(), Object.keys(readySetup().sides).filter((dir) => readySetup().sides[dir] !== "out").sort());
    assert.deepEqual(calls.at(-1), ["takes", readySetup(), false]);
    assert.equal((await call("POST", "/api/trainings/taken", { setup: readySetup(), again: true })).body.taken["3d-building"].measure, "again");
    assert.deepEqual(calls.at(-1), ["takes", readySetup(), true], "the choice to measure again is passed on");
    assert.deepEqual((await call("POST", "/api/trainings/taken", { setup: emptySetup() })).body, { taken: {} }, "a set-up still being made is asked too");
    assert.equal((await call("POST", "/api/trainings/taken", { setup: { ...readySetup(), runs: 0 } })).status, 400);
    assert.equal((await call("POST", "/api/trainings/taken", { setup: readySetup(), again: "yes" })).status, 400);
  });

  test("the reference model is not asked for when every problem's reference is in the library, and is to measure again or when one is not", async () => {
    const noReference = readySetup({ ...MODELS, reference: null });
    const { id } = (await call("POST", "/api/trainings", { setup: noReference })).body;
    assert.deepEqual((await call("POST", `/api/trainings/${id}/start`, { again: true })).body.missing, ["Choose the reference model"]);
    library = false;
    try {
      assert.deepEqual((await call("POST", `/api/trainings/${id}/start`, {})).body.missing, ["Choose the reference model"]);
    } finally {
      library = true;
    }
    assert.deepEqual(await call("POST", `/api/trainings/${id}/start`, {}), { status: 200, body: { id } });
  });

  test("the trainer's refusal of a start comes back with what it says is missing", async () => {
    const { id } = (await call("POST", "/api/trainings", { setup: readySetup() })).body;
    const real = trainer.start;
    trainer.start = async () => {
      throw Object.assign(new TrainingStoreError(409, "Choose a problem to train on"), { missing: ["Choose a problem to train on"] });
    };
    try {
      assert.deepEqual(await call("POST", `/api/trainings/${id}/start`, {}), { status: 409, body: { error: "Choose a problem to train on", missing: ["Choose a problem to train on"] } });
    } finally {
      trainer.start = real;
    }
  });

  test("stop and continue go to the trainer, whose refusals come back", async () => {
    const running = await started();
    assert.deepEqual(await call("POST", `/api/trainings/${running.id}/stop`), { status: 200, body: { ok: true } });
    assert.deepEqual(calls.at(-1), ["stop", running.id]);
    assert.equal((await call("POST", `/api/trainings/${running.id}/continue`)).status, 409);
    const stopped = await started({ state: "stopped" });
    assert.deepEqual(await call("POST", `/api/trainings/${stopped.id}/continue`), { status: 200, body: { ok: true } });
    assert.equal((await call("POST", `/api/trainings/${stopped.id}/stop`)).status, 409);
  });

  test("status answers unchanged until something changes", async () => {
    const running = await started();
    const first = await call("GET", `/api/trainings/${running.id}/status`);
    assert.equal(first.status, 200);
    assert.equal(first.body.state, "training");
    assert.deepEqual(first.body.rounds, []);
    const same = await call("GET", `/api/trainings/${running.id}/status?signature=${encodeURIComponent(first.body.signature)}`);
    assert.deepEqual(same.body, { unchanged: true, signature: first.body.signature });
    now = { text: "Round 0 · A 3D building · run 1 of 2 · the reference" };
    const moved = await call("GET", `/api/trainings/${running.id}/status?signature=${encodeURIComponent(first.body.signature)}`);
    assert.equal(moved.body.unchanged, undefined);
    assert.deepEqual(moved.body.now, now);
    assert.equal((await call("GET", "/api/trainings/00000000-0000-4000-8000-000000000000/status")).status, 404);
  });

  test("a round, a version and a run's trace are read from the training's directory", async () => {
    const training = await started({ summary: { round: 0, best: 0 } });
    const dir = trainingDir(home, training.id);
    assert.equal((await call("GET", `/api/trainings/${training.id}/rounds/0`)).status, 404);
    await mkdir(join(dir, "problems"), { recursive: true });
    await writeFile(join(dir, "problems", "set.json"), JSON.stringify({ problems: [{ dir: "3d-building", side: "train" }, { dir: "3d-house", side: "aside" }] }));
    const run = join(dir, "runs", "1", "3d-building", "2");
    await mkdir(run, { recursive: true });
    await mkdir(join(dir, "runs", "1", "3d-building", "1"), { recursive: true });
    await writeFile(join(run, "output.md"), "# Answer\n\nDone.\n");
    await writeFile(join(run, "failures.json"), JSON.stringify([{ kind: "error", tool: "read" }]));
    await writeFile(join(run, "judgements.json"), JSON.stringify([{ classes: ["same"] }]));
    await writeFile(join(run, "trace.jsonl"), `${JSON.stringify({ type: "a" })}\nnot json\n${JSON.stringify({ type: "b" })}\n`);
    await mkdir(join(dir, "reference", "3d-building"), { recursive: true });
    await writeFile(join(dir, "reference", "3d-building", "matters.json"), JSON.stringify([{ matter: "stairs" }]));
    await appendRound(home, training.id, { round: 0, version: 0, change: null, marks: {} });
    await appendRound(home, training.id, { round: 1, version: 1, change: { reason: "shorter prompt" }, marks: { train: { nearness: 0.7, problems: { "3d-building": { nearness: 0.7, runs: [0.6, 0.8], failures: [0, 1] } } } } });

    const round = await call("GET", `/api/trainings/${training.id}/rounds/1`);
    assert.equal(round.status, 200);
    assert.equal(round.body.round, 1);
    assert.deepEqual(round.body.change, { reason: "shorter prompt" });
    assert.deepEqual(round.body.problems, [
      {
        problem: "3d-building",
        side: "train",
        runs: [
          { run: 1, nearness: 0.6, failures: [], judgements: null, output: null },
          { run: 2, nearness: 0.8, failures: [{ kind: "error", tool: "read" }], judgements: [{ classes: ["same"] }], output: "# Answer\n\nDone.\n" },
        ],
      },
    ]);
    assert.equal((await call("GET", `/api/trainings/${training.id}/rounds/2`)).status, 404);

    const trace = await call("GET", `/api/trainings/${training.id}/runs/1/3d-building/2/trace`);
    assert.deepEqual(trace.body, { events: [{ type: "a" }, { type: "b" }] });
    assert.equal((await call("GET", `/api/trainings/${training.id}/runs/1/3d-building/1/trace`)).status, 404);
    assert.equal((await call("GET", `/api/trainings/${training.id}/runs/1/..%2F..%2F..%2Ftraining.json/1/trace`)).status, 404);

    assert.equal((await call("GET", `/api/trainings/${training.id}/versions/0`)).status, 404);
    const items = await ownItems();
    const place = placeOf({ ...items, workflow: items.workflows.find((workflow) => workflow.id === ARCHITECT_WORKFLOW), nodeId: "team" });
    const zero = startVersion({ agentId: ARCHITECT, ...place, effort: MODELS.trained.effort });
    await writeVersion(join(dir, "versions", "0"), zero);
    const one = structuredClone(zero);
    one.agents.architect.prompt = `${zero.agents.architect.prompt}\nCheck every ticket once.`;
    await writeVersion(join(dir, "versions", "1"), one);
    const first = await call("GET", `/api/trainings/${training.id}/versions/0`);
    assert.equal(first.status, 200);
    assert.equal(first.body.diff, "");
    assert.equal(first.body.files["README.md"], undefined);
    assert.ok(Object.keys(first.body.files).length > 0);
    const second = await call("GET", `/api/trainings/${training.id}/versions/1`);
    assert.match(second.body.diff, /\+Check every ticket once\./);

    const sheet = (await call("GET", `/api/trainings/${training.id}`)).body;
    assert.deepEqual(sheet.versions, [0, 1]);
    assert.deepEqual(sheet.matters, { "3d-building": [{ matter: "stairs" }] });
    assert.equal(sheet.rounds, 0);
  });

  test("a finished training whose copy of its problem set no longer reads, a file of an earlier form in it, is listed, and its sheet and rounds read", async () => {
    const training = await started({ state: "finished", endedAt: "2026-12-14T11:00:00.000Z", summary: { round: 0, best: 0 } });
    const dir = trainingDir(home, training.id);
    await mkdir(join(dir, "problems", "problems", "3d-building"), { recursive: true });
    await writeFile(join(dir, "problems", "set.json"), JSON.stringify({ name: "Old", kind: "Old.", arrives: { on: "board", board: "b", column: "todo", type: "development" }, problems: [{ dir: "3d-building", name: "Building", side: "train" }] }));
    await writeFile(join(dir, "problems", "problems", "3d-building", "problem.md"), "# Building\n");
    await writeFile(join(dir, "problems", "problems", "3d-building", "above.json"), "[]");
    await appendRound(home, training.id, { round: 0, version: 0, change: null, marks: {} });
    const listed = (await call("GET", "/api/trainings")).body.trainings.find((item) => item.id === training.id);
    assert.equal(listed?.state, "finished");
    const sheet = await call("GET", `/api/trainings/${training.id}`);
    assert.equal(sheet.status, 200);
    assert.equal((await call("GET", `/api/trainings/${training.id}/rounds/0`)).status, 200);
  });

  test("the problem sets are listed and read", async () => {
    const { body } = await call("GET", "/api/problem-sets");
    const set = body.sets.find((each) => each.slug === "3d-spa-creation");
    assert.equal(set.builtin, true);
    assert.deepEqual(set.problems.map((problem) => problem.side), ["train", "aside"]);
    const one = await call("GET", "/api/problem-sets/3d-spa-creation");
    assert.equal(one.status, 200);
    assert.ok(one.body.problems.every((problem) => typeof problem.text === "string" && Array.isArray(problem.files)));
    assert.equal((await call("GET", "/api/problem-sets/no-such-set")).status, 404);
    assert.equal((await call("GET", "/api/problem-sets/..")).status, 404);
  });
});

describe("the server", () => {
  let home;
  let server;
  let call;

  before(async () => {
    home = await mkdtemp(join(tmpdir(), "littlewhale-trainings-server-"));
    const port = await freePort();
    call = fetcher(`http://127.0.0.1:${port}`);
    server = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", LITTLEWHALE_HOME: home },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise((resolve, reject) => {
      server.stdout.once("data", resolve);
      server.once("exit", () => reject(new Error("The server did not start.")));
    });
  });

  after(async () => {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
    await rm(home, { recursive: true, force: true });
  });

  /** The saved items as the server lists them, with the prompt texts of every agent. */
  async function serverItems() {
    const [workflows, harnesses, swarms, agents] = await Promise.all(["workflows", "harnesses", "swarms", "agents"].map(async (kind) => (await call("GET", `/api/${kind}`)).body[kind]));
    const prompts = new Map();
    for (const agent of agents) for (const prompt of agent.prompts) if (prompt.path && !prompts.has(prompt.path)) prompts.set(prompt.path, (await readPrompt(prompt.path))?.text ?? "");
    return { workflows, harnesses, swarms, agents, prompts };
  }

  /** A finished training of a workflow's Architect node, written in the home as the trainer leaves one. */
  async function finished(workflowId, fields = {}, { fingerprint } = {}) {
    const items = await serverItems();
    const workflow = items.workflows.find((each) => each.id === workflowId);
    const place = placeOf({ ...items, workflow, nodeId: "team" });
    const optionKeys = Object.entries(place.harnesses[0].options).flatMap(([feature, options]) => Object.keys(options).map((option) => `${feature}.${option}`));
    const made = await createTraining(home, { name: "Done", setup: { ...readySetup(), workflowId } });
    const training = {
      ...made,
      state: "finished",
      startedAt: "2026-12-14T10:00:00.000Z",
      endedAt: "2026-12-14T11:00:00.000Z",
      base: { fingerprint: fingerprint ?? fingerprintOf(place, optionKeys, { modelKey: (each) => modelKey(each.vendor ?? "", each.modelId) }), optionKeys },
      summary: { round: 2, best: 1 },
      applied: true,
      ...fields,
    };
    await writeFile(join(trainingDir(home, made.id), "training.json"), JSON.stringify(training));
    return training;
  }

  test("the server serves the routes of trainings and of problem sets", async () => {
    assert.ok((await call("GET", "/api/trainings")).body.trainings.some((training) => training.id === PREDEFINED));
    assert.ok((await call("GET", "/api/problem-sets")).body.sets.some((set) => set.slug === "3d-spa-creation"));
    const { id } = (await call("POST", "/api/trainings", { setup: emptySetup() })).body;
    const status = await call("GET", `/api/trainings/${id}/status`);
    assert.equal(status.status, 200);
    assert.equal(status.body.state, "set-up");
    assert.deepEqual((await call("GET", `/api/trainings/${id}/status?signature=${encodeURIComponent(status.body.signature)}`)).body.unchanged, true);
    await appendRound(home, id, { round: 0, version: 0 });
    const moved = await call("GET", `/api/trainings/${id}/status?signature=${encodeURIComponent(status.body.signature)}`);
    assert.equal(moved.body.unchanged, undefined);
    assert.equal(moved.body.rounds.length, 1);
  });

  test("a workflow's trainedFor holds the key of an applied training only", async () => {
    await finished(ARCHITECT_WORKFLOW, { setup: { ...readySetup(), models: { ...MODELS, trained: model("kept-1") } } });
    await finished(ARCHITECT_WORKFLOW, { setup: { ...readySetup(), models: { ...MODELS, trained: model("no-gain-1") } }, applied: false });
    await finished(ARCHITECT_WORKFLOW, { setup: { ...readySetup(), models: { ...MODELS, trained: model("earlier-1") } } }, { fingerprint: "f".repeat(64) });
    const workflow = (await call("GET", "/api/workflows")).body.workflows.find((each) => each.id === ARCHITECT_WORKFLOW);
    assert.deepEqual(workflow.trainedFor, [modelKey("acme", "kept-1")]);
    assert.ok(workflow.trainings.some((training) => training.id === PREDEFINED));
    const own = workflow.trainings.filter((training) => !training.builtin);
    assert.equal(own.length, 3);
    assert.deepEqual(own.map((training) => [training.model.modelId, training.inUse, training.outdated]).sort(), [
      ["earlier-1", false, true],
      ["kept-1", true, false],
      ["no-gain-1", false, false],
    ]);
    assert.ok(own.find((training) => training.model.modelId === "earlier-1").line.endsWith("made on an earlier form of this place"));
    const other = (await call("GET", "/api/workflows")).body.workflows.find((each) => each.id !== ARCHITECT_WORKFLOW);
    assert.deepEqual(other.trainedFor, []);
  });

  test("a workflow is deleted with its trainings, and not while one of them runs", async () => {
    const original = (await call("GET", "/api/workflows")).body.workflows.find((each) => each.id === ARCHITECT_WORKFLOW);
    const copy = await call("POST", "/api/workflows", { name: "My Architect", startId: original.startId, nodes: original.nodes, edges: original.edges });
    assert.equal(copy.status, 201);
    const workflowId = copy.body.id;
    const setUp = (await call("POST", "/api/trainings", { setup: { ...emptySetup(), workflowId } })).body.id;
    const running = await finished(workflowId, { state: "training", applied: false, endedAt: null });
    const refused = await call("DELETE", `/api/workflows/${workflowId}`);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /running/);
    assert.ok((await call("GET", "/api/workflows")).body.workflows.some((each) => each.id === workflowId));
    await writeFile(join(trainingDir(home, running.id), "training.json"), JSON.stringify({ ...running, state: "stopped" }));
    const deleted = await call("DELETE", `/api/workflows/${workflowId}`);
    assert.deepEqual(deleted, { status: 200, body: { deleted: workflowId, trainings: 2 } });
    for (const id of [setUp, running.id]) await assert.rejects(stat(trainingDir(home, id)), { code: "ENOENT" });
    assert.ok((await readdir(join(home, "trainings"))).length > 0, "the other workflows' trainings stay");
  });
});
