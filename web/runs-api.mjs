// Runs of workflows, their log groups, and their environments, kept in runs.json, log-groups.json, and
// environments.json in the LittleWhale home folder. web/public/run.js holds the rules of a run.
// What a run puts out goes in its log group's folder, <home>/logs/<log group>/<run id>/: run.json (the run as it is
// now, its chat included), events.jsonl (what happened to it, one line each), <node>.trace.jsonl (the session
// events of each harness node's agents in its current conversation), and conversations/<node>/<n>.trace.jsonl (those
// of the node's earlier conversations, set aside when an arrow started a new one). Logs will grow; for now they hold
// what the run's views need.
// The harnesses of a run work on the engine through run-nodes.mjs: whenever a run is running and waits on harnesses
// that are not working yet, they are sent what they have to work on. A run holds the approvals and questions its
// harnesses ask, open until answered, and the notes and notices the engine gives about them, as messages.
//   GET    /api/runs                       {runs: [...]}, newest first, each with `activity`: what its working
//                                          harnesses are doing
//   POST   /api/runs                       launch one from {workflowId, name, logGroup, environment}; logGroup is
//                                          {id} of a saved one or {name} of a new one; environment is {id} or
//                                          {name, folder}, with the folder <home>/environments/<name> by default;
//                                          an optional model is kept as the workflow's option once the run is
//                                          created, and a workflow none of whose agents that start on launch has a
//                                          model, with none kept or given, is refused with 409
//                                          {error, needsModel: true, agents: [names]}. A board's launch also gives
//                                          `board` (the link, run.js `boardLink`), `message` {text, context}: the
//                                          run's first user message, in the same change, and `session` {node, id,
//                                          fork}: the harness node opens on that saved session, a branch of it with
//                                          `fork`. While one of the user's runs of a workflow is in progress, another
//                                          is refused with 409; a run with a link is not bound by that
//   GET    /api/runs/<id>                  one run, also one a board launched that has ended (kept with its board)
//   POST   /api/runs/<id>/pause|resume|restart|stop
//   POST   /api/runs/<id>/messages        the user whose turn it is writes {text, images?, files?}; while harnesses
//                                          work, it is queued. images: [{data (base64), mimeType, name}]; files:
//                                          [{name, text}]
//   GET    /api/runs/<id>/attachment?id=<a> one attachment of a message, as is
//   POST   /api/runs/<id>/nodes/<n>/command {name, params}: a command a feature offers on the harness node
//                                          (permission-mode, plan-mode, goal, compact, working-directory,
//                                          file-changes, file-diff, file-revert, cost, commands), opening the node
//   POST   /api/runs/<id>/nodes/<n>/import  {transcript}: continue the harness node from another tool's transcript
//   GET    /api/schedules                  {schedules}: the engine's scheduled tasks, each with its run and harness
//   DELETE /api/schedules/<id>             cancel one
//   POST   /api/runs/<id>/interrupt       stop what the harnesses are doing; the turn goes to the user
//   POST   /api/runs/<id>/queue/<q>/steer send a queued message to the working harnesses now
//   GET    /api/runs/<id>/interactions    {interactions}: the approvals and questions that wait for an answer
//   POST   /api/runs/<id>/interactions/<x> answer one: {choice: "once"|"always"|"reject", feedback?} for an
//                                          approval, {answers: [{id, selected, custom?}]} or {cancelled: true}
//                                          for questions
//   DELETE /api/runs/<id>/queue/<q>       drop a queued message
//   PATCH  /api/runs/<id>                 change its {name, logGroup, environment}, as in a launch, even while it runs
//   GET    /api/runs/<id>/trace?node=<n>  {events}: what the harness node's agents did, event by event
//   GET    /api/runs/<id>/insight         {stats, context, nodes: {<node>: {stats, context, agents}}}: the
//                                          statistics of the run's model calls and what fills its agents' context
//                                          windows, of each harness node's, and of each of its agents, the
//                                          node's own and its subagents, each agent with its parent and state
//   GET    /api/runs/<id>/plan?seen=<n>:<plan>:<changes>:<records>  {nodes: {<node>: {id, changes, agents, seen, records}}}:
//                                          the plan tree of each harness node whose agents have a Smart Planner, and
//                                          the records of what the planners did (run-plan.mjs); of a plan the page has
//                                          seen (`seen`, once per node), the agents changed and the records since
//   GET    /api/runs/<id>/live            {nodes: {<node>: {<session>: {reasoning, text, tools, ...}}}}: what the
//                                          models of working nodes are writing now
//   POST   /api/runs/<id>/nodes/<n>/message  {text, sessionId?}: steer one agent of a working harness node, its own
//                                          by default, with a message it reads at its next step
//   POST   /api/runs/<id>/nodes/<n>/stop  {sessionId?}: stop what one agent of a working node is doing; the node's
//                                          own agent stops the node, which answers that it was stopped
//   GET    /api/runs/<id>/files           {folder, files: [{path, size, modifiedAt, changed, by}]}: the environment's
//                                          files, `changed` when written since the run started, `by` the nodes whose
//                                          tools wrote them
//   GET    /api/runs/<id>/file?path=<p>   one file of the environment, as is
//   GET    /api/runs/<id>/page?id=<p>     a page a harness showed (`render_html`), as text
//   GET    /api/runs/<id>/page?message=<m>&file=<n>  the n-th file a message presents, an HTML page of the
//                                          environment as it is now, sandboxed, and without network unless its code
//                                          reaches it, which `x-littlewhale-network` says
//   GET    /api/runs/<id>/pictures?after=<n>  {pictures: [{at, node, session, agent, tool, file, width, height}]}: each
//                                          time an agent was shown a picture, oldest first, but the first n
//   GET    /api/runs/<id>/picture?file=<f> one of those pictures, by its file, as is
//   POST   /api/runs/<id>/folder          {message, file}: show that presented file in this computer's file manager;
//                                          {folder}, or 501 {error, folder} when it cannot be opened here. Only
//                                          LittleWhale's own page may ask (403)
//   DELETE /api/runs/<id>                 forget one
//   GET    /api/log-groups                 {logGroups: [...]}
//   PATCH  /api/log-groups/<id>            rename one: {name}
//   GET    /api/environments               {environments: [...], root}: root is where new environments go
//   PATCH  /api/environments/<id>          rename one or point it at another folder: {name, folder}; a folder left
//                                          where its name put it follows the new name
//   GET    /api/folders?path=<p>           {path, parent, folders}: the folders in one, for choosing an environment
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import {
  LIMITS,
  RUN_STARTS,
  boardLink,
  closeInteraction,
  folderName,
  freeName,
  IMAGE_TYPES,
  harnessAnswer,
  harnessNote,
  harnessNotice,
  harnessShow,
  inputMessageFor,
  interactionResponse,
  interruptRun,
  isActive,
  isLinked,
  nodeMessage,
  normalizeRun,
  openInteraction,
  openInteractions,
  queueMessage,
  restartRun,
  scheduledMessage,
  sendFromUser,
  startState,
  steerMessage,
  unaskedAnswer,
  unqueue,
} from "./public/run.js";
import { OFFLINE_POLICY } from "./public/show-page.js";
import { normalizeWorkflow } from "./public/workflow.js";
import { askedFromThisComputer, fromLittleWhalesPage, showInFileManager as openInFileManager } from "./file-manager.mjs";
import { runGit } from "./board-workspaces.mjs";
import { runIdentity } from "./git-identity.mjs";
import { createRunNodes, engineNodeId } from "./run-nodes.mjs";
import { createRunPlans } from "./run-plan.mjs";
import { reachesNetwork } from "../engine/tools/render/html.mjs";
import { plainRmAskText } from "../engine/features/shell-command-policy/rule.mjs";
import { PICTURES, keepPictures, pictureIndex, readPicture, readPictures } from "./picture-log.mjs";
import { readTrace, traceFile } from "./trace-log.mjs";
import { agentTree, contextTotals, emptyStats, sumContexts, traceStats } from "./public/trace-stats.js";

const RUN_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})(?:\/(pause|resume|restart|stop|interrupt|messages|trace|files|file|insight|plan|live|interactions|attachment|page|folder|pictures|picture))?$/;
const NODE_COMMAND_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})\/nodes\/([\w-]{1,64})\/(command|import)$/;
const SCHEDULE_ROUTE = /^\/api\/schedules\/([\w.:-]{1,120})$/;
/** The commands a user may run on a harness node from its properties (engine/docs/api.md, `node.command`). */
export const NODE_COMMANDS = ["permission-mode", "plan-mode", "goal", "compact", "working-directory", "file-changes", "file-diff", "file-revert", "cost", "commands"];
/** A message's body may carry attachments: images and files' texts. */
const MAX_MESSAGE_BODY = 64 * 1024 * 1024;
const MAX_TRANSCRIPT_BODY = 32 * 1024 * 1024;
/** The largest chart configuration and HTML page a run keeps of a `show` event, in characters. */
const MAX_CHART_SPEC = 256 * 1024;
const MAX_PAGE = 2 * 1024 * 1024;
const INTERACTION_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})\/interactions\/(x\d{1,6})$/;
const NODE_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})\/nodes\/([\w-]{1,64})\/(message|stop)$/;
const QUEUE_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})\/queue\/(q\d{1,6})(\/steer)?$/;
const NAMED_ROUTE = /^\/api\/(log-groups|environments)\/([a-f0-9-]{36})$/;
/** Files listed of an environment, at most, and folders not walked. */
const MAX_FILES = 2000;
const SKIPPED = new Set([".git", "node_modules", ".venv", "__pycache__"]);
const TYPES = { ".txt": "text/plain", ".md": "text/plain", ".json": "application/json", ".html": "text/plain", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime" };
/** Tools whose arguments name a file they write. */
const WRITING_TOOLS = new Set(["write", "edit", "apply_patch", "str_replace_editor", "write_file", "edit_file"]);
const UUID = /^[a-f0-9-]{36}$/;
const MAX_RUN_BODY = 64 * 1024;
/** A workflow as a run keeps it: without what the server adds when it lists it (its options, what it asks of a model). */
const definitionOf = ({ agentsWithoutModel, needsModel, options, ...workflow }) => workflow;
/** A saved session's id, as a launch may name one to resume. */
const SESSION_ID = /^[\w.:-]{1,200}$/;
/** A board's id, as the folder its ended runs are kept in. */
const BOARD_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
/** What a board's ended run answers to anything that would change it. */
export const ENDED_WITH_BOARD = "This run has ended and is kept with its board's runs: it can be read, but no longer changed.";
const MESSAGE_SHAPE = `A first message is {"text": "<1 to ${LIMITS.text} characters>", "context": "<at most ${LIMITS.context} characters, for the harnesses only>"}.`;
/** What a board's run answers when the user would restart it. */
export const NO_BOARD_RESTART = "A board's run cannot be restarted: its board launches a new run when the work needs one.";
/**
 * What a board's run sets of its harnesses' options, whatever the harness says, for its lead and every collaborator: a
 * message is never saved as a file and given in passages (the board's messages have a ceiling of their own, and a
 * file would be written into the folder the team works in).
 */
export const BOARD_RUN_OPTIONS = Object.freeze({ "attachments-in-context": Object.freeze({ pastedTextAsFileOverChars: null }) });

/** A saved harness as a board's run opens it: `BOARD_RUN_OPTIONS` over its options, and over every agent's own. */
export function boardHarness(harness) {
  const options = structuredClone(harness.options ?? {});
  const agentOptions = structuredClone(harness.agentOptions ?? {});
  for (const [featureId, values] of Object.entries(BOARD_RUN_OPTIONS)) {
    options[featureId] = { ...options[featureId], ...values };
    for (const own of Object.values(agentOptions)) if (own?.[featureId]) for (const optionId of Object.keys(values)) delete own[featureId][optionId];
  }
  return { ...harness, options, agentOptions };
}

/** What a board's run is answered when it asks for an approval the board cannot give, or asks the person a question. */
export const BOARD_NO_ANSWER = "Nobody answers approvals on a board: do it another way, or use ticket_ask if the ticket cannot be done without it.";

/**
 * Whether an approval asks to delete files: the shell command policy's ask for one plain `rm` of named files
 * (engine/features/shell-command-policy). The request carries no field of its own that says so (its permission and
 * patterns are empty), so it is told by the policy's own sentence, rebuilt from the files it names.
 */
function asksToDelete(asked) {
  if (asked.tool !== "bash" || typeof asked.reason !== "string") return false;
  const head = plainRmAskText([""]).slice(0, -1);
  if (!asked.reason.startsWith(head) || !asked.reason.endsWith(".")) return false;
  const files = asked.reason.slice(head.length, -1).split(", ");
  return files.every(Boolean) && plainRmAskText(files) === asked.reason;
}

/**
 * The server's answer, at once, to an interaction of a board's run, where nobody answers: `{ outcome, response }`,
 * `response` in the engine's shape. A question to the person is closed as cancelled; an approval to delete files in
 * the board's work folder the run works in (the team's own, under the sandbox, what is tracked there in git) is
 * allowed once; any other approval is refused, with `BOARD_NO_ANSWER` when it takes feedback.
 * @param {object} asked  the interaction as the run keeps it (run.js `openInteraction`)
 * @param {{ inWorkFolder: boolean }} where
 */
export function boardInteractionAnswer(asked, { inWorkFolder }) {
  if (asked.kind === "question") return { outcome: "cancelled", response: { cancelled: true } };
  if (inWorkFolder && asksToDelete(asked) && (asked.choices ?? ["once"]).includes("once")) return { outcome: "allowed", response: { choice: "once" } };
  return { outcome: "rejected", response: { choice: "reject", ...(asked.feedback ? { feedback: BOARD_NO_ANSWER } : {}) } };
}

/** Whether `folder` is one of a board's work folders, `<boardsRoot>/<board>/work/<ticket>`, by its spelling. */
export function isBoardWorkFolder(boardsRoot, boardId, folder) {
  if (typeof folder !== "string" || !folder) return false;
  const rel = relative(join(boardsRoot, boardId, "work"), resolve(folder));
  return Boolean(rel) && !rel.startsWith("..") && !isAbsolute(rel) && !rel.includes(sep);
}

/** Tokens as a board's run keeps them, `{input, output}`, or null. */
const tokensOf = (value) => (value && Number.isFinite(value.input) && Number.isFinite(value.output) ? { input: value.input, output: value.output } : null);
const SESSION_SHAPE = 'A session to resume is {"node": "<a harness node of the workflow>", "id": "<the saved session>", "fork": true or false}.';
const RUN_SHAPE =
  'Expected {"workflowId": "...", "name": "Review 2026-12-09 12:00", "logGroup": {"id": "..."} or {"name": "..."}, "environment": {"id": "..."} or {"name": "...", "folder": "/absolute/path"}}.';

/**
 * What the journal says of a research run's progress (engine/features/deep-research-mode, `research` events), or
 * null for a phase it passes over. A finished run's report shows whole.
 * @param {{ phase?: string, question?: string, plan?: object[], status?: string, text?: string }} data
 * @returns {string | null}
 */
export function researchText(data) {
  if (data?.phase === "started") return `Researching: ${String(data.question ?? "").trim() || "a question"}`;
  if (data?.phase === "approved") return `The research plan is approved${Array.isArray(data.plan) ? `: ${data.plan.length} step${data.plan.length === 1 ? "" : "s"}` : ""}.`;
  if (data?.phase !== "finished") return null;
  if (data.status === "completed") return `**Research report**\n\n${String(data.text ?? "").trim()}`;
  if (data.status === "cancelled") return "The research was cancelled.";
  return String(data.text ?? "").trim() || `The research ${data.status ?? "stopped"}.`;
}

/**
 * Cost totals added up (engine/docs/api.md, "Cost"): `{ requests, tokens, cost, unpriced, estimated }`. A cost of
 * null (counted in tokens only) stays null unless another total has one.
 */
export function addCosts(totals) {
  const sum = { requests: 0, tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0 }, cost: null, unpriced: [], estimated: 0 };
  for (const total of totals) {
    sum.requests += total.requests ?? 0;
    for (const kind of Object.keys(sum.tokens)) sum.tokens[kind] += total.tokens?.[kind] ?? 0;
    if (typeof total.cost === "number") sum.cost = (sum.cost ?? 0) + total.cost;
    sum.unpriced = [...new Set([...sum.unpriced, ...(total.unpriced ?? [])])];
    sum.estimated += total.estimated ?? 0;
  }
  return sum;
}

/** An unpriced `route/model` as a person reads it: the route the engine made of a saved provider is that provider's name. */
export function unpricedName(item, providers) {
  const [route, ...model] = String(item).split("/");
  const provider = providers.find((entry) => `lw-${entry.id}` === route || entry.kind === route);
  return provider && model.length ? `${model.join("/")} at ${provider.name}` : String(item);
}

/** Whether `path`, relative to `folder`, stays inside it. */
function inside(folder, path) {
  if (isAbsolute(path)) return false;
  const full = resolve(folder, path);
  return full.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);
}

/** A folder the user typed: "~/" is their home folder; anything else must be an absolute path. */
export function toFolder(value) {
  if (typeof value !== "string" || !value.trim() || value.length > LIMITS.folder) return null;
  const folder = value.trim().replace(/^~(?=$|\/)/, homedir());
  return isAbsolute(folder) ? normalize(folder) : null;
}

/**
 * The runs API. It gets what the server shares: its home folder, how it reads a request body and answers, writes a
 * state file, serializes updates (`serialize`), reads the saved workflows, its engine (`engine`, a function that
 * resolves with it), and gathers what a harness's definition needs (`runtimeContext`: harnesses, swarms, agents,
 * providers with their keys, prompts, tool ids, saved model settings, the environment, the providers' listings, and
 * the workflows' options). A workflow as `readWorkflows` gives it may name the agents that run on its model
 * (`agentsWithoutModel`), say whether it cannot start without one (`needsModel`), and carry its options
 * (`options.model`). `checkWorkflowModel(model)` gives a launch's model as it would be kept, or null when it is
 * malformed; `keepWorkflowModel(workflowId, model)` keeps it as the workflow's option. `clientTools`
 * (`{declarations(run), answer(run, nodeId, call)}`, board-tools.mjs) gives the tools a board's run offers its team.
 * `showInFileManager(file)` shows a file in this computer's file manager (file-manager.mjs).
 */
export function runsApi({ home, readJson, json, writeState, serialize, readWorkflows, runtimeContext, engine, checkWorkflowModel = () => null, keepWorkflowModel = async () => ({ error: "Models cannot be kept here." }), clientTools = null, showInFileManager = openInFileManager }) {
  const files = { runs: join(home, "runs.json"), logGroups: join(home, "log-groups.json"), environments: join(home, "environments.json") };
  const environmentsRoot = join(home, "environments");
  const logsRoot = join(home, "logs");
  const boardsRoot = join(home, "boards");
  /** Where a board's run is kept once it has ended: `<home>/boards/<board>/runs/<run>.json`. */
  const keptFile = (boardId, runId) => join(boardsRoot, boardId, "runs", `${runId}.json`);
  /** The short records of a board's ended runs, which `readBoardRuns` reads: `<home>/boards/<board>/runs/index.json`. */
  const indexFile = (boardId) => join(boardsRoot, boardId, "runs", "index.json");

  let interactionChain = Promise.resolve();

  async function readList(file, key) {
    try {
      const stored = JSON.parse(await readFile(file, "utf8"));
      return Array.isArray(stored?.[key]) ? stored[key] : [];
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      return [];
    }
  }

  const isNamed = (item) => item && typeof item.id === "string" && UUID.test(item.id) && typeof item.name === "string";
  // A log group's folder is where its name put it, unless it was saved with one of its own.
  const readLogGroups = async () =>
    (await readList(files.logGroups, "logGroups")).filter(isNamed).map((group) => ({ ...group, folder: typeof group.folder === "string" && isAbsolute(group.folder) ? group.folder : join(logsRoot, folderName(group.name)) }));

  /** The folder of a run's logs, inside its log group's. */
  async function logFolder(run) {
    const group = (await readLogGroups()).find((item) => item.id === run.logGroupId);
    return join(group?.folder ?? join(logsRoot, "unknown"), run.id);
  }

  /** Keep the run as it is now in its log folder, and the line saying what happened to it. */
  async function writeRunLog(run, event) {
    try {
      const folder = await logFolder(run);
      await mkdir(folder, { recursive: true });
      const { activity, ...kept } = run;
      await writeFile(join(folder, "run.json"), `${JSON.stringify(kept, null, 2)}\n`);
      await appendFile(join(folder, "events.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), event, status: run.status, turn: run.turn, waitingOn: run.waitingOn })}\n`);
    } catch (error) {
      console.error("LittleWhale: could not write a run's log.", error);
    }
  }
  // Traces grow while harnesses work; each is read again only when its file has changed, with what it says.
  const traces = new Map(); // folder/node -> {size, mtime, events, insight}
  async function cachedTrace(folder, nodeId) {
    const path = traceFile(folder, nodeId);
    const info = await stat(path).catch(() => null);
    if (!info) return { events: [], insight: null };
    const kept = traces.get(path);
    if (kept && kept.size === info.size && kept.mtime === info.mtimeMs) return kept;
    const fresh = { size: info.size, mtime: info.mtimeMs, events: await readTrace(folder, nodeId), insight: null };
    traces.set(path, fresh);
    return fresh;
  }

  /** What a run's pictures' index says, read again only when it has changed. */
  const pictures = new Map(); // index file -> {size, mtime, list}
  async function cachedPictures(folder) {
    const path = pictureIndex(folder);
    const info = await stat(path).catch(() => null);
    if (!info) return [];
    const kept = pictures.get(path);
    if (kept && kept.size === info.size && kept.mtime === info.mtimeMs) return kept.list;
    const list = await readPictures(folder);
    pictures.set(path, { size: info.size, mtime: info.mtimeMs, list });
    return list;
  }

  /** Send one picture a run keeps. Its name comes from what it holds, so a browser may keep it for good. */
  async function sendPicture(res, run, file) {
    const picture = await readPicture(await logFolder(run), file);
    if (!picture) {
      json(res, 404, { error: "No such picture." });
      return;
    }
    res.writeHead(200, { "content-type": picture.type, "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
    res.end(picture.data);
  }

  /** The plan tree of each harness node of a run that has one; `seen` is what the page has: `<node>:<plan>:<changes>:<records>`. */
  const plans = createRunPlans();
  async function plansOf(run, seen) {
    const folder = await logFolder(run);
    const has = new Map(seen.map((item) => [item.slice(0, item.indexOf(":")), item.slice(item.indexOf(":") + 1)]));
    const answer = {};
    for (const node of run.workflow.nodes.filter((item) => item.kind === "harness")) {
      const plan = await plans.read(traceFile(folder, node.id), has.get(node.id));
      if (plan) answer[node.id] = plan;
    }
    return answer;
  }

  /** The statistics of a run's model calls: the run's, each harness node's, and each of its agents'. */
  async function insight(run) {
    const folder = await logFolder(run);
    const nodes = {};
    const all = [];
    for (const node of run.workflow.nodes.filter((item) => item.kind === "harness")) {
      const trace = await cachedTrace(folder, node.id);
      if (!trace.insight) {
        const agents = agentTree(trace.events, run.sessions?.[node.id] ?? null).map((agent) => ({ ...agent, stats: traceStats(trace.events, { sessions: [agent.id] }) }));
        trace.insight = { stats: traceStats(trace.events), context: contextTotals(trace.events, agents.map((agent) => agent.id)), agents };
      }
      nodes[node.id] = trace.insight;
      all.push(...trace.events);
    }
    const result = { stats: all.length ? traceStats(all) : emptyStats(), context: sumContexts(Object.values(nodes).map((node) => node.context)), nodes };
    return withCosts(run, result);
  }

  /**
   * The insight with what the run, each harness node, and each agent cost (the cost-accounting feature's totals,
   * engine.sessions()), and each agent's conversation title (session-titles). A node costs what its lead's session
   * and every session below it cost; the run, its nodes added up. Without those features, nothing is added.
   */
  async function withCosts(run, result) {
    const started = await engine().catch(() => null);
    const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
    if (!started?.sessions || !place) return result;
    const folder = await realpath(place.folder).catch(() => place.folder);
    const sessions = new Map((await started.sessions({ folder }).catch(() => [])).map((session) => [session.id, session]));
    const totals = [];
    const nodes = {};
    for (const [nodeId, node] of Object.entries(result.nodes)) {
      const agents = node.agents.map((agent) => {
        const session = sessions.get(agent.id);
        return { ...agent, title: session?.title ?? null, cost: session?.cost ? session.cost.own ?? session.cost : null };
      });
      const lead = sessions.get(run.sessions?.[nodeId] ?? agents.find((agent) => agent.root)?.id);
      const cost = lead?.cost ? (lead.cost.all ?? lead.cost) : null;
      if (cost) totals.push(cost);
      nodes[nodeId] = { ...node, agents, cost, title: lead?.title ?? null };
    }
    // A model without a price is named by its provider's name, not the route the engine gave it.
    const providers = (await runtimeContext().catch(() => ({ providers: [] }))).providers ?? [];
    const named = (cost) => (cost ? { ...cost, unpriced: (cost.unpriced ?? []).map((item) => unpricedName(item, providers)) } : cost);
    for (const node of Object.values(nodes)) {
      node.cost = named(node.cost);
      for (const agent of node.agents) agent.cost = named(agent.cost);
    }
    return { ...result, nodes, cost: totals.length ? named(addCosts(totals)) : null };
  }

  /** Steer or stop one agent of a working harness node; its own when no session is given. */
  async function nodeCommand(id, nodeId, action, body) {
    const run = (await readRuns()).find((item) => item.id === id);
    if (!run) return { status: 404, error: "No such run." };
    const node = run.workflow.nodes.find((item) => item.id === nodeId && item.kind === "harness");
    if (!node) return { status: 404, error: "No such harness in this run." };
    const own = nodes.sessionOf(id, nodeId);
    const sessionId = typeof body?.sessionId === "string" && body.sessionId ? body.sessionId : own;
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (action === "message" && (!text || text.length > LIMITS.text)) return { status: 400, error: `Write a message of 1 to ${LIMITS.text} characters.` };
    if (!sessionId || !(await nodes.command(id, nodeId, { sessionId, action, text }))) return { status: 409, error: `${node.label} is not working now.` };
    if (action === "message" && sessionId === own) {
      const result = await changeRun(id, `message to ${nodeId}`, (current) => nodeMessage(current, nodeId, text));
      if (result.run) return { status: 200, run: result.run };
    }
    return { status: 200, run };
  }

  const readEnvironments = async () =>
    (await readList(files.environments, "environments")).filter((item) => isNamed(item) && typeof item.folder === "string" && isAbsolute(item.folder));
  const readRuns = async () => (await readList(files.runs, "runs")).map((run) => normalizeRun(run, normalizeWorkflow)).filter(Boolean);

  /** A board's ended run as it was kept: `{run, endedAt, tokens, cost}`, or null. */
  async function readKept(file) {
    try {
      const stored = JSON.parse(await readFile(file, "utf8"));
      const run = normalizeRun(stored?.run, normalizeWorkflow);
      if (!run) return null;
      return { run, endedAt: typeof stored.endedAt === "string" ? stored.endedAt : null, tokens: tokensOf(stored.tokens), cost: Number.isFinite(stored.cost) ? stored.cost : null };
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      return null;
    }
  }

  /** Whether a run is a board's that has ended: kept with its board, and no longer in runs.json. */
  const endedWithBoard = async (id) => !(await readRuns()).some((run) => run.id === id) && Boolean(await readEnded(id));

  /** A board's ended run by its id, whichever board keeps it, or null. */
  async function readEnded(id) {
    if (!UUID.test(id)) return null;
    for (const boardId of await readdir(boardsRoot).catch(() => [])) {
      if (!BOARD_ID.test(boardId)) continue;
      const kept = await readKept(keptFile(boardId, id));
      if (kept) return kept;
    }
    return null;
  }

  /**
   * A run by id: a board's run that its board keeps (it has ended), else one in runs.json, else null. The kept copy
   * wins: a run in both is one whose end was being written (`changeRun`) when the server stopped.
   */
  async function findRun(id) {
    const run = (await readRuns()).find((item) => item.id === id);
    const kept = run ? (isLinked(run) ? await readKept(keptFile(run.board.id, id)) : null) : await readEnded(id);
    if (kept) return { ...kept.run, endedAt: kept.endedAt };
    return run ?? null;
  }

  /** A short record of a board's run, as board.js `workFor` reads it. */
  const recordOf = (run, { endedAt = null, tokens = null, cost = null } = {}) => ({ id: run.id, ticket: run.board.ticket, arrival: run.board.arrival, actor: run.board.actor, start: run.board.start, status: run.status, startedAt: run.startedAt, endedAt, tokens, cost });

  /** The short records of a board's ended runs (`<home>/boards/<board>/runs/index.json`), the malformed left out. */
  async function readIndex(boardId) {
    const isRecord = (item) =>
      item && typeof item === "object" && UUID.test(item.id ?? "") && typeof item.status === "string" && typeof item.startedAt === "string" && typeof item.actor === "string" && RUN_STARTS.includes(item.start);
    return (await readList(indexFile(boardId), "runs")).filter(isRecord).map((item) => ({
      ...recordOf({ id: item.id, board: { ticket: item.ticket ?? null, arrival: Number.isInteger(item.arrival) ? item.arrival : null, actor: item.actor, start: item.start }, status: item.status, startedAt: item.startedAt }),
      endedAt: typeof item.endedAt === "string" ? item.endedAt : null,
      tokens: tokensOf(item.tokens),
      cost: Number.isFinite(item.cost) ? item.cost : null,
    }));
  }

  /**
   * Keep a board's ended run with its board: the whole run in its own file, and its short record in the board's
   * index, both replaced when written again. Call it inside `serialize`.
   */
  async function keepEnded(run, endedAt, usage = { tokens: null, cost: null }) {
    await writeState(keptFile(run.board.id, run.id), { run, endedAt, ...usage });
    const records = (await readIndex(run.board.id)).filter((item) => item.id !== run.id);
    await writeState(indexFile(run.board.id), { runs: [...records, recordOf(run, { endedAt, ...usage })] });
  }

  /**
   * A board's runs, as board.js `workFor` reads them, oldest first: the short records of the ended ones its index
   * keeps, then the ones in runs.json that are not among them, each `{ id, ticket, arrival, actor, start, status,
   * startedAt, endedAt, tokens: {input, output}, cost, active }`. Only the short records are read, never a whole
   * ended run. Tokens and cost are what the run's sessions spent during the run; null while it runs or when the
   * engine did not count them.
   */
  async function readBoardRuns(boardId) {
    if (typeof boardId !== "string" || !BOARD_ID.test(boardId)) return [];
    const records = (await readIndex(boardId)).map((item) => ({ ...item, active: false }));
    const known = new Set(records.map((item) => item.id));
    for (const run of await readRuns()) if (run.board?.id === boardId && !known.has(run.id)) records.push({ ...recordOf(run), active: isActive(run) });
    return records.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  /** What the engine counted for sessions of a folder, by id: `{input, output, cost}` each, from its `cost.all`. */
  async function sessionTotals(folder, ids) {
    const started = await engine().catch(() => null);
    if (!started?.sessions || !folder) return new Map();
    const real = await realpath(folder).catch(() => folder);
    const sessions = new Map((await started.sessions({ folder: real }).catch(() => [])).map((session) => [session.id, session]));
    const totals = new Map();
    for (const id of ids) {
      const cost = sessions.get(id)?.cost;
      if (cost) totals.set(id, cost.all ?? cost);
    }
    return totals;
  }

  /**
   * What a run's harness nodes' sessions, and every session below them, spent during the run: {tokens, cost}. A
   * session the run resumed had spent `run.resume.base` before, which is left out.
   */
  async function usageOf(run) {
    const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
    const totals = await sessionTotals(place?.folder, Object.values(run.sessions ?? {}));
    if (!totals.size) return { tokens: null, cost: null };
    const sum = addCosts([...totals.values()]);
    const base = run.resume?.base ?? { input: 0, output: 0, cost: 0 };
    const less = (value, spent) => Math.max(0, value - spent);
    return { tokens: { input: less(sum.tokens.input, base.input), output: less(sum.tokens.output, base.output) }, cost: sum.cost === null || sum.cost === undefined ? null : less(sum.cost, base.cost) };
  }

  /**
   * A board's environment record, once the board's run that ended was the last in runs.json to use it, is removed, so
   * that one record per ticket does not pile up: the folder stays (the board's workspaces close it), and the ended run,
   * kept with its board, no longer needs it. An environment of the person's is never removed.
   */
  async function forgetBoardEnvironment(run) {
    try {
      await serialize(async () => {
        const environments = await readList(files.environments, "environments");
        const place = environments.find((item) => item?.id === run.environmentId);
        if (!place?.board || (await readRuns()).some((other) => other.environmentId === place.id)) return;
        await writeState(files.environments, { environments: environments.filter((item) => item !== place) });
      });
    } catch (error) {
      console.error("LittleWhale: could not forget a board's environment.", error);
    }
  }

  /** Keep what a board's ended run cost with it, once its nodes have said. */
  async function keepUsage(run, endedAt) {
    try {
      const usage = await usageOf(run);
      if (usage.tokens) await serialize(() => keepEnded(run, endedAt, usage));
    } catch (error) {
      console.error("LittleWhale: could not keep what a board's run cost.", error);
    }
  }

  /**
   * Who hears a board's run change (`onChange`): each listener is called with `{ kind, reason, run }` when a linked
   * run ends (`ended`: finished or stopped), pauses (`paused`: errors, three answers in a row; user; other), comes to
   * wait for a person (`waiting`: turn, approval, question), or could not resume its session and started a new
   * conversation (`fresh`: unavailable). Listeners hear the changes of all runs in the order they were written, an
   * end once what the run cost is kept; `run` is the run as that change left it, so a listener that needs it as it
   * is now reads it again (`findRun`). A listener that throws or rejects changes nothing.
   */
  const listeners = new Set();
  function onChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  /** What a change of a linked run says to the listeners. */
  function changesOf(before, after, event) {
    if (!isLinked(after)) return [];
    if (isActive(before) && !isActive(after)) return [{ kind: "ended", reason: after.status }];
    if (!isActive(after)) return [];
    const said = [];
    if (before.board?.start === "resumed" && after.board.start === "fresh") said.push({ kind: "fresh", reason: "unavailable" });
    if (before.status !== "paused" && after.status === "paused") {
      said.push({ kind: "paused", reason: after.messages.at(-1)?.pausedAfterErrors ? "errors" : event === "pause" ? "user" : "other" });
    }
    const asked = new Set(openInteractions(before).map((item) => item.id));
    for (const item of openInteractions(after)) if (!asked.has(item.id)) said.push({ kind: "waiting", reason: item.kind });
    if (after.status === "running" && after.turn && !(before.status === "running" && before.turn === after.turn)) said.push({ kind: "waiting", reason: "turn" });
    return said;
  }

  /** The changes waiting to be told, in the order they were written: each waits for the one before. */
  let telling = Promise.resolve();
  /** Queue what a written change says; called inside `serialize`, so the queue keeps the order of the writes. */
  function announce(changes, run, endedAt) {
    if (!changes.length && !endedAt) return;
    telling = telling.then(async () => {
      if (endedAt) {
        await keepUsage(run, endedAt);
        await forgetBoardEnvironment(run);
      }
      for (const change of changes) {
        for (const listener of listeners) {
          try {
            // Called in order and not awaited: a slow listener holds back no other change.
            Promise.resolve(listener({ ...change, run })).catch((error) => console.error("LittleWhale: a run's listener failed.", error));
          } catch (error) {
            console.error("LittleWhale: a run's listener failed.", error);
          }
        }
      }
    }).catch((error) => console.error("LittleWhale: could not tell a run's change.", error));
  }

  const nodes = createRunNodes({
    engine,
    clientTools,
    logFolder,
    // The author of a board's commits is whoever had the ticket's idea, which its message names: not always the person.
    identityOf: async (run, folder) => (run.board ? { env: {}, note: null } : runIdentity(folder, { run: runGit })),
    // A board's run opens its harnesses with the board's options (`boardHarness`); any other run, as they are saved.
    context: async (run = null) => {
      const saved = await runtimeContext();
      return { ...saved, ...(run?.board ? { harnesses: (saved.harnesses ?? []).map(boardHarness) } : {}), environments: await readEnvironments() };
    },
    onAnswer: async (runId, nodeId, answer) => {
      const result = await changeRun(runId, `answer from ${nodeId}${answer.error ? " (error)" : ""}`, (run) => {
        const answered = harnessAnswer(run, nodeId, answer.text, new Date().toISOString(), { error: answer.error, stopped: answer.stopped, handover: answer.handover === true });
        if (answered.error) return answered;
        const sessions = answer.sessionId ? { ...run.sessions, [nodeId]: answer.sessionId } : run.sessions;
        return { run: { ...answered.run, sessions } };
      });
      if (result.run) await afterAnswer(result.run);
    },
    // The session a node opened on is saved at once, so a restarted server continues it.
    onSession: (runId, nodeId, sessionId) =>
      changeRun(runId, `session of ${nodeId}`, (run) => ({ run: run.sessions?.[nodeId] === sessionId ? run : { ...run, sessions: { ...run.sessions, [nodeId]: sessionId } } })),
    onInteraction: (runId, nodeId, request) => {
      interactionChain = interactionChain.catch(() => {}).then(async () => {
        const run = (await readRuns()).find((item) => item.id === runId);
        if (run?.board) return answerForBoard(run, nodeId, request);
        return changeRun(runId, `${request.kind} from ${nodeId}`, (latest) => openInteraction(latest, nodeId, request));
      });
      return interactionChain;
    },
    onInteractionClosed: (runId, nodeId, engineId, outcome) =>
      changeRun(runId, `${outcome} interaction of ${nodeId}`, (run) => {
        const asked = (run.interactions ?? []).findLast((item) => item.node === nodeId && item.engineId === engineId);
        return asked ? closeInteraction(run, asked.id, outcome) : { run };
      }),
    onNotice: (runId, nodeId, { level, text }) => changeRun(runId, `notice about ${nodeId}`, (run) => harnessNotice(run, nodeId, text, { level })),
    onShow: async (runId, nodeId, event) => {
      const run = (await readRuns()).find((item) => item.id === runId);
      if (!run) return;
      const show = await keptShow(run, event);
      if (show) await changeRun(runId, `${show.kind} shown by ${nodeId}`, (latest) => harnessShow(latest, nodeId, show));
    },
    onPictures: async (folder, seen) => keepPictures(folder, seen, (await engine()).image),
    onUnaskedStart: (runId, nodeId, { schedule, text }) => changeRun(runId, `scheduled task for ${nodeId}`, (run) => scheduledMessage(run, nodeId, { schedule, text })),
    onUnaskedAnswer: async (runId, nodeId, answer) => {
      const result = await changeRun(runId, `answer from ${nodeId}, unasked${answer.error ? " (error)" : ""}`, (run) => unaskedAnswer(run, nodeId, answer.text, new Date().toISOString(), { error: answer.error, scheduled: answer.schedule }));
      if (result.run) await afterAnswer(result.run);
    },
    // The session a board's run was launched to resume could not be opened: the run says it started fresh.
    onFreshStart: (runId, nodeId) =>
      changeRun(runId, `fresh start of ${nodeId}`, (run) => ({ run: { ...run, resume: null, ...(run.board ? { board: { ...run.board, start: "fresh" } } : {}) } })),
    // A node started a new conversation: what was read of its trace is forgotten, so the views show the new one.
    onTraceSetAside: (runId, nodeId, file) => traces.delete(file),
    onResearch: (runId, nodeId, data) => {
      const said = researchText(data);
      return said ? changeRun(runId, `research of ${nodeId}`, (run) => harnessNotice(run, nodeId, said, { level: data.phase === "finished" && data.status === "failed" ? "warn" : "info" })) : Promise.resolve();
    },
    readAttachment: async (run, attachment) => {
      const data = await readFile(join(await logFolder(run), "attachments", attachment.id)).catch(() => null);
      if (!data) return null;
      return attachment.kind === "image" ? { data: data.toString("base64") } : { text: data.toString("utf8") };
    },
    scheduleOf: (scheduleId) => {
      const known = schedulesSeen.get(scheduleId);
      return known ? { id: known.id, title: known.title } : null;
    },
  });

  /**
   * An interaction of a board's run, answered at once (`boardInteractionAnswer`): nobody answers on a board, and a run
   * that waited would be ended by the board. It is recorded already closed, so it never reads as waiting for a person.
   */
  async function answerForBoard(run, nodeId, request) {
    const asked = openInteraction(run, nodeId, request).run?.interactions.at(-1);
    if (!asked) return;
    const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
    const folder = place ? await realpath(place.folder).catch(() => place.folder) : null;
    const root = await realpath(boardsRoot).catch(() => boardsRoot);
    const { outcome, response } = boardInteractionAnswer(asked, { inWorkFolder: isBoardWorkFolder(root, run.board.id, folder) });
    await changeRun(run.id, `${request.kind} from ${nodeId}, answered by the board`, async (latest) => {
      const opened = openInteraction(latest, nodeId, request);
      if (!opened.run) return opened;
      const answer = outcome === "cancelled" ? { ...response, feedback: BOARD_NO_ANSWER } : response;
      return closeInteraction(opened.run, opened.run.interactions.at(-1).id, outcome, answer);
    });
    try {
      nodes.answer(run.id, nodeId, String(request.id), response);
    } catch (error) {
      console.error("LittleWhale: could not answer a board's run.", error);
    }
  }

  /**
   * What a run keeps of a `show` event: files by their path in the environment (one outside it is named, not served);
   * a chart's configuration, when it is not too large; an HTML page in the run's logs, `shows/<id>.html`.
   */
  async function keptShow(run, event) {
    if (event.what === "file") {
      const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
      const folder = place ? await realpath(place.folder).catch(() => place.folder) : null;
      const files = (event.files ?? []).filter((file) => typeof file?.path === "string").map((file) => {
        const rel = folder && isAbsolute(file.path) ? relative(folder, file.path) : normalize(file.path);
        const outside = !folder || rel.startsWith("..") || isAbsolute(rel);
        return { ...file, path: outside ? file.path : rel, ...(outside ? { outside: true } : {}) };
      });
      return { kind: "file", files };
    }
    if (event.what === "chart") {
      const spec = event.spec && JSON.stringify(event.spec).length <= MAX_CHART_SPEC ? event.spec : null;
      return { kind: "chart", title: event.title ?? "", description: event.description ?? null, spec };
    }
    if (event.what === "html" && typeof event.html === "string") {
      const html = event.html.slice(0, MAX_PAGE);
      const htmlId = randomUUID();
      const folder = join(await logFolder(run), "shows");
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, `${htmlId}.html`), html, { mode: 0o600 });
      return { kind: "html", title: event.title ?? null, htmlId, network: event.network === true, bytes: Buffer.byteLength(html) };
    }
    return null;
  }

  /** Send a page a harness showed, as text: the client draws it in a sandboxed frame, never as a page of its own. */
  async function sendPage(res, run, id) {
    const shown = run.messages.find((message) => message.show?.kind === "html" && message.show.htmlId === id);
    const data = shown ? await readFile(join(await logFolder(run), "shows", `${id}.html`)).catch(() => null) : null;
    if (!data) {
      json(res, 404, { error: "No such page." });
      return;
    }
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "content-security-policy": "sandbox", "x-content-type-options": "nosniff" });
    res.end(data);
  }

  /**
   * Where a file a message of the run presents is now, `{ file, folder }`, both real paths inside the run's
   * environment; null for one outside it, reached through a link that leaves it, or no longer there. The message and
   * the file's place in it are all a request gives: the path is the run's own.
   */
  async function presentedFile(run, messageId, index) {
    const show = run.messages.find((message) => message.id === messageId)?.show;
    const shown = show?.kind === "file" && Number.isInteger(index) ? show.files[index] : null;
    const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
    if (!shown || shown.outside || !place) return null;
    try {
      const root = await realpath(place.folder);
      const file = await realpath(join(root, shown.path));
      return inside(root, relative(root, file)) && (await stat(file)).isFile() ? { file, folder: dirname(file) } : null;
    } catch {
      return null;
    }
  }

  /**
   * Send a presented HTML file as a page: in an opaque origin wherever it is opened, a tab of its own included, with
   * scripts only, and without network unless its code reaches it (show-page.js, the same rule as in its frame).
   */
  async function sendPresentedPage(res, run, messageId, index) {
    const found = await presentedFile(run, messageId, index);
    if (!found || !/\.html?$/i.test(found.file)) {
      json(res, 404, { error: "This page is no longer in the run's environment." });
      return;
    }
    if ((await stat(found.file)).size > MAX_PAGE) {
      json(res, 413, { error: "This page is too large to show here. Download it to open it." });
      return;
    }
    const html = await readFile(found.file, "utf8");
    const network = reachesNetwork(html);
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `sandbox allow-scripts${network ? "" : `; ${OFFLINE_POLICY}`}`,
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-littlewhale-network": String(network),
    });
    res.end(html);
  }

  /** Show a presented file in this computer's file manager, at the user's click, or say which folder it is in. */
  async function openFolder(req, id) {
    if (!fromLittleWhalesPage(req)) return { status: 403, body: { error: "Only LittleWhale's own page may open a folder." } };
    const body = await readJson(req, MAX_RUN_BODY);
    const run = await findRun(id);
    const found = run ? await presentedFile(run, body?.message, body?.file) : null;
    if (!found) return { status: 404, body: { error: "This file is no longer in the run's environment." } };
    const { folder } = found;
    if (!askedFromThisComputer(req)) return { status: 501, body: { error: "LittleWhale runs on another computer, so its folder cannot be opened on this one.", folder } };
    const shown = await showInFileManager(found.file);
    return shown.error ? { status: 501, body: { error: shown.error, folder } } : { status: 200, body: { folder } };
  }

  /** The schedules the engine listed last, by id, for the titles the journal names. */
  const schedulesSeen = new Map();

  /**
   * Keep a message's attachments in the run's logs, apart from the run: images (base64, of the types a model reads)
   * and files' texts. Returns the attachments the message keeps, or an error for a person.
   */
  async function storeAttachments(run, { images = [], files: given = [] } = {}) {
    if (!Array.isArray(images) || !Array.isArray(given)) return { error: "images and files must be lists." };
    if (images.length + given.length > LIMITS.attachments) return { error: `A message carries at most ${LIMITS.attachments} attachments.` };
    const kept = [];
    const writes = [];
    const folder = join(await logFolder(run), "attachments");
    const named = (name) => typeof name === "string" && name.trim() && name.length <= LIMITS.attachmentName;
    for (const image of images) {
      if (!named(image?.name) || typeof image.data !== "string") return { error: "Each image needs a name and its data, base64." };
      if (!IMAGE_TYPES.includes(image.mimeType)) return { error: `${image.name} is neither an image a model reads (PNG, JPEG, GIF, WebP) nor a text file, so it cannot be attached.` };
      const data = Buffer.from(image.data, "base64");
      if (!data.length || data.length > LIMITS.imageBytes) return { error: `${image.name} is empty or larger than ${LIMITS.imageBytes / 1024 / 1024} MB.` };
      const id = randomUUID();
      kept.push({ id, name: image.name.trim(), kind: "image", mimeType: image.mimeType, size: data.length });
      writes.push([id, data]);
    }
    for (const file of given) {
      if (!named(file?.name) || typeof file.text !== "string") return { error: "Each file needs a name and its text." };
      if (file.text.length > LIMITS.fileChars || file.text.includes("\u0000")) return { error: `${file.name} is not a text file of at most ${LIMITS.fileChars / 1024 / 1024} MB, so it cannot be attached.` };
      const id = randomUUID();
      kept.push({ id, name: file.name.trim(), kind: "text", size: Buffer.byteLength(file.text) });
      writes.push([id, file.text]);
    }
    if (writes.length) {
      await mkdir(folder, { recursive: true });
      await Promise.all(writes.map(([id, data]) => writeFile(join(folder, id), data, { mode: 0o600 })));
    }
    return { attachments: kept };
  }

  /** After an answer: a run the answer paused (errors in a row) takes no scheduled task; any other goes on. */
  async function afterAnswer(run) {
    if (run.status === "paused") nodes.holdSchedules(run.id, true);
    await settle(run);
  }

  /** Set every harness the run waits on to work, unless it already does; close the nodes of a run that ended. */
  async function settle(run) {
    if (run.status === "stopped" || run.status === "finished") {
      await nodes.close(run.id);
      return;
    }
    if (run.status !== "running") return;
    for (const nodeId of run.waitingOn) if (!nodes.busy(run.id, nodeId)) nodes.send(run, nodeId, inputMessageFor(run, nodeId));
  }

  /** The interactions a run held when the server stopped can no longer be answered: they close as cancelled. */
  const cancelStale = (run) =>
    openInteractions(run).reduce(async (previous, asked) => {
      const current = await previous;
      const result = await changeRun(run.id, "interaction cancelled by a restart", (latest) => closeInteraction(latest, asked.id, "cancelled"));
      return result.run ?? current;
    }, Promise.resolve(run));

  /**
   * What a stop of the server in the middle of `changeRun`'s end of a board's run left, put right before any run goes
   * on: a board's run that its board already keeps has ended, whatever runs.json says, and its kept copy wins; one
   * that ended in runs.json but is not kept yet is kept now. Both leave runs.json, and their short records are made
   * sure of, so no ended run's harnesses are sent work again. Then the environments of a board that no run in
   * runs.json uses are removed.
   */
  async function keepEndedWithBoards() {
    const moved = [];
    await serialize(async () => {
      const runs = await readRuns();
      const leaving = new Set();
      for (const run of runs.filter(isLinked)) {
        const kept = await readKept(keptFile(run.board.id, run.id));
        if (kept) {
          await keepEnded(kept.run, kept.endedAt ?? new Date().toISOString(), { tokens: kept.tokens, cost: kept.cost });
          leaving.add(run.id);
        } else if (!isActive(run)) {
          const endedAt = new Date().toISOString();
          await keepEnded(run, endedAt);
          moved.push([run, endedAt]);
          leaving.add(run.id);
        }
      }
      const staying = runs.filter((run) => !leaving.has(run.id));
      if (leaving.size) await writeState(files.runs, { runs: staying });
      // A board's environment that no run in runs.json uses is no longer needed (`forgetBoardEnvironment`): the runs
      // that left above, and a stop of the server before an ended run's record was removed, leave such records.
      const environments = await readList(files.environments, "environments");
      const used = new Set(staying.map((run) => run.environmentId));
      const kept = environments.filter((item) => !item?.board || used.has(item.id));
      if (kept.length !== environments.length) await writeState(files.environments, { environments: kept });
    });
    for (const [run, endedAt] of moved) await keepUsage(run, endedAt);
  }

  // Runs that were running when the server stopped go on where they were, and take the tasks that came due meanwhile.
  keepEndedWithBoards()
    .then(() => readRuns())
    .then((runs) => Promise.all(runs.map(async (run) => {
      if (run.status === "paused") nodes.holdSchedules(run.id, true);
      return settle(await cancelStale(run));
    })))
    .then(() => deliverDue())
    .catch((error) => console.error("LittleWhale: could not resume the runs.", error));

  // ---- Schedules: the engine's tasks, delivered to the runs whose harness nodes hold their sessions ----

  /** The run and harness node a task belongs to: by the node that created it, else by the session it names. */
  function locate(runs, task) {
    for (const run of runs) {
      for (const node of run.workflow.nodes.filter((item) => item.kind === "harness")) {
        if ((task.node && engineNodeId(run.id, node.id) === task.node) || (task.session && run.sessions?.[node.id] === task.session)) return { run, node };
      }
    }
    return null;
  }

  /**
   * A task came due and no open node holds its session (the engine's `schedule-due`). A run in progress opens the
   * node, which takes it; a task aimed at a new session is delivered into the node's own conversation. A paused run
   * takes it on resume; a run that ended or was forgotten leaves it waiting, as the Schedules view shows.
   */
  async function onScheduleDue(event) {
    const runs = await readRuns();
    const found = locate(runs, { node: event.node, session: event.session ?? event.schedule?.session });
    if (event.schedule) schedulesSeen.set(event.schedule.id, event.schedule);
    if (found?.run.status === "paused" && !event.session) {
      held.set(found.run.id, [...(held.get(found.run.id) ?? []), { node: found.node.id, event }]);
      return;
    }
    if (!found || found.run.status !== "running") return;
    if (event.session) await nodes.ensureOpen(found.run, found.node.id);
    else await nodes.deliver(found.run, found.node.id, { text: event.text, schedule: { id: event.schedule?.id ?? "", title: event.schedule?.title ?? "" } });
  }

  /** Tasks aimed at a new session that came due while their run was paused, by run. */
  const held = new Map();

  /** Open the nodes of runs in progress that hold a task's session with occurrences due, and deliver held tasks. */
  async function deliverDue() {
    const started = await engine().catch(() => null);
    if (!started?.schedules) return;
    const runs = await readRuns();
    for (const [runId, waiting] of held) {
      const run = runs.find((item) => item.id === runId);
      if (run?.status !== "running") continue;
      held.delete(runId);
      for (const { node, event } of waiting) await nodes.deliver(run, node, { text: event.text, schedule: { id: event.schedule?.id ?? "", title: event.schedule?.title ?? "" } });
    }
    for (const task of started.schedules()) {
      schedulesSeen.set(task.id, task);
      if (!task.due?.length || task.status !== "active" || !task.session) continue;
      const found = locate(runs, task);
      if (found?.run.status === "running") await nodes.ensureOpen(found.run, found.node.id).catch((error) => console.error("LittleWhale: could not open a node for a scheduled task.", error));
    }
  }

  engine()
    .then((started) => {
      started.on?.("schedule-due", (event) => onScheduleDue(event).catch((error) => console.error("LittleWhale: could not deliver a scheduled task.", error)));
    })
    .catch(() => {});

  /** The engine's tasks as the Schedules view lists them, each with its run and harness. */
  async function listSchedules() {
    const started = await engine().catch(() => null);
    if (!started?.schedules) return { status: 503, body: { error: "The engine could not start, so its schedules cannot be read." } };
    const runs = await readRuns();
    const schedules = started.schedules().map((task) => {
      schedulesSeen.set(task.id, task);
      const found = locate(runs, task);
      const ended = !found || !isActive(found.run);
      return {
        ...task,
        run: found ? { id: found.run.id, name: found.run.name, status: found.run.status } : null,
        harness: found ? { node: found.node.id, label: found.node.label } : null,
        waitingForRun: Boolean(task.due?.length) && ended,
      };
    });
    return { status: 200, body: { schedules } };
  }

  /**
   * Launch a run of a workflow. A workflow that cannot start without its model (`needsModel`), with none kept and
   * none given, is refused with `needsModel`. A launch carrying `model` keeps it as the workflow's option once the
   * run is created; a refused launch creates and keeps nothing.
   */
  async function launch(body) {
    const { workflowId, name, logGroup, environment } = body ?? {};
    const workflow = (await readWorkflows()).find((item) => item.id === workflowId);
    if (!workflow) return { status: 404, error: "No such workflow." };
    if (!workflow.startId) return { status: 400, error: "The workflow has no start." };
    if (typeof name !== "string" || !name.trim() || name.length > LIMITS.name) return { status: 400, error: RUN_SHAPE };
    if (!logGroup || typeof logGroup !== "object" || !environment || typeof environment !== "object") return { status: 400, error: RUN_SHAPE };
    // A board's launch: its link, the job, and the session its team resumes.
    const linked = body.board === undefined || body.board === null ? { link: null } : boardLink(body.board);
    if (linked.error) return { status: 400, error: linked.error };
    const job = body.message ?? null;
    if (job !== null && (typeof job !== "object" || Array.isArray(job) || typeof job.text !== "string" || !job.text.trim() || job.text.length > LIMITS.text || !(job.context === undefined || job.context === null || (typeof job.context === "string" && job.context.length <= LIMITS.context)))) {
      return { status: 400, error: MESSAGE_SHAPE };
    }
    const asked = body.session ?? null;
    if (asked !== null && (typeof asked !== "object" || !workflow.nodes.some((node) => node.id === asked.node && node.kind === "harness") || typeof asked.id !== "string" || !SESSION_ID.test(asked.id) || !(asked.fork === undefined || typeof asked.fork === "boolean"))) {
      return { status: 400, error: SESSION_SHAPE };
    }
    // What the resumed session had spent already, so that the run's cost is this call's alone (`usageOf`). Its folder
    // is the environment's as the launch names it; a new environment of LittleWhale's own holds no session yet. A
    // branch (`fork`) is a session of its own whose cost the engine counts from where it begins: nothing to leave out.
    let resume = null;
    if (asked) {
      const folder = environment?.id ? (await readEnvironments()).find((item) => item.id === environment.id)?.folder : typeof environment?.folder === "string" ? toFolder(environment.folder) : null;
      const spent = asked.fork === true ? null : (await sessionTotals(folder, [asked.id])).get(asked.id);
      resume = { node: asked.node, session: asked.id, fork: asked.fork === true, ...(spent ? { base: { input: spent.tokens.input, output: spent.tokens.output, cost: spent.cost ?? 0 } } : {}) };
    }
    const given = body.model === undefined || body.model === null ? null : checkWorkflowModel(body.model);
    if (body.model !== undefined && body.model !== null && !given) {
      const kept = await keepWorkflowModel(workflowId, body.model);
      return { status: 400, error: kept.error ?? "The model is not well formed." };
    }
    if (workflow.needsModel && !given && !workflow.options?.model) {
      const missing = workflow.agentsWithoutModel ?? [];
      return { status: 409, error: `${workflow.name} has agents without a model (${missing.join(", ")}). Choose the model they run on.`, needsModel: true, agents: missing };
    }

    // The nodes and arrows the run runs on: the workflow's, with the trainings that apply to it laid over them.
    const runWorkflow = await nodes.workflowOf({ id: null, workflowId, workflow: definitionOf(workflow), board: linked.link, ...(given ? { launchModel: given } : {}) });

    let result = null;
    await serialize(async () => {
      const runs = await readRuns();
      // One of the user's runs at a time per workflow; a board's runs are bound by their board.
      if (!linked.link && runs.some((run) => run.workflowId === workflowId && isActive(run) && !isLinked(run))) {
        result = { status: 409, error: "This workflow already has a run in progress." };
        return;
      }
      const logGroups = await readLogGroups();
      const environments = await readEnvironments();
      const places = resolvePlaces(logGroup, environment, logGroups, environments, linked.link?.id ?? null);
      if (places.error) {
        result = { status: 400, error: places.error };
        return;
      }
      const { group, place } = places;
      const created = {
        id: randomUUID(),
        workflowId,
        name: name.trim(),
        logGroupId: group.id,
        environmentId: place.id,
        status: "running",
        startedAt: new Date().toISOString(),
        workflow: runWorkflow,
        ...startState(runWorkflow),
        messages: [],
        sessions: resume ? { [resume.node]: resume.session } : {},
        queue: [],
        interactions: [],
        outcome: null,
        board: linked.link,
        resume,
      };
      // The job is the run's first message, written with it: a board never sees a launched run without one.
      const sent = job ? sendFromUser(created, job.text, created.startedAt, { context: job.context ?? "" }) : { run: created };
      if (sent.error) {
        result = { status: 400, error: sent.error };
        return;
      }
      const run = sent.run;
      await mkdir(place.folder, { recursive: true });
      await writeState(files.logGroups, { logGroups });
      await writeState(files.environments, { environments });
      await writeState(files.runs, { runs: [run, ...runs] });
      result = { status: 201, run };
    });
    if (result.run) {
      // The model comes with the run: its harnesses' first conversations run on it.
      if (given) await keepWorkflowModel(workflowId, given);
      await writeRunLog(result.run, "launched");
      await settle(result.run);
    }
    return result;
  }

  /**
   * Apply `change` to one run, logged as `event`; it returns {run} or {error}. A board's run that ends leaves
   * runs.json for its board's folder in three writes, so that a stop of the server between any two of them leaves a
   * state the next start puts right (`keepEndedWithBoards`): the ended run in runs.json, then the kept run and its
   * short record, then runs.json without it. What the change means for a board is queued for the listeners in the
   * order of the writes (`announce`).
   */
  async function changeRun(id, event, change) {
    let result = null;
    await serialize(async () => {
      const runs = await readRuns();
      const run = runs.find((item) => item.id === id);
      if (!run) {
        result = (await readEnded(id)) ? { status: 409, error: ENDED_WITH_BOARD } : { status: 404, error: "No such run." };
        return;
      }
      const changed = await change(run);
      if (changed.error) {
        result = { status: 409, error: changed.error };
        return;
      }
      await writeState(files.runs, { runs: runs.map((item) => (item.id === id ? changed.run : item)) });
      let endedAt = null;
      if (isLinked(changed.run) && !isActive(changed.run)) {
        endedAt = new Date().toISOString();
        await keepEnded(changed.run, endedAt);
        await writeState(files.runs, { runs: runs.filter((item) => item.id !== id) });
      }
      announce(changesOf(run, changed.run, event), changed.run, endedAt);
      result = { status: 200, run: changed.run };
    });
    if (result.run) await writeRunLog(result.run, event);
    return result;
  }

  const actions = {
    pause: (run) => (run.status === "running" ? { run: { ...run, status: "paused" } } : { error: "Only a running run can pause." }),
    resume: (run) => {
      if (run.status !== "paused") return { error: "Only a paused run can resume." };
      // Tasks that came due while it was paused are taken once it runs again.
      setImmediate(() => deliverDue().catch(() => {}));
      return { run: { ...run, status: "running" } };
    },
    stop: (run) => (isActive(run) ? { run: { ...run, status: "stopped", turn: null, waitingOn: [], replyTo: null } } : { error: "The run has already stopped." }),
    restart: async (run) => {
      if (isLinked(run)) return { error: NO_BOARD_RESTART };
      // The agents start over: their nodes close, and the restarted run opens new sessions.
      await nodes.close(run.id);
      await nodes.clearTraces(run);
      await rm(join(await logFolder(run), PICTURES), { recursive: true, force: true });
      plans.forget(await logFolder(run));
      // A restart takes the workflow as it is now, and makes sure the environment's folder is still there.
      const workflow = (await readWorkflows()).find((item) => item.id === run.workflowId);
      if (!workflow?.startId) return { error: "The workflow is gone or has no start." };
      const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
      if (place) await mkdir(place.folder, { recursive: true });
      return { run: restartRun(run, await nodes.workflowOf({ ...run, workflow: definitionOf(workflow) })) };
    },
  };

  /**
   * Resolve a log group and an environment as a launch gives them: a saved one by id, or a new one by name. A new
   * environment a board's launch makes is marked with the board's id (`board`): it is the board's, not the person's,
   * and goes once no run uses it (`forgetBoardEnvironment`).
   */
  function resolvePlaces(logGroup, environment, logGroups, environments, boardId = null) {
    let group = logGroups.find((item) => item.id === logGroup?.id);
    if (!group) {
      if (typeof logGroup?.name !== "string" || !logGroup.name.trim()) return { error: "No such log group." };
      const groupName = freeName(logGroup.name, logGroups.map((item) => item.name));
      group = { id: randomUUID(), name: groupName, folder: join(logsRoot, folderName(groupName)), createdAt: new Date().toISOString() };
      logGroups.push(group);
    }
    let place = environments.find((item) => item.id === environment?.id);
    if (!place) {
      if (typeof environment?.name !== "string" || !environment.name.trim()) return { error: "No such environment." };
      const envName = freeName(environment.name, environments.map((item) => item.name));
      const folder = environment.folder ? toFolder(environment.folder) : join(environmentsRoot, folderName(envName));
      if (!folder) return { error: "The environment's folder must be an absolute path." };
      place = { id: randomUUID(), name: envName, folder, createdAt: new Date().toISOString(), ...(boardId ? { board: boardId } : {}) };
      environments.push(place);
    }
    return { group, place };
  }

  /** Change a run's name, log group, or environment; a run that moves to another folder opens its nodes again there. */
  async function editRun(id, body) {
    const { name, logGroup, environment } = body ?? {};
    if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > LIMITS.name)) return { status: 400, error: RUN_SHAPE };
    let result = null;
    let moved = false;
    let before = null;
    await serialize(async () => {
      const runs = await readRuns();
      const run = runs.find((item) => item.id === id);
      if (!run) {
        result = { status: 404, error: "No such run." };
        return;
      }
      const logGroups = await readLogGroups();
      const environments = await readEnvironments();
      const places = resolvePlaces(logGroup ?? { id: run.logGroupId }, environment ?? { id: run.environmentId }, logGroups, environments);
      if (places.error) {
        result = { status: 400, error: places.error };
        return;
      }
      await mkdir(places.place.folder, { recursive: true });
      moved = places.place.id !== run.environmentId;
      before = run;
      const changed = { ...run, name: name?.trim() ?? run.name, logGroupId: places.group.id, environmentId: places.place.id };
      await writeState(files.logGroups, { logGroups });
      await writeState(files.environments, { environments });
      await writeState(files.runs, { runs: runs.map((item) => (item.id === id ? changed : item)) });
      result = { status: 200, run: changed };
    });
    if (result.run && before.logGroupId !== result.run.logGroupId) {
      // The run's logs move to its new log group.
      const from = await logFolder(before);
      const to = await logFolder(result.run);
      if (await stat(from).then(() => true, () => false)) {
        await mkdir(dirname(to), { recursive: true });
        await rename(from, to).catch((error) => console.error("LittleWhale: could not move a run's logs.", error));
      }
    }
    if (result.run) await writeRunLog(result.run, "settings changed");
    if (moved) await nodes.close(id);
    if (result.run) await settle(result.run);
    return result;
  }

  /** Rename a log group or an environment; an environment may also point at another folder. */
  async function editNamed(kind, id, body) {
    const { name, folder } = body ?? {};
    if (name !== undefined && (typeof name !== "string" || !name.trim() || name.length > LIMITS.name)) return { status: 400, error: "The name is empty or too long." };
    let result = null;
    let movedFolder = false;
    await serialize(async () => {
      const file = kind === "log-groups" ? files.logGroups : files.environments;
      const key = kind === "log-groups" ? "logGroups" : "environments";
      const items = kind === "log-groups" ? await readLogGroups() : await readEnvironments();
      const item = items.find((entry) => entry.id === id);
      if (!item) {
        result = { status: 404, error: "Not found." };
        return;
      }
      const others = items.filter((entry) => entry.id !== id).map((entry) => entry.name);
      const changed = { ...item, name: name === undefined || name.trim() === item.name ? item.name : freeName(name, others) };
      if (kind === "log-groups" && changed.name !== item.name && item.folder === join(logsRoot, folderName(item.name))) {
        // The log group's folder follows its name.
        changed.folder = join(logsRoot, folderName(changed.name));
        const exists = await stat(item.folder).then(() => true, () => false);
        if (exists && (await stat(changed.folder).then(() => true, () => false))) {
          result = { status: 409, error: `${changed.folder} already exists.` };
          return;
        }
        if (exists) await rename(item.folder, changed.folder);
      }
      if (kind === "environments") {
        const typed = folder === undefined || folder === "" ? null : toFolder(folder);
        if (folder && !typed) {
          result = { status: 400, error: "The environment's folder must be an absolute path." };
          return;
        }
        const named = join(environmentsRoot, folderName(item.name));
        if (typed && typed !== item.folder) changed.folder = typed;
        else if (changed.name !== item.name && item.folder === named) {
          // A folder where the environment's name put it follows the new name.
          changed.folder = join(environmentsRoot, folderName(changed.name));
          const exists = await stat(item.folder).then(() => true, () => false);
          const taken = await stat(changed.folder).then(() => true, () => false);
          if (exists && taken) {
            result = { status: 409, error: `${changed.folder} already exists.` };
            return;
          }
          if (exists) await rename(item.folder, changed.folder);
        }
        await mkdir(changed.folder, { recursive: true });
        movedFolder = changed.folder !== item.folder;
      }
      await writeState(file, { [key]: items.map((entry) => (entry.id === id ? changed : entry)) });
      result = { status: 200, item: changed };
    });
    // Runs working in a folder that moved open their nodes again in the new one.
    if (movedFolder) {
      for (const run of await readRuns()) {
        if (run.environmentId !== id) continue;
        await nodes.close(run.id);
        await settle(run);
      }
    }
    return result;
  }

  /** The folders inside one, for choosing an environment's folder anywhere on the machine. */
  async function listFolders(value) {
    let path = toFolder(value || "~") ?? homedir();
    // A folder that does not exist yet opens at the nearest one that does.
    while (dirname(path) !== path && !(await stat(path).then((info) => info.isDirectory(), () => false))) path = dirname(path);
    try {
      const entries = await readdir(path, { withFileTypes: true });
      const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort((a, b) => a.localeCompare(b));
      return { status: 200, body: { path, parent: dirname(path) === path ? null : dirname(path), folders } };
    } catch {
      return { status: 404, body: { error: `${path} cannot be read.` } };
    }
  }

  /** The environment's files, newest first, with the ones the run wrote marked. */
  async function runFiles(run) {
    const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
    if (!place) return { folder: null, files: [] };
    const by = new Map();
    for (const nodeId of Object.keys(run.sessions ?? {}).concat(run.workflow.nodes.map((node) => node.id))) {
      for (const event of (await cachedTrace(await logFolder(run), nodeId)).events) {
        if (event.type !== "tool/call" || !WRITING_TOOLS.has(event.data?.name)) continue;
        let args;
        try {
          args = JSON.parse(event.data.arguments);
        } catch {
          continue;
        }
        for (const target of [args?.file_path, args?.filePath, args?.path].filter((item) => typeof item === "string")) {
          const rel = isAbsolute(target) ? relative(place.folder, target) : normalize(target);
          if (!rel.startsWith("..")) by.set(rel, [...new Set([...(by.get(rel) ?? []), nodeId])]);
        }
      }
    }
    const started = Date.parse(run.startedAt);
    const found = [];
    const walk = async (folder) => {
      let entries;
      try {
        entries = await readdir(folder, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (found.length >= MAX_FILES) return;
        const full = join(folder, entry.name);
        if (entry.isDirectory()) {
          if (!SKIPPED.has(entry.name)) await walk(full);
        } else if (entry.isFile()) {
          const info = await stat(full).catch(() => null);
          if (!info) continue;
          const path = relative(place.folder, full);
          found.push({ path, size: info.size, modifiedAt: info.mtime.toISOString(), changed: info.mtimeMs >= started || by.has(path), by: by.get(path) ?? [] });
        }
      }
    };
    await walk(place.folder);
    found.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    return { folder: place.folder, files: found };
  }

  /** Send one attachment of a run's messages. */
  async function sendAttachment(res, run, id) {
    const attachment = run.messages.concat(run.queue ?? []).flatMap((item) => item.attachments ?? []).find((item) => item.id === id);
    if (!attachment) {
      json(res, 404, { error: "No such attachment." });
      return;
    }
    try {
      const data = await readFile(join(await logFolder(run), "attachments", attachment.id));
      res.writeHead(200, { "content-type": attachment.kind === "image" ? attachment.mimeType : "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end(data);
    } catch {
      json(res, 404, { error: "No such attachment." });
    }
  }

  /**
   * Run a command a feature offers on a harness node of a run, opening the node when it is not open. A revert moves
   * the node's lead to a new session, which the run saves (onSession).
   */
  async function runNodeCommand(id, nodeId, body) {
    const run = (await readRuns()).find((item) => item.id === id);
    if (!run) return { status: 404, body: { error: "No such run." } };
    if (!run.workflow.nodes.some((item) => item.id === nodeId && item.kind === "harness")) return { status: 404, body: { error: "No such harness in this run." } };
    if (!isActive(run)) return { status: 409, body: { error: "The run has ended." } };
    const name = body?.name;
    if (!NODE_COMMANDS.includes(name)) return { status: 400, body: { error: `Name one of the commands: ${NODE_COMMANDS.join(", ")}.` } };
    const params = body?.params && typeof body.params === "object" && !Array.isArray(body.params) ? { ...body.params } : {};
    try {
      // A command about a session names the node's own unless it names another.
      if (["permission-mode", "plan-mode", "goal", "compact", "working-directory", "file-changes", "file-diff"].includes(name) || (name === "file-revert" && !params.undo)) {
        const entry = await nodes.ensureOpen(run, nodeId);
        if (typeof params.session !== "string" || !params.session) params.session = entry.node.session;
      }
      return { status: 200, body: { result: (await nodes.nodeCommand(run, nodeId, name, params)) ?? null } };
    } catch (error) {
      const status = error?.code === "BUSY" || error?.code === "REFUSED" || error?.code === "UNKNOWN_SESSION" ? 409 : error?.code === "INVALID_REQUEST" ? 400 : error?.code === "UNKNOWN_METHOD" || error?.code === "UNKNOWN_COMMAND" ? 404 : 409;
      return { status, body: { error: error?.message ?? String(error), code: error?.code ?? null } };
    }
  }

  /** Continue a harness node from another tool's transcript (a Claude Code or Codex JSONL). */
  async function importTranscript(id, nodeId, body) {
    const run = (await readRuns()).find((item) => item.id === id);
    if (!run) return { status: 404, body: { error: "No such run." } };
    if (typeof body?.transcript !== "string" || !body.transcript.trim()) return { status: 400, body: { error: 'Expected {"transcript": "<the JSONL of a Claude Code or Codex session>"}.' } };
    try {
      const imported = await nodes.importTranscript(run, nodeId, body.transcript);
      await changeRun(id, `transcript imported into ${nodeId}`, (latest) => harnessNotice(latest, nodeId, `This harness continues a conversation imported from ${imported.format === "codex" ? "Codex" : "Claude Code"}: ${imported.messages} messages${imported.dropped?.length ? `; left out: ${imported.dropped.map((item) => item.reason ?? item).join(", ")}` : ""}.`));
      return { status: 200, body: imported };
    } catch (error) {
      return { status: error?.code === "INVALID_REQUEST" ? 400 : 409, body: { error: error?.message ?? String(error) } };
    }
  }

  /** Send one file of a run's environment. */
  async function sendFile(res, run, path) {
    const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
    if (!place || typeof path !== "string" || !path || !inside(place.folder, path)) {
      json(res, 404, { error: "No such file." });
      return;
    }
    try {
      const data = await readFile(join(place.folder, path));
      const type = TYPES[extname(path).toLowerCase()] ?? (data.subarray(0, 8000).includes(0) ? "application/octet-stream" : "text/plain");
      // An SVG may hold scripts: opened alone, it runs in a sandbox, never in the Web's own origin.
      res.writeHead(200, { "content-type": type.startsWith("text/") || type === "application/json" ? `${type}; charset=utf-8` : type, "cache-control": "no-store", ...(type === "image/svg+xml" ? { "content-security-policy": "sandbox" } : {}) });
      res.end(data);
    } catch {
      json(res, 404, { error: "No such file." });
    }
  }

  const answerRun = (res, result) => json(res, result.status, result.run ? { ...result.run, activity: nodes.activityOf(result.run.id) } : { error: result.error });

  /**
   * The user writes: on their turn the message goes out, with `context` for the harnesses only; while harnesses
   * work, it waits in the queue.
   */
  async function message(id, text, context = "", given = null) {
    let attachments = [];
    if (given && (given.images?.length || given.files?.length)) {
      const run = (await readRuns()).find((item) => item.id === id);
      if (!run) return { status: 404, error: "No such run." };
      const stored = await storeAttachments(run, given);
      if (stored.error) return { status: 400, error: stored.error };
      attachments = stored.attachments;
    }
    const result = await changeRun(id, "message from the user", (run) => (run.turn ? sendFromUser(run, text, undefined, { context, attachments }) : queueMessage(run, text, undefined, { attachments })));
    if (result.run) await settle(result.run);
    return result;
  }

  /** Stop the working harnesses: their nodes stay open with their conversations, and the turn goes to the user. */
  async function interrupt(id) {
    const sessions = await nodes.interrupt(id);
    const result = await changeRun(id, "interrupted", (run) => {
      const stopped = interruptRun(run);
      if (stopped.error) return stopped;
      const kept = Object.fromEntries(Object.entries(sessions).filter(([, sessionId]) => sessionId));
      return { run: { ...stopped.run, sessions: { ...run.sessions, ...kept } } };
    });
    if (result.run) await settle(result.run);
    return result;
  }

  /** Send a queued message to the working harnesses now. */
  async function steer(id, queueId) {
    let steered = [];
    let text = "";
    const result = await changeRun(id, "steered", (run) => {
      const changed = steerMessage(run, queueId);
      if (changed.error) return changed;
      steered = changed.nodes;
      text = changed.run.messages.at(-1).text;
      return { run: changed.run };
    });
    if (result.run) {
      const reached = await Promise.all(steered.map((nodeId) => nodes.steer(id, nodeId, text)));
      // A harness that was not at work yet reads it with what it is sent.
      if (!reached.every(Boolean)) await settle(result.run);
    }
    return result;
  }

  /** A working harness tells its users how it is going, and goes on working. */
  const note = (id, nodeId, text) => changeRun(id, `note from ${nodeId}`, (run) => harnessNote(run, nodeId, text));

  /** Answer one of a run's interactions; the node it came from takes the answer at once. */
  async function answerInteraction(id, interactionId, body) {
    const run = (await readRuns()).find((item) => item.id === id);
    if (!run) return { status: 404, error: "No such run." };
    const asked = (run.interactions ?? []).find((item) => item.id === interactionId);
    if (!asked) return { status: 404, error: "No such question." };
    if (asked.outcome) return { status: 409, error: "This has already been answered or has closed." };
    const { response, error } = interactionResponse(asked, body);
    if (error) return { status: 400, error };
    let taken;
    try {
      taken = nodes.answer(id, asked.node, asked.engineId, response);
    } catch (failure) {
      return { status: 409, error: failure?.message ?? String(failure) };
    }
    if (!taken) return { status: 409, error: "The harness no longer waits for this answer." };
    const outcome = response.cancelled ? "cancelled" : asked.kind === "approval" ? (response.choice === "reject" ? "rejected" : "allowed") : "answered";
    return changeRun(id, `${asked.kind} answered`, (latest) => closeInteraction(latest, interactionId, outcome, response));
  }

  /** Set a run's outcome: once its harnesses have answered, it finishes. */
  const setOutcome = (id, outcome) => changeRun(id, "outcome set", (run) => (isActive(run) ? { run: { ...run, outcome } } : { error: "The run has ended." }));

  const handle = async function handle(req, res, path) {
    if (path === "/api/log-groups" && req.method === "GET") {
      json(res, 200, { logGroups: await readLogGroups() });
      return true;
    }
    if (path === "/api/environments" && req.method === "GET") {
      // A board's environments are its own, quiet as its runs are.
      json(res, 200, { environments: (await readEnvironments()).filter((item) => !item.board), root: environmentsRoot });
      return true;
    }
    const named = NAMED_ROUTE.exec(path);
    if (named && req.method === "PATCH") {
      const result = await editNamed(named[1], named[2], await readJson(req, MAX_RUN_BODY));
      json(res, result.status, result.item ?? { error: result.error });
      return true;
    }
    if (path === "/api/folders" && req.method === "GET") {
      const result = await listFolders(new URL(req.url, "http://x").searchParams.get("path"));
      json(res, result.status, result.body);
      return true;
    }
    if (path === "/api/schedules" && req.method === "GET") {
      const result = await listSchedules();
      json(res, result.status, result.body);
      return true;
    }
    const schedule = SCHEDULE_ROUTE.exec(path);
    if (schedule && req.method === "DELETE") {
      const started = await engine().catch(() => null);
      if (!started) json(res, 503, { error: "The engine could not start." });
      else json(res, 200, await started.cancelSchedule(schedule[1]));
      return true;
    }
    if (!path.startsWith("/api/runs")) return false;
    if (path === "/api/runs" && req.method === "GET") {
      json(res, 200, { runs: (await readRuns()).map((run) => ({ ...run, activity: nodes.activityOf(run.id) })) });
      return true;
    }
    if (path === "/api/runs" && req.method === "POST") {
      const result = await launch(await readJson(req, MAX_RUN_BODY));
      json(res, result.status, result.run ?? { error: result.error, ...(result.needsModel ? { needsModel: true, agents: result.agents } : {}) });
      return true;
    }
    const folderOf = RUN_ROUTE.exec(path);
    if (folderOf?.[2] === "folder" && req.method === "POST") {
      const result = await openFolder(req, folderOf[1]);
      json(res, result.status, result.body);
      return true;
    }
    // A board's run that has ended is kept with its board: it can be read, and anything else is refused.
    const runOfPath = /^\/api\/runs\/([a-f0-9-]{36})(?:\/|$)/.exec(path);
    if (runOfPath && req.method !== "GET" && (await endedWithBoard(runOfPath[1]))) {
      json(res, 409, { error: ENDED_WITH_BOARD });
      return true;
    }
    const route = RUN_ROUTE.exec(path);
    if (route && req.method === "GET" && !route[2]) {
      const run = await findRun(route[1]);
      json(res, run ? 200 : 404, run ? { ...run, activity: nodes.activityOf(run.id) } : { error: "No such run." });
      return true;
    }
    if (route && req.method === "DELETE" && !route[2]) {
      const deleted = (await readRuns()).find((run) => run.id === route[1]);
      await nodes.close(route[1]);
      // The traces of the nodes' earlier conversations go with the run; its other logs stay.
      if (deleted) await nodes.forgetConversations(deleted).catch((error) => console.error("LittleWhale: could not remove a run's earlier conversations.", error));
      await serialize(async () => {
        const runs = await readRuns();
        await writeState(files.runs, { runs: runs.filter((run) => run.id !== route[1]) });
      });
      json(res, 200, { deleted: route[1] });
      return true;
    }
    if (route && req.method === "PATCH" && !route[2]) {
      const result = await editRun(route[1], await readJson(req, MAX_RUN_BODY));
      json(res, result.status, result.run ? { ...result.run, activity: nodes.activityOf(result.run.id) } : { error: result.error });
      return true;
    }
    if (route && req.method === "GET" && ["trace", "files", "file", "insight", "plan", "live", "interactions", "attachment", "page", "pictures", "picture"].includes(route[2])) {
      const run = await findRun(route[1]);
      if (!run) {
        json(res, 404, { error: "No such run." });
        return true;
      }
      const query = new URL(req.url, "http://x").searchParams;
      if (route[2] === "trace") json(res, 200, { events: /^[\w-]+$/.test(query.get("node") ?? "") ? (await cachedTrace(await logFolder(run), query.get("node"))).events : [] });
      else if (route[2] === "insight") json(res, 200, await insight(run));
      else if (route[2] === "plan") json(res, 200, { nodes: await plansOf(run, query.getAll("seen")) });
      else if (route[2] === "interactions") json(res, 200, { interactions: openInteractions(run) });
      else if (route[2] === "live") {
        const live = {};
        for (const node of run.workflow.nodes.filter((item) => item.kind === "harness")) live[node.id] = nodes.live(run.id, node.id);
        json(res, 200, { nodes: live });
      }
      else if (route[2] === "files") json(res, 200, await runFiles(run));
      else if (route[2] === "pictures") json(res, 200, { pictures: (await cachedPictures(await logFolder(run))).slice(Math.max(0, Number.parseInt(query.get("after") ?? "", 10) || 0)) });
      else if (route[2] === "picture") await sendPicture(res, run, query.get("file"));
      else if (route[2] === "attachment") await sendAttachment(res, run, query.get("id"));
      else if (route[2] === "page" && query.has("message")) await sendPresentedPage(res, run, query.get("message"), Number.parseInt(query.get("file") ?? "", 10));
      else if (route[2] === "page") await sendPage(res, run, query.get("id") ?? "");
      else await sendFile(res, run, query.get("path"));
      return true;
    }
    if (route && req.method === "POST" && ["pause", "resume", "restart", "stop", "messages"].includes(route[2])) {
      const body = route[2] === "messages" ? await readJson(req, MAX_MESSAGE_BODY) : null;
      const result = route[2] === "messages" ? await message(route[1], body?.text, "", { images: body?.images ?? [], files: body?.files ?? [] }) : await changeRun(route[1], route[2], actions[route[2]]);
      // A paused run takes no scheduled task; resumed, it takes what came due meanwhile.
      if (result.run && (route[2] === "pause" || route[2] === "resume")) nodes.holdSchedules(route[1], route[2] === "pause");
      if (result.run && route[2] !== "messages") await settle(result.run);
      answerRun(res, result);
      return true;
    }
    if (route && req.method === "POST" && route[2] === "interrupt") {
      answerRun(res, await interrupt(route[1]));
      return true;
    }
    const featureCommand = NODE_COMMAND_ROUTE.exec(path);
    if (featureCommand && req.method === "POST") {
      const body = await readJson(req, featureCommand[3] === "import" ? MAX_TRANSCRIPT_BODY : MAX_RUN_BODY);
      const result = featureCommand[3] === "import" ? await importTranscript(featureCommand[1], featureCommand[2], body) : await runNodeCommand(featureCommand[1], featureCommand[2], body);
      json(res, result.status, result.body);
      return true;
    }
    const command = NODE_ROUTE.exec(path);
    if (command && req.method === "POST") {
      const result = await nodeCommand(command[1], command[2], command[3], await readJson(req, MAX_RUN_BODY));
      json(res, result.status, result.run ? { ...result.run, activity: nodes.activityOf(result.run.id) } : { error: result.error });
      return true;
    }
    const interaction = INTERACTION_ROUTE.exec(path);
    if (interaction && req.method === "POST") {
      answerRun(res, await answerInteraction(interaction[1], interaction[2], await readJson(req, MAX_RUN_BODY)));
      return true;
    }
    const queued = QUEUE_ROUTE.exec(path);
    if (queued && ((req.method === "POST" && queued[3]) || (req.method === "DELETE" && !queued[3]))) {
      answerRun(res, queued[3] ? await steer(queued[1], queued[2]) : await changeRun(queued[1], "queued message dropped", (run) => unqueue(run, queued[2])));
      return true;
    }
    json(res, 404, { error: "Not found" });
    return true;
  };
  handle.closeAll = () => nodes.closeAll();
  // Before a reset to factory defaults deletes the home folder: stop every run and forget what was read from it.
  handle.reset = async () => {
    await nodes.closeAll();
    traces.clear();
  };
  // What the Workflow Creator Wizard drives: it launches its workflow's run and talks through it. A board also
  // hears its runs change (`onChange`), and reads them in short (`readBoardRuns`) and one by id (`findRun`).
  /** Stop a run as its Stop button does: `{ run }`, or `{ error }` with why it cannot. */
  async function stop(id) {
    const result = await changeRun(id, "stop", actions.stop);
    if (!result.run) return { error: result.error };
    await settle(result.run);
    return { run: result.run };
  }

  Object.assign(handle, { launch, stop, message, note, setOutcome, readRuns, readEnvironments, activityOf: (id) => nodes.activityOf(id), readLogGroups, onChange, readBoardRuns, findRun });
  return handle;
}
