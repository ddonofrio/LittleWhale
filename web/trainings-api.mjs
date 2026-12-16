// The routes of Agent training (design 5.5): a training's set-up made, saved, copied, started, stopped, continued and
// deleted; what a training shows while it runs and once it has ended; the problem sets. A training is kept by the
// store (training-store.mjs) and run by the trainer (trainer.mjs), which this module only calls. Every training is
// given as an "entry": its training.json with what a view shows of it beside (`trainingEntries`).
//
//   GET    /api/trainings[?workflow=<id>]              {trainings: [entry]}: the person's newest first, then the predefined
//   GET    /api/trainings/<id>                         the entry, with `matters` per problem and `versions` (numbers)
//   POST   /api/trainings                              {name?, setup} or {from, name?}: 201 {id}; 400 the first problem
//   PUT    /api/trainings/<id>                         {setup, name?}: {ok}; 409 once started; 403 for a predefined one
//   DELETE /api/trainings/<id>                         {ok}; 409 while it runs; 403 for a predefined one
//   POST   /api/trainings/taken                        {setup, again?}: {taken}: by problem, the reference Train would take
//                                                      from the library or why it would measure it, and what it would
//                                                      take from earlier trainings
//   POST   /api/trainings/<id>/start                   {models?, again?}: {id} of the training that started (a new one of
//                                                      the person's for a predefined set-up); 409 {error, missing} when
//                                                      not ready; again: true takes nothing, and measures every reference
//   POST   /api/trainings/<id>/stop                    {ok}: it stops after the run under way
//   POST   /api/trainings/<id>/continue                {ok}: a stopped training goes on from its first unfinished step
//   GET    /api/trainings/<id>/status?signature=<s>    {signature, state, now, summary, rounds}, or {unchanged: true,
//                                                      signature} when nothing changed (the trainer's `status`)
//   GET    /api/trainings/<id>/rounds/<n>              a finished round's line, with each problem's runs
//   GET    /api/trainings/<id>/versions/<n>            {files, diff}: the version's files and its diff from version 0
//   GET    /api/trainings/<id>/runs/<r>/<problem>/<i>/trace   {events}
//   GET    /api/problem-sets                           {sets}
//   GET    /api/problem-sets/<slug>                    the set, with each problem's text and files
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { SOURCE_ROOT } from "./builtins.mjs";
import { listProblemSets, readProblemSet } from "./problem-sets.mjs";
import { lineOf } from "./public/training-display.js";
import { modelKey } from "./public/model-key.js";
import { arrivalProblem } from "./training-place.mjs";
import {
  ROLES,
  TrainingStoreError,
  createTraining,
  deleteTraining,
  indexKey,
  isOutdated,
  leadsNode,
  listTrainings,
  placeOf,
  readRounds,
  readTraining,
  saveSetup,
  setupProblem,
  trainingDir,
  trainingIndex,
} from "./training-store.mjs";
import { diffVersions, readVersion } from "./training-version.mjs";

const ID = "([a-f0-9-]{36})";
const NUMBER = "(0|[1-9][0-9]{0,5})";
const LIST_ROUTE = /^\/api\/trainings$/;
const TAKEN_ROUTE = /^\/api\/trainings\/taken$/;
const TRAINING_ROUTE = new RegExp(`^/api/trainings/${ID}$`);
const ACTION_ROUTE = new RegExp(`^/api/trainings/${ID}/(start|stop|continue|status)$`);
const ROUND_ROUTE = new RegExp(`^/api/trainings/${ID}/rounds/${NUMBER}$`);
const VERSION_ROUTE = new RegExp(`^/api/trainings/${ID}/versions/${NUMBER}$`);
const TRACE_ROUTE = new RegExp(`^/api/trainings/${ID}/runs/${NUMBER}/([^/]+)/${NUMBER}/trace$`);
const SET_ROUTE = /^\/api\/problem-sets\/([^/]+)$/;
const FOLDER_NAME = /^(?!\.{1,2}$)[^/\\]+$/;
/** The name of a set-up made without one. */
export const NEW_NAME = "New training";
/** The longest body a training's route takes: a set-up with its four models. */
const BODY_LIMIT = 64 * 1024;

/** A model's key as a training matches it (public/model-key.js). */
const keys = { modelKey: (model) => modelKey(model.vendor ?? "", model.modelId) };

/**
 * Every training as the routes give it: its training.json, `builtin` and `folder`, and beside them `workflowId`,
 * `nodeId`, `agentId`, `model` (the trained one), `models`, `rounds` (the newest finished round, or null), `marks`,
 * `agentName`, `workflowName`, `outdated` (its place changed since Train), `inUse` (it is the training that applies to
 * its workflow, agent and model now) and `line` (training-display.js `lineOf`).
 * @param {string} home
 * @param {{ workflows: object[], harnesses: object[], swarms: object[], agents: object[], prompts: Map<string, string | null> }} items
 *   the saved items, as the server lists them
 * @param {string} [root]  where the predefined trainings are
 */
export async function trainingEntries(home, items, root = SOURCE_ROOT) {
  const trainings = await listTrainings(home, root);
  const index = trainingIndex(trainings, items, keys);
  return trainings.map((training) => {
    const { setup } = training;
    const inUse = Boolean(setup.models.trained) && index.get(indexKey(setup.workflowId, setup.agentId, setup.models.trained.key))?.id === training.id;
    const entry = {
      ...training,
      workflowId: setup.workflowId,
      nodeId: setup.nodeId,
      agentId: setup.agentId,
      model: setup.models.trained,
      models: setup.models,
      rounds: Number.isInteger(training.summary?.round) ? training.summary.round : null,
      marks: training.summary?.marks ?? null,
      agentName: items.agents.find((agent) => agent.id === setup.agentId)?.name ?? null,
      workflowName: items.workflows.find((workflow) => workflow.id === setup.workflowId)?.name ?? null,
      outdated: isOutdated(training, items, keys),
      inUse,
    };
    return { ...entry, line: lineOf(entry) };
  });
}

/**
 * The keys of the models a workflow's trainings in use were made for, each once: what `trainedFor` says.
 * @param {object[]} entries  `trainingEntries`
 * @param {string} workflowId
 */
export function trainedFor(entries, workflowId) {
  return [...new Set(entries.filter((entry) => entry.workflowId === workflowId && entry.inUse).map((entry) => entry.model.key))];
}

/**
 * What a set-up lacks before Train, as the sentences of the training window's button, in its order (design 5.2):
 * empty when it is ready.
 * @param {object} setup
 * The reference model is asked for only when `reference` is true: Train would measure some problem's reference.
 * @param {{ items: object, readSet: (slug: string) => Promise<object | null>, readBoard: (id: string) => Promise<object | null>,
 *   providerStatus: (ids: string[]) => Promise<Record<string, { online: boolean | null, name: string | null }>>, reference?: boolean }} context
 */
export async function missingOf(setup, { items, readSet, readBoard, providerStatus, reference = true }) {
  const missing = [];
  const workflow = setup.workflowId ? items.workflows.find((each) => each.id === setup.workflowId) : null;
  if (!workflow) missing.push("Choose a workflow");
  const place = workflow && setup.nodeId ? placeOf({ ...items, workflow, nodeId: setup.nodeId }) : null;
  const leads = leadsNode(place, workflow, setup.nodeId, setup.agentId);
  if (!leads) missing.push("Choose the agent to train");
  const labels = { trained: "Choose the model to train", reference: "Choose the reference model", judge: "Choose the judge model", adjuster: "Choose the adjuster model" };
  for (const role of ROLES) if (!setup.models[role] && (role !== "reference" || reference)) missing.push(labels[role]);
  const set = setup.problemSet ? await readSet(setup.problemSet) : null;
  if (!set) missing.push("Choose a problem set");
  else if (set.problem) missing.push(`Repair the problem set: ${set.problem}`);
  else {
    if (!set.problems.some((problem) => (setup.sides[problem.dir] ?? problem.side) === "train")) missing.push("Choose a problem to train on");
    if (workflow && leads) {
      const board = set.arrives.on === "board" ? await readBoard(set.arrives.board) : null;
      const why = await arrivalProblem({ board, arrives: set.arrives, workflow, nodeId: setup.nodeId, problems: set.problems });
      if (why) missing.push(`This set does not reach this agent: ${why}`);
    }
  }
  const chosen = ROLES.map((role) => setup.models[role]).filter(Boolean);
  const providers = [...new Set(chosen.map((model) => model.providerId))];
  const status = providers.length ? await providerStatus(providers) : {};
  for (const id of providers) {
    if (status[id]?.online !== false) continue;
    const named = status[id]?.name || chosen.find((model) => model.providerId === id).providerName || "the provider";
    missing.push(`Start ${named}`);
  }
  return missing;
}

/**
 * The handler of the routes above. Answers whether it took the request.
 * @param {object} options
 * @param {string} options.home
 * @param {string} [options.root]  where the predefined trainings and problem sets are
 * @param {(req: object, limit?: number) => Promise<unknown>} options.readJson
 * @param {(res: object, status: number, value: unknown) => void} options.json
 * @param {() => object} options.trainer  the trainer (trainer.mjs `createTrainer`): its `start`, `stop`, `continue`
 *   and `status`, whose refusals (`TrainingStoreError`) these routes answer
 * @param {() => Promise<object>} options.readItems  the saved `{workflows, harnesses, swarms, agents, prompts}`
 * @param {(id: string) => Promise<object | null>} options.readBoard  a board as the boards API reads it
 * @param {(ids: string[]) => Promise<Record<string, { online: boolean | null, name: string | null }>>} options.providerStatus
 *   whether each provider answers: `online` false when it does not, null when it cannot be told
 */
export function trainingsApi({ home, root = SOURCE_ROOT, readJson, json, trainer, readItems, readBoard, providerStatus }) {
  const readSet = (slug) => readProblemSet(home, slug, root);
  const entries = async () => trainingEntries(home, await readItems(), root);
  const refuse = (res, error) => {
    if (!(error instanceof TrainingStoreError || Number.isInteger(error?.status))) throw error;
    json(res, error.status, { error: error.message });
  };
  const notFound = (res, what = "No training has this id.") => json(res, 404, { error: what });

  async function handle(req, res, path) {
    if (path === "/api/problem-sets" && req.method === "GET") {
      json(res, 200, { sets: await listProblemSets(home, root) });
      return true;
    }
    const setRoute = SET_ROUTE.exec(path);
    if (setRoute && req.method === "GET") {
      const set = FOLDER_NAME.test(setRoute[1]) ? await readSet(setRoute[1]) : null;
      if (set) json(res, 200, set);
      else notFound(res, "No problem set has this name.");
      return true;
    }
    if (!path.startsWith("/api/trainings")) return false;
    try {
      return await route(req, res, path);
    } catch (error) {
      refuse(res, error);
      return true;
    }
  }

  async function route(req, res, path) {
    if (LIST_ROUTE.test(path) && req.method === "GET") {
      const workflow = new URL(req.url ?? "/", "http://x").searchParams.get("workflow");
      const all = await entries();
      json(res, 200, { trainings: workflow ? all.filter((entry) => entry.workflowId === workflow) : all });
      return true;
    }
    if (LIST_ROUTE.test(path) && req.method === "POST") {
      const body = await readJson(req, BODY_LIMIT);
      if (!isObject(body)) {
        json(res, 400, { error: 'Expected {"setup": {...}} or {"from": "<training id>"}.' });
        return true;
      }
      let name = body.name;
      let setup = body.setup;
      if (body.from !== undefined) {
        const original = await readTraining(home, body.from, root);
        if (!original) return notFound(res), true;
        name ??= original.name;
        setup = original.setup;
      }
      const made = await createTraining(home, { name: name ?? NEW_NAME, setup });
      json(res, 201, { id: made.id });
      return true;
    }
    if (TAKEN_ROUTE.test(path) && req.method === "POST") {
      const body = await readJson(req, BODY_LIMIT);
      const problem = !isObject(body) ? 'Expected {"setup": {...}}.' : (setupProblem(body.setup) ?? (body.again === undefined || typeof body.again === "boolean" ? null : "again is true or false."));
      if (problem) {
        json(res, 400, { error: problem });
        return true;
      }
      json(res, 200, { taken: await trainer().takes(body.setup, { again: body.again === true }) });
      return true;
    }
    const one = TRAINING_ROUTE.exec(path);
    if (one && req.method === "GET") {
      const entry = (await entries()).find((each) => each.id === one[1]);
      if (!entry) return notFound(res), true;
      json(res, 200, { ...entry, ...(await sheetParts(entry)) });
      return true;
    }
    if (one && req.method === "PUT") {
      const body = await readJson(req, BODY_LIMIT);
      if (!isObject(body)) {
        json(res, 400, { error: 'Expected {"setup": {...}}.' });
        return true;
      }
      await saveSetup(home, one[1], { name: body.name, setup: body.setup });
      json(res, 200, { ok: true });
      return true;
    }
    if (one && req.method === "DELETE") {
      await deleteTraining(home, one[1]);
      json(res, 200, { ok: true });
      return true;
    }
    const action = ACTION_ROUTE.exec(path);
    if (action && action[2] === "status" && req.method === "GET") {
      const seen = new URL(req.url ?? "/", "http://x").searchParams.get("signature");
      const status = await trainer().status(action[1], seen ?? undefined);
      json(res, 200, status.unchanged ? { unchanged: true, signature: seen } : status);
      return true;
    }
    if (action && req.method === "POST") {
      if (action[2] === "start") return start(req, res, action[1]);
      json(res, 200, await (action[2] === "stop" ? trainer().stop(action[1]) : trainer().continue(action[1])));
      return true;
    }
    const round = ROUND_ROUTE.exec(path);
    if (round && req.method === "GET") {
      const training = await readTraining(home, round[1], root);
      const line = training && !training.builtin ? (await readRounds(home, training.id))[Number(round[2])] : null;
      if (!line) return notFound(res, "This round has not ended."), true;
      json(res, 200, { ...line, problems: await roundProblems(training, line) });
      return true;
    }
    const version = VERSION_ROUTE.exec(path);
    if (version && req.method === "GET") {
      const training = await readTraining(home, version[1], root);
      const answer = training && !training.builtin ? await versionOf(training.id, Number(version[2])) : null;
      if (!answer) return notFound(res, "This training has no such version."), true;
      json(res, 200, answer);
      return true;
    }
    const trace = TRACE_ROUTE.exec(path);
    if (trace && req.method === "GET") {
      const [, id, roundNumber, problem, run] = trace;
      const training = await readTraining(home, id, root);
      const text = training && !training.builtin && FOLDER_NAME.test(problem) ? await readText(join(trainingDir(home, id), "runs", roundNumber, problem, run, "trace.jsonl")) : null;
      if (text === null) return notFound(res, "This run has no trace."), true;
      json(res, 200, { events: jsonLines(text) });
      return true;
    }
    json(res, 404, { error: "Not found" });
    return true;
  }

  /** Press Train: what is missing, else the trainer starts it, a predefined set-up first made the person's own. */
  async function start(req, res, id) {
    const body = (await readJson(req, BODY_LIMIT)) ?? {};
    const training = await readTraining(home, id, root);
    if (!training) return notFound(res), true;
    if (!isObject(body) || !(body.models === undefined || (isObject(body.models) && Object.keys(body.models).every((role) => ROLES.includes(role))))) {
      json(res, 400, { error: `models is an object of some of ${ROLES.join(", ")}, each a model or null.` });
      return true;
    }
    if (!(body.again === undefined || typeof body.again === "boolean")) {
      json(res, 400, { error: "again is true or false." });
      return true;
    }
    if (training.state !== "set-up") {
      json(res, 409, { error: "This training has started: its set-up is frozen on its sheet." });
      return true;
    }
    const setup = { ...training.setup, models: { ...training.setup.models, ...(body.models ?? {}) } };
    const problem = setupProblem(setup);
    if (problem) {
      json(res, 400, { error: problem });
      return true;
    }
    if (!training.builtin && body.models) await saveSetup(home, id, { setup });
    const taken = await trainer().takes(setup, { again: body.again === true });
    const reference = !Object.keys(taken).length || Object.values(taken).some((part) => !part.reference);
    const missing = await missingOf(setup, { items: await readItems(), readSet, readBoard, providerStatus, reference });
    if (missing.length) {
      json(res, 409, { error: missing[0], missing });
      return true;
    }
    try {
      json(res, 200, { id: (await trainer().start(id, { ...(training.builtin ? { models: setup.models } : {}), again: body.again === true })).id });
    } catch (error) {
      if (!Array.isArray(error?.missing)) throw error;
      json(res, error.status ?? 409, { error: error.message, missing: error.missing });
    }
    return true;
  }

  /** What the sheet shows beyond the entry: the reference's matters per problem, and the numbers of the versions. */
  async function sheetParts(training) {
    if (training.builtin) return { matters: {}, versions: [] };
    const dir = trainingDir(home, training.id);
    const matters = {};
    for (const problem of await folders(join(dir, "reference"))) {
      const text = await readText(join(dir, "reference", problem, "matters.json"));
      const value = text === null ? null : parse(text);
      if (value !== null) matters[problem] = value;
    }
    const versions = (await folders(join(dir, "versions"))).filter((name) => /^(0|[1-9][0-9]*)$/.test(name)).map(Number).sort((a, b) => a - b);
    return { matters, versions };
  }

  /** A round's problems in the frozen set's order, each with its runs as their folders hold them. */
  async function roundProblems(training, line) {
    const dir = join(trainingDir(home, training.id), "runs", String(line.round));
    const present = await folders(dir);
    const frozen = parse((await readText(join(trainingDir(home, training.id), "problems", "set.json"))) ?? "null");
    const order = Array.isArray(frozen?.problems) ? frozen.problems.map((problem) => problem?.dir) : [];
    const problems = [...order.filter((name) => present.includes(name)), ...present.filter((name) => !order.includes(name))];
    return Promise.all(
      problems.map(async (problem) => {
        const side = training.setup.sides[problem] ?? frozen?.problems?.find((each) => each?.dir === problem)?.side ?? null;
        const marks = line.marks?.[side]?.problems?.[problem];
        const runs = (await folders(join(dir, problem))).filter((name) => /^[0-9]+$/.test(name)).sort((a, b) => Number(a) - Number(b));
        return {
          problem,
          side,
          runs: await Promise.all(
            runs.map(async (run, i) => {
              const folder = join(dir, problem, run);
              const failures = parse((await readText(join(folder, "failures.json"))) ?? "null");
              return {
                run: Number(run),
                nearness: marks?.runs?.[i] ?? null,
                failures: Array.isArray(failures) ? failures : [],
                judgements: parse((await readText(join(folder, "judgements.json"))) ?? "null"),
                output: await readText(join(folder, "output.md")),
              };
            }),
          ),
        };
      }),
    );
  }

  /** A version's files as written, without its README, and its diff from version 0; null when there is no such version. */
  async function versionOf(id, number) {
    const folder = (n) => join(trainingDir(home, id), "versions", String(n));
    const names = await filesUnder(folder(number));
    if (names === null) return null;
    const files = {};
    for (const name of names.filter((each) => each !== "README.md")) files[name] = await readFile(join(folder(number), name), "utf8");
    let diff = "";
    if (number !== 0) {
      const [first, this_] = await Promise.all([readVersion(folder(0)).catch(() => null), readVersion(folder(number))]);
      diff = first && !first.problems.length && !this_.problems.length ? diffVersions(first.version, this_.version) : null;
    }
    return { files, diff };
  }

  return handle;
}

/** The names of a directory's folders; none when it does not exist. */
async function folders(dir) {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
}

/** The files under a directory as sorted paths with `/`; null when it does not exist. */
async function filesUnder(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true, recursive: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).split("\\").join("/"))
      .sort();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

async function readText(file) {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "EISDIR") return null;
    throw error;
  }
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The JSON lines of a text, a line that does not parse left out. */
function jsonLines(text) {
  return text.split("\n").filter((line) => line.trim()).flatMap((line) => {
    const value = parse(line);
    return value === null ? [] : [value];
  });
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
