// One run of a training's place, on the real engine and its scripted model: a problem reaches the place's lead as its
// first message, or, on a scratch copy of the Software development board, wakes the Architect with the message the
// board's pump would send, and the board's tools answer against that scratch board; every run works on its own copy
// of the problem's folder, in a memory scope of its own; the trained agent runs on the run's model, its own model
// left aside, with reasoning on for the reference; nobody answers it, and what nobody answered is counted; the
// person's Model option is never read; a provider's failure stops the training while the run's own failures are
// runs; and the run's engine sessions, swarm memory and node folder are removed. Every model and provider here is
// invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createEngine } from "../../../engine/index.mjs";
import { call, fail, overflow, say, startScriptedModel, systemText, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { readBuiltins } from "../../builtins.mjs";
import { boardsApi } from "../../boards-api.mjs";
import { toAgentFields } from "../../item-checks.mjs";
import { readPrompt } from "../../prompt-library.mjs";
import { normalizeHarness } from "../../public/harness.js";
import { completeAgentOptions, completeOptions, optionRegistry } from "../../public/harness-options.js";
import { normalizeSwarm } from "../../public/swarm.js";
import { normalizeWorkflow } from "../../public/workflow.js";
import { DEFAULT_REPEAT_IGNORE } from "../../training-measure.mjs";
import { runInPlace } from "../../training-place.mjs";
import { placeOf } from "../../training-store.mjs";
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
  const model = await startScriptedModel({ models: { [RUN_MODEL]: { contextWindow: 32_000, maxOutput: 4096, script: [] } }, routes: [{ match: isTitle, respond: say("Title") }, { match: () => true, respond: play }] });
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
  return { workflow, nodeId: "h", agentId: agent.id, harness, swarms: [swarm], agents: [agent], prompts: new Map() };
}

const runModel = (provider, effort = null) => ({ providerId: provider.id, modelId: RUN_MODEL, name: "Invented Small", vendor: "Invented", providerName: "Scripted", effort });
const message = { on: "message" };
const inPlace = (fields) => runInPlace({ engine, engineHome, repeatIgnore: DEFAULT_REPEAT_IGNORE, ...fields });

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
  assert.equal(JSON.parse(await readFile(join(folder, "definition.json"), "utf8")).agents[0].id, place.agentId);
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
  const version = { ...startVersion({ agent: place.agents[0], swarm: place.swarms[0], harness: place.harness, prompts: place.prompts, model: null }), prompt: "You work, trained." };
  const training = { id: randomUUID(), name: "Invented training" };
  const trained = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), candidate: { training, version }, problem, arrives: message, folder: join(root, "runs", "1") });
  for (const result of [reference, trained]) {
    assert.deepEqual(result.definition.agents[0].models.map((item) => item.modelId), [RUN_MODEL]);
  }
  assert.deepEqual(trained.trainings.applied.map((item) => item.trainingId), [training.id]);
  // What the trainer sets for every run, which no model reads, holds over a version that copied the place's value.
  assert.equal(version.options.place["offline-wait"].offlineWait, 0);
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
    assert.equal(JSON.parse(await readFile(join(root, String(i), "definition.json"), "utf8")).agents[0].models[0].effort, undefined, "definition.json records it");
  }
  const asChosen = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider, "none"), problem, arrives: message, folder: join(root, "as-chosen") });
  assert.equal(asChosen.counted, false, "without reasoning asked, the effort chosen is the run's");
  assert.match(asChosen.stop, /does not support reasoning effort/);
});

test("a delete inside work/ is allowed once, any other approval is refused, a question is cancelled, and the refusals and cancellations are counted", async (t) => {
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
  const result = await inPlace({ runtime: runtimeOf(provider), place, model: runModel(provider), problem: { title: "Tidy", text: "Tidy up.", folder: null }, arrives: message, folder });
  assert.equal(result.counted, true);
  assert.deepEqual(result.unanswered, { approvals: 1, questions: 1 });
  assert.deepEqual(JSON.parse(await readFile(join(folder, "stats.json"), "utf8")).unanswered, { approvals: 1, questions: 1 });
  assert.equal(existsSync(join(folder, "work", "scratch.txt")), false, "the delete in work/ was allowed");
  assert.equal(existsSync(join(folder, "work", "ask-me.txt")), false, "the other approval was refused");
  const last = toolResults(conversation().at(-1)).map((item) => item.text);
  assert.equal(last.length, 4);
  assert.match(last[2], /Nobody answers approvals on a board/, "the write it asked for was refused, with the board's sentence");
  assert.doesNotMatch(last[1], /rejected/, "the delete was allowed");
  assert.equal(stepOf(conversation().at(-1)), 4, "the run went on to its answer");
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

/** The predefined items of the Architect's workflow, read as the server reads them, and its place. */
async function architectPlace() {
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
  const workflow = workflows.find((item) => item.id === ARCHITECT_FLOW);
  const prompts = new Map();
  for (const agent of agents) for (const prompt of agent.prompts) if (prompt.path && !prompts.has(prompt.path)) prompts.set(prompt.path, (await readPrompt(prompt.path))?.text ?? "");
  const place = placeOf({ workflow, nodeId: "team", harnesses, swarms, agents, prompts });
  return { workflow, nodeId: "team", agentId: ARCHITECT, ...place };
}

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
