// One run of one problem in a training's place: the whole workflow the trained agent is in doing the problem once, as
// a person's run of it would, with one model. The run has a folder of its own: `work/`, a copy of the problem's
// folder, where it works, and, when the problem arrives on a board, `home/`, a scratch board made from the named
// board's definition with `work/` as its directory, prepared as any board's folder is. Its items are the place's as
// given, the trained agent running on the run's model and every agent on the workflow's model with it, and the
// trainings given applied in memory by the one path every run takes (run-nodes.mjs, trained-versions.mjs): to the
// run's nodes and arrows as it is launched, and to each node as it opens. It has a memory scope of its own (its id), so
// no run sees another's swarm memory nor the person's, and waits for a provider that goes away instead of failing:
// one whose host cannot be reached, and one whose host answers that it is not serving now (restarting, loading its
// model, with no model loaded).
// The problem arrives where the workflow starts: as its user's first message, as the first message of the harness it
// starts at, or, on a board, as a ticket the board's rules give the trained team, which the pump's own function turns
// into the message the board would send (board-pump.mjs `launchInputs`). From there it goes through the workflow's
// nodes and arrows by the state a person's run keeps (public/run.js: `sendFromUser`, `harnessAnswer`,
// `inputMessageFor`), until no node works: the answer the workflow gives back is the run's answer. An approval is
// answered as on a board (runs-api.mjs `boardInteractionAnswer`), each refusal counted; a turn that comes back to a
// user ends the run. The person is played by the set-up (`person`): asking the person is a legitimate end of an agent's
// work, and the set-up's answer comes by the same acts and messages a person's does. A question in a run not on a
// board is answered in the run. On a board the run is what the board does with its ticket: each call of the team ends
// as the pump ends one (board-pump.mjs `endActs`: the call recorded, the team's context saved, an attempt counted
// when it gave no verdict); a team that asked its ticket's creator, the person, has its ticket answered and sent back
// by the boards' own act; and the team is called again, with the board's own message (`launchInputs`), for as long as
// the board's queue offers it the run's ticket: after an answer, on the conversation it asked in, and after a call
// without a verdict, as often as the board's `retryLimit` lets it (no limit when it has none). Stop ends it between
// two calls. Its numbers say how many calls the team was given and how the run ended (`teamCalls`). Past the questions the
// set-up answers, or with no answer, the run ends on the question, and its numbers say so (`asked`). When it ends the
// run leaves `output.md` and
// `files/` (training-output.mjs), `trace.jsonl` (every node's events, each with its node), `run.json` (the messages
// between the nodes), `definition.json` (each node's definition), `stats.json` and `failures.json`
// (training-measure.mjs), and removes its engine sessions, its swarm memory and its nodes' folders. A failure of the
// provider (a key refused, a quota spent, a provider that still fails after the retries, a provider that answered it
// was not serving) is not a run of the model: it
// is not counted, and answers the sentence the training stops with. The person's Model option, runs, sessions and
// memory are never read nor written. See web/README.md.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { BREAKER_CODE } from "../engine/features/malformed-call-breaker/rule.mjs";
import { failureKind } from "../engine/features/model-request-retry/rule.mjs";
import { SOURCE_ROOT } from "./builtins.mjs";
import { callPlaces, endActs, gaveVerdict, handedBy, launchInputs, leadSession, mayCommit, readRulesTemplate } from "./board-pump.mjs";
import { boardToolDeclarations, boardTools } from "./board-tools.mjs";
import { workspaces } from "./board-workspaces.mjs";
import { boardsApi } from "./boards-api.mjs";
import { apply, emptyState, pastLimit, roleOf, waitsOf, workFor } from "./public/board.js";
import { modelKey } from "./public/model-key.js";
import { defaultLevel, hasLevels } from "./public/reasoning-effort.js";
import { harnessAnswer, inputMessageFor, interactionResponse, openInteraction, sendFromUser, startState } from "./public/run.js";
import { traceStats } from "./public/trace-stats.js";
import { effortCapabilities } from "./reasoning-effort.mjs";
import { createRunNodes, engineNodeId } from "./run-nodes.mjs";
import { addCosts, boardHarness, boardInteractionAnswer } from "./runs-api.mjs";
import { CONVERSATIONS, readTrace } from "./trace-log.mjs";
import { toolLibrary } from "./trained-versions.mjs";
import { failuresOf, repairsOf } from "./training-measure.mjs";
import { outputRecord } from "./training-output.mjs";
import { indexKey } from "./training-store.mjs";

/**
 * What a training sets of every run's place, which changes nothing a model reads: a provider that goes away (its
 * host cannot be reached, or answers that it is not serving now, as a local model server does while it restarts) is
 * waited for, without limit, instead of failing the run.
 */
export const RUN_SETTINGS = Object.freeze({ "offline-wait": Object.freeze({ offlineWait: null }) });

/** A run's answer when it ended on a question to the person in a node's turn, which no node answered after. */
export const ENDED_ON_QUESTION = "The run ended on a question to the person.";

/**
 * Whether the person, as a training plays them, answers the next question of a run: an answer is set (`setup.answer`
 * not empty), and fewer than `setup.answered` questions of the run were answered. Pure.
 * @param {{ answer: string, answered: number }} person  the set-up's answer and number of questions answered
 * @param {number} answered  the questions of the run answered so far
 */
export const answersNext = (person, answered) => person.answer.trim() !== "" && answered < person.answered;

/**
 * How a run on a board ended, when the board offered its tickets to the team no more or the run was cut: `verdict`,
 * the team's verdict handed the ticket on; `person`, it waits for the person past the questions the set-up answers;
 * `tried`, it was tried past the board's `retryLimit` without a verdict; `waits`, it waits for other tickets (those
 * its calls filed); `stopped`, Stop was pressed and the run ended after its call under way; `error`, the team's call
 * ended in an error.
 */
export const CALL_ENDINGS = ["verdict", "person", "tried", "waits", "stopped", "error"];

/**
 * Why the board offers a run's ticket to its team no more, once its last call ended: the team's verdict, else the
 * ticket tried past the board's `retryLimit`, else it waits (for other tickets). Pure.
 * @param {object} board
 * @param {object} state  the board after the call's end
 * @param {string} ticketId  the ticket the last call worked on
 * @param {boolean} verdict  whether that call gave the team's verdict (board-pump.mjs `gaveVerdict`)
 * @returns {"verdict" | "tried" | "waits"}
 */
export function endingOf(board, state, ticketId, verdict) {
  if (verdict) return "verdict";
  const ticket = state.tickets.find((entry) => entry.id === ticketId);
  return ticket && pastLimit(ticket.attempts, board.settings.retryLimit) ? "tried" : "waits";
}

/** What a run writes in its folder; a run done again starts by removing them. */
const WRITTEN = ["work", "home", "logs", "files", "output.md", "trace.jsonl", "run.json", "definition.json", "stats.json", "failures.json"];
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
 * measure counts them); a key refused, a quota spent, a provider that answered it was not serving (the engine
 * classes it transient, even as an HTTP 400 "No model loaded"), and a provider still failing after the retries and
 * the offline wait are the provider's. A node that answered an error without a turn's end (it could not open) stops the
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

/** The environment git reads a run's worktree with: none of the machine's or the person's configuration. */
const gitEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" });

/** What git prints for `args` in `cwd`, as bytes. */
const gitBytes = (cwd, args) =>
  new Promise((resolve, reject) => {
    execFile("git", ["-c", "core.quotePath=false", ...args], { cwd, env: gitEnv(), encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });

/** The paths git prints, NUL-separated. */
const pathsOf = async (cwd, args) => (await gitBytes(cwd, args)).toString("utf8").split("\0").filter(Boolean);

/** The commit a worktree has checked out. */
const headOf = async (folder) => (await gitBytes(folder, ["rev-parse", "HEAD"])).toString("utf8").trim();

/** The files of `paths` as a commit holds them, path → bytes; a path it does not hold is left out. */
async function filesAt(folder, commit, paths) {
  const files = new Map();
  for (const path of paths) {
    const bytes = await gitBytes(folder, ["cat-file", "blob", `${commit}:${path}`]).catch(() => null);
    if (bytes) files.set(path, bytes);
  }
  return files;
}

/**
 * What a run left in a worktree on its ticket's branch: `before` and `after`, the files its commits changed as they
 * were where the branch was cut (`cutAt`) and as its last commit holds them; and `uncommitted`, what the folder holds
 * beyond that commit (changed, added and not ignored, deleted), as `fileChanges` gives it.
 */
async function branchWork(folder, cutAt) {
  const tip = await headOf(folder);
  const committed = await pathsOf(folder, ["diff", "--no-renames", "--name-only", "-z", cutAt, tip, "--"]);
  const pending = [...new Set([...(await pathsOf(folder, ["diff", "--no-renames", "--name-only", "-z", "HEAD", "--"])), ...(await pathsOf(folder, ["ls-files", "--others", "--exclude-standard", "-z"]))])].filter((path) => path.split("/")[0] !== NOT_WORK.top);
  const onDisk = new Map();
  for (const path of pending) {
    const bytes = await readFile(join(folder, ...path.split("/"))).catch(() => null);
    if (bytes) onDisk.set(path, bytes);
  }
  return { before: await filesAt(folder, cutAt, committed), after: await filesAt(folder, tip, committed), uncommitted: fileChanges(await filesAt(folder, tip, pending), onDisk) };
}

/** A board's column for a set's `arrives.column`: the column with that role, else the one with that id. */
const columnOf = (board, column) => board.columns.find((item) => item.role === column) ?? board.columns.find((item) => item.id === column) ?? null;

/** Whether arrows lead from a workflow's start to a node. */
function reaches(workflow, nodeId) {
  const reached = new Set([workflow.startId]);
  const queue = [workflow.startId];
  while (queue.length) {
    const from = queue.shift();
    for (const edge of workflow.edges) {
      if (edge.from !== from || reached.has(edge.to)) continue;
      reached.add(edge.to);
      queue.push(edge.to);
    }
  }
  return reached.has(nodeId);
}

/**
 * The item of the board's queue (board.js `workFor`) for a problem's ticket, and the team it wakes, or the sentence
 * that says why the problem does not reach the place: no team of the board takes that ticket, or the team that takes
 * it runs another workflow, or no arrow leads from that workflow's start to the place's node.
 */
function reachOf(board, state, ticketId, { workflow, nodeId }) {
  const item = workFor(board, state, []).find((entry) => entry.ticket === ticketId);
  const ticket = state.tickets.find((entry) => entry.id === ticketId);
  const column = board.columns.find((entry) => entry.id === ticket?.column);
  if (!item) return { problem: `No team of ${board.name} takes a ${ticket?.type ?? "ticket"} in ${column?.name ?? "that column"}.` };
  const actor = board.actors.find((entry) => entry.id === item.actor);
  if (actor?.workflowId !== workflow.id) return { problem: `On ${board.name}, ${actor?.name ?? item.actor} takes it, and runs another workflow than ${workflow.name}.` };
  if (!reaches(workflow, nodeId)) return { problem: `${workflow.name} does not reach the node ${nodeId} from its start.` };
  return { item, actor };
}

/**
 * How a problem is put on a board, as the board's own acts: a generator that yields each act and is given its answer
 * (`{ state }` or `{ refusal }`), and returns `{ ticket, state }`, the problem's ticket and the board after, or
 * `{ refusal }`. A problem with nothing above it is created by the person, titled with its title and described by
 * its text, in the set's column. A problem that brings the tickets above its own (`above`, the topmost first) has each
 * put as the board would hold it when the team receives the problem's ticket: the topmost is created by the person in
 * the column where the team that breaks it down takes it; that team takes it, writes its notes, creates the next
 * ticket under it in the column the next one is taken from (the problem's ticket last, in the set's column), and
 * gives its verdict, so that it waits In progress for the tickets under it. The team that breaks a ticket down is the
 * one that takes its type and creates in the column of the ticket under it. Ids follow the order of creation: the
 * topmost is T-1, and each ticket under it the next.
 * @param {object} board  as the boards API reads it
 * @param {{ column: string, type: string }} arrives
 * @param {{ title: string, text: string, above?: { type: string, title: string, text: string, notes: string[] }[] } | null} problem
 */
function* posing(board, arrives, problem) {
  const column = columnOf(board, arrives.column);
  if (!column) return { refusal: `${board.name} has no column ${arrives.column}.` };
  const above = problem?.above ?? [];
  for (const type of [arrives.type, ...above.map((ticket) => ticket.type)]) if (!board.types.includes(type)) return { refusal: `${board.name} has no ticket type ${type}.` };
  const human = board.actors.find((actor) => actor.kind === "human");
  if (!human) return { refusal: `${board.name} has no person to put the problem on it.` };
  const levels = [...above, { type: arrives.type, title: problem?.title ?? "A problem", text: problem?.text ?? "" }];
  // From the problem's ticket up: the column each ticket is put in, and the team that breaks each one above down.
  const columns = [];
  const breakers = [];
  columns[above.length] = column.id;
  for (let index = above.length - 1; index >= 0; index -= 1) {
    const under = board.columns.find((item) => item.id === columns[index + 1]);
    const breaker = board.actors.find((actor) => actor.kind === "team" && actor.creates.includes(roleOf(under.id)) && actor.takes.some((take) => take.type === above[index].type));
    if (!breaker) return { refusal: `No team of ${board.name} takes a ${above[index].type} and creates a ${levels[index + 1].type} in ${under.name} under it.` };
    breakers[index] = breaker.id;
    columns[index] = columnOf(board, breaker.takes.find((take) => take.type === above[index].type).column)?.id;
    if (!columns[index]) return { refusal: `${board.name} has no column where ${breaker.name} takes a ${above[index].type}.` };
  }
  let made = yield { type: "create", actor: human.id, ticketType: levels[0].type, title: levels[0].title, description: levels[0].text, column: columns[0] };
  if (made.refusal) return made;
  let ticket = made.state.tickets.at(-1).id;
  for (const [index, { notes }] of above.entries()) {
    const actor = breakers[index];
    const next = levels[index + 1];
    const acts = [{ type: "take", ticket, actor }, ...notes.map((note) => ({ type: "note", ticket, actor, kind: "note", note }))];
    for (const act of acts) {
      made = yield act;
      if (made.refusal) return made;
    }
    made = yield { type: "create", actor, ticketType: next.type, title: next.title, description: next.text, column: columns[index + 1], parent: ticket };
    if (made.refusal) return made;
    const child = made.state.tickets.at(-1).id;
    made = yield { type: "advance", ticket, actor };
    if (made.refusal) return made;
    ticket = child;
  }
  return { ticket, state: made.state };
}

/** A problem put on a board in memory, by the board's rules alone (`posing`). Pure. */
function poseInMemory(board, arrives, problem) {
  let state = emptyState();
  const steps = posing(board, arrives, problem);
  for (let next = steps.next(); ; ) {
    if (next.done) return next.value;
    const made = apply(board, state, next.value);
    if (made.state) state = made.state;
    next = steps.next(made);
  }
}

/** A problem put on a board through its API (`posing`), each act stored as any act of the board's is. */
async function poseOn(boards, boardId, board, arrives, problem) {
  const steps = posing(board, arrives, problem);
  for (let next = steps.next(); ; ) {
    if (next.done) return next.value;
    next = steps.next(await boards.act(boardId, next.value));
  }
}

/**
 * Why a set whose problems arrive on a board does not reach a place, or null when it does (or arrives as a message):
 * the board is missing, has no such column or type, a problem's tickets above its own cannot be put on it (no team
 * breaks one of them down), no team takes that type in that column, the team that takes it runs another workflow, or
 * no arrow leads from that workflow's start to the node. Pure.
 * @param {{ board: object | null, arrives: object, workflow: object, nodeId: string, problems?: object[] }} input  `board` as the boards
 *   API reads it; `problems` the set's, as readProblemSet gives them (a problem with nothing above it when left out)
 * @returns {string | null}
 */
export function arrivalProblem({ board, arrives, workflow, nodeId, problems = [null] }) {
  if (arrives?.on !== "board") return null;
  if (!board) return `There is no board ${arrives.board}.`;
  for (const problem of problems.length ? problems : [null]) {
    const posed = poseInMemory(board, arrives, problem);
    if (posed.refusal) return posed.refusal;
    const why = reachOf(board, posed.state, posed.ticket, { workflow, nodeId }).problem;
    if (why) return why;
  }
  return null;
}

/** A version with the run's settings laid over the options of each of its harnesses, so it changes none of them. */
function settledVersion(version) {
  if (!version) return version;
  const harnesses = Object.fromEntries(Object.entries(version.harnesses ?? {}).map(([slug, entry]) => [slug, { ...entry, options: settledHarness(entry).options }]));
  return { ...version, harnesses };
}

/** A harness with the run's settings over its options. */
function settledHarness(harness) {
  const options = structuredClone(harness.options ?? {});
  for (const [featureId, values] of Object.entries(RUN_SETTINGS)) options[featureId] = { ...options[featureId], ...values };
  return { ...harness, options };
}

/**
 * What a run of the place opens its nodes on: the run's model, as applyTrainings resolves it, and `context`, the
 * run nodes' context (run-nodes.mjs) for a run in `environment`, on a board or not.
 */
async function placeOpening({ runtime, place, model, reasoning = false, trainings = new Map(), candidate = null }) {
  const { workflow, agentId } = place;
  const served = await runtime();
  const providers = served.providers ?? [];
  const listings = served.listings;
  const listed = ((await listings([model.providerId]))?.[model.providerId] ?? []).find((item) => item.id === model.modelId) ?? null;
  const provider = providers.find((item) => item.id === model.providerId);
  const effort = reasoning && provider ? reasoningEffort(model.effort ?? null, effortCapabilities(provider, model.modelId, listed?.reasoning ?? null)) : (model.effort ?? null);
  const runModel = { providerId: model.providerId, modelId: model.modelId, name: model.name || listed?.name || model.modelId, vendor: model.vendor || listed?.vendor || "", providerName: model.providerName ?? provider?.name ?? "", effort };
  const index = new Map([...trainings].map(([key, entry]) => [key, { ...entry, version: settledVersion(entry.version) }]));
  if (candidate) index.set(indexKey(workflow.id, agentId, modelKey(runModel.vendor, runModel.modelId)), { training: candidate.training, version: settledVersion(candidate.version) });
  const agents = place.agents.map((agent) => (agent.id === agentId ? { ...agent, models: [runModel] } : agent));
  const toolIds = await toolLibrary();
  const context = ({ onBoard, environment }) => ({
    workflows: [workflow],
    harnesses: place.harnesses.map((harness) => (onBoard ? boardHarness(settledHarness(harness)) : settledHarness(harness))),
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
    environments: [environment],
    trainings: index,
  });
  return { runModel, context };
}

/**
 * What each harness node of a run of the place opens on, without running it: the checked definition and the client,
 * made by the path a run takes (`runInPlace`, run-nodes.mjs), with `candidate` laid over the trained agent and the
 * board's tools offered when the problems arrive on a board. A node the engine refuses has `problem`, its sentence,
 * in place of them. The same inputs as `runInPlace`, but the problem, the folder and the person.
 * @returns {Promise<{ nodeId: string, label: string, definition?: object, client?: object, problem?: string }[]>}
 */
export async function placeDefinitions({ engine, runtime, place, model, trainings = new Map(), candidate = null, arrives, board = null }) {
  const opening = await placeOpening({ runtime, place, model, trainings, candidate });
  const onBoard = arrives.on === "board";
  const id = randomUUID();
  const nodes = createRunNodes({
    engine: async () => engine,
    clientTools: onBoard ? { declarations: async () => boardToolDeclarations(board?.types ?? []), answer: async () => ({ text: "", isError: true }) } : null,
    logFolder: async () => tmpdir(),
    context: async () => opening.context({ onBoard, environment: { id, folder: tmpdir() } }),
    onAnswer: async () => {},
  });
  const run = { id, workflowId: place.workflow.id, workflow: place.workflow, environmentId: id, sessions: {}, memoryScope: id, ...(onBoard ? { board: { id: arrives.board } } : {}) };
  const launched = await nodes.workflowOf(run);
  const made = [];
  for (const node of launched.nodes.filter((item) => item.kind === "harness")) {
    try {
      made.push({ nodeId: node.id, label: node.label, ...(await nodes.definitionFor({ ...run, workflow: launched }, node.id)) });
    } catch (error) {
      made.push({ nodeId: node.id, label: node.label, problem: error.message });
    }
  }
  return made;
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

/** What a work folder holds uncommitted for a call that may not commit, or whose folder is not a work folder. */
const NOTHING_UNCOMMITTED = Object.freeze({ files: [], count: 0, halfway: [] });

/**
 * A problem put on a scratch board and turned into the launch the pump makes for the trained team: the board, its
 * directory made ready, the problem's ticket with what stands above it (`posing`), the place its call works in, made
 * by the pump's own code (board-pump.mjs `callPlaces`: the directory for a team that reads it, a worktree on the
 * ticket's own branch for a team that builds, with the commit's author and trailer), the ticket taken in the team's
 * name, and the run's first message with its context. The board's git runs in the run's own home, with no person's
 * identity: the commits of the work are authored as a board authors them where none is set. `uncommitted(run)` is
 * what the board's tools ask before a verdict of advance, as the pump answers it.
 * Throws the sentence of `arrivalProblem` when the problem does not reach the place.
 */
async function boardArrival({ home, work, board, arrives, problem, workflow, nodeId }) {
  const boards = scratchBoards(home, board, work);
  const scratch = await boards.readBoard(board.id);
  if (!scratch) throw new Error(`The board ${board.name} does not read as a board.`);
  const git = workspaces({ home, identity: async () => null });
  const ready = await git.prepare(work, { rules: await readRulesTemplate(RULES), make: true });
  if (ready.refusal) throw new Error(ready.refusal);
  const posed = await poseOn(boards, scratch.id, scratch, arrives, problem);
  if (posed.refusal) throw new Error(posed.refusal);
  const reach = reachOf(scratch, posed.state, posed.ticket, { workflow, nodeId });
  if (reach.problem) throw new Error(reach.problem);
  const places = callPlaces({ workspaces: git, act: (id, action) => boards.act(id, action) });
  const directory = { folder: work, base: ready.base };
  /** Where a call for `item` works, made as the pump makes it, and whether it may commit there. */
  const placeFor = async (state, item) => {
    const where = await places.placeOf(scratch.id, scratch, state, item, directory);
    if (where.error) throw new Error(where.error);
    if (scratch.source?.setup?.trim() && places.inWork(scratch.id, where.place.folder)) {
      const set = await git.setup(where.place.folder, { command: scratch.source.setup.trim() });
      if (set.error) throw new Error(set.error);
    }
    const ticket = state.tickets.find((entry) => entry.id === item.ticket) ?? null;
    return { place: where.place, commits: mayCommit(item, ticket) && places.inWork(scratch.id, where.place.folder) };
  };
  const { item } = reach;
  const at = await placeFor(posed.state, item);
  let state = await boards.readState(scratch.id);
  if (item.kind === "take") {
    const taken = await boards.act(scratch.id, { type: "take", ticket: item.ticket, actor: item.actor });
    if (taken.refusal) throw new Error(taken.refusal);
    state = taken.state;
  }
  const inputs = await launchInputs(scratch, state, item, { place: at.place, records: [], ticket: (id) => boards.readTicket(scratch.id, id), runs: { findRun: async () => null } });
  const before = await ticketsOf(boards, scratch.id);
  const arrival = { boards, board: scratch, human: scratch.actors.find((actor) => actor.kind === "human").id, git, at, placeFor, item, link: inputs.board, message: inputs.message, before, after: () => ticketsOf(boards, scratch.id) };
  arrival.uncommitted = async () => {
    if (!arrival.at.commits) return { ...NOTHING_UNCOMMITTED };
    const found = await git.uncommitted(arrival.at.place.folder);
    return found.error ? { ...NOTHING_UNCOMMITTED } : found;
  };
  return arrival;
}

/** Every event a run's node wrote, its earlier conversations' first, each with the node's id. */
async function nodeEvents(logs, nodeId) {
  const earlier = join(logs, CONVERSATIONS, nodeId);
  const numbers = (await readdir(earlier).catch(() => [])).map((name) => Number(/^(\d+)\.trace\.jsonl$/.exec(name)?.[1])).filter(Number.isInteger).sort((a, b) => a - b);
  const events = [];
  for (const n of numbers) {
    const text = await readFile(join(earlier, `${n}.trace.jsonl`), "utf8");
    for (const line of text.split("\n").filter(Boolean)) {
      try {
        events.push(JSON.parse(line));
      } catch {
        // A line cut short is no event.
      }
    }
  }
  events.push(...(await readTrace(logs, nodeId)));
  return events.map((event) => ({ ...event, node: nodeId }));
}

/**
 * Run one problem once in a place, with one model, and leave its record in `folder` (design 3.1).
 * @param {object} input
 * @param {object} input.engine  the server's engine (engine/docs/api.md)
 * @param {string} input.engineHome  the folder the engine keeps its state in: its swarm memory and its nodes' folders
 * @param {() => Promise<{ providers: object[], listings: (providerIds: string[]) => Promise<Record<string, object[]>>, modelSettings?: object, env?: object, mcpSecrets?: object }>} input.runtime
 *   the server's providers (with keys), their listings, the model settings, the environment and the MCP secrets;
 *   nothing else of it is read
 * @param {{ workflow: object, nodeId: string, agentId: string, harnesses: object[], swarms: object[], agents: object[], prompts: Map<string, string | null> }} input.place
 *   the place's items, as a training's base/ holds them (training-store.mjs `placeOf`, with the saved workflow, the
 *   trained node and the trained agent)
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
 * @param {{ answer: string, answered: number }} input.person  how the person is played: the set-up's answer to a
 *   question, empty when nobody answers, and how many questions of the run it answers (`answersNext`)
 * @param {string} [input.id]  the run's id, its memory scope
 * @param {() => Promise<boolean>} [input.stopping]  whether Stop was pressed: on a board, looked at after each call of
 *   the team that the board would follow with another, which is then not made
 * @param {(call: number) => void} [input.onCall]  told, on a board, the number of each call of the team as it starts
 * @returns {Promise<{ id: string, counted: boolean, stop: string | null, answer: string, output: string | null,
 *   failures: object[], repairs: number, unanswered: { approvals: number, questions: number },
 *   asked: { answered: number, endedOnQuestion: boolean }, teamCalls: { count: number, ended: string } | null, stats: object | null,
 *   trainings: { applied: object[], refused: object[] }, nodes: string[], definitions: Record<string, object>,
 *   definition: object | null }>}
 *   `nodes` the nodes that worked, in the order they first did; `definitions` each one's, by node, and `definition`
 *   the trained node's; `teamCalls`, on a board, how many calls the team was given and how the run ended
 *   (`CALL_ENDINGS`), null for a message; `counted` false with `stop`, the sentence the training stops with, when the provider failed:
 *   nothing of the run is then measured, and `output.md`, `stats.json` and `failures.json` are not written
 */
export async function runInPlace({ engine, engineHome, runtime, place, model, reasoning = false, trainings = new Map(), candidate = null, problem, arrives, board = null, folder, person, id = randomUUID(), stopping = async () => false, onCall = () => {} }) {
  const { workflow, nodeId, agentId } = place;
  await mkdir(folder, { recursive: true });
  for (const name of WRITTEN) await rm(join(folder, name), { recursive: true, force: true });
  const work = join(folder, "work");
  const logs = join(folder, "logs");
  if (problem.folder) await cp(problem.folder, work, { recursive: true });
  await mkdir(work, { recursive: true });
  await mkdir(logs, { recursive: true });
  const real = await realpath(work);

  // The run's model, and its key, as applyTrainings resolves them.
  const opening = await placeOpening({ runtime, place, model, reasoning, trainings, candidate });
  const { runModel } = opening;

  // The problem's input: a message, or a ticket on a scratch board.
  const arrival = arrives.on === "board" ? await boardArrival({ home: join(folder, "home"), work: real, board, arrives, problem, workflow, nodeId }) : null;
  // Where the run works: the directory, or the worktree the board gives a team that builds, where what counts is what
  // its branch holds over where it was cut.
  const workIn = arrival ? await realpath(arrival.at.place.folder) : real;
  const cutAt = arrival?.at.place.worktree ? await headOf(workIn) : null;
  const before = cutAt ? null : await snapshot(real);

  const unanswered = { approvals: 0, questions: 0 };
  /** The questions put to the person: how many the set-up answered, and whether the run ended on one. */
  const asked = { answered: 0, endedOnQuestion: false };
  /** The questions put to the person in the run itself, each with its answer or null, for the output. */
  const questions = [];
  /** On a board: how many calls the team was given, how the run ended, the ticket of its last call, and what that waits for. */
  const teamCalls = { count: 0, ended: null, ticket: null, waits: null };
  const notices = [];
  const opened = { applied: [], refused: [] };
  /** Each node's answers, in the order they came; the nodes that worked, in the order they first did. */
  const answers = [];
  const worked = [];
  /** The run's calls, one each time the workflow is set working: `{ id, sessions, workflow, resume, ticket, actor, arrival, startedAt, endedAt }`. */
  const calls = [];
  const definitions = {};
  let ended = () => {};
  /** Set once the run ended on a question: what its nodes still answer is no part of it. */
  let stopped = false;
  let state = { id, workflowId: workflow.id, workflow, environmentId: id, sessions: {}, memoryScope: id, ...(arrival ? { board: arrival.link } : {}) };
  const nodes = createRunNodes({
    engine: async () => engine,
    clientTools: arrival ? boardTools({ boards: arrival.boards, home: join(folder, "home"), uncommitted: arrival.uncommitted }) : null,
    logFolder: async () => logs,
    context: async () => opening.context({ onBoard: Boolean(arrival), environment: { id, folder: workIn } }),
    // A node's answer goes along the workflow's arrows, as in a person's run; the run ends when no node works.
    onAnswer: async (_runId, answering, answer) => {
      if (stopped) return;
      answers.push({ nodeId: answering, answer });
      const next = harnessAnswer(state, answering, answer.text, new Date().toISOString(), { error: answer.error, stopped: answer.stopped, handover: answer.handover === true });
      if (next.error) return ended();
      state = { ...next.run, sessions: answer.sessionId ? { ...state.sessions, [answering]: answer.sessionId } : state.sessions };
      dispatch();
    },
    onSession: async (_runId, opening, sessionId) => {
      state = { ...state, sessions: { ...state.sessions, [opening]: sessionId } };
    },
    onTrainings: async (_runId, _nodeId, told) => {
      for (const item of told.applied) if (!opened.applied.some((known) => known.trainingId === item.trainingId)) opened.applied.push(item);
      for (const item of told.refused) if (!opened.refused.some((known) => known.trainingId === item.trainingId)) opened.refused.push(item);
    },
    onNotice: async (_runId, _nodeId, notice) => {
      notices.push(notice);
    },
    // Approvals are answered as on a board: a delete in its work folder once, any other refused. A question to the
    // person in a run not on a board is answered as a person answers it, with the set-up's answer (`answersNext`);
    // past the questions it answers, or with none, the run ends on that question. On a board, where nobody answers a
    // run and a team asks on its ticket, a question is closed unanswered. The answer goes out once the engine has
    // finished opening the interaction: one given within its own event is lost.
    onInteraction: async (runId, asking, request) => {
      await new Promise((resolve) => setImmediate(resolve));
      const open = openInteraction({ interactions: [] }, asking, request).run.interactions[0];
      if (!arrival && open.kind === "question") {
        const texts = (open.questions ?? []).map((item) => String(item?.question ?? item?.header ?? "").trim()).filter(Boolean);
        const given = answersNext(person, asked.answered) ? interactionResponse(open, { answers: (open.questions ?? []).map((item) => ({ id: item.id, selected: [], custom: person.answer })) }).response : null;
        if (given) {
          asked.answered += 1;
          questions.push({ asked: texts, answer: person.answer.trim() });
          nodes.answer(runId, asking, String(request.id), given);
          return;
        }
        asked.endedOnQuestion = true;
        questions.push({ asked: texts, answer: null });
        stopped = true;
        await nodes.interrupt(runId);
        return ended();
      }
      const { outcome, response } = boardInteractionAnswer(open, { inWorkFolder: true });
      if (outcome === "rejected") unanswered.approvals += 1;
      else if (outcome === "cancelled") unanswered.questions += 1;
      nodes.answer(runId, asking, String(request.id), response);
    },
  });
  /** Set each node the run waits on to work on its input; with none, the call has ended. */
  function dispatch() {
    if (stopped || state.status !== "running" || !state.waitingOn.length) return ended();
    for (const waiting of state.waitingOn) {
      if (nodes.busy(state.id, waiting)) continue;
      if (!worked.includes(waiting)) worked.push(waiting);
      nodes.send(state, waiting, inputMessageFor(state, waiting));
    }
  }
  /** One call: the workflow set working on the message just sent, until no node works; its nodes closed after. */
  async function runCall(fields) {
    const call = { id: state.id, workflow: launched, resume: state.resume ?? null, startedAt: new Date().toISOString(), ...fields };
    const over = new Promise((resolve) => (ended = resolve));
    dispatch();
    await over;
    for (const node of worked) definitions[node] ??= nodes.definitionOf(call.id, node) ?? undefined;
    await nodes.close(call.id);
    calls.push({ ...call, sessions: { ...state.sessions }, endedAt: new Date().toISOString() });
  }

  // The run is launched as a person's is: its nodes and arrows with the trainings that apply, the problem where it starts.
  const launched = await nodes.workflowOf(state);
  state = { ...state, workflow: launched, status: "running", ...startState(launched), messages: [], queue: [], interactions: [] };
  const start = launched.nodes.find((node) => node.id === launched.startId);
  const at = new Date().toISOString();
  if (arrival || start?.kind === "user") {
    const sent = arrival ? sendFromUser(state, arrival.message.text, at, { context: arrival.message.context }) : sendFromUser(state, problem.text, at);
    if (sent.error) throw new Error(sent.error);
    state = sent.run;
  } else if (start) state = { ...state, messages: [{ from: start.id, to: [start.id], text: problem.text, at }] };

  if (!arrival) await runCall({});
  else {
    // On a board, each call ends as the board ends one (board-pump.mjs `endActs`): the call recorded on its ticket,
    // the team's context saved on what it handed over, and an attempt counted when it gave no verdict, which the
    // rules turn into the ticket going back to be taken again, staying put tried too often (the board's `retryLimit`),
    // or waiting for the tickets the call filed. Then the person's part: a ticket the team sent to its creator, the
    // person, is answered by the set-up and sent back by the boards' own act, past the questions it answers the run
    // ends on the question. Then whatever the board's queue (`workFor`) offers this team of the run's tickets is taken
    // as the pump takes it and called with the board's own message, resumed where the board would resume it
    // (`launchInputs`). The run ends when the board offers its tickets to the team no more, when the team's call
    // ended in an error, or, between two calls, once Stop was pressed.
    // Work the board offers other teams is not run: the training runs one node of the workflow.
    const { boards, board: scratch, human } = arrival;
    /** The run's tickets: the problem's, and each one the person answered. */
    const ours = new Set([arrival.item.ticket]);
    let running = { run: id, ticket: arrival.item.ticket, arrival: arrival.item.arrival, actor: arrival.item.actor, start: arrival.link.start, handed: [] };
    const records = () => calls.map((made) => ({ id: made.id, ticket: made.ticket, actor: made.actor, arrival: made.arrival, startedAt: made.startedAt, endedAt: made.endedAt, active: false }));
    const offered = (now) => workFor(scratch, now, records()).find((entry) => entry.actor === running.actor && ours.has(entry.ticket)) ?? null;
    const unlisten = boards.on((boardId, events) => {
      const ticket = boardId === scratch.id ? handedBy(running, events) : null;
      if (ticket) running.handed.push(ticket);
    });
    try {
      for (;;) {
        const answered = answers.length;
        onCall(calls.length + 1);
        await runCall({ ticket: running.ticket, actor: running.actor, arrival: running.arrival });
        if (stopped) break;
        // A call whose team answered an error is a failure for a while on a board: it counts no attempt, and the board
        // would try it again after a wait, which a run does not.
        const failed = answers.length > answered && answers.at(-1).answer.error === true;
        const call = calls.at(-1);
        let now = await boards.readState(scratch.id);
        const verdict = gaveVerdict(now, running);
        for (const { action } of endActs(now, running, { verdict, session: leadSession(call), start: running.start, attempt: !failed })) {
          const done = await boards.act(scratch.id, action);
          if (done.refusal) throw new Error(done.refusal);
          now = done.state;
        }
        if (failed) {
          teamCalls.ended = "error";
          break;
        }
        const mine = [running.ticket, ...running.handed];
        const toPerson = now.tickets.filter((ticket) => mine.includes(ticket.id) && roleOf(ticket.column) === "feedback" && ticket.assignee === human);
        if (toPerson.length && (toPerson.length > person.answered - asked.answered || !answersNext(person, asked.answered))) {
          asked.endedOnQuestion = true;
          teamCalls.ended = "person";
          break;
        }
        if (!toPerson.length && !offered(now)) {
          teamCalls.ended = endingOf(scratch, now, running.ticket, verdict);
          break;
        }
        if (await stopping()) {
          teamCalls.ended = "stopped";
          break;
        }
        // The person answers after the call ended: the board tells the team what came back since then.
        const answeredAt = new Date(Math.max(Date.now(), Date.parse(call.endedAt) + 1)).toISOString();
        for (const ticket of toPerson) {
          const sent = await boards.act(scratch.id, { type: "reopen", ticket: ticket.id, actor: human, note: person.answer.trim(), at: answeredAt });
          if (sent.refusal) throw new Error(sent.refusal);
          asked.answered += 1;
          ours.add(ticket.id);
        }
        let current = await boards.readState(scratch.id);
        const item = offered(current);
        if (!item) {
          teamCalls.ended = endingOf(scratch, current, running.ticket, verdict);
          break;
        }
        arrival.at = await arrival.placeFor(current, item);
        if (item.kind === "take") {
          const taken = await boards.act(scratch.id, { type: "take", ticket: item.ticket, actor: item.actor });
          if (taken.refusal) throw new Error(taken.refusal);
          current = taken.state;
        }
        const inputs = await launchInputs(scratch, current, item, { place: arrival.at.place, records: records(), ticket: (ticketId) => boards.readTicket(scratch.id, ticketId), runs: { findRun: async (runId) => calls.find((made) => made.id === runId) ?? null } });
        const callId = randomUUID();
        running = { run: callId, ticket: item.ticket, arrival: item.arrival, actor: item.actor, start: inputs.board.start, handed: [] };
        const resume = inputs.session ? { node: inputs.session.node, session: inputs.session.id, fork: inputs.session.fork === true } : null;
        state = { ...state, id: callId, board: inputs.board, resume, sessions: resume ? { [resume.node]: resume.session } : {}, status: "running", ...startState(launched), queue: [], interactions: [] };
        const sent = sendFromUser(state, inputs.message.text, new Date().toISOString(), { context: inputs.message.context });
        if (sent.error) throw new Error(sent.error);
        state = sent.run;
      }
      teamCalls.count = calls.length;
      teamCalls.ticket = running.ticket;
      const last = await boards.readState(scratch.id);
      teamCalls.waits = teamCalls.ended === "waits" ? (waitsOf(scratch, last).find((entry) => entry.ticket === running.ticket)?.text ?? null) : null;
    } finally {
      unlisten();
    }
  }

  // The traces, then what the engine keeps of the run removed: its sessions, its swarm memory, its nodes' folders.
  const byNode = new Map();
  for (const node of worked) byNode.set(node, await nodeEvents(logs, node));
  const events = [...byNode.values()].flat();
  await writeFile(join(folder, "trace.jsonl"), events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  await rm(logs, { recursive: true, force: true });
  const sessions = (await engine.sessions({ folder: workIn })).filter((session) => !session.parent);
  const costs = sessions.map((session) => session.cost?.all ?? session.cost).filter(Boolean);
  for (const session of sessions) await engine.removeSession(session.id);
  for (const swarm of new Set(Object.values(definitions).flatMap((definition) => definition?.swarms ?? []).map((swarm) => swarm.id))) await rm(join(engineHome, "swarm-memory", `${swarm}.json`), { force: true });
  for (const call of calls) for (const node of worked) await rm(join(engineHome, "nodes", engineNodeId(call.id, node)), { recursive: true, force: true });
  if (worked.length) await writeFile(join(folder, "definition.json"), `${JSON.stringify(definitions, null, 2)}\n`);
  const label = (node) => launched.nodes.find((item) => item.id === node)?.label ?? node;
  await writeFile(join(folder, "run.json"), `${JSON.stringify({ nodes: launched.nodes.map((node) => ({ id: node.id, kind: node.kind, label: node.label })), edges: launched.edges, startId: launched.startId, worked: worked.map((node) => ({ id: node, label: label(node) })), messages: (state.messages ?? []).map(({ from, to, text, error }) => ({ from, to, text, ...(error ? { error: true } : {}) })) }, null, 2)}\n`);

  // The run counts unless a node's answer was the provider's failure; its answer is the last a node gave, or, for a
  // run that ended on a question in a node's turn, that it did: a run that asked is a run, ended rightly.
  const onQuestion = asked.endedOnQuestion && !arrival;
  const final = onQuestion ? { text: ENDED_ON_QUESTION, error: false, sessionId: null } : (answers.at(-1)?.answer ?? { text: "No node of the workflow answered.", error: true, sessionId: null });
  let end = answers.length || onQuestion ? { counted: true, stop: null } : runEnd(final, [], runModel.name);
  for (const { nodeId: answering, answer } of answers) {
    const own = runEnd(answer, byNode.get(answering) ?? [], runModel.name);
    if (!own.counted) {
      end = own;
      break;
    }
  }
  const record = arrival ? { count: teamCalls.count, ended: teamCalls.ended } : null;
  const result = { id, ...end, answer: final.text, output: null, failures: [], repairs: 0, unanswered, asked, teamCalls: record, stats: null, trainings: opened, nodes: worked, definitions, definition: definitions[nodeId] ?? null };
  if (!end.counted) return result;

  // What the workflow gave the outside, and the numbers of the run: in the directory, what changed in it; in a
  // worktree, what its branch holds over where it was cut, and apart what the folder holds beyond its last commit.
  const left = cutAt ? await branchWork(workIn, cutAt) : { before, after: await snapshot(real), uncommitted: null };
  const { after } = left;
  const diff = fileChanges(left.before, after);
  for (const change of diff.filter((item) => item.status !== "deleted")) {
    const target = join(folder, "files", ...change.path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, after.get(change.path));
  }
  const output = outputRecord({ answer: final.text, before: arrival?.before ?? null, after: arrival ? await arrival.after() : null, diff, uncommitted: left.uncommitted, questions, calls: arrival ? teamCalls : null });
  const failures = failuresOf(events);
  const repairs = repairsOf(notices.map((notice) => notice.text));
  const stats = { ...traceStats(events), cost: costs.length ? addCosts(costs) : null, repairs, unanswered, asked, teamCalls: record };
  await writeFile(join(folder, "output.md"), output);
  await writeFile(join(folder, "failures.json"), `${JSON.stringify(failures, null, 2)}\n`);
  await writeFile(join(folder, "stats.json"), `${JSON.stringify(stats, null, 2)}\n`);
  return { ...result, output, failures, repairs, stats };
}
