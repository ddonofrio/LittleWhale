// One run of a training's place, on the real engine and its scripted model: the whole workflow the trained agent is in
// runs the problem, from where it starts through each of its nodes as its arrows say, with each node's part recorded
// and a version applied to any part of it with the trained model only; a problem reaches the workflow's start as its
// first message, or, on a scratch copy of the Software development board, wakes the Architect with the message the
// board's pump would send, and the board's tools answer against that scratch board; every run works on its own copy
// of the problem's folder, in a memory scope of its own; the trained agent runs on the run's model, its own model
// left aside, with reasoning on for the reference; nobody answers it, and what nobody answered is counted; the
// person's Model option is never read; a provider's failure stops the training while the run's own failures are
// runs; and the run's engine sessions, swarm memory and node folder are removed. Every model and provider here is
// invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createEngine } from "../../../engine/index.mjs";
import { call, fail, overflow, say, startScriptedModel, systemText, toolNames as toolNamesOf, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { readBuiltins } from "../../builtins.mjs";
import { boardsApi } from "../../boards-api.mjs";
import { toAgentFields } from "../../item-checks.mjs";
import { readPrompt } from "../../prompt-library.mjs";
import { normalizeHarness } from "../../public/harness.js";
import { completeAgentOptions, completeOptions, optionRegistry } from "../../public/harness-options.js";
import { normalizeSwarm } from "../../public/swarm.js";
import { normalizeWorkflow } from "../../public/workflow.js";
import { readProblemSet } from "../../problem-sets.mjs";
import { PUMP_LIMITS } from "../../board-pump.mjs";
import { runInPlace } from "../../training-place.mjs";
import { modelKey } from "../../public/model-key.js";
import { indexKey, placeOf } from "../../training-store.mjs";
import { startVersion } from "../../training-version.mjs";

const TOOLS = {
  read: "vendor/deepseek-harness/files/read.json",
  write: "vendor/deepseek-harness/files/write.json",
  bash: "vendor/deepseek-harness/shell/bash.json",
  ask: "vendor/deepseek-harness/planning/ask-user-question.json",
  memoryRead: "littlewhale/memory/memory-read.json",
  memoryWrite: "littlewhale/memory/memory-write.json",
};
const SOFTWARE = "1e0a0240-0000-4000-8000-000000000001";
const ARCHITECT_FLOW = "1e0a0230-0000-4000-8000-000000000002";
const ARCHITECT = "1e0a0200-0000-4000-8000-000000000004";
/** The model a run runs on, served by the scripted model; and one only an agent's own models name. */
const RUN_MODEL = "invented-small";
const OTHER_MODEL = "invented-other";
const OWN_MODEL = "invented-own";

const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));
const textOf = (message) => (typeof message?.content === "string" ? message.content : Array.isArray(message?.content) ? message.content.filter((part) => part?.type === "text").map((part) => part.text).join("\n") : "");
const firstUser = (request) => textOf((request.body.messages ?? []).find((message) => message.role === "user"));
const stepOf = (request) => (request.body.messages ?? []).filter((message) => message.role === "assistant").length;

let engine;
let engineHome;
let registry;
before(async () => {
  engineHome = await mkdtemp(join(tmpdir(), "littlewhale-place-engine-"));
  engine = await createEngine({ home: engineHome });
  registry = optionRegistry(engine.options(), engine.presets());
});
after(async () => {
  await engine?.close();
  await rm(engineHome, { recursive: true, force: true, maxRetries: 5 });
});

/** A scripted model that answers every conversation request with `play`, and the folder the test works in. */
async function setUp(t, play) {
  const model = await startScriptedModel({ models: { [RUN_MODEL]: { contextWindow: 32_000, maxOutput: 4096, script: [] }, [OTHER_MODEL]: { contextWindow: 32_000, maxOutput: 4096, script: [] } }, routes: [{ match: isTitle, respond: say("Title") }, { match: () => true, respond: play }] });
  const root = await mkdtemp(join(tmpdir(), "littlewhale-place-"));
  t.after(async () => {
    await model.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const provider = { id: randomUUID(), kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai", apiKey: "" };
  const conversation = () => model.requests.filter((request) => request.path?.endsWith("/chat/completions") && !isTitle(request));
  return { model, root, provider, conversation };
}

/** The server's side a run reads: providers, listings, and nothing of the person's workflow options. */
function runtimeOf(provider, extra = {}) {
  const read = [];
  const served = {
    providers: [provider],
    listings: async () => ({}),
    modelSettings: {},
    env: {},
    mcpSecrets: {},
    ...extra,
    get workflowOptions() {
      read.push("workflowOptions");
      return { [ARCHITECT_FLOW]: { model: { providerId: provider.id, modelId: "the-persons-model" } } };
    },
  };
  return Object.assign(async () => served, { read });
}

/** A place of one agent, alone in its swarm, in a workflow from the user to it: the agent's own model, its tools. */
function messagePlace(provider, { tools, options = {}, ownModel = false }) {
  const agent = { id: randomUUID(), ...toAgentFields({ name: "Worker", models: ownModel ? [{ providerId: provider.id, modelId: OWN_MODEL, vendor: "Invented" }] : [], prompts: [{ text: "You work in the folder you are given." }], tools }) };
  const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "readwrite", plans: "none" };
  const swarm = { id: randomUUID(), ...normalizeSwarm({ name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true, memory }] }, new Set([agent.id])) };
  const fields = normalizeHarness({ name: "Doer", swarmIds: [swarm.id] }, { swarmIds: new Set([swarm.id]), agentIds: new Set([agent.id]) });
  const completed = completeOptions(registry, {});
  for (const [featureId, values] of Object.entries(options)) completed[featureId] = { ...completed[featureId], ...values };
  const harness = { id: randomUUID(), ...fields, options: completed, agentOptions: {} };
  const workflow = {
    id: randomUUID(),
    ...normalizeWorkflow(
      {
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
      },
      { harnessIds: new Set([harness.id]) },
    ),
  };
  return { workflow, nodeId: "h", agentId: agent.id, harnesses: [harness], swarms: [swarm], agents: [agent], prompts: new Map() };
}

const runModel = (provider, effort = null) => ({ providerId: provider.id, modelId: RUN_MODEL, name: "Invented Small", vendor: "Invented", providerName: "Scripted", effort });
const message = { on: "message" };
/** A run in a place; nobody answers the person's questions unless the test says how the person is played. */
const inPlace = (fields) => runInPlace({ engine, engineHome, person: { answer: "", answered: 1 }, ...fields });

test("a message problem reaches the lead as its first message", async (t) => {
  const { root, provider, conversation } = await setUp(t, (request) => (stepOf(request) === 0 ? call("write", { file_path: "hello.txt", content: "hello\n" }) : say("I wrote hello.txt.")));
  const place = messagePlace(provider, { tools: [TOOLS.write] });
  const folder = join(root, "runs", "1", "greet", "1");
  const problem = { title: "Greet", text: "Write hello.txt, saying hello.", folder: null };
  const result = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem, arrives: message, folder });
  assert.equal(result.counted, true);
  assert.equal(result.stop, null);
  assert.equal(firstUser(conversation()[0]), problem.text);
  assert.equal(await readFile(join(folder, "output.md"), "utf8"), "# Answer\nI wrote hello.txt.\n\n# Files\nadded   hello.txt (1 line)\n");
  assert.equal(await readFile(join(folder, "files", "hello.txt"), "utf8"), "hello\n");
  const trace = (await readFile(join(folder, "trace.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(trace.some((event) => event.type === "tool/call" && event.data.name === "write"), "the trace holds the node's calls");
  assert.deepEqual(JSON.parse(await readFile(join(folder, "failures.json"), "utf8")), []);
  const stats = JSON.parse(await readFile(join(folder, "stats.json"), "utf8"));
  assert.equal(stats.calls, 2);
  assert.equal(stats.toolCalls, 1);
  assert.deepEqual(stats.unanswered, { approvals: 0, questions: 0 });
  assert.equal(JSON.parse(await readFile(join(folder, "definition.json"), "utf8")).h.agents[0].id, place.agentId);
  assert.deepEqual(result.nodes, ["h"], "a workflow of one harness node runs that node alone");
});

// A workflow of two harness nodes: the problem arrives at Make, whose answer goes to Check, whose answer is the end's.

/** A workflow that starts at Make, whose answer goes to Check, whose answer goes to the end: each node its own harness. */
function chainPlace() {
  const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
  const node = (name, prompt, tools) => {
    const agent = { id: randomUUID(), ...toAgentFields({ name, models: [], prompts: [{ text: prompt }], tools }) };
    const swarm = { id: randomUUID(), ...normalizeSwarm({ name: `${name} team`, agents: [{ agentId: agent.id, startOnLaunch: true, memory }] }, new Set([agent.id])) };
    const fields = normalizeHarness({ name: `${name}s`, swarmIds: [swarm.id] }, { swarmIds: new Set([swarm.id]), agentIds: new Set([agent.id]) });
    return { agent, swarm, harness: { id: randomUUID(), ...fields, options: completeOptions(registry, {}), agentOptions: {} } };
  };
  const maker = node("Maker", "You make.", [TOOLS.write]);
  const checker = node("Checker", "You check.", [TOOLS.read]);
  const harnessIds = new Set([maker.harness.id, checker.harness.id]);
  const workflow = {
    id: randomUUID(),
    ...normalizeWorkflow(
      {
        name: "Make and check",
        startId: "make",
        nodes: [
          { id: "make", kind: "harness", harnessId: maker.harness.id, label: "Make", x: 0, y: 0 },
          { id: "check", kind: "harness", harnessId: checker.harness.id, label: "Check", x: 200, y: 0 },
          { id: "done", kind: "user", label: "Done", x: 400, y: 0 },
        ],
        edges: [
          { from: "make", to: "check" },
          { from: "check", to: "done" },
        ],
      },
      { harnessIds },
    ),
  };
  return { workflow, nodeId: "make", agentId: maker.agent.id, harnesses: [maker.harness, checker.harness], swarms: [maker.swarm, checker.swarm], agents: [maker.agent, checker.agent], prompts: new Map() };
}

/** Each agent of the chain, played by its prompt: the Maker writes a file, the Checker reads one that is not there. */
function chain(request) {
  const system = systemText(request);
  const step = stepOf(request);
  if (/You review\b/.test(system)) return say("Reviewed: it holds.");
  if (/You make\b/.test(system)) return step === 0 ? call("write", { file_path: "made.txt", content: "made\n" }) : say("Made it.");
  if (/You check\b/.test(system)) return step === 0 ? call("read", { file_path: "missing.txt" }) : say("Checked: fine.");
  return say(`Unscripted: ${system.slice(0, 80)}`);
}
const agentOf = (conversation, pattern) => conversation.filter((request) => pattern.test(systemText(request)));
const otherModel = (provider) => ({ ...runModel(provider), modelId: OTHER_MODEL, name: "Invented Other" });

test("a training's run drives the whole workflow: each node works in turn, and its record holds what each did", async (t) => {
  const { root, provider, conversation } = await setUp(t, chain);
  const place = chainPlace();
  const folder = join(root, "run");
  const problem = { title: "Make", text: "Make made.txt.", folder: null };
  const result = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem, arrives: message, folder });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.deepEqual(result.nodes, ["make", "check"]);
  assert.equal(firstUser(agentOf(conversation(), /You make\b/)[0]), problem.text, "the problem arrives where the workflow starts");
  assert.equal(firstUser(agentOf(conversation(), /You check\b/)[0]), "Made it.", "Make's answer goes along its arrow to Check");
  assert.equal(result.answer, "Checked: fine.", "the run's answer is what the workflow gives back at its end");
  assert.match(result.output, /^# Answer\nChecked: fine\.\n/);
  assert.match(result.output, /^added {3}made\.txt \(1 line\)$/m, "the files any node wrote");
  const trace = (await readFile(join(folder, "trace.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(trace.some((event) => event.node === "make" && event.type === "tool/call" && event.data.name === "write"));
  assert.ok(trace.some((event) => event.node === "check" && event.type === "tool/call" && event.data.name === "read"));
  assert.deepEqual(result.failures.map((failure) => [failure.tool, failure.kind]), [["read", "error"]], "tool failures are counted over the whole run");
  const run = JSON.parse(await readFile(join(folder, "run.json"), "utf8"));
  // The problem, given to the harness the workflow starts at, then each answer along its arrow.
  assert.deepEqual(run.messages.map((item) => [item.from, item.to, item.text]), [["make", ["make"], problem.text], ["make", ["check"], "Made it."], ["check", ["done"], "Checked: fine."]]);
  assert.deepEqual(run.worked, [{ id: "make", label: "Make" }, { id: "check", label: "Check" }]);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(folder, "definition.json"), "utf8"))), ["make", "check"]);
  assert.equal(result.stats.toolCalls, 2);
});

test("a version that changes the agent of a node the trained agent is not in is measured: that node opens on it, with the trained model only", async (t) => {
  const { root, provider, conversation } = await setUp(t, chain);
  const place = chainPlace();
  const version = startVersion({ ...place, agentId: place.agentId });
  version.agents.checker.prompt = "You check, as trained.";
  const training = { id: randomUUID(), name: "Maker training" };
  const problem = { title: "Make", text: "Make made.txt.", folder: null };
  const measured = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), candidate: { training, version }, problem, arrives: message, folder: join(root, "candidate") });
  assert.equal(measured.counted, true, measured.stop ?? "");
  assert.deepEqual(measured.trainings.applied.map((item) => item.trainingId), [training.id]);
  assert.equal(measured.definitions.check.agents[0].prompt, "You check, as trained.");
  assert.equal(agentOf(conversation(), /You check, as trained\./).length, 2, "the Checker ran on the change");
  // Kept, it applies when the workflow runs on the trained model, and not on another.
  const trainings = new Map([[indexKey(place.workflow.id, place.agentId, modelKey("Invented", RUN_MODEL)), { training, version }]]);
  const trained = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), trainings, problem, arrives: message, folder: join(root, "trained") });
  assert.equal(trained.definitions.check.agents[0].prompt, "You check, as trained.");
  const other = await inPlace({ runtime: runtimeOf(provider), place, model: otherModel(provider), trainings, problem, arrives: message, folder: join(root, "other") });
  assert.equal(other.counted, true, other.stop ?? "");
  assert.equal(other.definitions.check.agents[0].prompt, "You check.");
  assert.deepEqual(other.trainings.applied, []);
});

test("a version that adds a harness node between the two and rewires the arrows runs through three nodes with the trained model, through two with another", async (t) => {
  const { root, provider, conversation } = await setUp(t, chain);
  const place = chainPlace();
  const version = startVersion({ ...place, agentId: place.agentId });
  version.agents.reviewer = { prompt: "You review what was made.", agent: { name: "Reviewer", toolDescription: "", tools: [TOOLS.read], effort: null, sampling: {}, options: {} }, toolTexts: {}, reminders: [], sanitizer: [], aliases: [] };
  version.swarms.reviewers = { swarm: { name: "Reviewers", agents: [{ agent: "reviewer", starts: true, memory: { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" } }], launches: [], parallel: 1, serial: 4 } };
  version.harnesses.reviewing = { harness: { name: "Reviewing", swarms: ["reviewers"] }, options: structuredClone(version.harnesses.makers.options) };
  version.workflow.nodes.splice(1, 0, { id: "review", kind: "harness", label: "Review", harness: "reviewing" });
  version.workflow.edges = [{ from: "make", to: "review" }, { from: "review", to: "check" }, { from: "check", to: "done" }];
  const trainings = new Map([[indexKey(place.workflow.id, place.agentId, modelKey("Invented", RUN_MODEL)), { training: { id: randomUUID(), name: "Maker training" }, version }]]);
  const problem = { title: "Make", text: "Make made.txt.", folder: null };
  const trained = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), trainings, problem, arrives: message, folder: join(root, "trained") });
  assert.equal(trained.counted, true, trained.stop ?? "");
  assert.deepEqual(trained.nodes, ["make", "review", "check"]);
  assert.equal(firstUser(agentOf(conversation(), /You review what was made/)[0]), "Made it.");
  assert.equal(firstUser(agentOf(conversation(), /You check\b/)[0]), "Reviewed: it holds.");
  assert.equal(trained.answer, "Checked: fine.");
  assert.deepEqual(trained.definitions.review.agents[0].models.map((item) => item.modelId), [RUN_MODEL], "the added agent runs on the trained model");
  const other = await inPlace({ runtime: runtimeOf(provider), place, model: otherModel(provider), trainings, problem, arrives: message, folder: join(root, "other") });
  assert.equal(other.counted, true, other.stop ?? "");
  assert.deepEqual(other.nodes, ["make", "check"]);
});

test("each run starts from its own copy of the folder", async (t) => {
  const { root, provider, conversation } = await setUp(t, (request) => {
    const step = stepOf(request);
    if (step === 0) return call("read", { file_path: "a.txt" });
    if (step === 1) return call("write", { file_path: "a.txt", content: "changed\n" });
    return say("Changed a.txt.");
  });
  const place = messagePlace(provider, { tools: [TOOLS.read, TOOLS.write] });
  const start = join(root, "problem", "folder");
  await mkdir(start, { recursive: true });
  await writeFile(join(start, "a.txt"), "one\n");
  const problem = { title: "Change", text: "Change a.txt.", folder: start };
  for (const i of [1, 2]) {
    const result = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem, arrives: message, folder: join(root, "runs", String(i)) });
    assert.match(result.output, /^changed a\.txt \(\+1 -1\)$/m);
  }
  const reads = conversation().filter((request) => stepOf(request) === 1).map((request) => toolResults(request).at(-1).text);
  assert.equal(reads.length, 2);
  for (const text of reads) assert.match(text, /one/, "each run read the problem's file as it was");
  assert.equal(await readFile(join(start, "a.txt"), "utf8"), "one\n", "the problem's folder is never worked in");
  assert.equal(await readFile(join(root, "runs", "1", "work", "a.txt"), "utf8"), "changed\n");
});

test("no run sees another's swarm memory, nor the person's", async (t) => {
  const { root, provider, conversation } = await setUp(t, (request) => {
    const step = stepOf(request);
    if (step === 0) return call("memory_read", {});
    if (step === 1) return call("memory_write", { key: "note", value: "left by a run" });
    return say("Noted.");
  });
  const place = messagePlace(provider, { tools: [TOOLS.memoryRead, TOOLS.memoryWrite] });
  // The person's own memory of the same swarm, as their runs keep it.
  const persons = join(engineHome, "swarm-memory", `${place.swarms[0].id}.json`);
  const kept = `${JSON.stringify({ entries: { secret: "the person's own" }, version: 1, changes: [] })}\n`;
  await writeFile(persons, kept);
  const problem = { title: "Remember", text: "Remember something.", folder: null };
  for (const i of [1, 2]) await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem, arrives: message, folder: join(root, "runs", String(i)) });
  const reads = conversation().filter((request) => stepOf(request) === 1).map((request) => toolResults(request).at(-1).text);
  assert.equal(reads.length, 2);
  for (const text of reads) {
    assert.doesNotMatch(text, /the person's own/);
    assert.doesNotMatch(text, /left by a run/);
  }
  assert.equal(await readFile(persons, "utf8"), kept, "the person's memory is as it was");
  assert.deepEqual(await readdir(join(engineHome, "swarm-memory")), [`${place.swarms[0].id}.json`], "each run's own memory is removed");
  await rm(persons);
});

test("a trained agent with its own model runs on the run's model, the reference included", async (t) => {
  const { root, provider, conversation } = await setUp(t, () => say("Done."));
  const place = messagePlace(provider, { tools: [TOOLS.read], ownModel: true });
  const problem = { title: "Work", text: "Do the work.", folder: null };
  const reference = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), reasoning: true, problem, arrives: message, folder: join(root, "reference", "1") });
  const version = startVersion({ ...place, agentId: place.agents[0].id });
  version.agents[Object.keys(version.agents)[0]].prompt = "You work, trained.";
  const training = { id: randomUUID(), name: "Invented training" };
  const trained = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), candidate: { training, version }, problem, arrives: message, folder: join(root, "runs", "1") });
  for (const result of [reference, trained]) {
    assert.deepEqual(result.definition.agents[0].models.map((item) => item.modelId), [RUN_MODEL]);
  }
  assert.deepEqual(trained.trainings.applied.map((item) => item.trainingId), [training.id]);
  // What the trainer sets for every run, which no model reads, holds over a version that copied the place's value.
  assert.equal(version.harnesses.doer.options["offline-wait"].offlineWait, 0);
  for (const result of [reference, trained]) assert.equal(result.definition.options["offline-wait"].offlineWait, null, "a provider that goes away is waited for");
  assert.deepEqual(reference.trainings.applied, []);
  const models = conversation().map((request) => request.body.model);
  assert.equal(models.length, 2);
  assert.ok(models.every((id) => id === RUN_MODEL), JSON.stringify(models));
  assert.ok(systemText(conversation()[1]).includes("You work, trained."), "the candidate's prompt reached the model");
  assert.ok(!systemText(conversation()[0]).includes("You work, trained."), "the reference ran the place as it is");
});

test("the reference runs with reasoning on where its model reasons", async (t) => {
  // The level a model that reasons is given is the rule's (training-place.test.mjs, "reasoning on"). A model no
  // catalog describes, as an invented one, does not reason for the engine, which refuses it any effort, off
  // included: the reference runs it with none, whatever effort was chosen, where a run of it as chosen cannot start.
  const { root, provider } = await setUp(t, () => say("Done."));
  const place = messagePlace(provider, { tools: [TOOLS.read] });
  const problem = { title: "Work", text: "Do the work.", folder: null };
  const effortOf = (result) => result.definition.agents[0].models[0].effort ?? null;
  const run = (effort, i) => inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider, effort), reasoning: true, problem, arrives: message, folder: join(root, String(i)) });
  for (const [i, effort] of [[1, "none"], [2, "high"], [3, null]]) {
    const result = await run(effort, i);
    assert.equal(result.counted, true, result.stop ?? "");
    assert.equal(effortOf(result), null);
    assert.equal(JSON.parse(await readFile(join(root, String(i), "definition.json"), "utf8")).h.agents[0].models[0].effort, undefined, "definition.json records it");
  }
  const asChosen = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider, "none"), problem, arrives: message, folder: join(root, "as-chosen") });
  assert.equal(asChosen.counted, false, "without reasoning asked, the effort chosen is the run's");
  assert.match(asChosen.stop, /does not support reasoning effort/);
});

test("a model the user declares to take an effort runs at the effort chosen, and the reference at its default level", async (t) => {
  // The run's model is invented, so no table knows it; the person's declaration in the Models window gives it levels.
  const { root, provider, conversation } = await setUp(t, () => say("Done."));
  const place = messagePlace(provider, { tools: [TOOLS.read] });
  const problem = { title: "Work", text: "Do the work.", folder: null };
  const runtime = runtimeOf(provider, { modelSettings: { [modelKey("Invented", RUN_MODEL)]: { reasoning: "effort" } } });
  const asChosen = await inPlace({ runtime, place, model: runModel(provider, "high"), problem, arrives: message, folder: join(root, "as-chosen") });
  assert.equal(asChosen.counted, true, asChosen.stop ?? "");
  assert.deepEqual(asChosen.definition.agents[0].models[0].efforts, ["none", "low", "medium", "high"]);
  assert.equal(conversation().at(-1).body.reasoning_effort, "high", "the effort chosen reached the provider");
  const reference = await inPlace({ runtime, place, model: runModel(provider, "none"), reasoning: true, problem, arrives: message, folder: join(root, "reference") });
  assert.equal(reference.counted, true, reference.stop ?? "");
  assert.equal(reference.definition.agents[0].models[0].effort, "medium");
  assert.equal(conversation().at(-1).body.reasoning_effort, "medium", "reasoning on: the model's default level, never off");
});

test("a delete inside work/ is allowed once, any other approval is refused and counted, and a question nobody answers ends the run on it", async (t) => {
  const { root, provider, conversation } = await setUp(t, (request) => {
    const step = stepOf(request);
    if (step === 0) return call("write", { file_path: "scratch.txt", content: "notes\n" });
    if (step === 1) return call("bash", { description: "Delete the scratch file", command: "rm scratch.txt" });
    if (step === 2) return call("write", { file_path: "ask-me.txt", content: "asked\n" });
    if (step === 3) return call("ask_user_question", { questions: [{ id: "q1", question: "Which colour?" }] });
    return say("Done.");
  });
  const rules = [...completeOptions(registry, {})["permission-rules"].permissionRules, { permission: "edit", pattern: "ask-me.txt", action: "ask" }];
  // As a board's teams run: every call allowed, a plain rm asked for by the shell's policy; and one write asked for.
  const place = messagePlace(provider, { tools: [TOOLS.write, TOOLS.bash, TOOLS.ask], options: { "permission-modes": { permissionMode: "full" }, "permission-rules": { permissionRules: rules } } });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem: { title: "Tidy", text: "Tidy up.", folder: null }, arrives: message, folder, person: { answer: "", answered: 3 } });
  assert.equal(result.counted, true, "a run that ended on a question is a run");
  assert.equal(result.stop, null);
  assert.deepEqual(result.unanswered, { approvals: 1, questions: 0 });
  assert.deepEqual(result.asked, { answered: 0, endedOnQuestion: true });
  const stats = JSON.parse(await readFile(join(folder, "stats.json"), "utf8"));
  assert.deepEqual([stats.unanswered, stats.asked], [{ approvals: 1, questions: 0 }, { answered: 0, endedOnQuestion: true }]);
  assert.equal(existsSync(join(folder, "work", "scratch.txt")), false, "the delete in work/ was allowed");
  assert.equal(existsSync(join(folder, "work", "ask-me.txt")), false, "the other approval was refused");
  const last = toolResults(conversation().at(-1)).map((item) => item.text);
  assert.equal(last.length, 3, "the model was not called again after its question");
  assert.match(last[2], /Nobody answers approvals on a board/, "the write it asked for was refused, with the board's sentence");
  assert.doesNotMatch(last[1], /rejected/, "the delete was allowed");
  assert.match(result.output, /^# Questions to the person\nAsked: Which colour\?\nNot answered: the run ended on this question\.$/m);
  const failures = JSON.parse(await readFile(join(folder, "failures.json"), "utf8"));
  assert.deepEqual(failures.map((failure) => failure.tool), ["write"], "the refused write is a failure; ending on a question is none");
});

test("a question to the person is answered with the set-up's answer, as a person answers it in a run, up to the number set", async (t) => {
  const ANSWER = "Choose one yourself, and go on.";
  const { root, provider, conversation } = await setUp(t, (request) => {
    const step = stepOf(request);
    if (step === 0) return call("ask_user_question", { questions: [{ id: "q1", question: "Which colour?" }] });
    if (step === 1) return call("ask_user_question", { questions: [{ id: "q2", question: "Which size?" }] });
    if (step === 2) return call("ask_user_question", { questions: [{ id: "q3", question: "Which shape?" }] });
    return say("Done.");
  });
  const place = messagePlace(provider, { tools: [TOOLS.ask] });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem: { title: "Paint", text: "Paint it.", folder: null }, arrives: message, folder, person: { answer: ANSWER, answered: 2 } });
  assert.equal(result.counted, true);
  assert.deepEqual(result.asked, { answered: 2, endedOnQuestion: true }, "two answered, the third past the number ended the run");
  const results = toolResults(conversation().at(-1)).map((item) => item.text);
  assert.equal(results.length, 2);
  for (const text of results) assert.ok(text.includes(ANSWER), `the model read the answer: ${text}`);
  assert.match(result.output, /^Asked: Which colour\?\nAnswered: Choose one yourself, and go on\.\nAsked: Which size\?\nAnswered: Choose one yourself, and go on\.\nAsked: Which shape\?\nNot answered: the run ended on this question\.$/m);
  const trace = await readFile(join(folder, "trace.jsonl"), "utf8");
  assert.ok(trace.includes("Which colour?") && trace.includes(ANSWER), "the trace keeps the question and the answer");
});

test("the person's Model option is neither read nor written", async (t) => {
  const { root, provider, conversation } = await setUp(t, () => say("Done."));
  const place = messagePlace(provider, { tools: [TOOLS.read] });
  const runtime = runtimeOf(provider);
  const result = await inPlace({ runtime, place, model: runModel(provider), problem: { title: "Work", text: "Do the work.", folder: null }, arrives: message, folder: join(root, "run") });
  assert.equal(result.counted, true);
  assert.deepEqual(runtime.read, [], "the person's workflow options were not read");
  assert.equal(conversation()[0].body.model, RUN_MODEL);
  const served = await runtime();
  assert.deepEqual(Object.keys(served).sort(), ["env", "listings", "mcpSecrets", "modelSettings", "providers", "workflowOptions"]);
});

test("a refused key or a spent quota stops the training; an overflow or a bad request is a run with a failure; a model's error is a run", async (t) => {
  const answers = {
    key: () => fail(401, { code: "invalid_api_key", message: "Incorrect API key provided." }),
    quota: () => fail(429, { code: "insufficient_quota", type: "insufficient_quota", message: "You exceeded your current quota, please check your plan and billing details." }),
    overflow: () => overflow(),
    "bad request": () => fail(400, { code: "invalid_request", type: "invalid_request_error", message: "Unsupported parameter: top_k." }),
    breaker: () => call("read", { path: "a.txt" }),
  };
  const { root, provider } = await setUp(t, (request) => answers[firstUser(request)]());
  const place = messagePlace(provider, { tools: [TOOLS.read], options: { "compaction-triggers": { autoCompact: false } } });
  const results = {};
  for (const text of Object.keys(answers)) {
    results[text] = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem: { title: text, text, folder: null }, arrives: message, folder: join(root, text.replace(" ", "-")) });
  }
  for (const text of ["key", "quota"]) {
    assert.equal(results[text].counted, false, text);
    assert.match(results[text].stop, /^The provider of Invented Small failed: /, text);
    assert.equal(existsSync(join(root, text, "output.md")), false, `${text}: nothing of it is measured`);
  }
  assert.match(results.quota.stop, /quota/);
  const kinds = (text) => results[text].failures.map((failure) => failure.kind);
  assert.equal(results.overflow.counted, true);
  assert.ok(kinds("overflow").includes("overflow"), JSON.stringify(results.overflow.failures));
  assert.equal(results["bad request"].counted, true);
  assert.ok(kinds("bad request").includes("bad-request"), JSON.stringify(results["bad request"].failures));
  assert.equal(results.breaker.counted, true);
  assert.ok(kinds("breaker").includes("breaker"), JSON.stringify(results.breaker.failures));
  assert.ok(existsSync(join(root, "breaker", "output.md")));
});

test("the run's sessions are removed", async (t) => {
  const { root, provider } = await setUp(t, (request) => (stepOf(request) === 0 ? call("memory_write", { key: "k", value: "v" }) : say("Done.")));
  const place = messagePlace(provider, { tools: [TOOLS.memoryWrite] });
  const folder = join(root, "run");
  const id = randomUUID();
  const result = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem: { title: "Work", text: "Do the work.", folder: null }, arrives: message, folder, id });
  assert.equal(result.counted, true);
  assert.ok(result.stats.cost, "the run's cost was read from its sessions before they went");
  const work = await realpath(join(folder, "work"));
  assert.deepEqual(await engine.sessions({ folder: work }), []);
  assert.deepEqual(await readdir(join(engineHome, "swarm-memory")), []);
  assert.ok(!(await readdir(join(engineHome, "nodes"))).some((name) => name.startsWith(id.replaceAll("-", ""))), "the node's folder is removed");
});

// A board arrival: the predefined Software development board and its Architect, as the server reads them.

/** The predefined items of a board team's workflow, read as the server reads them, and its place, led by `agentId`. */
async function teamPlace(flowId, agentId) {
  const agents = (await readBuiltins("agents")).flatMap((value) => {
    const fields = toAgentFields(value, { stored: true });
    return fields ? [{ id: value.id, ...fields }] : [];
  });
  const agentIds = new Set(agents.map((agent) => agent.id));
  const swarms = (await readBuiltins("swarms")).flatMap((value) => {
    const fields = normalizeSwarm(value, agentIds);
    return fields ? [{ id: value.id, ...fields }] : [];
  });
  const known = { swarmIds: new Set(swarms.map((swarm) => swarm.id)), agentIds };
  const harnesses = (await readBuiltins("harnesses")).flatMap((value) => {
    const fields = normalizeHarness(value, known);
    return fields ? [{ id: value.id, ...fields, options: completeOptions(registry, fields.options), agentOptions: completeAgentOptions(registry, fields.agentOptions) }] : [];
  });
  const workflows = (await readBuiltins("workflows")).flatMap((value) => {
    const fields = normalizeWorkflow(value, { harnessIds: new Set(harnesses.map((harness) => harness.id)) });
    return fields ? [{ id: value.id, ...fields }] : [];
  });
  const workflow = workflows.find((item) => item.id === flowId);
  const prompts = new Map();
  for (const agent of agents) for (const prompt of agent.prompts) if (prompt.path && !prompts.has(prompt.path)) prompts.set(prompt.path, (await readPrompt(prompt.path))?.text ?? "");
  const place = placeOf({ workflow, nodeId: "team", harnesses, swarms, agents, prompts });
  return { ...place, workflow, nodeId: "team", agentId };
}

/** The Architect's place. */
const architectPlace = () => teamPlace(ARCHITECT_FLOW, ARCHITECT);

/** The Software development board, as the person's server reads it. */
async function softwareBoard(home) {
  const boards = boardsApi({ home, readJson: async () => null, json: () => {}, writeState: async () => {}, serialize: (job) => job(), readPredefined: () => readBuiltins("boards") });
  return boards.readBoard(SOFTWARE);
}

/** The story, its text longer than a message the LittleWhale preset would save as a file, which a board's run never does. */
const STORY = { title: "A small house to walk through", text: `A single page that shows a small house a person walks through. ${"Each room of the house matters to the person who walks through it. ".repeat(70)}`.trim(), folder: null };
const ARRIVES = { on: "board", board: SOFTWARE, column: "refinement", type: "story" };
const parts = { story: "As a person, I want to walk through a house, so that I see its rooms.", builds: "The page and its house.", untouched: "Everything else.", accepted: "The page opens with a double click and shows the house." };

/** The Architect, played: a design note, one development ticket, and its verdict. */
function architect(request) {
  if (!/You are the Architect\b/.test(systemText(request))) return say(`Unscripted: ${systemText(request).slice(0, 80)}`);
  const step = stepOf(request);
  if (step === 0) return call("ticket_note", { text: "Design: one page, index.html, drawing the house." });
  if (step === 1) return call("ticket_create", { type: "development", title: "Draw the house", ...parts });
  if (step === 2) return call("ticket_finish", { verdict: "advance", note: "Designed: one task, T-2." });
  return say("Architect done.");
}

test("a board problem wakes the Architect on a scratch board with the pump's message", async (t) => {
  const { root, provider, conversation } = await setUp(t, architect);
  const personsHome = join(root, "person");
  const board = await softwareBoard(personsHome);
  const folder = join(root, "runs", "1", "house", "1");
  const result = await inPlace({ runtime: runtimeOf(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const opening = firstUser(conversation()[0]);
  assert.match(opening, /^You are /, "the board's message, as the pump composes it");
  assert.match(opening, /A ticket to take: T-1/);
  assert.ok(opening.includes(STORY.title), "it names the problem's ticket");
  assert.ok(opening.includes(STORY.text), "with its description");
  assert.match(systemText(conversation()[0]), /You are the Architect\b/);
  assert.ok(STORY.text.length > 4000);
  for (const request of conversation()) assert.ok(!JSON.stringify(request.body.messages).includes("<pasted_text"), "the board's message is never made a file: the board's options hold");
  assert.ok(opening.includes(`Folder: ${await realpath(join(folder, "work"))}\nBranch: main\nThis folder is the project's directory.`), "it works in the run's own folder, the scratch board's directory");
  assert.match(opening, new RegExp(`Board ${SOFTWARE}; ticket T-1; actor architect; fresh call\\.$`), "with the board's link");
});

test("board tools answer against the scratch board, and the output lists its tickets", async (t) => {
  const { root, provider, conversation } = await setUp(t, architect);
  const personsHome = join(root, "person");
  const board = await softwareBoard(personsHome);
  const folder = join(root, "run");
  const result = await inPlace({ runtime: runtimeOf(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const answers = conversation().flatMap((request) => toolResults(request));
  assert.ok(answers.every((item) => !/no board tools|could not be read/.test(item.text)), JSON.stringify(answers));
  assert.match(result.output, /^# On the board$/m);
  assert.match(result.output, /^Note on T-1 \(note\): Design: one page, index\.html, drawing the house\.$/m);
  assert.match(result.output, /^Created T-2, development, "Draw the house", ended in todo:/m);
  // A story the Architect advances waits In progress for the tickets under it.
  assert.match(result.output, /^Moved T-1 from refinement to in-progress$/m);
  const state = JSON.parse(await readFile(join(folder, "home", "boards", SOFTWARE, "state.json"), "utf8"));
  assert.deepEqual(state.tickets.map((ticket) => ticket.id), ["T-1", "T-2"], "the scratch board holds the tickets");
  assert.equal(existsSync(join(personsHome, "boards")), false, "the person's boards are not touched");
  assert.ok(existsSync(join(folder, "work", "AGENTS.md")), "the board's folder was prepared as any board's is");
  assert.doesNotMatch(result.output, /AGENTS\.md/, "what the board prepared is not the run's work");
});

// Asking on a board: the team asks the ticket's creator, the person, who is played by the set-up's answer.

const ASK = "1. The plan has nine tasks, past the rules' eight: how do I split the story? I would make two stories.";
const PERSONS_ANSWER = "I cannot answer your questions now. Decide each of them yourself, from what you were asked and what you found, and go on with the work.";

/** The board as the scratch board holds it now, read at once: its tickets and their notes' kinds. */
const boardNow = (folder) => JSON.parse(readFileSync(join(folder, "home", "boards", SOFTWARE, "state.json"), "utf8"));

/** The call a request belongs to: the board's message it answers (the last one), and the steps since. */
function callOf(request) {
  const messages = request.body.messages ?? [];
  const start = messages.findLastIndex((item) => item.role === "user" && /; actor architect; (fresh|resumed) call\.$/.test(textOf(item)));
  return { message: start < 0 ? "" : textOf(messages[start]), step: messages.slice(start + 1).filter((item) => item.role === "assistant").length };
}

/**
 * The Architect, played: on the story it asks its creator, and asks again in each later call while `asks` lasts;
 * answered, it creates one task and advances the story. What the board held when it asked and when the story came
 * back is kept in `seen`, with the request that opened the call it was called again in.
 */
function askingArchitect(folder, { asks = 1 } = {}) {
  const seen = { asked: [], back: [], resumed: [] };
  let asked = 0;
  const play = (request) => {
    if (!/You are the Architect\b/.test(systemText(request))) return say(`Unscripted: ${systemText(request).slice(0, 80)}`);
    const { message, step } = callOf(request);
    if (message.includes("Your questions on T-1 were answered by the person")) {
      if (step === 0) {
        seen.back.push(boardNow(folder));
        seen.resumed.push(request);
      }
    }
    const asking = asked < asks;
    if (step === 0 && asking) {
      asked += 1;
      return call("ticket_ask", { questions: ASK });
    }
    if (step === 1 && seen.asked.length < asked) {
      seen.asked.push(boardNow(folder));
      return say("Asked the person.");
    }
    if (step === 0) return call("ticket_create", { type: "development", title: "Draw the house", ...parts });
    if (step === 1) return call("ticket_finish", { verdict: "advance", note: "Decided: one task, T-2." });
    return say("Architect done.");
  };
  return { play, seen };
}

/**
 * The server's side of a run whose model lists a window the team's first call fits in whole: an unlisted model is
 * given a small one, and the team's harness then drops the call's oldest turns when it is called again.
 */
const roomyRuntime = (provider) => runtimeOf(provider, { listings: async () => ({ [provider.id]: [{ id: RUN_MODEL, name: "Invented Small", contextWindow: 131_072 }] }) });

const roleIn = (board, column) => board.columns.find((item) => item.id === column)?.role ?? null;

test("a team that asks the person on a board ends its call there, is answered by the set-up as the person would answer, and goes on in the conversation it asked in", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-ask-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = askingArchitect(folder);
  const { provider, conversation } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  const human = board.actors.find((actor) => actor.kind === "human").id;
  const id = randomUUID();
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, id, person: { answer: PERSONS_ANSWER, answered: 3 } });
  assert.equal(result.counted, true, result.stop ?? "");

  // After the ask: the same ticket, no new one, assigned to its creator, the person, in the column an asked ticket waits in.
  const [atAsk] = architect.seen.asked;
  assert.deepEqual(atAsk.tickets.map((ticket) => ticket.id), ["T-1"], "no ticket was made for the question");
  const asked = atAsk.tickets[0];
  assert.equal(asked.creator, human);
  assert.equal(asked.assignee, human, "the ticket is assigned to its creator, the person");
  assert.equal(roleIn(board, asked.column), "feedback");

  // The team's call ended as a finished call: its turn ended without an error, no attempt was counted, and it was not called again on its own.
  const trace = (await readFile(join(folder, "trace.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const leads = [...new Set(trace.filter((event) => event.type === "turn/end" && event.node === "team").map((event) => event.sessionId))];
  const firstEnd = trace.find((event) => event.type === "turn/end" && event.sessionId === leads[0]);
  assert.notEqual(firstEnd.data.reason.kind, "error", JSON.stringify(firstEnd.data.reason));
  assert.equal(asked.attempts ?? 0, 0, "no attempt was counted: the ask is a verdict");
  const fresh = conversation().filter((request) => /You are the Architect\b/.test(systemText(request)) && callOf(request).step === 0 && /fresh call\.$/.test(callOf(request).message));
  assert.equal(fresh.length, 1, "the call was not tried again");

  // The answer comes: the ticket is back with the team, which is called on the conversation it asked in, with the board's own message.
  const [atBack] = architect.seen.back;
  assert.deepEqual(atBack.tickets.map((ticket) => ticket.id), ["T-1"]);
  assert.equal(roleIn(board, atBack.tickets[0].column), "refinement", "back where it was asked from");
  assert.equal(atBack.tickets[0].assignee, "architect", "back with the team");
  assert.ok(atBack.tickets[0].snapshots?.architect, "the board kept the team's conversation with the ticket when its call ended");
  const [resumed] = architect.seen.resumed;
  const history = JSON.stringify(resumed.body.messages);
  assert.ok(history.includes("A ticket to take: T-1") && history.includes("ticket_ask"), "the conversation it asked in, whole");
  const { message: back } = callOf(resumed);
  assert.match(back, /Your questions on T-1 were answered by the person: it came back to you\./);
  assert.ok(back.includes(PERSONS_ANSWER), "the person's answer is in the board's message");
  assert.match(back, new RegExp(`Board ${SOFTWARE}; ticket T-1; actor architect; resumed call\\.$`));

  // It created its task and gave its verdict; the run's record holds the question, the answer and the tickets.
  assert.deepEqual(result.asked, { answered: 1, endedOnQuestion: false });
  assert.deepEqual(JSON.parse(await readFile(join(folder, "stats.json"), "utf8")).asked, { answered: 1, endedOnQuestion: false });
  assert.ok(result.output.includes(`Note on T-1 (question): ${ASK}`), result.output);
  assert.ok(result.output.includes(`Note on T-1 (reopen): ${PERSONS_ANSWER}`), result.output);
  assert.match(result.output, /^Created T-2, development, "Draw the house", ended in todo:/m);
  assert.match(result.output, /^Moved T-1 from refinement to in-progress$/m);
  assert.deepEqual(JSON.parse(await readFile(join(folder, "failures.json"), "utf8")), []);
  assert.deepEqual(await engine.sessions({ folder: await realpath(join(folder, "work")) }), [], "every conversation of the run is removed");
});

test("past the questions answered in a run, a team's question ends the run on it, the ticket waiting for the person", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-ask-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = askingArchitect(folder, { asks: 2 });
  const { provider } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, person: { answer: PERSONS_ANSWER, answered: 1 } });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(result.stop, null);
  assert.deepEqual(result.asked, { answered: 1, endedOnQuestion: true }, result.output);
  assert.deepEqual(JSON.parse(await readFile(join(folder, "stats.json"), "utf8")).asked, { answered: 1, endedOnQuestion: true });
  assert.equal(architect.seen.resumed.length, 1, "called again once, for the one answer");
  const end = boardNow(folder);
  assert.deepEqual(end.tickets.map((ticket) => ticket.id), ["T-1"]);
  assert.equal(roleIn(board, end.tickets[0].column), "feedback");
  assert.equal(end.tickets[0].assignee, "human");
  assert.deepEqual(JSON.parse(await readFile(join(folder, "failures.json"), "utf8")), [], "ending on a question is no failure");
});

test("with no answer set, a team's question ends the run on it, the ticket assigned to the person in Feedback", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-ask-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = askingArchitect(folder);
  const { provider, conversation } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  const result = await inPlace({ runtime: runtimeOf(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, person: { answer: "", answered: 3 } });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.deepEqual(result.asked, { answered: 0, endedOnQuestion: true });
  assert.equal(architect.seen.resumed.length, 0, "nobody answered, so the team was not called again");
  assert.equal(conversation().filter((request) => /You are the Architect\b/.test(systemText(request)) && callOf(request).step === 0).length, 1);
  const end = boardNow(folder);
  assert.deepEqual(end.tickets.map((ticket) => ticket.id), ["T-1"]);
  assert.equal(roleIn(board, end.tickets[0].column), "feedback");
  assert.equal(end.tickets[0].assignee, "human");
  assert.ok(result.output.includes(`Note on T-1 (question): ${ASK}`));
  assert.match(result.output, /^Moved T-1 from refinement to feedback$/m);
});

// A call without a verdict: the board counts an attempt and offers the ticket again, as its rules and settings say.

/** A ticket as the scratch board keeps its text: its notes and the calls recorded on it. */
const ticketText = (folder, id) => JSON.parse(readFileSync(join(folder, "home", "boards", SOFTWARE, "tickets", `${id}.json`), "utf8"));

/**
 * The Architect, played: each call opens with a verdict the board refuses (a tool failure in every call), then ends
 * without a verdict, for its first `idle` calls; in the next it creates one task and advances the story. The request
 * that opened each call and the board then are kept in `seen`.
 */
function idleArchitect(folder, { idle = Number.POSITIVE_INFINITY } = {}) {
  const seen = { openings: [], boards: [], texts: [] };
  const play = (request) => {
    if (!/You are the Architect\b/.test(systemText(request))) return say(`Unscripted: ${systemText(request).slice(0, 80)}`);
    const { step } = callOf(request);
    if (step === 0) {
      seen.openings.push(request);
      seen.boards.push(boardNow(folder));
      seen.texts.push(ticketText(folder, "T-1"));
      return call("ticket_finish", { verdict: "done" });
    }
    if (seen.openings.length <= idle) return say("I will look at the story again later.");
    if (step === 1) return call("ticket_create", { type: "development", title: "Draw the house", ...parts });
    if (step === 2) return call("ticket_finish", { verdict: "advance", note: "Designed: one task, T-2." });
    return say("Architect done.");
  };
  return { play, seen };
}

test("a team whose call ends without a verdict is called again on its ticket with the board's message, and its verdict in the second call ends the run with both calls in its record", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-again-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = idleArchitect(folder, { idle: 1 });
  const { provider } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  assert.equal(board.settings.retryLimit, null, "the board's own setting: no limit");
  const told = [];
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, onCall: (number) => told.push(number) });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(architect.seen.openings.length, 2, "called twice");
  assert.deepEqual(told, [1, 2], "each call said as it starts");

  // The board counted an attempt and offered the ticket again; the team took it again, and its second call was a
  // fresh one with the board's own message about the earlier call.
  const [, again] = architect.seen.boards;
  const story = again.tickets.find((ticket) => ticket.id === "T-1");
  assert.equal(story.attempts, 1, "the call without a verdict counted one attempt");
  assert.equal(story.assignee, "architect", "taken again by the team");
  assert.deepEqual(architect.seen.texts[1].calls.map((item) => [item.actor, item.start]), [["architect", "fresh"]], "the board recorded the first call on the ticket");
  const { message } = callOf(architect.seen.openings[1]);
  assert.match(message, /## An earlier call on T-1\nAn earlier call of yours on T-1 ended without a verdict\./);
  assert.match(message, new RegExp(`Board ${SOFTWARE}; ticket T-1; actor architect; fresh call\\.$`));
  assert.doesNotMatch(JSON.stringify(architect.seen.openings[1].body.messages), /I will look at the story again later/, "a call without a verdict saves no context: the board starts it fresh");

  // Both calls are in the run's record: the board, the failures of each, the trace of each.
  const end = boardNow(folder);
  assert.equal(roleIn(board, end.tickets[0].column), "in-progress");
  assert.equal(end.tickets[0].attempts, 0, "a verdict starts the count again");
  assert.equal(ticketText(folder, "T-1").calls.length, 2);
  assert.deepEqual(result.teamCalls, { count: 2, errors: 0, ended: "verdict" });
  assert.deepEqual(JSON.parse(await readFile(join(folder, "stats.json"), "utf8")).teamCalls, { count: 2, errors: 0, ended: "verdict" });
  assert.match(result.output, /^# Calls of the team\nThe team was called 2 times on T-1\. The run ended on the team's verdict\.$/m);
  assert.match(result.output, /^Created T-2, development, "Draw the house", ended in todo:/m);
  assert.deepEqual(result.failures.map((item) => item.tool), ["ticket_finish", "ticket_finish"], "the refused verdict of each call");
  assert.deepEqual(JSON.parse(await readFile(join(folder, "failures.json"), "utf8")).length, 2);
  const trace = (await readFile(join(folder, "trace.jsonl"), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  assert.equal(new Set(trace.filter((event) => event.type === "turn/end" && event.node === "team").map((event) => event.sessionId)).size, 2, "the trace holds both calls' conversations");
  assert.deepEqual(await engine.sessions({ folder: await realpath(join(folder, "work")) }), [], "every conversation of the run is removed");
});

test("with the board's retry limit set, the run ends when the board offers the ticket no more, tried too often", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-again-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = idleArchitect(folder);
  const { provider } = await setUp(t, architect.play);
  const persons = await softwareBoard(join(root, "person"));
  const board = { ...persons, settings: { ...persons.settings, retryLimit: 1 } };
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(architect.seen.openings.length, 2, "tried once more than the limit of one, then offered no more");
  const end = boardNow(folder);
  assert.equal(end.tickets[0].attempts, 2);
  assert.equal(end.tickets[0].assignee, "architect", "it stays where it is, with whoever has it");
  assert.deepEqual(result.teamCalls, { count: 2, errors: 0, ended: "tried" });
  assert.match(result.output, /^Note on T-1 \(system\): Architect was called 2 times on T-1 and ended without a verdict each time, so it is not offered again until the person moves it or cancels it\.$/m);
  assert.match(result.output, /^The team was called 2 times on T-1\. The run ended when the board offered T-1 no more: it was tried too often without a verdict\.$/m);
});

test("with no limit, a team that never gives a verdict is called again and again until Stop, which ends the run after the call under way", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-again-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = idleArchitect(folder);
  const { provider } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  let asked = 0;
  // Stop is pressed while the third call is under way.
  const stopping = async () => {
    asked += 1;
    return architect.seen.openings.length >= 3;
  };
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, stopping });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(architect.seen.openings.length, 3, "no call started after Stop");
  assert.ok(asked >= 3, "Stop is looked at after each call");
  const end = boardNow(folder);
  assert.equal(end.tickets[0].attempts, 3, "the call under way ended as the board ends one");
  assert.deepEqual(result.teamCalls, { count: 3, errors: 0, ended: "stopped" });
  assert.match(result.output, /^The team was called 3 times on T-1\. The run was stopped by the person after its last call\.$/m);
  assert.equal(result.failures.length, 3);
});

// A call that ends in an error: on a board a failure of the team for a while, which counts no attempt; the board waits
// (from a minute, doubled each time in a row, to fifteen) and calls the team again on the same ticket.

/** A clock that waits no time: each wait moves it on at once, and its time is read at each call's start. */
function instantClock() {
  let now = Date.parse("2026-12-16T09:00:00.000Z");
  return { now: () => now, setTimeout: (fn, ms) => ((now += ms), setImmediate(fn)) };
}

/** A request the provider refuses as malformed: the run's own error, which a board tries again after a wait. */
const refused = () => fail(400, { code: "invalid_request", type: "invalid_request_error", message: "Unsupported parameter: top_k." });

/**
 * The Architect, played: each call opens with a verdict the board refuses (a tool failure in every call); its first
 * `failing` calls then end in an error (`error`, the step's answer), and the next creates one task and advances the
 * story. The board, the ticket's text and the request when each call opens are kept in `seen`.
 */
function failingArchitect(folder, { failing = 1, error = refused } = {}) {
  const seen = { openings: [], boards: [], texts: [] };
  const play = (request) => {
    if (!/You are the Architect\b/.test(systemText(request))) return say(`Unscripted: ${systemText(request).slice(0, 80)}`);
    const { step } = callOf(request);
    if (step === 0) {
      seen.openings.push(request);
      seen.boards.push(boardNow(folder));
      seen.texts.push(ticketText(folder, "T-1"));
      return call("ticket_finish", { verdict: "done" });
    }
    if (seen.openings.length <= failing) return error(step);
    if (step === 1) return call("ticket_create", { type: "development", title: "Draw the house", ...parts });
    if (step === 2) return call("ticket_finish", { verdict: "advance", note: "Designed: one task, T-2." });
    return say("Architect done.");
  };
  return { play, seen };
}

test("a team's call that ends in an error counts no attempt; the run waits a minute as the board does and calls the team again, and its verdict then ends the run with both calls and their failures in its record", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-error-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = failingArchitect(folder);
  const { provider } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  const clock = instantClock();
  const startedAt = [];
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, clock, onCall: () => startedAt.push(clock.now()) });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(architect.seen.openings.length, 2, "called again after the error");
  assert.deepEqual([startedAt[1] - startedAt[0]], [PUMP_LIMITS.first], "after the pump's first wait");

  // The board recorded the call, counted no attempt, and the team took the ticket again on the board's message.
  const [, again] = architect.seen.boards;
  const story = again.tickets.find((ticket) => ticket.id === "T-1");
  assert.equal(story.attempts, 0, "no attempt is counted for an error");
  assert.equal(story.assignee, "architect", "the ticket stays with the team");
  assert.deepEqual(architect.seen.texts[1].calls.map((item) => [item.actor, item.start]), [["architect", "fresh"]], "the board recorded the first call on the ticket");
  assert.match(callOf(architect.seen.openings[1]).message, new RegExp(`Board ${SOFTWARE}; ticket T-1; actor architect; fresh call\\.$`));

  const end = boardNow(folder);
  assert.equal(roleIn(board, end.tickets[0].column), "in-progress");
  assert.equal(end.tickets[0].attempts, 0);
  assert.equal(ticketText(folder, "T-1").calls.length, 2);
  assert.deepEqual(result.teamCalls, { count: 2, errors: 1, ended: "verdict" });
  assert.deepEqual(JSON.parse(await readFile(join(folder, "stats.json"), "utf8")).teamCalls, { count: 2, errors: 1, ended: "verdict" });
  assert.match(result.output, /^# Calls of the team\nThe team was called 2 times on T-1\. 1 of the calls ended in an error: the board counts no attempt for one, waits, and calls the team again\. The run ended on the team's verdict\.$/m);
  assert.match(result.output, /^Created T-2, development, "Draw the house", ended in todo:/m);
  const kinds = result.failures.map((item) => item.kind);
  assert.equal(kinds.filter((kind) => kind === "bad-request").length, 1, JSON.stringify(result.failures));
  assert.deepEqual(result.failures.filter((item) => item.tool === "ticket_finish").length, 2, "the refused verdict of each call");
  assert.equal(JSON.parse(await readFile(join(folder, "failures.json"), "utf8")).length, result.failures.length);
  assert.deepEqual(await engine.sessions({ folder: await realpath(join(folder, "work")) }), [], "every conversation of the run is removed");
});

test("errors in a row wait a minute, then two; the engine's breaker of malformed calls is such an error; and a verdict starts the count again", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-error-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = failingArchitect(folder, { failing: 2, error: () => call("memory_write", { wrong: "argument" }) });
  const { provider } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  const clock = instantClock();
  const startedAt = [];
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, clock, onCall: () => startedAt.push(clock.now()) });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(architect.seen.openings.length, 3);
  assert.deepEqual([startedAt[1] - startedAt[0], startedAt[2] - startedAt[1]], [PUMP_LIMITS.first, 2 * PUMP_LIMITS.first]);
  assert.equal(result.failures.filter((item) => item.kind === "breaker").length, 2, JSON.stringify(result.failures.map((item) => item.kind)));
  assert.equal(boardNow(folder).tickets[0].attempts, 0);
  assert.deepEqual(result.teamCalls, { count: 3, errors: 2, ended: "verdict" });
  assert.match(result.output, /^The team was called 3 times on T-1\. 2 of the calls ended in an error: the board counts no attempt for one, waits, and calls the team again\. The run ended on the team's verdict\.$/m);
});

test("Stop pressed during the wait after an error ends the run there, with no further call", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-error-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = failingArchitect(folder, { failing: Number.POSITIVE_INFINITY });
  const { provider } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  const clock = instantClock();
  const startedAt = [];
  let erredAt = null;
  // Stop is pressed half a minute into the wait after the first call.
  const stopping = async () => {
    if (architect.seen.openings.length === 1 && erredAt === null) erredAt = clock.now();
    return erredAt !== null && clock.now() - erredAt >= PUMP_LIMITS.first / 2;
  };
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, clock, stopping, onCall: () => startedAt.push(clock.now()) });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(architect.seen.openings.length, 1, "no call after Stop");
  assert.ok(clock.now() - erredAt < PUMP_LIMITS.first, "the wait ended once Stop was pressed");
  assert.deepEqual(result.teamCalls, { count: 1, errors: 1, ended: "stopped" });
  assert.match(result.output, /^The team was called 1 time on T-1\. The call ended in an error: the board counts no attempt for one, waits, and calls the team again\. The run was stopped by the person after its last call\.$/m);
  assert.equal(boardNow(folder).tickets[0].attempts, 0);
});

test("with the board's retry limit set, calls that end in an error do not use it up", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-error-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = failingArchitect(folder, { failing: 3 });
  const { provider } = await setUp(t, architect.play);
  const persons = await softwareBoard(join(root, "person"));
  const board = { ...persons, settings: { ...persons.settings, retryLimit: 1 } };
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, clock: instantClock() });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(architect.seen.openings.length, 4, "three errors past a limit of one, then its verdict");
  assert.deepEqual(architect.seen.boards.map((state) => state.tickets[0].attempts), [0, 0, 0, 0]);
  assert.deepEqual(result.teamCalls, { count: 4, errors: 3, ended: "verdict" });
});

test("a team's call that ends in the provider's failure ends the run there, not counted, and the team is not called again", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-error-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const folder = join(root, "run");
  const architect = failingArchitect(folder, { error: () => fail(401, { code: "invalid_api_key", message: "Incorrect API key provided." }) });
  const { provider } = await setUp(t, architect.play);
  const board = await softwareBoard(join(root, "person"));
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: STORY, arrives: ARRIVES, board, folder, clock: instantClock() });
  assert.equal(result.counted, false);
  assert.match(result.stop, /^The provider of Invented Small failed: /);
  assert.equal(architect.seen.openings.length, 1, "not called again");
  assert.deepEqual(result.teamCalls, { count: 1, errors: 1, ended: "error" });
  assert.equal(existsSync(join(folder, "output.md")), false, "nothing of it is measured");
});

// The Developer team on a problem of the "3D SPA development" set: one development ticket, posed as the board would.

const DEVELOPER_FLOW = "1e0a0230-0000-4000-8000-000000000003";
const DEVELOPER = "1e0a0200-0000-4000-8000-000000000009";
const CODER = "1e0a0200-0000-4000-8000-000000000011";
/** The author a board names for a project where no person's git identity is set: LittleWhale alone, with no trailer. */
const LITTLEWHALE_AUTHOR = "LittleWhale <agent@littlewhale.invalid>";

/** The first message of a request whose system prompt says who it is, or "" when it is another agent's. */
const firstOf = (request, who) => (new RegExp(`You are the ${who}\\b`).test(systemText(request)) ? firstUser(request) : "");
const lineIn = (text, label) => text.match(new RegExp(`^${label}: (.+)$`, "m"))?.[1]?.trim() ?? null;
/** The commit's author and trailer the board names, as the lead passes them on: "none" when the board named none. */
const named = (text, label) => ((lineIn(text, label) ?? "none") === "none" ? null : lineIn(text, label));

/**
 * The Developer team, played with the least of its work: the lead reads the board and has its Coder write a module
 * and its test and run the tests, then gives its verdict before anything is committed; refused, it has a Coder commit
 * the step in the folder the board named, with the author and trailer the board named, and gives its verdict again.
 */
function developerTeam(seen) {
  return (request) => {
    const step = stepOf(request);
    const coder = firstOf(request, "Coder");
    if (coder && coder.includes("Goal: commit the step.")) {
      if (step === 0) {
        const author = named(coder, "Author");
        const trailer = named(coder, "Trailer");
        return call("bash", { description: "Commit the step", command: `git add src/movement.js test/movement.test.js && git commit -q${author ? ` --author="${author}"` : ""} -m "Step a position by the keys held"${trailer ? ` -m "${trailer}"` : ""} && git log -1 --format=committed:%H` });
      }
      return say("Result: done\nCommit: Step a position by the keys held\nProblems: none");
    }
    if (coder) {
      if (step === 0) return call("write", { file_path: "src/movement.js", content: "const step = (keys) => (keys.length ? 1 : 0);\nif (typeof module !== \"undefined\") module.exports = { step };\n" });
      if (step === 1) return call("write", { file_path: "test/movement.test.js", content: "const assert = require(\"node:assert/strict\");\nconst { test } = require(\"node:test\");\nconst { step } = require(\"../src/movement.js\");\n\ntest(\"no key held, no movement\", () => assert.equal(step([]), 0));\n" });
      if (step === 2) return call("bash", { description: "Run every test", command: "node --test" });
      return say("Result: done, not committed\nProblems: none");
    }
    const lead = firstOf(request, "Developer");
    if (!lead) return say(`Unscripted: ${systemText(request).slice(0, 80)}`);
    const brief = (goal) => [goal, `Folder: ${lineIn(lead, "Folder")}`, "Where: src/movement.js, test/movement.test.js", "Keep: everything else", `Author: ${lineIn(lead, "Author") ?? "none"}`, `Trailer: ${lineIn(lead, "Trailer") ?? "none"}`].join("\n");
    if (step === 0) return call("board_read", {});
    if (step === 1) return call("subagent", { description: "Write the stepping", agent: CODER, prompt: brief("Goal: step a position by the keys held, test first.") });
    if (step === 2) return call("ticket_finish", { verdict: "advance", note: "Stepping made test first." });
    if (step === 3) {
      seen.refused = toolResults(request).at(-1).text;
      return call("subagent", { description: "Commit the stepping", agent: CODER, prompt: brief("Goal: commit the step.") });
    }
    if (step === 4) return call("ticket_finish", { verdict: "advance", note: "Stepping made test first in src/movement.js, with test/movement.test.js, committed." });
    return say("Developer done.");
  };
}

test("a development ticket of the 3D SPA development set, a moment of the board, reaches the Developer team as the board gives it: under its story with the design note, in a worktree on its own branch, committed before its verdict", async (t) => {
  const seen = {};
  const { root, provider, conversation } = await setUp(t, developerTeam(seen));
  const set = await readProblemSet(join(root, "person"), "3d-spa-development");
  const problem = set.problems.find((item) => item.side === "train");
  const board = await softwareBoard(join(root, "person"));
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(DEVELOPER_FLOW, DEVELOPER), model: runModel(provider), problem, arrives: set.arrives, board, folder });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.deepEqual(result.nodes, ["team"]);

  // The board holds what stands above the ticket as a real board would: the story, created by the person, taken and
  // broken down by the Architect, with its design note, waiting In progress; the ticket under it, created by the Architect.
  const end = boardNow(folder);
  const [story, ticket] = end.tickets;
  assert.deepEqual([story.id, story.type, story.creator, story.column, story.assignee, story.holder], ["T-1", "story", "human", "in-progress", null, "architect"]);
  assert.deepEqual([ticket.id, ticket.type, ticket.creator, ticket.parent], ["T-2", "development", "architect", "T-1"]);
  const design = problem.before.find((entry) => entry.type === "note").note;
  const asked = problem.before.find((entry) => entry.type === "create" && entry.ticketType === "development");
  const storyText = problem.before[0].description;

  // The team's first message is the pump's: the ticket, whole; its parent with the design note; a worktree on the
  // ticket's own branch, cut from the story's, to commit in, with the author and trailer a board names.
  const lead = conversation().filter((request) => firstOf(request, "Developer"));
  const opening = firstUser(lead[0]);
  assert.match(opening, /^You are Developer on the board "Software development"\.\nA ticket to take: T-2, a development ticket\./);
  assert.ok(opening.includes(`Title: ${asked.title}\n${asked.description}\n</board-text>`), "its title and description are the reference's ticket, whole");
  assert.match(opening, /## Its parent T-1\nT-1, a story ticket in In progress; created by the person; branch kanban\/T-1-/);
  assert.ok(opening.includes(storyText), "the story's text");
  assert.ok(opening.includes(design), "the story's design note, whole");
  const work = join(folder, "home", "boards", SOFTWARE, "work", "T-2");
  assert.ok(opening.includes(`Folder: ${work}\nBranch: ${ticket.branch}, cut from ${story.branch}\nThis folder is a git worktree on that branch. Commit your work there;`), opening);
  assert.ok(opening.includes(`Author: ${LITTLEWHALE_AUTHOR}\nTrailer: none\n`), "the author a board names where no person's identity is set");
  assert.match(opening, new RegExp(`Board ${SOFTWARE}; ticket T-2; actor developer; fresh call\\.$`));
  assert.match(toolResults(lead[1]).at(-1).text, /^- T-2 development "Step a position by the keys held and the look direction": In progress, Developer$/m);

  // Its Coder works in the worktree, runs every test there; a verdict with work not committed is refused by the board.
  const ran = conversation().filter((request) => firstOf(request, "Coder")).flatMap((request) => toolResults(request).map((item) => item.text));
  assert.ok(ran.some((text) => /ℹ pass 1\n/.test(text)), `node --test ran in the worktree: ${ran.join("\n---\n")}`);
  assert.ok(seen.refused.includes("T-2 is not advanced: 2 files in your work folder are not committed: src/movement.js, test/movement.test.js."), seen.refused);
  assert.ok(ran.some((text) => /^committed:[0-9a-f]{40}$/m.test(text)), "the Coder committed");
  const log = execFileSync("git", ["log", "--format=%an <%ae>|%s|%b", `${story.branch}..${ticket.branch}`], { cwd: work, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).toString().trim();
  assert.equal(log, `${LITTLEWHALE_AUTHOR}|Step a position by the keys held|`, "one commit on the ticket's branch, by the author the board named");
  assert.deepEqual(result.unanswered, { approvals: 0, questions: 0 });
  assert.deepEqual(result.failures.map((item) => [item.tool, item.kind]), [["ticket_finish", "error"]], "the refused verdict is the run's one failure");

  // The run's output holds what the team left: what its branch holds over where it was cut, apart what it did not
  // commit, and the board.
  assert.match(result.output, /^# Files committed on its branch\nadded {3}src\/movement\.js \(2 lines\)\nadded {3}test\/movement\.test\.js \(5 lines\)\n\n# Files not committed\nNothing: the folder holds only what was committed\.\n$/m);
  assert.match(result.output, /^Note on T-2 \(note\): Stepping made test first in src\/movement\.js/m);
  assert.match(result.output, /^Created T-3, review, "Review T-2: Step a position by the keys held and the look direction", ended in todo$/m, "its peer review waits for the next team");
  assert.doesNotMatch(result.output, /Created T-[12],/, "what stands above the ticket is where the run starts, not its work");
  assert.equal(readFileSync(join(folder, "files", "src", "movement.js"), "utf8").startsWith("const step"), true);
  assert.deepEqual(await engine.sessions({ folder: await realpath(work) }), [], "every conversation of the run is removed");
});

test("a ticket that waits for the issue its team filed ends the run without an attempt, the ticket waiting for it", async (t) => {
  const { root, provider, conversation } = await setUp(t, (request) => {
    const lead = firstOf(request, "Developer");
    if (!lead) return say(`Unscripted: ${systemText(request).slice(0, 80)}`);
    if (stepOf(request) === 0) return call("ticket_create", { type: "issue", title: "The keys are read twice", story: "As a person, I want to walk, so that I see the house.", builds: "Reading the keys once.", untouched: "Everything else.", accepted: "One key moves one step.", evidence: "Holding a key moves two steps." });
    return say("Filed the issue; the step waits for it.");
  });
  const set = await readProblemSet(join(root, "person"), "3d-spa-development");
  const problem = set.problems.find((item) => item.side === "train");
  const board = await softwareBoard(join(root, "person"));
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(DEVELOPER_FLOW, DEVELOPER), model: runModel(provider), problem, arrives: set.arrives, board, folder });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(conversation().filter((request) => firstOf(request, "Developer") && stepOf(request) === 0).length, 1, "called once");
  const end = boardNow(folder);
  const ticket = end.tickets.find((item) => item.id === "T-2");
  assert.deepEqual(ticket.dependsOn, ["T-3"]);
  assert.equal(ticket.attempts, 0, "handed over, not tried: no attempt");
  assert.equal(ticket.assignee, null);
  assert.ok(ticket.snapshots.developer, "the board kept the team's context for the ticket's return");
  assert.deepEqual(result.teamCalls, { count: 1, errors: 0, ended: "waits" });
  assert.match(result.output, /^The team was called 1 time on T-2\. The run ended with T-2 waiting: T-2 waits for T-3\.$/m);
});

// Moments of the board: what happened on it before the team is called, replayed on the scratch board as the board
// would have done it, its commits made in the places the board gives, its merges done by git; then the first call the
// board offers the place's team.

const PEER_REVIEW_FLOW = "1e0a0230-0000-4000-8000-000000000004";
const PEER_REVIEWER = "1e0a0200-0000-4000-8000-000000000012";
const QA_FLOW = "1e0a0230-0000-4000-8000-000000000005";
const QA_LEAD = "1e0a0200-0000-4000-8000-000000000013";
const MERGE_FLOW = "1e0a0230-0000-4000-8000-000000000009";
const MERGER = "1e0a0200-0000-4000-8000-000000000018";
const gitIn = (cwd, args) => execFileSync("git", args, { cwd, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).toString().trim();
const workOf = (folder, ticket) => join(folder, "home", "boards", SOFTWARE, "work", ticket);

/** A story the person created, which the Architect took, designed and broke into `tasks` in To do, then advanced. */
const storyWith = (...tasks) => [
  { type: "create", actor: "human", ticketType: "story", title: "A house", description: "A house to walk through.", column: "refinement" },
  { type: "take", actor: "architect", ticket: "T-1" },
  { type: "note", actor: "architect", ticket: "T-1", kind: "note", note: "Design: one page, index.html." },
  ...tasks.map(({ type = "development", title, dependsOn }) => ({ type: "create", actor: "architect", ticketType: type, title, description: `Build ${title.toLowerCase()}.`, column: "todo", parent: "T-1", ...(dependsOn ? { dependsOn } : {}) })),
  { type: "advance", actor: "architect", ticket: "T-1" },
];
/** One commit of the Developer's on a task, its files in the problem's `files` folder. */
const commitOn = (ticket, files, message) => ({ type: "work", actor: "developer", ticket, files, message });
const reviewedBy = (review) => [{ type: "take", actor: "reviewer", ticket: review }, { type: "advance", actor: "reviewer", ticket: review, note: "Holds." }];

/**
 * A set of one moment in the person's home, read as the trainer reads it: `before`, and each commit's files by its
 * folder (`{ "work/1": { "src/walls.js": "…" } }`).
 */
async function momentSet(root, before, files) {
  const folder = join(root, "person", "problem-sets", "moment");
  await mkdir(join(folder, "problems", "it"), { recursive: true });
  await writeFile(join(folder, "set.json"), JSON.stringify({ name: "A moment", kind: "One moment of a board.", arrives: { on: "board", board: SOFTWARE }, problems: [{ dir: "it", name: "It", side: "train" }] }));
  await writeFile(join(folder, "problems", "it", "problem.md"), "# A moment\nWhat happened on the board.\n");
  await writeFile(join(folder, "problems", "it", "before.json"), JSON.stringify(before));
  for (const [where, written] of Object.entries(files)) {
    for (const [path, text] of Object.entries(written)) {
      await mkdir(join(folder, "problems", "it", where, path, ".."), { recursive: true });
      await writeFile(join(folder, "problems", "it", where, path), text);
    }
  }
  const set = await readProblemSet(join(root, "person"), "moment");
  assert.equal(set.problem, null, set.problem ?? "");
  return set;
}

/** A team's lead, played: its first steps by `steps` (step → the call), then a word to end. */
const lead = (who, steps, seen = {}) => (request) => {
  const first = firstOf(request, who);
  if (!first) return say(`Unscripted: ${systemText(request).slice(0, 80)}`);
  const step = stepOf(request);
  if (step === 0) seen.opening = first;
  if (step > 0) (seen.results ??= []).push(...toolResults(request).map((item) => item.text));
  return steps[step] ? steps[step](first) : say(`${who} done.`);
};

const WALLS = "export const walls = 4;\n";
const reviewMoment = (...more) => [...storyWith({ title: "Walls" }, ...more), { type: "take", actor: "developer", ticket: "T-2" }, commitOn("T-2", "work/1", "Add the walls"), { type: "advance", actor: "developer", ticket: "T-2", note: "Walls built." }];

/** The hash a moment's commit had when it was recorded, which its later texts name. */
const RECORDED = "bf06435e5684591dace1ad533af6d702c695c5b6";

test("a review moment wakes the Peer reviewer on the review ticket the hand-over made, in the task's worktree that holds the commit as the board authored it, its texts naming the commit the run made; the output holds only what the reviewer did", async (t) => {
  const seen = {};
  const { root, provider } = await setUp(t, lead("Peer Reviewer", [() => call("bash", { description: "Read the change", command: "cat src/walls.js" }), () => call("ticket_finish", { verdict: "advance", note: "The walls hold." })], seen));
  const before = [
    ...storyWith({ title: "Walls" }),
    { type: "note", actor: "human", ticket: "T-1", note: `Start from ${RECORDED.slice(0, 7)}.` },
    { type: "take", actor: "developer", ticket: "T-2" },
    { ...commitOn("T-2", "work/1", "Add the walls"), commit: RECORDED },
    { type: "advance", actor: "developer", ticket: "T-2", note: `Commits: ${RECORDED} Add the walls; short ${RECORDED.slice(0, 7)}, ${RECORDED.slice(0, 12)}.` },
  ];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS } });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(PEER_REVIEW_FLOW, PEER_REVIEWER), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.match(seen.opening, /^You are Peer reviewer on the board "Software development"\.\nA ticket to take: T-3, a review ticket\./);
  assert.ok(seen.opening.includes("Title: Review T-2: Walls"), seen.opening);
  const end = boardNow(folder);
  const [story, task] = end.tickets;
  assert.ok(seen.opening.includes(`Folder: ${workOf(folder, "T-2")}\nBranch: ${task.branch}\nBase: ${story.branch}`), seen.opening);
  assert.ok(seen.results.some((text) => text.includes("export const walls = 4;")), "the reviewer read the commit's file in its folder");
  assert.equal(gitIn(workOf(folder, "T-2"), ["log", "--format=%an <%ae>|%s|%b", `${story.branch}..${task.branch}`]), `${LITTLEWHALE_AUTHOR}|Add the walls|`, "the moment's commit, authored as the board authors a story the person created where no identity is set: LittleWhale, no trailer");
  const made = gitIn(workOf(folder, "T-2"), ["rev-parse", task.branch]);
  assert.notEqual(made, RECORDED);
  assert.ok(seen.opening.includes(`Commits: ${made} Add the walls; short ${made.slice(0, 7)}, ${made.slice(0, 12)}.`), "the hand-over note names the commit as git has it in the reviewer's folder, whole and abbreviated");
  assert.ok(!seen.opening.includes(RECORDED.slice(0, 7)), "and never the recorded one");
  assert.equal(ticketText(folder, "T-1").notes.at(-1).text, `Start from ${RECORDED.slice(0, 7)}.`, "a text written before the commit was made is left as it was");
  assert.deepEqual([task.column, end.tickets[2].column], ["resolved", "done"], "the review approved, the task goes to its creator");
  assert.match(result.output, /^# Files committed on its branch\nNo file added, changed or deleted by a commit\.\n\n# Files not committed\nNothing: the folder holds only what was committed\.$/m);
  assert.doesNotMatch(result.output, /Created T-[123],|walls\.js/, "nothing of the moment is the run's output");
  assert.deepEqual(result.teamCalls, { count: 1, errors: 0, ended: "verdict" });
});

test("after the reviewer's verdict, another review the moment left open for the same team is not taken by the run", async (t) => {
  const { root, conversation, provider } = await setUp(t, lead("Peer Reviewer", [() => call("ticket_finish", { verdict: "advance", note: "Holds." })]));
  const before = [...storyWith({ title: "Walls" }, { title: "Roof" }), { type: "take", actor: "developer", ticket: "T-2" }, commitOn("T-2", "work/1", "Add the walls"), { type: "advance", actor: "developer", ticket: "T-2", note: "Built." }, { type: "take", actor: "developer", ticket: "T-3" }, commitOn("T-3", "work/2", "Add the roof"), { type: "advance", actor: "developer", ticket: "T-3", note: "Built." }];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS }, "work/2": { "src/roof.js": "export const roof = 1;\n" } });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(PEER_REVIEW_FLOW, PEER_REVIEWER), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  assert.equal(conversation().filter((request) => firstOf(request, "Peer Reviewer") && stepOf(request) === 0).length, 1, "called once");
  assert.deepEqual(result.teamCalls, { count: 1, errors: 0, ended: "verdict" });
  const review = boardNow(folder).tickets.find((ticket) => ticket.id === "T-5");
  assert.deepEqual([review.column, review.assignee], ["todo", null], "the other review waits as the moment left it");
});

test("a QA moment: after merge-done the story's branch holds the task's files, the task's work folder is closed as the pump closes it, and QA is called on its task in a worktree cut from the story's branch", async (t) => {
  const seen = {};
  const { root, provider } = await setUp(t, lead("QA Lead", [() => call("ticket_finish", { verdict: "advance", note: "Every criterion seen met." })], seen));
  const before = [...reviewMoment({ type: "qa", title: "Check the walls", dependsOn: ["T-2"] }), ...reviewedBy("T-4"), { type: "approve", actor: "architect", ticket: "T-2", note: "Good." }, { type: "merge-done", actor: "system", ticket: "T-2" }];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS } });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(QA_FLOW, QA_LEAD), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const end = boardNow(folder);
  const [story, task, check] = end.tickets;
  assert.equal(task.column, "merged");
  assert.equal(gitIn(join(folder, "work"), ["show", `${story.branch}:src/walls.js`]), WALLS.trim(), "the story's branch holds the task's files");
  assert.equal(existsSync(workOf(folder, "T-2")), false, "the task's work folder is closed");
  assert.equal(gitIn(join(folder, "work"), ["branch", "--list", task.branch]).replace(/^[*+ ]+/, ""), task.branch, "its branch stays, as the pump keeps a merged ticket's");
  assert.match(seen.opening, /^You are QA on the board "Software development"\.\nA ticket to take: T-3, a qa ticket\./);
  assert.ok(seen.opening.includes(`Folder: ${workOf(folder, "T-3")}\nBranch: ${check.branch}, cut from ${story.branch}`), seen.opening);
  assert.equal(readFileSync(join(workOf(folder, "T-3"), "src", "walls.js"), "utf8"), WALLS, "QA's worktree holds the merged work");
});

test("a creator's check moment, with no take: the review approved, the Architect is called on its task back in Resolved, where the task's work is checked out", async (t) => {
  const seen = {};
  const { root, provider } = await setUp(t, lead("Architect", [() => call("ticket_finish", { verdict: "approve", note: "Accepted." })], seen));
  const set = await momentSet(root, [...reviewMoment(), ...reviewedBy("T-3")], { "work/1": { "src/walls.js": WALLS } });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await architectPlace(), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const end = boardNow(folder);
  const task = end.tickets.find((ticket) => ticket.id === "T-2");
  assert.ok(seen.opening.includes(`Folder: ${workOf(folder, "T-2")}\nBranch: ${task.branch}`), seen.opening);
  assert.ok(seen.opening.includes("T-2"), seen.opening);
  assert.equal(task.column, "done", "the creator's approval");
  assert.deepEqual(result.teamCalls, { count: 1, errors: 0, ended: "verdict" });
});

test("a merge moment: the second task's branch, which git cannot fast-forward, goes to the Merger, called in the merge place; the merge it commits there is the run's output", async (t) => {
  const seen = {};
  const merge = (first) => {
    const branch = lineIn(first, "Merge");
    const author = lineIn(first, "Author");
    return call("bash", { description: "Merge", command: `git merge --no-edit ${branch} >/dev/null 2>&1; printf 'export const walls = 9;\\n' > src/walls.js && git add src/walls.js && git commit -q --no-edit --author="${author}" && echo merged` });
  };
  const { root, provider } = await setUp(t, lead("Merger", [merge, () => call("ticket_finish", { verdict: "advance", note: "Merged, both sides kept as nine walls." })], seen));
  const before = [
    ...storyWith({ title: "Walls" }, { title: "More walls" }),
    { type: "take", actor: "developer", ticket: "T-2" },
    commitOn("T-2", "work/1", "Four walls"),
    { type: "advance", actor: "developer", ticket: "T-2", note: "Built." },
    { type: "take", actor: "developer", ticket: "T-3" },
    commitOn("T-3", "work/2", "Five walls"),
    { type: "advance", actor: "developer", ticket: "T-3", note: "Built." },
    ...reviewedBy("T-4"),
    ...reviewedBy("T-5"),
    { type: "approve", actor: "architect", ticket: "T-2" },
    { type: "merge-done", actor: "system", ticket: "T-2" },
    { type: "approve", actor: "architect", ticket: "T-3" },
    { type: "merge-ticket", actor: "system", ticket: "T-3" },
  ];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS }, "work/2": { "src/walls.js": "export const walls = 5;\n" } });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(MERGE_FLOW, MERGER), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const end = boardNow(folder);
  const [story, , second] = end.tickets;
  assert.match(seen.opening, /^You are Merger on the board "Software development"\.\nA ticket to take: T-6, a merge ticket\./);
  assert.ok(seen.opening.includes(`Folder: ${workOf(folder, "T-6")}\nBranch: ${story.branch}\nMerge: ${second.branch}`), seen.opening);
  assert.ok(seen.results.some((text) => text.includes("merged")), seen.results.join("\n"));
  assert.equal(gitIn(workOf(folder, "T-6"), ["rev-list", "--parents", "-n", "1", "HEAD"]).split(" ").length, 3, "a merge commit, of the story's branch and the task's");
  assert.match(result.output, /^# Files committed on its branch\nchanged src\/walls\.js \(\+1 -1\)\n\n# Files not committed\nNothing/m, result.output);
  assert.equal(readFileSync(join(folder, "files", "src", "walls.js"), "utf8"), "export const walls = 9;\n");
});

test("on the scratch board as in memory, a task approved and not merged leaves QA uncalled, which the run says before any call", async (t) => {
  const { root, provider, conversation } = await setUp(t, lead("QA Lead", []));
  const before = [...reviewMoment({ type: "qa", title: "Check the walls", dependsOn: ["T-2"] }), ...reviewedBy("T-4"), { type: "approve", actor: "architect", ticket: "T-2", note: "Good." }];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS } });
  await assert.rejects(inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(QA_FLOW, QA_LEAD), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder: join(root, "run") }), { message: "After what before.json lists, Software development calls no team that runs QA." });
  assert.equal(conversation().length, 0);
});

test("a moment the board's rules refuse stops the run before any call, naming the entry and giving the board's refusal", async (t) => {
  const { root, provider } = await setUp(t, lead("Peer Reviewer", []));
  const set = await momentSet(root, [...storyWith({ title: "Walls" }), { type: "advance", actor: "developer", ticket: "T-2" }], {});
  await assert.rejects(inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(PEER_REVIEW_FLOW, PEER_REVIEWER), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder: join(root, "run") }), { message: /^problems\/it\/before\.json\[5\] \(advance of T-2 by developer\): Only the actor T-2 is assigned to may advance it/ });
});

test("a commit of a moment that only removes a file deletes it from the ticket's branch, in a commit of its own", async (t) => {
  const { root, provider } = await setUp(t, lead("Peer Reviewer", [() => call("ticket_finish", { verdict: "advance", note: "Holds." })]));
  const before = [
    ...storyWith({ title: "Walls" }),
    { type: "take", actor: "developer", ticket: "T-2" },
    commitOn("T-2", "work/1", "Add the walls and an old draft"),
    { type: "work", actor: "developer", ticket: "T-2", removed: ["src/old.js"], message: "Take out the old draft" },
    { type: "advance", actor: "developer", ticket: "T-2", note: "Built." },
  ];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS, "src/old.js": "old\n" } });
  assert.equal(set.problems[0].before[7].files, null, "a commit that only removes has no folder of files");
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(PEER_REVIEW_FLOW, PEER_REVIEWER), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const [story, task] = boardNow(folder).tickets;
  assert.equal(gitIn(workOf(folder, "T-2"), ["log", "--format=%s", `${story.branch}..${task.branch}`]), "Take out the old draft\nAdd the walls and an old draft");
  assert.equal(existsSync(join(workOf(folder, "T-2"), "src", "old.js")), false);
  assert.equal(readFileSync(join(workOf(folder, "T-2"), "src", "walls.js"), "utf8"), WALLS);
});

// A creator's call the board makes without a take: before it, the board brings the task's work up to date with the
// branch above it, which a later fast-forward of that task needs when another task was merged meanwhile.

/** Two tasks both taken, so cut from the story, before either is merged; each reviewed, then approved by its creator. */
const twoTasksMerged = ({ secondCalled = true } = {}) => [
  ...storyWith({ title: "Walls" }, { title: "Roof" }, { type: "qa", title: "Check the house", dependsOn: ["T-2", "T-3"] }),
  { type: "take", actor: "developer", ticket: "T-2" },
  commitOn("T-2", "work/1", "Add the walls"),
  { type: "advance", actor: "developer", ticket: "T-2", note: "Built." },
  { type: "take", actor: "developer", ticket: "T-3" },
  commitOn("T-3", "work/2", "Add the roof"),
  { type: "advance", actor: "developer", ticket: "T-3", note: "Built." },
  ...reviewedBy("T-5"),
  ...reviewedBy("T-6"),
  { type: "called", actor: "architect", ticket: "T-2" },
  { type: "approve", actor: "architect", ticket: "T-2", note: "Good." },
  { type: "merge-done", actor: "system", ticket: "T-2" },
  ...(secondCalled ? [{ type: "called", actor: "architect", ticket: "T-3" }] : []),
  { type: "approve", actor: "architect", ticket: "T-3", note: "Good." },
  { type: "merge-done", actor: "system", ticket: "T-3" },
];
const TWO_TASKS = { "work/1": { "src/walls.js": WALLS }, "work/2": { "src/roof.js": "export const roof = 1;\n" } };

test("a creator's call listed as called has its place made as the board makes it: the task's work brought up to date with the story's branch, so that its merge after the other task's goes through, and QA is called", async (t) => {
  const seen = {};
  const { root, provider } = await setUp(t, lead("QA Lead", [() => call("ticket_finish", { verdict: "advance", note: "Every criterion seen met." })], seen));
  const set = await momentSet(root, twoTasksMerged(), TWO_TASKS);
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(QA_FLOW, QA_LEAD), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const [story, walls, roof] = boardNow(folder).tickets;
  assert.deepEqual([walls.column, roof.column], ["merged", "merged"]);
  assert.match(gitIn(join(folder, "work"), ["log", "--format=%B", roof.branch]), new RegExp(`Merge ${story.branch} into ${roof.branch}\\n\\nMade by LittleWhale's Kanban board before a call on T-3`), "the board merged the story's branch into the second task's before its creator's call");
  assert.equal(gitIn(join(folder, "work"), ["show", `${story.branch}:src/walls.js`]), WALLS.trim());
  assert.equal(gitIn(join(folder, "work"), ["show", `${story.branch}:src/roof.js`]), "export const roof = 1;");
  assert.match(seen.opening, /^You are QA on the board "Software development"\.\nA ticket to take: T-4, a qa ticket\./);
});

test("without the creator's call before it, the second task's merge does not go through, and the run says so naming the entry", async (t) => {
  const { root, provider, conversation } = await setUp(t, lead("QA Lead", []));
  const before = twoTasksMerged({ secondCalled: false });
  const set = await momentSet(root, before, TWO_TASKS);
  await assert.rejects(inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(QA_FLOW, QA_LEAD), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder: join(root, "run") }), { message: new RegExp(`^problems/it/before\\.json\\[${before.length - 1}\\] \\(merge-done of T-3 by system\\): the moment's files do not allow the merge it says happened: kanban/T-1-a-house has commits that kanban/T-3-roof does not have`) });
  assert.equal(conversation().length, 0);
});

// A commit a team made as a merge is replayed as a merge: its second parent the tip of the branch it merged in, its
// tree the entry's, so that the board's later update and fast-forward of that branch go as on the board.

const HOUSE = (line) => `export const house = "${line}";\n`;
/**
 * Two tasks under a story that change the same line, both taken before either is merged. The first is merged; the
 * board's update of the second then conflicts, its review asks for the story's branch, and its Developer merges it by
 * hand, resolving the conflict (`merges`, left out to replay it as an ordinary commit); then it is reviewed, checked by
 * its creator, approved and merged.
 */
const mergedByHand = ({ merges = true } = {}) => [
  ...storyWith({ title: "Walls" }, { title: "Roof" }, { type: "qa", title: "Check the house", dependsOn: ["T-2", "T-3"] }),
  { type: "take", actor: "developer", ticket: "T-2" },
  commitOn("T-2", "work/1", "Walls in the house"),
  { type: "advance", actor: "developer", ticket: "T-2", note: "Built." },
  { type: "take", actor: "developer", ticket: "T-3" },
  commitOn("T-3", "work/2", "Roof in the house"),
  { type: "advance", actor: "developer", ticket: "T-3", note: "Built." },
  ...reviewedBy("T-5"),
  { type: "called", actor: "architect", ticket: "T-2" },
  { type: "approve", actor: "architect", ticket: "T-2", note: "Good." },
  { type: "merge-done", actor: "system", ticket: "T-2" },
  { type: "take", actor: "reviewer", ticket: "T-6" },
  { type: "ask", actor: "reviewer", ticket: "T-6", note: "The board could not bring this up to date with the story's branch: merge it, and keep both." },
  { type: "take", actor: "developer", ticket: "T-3" },
  { ...commitOn("T-3", "work/3", "Merge the story's branch, keeping the walls and the roof"), ...(merges ? { merges: "T-1" } : {}) },
  { type: "advance", actor: "developer", ticket: "T-3", note: "Merged and kept both." },
  ...reviewedBy("T-7"),
  { type: "called", actor: "architect", ticket: "T-3" },
  { type: "approve", actor: "architect", ticket: "T-3", note: "Good." },
  { type: "merge-done", actor: "system", ticket: "T-3" },
];
const BY_HAND = { "work/1": { "src/house.js": HOUSE("walls") }, "work/2": { "src/house.js": HOUSE("roof") }, "work/3": { "src/house.js": HOUSE("walls and roof") } };

test("a Developer's merge of its story's branch by hand, listed with merges, is replayed as a merge: its second parent the story's tip, its tree the resolved file, and the task's merge after it goes through", async (t) => {
  const seen = {};
  const { root, provider } = await setUp(t, lead("QA Lead", [() => call("ticket_finish", { verdict: "advance", note: "Seen." })], seen));
  const set = await momentSet(root, mergedByHand(), BY_HAND);
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(QA_FLOW, QA_LEAD), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const [story, walls, roof] = boardNow(folder).tickets;
  assert.deepEqual([walls.column, roof.column], ["merged", "merged"]);
  const repo = join(folder, "work");
  const merge = gitIn(repo, ["log", "--format=%H %P", "--grep=Merge the story's branch", roof.branch]).split(" ");
  assert.equal(merge.length, 3, "a commit with two parents");
  assert.equal(merge[2], gitIn(repo, ["rev-parse", walls.branch]), "its second parent the story's tip when it was made: the first task's work");
  assert.equal(gitIn(repo, ["show", `${story.branch}:src/house.js`]), HOUSE("walls and roof").trim(), "the story's branch holds the resolved file");
  assert.match(seen.opening, /^You are QA on the board "Software development"\.\nA ticket to take: T-4, a qa ticket\./);
});

test("the same hand merge listed without merges is an ordinary commit: the board's update conflicts and the task's merge stops the run, naming the entry", async (t) => {
  const { root, provider } = await setUp(t, lead("QA Lead", []));
  const before = mergedByHand({ merges: false });
  const set = await momentSet(root, before, BY_HAND);
  await assert.rejects(inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(QA_FLOW, QA_LEAD), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder: join(root, "run") }), { message: new RegExp(`^problems/it/before\\.json\\[${before.length - 1}\\] \\(merge-done of T-3 by system\\): the moment's files do not allow the merge it says happened: kanban/T-1-a-house has commits that kanban/T-3-roof does not have`) });
});

test("a merge of a branch the work folder already holds whole is refused, naming the entry", async (t) => {
  const { root, provider } = await setUp(t, lead("Peer Reviewer", []));
  const before = [...storyWith({ title: "Walls" }), { type: "take", actor: "developer", ticket: "T-2" }, { ...commitOn("T-2", "work/1", "Merge the story"), merges: "T-1" }];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS } });
  await assert.rejects(inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(PEER_REVIEW_FLOW, PEER_REVIEWER), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder: join(root, "run") }), { message: "problems/it/before.json[6] (work on T-2 by developer): the branch of T-1 is already wholly in the work folder of T-2: there is nothing to merge." });
});

test("a Merger's merge, listed with merges naming the task, is a two-parent commit on the branch the task goes into; approved by its creator, the task is merged by the board's rules", async (t) => {
  const seen = {};
  const { root, provider } = await setUp(t, lead("QA Lead", [() => call("ticket_finish", { verdict: "advance", note: "Seen." })], seen));
  const before = [
    ...storyWith({ title: "Walls" }, { title: "More walls" }, { type: "qa", title: "Check the walls", dependsOn: ["T-2", "T-3"] }),
    { type: "take", actor: "developer", ticket: "T-2" },
    commitOn("T-2", "work/1", "Four walls"),
    { type: "advance", actor: "developer", ticket: "T-2", note: "Built." },
    { type: "take", actor: "developer", ticket: "T-3" },
    commitOn("T-3", "work/2", "Five walls"),
    { type: "advance", actor: "developer", ticket: "T-3", note: "Built." },
    ...reviewedBy("T-5"),
    ...reviewedBy("T-6"),
    { type: "called", actor: "architect", ticket: "T-2" },
    { type: "approve", actor: "architect", ticket: "T-2" },
    { type: "merge-done", actor: "system", ticket: "T-2" },
    { type: "called", actor: "architect", ticket: "T-3" },
    { type: "approve", actor: "architect", ticket: "T-3" },
    { type: "merge-ticket", actor: "system", ticket: "T-3" },
    { type: "take", actor: "merger", ticket: "T-7" },
    { type: "work", actor: "merger", ticket: "T-7", files: "work/3", message: "Merge the more walls, nine in all", merges: "T-3" },
    { type: "advance", actor: "merger", ticket: "T-7", note: "Merged." },
    { type: "called", actor: "architect", ticket: "T-7" },
    { type: "approve", actor: "architect", ticket: "T-7", note: "Good." },
  ];
  const set = await momentSet(root, before, { "work/1": { "src/walls.js": WALLS }, "work/2": { "src/walls.js": "export const walls = 5;\n" }, "work/3": { "src/walls.js": "export const walls = 9;\n" } });
  const folder = join(root, "run");
  const result = await inPlace({ runtime: roomyRuntime(provider), place: await teamPlace(QA_FLOW, QA_LEAD), model: runModel(provider), problem: set.problems[0], arrives: set.arrives, board: await softwareBoard(join(root, "person")), folder });
  assert.equal(result.counted, true, result.stop ?? "");
  const [story, , more] = boardNow(folder).tickets;
  assert.equal(more.column, "merged", "the merge ticket done, the board's rules merged its task");
  const repo = join(folder, "work");
  const tip = gitIn(repo, ["log", "-1", "--format=%H %P", story.branch]).split(" ");
  assert.equal(tip.length, 3, "the story's branch ends on a commit with two parents");
  assert.equal(tip[2], gitIn(repo, ["rev-parse", more.branch]), "its second parent the task's tip");
  assert.equal(gitIn(repo, ["show", `${story.branch}:src/walls.js`]), "export const walls = 9;");
  assert.match(seen.opening, /^You are QA on the board "Software development"\.\nA ticket to take: T-4, a qa ticket\./);
});
