// One run of one problem in a training's place: the place (one agent, in one harness node of one workflow) doing the
// problem once, as it would in the product, with one model. The run has a folder of its own: `work/`, a copy of the
// problem's folder, where it works, and, when the problem arrives on a board, `home/`, a scratch board made from the
// named board's definition with `work/` as its directory, prepared as any board's folder is. Its items are the place's
// as given, the trained agent running on the run's model and every agent on the workflow's model with it, and the
// trainings given applied in memory by the one path every run takes (run-nodes.mjs, trained-versions.mjs). It has a
// memory scope of its own (its id), so no run sees another's swarm memory nor the person's, and waits for a provider
// that goes away instead of failing. The problem arrives as the node's first message, or, on a board, as a ticket the
// board's rules give the trained team, which the pump's own function turns into the message the board would send
// (board-pump.mjs `launchInputs`). Nobody answers it: an approval or a question is answered as on a board
// (runs-api.mjs `boardInteractionAnswer`), and each refusal and cancellation is counted. When the node's turn ends it
// leaves `output.md` and `files/` (training-output.mjs), `trace.jsonl`, `definition.json`, `stats.json` and
// `failures.json` (training-measure.mjs), and removes its engine sessions, its swarm memory and its node's folder. A
// failure of the provider (a key refused, a quota spent, a provider that still fails after the retries) is not a run
// of the model: it is not counted, and answers the sentence the training stops with. The person's Model option, runs,
// sessions and memory are never read nor written. See web/README.md.
import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { BREAKER_CODE } from "../engine/features/malformed-call-breaker/rule.mjs";
import { failureKind } from "../engine/features/model-request-retry/rule.mjs";
import { SOURCE_ROOT } from "./builtins.mjs";
import { launchInputs, readRulesTemplate } from "./board-pump.mjs";
import { boardTools } from "./board-tools.mjs";
import { workspaces } from "./board-workspaces.mjs";
import { boardsApi } from "./boards-api.mjs";
import { apply, emptyState, workFor } from "./public/board.js";
import { modelKey } from "./public/model-key.js";
import { defaultLevel, hasLevels } from "./public/reasoning-effort.js";
import { inputMessageFor, openInteraction, sendFromUser, startState } from "./public/run.js";
import { traceStats } from "./public/trace-stats.js";
import { effortCapabilities } from "./reasoning-effort.mjs";
import { createRunNodes, engineNodeId } from "./run-nodes.mjs";
import { addCosts, boardHarness, boardInteractionAnswer } from "./runs-api.mjs";
import { readTrace, traceFile } from "./trace-log.mjs";
import { toolLibrary } from "./trained-versions.mjs";
import { failuresOf, repairsOf } from "./training-measure.mjs";
import { outputRecord } from "./training-output.mjs";
import { indexKey } from "./training-store.mjs";

/**
 * What a training sets of every run's place, which changes nothing a model reads: a provider that goes away is
 * waited for, without limit, instead of failing the run.
 */
export const RUN_SETTINGS = Object.freeze({ "offline-wait": Object.freeze({ offlineWait: null }) });

/** What a run writes in its folder; a run done again starts by removing them. */
const WRITTEN = ["work", "home", "files", "output.md", "trace.jsonl", "definition.json", "stats.json", "failures.json"];
/** The folders of a work folder that are not the work: git's, and the engine's own at its top. */
const NOT_WORK = { anywhere: ".git", top: ".littlewhale" };
/** Where LittleWhale's rules for a project with none are (as the server gives them to a board). */
const RULES = join(SOURCE_ROOT, "boards", "littlewhale", "rules");

/** The failure kinds of the engine (`failureKind`) that are the run's own: a version can cause them. */
const RUNS_OWN = new Set(["overflow", "bad-request"]);

/**
 * How a run ended: counted as a run of the model, or not, with the sentence the training stops with. A turn that
 * ended in an error is classed by its cause, with the engine's own classes: the malformed-call breaker's end, a
 * context overflow and a request the provider refused as malformed are the run's (a version can cause them, and the
 * measure counts them); a key refused, a quota spent, and a provider still failing after the retries and the
 * offline wait are the provider's. A node that answered an error without a turn's end (it could not open) stops the
 * training with its text. Pure.
 * @param {{ text: string, error: boolean, sessionId: string | null }} answer  the node's answer
 * @param {{ sessionId: string, type: string, data: object }[]} events  the node's trace
 * @param {string} modelName  the run's model, as the sentence names it
 * @returns {{ counted: boolean, stop: string | null }}
 */
export function runEnd(answer, events, modelName) {
  if (!answer.error) return { counted: true, stop: null };
  const ended = events.findLast((event) => event.sessionId === answer.sessionId && event.type === "turn/end" && event.data?.reason?.kind === "error");
  const failure = ended?.data.reason.error;
  if (!failure) return { counted: false, stop: answer.text || "The place could not run." };
  if (failure.code === BREAKER_CODE || RUNS_OWN.has(failureKind(failure))) return { counted: true, stop: null };
  return { counted: false, stop: `The provider of ${modelName} failed: ${String(failure.message || failure.code || "no reason given").trim()}` };
}

/**
 * The effort a model runs at with reasoning turned on where it reasons: the model's own default level where it takes
 * levels, never off; thinking on where it takes only on and off; none where it does not reason, which takes no effort
 * at all (the engine refuses one, off included). Pure.
 * @param {string | null} effort  the effort chosen for the model
 * @param {object | null} caps  what the model supports (reasoning-effort.mjs `effortCapabilities`)
 * @returns {string | null}
 */
export function reasoningEffort(effort, caps) {
  if (!caps?.supportsReasoning) return null;
  if (hasLevels(caps)) return defaultLevel(caps);
  return effort === "none" ? null : (effort ?? null);
}

/** The lines of a text, a last newline ending the last line rather than starting another. */
const linesOf = (text) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));

/** The fewest lines removed and added that turn `a` into `b` (Myers' distance). */
function lineCounts(a, b) {
  const n = a.length;
  const m = b.length;
  const offset = n + m + 1;
  const furthest = new Int32Array(2 * offset + 1);
  for (let d = 0; d <= n + m; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && furthest[offset + k - 1] < furthest[offset + k + 1]) ? furthest[offset + k + 1] : furthest[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      furthest[offset + k] = x;
      if (x >= n && y >= m) return { removed: (d + n - m) / 2, added: (d - n + m) / 2 };
    }
  }
  return { removed: n, added: m };
}

/** Whether a file's bytes are not text: a NUL among them. */
const isBinary = (bytes) => bytes.includes(0);

/**
 * The files a run added, changed and deleted, by their bytes before and after, as training-output.mjs takes them:
 * `{ path, status, added, removed }`, the counts of lines, null for a binary file; in path order. Pure.
 * @param {Map<string, Buffer>} before  path → bytes, the paths relative with `/`
 * @param {Map<string, Buffer>} after
 * @returns {{ path: string, status: "added" | "changed" | "deleted", added: number | null, removed: number | null }[]}
 */
export function fileChanges(before, after) {
  const changes = [];
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const was = before.get(path);
    const is = after.get(path);
    if (was && is && was.equals(is)) continue;
    const status = !was ? "added" : !is ? "deleted" : "changed";
    if ((was && isBinary(was)) || (is && isBinary(is))) {
      changes.push({ path, status, added: null, removed: null });
      continue;
    }
    const counts = lineCounts(linesOf(was?.toString("utf8") ?? ""), linesOf(is?.toString("utf8") ?? ""));
    changes.push({ path, status, ...counts });
  }
  return changes;
}

/** Every file of a work folder, path (relative, with `/`) → bytes, without git's folders and the engine's own. */
async function snapshot(folder) {
  const files = new Map();
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const rel = relative(folder, path).split(sep).join("/");
      if (entry.name === NOT_WORK.anywhere || rel === NOT_WORK.top) continue;
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) files.set(rel, await readFile(path));
    }
  };
  await walk(folder);
  return files;
}

/** A board's column for a set's `arrives.column`: the column with that role, else the one with that id. */
const columnOf = (board, column) => board.columns.find((item) => item.role === column) ?? board.columns.find((item) => item.id === column) ?? null;

/**
 * The item of the board's queue (board.js `workFor`) for a problem's ticket, and the team it wakes, or the sentence
 * that says why the problem does not reach the place: no team of the board takes that ticket, or the team that takes
 * it runs another workflow, or the workflow's start does not send its first message to the place's node.
 */
function reachOf(board, state, ticketId, { workflow, nodeId }) {
  const item = workFor(board, state, []).find((entry) => entry.ticket === ticketId);
  const ticket = state.tickets.find((entry) => entry.id === ticketId);
  const column = board.columns.find((entry) => entry.id === ticket?.column);
  if (!item) return { problem: `No team of ${board.name} takes a ${ticket?.type ?? "ticket"} in ${column?.name ?? "that column"}.` };
  const actor = board.actors.find((entry) => entry.id === item.actor);
  if (actor?.workflowId !== workflow.id) return { problem: `On ${board.name}, ${actor?.name ?? item.actor} takes it, and runs another workflow than ${workflow.name}.` };
  const starts = workflow.edges.some((edge) => edge.from === workflow.startId && edge.to === nodeId && edge.on !== "plan");
  if (!starts) return { problem: `${workflow.name} does not send a board's message to the node ${nodeId} first.` };
  return { item, actor };
}

/**
 * Why a set whose problems arrive on a board does not reach a place, or null when it does (or arrives as a message):
 * the board is missing, has no such column or type, no team takes that type in that column, the team that takes it
 * runs another workflow, or that workflow's start does not reach the node. Pure.
 * @param {{ board: object | null, arrives: object, workflow: object, nodeId: string }} input  `board` as the boards
 *   API reads it
 * @returns {string | null}
 */
export function arrivalProblem({ board, arrives, workflow, nodeId }) {
  if (arrives?.on !== "board") return null;
  if (!board) return `There is no board ${arrives.board}.`;
  const column = columnOf(board, arrives.column);
  if (!column) return `${board.name} has no column ${arrives.column}.`;
  if (!board.types.includes(arrives.type)) return `${board.name} has no ticket type ${arrives.type}.`;
  const human = board.actors.find((actor) => actor.kind === "human");
  const made = apply(board, emptyState(), { type: "create", actor: human?.id, ticketType: arrives.type, title: "A problem", column: column.id });
  if (made.refusal) return made.refusal;
  return reachOf(board, made.state, made.state.tickets.at(-1).id, { workflow, nodeId }).problem ?? null;
}

/** A version with the run's settings laid over its place options where it sets them, so it changes none of them. */
function settledVersion(version) {
  if (!version) return version;
  const place = structuredClone(version.options?.place ?? {});
  for (const [featureId, values] of Object.entries(RUN_SETTINGS)) {
    for (const [optionId, value] of Object.entries(values)) if (place[featureId] && Object.hasOwn(place[featureId], optionId)) place[featureId][optionId] = value;
  }
  return { ...version, options: { ...version.options, place } };
}

/** A harness with the run's settings over its options. */
function settledHarness(harness) {
  const options = structuredClone(harness.options ?? {});
  for (const [featureId, values] of Object.entries(RUN_SETTINGS)) options[featureId] = { ...options[featureId], ...values };
  return { ...harness, options };
}

/**
 * A board's API in a folder of its own, holding one board: the named board's definition, working in `work`.
 * Nothing of the person's boards is read or written.
 */
function scratchBoards(home, board, work) {
  const { builtin: _, ...definition } = board;
  let chain = Promise.resolve();
  const serialize = (job) => {
    const done = chain.then(job);
    chain = done.catch(() => {});
    return done;
  };
  const writeState = async (file, value) => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${JSON.stringify(value)}\n`);
  };
  return boardsApi({ home, readJson: async () => null, json: () => {}, writeState, serialize, readPredefined: async () => [{ ...definition, source: { ...definition.source, folder: work } }] });
}

/** The board's tickets, each read whole (boards-api.mjs `readTicket`), as training-output.mjs takes them. */
async function ticketsOf(boards, id) {
  const state = await boards.readState(id);
  const tickets = [];
  for (const ticket of state.tickets) tickets.push(await boards.readTicket(id, ticket.id));
  return { tickets };
}

/**
 * A problem put on a scratch board and turned into the launch the pump makes for the trained team: the board, its
 * directory made ready, the ticket in its column, taken in the team's name, and the first message with its context.
 * Throws the sentence of `arrivalProblem` when the problem does not reach the place.
 */
async function boardArrival({ home, work, board, arrives, problem, workflow, nodeId }) {
  const boards = scratchBoards(home, board, work);
  const scratch = await boards.readBoard(board.id);
  if (!scratch) throw new Error(`The board ${board.name} does not read as a board.`);
  const ready = await workspaces({ home }).prepare(work, { rules: await readRulesTemplate(RULES), make: true });
  if (ready.refusal) throw new Error(ready.refusal);
  const column = columnOf(scratch, arrives.column);
  const human = scratch.actors.find((actor) => actor.kind === "human");
  if (!column || !human) throw new Error(arrivalProblem({ board: scratch, arrives, workflow, nodeId }) ?? `${scratch.name} has no person to put the problem on it.`);
  const made = await boards.act(scratch.id, { type: "create", actor: human.id, ticketType: arrives.type, title: problem.title, description: problem.text, column: column.id });
  if (made.refusal) throw new Error(made.refusal);
  const ticketId = made.state.tickets.at(-1).id;
  const reach = reachOf(scratch, made.state, ticketId, { workflow, nodeId });
  if (reach.problem) throw new Error(reach.problem);
  const { item } = reach;
  let state = made.state;
  if (item.kind === "take") {
    const taken = await boards.act(scratch.id, { type: "take", ticket: item.ticket, actor: item.actor });
    if (taken.refusal) throw new Error(taken.refusal);
    state = taken.state;
  }
  const inputs = await launchInputs(scratch, state, item, { place: { folder: work, branch: ready.base }, records: [], ticket: (id) => boards.readTicket(scratch.id, id), runs: { findRun: async () => null } });
  const sent = sendFromUser({ status: "running", ...startState(workflow), workflow, messages: [] }, inputs.message.text, new Date().toISOString(), { context: inputs.message.context });
  if (sent.error) throw new Error(sent.error);
  const before = await ticketsOf(boards, scratch.id);
  return { boards, link: inputs.board, text: inputMessageFor(sent.run, nodeId).text, before, after: () => ticketsOf(boards, scratch.id) };
}

/**
 * Run one problem once in a place, with one model, and leave its record in `folder` (design 3.1).
 * @param {object} input
 * @param {object} input.engine  the server's engine (engine/docs/api.md)
 * @param {string} input.engineHome  the folder the engine keeps its state in: its swarm memory and its nodes' folders
 * @param {() => Promise<{ providers: object[], listings: (providerIds: string[]) => Promise<Record<string, object[]>>, modelSettings?: object, env?: object, mcpSecrets?: object }>} input.runtime
 *   the server's providers (with keys), their listings, the model settings, the environment and the MCP secrets;
 *   nothing else of it is read
 * @param {{ workflow: object, nodeId: string, agentId: string, harness: object, swarms: object[], agents: object[], prompts: Map<string, string | null> }} input.place
 *   the place's items, as a training's base/ holds them (training-store.mjs `placeOf`, with the workflow, the node
 *   and the trained agent)
 * @param {{ providerId: string, modelId: string, name?: string, vendor?: string, providerName?: string, effort?: string | null }} input.model
 *   the run's model: the trained agent runs on it, and so does every agent the workflow's model reaches
 * @param {boolean} [input.reasoning]  turn reasoning on where the model reasons (the reference, and version 0)
 * @param {Map<string, object>} [input.trainings]  the trainings that apply (trained-versions.mjs `applyTrainings`)
 * @param {{ training: { id: string, name: string }, version: object } | null} [input.candidate]  a version laid over
 *   the trained agent's own key for the run's model, as a later run with that model applies it; null for the reference
 * @param {{ title: string, text: string, folder: string | null }} input.problem  one problem of a set
 *   (problem-sets.mjs `readProblemSet`)
 * @param {{ on: "message" } | { on: "board", board: string, column: string, type: string }} input.arrives
 * @param {object | null} [input.board]  for a board arrival, the named board as the boards API reads it
 * @param {string} input.folder  the run's folder, `runs/<round>/<problem>/<i>/`
 * @param {string[]} input.repeatIgnore  the sheet's tools meant to repeat (training-measure.mjs `failuresOf`)
 * @param {string} [input.id]  the run's id, its memory scope
 * @returns {Promise<{ id: string, counted: boolean, stop: string | null, answer: string, output: string | null,
 *   failures: object[], repairs: number, unanswered: { approvals: number, questions: number }, stats: object | null,
 *   trainings: { applied: object[], refused: object[] }, definition: object | null }>}
 *   `counted` false with `stop`, the sentence the training stops with, when the provider failed: nothing of the
 *   run is then measured, and `output.md`, `stats.json` and `failures.json` are not written
 */
export async function runInPlace({ engine, engineHome, runtime, place, model, reasoning = false, trainings = new Map(), candidate = null, problem, arrives, board = null, folder, repeatIgnore, id = randomUUID() }) {
  const { workflow, nodeId, agentId } = place;
  await mkdir(folder, { recursive: true });
  for (const name of WRITTEN) await rm(join(folder, name), { recursive: true, force: true });
  const work = join(folder, "work");
  if (problem.folder) await cp(problem.folder, work, { recursive: true });
  await mkdir(work, { recursive: true });
  const real = await realpath(work);

  // The run's model, and its key, as applyTrainings resolves them.
  const served = await runtime();
  const providers = served.providers ?? [];
  const listings = served.listings;
  const listed = ((await listings([model.providerId]))?.[model.providerId] ?? []).find((item) => item.id === model.modelId) ?? null;
  const provider = providers.find((item) => item.id === model.providerId);
  const effort = reasoning && provider ? reasoningEffort(model.effort ?? null, effortCapabilities(provider, model.modelId, listed?.reasoning ?? null)) : (model.effort ?? null);
  const runModel = { providerId: model.providerId, modelId: model.modelId, name: model.name || listed?.name || model.modelId, vendor: model.vendor || listed?.vendor || "", providerName: model.providerName ?? provider?.name ?? "", effort };
  const index = new Map([...trainings].map(([key, entry]) => [key, { ...entry, version: settledVersion(entry.version) }]));
  if (candidate) index.set(indexKey(workflow.id, agentId, modelKey(runModel.vendor, runModel.modelId)), { training: candidate.training, version: settledVersion(candidate.version) });

  // The problem's input: a message, or a ticket on a scratch board.
  const arrival = arrives.on === "board" ? await boardArrival({ home: join(folder, "home"), work: real, board, arrives, problem, workflow, nodeId }) : null;
  const text = arrival ? arrival.text : problem.text;
  const before = await snapshot(real);
  const harness = arrival ? boardHarness(settledHarness(place.harness)) : settledHarness(place.harness);
  const agents = place.agents.map((agent) => (agent.id === agentId ? { ...agent, models: [runModel] } : agent));
  const toolIds = await toolLibrary();

  const unanswered = { approvals: 0, questions: 0 };
  const notices = [];
  let opened = { applied: [], refused: [] };
  let answered;
  const ended = new Promise((resolve) => (answered = resolve));
  const run = { id, workflowId: workflow.id, workflow, environmentId: id, sessions: {}, memoryScope: id, ...(arrival ? { board: arrival.link } : {}) };
  const nodes = createRunNodes({
    engine: async () => engine,
    clientTools: arrival ? boardTools({ boards: arrival.boards, home: join(folder, "home") }) : null,
    logFolder: async () => folder,
    context: async () => ({
      harnesses: [harness],
      swarms: place.swarms,
      agents,
      providers,
      prompts: place.prompts,
      toolIds,
      modelSettings: served.modelSettings ?? {},
      env: served.env ?? {},
      listings,
      mcpSecrets: served.mcpSecrets ?? {},
      workflowOptions: { [workflow.id]: { model: runModel } },
      environments: [{ id, folder: real }],
      trainings: index,
    }),
    onAnswer: async (_runId, _nodeId, answer) => answered(answer),
    onTrainings: async (_runId, _nodeId, told) => {
      opened = told;
    },
    onNotice: async (_runId, _nodeId, notice) => {
      notices.push(notice);
    },
    // Nobody answers a training's run: as on a board, a delete in its work folder once, and nothing else. The answer
    // goes out once the engine has finished opening the interaction: one given within its own event is lost.
    onInteraction: async (runId, asking, request) => {
      await new Promise((resolve) => setImmediate(resolve));
      const asked = openInteraction({ interactions: [] }, asking, request).run.interactions[0];
      const { outcome, response } = boardInteractionAnswer(asked, { inWorkFolder: true });
      if (outcome === "rejected") unanswered.approvals += 1;
      else if (outcome === "cancelled") unanswered.questions += 1;
      nodes.answer(runId, asking, String(request.id), response);
    },
  });
  nodes.send(run, nodeId, { text });
  const answer = await ended;
  const definition = nodes.definitionOf(id, nodeId);
  await nodes.close(id);

  // The trace, then what the engine keeps of the run removed: its sessions, its swarm memory, its node's folder.
  const events = await readTrace(folder, nodeId);
  await rename(traceFile(folder, nodeId), join(folder, "trace.jsonl")).catch((error) => (error.code === "ENOENT" ? writeFile(join(folder, "trace.jsonl"), "") : Promise.reject(error)));
  const sessions = (await engine.sessions({ folder: real })).filter((session) => !session.parent);
  const costs = sessions.map((session) => session.cost?.all ?? session.cost).filter(Boolean);
  for (const session of sessions) await engine.removeSession(session.id);
  for (const swarm of definition?.swarms ?? []) await rm(join(engineHome, "swarm-memory", `${swarm.id}.json`), { force: true });
  await rm(join(engineHome, "nodes", engineNodeId(id, nodeId)), { recursive: true, force: true });
  if (definition) await writeFile(join(folder, "definition.json"), `${JSON.stringify(definition, null, 2)}\n`);

  const end = runEnd(answer, events, runModel.name);
  const result = { id, ...end, answer: answer.text, output: null, failures: [], repairs: 0, unanswered, stats: null, trainings: opened, definition };
  if (!end.counted) return result;

  // What the place gave the outside, and the numbers of the run.
  const after = await snapshot(real);
  const diff = fileChanges(before, after);
  for (const change of diff.filter((item) => item.status !== "deleted")) {
    const target = join(folder, "files", ...change.path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, after.get(change.path));
  }
  const output = outputRecord({ answer: answer.text, before: arrival?.before ?? null, after: arrival ? await arrival.after() : null, diff });
  const failures = failuresOf(events, { repeatIgnore });
  const repairs = repairsOf(notices.map((notice) => notice.text));
  const stats = { ...traceStats(events), cost: costs.length ? addCosts(costs) : null, repairs, unanswered };
  await writeFile(join(folder, "output.md"), output);
  await writeFile(join(folder, "failures.json"), `${JSON.stringify(failures, null, 2)}\n`);
  await writeFile(join(folder, "stats.json"), `${JSON.stringify(stats, null, 2)}\n`);
  return { ...result, output, failures, repairs, stats };
}
