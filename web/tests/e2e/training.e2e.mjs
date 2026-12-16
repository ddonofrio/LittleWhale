// A whole training on the real engine and its scripted model (web/trainer.mjs): the reference runs and the Matter
// Lister, the judge and the adjuster run as their predefined workflows, the place runs as a person's run would
// (training-place.mjs), and every role's answer is scripted: the model under training's text, the Matter Lister's
// and the judge's structured output, the adjuster's edits. Two rounds: round 1's change gains nothing; round 2's
// makes the judge mark the work above the band, so version 2 is confirmed, kept, shown by the closing measure, and
// applies to the next run of the workflow with that model and not with another. The judge and the adjuster, declared to
// take an effort, run with reasoning on. Every model and provider is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createEngine } from "../../../engine/index.mjs";
import { call, say, startScriptedModel, systemText, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { toAgentFields } from "../../item-checks.mjs";
import { normalizeHarness } from "../../public/harness.js";
import { completeOptions, optionRegistry } from "../../public/harness-options.js";
import { modelKey } from "../../public/model-key.js";
import { normalizeSwarm } from "../../public/swarm.js";
import { normalizeWorkflow } from "../../public/workflow.js";
import { trainingsThatApply } from "../../trained-versions.mjs";
import { createTrainer } from "../../trainer.mjs";
import { runInPlace } from "../../training-place.mjs";
import { createTraining, readRounds, readTraining } from "../../training-store.mjs";

const BASE_PROMPT = "You answer what is asked, in the folder you are given.";
const NO_GAIN = "Name the parts you can.";
const GAIN = "Name every part.";
const FULL = "Parts: A, B, C, D.";

const isTitle = (request) => /Create a concise title|You are a title generator/.test(systemText(request));
const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.filter((part) => part?.type === "text").map((part) => part.text).join("\n") : "");
/** The text of a request's last user message, and how many steps the model took since it. */
function turnOf(request) {
  const messages = request.body.messages ?? [];
  // The engine adds its own notes as user messages (a session's details in a system reminder): the turn starts at the
  // last message of the one who asked.
  const last = messages.findLastIndex((message) => message.role === "user" && !textOf(message.content).trimStart().startsWith("<system-reminder>"));
  return { said: textOf(messages[last]?.content), steps: messages.slice(last + 1).filter((message) => message.role === "assistant").length };
}

let engine;
let engineHome;
let registry;
before(async () => {
  engineHome = await mkdtemp(join(tmpdir(), "littlewhale-training-engine-"));
  engine = await createEngine({ home: engineHome });
  registry = optionRegistry(engine.options(), engine.presets());
});
after(async () => {
  await engine?.close();
  await rm(engineHome, { recursive: true, force: true, maxRetries: 5 });
});

/** The place: one agent leading its node, in a workflow from the user to it. */
function placeItems() {
  const agent = { id: randomUUID(), ...toAgentFields({ name: "Namer", models: [], prompts: [{ text: BASE_PROMPT }], tools: ["vendor/deepseek-harness/files/read.json"] }) };
  const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
  const swarm = { id: randomUUID(), ...normalizeSwarm({ name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true, memory }] }, new Set([agent.id])) };
  const harness = { id: randomUUID(), ...normalizeHarness({ name: "Namer", swarmIds: [swarm.id] }, { swarmIds: new Set([swarm.id]), agentIds: new Set([agent.id]) }), options: completeOptions(registry, {}), agentOptions: {} };
  const workflow = {
    id: randomUUID(),
    ...normalizeWorkflow(
      {
        name: "Naming",
        startId: "u",
        nodes: [
          { id: "u", kind: "user", label: "User", x: 0, y: 0 },
          { id: "h", kind: "harness", harnessId: harness.id, label: "Namer", x: 200, y: 0 },
        ],
        edges: [
          { from: "u", to: "h" },
          { from: "h", to: "u" },
        ],
      },
      { harnessIds: new Set([harness.id]) },
    ),
  };
  return { workflows: [workflow], harnesses: [harness], swarms: [swarm], agents: [agent], prompts: new Map() };
}

/** Two problems of one kind: one trained on, one kept aside. */
async function writeSet(home) {
  const folder = join(home, "problem-sets", "parts");
  for (const [dir, text] of [["first", "# The first thing\nName the parts of the first thing."], ["second", "# The second thing\nName the parts of the second thing."]]) {
    await mkdir(join(folder, "problems", dir), { recursive: true });
    await writeFile(join(folder, "problems", dir, "problem.md"), `${text}\n`);
  }
  const set = { name: "Parts", kind: "Naming the parts of a thing.", arrives: { on: "message" }, problems: [{ dir: "first", name: "The first thing", side: "train" }, { dir: "second", name: "The second thing", side: "aside" }] };
  await writeFile(join(folder, "set.json"), JSON.stringify(set));
}

test("two rounds on the scripted model, the judge marking round 2 above the band: version 2 is confirmed, kept, shown, and applies to the next run of the workflow with that model and not with another", { timeout: 600_000 }, async (t) => {
  let small = 0;
  // The model under training names all four parts when its prompt says to; otherwise one or two, by turns.
  const trained = (request) => (systemText(request).includes(GAIN) ? say(FULL) : say((small += 1) % 2 ? "Parts: A." : "Parts: A, B."));
  const lister = () => call("structured_output", { matters: ["A", "B", "C", "D"].map((part) => ({ text: `It names part ${part}.`, in1: true, in2: true })) });
  const judge = (request) => {
    const { said, steps } = turnOf(request);
    if (said.includes("An agent was changed")) return call("structured_output", { names: false, where: "" });
    if (steps === 0) return call("read", { file_path: "judged/output.md" });
    const named = /Parts:([^\n]*)/.exec(toolResults(request).at(-1).text)?.[1] ?? "";
    const matters = Object.fromEntries(["A", "B", "C", "D"].map((part, index) => [String(index + 1), { has: new RegExp(`\\b${part}\\b`).test(named) ? "whole" : "none", repeated: 0 }]));
    return call("structured_output", { matters, beyond: [], remark: "It names fewer parts." });
  };
  const adjuster = (request) => {
    const { said, steps } = turnOf(request);
    const line = said.includes("Round 1 is measured") ? GAIN : NO_GAIN;
    if (steps === 0) return call("read", { file_path: "version/agents/namer/prompt.md" });
    if (steps === 1) return call("write", { file_path: "version/agents/namer/prompt.md", content: `${BASE_PROMPT}\n${line}\n` });
    return call("structured_output", { reason: "The model stops after a part or two.", expect: "It names more parts." });
  };
  const routes = { "invented-small": trained, "invented-other": () => say("Parts: A."), "invented-judge": judge, "invented-adjuster": adjuster };
  const model = await startScriptedModel({
    models: Object.fromEntries(["invented-small", "invented-other", "invented-strong", "invented-judge", "invented-adjuster"].map((id) => [id, { contextWindow: 64_000, maxOutput: 4096, script: [] }])),
    routes: [
      { match: isTitle, respond: say("Title") },
      { match: () => true, respond: (request) => (request.body.model === "invented-strong" ? (/Matter Lister/.test(systemText(request)) ? lister() : say(FULL)) : routes[request.body.model](request)) },
    ],
  });
  const home = await mkdtemp(join(tmpdir(), "littlewhale-training-"));
  t.after(async () => {
    await model.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  await writeSet(home);
  const provider = { id: randomUUID(), kind: "custom", name: "Scripted", baseURL: model.baseURL, api: "openai", apiKey: "" };
  const sheetModel = (id, name) => ({ key: modelKey("Invented", id), providerId: provider.id, providerName: "Scripted", modelId: id, name, vendor: "Invented", effort: null });
  const models = { trained: sheetModel("invented-small", "Invented Small"), reference: sheetModel("invented-strong", "Invented Strong"), judge: sheetModel("invented-judge", "Invented Judge"), adjuster: sheetModel("invented-adjuster", "Invented Adjuster") };
  const items = placeItems();
  // The judge and the adjuster are declared to take an effort: they run with reasoning on, at their default level.
  const modelSettings = { [modelKey("Invented", "invented-judge")]: { reasoning: "effort" }, [modelKey("Invented", "invented-adjuster")]: { reasoning: "effort" } };
  const runtime = async () => ({ providers: [provider], listings: async () => ({}), modelSettings, env: {}, mcpSecrets: {} });
  const trainer = createTrainer({ home, engine: async () => engine, engineHome, runtime, items: async () => items });
  const [workflow] = items.workflows;
  const agentId = items.agents[0].id;
  const set = await createTraining(home, { name: "Parts", setup: { workflowId: workflow.id, nodeId: "h", agentId, models, problemSet: "parts", sides: { first: "train", second: "aside" }, rounds: 2, runs: 2, certainty: 50, patience: 2, atOnce: 1, othersAtOnce: 4, answer: "", answered: 1 } });
  const { id } = await trainer.start(set.id);
  await trainer.whenIdle(id);

  const training = await readTraining(home, id);
  assert.equal(training.stopReason, "It ran the 2 rounds set.", JSON.stringify(training.stopReason));
  assert.equal(training.state, "finished");
  assert.equal(Object.hasOwn(training, "repeatIgnore"), false, "a training keeps no list of tools meant to repeat: its failures come from the trace alone");
  const [zero, first, second] = await readRounds(home, id);
  assert.equal(zero.best, 0);
  assert.equal(first.version, 1);
  assert.equal(first.better, false, "round 1's change gains nothing");
  assert.equal(second.version, 2);
  assert.ok(second.marks.aside.nearness - first.marks.aside.nearness > second.band.nearness, "round 2 is marked above the band");
  assert.equal(second.better, true);
  assert.equal(second.confirmed, true, "confirmed on more runs");
  assert.equal(second.best, 2, "kept");
  assert.equal(training.summary.best, 2);
  assert.equal(training.summary.closing.shown, true, "shown on fresh runs");
  assert.equal(training.applied, true);
  assert.match(await readFile(join(home, "trainings", id, "versions", "2", "agents", "namer", "prompt.md"), "utf8"), new RegExp(GAIN));

  // The judge's and the adjuster's every request carries their effort; the model under training, which takes none, and
  // the reference, whose model does not reason, carry none.
  const efforts = (id) => [...new Set(model.requestsFor(id).filter((request) => !isTitle(request)).map((request) => request.body.reasoning_effort ?? null))];
  assert.deepEqual(efforts("invented-judge"), ["medium"]);
  assert.deepEqual(efforts("invented-adjuster"), ["medium"]);
  assert.deepEqual(efforts("invented-small"), [null]);
  assert.deepEqual(efforts("invented-strong"), [null]);
  assert.deepEqual(training.efforts, { reference: null, judge: "medium", adjuster: "medium" });

  // The adjuster's sheet of a tool holds what the model under training received for it in its runs.
  const received = model.requestsFor("invented-small").flatMap((request) => request.body.tools ?? []).find((tool) => tool.function?.name === "read")?.function;
  assert.ok(received, "the model under training was offered read");
  const sheet = await readFile(join(home, "trainings", id, "adjuster", "folder", "place", "tools", "read.md"), "utf8");
  assert.ok(sheet.includes(`## As Namer (the agent you train) reads it\n\nDescription:\n\n${received.description}\n\nParameters:\n`), sheet);
  for (const [name, schema] of Object.entries(received.parameters.properties)) assert.ok(sheet.includes(`- \`${name}\` (`) && sheet.includes(`: ${schema.description}`), `${name} as the model read it`);
  assert.doesNotMatch(sheet, /Not known/);

  // The reference it measured is in the person's reference library, with nothing of the machine, and a training of the
  // same workflow and problems takes it without a reference model.
  const entry = join(home, "references", workflow.id, "parts", "first");
  const record = JSON.parse(await readFile(join(entry, "record.json"), "utf8"));
  assert.equal(record.madeBy.name, "Invented Strong");
  for (const file of ["1/trace.jsonl", "1/run.json", "1/output.md", "2/output.md"]) {
    const text = await readFile(join(entry, file), "utf8");
    assert.ok(!text.includes(home) && !text.includes(engineHome), `${file} holds no path of the home`);
  }

  // The next run of the workflow: with the trained model, the agent runs as trained; with another, as it is.
  const trainings = await trainingsThatApply(home, items);
  const place = { workflow, nodeId: "h", agentId, harnesses: items.harnesses, swarms: items.swarms, agents: items.agents, prompts: items.prompts };
  const problem = { title: "A third thing", text: "Name the parts of a third thing.", folder: null };
  const next = (modelId, name) =>
    runInPlace({ engine, engineHome, runtime, place, model: { providerId: provider.id, modelId, name, vendor: "Invented", providerName: "Scripted", effort: null }, trainings, problem, arrives: { on: "message" }, folder: join(home, "next", modelId) });
  const withIt = await next("invented-small", "Invented Small");
  assert.deepEqual(withIt.trainings.applied.map((item) => item.trainingId), [id]);
  assert.ok(model.requestsFor("invented-small").at(-1) && systemText(model.requestsFor("invented-small").at(-1)).includes(GAIN));
  const withOther = await next("invented-other", "Invented Other");
  assert.deepEqual(withOther.trainings.applied, []);
  assert.ok(!systemText(model.requestsFor("invented-other").at(-1)).includes(GAIN));

  // A training of the same workflow and problems takes the person's reference, and calls no reference model.
  const strong = model.requestsFor("invented-strong").length;
  const again = await createTraining(home, { name: "Parts again", setup: { ...set.setup, models: { ...models, reference: null }, rounds: 1 } });
  const { id: againId } = await trainer.start(again.id);
  await trainer.whenIdle(againId);
  const taken = (await readTraining(home, againId)).taken;
  assert.deepEqual([taken.first.reference.library, taken.second.reference.library], ["own", "own"]);
  assert.equal(model.requestsFor("invented-strong").length, strong, "no call to the reference model");
});
