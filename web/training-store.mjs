// The store of Agent training: a person's trainings in the home, one directory each under trainings/<id>/, and
// LittleWhale's predefined ones under the repository's trainings/littlewhale/<name>/. A training's sheet is its
// training.json and what Train copies beside it: the problem set as it was (problems/), the place as it was (base/).
// Once Train is pressed its set-up never changes again. rounds.jsonl holds one line per finished round. The index says
// which training applies to a workflow, an agent and a model: the newest finished one that showed its gain, while its
// place keeps the fingerprint it had when Train was pressed. This module reads no item of its own: the caller gives
// the saved workflows, harnesses, swarms, agents and prompt texts, as the server reads them.
import { createHash, randomUUID } from "node:crypto";
import { appendFile, cp, mkdir, readFile, readdir, rename, rm, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SOURCE_ROOT } from "./builtins.mjs";
import { modelSettingsKey } from "./harness-definition.mjs";
import { featuresOf } from "./public/harness-options.js";
import { SIDES } from "./problem-sets.mjs";
import { ANSWER_LIMIT } from "./public/training-display.js";
import { workflowItems } from "./training-version.mjs";

/** The states of a training, from its set-up to its end. */
export const STATES = ["set-up", "training", "stopping", "finished", "stopped"];
/** The four roles of a training, each a model on its sheet. */
export const ROLES = ["trained", "reference", "judge", "adjuster"];
/** The states in which a training runs, and so is neither deleted nor deleted with its workflow. */
const RUNNING = new Set(["training", "stopping"]);
/** The longest name of a training, as of every saved item. */
const NAME_LIMIT = 80;
const UUID = /^[a-f0-9-]{36}$/;
/** What a server adds to an item it lists, which is not the item: where it shows, and whose it is. */
const DECORATIONS = new Set(["builtin", "folder", "toolChanges"]);

/** A refusal of the store: a sentence, and the HTTP status the routes answer with it. */
export class TrainingStoreError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The directory of a person's trainings in a home. */
export const trainingsDir = (home) => join(home, "trainings");

/** The directory of one of a person's trainings. */
export function trainingDir(home, id) {
  if (typeof id !== "string" || !UUID.test(id)) throw new TrainingStoreError(404, "No training has this id.");
  return join(trainingsDir(home), id);
}

/**
 * What is wrong with a set-up, as a sentence, or null. A set-up may lack its choices: Train asks for them. `answer`
 * is what the person answers an agent's question with, empty when nobody answers; `answered`, how many questions of
 * one run get it.
 */
export function setupProblem(setup) {
  if (!isObject(setup)) return "setup is an object";
  const fields = ["workflowId", "nodeId", "agentId", "models", "problemSet", "sides", "rounds", "runs", "certainty", "patience", "atOnce", "othersAtOnce", "answer", "answered"];
  for (const key of Object.keys(setup)) if (!fields.includes(key)) return `setup has no field ${key}`;
  for (const key of ["workflowId", "nodeId", "agentId", "problemSet"]) if (!(setup[key] === null || isText(setup[key]))) return `setup.${key} is null or a text that is not empty`;
  if (!isObject(setup.models)) return "setup.models is an object with trained, reference, judge and adjuster";
  for (const key of Object.keys(setup.models)) if (!ROLES.includes(key)) return `setup.models has no field ${key}`;
  for (const role of ROLES) if (!(setup.models[role] === null || isModel(setup.models[role]))) return `setup.models.${role} is null or a model with its key, provider and id`;
  if (!isObject(setup.sides)) return "setup.sides is an object of each problem's side";
  for (const [problem, side] of Object.entries(setup.sides)) if (!SIDES.includes(side)) return `setup.sides.${problem} is train, aside, or out`;
  for (const key of ["rounds", "runs", "patience", "atOnce", "othersAtOnce", "answered"]) if (!(Number.isInteger(setup[key]) && setup[key] >= 1)) return `setup.${key} is a whole number of 1 or more`;
  if (!(typeof setup.certainty === "number" && setup.certainty >= 50 && setup.certainty <= 99)) return "setup.certainty is a number from 50 to 99";
  if (!(typeof setup.answer === "string" && setup.answer.length <= ANSWER_LIMIT)) return `setup.answer is a text of at most ${ANSWER_LIMIT} characters, empty when nobody answers`;
  return null;
}

/** A new set-up in the home: `{id, ...training}`. Refused (400) with the set-up's first problem. */
export async function createTraining(home, { name, setup }, { now = new Date() } = {}) {
  const problem = nameProblem(name) ?? setupProblem(setup);
  if (problem) throw new TrainingStoreError(400, problem);
  const training = { id: randomUUID(), ...blank(name.trim(), structuredClone(setup)), createdAt: now.toISOString() };
  await mkdir(trainingDir(home, training.id), { recursive: true });
  await writeJson(join(trainingDir(home, training.id), "training.json"), training);
  return training;
}

/** Change a set-up's name and set-up while it is one: 409 once Train was pressed, 403 for a predefined one. */
export async function saveSetup(home, id, { name, setup }) {
  const problem = (name === undefined ? null : nameProblem(name)) ?? setupProblem(setup);
  if (problem) throw new TrainingStoreError(400, problem);
  return updateTraining(home, id, (training) => {
    if (training.state !== "set-up") throw new TrainingStoreError(409, "This training has started: its set-up is frozen on its sheet.");
    return { ...training, ...(name === undefined ? {} : { name: name.trim() }), setup: structuredClone(setup) };
  });
}

/**
 * Change one of a person's trainings: `change(training)` returns it as it is to be. Changes of one training are made
 * one after another. Refused: a predefined training (403), a missing one (404), a set-up started other than by Train
 * (409), and, once Train was pressed, a return to set-up or any change of its set-up (409).
 */
export function updateTraining(home, id, change) {
  return serialized(id, async () => {
    const training = await readTraining(home, id);
    if (!training) throw new TrainingStoreError(404, "No training has this id.");
    if (training.builtin) throw new TrainingStoreError(403, "A predefined training cannot be changed: Train makes it your own.");
    const { builtin, folder, ...stored } = training;
    const next = await change(structuredClone(stored));
    if (next.id !== id) throw new TrainingStoreError(400, "A training keeps its id.");
    if (!STATES.includes(next.state)) throw new TrainingStoreError(400, `state is ${STATES.join(", ")}`);
    if (stored.state === "set-up" && next.state !== "set-up" && !next.base) throw new TrainingStoreError(409, "Only Train starts a set-up.");
    if (stored.state !== "set-up" && next.state === "set-up") throw new TrainingStoreError(409, "This training has started: its set-up is frozen on its sheet.");
    if (stored.state !== "set-up" && canonical(next.setup) !== canonical(stored.setup)) throw new TrainingStoreError(409, "This training has started: its set-up is frozen on its sheet.");
    await writeJson(join(trainingDir(home, id), "training.json"), next);
    return { ...next, builtin: false };
  });
}

/**
 * Press Train on a set-up: freeze its sheet. The problem set's directory is copied into problems/ (set.json and
 * problems/), the place into base/ (workflow.json, harnesses.json, swarms.json, agents.json, prompts.json and the
 * definitions the reference runs on, by node, definition.json), and `base` records the place's fingerprint over the engine's
 * option keys of now and its reading print over the engine's per-agent options of now (`readingPrintOf`). The state
 * becomes `training`, and from then on the set-up never changes. Refused (409) when the set-up lacks one of the
 * `required` models: all four, but the reference when every problem's reference is taken from the library. `efforts`
 * is the effort the reference, the judge and the adjuster run at (trainer.mjs `roleEfforts`), kept on the sheet.
 * @param {{ workflow: object, place: ReturnType<typeof placeOf>, definition: object, problemSet: string,
 *   optionKeys: string[], perAgentKeys: string[], startedFrom: string | null, modelKey?: Function, required?: string[],
 *   efforts?: { reference: string | null, judge: string | null, adjuster: string | null } }} frozen
 */
export async function freezeTraining(home, id, { workflow, place, definition, problemSet, optionKeys, perAgentKeys, startedFrom = null, modelKey, required = ROLES, efforts = { reference: null, judge: null, adjuster: null } }, { now = new Date() } = {}) {
  const training = await readTraining(home, id);
  if (!training) throw new TrainingStoreError(404, "No training has this id.");
  if (training.builtin) throw new TrainingStoreError(403, "A predefined training cannot be changed: Train makes it your own.");
  if (training.state !== "set-up") throw new TrainingStoreError(409, "This training has started: its set-up is frozen on its sheet.");
  for (const role of required) if (!training.setup.models[role]) throw new TrainingStoreError(409, `setup.models.${role} is not chosen`);
  if (!place) throw new TrainingStoreError(409, "The place to train is not in its workflow.");
  const dir = trainingDir(home, id);
  const problems = join(dir, "problems");
  await rm(problems, { recursive: true, force: true });
  await mkdir(problems, { recursive: true });
  await cp(join(problemSet, "set.json"), join(problems, "set.json"), { dereference: true });
  await cp(join(problemSet, "problems"), join(problems, "problems"), { recursive: true, dereference: true });
  const base = join(dir, "base");
  await rm(base, { recursive: true, force: true });
  await mkdir(base, { recursive: true });
  await writeJson(join(base, "workflow.json"), workflow);
  await writeJson(join(base, "harnesses.json"), place.harnesses);
  await writeJson(join(base, "swarms.json"), place.swarms);
  await writeJson(join(base, "agents.json"), place.agents);
  await writeJson(join(base, "prompts.json"), Object.fromEntries(place.prompts));
  await writeJson(join(base, "definition.json"), definition);
  return updateTraining(home, id, (stored) => {
    if (stored.state !== "set-up") throw new TrainingStoreError(409, "This training has started: its set-up is frozen on its sheet.");
    return { ...stored, state: "training", closingCause: null, startedAt: now.toISOString(), startedFrom, efforts, base: { fingerprint: fingerprintOf(place, optionKeys, { modelKey }), optionKeys: [...optionKeys], reading: readingPrintOf(place, perAgentKeys, { agentId: stored.setup.agentId, modelKey }) } };
  });
}

/** One training by its id, a predefined one or the person's, with `builtin` and, for a predefined one, `folder`; null when none has it. */
export async function readTraining(home, id, root = SOURCE_ROOT) {
  const predefined = (await readPredefined(root)).find((training) => training.id === id);
  if (predefined) return predefined;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  return readOwn(join(trainingsDir(home), id));
}

/** Every training: the person's, newest first, then the predefined ones. A training.json that does not read, or is not of a training's shape, is left out. */
export async function listTrainings(home, root = SOURCE_ROOT) {
  const own = [];
  for (const name of await folders(trainingsDir(home))) {
    const training = await readOwn(join(trainingsDir(home), name));
    if (training) own.push(training);
  }
  own.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || a.id.localeCompare(b.id));
  return [...own, ...(await readPredefined(root))];
}

/** Delete one of a person's trainings: 403 for a predefined one, 409 while it runs. */
export async function deleteTraining(home, id) {
  const training = await readTraining(home, id);
  if (!training) throw new TrainingStoreError(404, "No training has this id.");
  if (training.builtin) throw new TrainingStoreError(403, "A predefined training cannot be deleted.");
  if (RUNNING.has(training.state)) throw new TrainingStoreError(409, "This training is running: stop it first.");
  await rm(trainingDir(home, id), { recursive: true, force: true });
}

/**
 * Delete a workflow's trainings, the person's, with the workflow: the number deleted. Refused (409), deleting none,
 * while one of them runs.
 */
export async function deleteTrainingsOf(home, workflowId) {
  const own = (await listTrainings(home)).filter((training) => !training.builtin && training.setup.workflowId === workflowId);
  const running = own.filter((training) => RUNNING.has(training.state));
  if (running.length) throw new TrainingStoreError(409, `${running.length === 1 ? "A training" : `${running.length} trainings`} of this workflow ${running.length === 1 ? "is" : "are"} running: stop ${running.length === 1 ? "it" : "them"} first.`);
  for (const training of own) await rm(trainingDir(home, training.id), { recursive: true, force: true });
  return own.length;
}

/**
 * Add a finished round to rounds.jsonl, whole, as one line. Rounds are numbered from 0, each the next (409 otherwise).
 * A last line a stop cut short is dropped first, so the round starts a line of its own.
 */
export async function appendRound(home, id, round) {
  return serialized(id, async () => {
    const rounds = await readRounds(home, id);
    if (round?.round !== rounds.length) throw new TrainingStoreError(409, `The next round of this training is round ${rounds.length}.`);
    const file = join(trainingDir(home, id), "rounds.jsonl");
    const whole = await readFile(file).then((bytes) => bytes.lastIndexOf(0x0a) + 1, (error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    if (whole !== null) await truncate(file, whole);
    await appendFile(file, `${JSON.stringify(round)}\n`);
  });
}

/** The finished rounds of a training, in order. A last line a stop cut short is no round. */
export async function readRounds(home, id) {
  let text;
  try {
    text = await readFile(join(trainingDir(home, id), "rounds.jsonl"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const lines = text.split("\n");
  lines.pop();
  return lines.filter((line) => line.trim()).map((line) => JSON.parse(line));
}

/**
 * The form of the place: how a run of it goes with the same items (training-place.mjs). It is raised when a run of the
 * same place goes otherwise, so that what was trained and measured on an earlier form neither applies nor is taken:
 * the fingerprint holds it. Form 2: on a board, the team is called again for as long as the board offers it the run's
 * ticket, a call without a verdict included.
 */
export const PLACE_FORM = 2;

/** Every option id an engine has, as `<feature>.<option>`, in its registry's order: what a fingerprint is taken over. */
export function optionKeysOf(registry) {
  return featuresOf(registry).flatMap((feature) => feature.options.map((option) => `${feature.id}.${option.id}`));
}

/**
 * The place of a training as the saved items have it now: the whole workflow the trained agent is in. Its nodes and
 * arrows (`workflow`, its id and name with them, without where they are drawn), the harness of each of its harness nodes once, their swarms in
 * the harnesses' order, every agent of those swarms once in the swarms' order (training-version.mjs `workflowItems`),
 * and the text of each library prompt those agents use (`prompts`, path → text, as harnessDefinition takes it), by
 * path. Null when the trained node or its harness is gone.
 */
export function placeOf({ workflow, nodeId, harnesses, swarms, agents, prompts }) {
  const node = workflow?.nodes?.find((each) => each.id === nodeId && each.kind === "harness");
  if (!node || !harnesses.some((each) => each.id === node.harnessId)) return null;
  const items = workflowItems(workflow, { harnesses, swarms, agents });
  const paths = [...new Set(items.agents.flatMap((agent) => agent.prompts.filter((prompt) => prompt.path !== undefined).map((prompt) => prompt.path)))].sort();
  return {
    workflow: { id: workflow.id, name: workflow.name, startId: workflow.startId, nodes: workflow.nodes.map(({ id, kind, harnessId, label }) => ({ id, kind, ...(kind === "harness" ? { harnessId } : {}), label })), edges: structuredClone(workflow.edges) },
    harnesses: items.harnesses.map(undecorated),
    swarms: items.swarms.map(undecorated),
    agents: items.agents.map(undecorated),
    prompts: new Map(paths.map((path) => [path, prompts.get(path) ?? null])),
  };
}

/** Whether an agent starts with a node of a place: a member, started on launch, of a swarm of the node's harness. */
export function leadsNode(place, workflow, nodeId, agentId) {
  const node = workflow?.nodes?.find((each) => each.id === nodeId && each.kind === "harness");
  const harness = node && place?.harnesses.find((each) => each.id === node.harnessId);
  return Boolean(harness) && harness.swarmIds.some((id) => place.swarms.find((swarm) => swarm.id === id)?.agents.some((member) => member.agentId === agentId && member.startOnLaunch === true));
}

/**
 * The SHA-256 of a place's canonical JSON with the form of the place (`PLACE_FORM`): its workflow's nodes and arrows; each harness's swarms, services, MCP
 * servers, and the values of its options and agent options over `optionKeys` (an option the engine gained since is
 * not in it, one it lost changes it); its swarms; its agents with each model by its key and effort (a provider's id is
 * local to one home); and its prompt texts.
 * @param {{ workflow: object, harnesses: object[], swarms: object[], agents: object[], prompts: Map<string, string | null> }} place
 * @param {string[]} optionKeys
 * @param {{ modelKey?: (model: object) => string, form?: number }} [keys]  the model's key, as model settings use it;
 *   the form of the place, `PLACE_FORM` unless a test says otherwise
 */
export function fingerprintOf(place, optionKeys, { modelKey = defaultModelKey, form = PLACE_FORM } = {}) {
  return createHash("sha256").update(canonical({ form, ...placeValue(place, { harnessKeys: optionKeys, agentKeys: optionKeys, modelKey }) })).digest("hex");
}

/**
 * The SHA-256 of what a model reads and may do in a place, the part of the fingerprint a reference depends on: the
 * workflow's nodes and arrows; each harness's swarms, services and MCP servers; the values of the options the engine
 * sets per agent (`perAgentKeys`), set on a harness for all its agents or on one agent (tool texts, reminders, the
 * sanitizer, aliases, step limits and the rest); its swarms; its agents; and its prompt texts. Not the values of the
 * options the engine sets for a whole harness (how it guards and paces a run), which a change to the engine moves
 * without changing what a model reads. An agent's models count as the model it runs on: the trained agent's are
 * replaced by the run's model, as an agent with none runs on the workflow's model, which a run sets to its own; another
 * agent with models of its own runs on them.
 * @param {{ workflow: object, harnesses: object[], swarms: object[], agents: object[], prompts: Map<string, string | null> }} place
 * @param {string[]} perAgentKeys  the engine's per-agent options, as `<feature>.<option>` (`perAgentKeysOf`)
 * @param {{ agentId: string, modelKey?: (model: object) => string }} keys  the trained agent; the model's key
 */
export function readingPrintOf(place, perAgentKeys, { agentId, modelKey = defaultModelKey }) {
  return createHash("sha256").update(canonical(placeValue(place, { harnessKeys: perAgentKeys, agentKeys: perAgentKeys, modelKey, runModelFor: agentId }))).digest("hex");
}

/** The options of an engine that it sets per agent, as `<feature>.<option>`, from its features (engine.options()). */
export function perAgentKeysOf(features) {
  return features.flatMap((feature) => feature.options.filter((option) => option.perAgent).map((option) => `${feature.id}.${option.id}`));
}

const defaultModelKey = (model) => modelSettingsKey(model.vendor ?? "", model.modelId);

/** A place as the fingerprint and the reading print hash it: each harness's options over `harnessKeys`, its agents' over `agentKeys`. */
function placeValue(place, { harnessKeys, agentKeys, modelKey, runModelFor = null }) {
  const pick = (options, keys) => {
    const kept = {};
    for (const key of keys) {
      const dot = key.indexOf(".");
      const [feature, option] = [key.slice(0, dot), key.slice(dot + 1)];
      if (Object.hasOwn(options?.[feature] ?? {}, option)) kept[key] = options[feature][option];
    }
    return kept;
  };
  return {
    workflow: { startId: place.workflow.startId, nodes: place.workflow.nodes.map(({ id, kind, harnessId = null }) => ({ id, kind, harnessId })), edges: place.workflow.edges },
    harnesses: place.harnesses.map((harness) => ({
      id: harness.id,
      swarmIds: harness.swarmIds,
      services: harness.services ?? {},
      mcpServers: harness.mcpServers ?? [],
      options: pick(harness.options, harnessKeys),
      agentOptions: Object.fromEntries(Object.entries(harness.agentOptions ?? {}).map(([agentId, options]) => [agentId, pick(options, agentKeys)])),
    })),
    swarms: place.swarms.map(undecorated),
    agents: place.agents.map((agent) => ({ ...undecorated(agent), models: agent.id === runModelFor ? [] : (agent.models ?? []).map((model) => ({ key: modelKey(model), effort: model.effort ?? null })) })),
    prompts: Object.fromEntries(place.prompts),
  };
}

/**
 * Whether a started training's place has changed since Train was pressed: its fingerprint over the training's own
 * option keys differs, or the place is gone. `items` are the saved `{workflows, harnesses, swarms, agents, prompts}`.
 */
export function isOutdated(training, items, keys) {
  if (!training.base) return false;
  const workflow = items.workflows.find((each) => each.id === training.setup.workflowId);
  const place = workflow && placeOf({ ...items, workflow, nodeId: training.setup.nodeId });
  return !place || fingerprintOf(place, training.base.optionKeys, keys) !== training.base.fingerprint;
}

/**
 * The SHA-256 of a problem as a training runs it: its title, its text, each file of the folder its work starts from,
 * by path and content, and, for a moment of a board, what happened on the board before the team is called, each
 * `work` entry with its files by path and content, the paths it removes, its message, its recorded hash and the branch it merged in. Two problems with one print
 * are the same problem, whatever set holds them.
 * @param {{ title: string, text: string, folder: string | null, files: string[], before?: object[] }} problem  as readSetFolder gives it
 */
export async function problemPrint(problem) {
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const files = [];
  for (const path of [...(problem.files ?? [])].sort()) files.push([path, digest(await readFile(join(problem.folder, ...path.split("/"))))]);
  const before = [];
  for (const entry of problem.before ?? []) {
    if (entry.type !== "work") {
      before.push(entry);
      continue;
    }
    const written = [];
    for (const path of [...entry.paths].sort()) written.push([path, digest(await readFile(join(entry.folder, ...path.split("/"))))]);
    before.push({ type: "work", actor: entry.actor, ticket: entry.ticket, files: written, removed: [...entry.removed].sort(), message: entry.message, ...(entry.commit ? { commit: entry.commit } : {}), ...(entry.merges ? { merges: entry.merges } : {}) });
  }
  return digest(canonical({ title: problem.title, text: problem.text, files, ...(before.length ? { before } : {}) }));
}

/** The key of the index: a workflow, an agent, and a model's key. */
export const indexKey = (workflowId, agentId, modelKey) => `${workflowId}\n${agentId}\n${modelKey}`;

/**
 * Which training applies to each workflow, agent and model (`indexKey`): of the trainings `finished` with `applied`
 * whose place has not changed (`isOutdated`), the newest by `endedAt`. A training that ended without its gain shown
 * leaves the one before it applying.
 */
export function trainingIndex(trainings, items, keys) {
  const index = new Map();
  for (const training of trainings) {
    if (training.state !== "finished" || training.applied !== true || !training.setup.models.trained) continue;
    if (isOutdated(training, items, keys)) continue;
    const key = indexKey(training.setup.workflowId, training.setup.agentId, training.setup.models.trained.key);
    const known = index.get(key);
    if (!known || String(training.endedAt).localeCompare(String(known.endedAt)) > 0) index.set(key, training);
  }
  return index;
}

/** The predefined trainings: each directory under trainings/littlewhale/ with a training.json that reads, in folder order. */
async function readPredefined(root) {
  const base = join(root, "trainings", "littlewhale");
  const trainings = [];
  for (const name of await folders(base)) {
    const value = await readJsonFile(join(base, name, "training.json"));
    if (!isObject(value) || !UUID.test(value.id) || nameProblem(value.name) || value.state !== "set-up" || setupProblem(value.setup)) continue;
    trainings.push({ ...blank(value.name, value.setup), id: value.id, createdAt: null, builtin: true, folder: ["LittleWhale"] });
  }
  return trainings;
}

/** A person's training from its directory, or null when its training.json does not read or is not of a training's shape. */
async function readOwn(dir) {
  const value = await readJsonFile(join(dir, "training.json"));
  return isObject(value) && UUID.test(value.id) && STATES.includes(value.state) && setupProblem(value.setup) === null ? { ...value, builtin: false } : null;
}

/** A training as a set-up is, before Train: every field of training.json but its id and createdAt. */
function blank(name, setup) {
  return { name, state: "set-up", stopReason: null, closingCause: null, startedAt: null, endedAt: null, setup, startedFrom: null, efforts: null, base: null, copiedFrom: null, taken: null, summary: null, applied: false };
}

const queues = new Map();
/** Run `work` after the work queued before it for the same training. */
function serialized(id, work) {
  const done = (queues.get(id) ?? Promise.resolve()).then(work, work);
  const settled = done.catch(() => {});
  queues.set(id, settled);
  settled.then(() => queues.get(id) === settled && queues.delete(id));
  return done;
}

/** Write JSON whole: to a file beside, then renamed over it. */
async function writeJson(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, file);
}

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError || error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

/** The names of a directory's folders, sorted; none when it does not exist. */
async function folders(dir) {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

/** JSON with every object's keys sorted, so one value always gives one text. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item === undefined ? null : item)).join(",")}]`;
  if (isObject(value)) {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** An item without what a server adds to it when it lists it. */
function undecorated(item) {
  return Object.fromEntries(Object.entries(item).filter(([key]) => !DECORATIONS.has(key)));
}

function nameProblem(name) {
  return isText(name) && name.trim().length <= NAME_LIMIT ? null : `name is a text that is not empty, of at most ${NAME_LIMIT} characters`;
}

function isModel(value) {
  return isObject(value) && isText(value.key) && isText(value.providerId) && isText(value.modelId) && ["providerName", "name", "vendor"].every((key) => typeof value[key] === "string") && (value.effort === null || isText(value.effort));
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}
