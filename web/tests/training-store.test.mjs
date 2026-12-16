// The store of trainings (web/training-store.mjs): a training's directory in the home, its training.json frozen once
// Train is pressed, its rounds.jsonl, the index of which training applies, the fingerprint of its place, the trainings
// deleted with their workflow, and the predefined trainings under the repository's trainings/littlewhale/.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { DEFAULT_PRESET, completeAgentOptions, completeOptions } from "../public/harness-options.js";
import { DEFAULTS } from "../public/training-display.js";
import {
  PLACE_FORM,
  TrainingStoreError,
  appendRound,
  createTraining,
  deleteTraining,
  deleteTrainingsOf,
  fingerprintOf,
  freezeTraining,
  indexKey,
  isOutdated,
  listTrainings,
  optionKeysOf,
  perAgentKeysOf,
  placeOf,
  problemPrint,
  readRounds,
  readTraining,
  readingPrintOf,
  saveSetup,
  setupProblem,
  trainingIndex,
  updateTraining,
} from "../training-store.mjs";

const WORKFLOW = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKFLOW = "11111111-1111-4111-8111-222222222222";
const HARNESS = "22222222-2222-4222-8222-222222222222";
const SWARM = "33333333-3333-4333-8333-333333333333";
const LEAD = "44444444-4444-4444-8444-444444444444";
const HELPER = "44444444-4444-4444-8444-555555555555";
const PROVIDER = "66666666-6666-4666-8666-666666666666";
const NONE = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };

/** An invented model, as a sheet records one. */
const model = (modelId) => ({ key: `acme\n${modelId}`, providerId: PROVIDER, providerName: "Local", modelId, name: modelId, vendor: "acme", effort: null });
const setup = (more = {}) => ({
  workflowId: WORKFLOW,
  nodeId: "team",
  agentId: LEAD,
  models: { trained: model("small-1"), reference: model("large-1"), judge: model("judge-1"), adjuster: model("adjuster-1") },
  problemSet: "notes",
  sides: { rain: "train", snow: "aside" },
  rounds: 5,
  runs: 3,
  certainty: 50,
  patience: 2,
  atOnce: 1,
  othersAtOnce: 4,
  answer: "Decide it yourself, and go on.",
  answered: 3,
  ...more,
});

/** An option registry as the engine gives one: two features, and the default preset's values. */
const registry = (features) => ({
  groups: [{ id: "group", features }],
  presets: [{ id: DEFAULT_PRESET, values: Object.fromEntries(features.map((feature) => [feature.id, Object.fromEntries(feature.options.map((option) => [option.id, option.default]))])) }],
});
const FEATURES = [
  { id: "step-limit", options: [{ id: "maxSteps", default: 30, perAgent: true }, { id: "stepsLeftNotice", default: 5 }] },
  { id: "tool-result-pruning", options: [{ id: "pruneToolResults", default: "off" }] },
];

/** The saved items of a place: one workflow, its harness, its swarm, a lead and a helper, and the prompt library. */
function items(engine = registry(FEATURES), { prompt = "You plan the work." } = {}) {
  const harness = {
    id: HARNESS,
    name: "Planner",
    swarmIds: [SWARM],
    options: completeOptions(engine, { "step-limit": { maxSteps: 40 } }),
    agentOptions: completeAgentOptions(engine, { [LEAD]: { "step-limit": { maxSteps: 60 } } }),
    services: {},
    mcpServers: [],
    builtin: true,
    folder: ["LittleWhale"],
  };
  return {
    workflows: [{ id: WORKFLOW, name: "Plan", nodes: [{ id: "user", kind: "user" }, { id: "team", kind: "harness", harnessId: HARNESS }] }],
    harnesses: [harness],
    swarms: [{ id: SWARM, name: "Planner", agents: [{ agentId: LEAD, startOnLaunch: true, memory: NONE }, { agentId: HELPER, startOnLaunch: false, memory: NONE }], subagents: { enabled: true, agentIds: [HELPER], parallel: 1, serial: 1, stopOthers: false } }],
    agents: [
      { id: LEAD, name: "Planner", description: "", toolDescription: "", models: [], prompts: [{ path: "littlewhale/agents/plan.md" }], tools: [] },
      { id: HELPER, name: "Reader", description: "", toolDescription: "", models: [], prompts: [{ text: "You read." }], tools: [] },
      { id: "99999999-9999-4999-8999-999999999999", name: "Elsewhere", description: "", toolDescription: "", models: [], prompts: [{ path: "littlewhale/agents/other.md" }], tools: [] },
    ],
    prompts: new Map([
      ["littlewhale/agents/plan.md", prompt],
      ["littlewhale/agents/other.md", "Not in this place."],
    ]),
  };
}

/** The fingerprint of the place of `setup()` in some items, over some option keys. */
function fingerprint(saved, optionKeys) {
  return fingerprintOf(placeOf({ ...saved, workflow: saved.workflows.find((each) => each.id === WORKFLOW), nodeId: "team" }), optionKeys);
}

/** The reading print of the place of `setup()` in some items, over the per-agent options of FEATURES. */
function reading(saved, agentId = LEAD) {
  return readingPrintOf(placeOf({ ...saved, workflow: saved.workflows.find((each) => each.id === WORKFLOW), nodeId: "team" }), perAgentKeysOf(FEATURES), { agentId });
}

/** A training as it is once ended: finished or stopped, with or without its gain shown, made on a place. */
function ended({ id, endedAt, applied = true, state = "finished", modelId = "small-1", base }) {
  return { id, name: "Plan", state, stopReason: null, createdAt: "2026-12-01T00:00:00.000Z", startedAt: "2026-12-01T00:00:00.000Z", endedAt, setup: setup({ models: { ...setup().models, trained: model(modelId) } }), startedFrom: null, base, copiedFrom: null, summary: null, applied };
}

let home;
before(async () => {
  home = await mkdtemp(join(tmpdir(), "littlewhale-training-store-"));
  await mkdir(join(home, "problem-sets", "notes", "problems", "rain", "folder"), { recursive: true });
  await mkdir(join(home, "problem-sets", "notes", "problems", "snow"), { recursive: true });
  await writeFile(join(home, "problem-sets", "notes", "set.json"), JSON.stringify({ name: "Notes", kind: "A note.", arrives: { on: "message" }, problems: [{ dir: "rain", name: "Rain", side: "train" }, { dir: "snow", name: "Snow", side: "aside" }] }));
  await writeFile(join(home, "problem-sets", "notes", "problems", "rain", "problem.md"), "# Rain\nWrite on rain.");
  await writeFile(join(home, "problem-sets", "notes", "problems", "rain", "folder", "start.txt"), "It rains.");
  await writeFile(join(home, "problem-sets", "notes", "problems", "snow", "problem.md"), "# Snow\nWrite on snow.");
});
after(() => rm(home, { recursive: true, force: true }));

/** Train pressed on a new set-up of `setup()`, on the place of `items()`. */
async function started(more = {}) {
  const { id } = await createTraining(home, { name: "Plan", setup: setup(more) });
  const saved = items();
  const workflow = { ...saved.workflows[0], id: more.workflowId ?? WORKFLOW };
  await freezeTraining(home, id, {
    workflow,
    place: placeOf({ ...saved, workflow, nodeId: "team" }),
    definition: { agents: [] },
    problemSet: join(home, "problem-sets", "notes"),
    optionKeys: optionKeysOf(registry(FEATURES)),
    perAgentKeys: perAgentKeysOf(FEATURES),
    startedFrom: null,
  });
  return id;
}

test("a set-up is refused a change once started", async () => {
  const { id } = await createTraining(home, { name: "Plan", setup: setup({ models: { trained: null, reference: null, judge: null, adjuster: null } }) });
  await saveSetup(home, id, { name: "Plan again", setup: setup() });
  assert.equal((await readTraining(home, id)).name, "Plan again", "a set-up changes while it is one");

  const running = await started();
  const before = await readTraining(home, running);
  assert.equal(before.state, "training");
  await assert.rejects(saveSetup(home, running, { setup: setup({ rounds: 9 }) }), (error) => error instanceof TrainingStoreError && error.status === 409);
  await assert.rejects(
    updateTraining(home, running, (training) => ({ ...training, setup: { ...training.setup, runs: 1 } })),
    (error) => error instanceof TrainingStoreError && error.status === 409,
  );
  await updateTraining(home, running, (training) => ({ ...training, summary: { round: 1 } }));
  const after = await readTraining(home, running);
  assert.deepEqual(after.setup, before.setup, "the sheet's set-up is as it was when Train was pressed");
  assert.deepEqual(after.summary, { round: 1 }, "what came out still changes");

  await updateTraining(home, running, (training) => ({ ...training, state: "finished" }));
  await assert.rejects(
    updateTraining(home, running, (training) => ({ ...training, state: "set-up" })),
    (error) => error instanceof TrainingStoreError && error.status === 409,
    "a started training never becomes a set-up again",
  );
  await assert.rejects(saveSetup(home, running, { setup: setup({ rounds: 9 }) }), (error) => error.status === 409);
  assert.deepEqual((await readTraining(home, running)).setup, before.setup);

  const { id: unfrozen } = await createTraining(home, { name: "Plan", setup: setup() });
  await assert.rejects(
    updateTraining(home, unfrozen, (training) => ({ ...training, state: "training" })),
    (error) => error instanceof TrainingStoreError && error.status === 409,
    "only Train starts a set-up",
  );
  assert.equal((await readTraining(home, unfrozen)).state, "set-up");
});

test("Train freezes the sheet: the problem set and the place are copied, and the fingerprint recorded", async () => {
  const id = await started();
  const dir = join(home, "trainings", id);
  const training = await readTraining(home, id);
  assert.equal(training.base.fingerprint, fingerprint(items(), optionKeysOf(registry(FEATURES))));
  assert.deepEqual(training.base.optionKeys, ["step-limit.maxSteps", "step-limit.stepsLeftNotice", "tool-result-pruning.pruneToolResults"]);
  assert.equal(training.base.reading, reading(items()), "and the print of what a model reads in it");
  assert.ok(training.startedAt);
  assert.deepEqual((await readdir(join(dir, "problems"))).sort(), ["problems", "set.json"]);
  assert.equal(await readFile(join(dir, "problems", "problems", "rain", "folder", "start.txt"), "utf8"), "It rains.");
  assert.deepEqual((await readdir(join(dir, "base"))).sort(), ["agents.json", "definition.json", "harnesses.json", "prompts.json", "swarms.json", "workflow.json"]);
  assert.deepEqual(JSON.parse(await readFile(join(dir, "base", "prompts.json"), "utf8")), { "littlewhale/agents/plan.md": "You plan the work." });
  assert.deepEqual(JSON.parse(await readFile(join(dir, "base", "agents.json"), "utf8")).map((agent) => agent.id), [LEAD, HELPER]);
  await writeFile(join(home, "problem-sets", "notes", "problems", "rain", "problem.md"), "# Rain\nChanged after Train.");
  assert.equal(await readFile(join(dir, "problems", "problems", "rain", "problem.md"), "utf8"), "# Rain\nWrite on rain.", "a set changed later does not change the sheet");
  await writeFile(join(home, "problem-sets", "notes", "problems", "rain", "problem.md"), "# Rain\nWrite on rain.");
});

test("a problem's print is its title, text and starting folder: the same problem gives the same print, a change of any gives another", async () => {
  const { readSetFolder } = await import("../problem-sets.mjs");
  const folder = join(home, "problem-sets", "notes");
  const read = async (dir) => (await readSetFolder(folder)).problems.find((problem) => problem.dir === dir);
  const rain = await problemPrint(await read("rain"));
  assert.match(rain, /^[a-f0-9]{64}$/);
  assert.equal(await problemPrint(await read("rain")), rain);
  assert.notEqual(await problemPrint(await read("snow")), rain);
  await writeFile(join(folder, "problems", "rain", "folder", "start.txt"), "It pours.");
  const poured = await problemPrint(await read("rain"));
  await writeFile(join(folder, "problems", "rain", "folder", "start.txt"), "It rains.");
  assert.notEqual(poured, rain, "a file of the starting folder changed");
  await writeFile(join(folder, "problems", "rain", "problem.md"), "# Rain\nWrite on the rain.");
  const reworded = await problemPrint(await read("rain"));
  await writeFile(join(folder, "problems", "rain", "problem.md"), "# Rain\nWrite on rain.");
  assert.notEqual(reworded, rain, "the text changed");
  assert.equal(await problemPrint(await read("rain")), rain);
});

test("a problem that is a ticket has the print it always had: its title, text and starting folder alone", async () => {
  const folder = join(home, "print-ticket");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "start.txt"), "It rains.");
  const problem = { title: "Rain", text: "Write on rain.", folder, files: ["start.txt"], before: [] };
  assert.equal(await problemPrint(problem), "30c936f8153ff6092926d4757d441996ed3b7b874dce4ee4758521b2f01359e2", "the print computed before moments existed");
  assert.equal(await problemPrint({ title: "Rain", text: "Write on rain.", folder: null, files: [], before: [] }), "74fbbf0ff3eb5e190397cb53450d029b304a9b0a944ac5643a14680d9fccdbf1");
});

test("a moment's print covers what happened on the board, and each commit's files by their bytes, the paths it removes, its message, its recorded hash and the branch it merged in", async () => {
  const work = join(home, "print-moment", "work", "1");
  await mkdir(join(work, "src"), { recursive: true });
  await writeFile(join(work, "src", "walls.js"), "export const walls = 4;\n");
  const story = { type: "create", actor: "human", ticketType: "story", title: "A house", description: "A house.", column: "refinement" };
  const commit = { type: "work", actor: "developer", ticket: "T-2", files: "work/1", removed: [], message: "Add the walls", folder: work, paths: ["src/walls.js"] };
  const moment = (before) => ({ title: "Walls under review", text: "The board calls the Peer reviewer.", folder: null, files: [], before });
  const print = await problemPrint(moment([story, commit]));
  assert.notEqual(print, await problemPrint(moment([])), "the moment is part of the problem");
  const elsewhere = join(home, "print-elsewhere", "commit");
  await mkdir(join(elsewhere, "src"), { recursive: true });
  await writeFile(join(elsewhere, "src", "walls.js"), "export const walls = 4;\n");
  assert.equal(await problemPrint(moment([story, { ...commit, files: "commit", folder: elsewhere }])), print, "the same moment gives the same print, wherever its files are");
  assert.notEqual(await problemPrint(moment([{ ...story, title: "A hut" }, commit])), print, "an act changed");
  assert.notEqual(await problemPrint(moment([story, { ...commit, message: "Add walls" }])), print, "the commit's message changed");
  assert.notEqual(await problemPrint(moment([story, { ...commit, removed: ["src/old.js"] }])), print, "the commit removes a path");
  assert.notEqual(await problemPrint(moment([story, { ...commit, commit: "bf06435e5684591dace1ad533af6d702c695c5b6" }])), print, "the commit's recorded hash");
  assert.notEqual(await problemPrint(moment([story, { ...commit, merges: "T-1" }])), print, "the branch the commit merged in");
  assert.notEqual(await problemPrint(moment([story, commit, { type: "work", actor: "developer", ticket: "T-2", files: null, removed: ["src/walls.js"], message: "Take it out", folder: null, paths: [] }])), print, "a commit that only removes");
  await writeFile(join(work, "src", "walls.js"), "export const walls = 5;\n");
  assert.notEqual(await problemPrint(moment([story, commit])), print, "a file of the commit changed");
  await writeFile(join(work, "src", "walls.js"), "export const walls = 4;\n");
  assert.equal(await problemPrint(moment([story, commit])), print);
});

test("a set-up of the wrong shape is refused with its first problem", async () => {
  assert.equal(setupProblem(setup()), null);
  assert.equal(setupProblem(setup({ models: { trained: null, reference: null, judge: null, adjuster: null }, workflowId: null, problemSet: null })), null, "a set-up may be saved before it is ready");
  assert.equal(setupProblem(setup({ sides: { rain: "kept" } })), "setup.sides.rain is train, aside, or out");
  assert.equal(setupProblem(setup({ runs: 0 })), "setup.runs is a whole number of 1 or more");
  assert.equal(setupProblem(setup({ certainty: 100 })), "setup.certainty is a number from 50 to 99");
  assert.equal(setupProblem(setup({ models: { ...setup().models, judge: { name: "x" } } })), "setup.models.judge is null or a model with its key, provider and id");
  assert.equal(setupProblem({ ...setup(), extra: 1 }), "setup has no field extra");
  assert.equal(setupProblem(setup({ othersAtOnce: 0 })), "setup.othersAtOnce is a whole number of 1 or more");
  assert.equal(setupProblem(setup({ othersAtOnce: undefined })), "setup.othersAtOnce is a whole number of 1 or more");
  assert.equal(setupProblem(setup({ rounds: 1000, runs: 50, patience: 1000, atOnce: 64, othersAtOnce: 64 })), null, "rounds, runs, patience and the calls at once have no cap");
  await assert.rejects(createTraining(home, { name: "Plan", setup: setup({ runs: 0 }) }), (error) => error.status === 400 && error.message === "setup.runs is a whole number of 1 or more");
});

test("the person's answer and the questions answered in a run are a set-up's, checked, saved and kept", async () => {
  assert.equal(setupProblem(setup({ answer: "" })), null, "an empty answer: nobody answers");
  assert.equal(setupProblem(setup({ answer: undefined })), "setup.answer is a text of at most 4000 characters, empty when nobody answers");
  assert.equal(setupProblem(setup({ answer: 7 })), "setup.answer is a text of at most 4000 characters, empty when nobody answers");
  assert.equal(setupProblem(setup({ answer: "x".repeat(4001) })), "setup.answer is a text of at most 4000 characters, empty when nobody answers");
  assert.equal(setupProblem(setup({ answered: 0 })), "setup.answered is a whole number of 1 or more");
  assert.equal(setupProblem(setup({ answered: 1.5 })), "setup.answered is a whole number of 1 or more");
  assert.equal(setupProblem(setup({ answered: undefined })), "setup.answered is a whole number of 1 or more");
  await assert.rejects(createTraining(home, { name: "Plan", setup: setup({ answered: 0 }) }), (error) => error.status === 400 && error.message === "setup.answered is a whole number of 1 or more");
  const made = await createTraining(home, { name: "Asked", setup: setup({ answer: "Choose yourself.", answered: 2 }) });
  assert.deepEqual([made.setup.answer, made.setup.answered], ["Choose yourself.", 2]);
  const saved = await saveSetup(home, made.id, { setup: setup({ answer: "", answered: 5 }) });
  assert.deepEqual([saved.setup.answer, saved.setup.answered], ["", 5]);
  const read = await readTraining(home, made.id);
  assert.deepEqual([read.setup.answer, read.setup.answered], ["", 5], "saved with the set-up");
});

test("rounds are appended whole, one line each, in order", async () => {
  const id = await started();
  assert.deepEqual(await readRounds(home, id), []);
  await appendRound(home, id, { round: 0, version: 0, best: 0 });
  await appendRound(home, id, { round: 1, version: 1, best: 1 });
  await assert.rejects(appendRound(home, id, { round: 3, version: 3 }), (error) => error.status === 409);
  const file = join(home, "trainings", id, "rounds.jsonl");
  await writeFile(file, `${await readFile(file, "utf8")}{"round": 2, "vers`);
  assert.deepEqual((await readRounds(home, id)).map((round) => round.round), [0, 1], "a line cut short by a stop is not a round");
});

test("a round appended after a line cut short reads", async () => {
  const id = await started();
  await appendRound(home, id, { round: 0, version: 0 });
  const file = join(home, "trainings", id, "rounds.jsonl");
  await writeFile(file, `${await readFile(file, "utf8")}{"round": 1, "ver`);
  await appendRound(home, id, { round: 1, version: 1 });
  assert.deepEqual((await readRounds(home, id)).map((round) => round.round), [0, 1]);
  await appendRound(home, id, { round: 2, version: 2 });
  assert.deepEqual((await readRounds(home, id)).map((round) => round.round), [0, 1, 2]);
});

test("a training.json of the wrong shape is left out", async () => {
  const own = await mkdtemp(join(tmpdir(), "littlewhale-training-store-shape-"));
  try {
    const good = await createTraining(own, { name: "Plan", setup: setup() });
    const bad = { ...good, id: "77777777-7777-4777-8777-777777777777", state: "finished", applied: true, setup: { workflowId: WORKFLOW } };
    await mkdir(join(own, "trainings", bad.id), { recursive: true });
    await writeFile(join(own, "trainings", bad.id, "training.json"), JSON.stringify(bad));
    const odd = { ...good, id: "88888888-8888-4888-8888-888888888888", state: "paused" };
    await mkdir(join(own, "trainings", odd.id), { recursive: true });
    await writeFile(join(own, "trainings", odd.id, "training.json"), JSON.stringify(odd));
    const listed = (await listTrainings(own)).filter((training) => !training.builtin);
    assert.deepEqual(listed.map((training) => training.id), [good.id]);
    assert.equal(await readTraining(own, bad.id), null);
    assert.equal(trainingIndex(await listTrainings(own), items()).size, 0, "the index is built over what reads");
  } finally {
    await rm(own, { recursive: true, force: true });
  }
});

test("the newest finished applied training of a triple is the one in the index", () => {
  const saved = items();
  const base = { fingerprint: fingerprint(saved, optionKeysOf(registry(FEATURES))), optionKeys: optionKeysOf(registry(FEATURES)) };
  const older = ended({ id: "a", endedAt: "2026-12-02T00:00:00.000Z", base });
  const newer = ended({ id: "b", endedAt: "2026-12-03T00:00:00.000Z", base });
  const running = { ...ended({ id: "c", endedAt: null, base }), state: "training", applied: false };
  const stopped = ended({ id: "d", endedAt: "2026-12-04T00:00:00.000Z", state: "stopped", applied: false, base });
  const otherModel = ended({ id: "e", endedAt: "2026-12-01T00:00:00.000Z", modelId: "small-2", base });
  const index = trainingIndex([older, running, newer, stopped, otherModel], saved);
  assert.equal(index.get(indexKey(WORKFLOW, LEAD, "acme\nsmall-1")).id, "b");
  assert.equal(index.get(indexKey(WORKFLOW, LEAD, "acme\nsmall-2")).id, "e", "another model is another triple");
  assert.equal(index.get(indexKey(OTHER_WORKFLOW, LEAD, "acme\nsmall-1")), undefined, "another workflow has no training");
  assert.equal(index.size, 2);
});

test("a training that showed no gain leaves the one before applying", () => {
  const saved = items();
  const base = { fingerprint: fingerprint(saved, optionKeysOf(registry(FEATURES))), optionKeys: optionKeysOf(registry(FEATURES)) };
  const before = ended({ id: "a", endedAt: "2026-12-02T00:00:00.000Z", base });
  const noGain = ended({ id: "b", endedAt: "2026-12-03T00:00:00.000Z", applied: false, base });
  assert.equal(trainingIndex([before, noGain], saved).get(indexKey(WORKFLOW, LEAD, "acme\nsmall-1")).id, "a");
});

test("a changed prompt text changes the fingerprint, and the training stops applying", () => {
  const keys = optionKeysOf(registry(FEATURES));
  const saved = items();
  const training = ended({ id: "a", endedAt: "2026-12-02T00:00:00.000Z", base: { fingerprint: fingerprint(saved, keys), optionKeys: keys } });
  assert.equal(isOutdated(training, saved), false);
  assert.equal(trainingIndex([training], saved).size, 1);

  const edited = items(registry(FEATURES), { prompt: "You plan the work, step by step." });
  assert.notEqual(fingerprint(edited, keys), fingerprint(saved, keys));
  assert.equal(isOutdated(training, edited), true);
  assert.equal(trainingIndex([training], edited).size, 0);

  const elsewhere = items();
  elsewhere.prompts.set("littlewhale/agents/other.md", "A prompt no agent of the place uses.");
  assert.equal(fingerprint(elsewhere, keys), fingerprint(saved, keys), "a prompt the place does not use is not its");
  const decorated = items();
  decorated.harnesses[0].folder = ["Elsewhere"];
  assert.equal(fingerprint(decorated, keys), fingerprint(saved, keys), "where an item shows is not the place");
  const gone = items();
  gone.workflows[0].nodes = gone.workflows[0].nodes.filter((node) => node.id !== "team");
  assert.equal(isOutdated(training, gone), true, "a place that no longer exists has changed");
});

test("the fingerprint holds the form of the place, so a training made on an earlier form no longer applies", () => {
  const keys = optionKeysOf(registry(FEATURES));
  const saved = items();
  const place = placeOf({ ...saved, workflow: saved.workflows.find((each) => each.id === WORKFLOW), nodeId: "team" });
  assert.equal(typeof PLACE_FORM, "number");
  assert.notEqual(fingerprintOf(place, keys, { form: PLACE_FORM - 1 }), fingerprintOf(place, keys));
  const earlier = ended({ id: "a", endedAt: "2026-12-02T00:00:00.000Z", base: { fingerprint: fingerprintOf(place, keys, { form: PLACE_FORM - 1 }), optionKeys: keys } });
  assert.equal(isOutdated(earlier, saved), true);
  assert.equal(trainingIndex([earlier], saved).size, 0);
});

test("a new engine option at its default leaves the fingerprint unchanged", () => {
  const keys = optionKeysOf(registry(FEATURES));
  const grown = registry([...FEATURES, { id: "reminders", options: [{ id: "every", default: 3, perAgent: true }] }]);
  assert.equal(fingerprint(items(grown), keys), fingerprint(items(), keys));
  assert.notEqual(fingerprint(items(grown), optionKeysOf(grown)), fingerprint(items(), keys), "a training started on the grown engine takes the option in");
});

test("an option the engine lost changes it", () => {
  const keys = optionKeysOf(registry(FEATURES));
  const shrunk = registry([FEATURES[0]]);
  assert.notEqual(fingerprint(items(shrunk), keys), fingerprint(items(), keys));
  const lostAgentOption = registry([{ ...FEATURES[0], options: [FEATURES[0].options[1]] }, FEATURES[1]]);
  assert.notEqual(fingerprint(items(lostAgentOption), keys), fingerprint(items(), keys));
});

test("the predefined training reads, in the LittleWhale folder", async () => {
  const trainings = await listTrainings(home);
  const spa = trainings.find((training) => training.id === "1e0a0400-0000-4000-8000-000000000001");
  assert.ok(spa, "trainings/littlewhale/3d-spa-creation/training.json is listed");
  assert.equal(spa.builtin, true);
  assert.deepEqual(spa.folder, ["LittleWhale"]);
  assert.equal(spa.name, "3D SPA creation");
  assert.equal(spa.state, "set-up");
  assert.equal(setupProblem(spa.setup), null);
  assert.deepEqual(spa.setup.models, { trained: null, reference: null, judge: null, adjuster: null }, "it ships with no model chosen");
  assert.equal(spa.setup.workflowId, "1e0a0230-0000-4000-8000-000000000002");
  assert.equal(spa.setup.agentId, "1e0a0200-0000-4000-8000-000000000004");
  assert.equal(spa.setup.problemSet, "3d-spa-creation");
  assert.deepEqual(spa.setup.sides, { "3d-building": "train", "3d-house": "aside" });
  assert.equal(spa.setup.answer, DEFAULTS.answer, "the person's questions are answered with the default answer");
  assert.equal(spa.setup.answered, DEFAULTS.answered);
  assert.deepEqual(await readTraining(home, spa.id), spa);
  assert.ok(trainings.findIndex((training) => !training.builtin) < trainings.findIndex((training) => training.builtin), "a person's trainings come first");
  await assert.rejects(saveSetup(home, spa.id, { setup: spa.setup }), (error) => error.status === 403);
  await assert.rejects(deleteTraining(home, spa.id), (error) => error.status === 403);
});

test("the Developer's predefined training reads, in the LittleWhale folder, with the Architect's settings", async () => {
  const trainings = await listTrainings(home);
  const development = trainings.find((training) => training.id === "1e0a0400-0000-4000-8000-000000000002");
  assert.ok(development, "trainings/littlewhale/3d-spa-development/training.json is listed");
  const spa = trainings.find((training) => training.id === "1e0a0400-0000-4000-8000-000000000001");
  assert.equal(development.builtin, true);
  assert.deepEqual(development.folder, ["LittleWhale"]);
  assert.equal(development.name, "3D SPA development");
  assert.equal(development.state, "set-up");
  assert.equal(setupProblem(development.setup), null);
  assert.deepEqual(development.setup.models, { trained: null, reference: null, judge: null, adjuster: null }, "it ships with no model chosen");
  assert.equal(development.setup.workflowId, "1e0a0230-0000-4000-8000-000000000003");
  assert.equal(development.setup.nodeId, "team");
  assert.equal(development.setup.agentId, "1e0a0200-0000-4000-8000-000000000009", "the Developer team's lead");
  assert.equal(development.setup.problemSet, "3d-spa-development");
  assert.deepEqual(development.setup.sides, { "3d-building-stepping": "train", "3d-house-look-and-move": "aside" });
  const settings = ({ rounds, runs, certainty, patience, atOnce, othersAtOnce, answer, answered }) => ({ rounds, runs, certainty, patience, atOnce, othersAtOnce, answer, answered });
  assert.deepEqual(settings(development.setup), settings(spa.setup), "what is not about the problems is as the Architect's");
  assert.deepEqual(await readTraining(home, development.id), development);
});

test("a workflow's trainings are deleted with it, once none of them runs", async () => {
  const DELETED = "11111111-1111-4111-8111-333333333333";
  const first = await started({ workflowId: DELETED });
  const { id: second } = await createTraining(home, { name: "Plan", setup: setup({ workflowId: DELETED }) });
  const { id: elsewhere } = await createTraining(home, { name: "Other", setup: setup({ workflowId: OTHER_WORKFLOW }) });
  await assert.rejects(deleteTrainingsOf(home, DELETED), (error) => error.status === 409, "not while one of them runs");
  assert.ok(await readTraining(home, second), "a refused delete deletes nothing");
  await assert.rejects(deleteTraining(home, first), (error) => error.status === 409);
  await updateTraining(home, first, (training) => ({ ...training, state: "stopped" }));
  assert.equal(await deleteTrainingsOf(home, DELETED), 2);
  assert.equal(await readTraining(home, first), null);
  assert.equal(await readTraining(home, second), null);
  assert.ok(await readTraining(home, elsewhere), "another workflow's trainings stay");
  assert.ok(await readTraining(home, "1e0a0400-0000-4000-8000-000000000001"), "a predefined training is not the person's to delete");
  assert.equal(await deleteTraining(home, elsewhere), undefined);
  assert.equal(await readTraining(home, elsewhere), null);
});

test("the engine's per-agent options are those it marks so", () => {
  assert.deepEqual(perAgentKeysOf(FEATURES), ["step-limit.maxSteps"]);
});

test("the reading print stays with other values of a harness's own options, and the fingerprint moves", () => {
  const saved = items();
  const changed = items();
  changed.harnesses[0].options["step-limit"].stepsLeftNotice = 9;
  changed.harnesses[0].options["tool-result-pruning"].pruneToolResults = "on";
  assert.equal(reading(changed), reading(saved));
  assert.notEqual(fingerprint(changed, optionKeysOf(registry(FEATURES))), fingerprint(saved, optionKeysOf(registry(FEATURES))));
});

test("the reading print moves with a prompt text, a per-agent option on an agent or on the harness, an agent added, an arrow changed", () => {
  const base = reading(items());
  assert.notEqual(reading(items(registry(FEATURES), { prompt: "You plan the work, step by step." })), base, "a prompt text");
  const agentOption = items();
  agentOption.harnesses[0].agentOptions[LEAD]["step-limit"].maxSteps = 61;
  assert.notEqual(reading(agentOption), base, "a per-agent option of one agent");
  const harnessWide = items();
  harnessWide.harnesses[0].options["step-limit"].maxSteps = 41;
  assert.notEqual(reading(harnessWide), base, "a per-agent option set on the harness for all its agents");
  const added = items();
  added.swarms[0].agents.push({ agentId: "99999999-9999-4999-8999-999999999999", startOnLaunch: false, memory: NONE });
  assert.notEqual(reading(added), base, "an agent added to the place");
  const arrow = items();
  arrow.workflows[0].edges = [{ from: "user", to: "team" }];
  assert.notEqual(reading(arrow), base, "an arrow changed");
});

test("the reading print counts the trained agent as running on the run's model, and another agent's own model as its own", () => {
  const own = items();
  own.agents[0].models = [{ providerId: PROVIDER, modelId: "large-1", vendor: "acme" }];
  assert.equal(reading(own), reading(items()), "the trained agent's own model is replaced by the run's");
  assert.notEqual(reading(own, HELPER), reading(items(), HELPER), "an agent that is not trained runs on its own model");
});
