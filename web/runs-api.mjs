// Runs of workflows, their log groups, and their environments, kept in runs.json, log-groups.json, and
// environments.json in the LittleWhale home folder. web/public/run.js holds the rules of a run.
// What a run puts out goes in its log group's folder, <home>/logs/<log group>/<run id>/: run.json (the run as it is
// now, its chat included), events.jsonl (what happened to it, one line each), and <node>.trace.jsonl (the session
// events of each harness node's agents). Logs will grow; for now they hold what the run's views need.
// The harnesses of a run work on the engine through run-nodes.mjs: whenever a run is running and waits on harnesses
// that are not working yet, they are sent what they have to work on. A run holds the approvals and questions its
// harnesses ask, open until answered, and the notes and notices the engine gives about them, as messages.
//   GET    /api/runs                       {runs: [...]}, newest first, each with `activity`: what its working
//                                          harnesses are doing
//   POST   /api/runs                       launch one from {workflowId, name, logGroup, environment}; logGroup is
//                                          {id} of a saved one or {name} of a new one; environment is {id} or
//                                          {name, folder}, with the folder <home>/environments/<name> by default
//   POST   /api/runs/<id>/pause|resume|restart|stop
//   POST   /api/runs/<id>/messages        the user whose turn it is writes {text}; while harnesses work, it is queued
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
//   DELETE /api/runs/<id>                 forget one
//   GET    /api/log-groups                 {logGroups: [...]}
//   PATCH  /api/log-groups/<id>            rename one: {name}
//   GET    /api/environments               {environments: [...], root}: root is where new environments go
//   PATCH  /api/environments/<id>          rename one or point it at another folder: {name, folder}; a folder left
//                                          where its name put it follows the new name
//   GET    /api/folders?path=<p>           {path, parent, folders}: the folders in one, for choosing an environment
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import {
  LIMITS,
  closeInteraction,
  folderName,
  freeName,
  harnessAnswer,
  harnessNote,
  harnessNotice,
  inputFor,
  interactionResponse,
  interruptRun,
  isActive,
  nodeMessage,
  normalizeRun,
  openInteraction,
  openInteractions,
  queueMessage,
  restartRun,
  sendFromUser,
  startState,
  steerMessage,
  unqueue,
} from "./public/run.js";
import { normalizeWorkflow } from "./public/workflow.js";
import { createRunNodes } from "./run-nodes.mjs";
import { readTrace } from "./trace-log.mjs";
import { agentTree, contextTotals, emptyStats, sumContexts, traceStats } from "./public/trace-stats.js";

const RUN_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})(?:\/(pause|resume|restart|stop|interrupt|messages|trace|files|file|insight|live|interactions))?$/;
const INTERACTION_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})\/interactions\/(x\d{1,6})$/;
const NODE_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})\/nodes\/([\w-]{1,64})\/(message|stop)$/;
const QUEUE_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})\/queue\/(q\d{1,6})(\/steer)?$/;
const NAMED_ROUTE = /^\/api\/(log-groups|environments)\/([a-f0-9-]{36})$/;
/** Files listed of an environment, at most, and folders not walked. */
const MAX_FILES = 2000;
const SKIPPED = new Set([".git", "node_modules", ".venv", "__pycache__"]);
const TYPES = { ".txt": "text/plain", ".md": "text/plain", ".json": "application/json", ".html": "text/plain", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf" };
/** Tools whose arguments name a file they write. */
const WRITING_TOOLS = new Set(["write", "edit", "apply_patch", "str_replace_editor", "write_file", "edit_file"]);
const UUID = /^[a-f0-9-]{36}$/;
const MAX_RUN_BODY = 64 * 1024;
const RUN_SHAPE =
  'Expected {"workflowId": "...", "name": "Review 2026-12-09 12:00", "logGroup": {"id": "..."} or {"name": "..."}, "environment": {"id": "..."} or {"name": "...", "folder": "/absolute/path"}}.';

/** Whether `path`, relative to `folder`, stays inside it. */
function inside(folder, path) {
  if (isAbsolute(path)) return false;
  const full = resolve(folder, path);
  return full.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);
}

/**
 * The runs API. It gets what the server shares: its home folder, how it reads a request body and answers, writes a
 * state file, serializes updates (`serialize`), reads the saved workflows, its engine (`engine`, a function that
 * resolves with it), and gathers what a harness's definition needs (`runtimeContext`: harnesses, swarms, agents,
 * providers with their keys, prompts, tool ids, saved model settings, the environment, and the providers' listings).
 */
export function runsApi({ home, readJson, json, writeState, serialize, readWorkflows, runtimeContext, engine }) {
  const files = { runs: join(home, "runs.json"), logGroups: join(home, "log-groups.json"), environments: join(home, "environments.json") };
  const environmentsRoot = join(home, "environments");
  const logsRoot = join(home, "logs");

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
    const path = join(folder, `${nodeId}.trace.jsonl`);
    const info = await stat(path).catch(() => null);
    if (!info) return { events: [], insight: null };
    const kept = traces.get(path);
    if (kept && kept.size === info.size && kept.mtime === info.mtimeMs) return kept;
    const fresh = { size: info.size, mtime: info.mtimeMs, events: await readTrace(folder, nodeId), insight: null };
    traces.set(path, fresh);
    return fresh;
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
    return { stats: all.length ? traceStats(all) : emptyStats(), context: sumContexts(Object.values(nodes).map((node) => node.context)), nodes };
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

  const nodes = createRunNodes({
    engine,
    logFolder,
    context: async () => ({ ...(await runtimeContext()), environments: await readEnvironments() }),
    onAnswer: async (runId, nodeId, answer) => {
      const result = await changeRun(runId, `answer from ${nodeId}${answer.error ? " (error)" : ""}`, (run) => {
        const answered = harnessAnswer(run, nodeId, answer.text, new Date().toISOString(), { error: answer.error, stopped: answer.stopped });
        if (answered.error) return answered;
        const sessions = answer.sessionId ? { ...run.sessions, [nodeId]: answer.sessionId } : run.sessions;
        return { run: { ...answered.run, sessions } };
      });
      if (result.run) await settle(result.run);
    },
    // The session a node opened on is saved at once, so a restarted server continues it.
    onSession: (runId, nodeId, sessionId) =>
      changeRun(runId, `session of ${nodeId}`, (run) => ({ run: run.sessions?.[nodeId] === sessionId ? run : { ...run, sessions: { ...run.sessions, [nodeId]: sessionId } } })),
    onInteraction: (runId, nodeId, request) => changeRun(runId, `${request.kind} from ${nodeId}`, (run) => openInteraction(run, nodeId, request)),
    onInteractionClosed: (runId, nodeId, engineId, outcome) =>
      changeRun(runId, `${outcome} interaction of ${nodeId}`, (run) => {
        const asked = (run.interactions ?? []).findLast((item) => item.node === nodeId && item.engineId === engineId);
        return asked ? closeInteraction(run, asked.id, outcome) : { run };
      }),
    onNotice: (runId, nodeId, { level, text }) => changeRun(runId, `notice about ${nodeId}`, (run) => harnessNotice(run, nodeId, text, { level })),
  });

  /** Set every harness the run waits on to work, unless it already does; close the nodes of a run that ended. */
  async function settle(run) {
    if (run.status === "stopped" || run.status === "finished") {
      await nodes.close(run.id);
      return;
    }
    if (run.status !== "running") return;
    for (const nodeId of run.waitingOn) if (!nodes.busy(run.id, nodeId)) nodes.send(run, nodeId, inputFor(run, nodeId));
  }

  /** The interactions a run held when the server stopped can no longer be answered: they close as cancelled. */
  const cancelStale = (run) =>
    openInteractions(run).reduce(async (previous, asked) => {
      const current = await previous;
      const result = await changeRun(run.id, "interaction cancelled by a restart", (latest) => closeInteraction(latest, asked.id, "cancelled"));
      return result.run ?? current;
    }, Promise.resolve(run));

  // Runs that were running when the server stopped go on where they were.
  readRuns()
    .then((runs) => Promise.all(runs.map(async (run) => settle(await cancelStale(run)))))
    .catch((error) => console.error("LittleWhale: could not resume the runs.", error));

  /** A folder the user typed: "~/" is their home folder; anything else must be an absolute path. */
  function toFolder(value) {
    if (typeof value !== "string" || !value.trim() || value.length > LIMITS.folder) return null;
    const folder = value.trim().replace(/^~(?=$|\/)/, homedir());
    return isAbsolute(folder) ? normalize(folder) : null;
  }

  async function launch(body) {
    const { workflowId, name, logGroup, environment } = body ?? {};
    const workflow = (await readWorkflows()).find((item) => item.id === workflowId);
    if (!workflow) return { status: 404, error: "No such workflow." };
    if (!workflow.startId) return { status: 400, error: "The workflow has no start." };
    if (typeof name !== "string" || !name.trim() || name.length > LIMITS.name) return { status: 400, error: RUN_SHAPE };
    if (!logGroup || typeof logGroup !== "object" || !environment || typeof environment !== "object") return { status: 400, error: RUN_SHAPE };

    let result = null;
    await serialize(async () => {
      const runs = await readRuns();
      if (runs.some((run) => run.workflowId === workflowId && isActive(run))) {
        result = { status: 409, error: "This workflow already has a run in progress." };
        return;
      }
      const logGroups = await readLogGroups();
      const environments = await readEnvironments();
      const places = resolvePlaces(logGroup, environment, logGroups, environments);
      if (places.error) {
        result = { status: 400, error: places.error };
        return;
      }
      const { group, place } = places;
      await mkdir(place.folder, { recursive: true });
      const run = {
        id: randomUUID(),
        workflowId,
        name: name.trim(),
        logGroupId: group.id,
        environmentId: place.id,
        status: "running",
        startedAt: new Date().toISOString(),
        workflow,
        ...startState(workflow),
        messages: [],
        sessions: {},
        queue: [],
        interactions: [],
        outcome: null,
      };
      await writeState(files.logGroups, { logGroups });
      await writeState(files.environments, { environments });
      await writeState(files.runs, { runs: [run, ...runs] });
      result = { status: 201, run };
    });
    if (result.run) {
      await writeRunLog(result.run, "launched");
      await settle(result.run);
    }
    return result;
  }

  /** Apply `change` to one run, logged as `event`; it returns {run} or {error}. */
  async function changeRun(id, event, change) {
    let result = null;
    await serialize(async () => {
      const runs = await readRuns();
      const run = runs.find((item) => item.id === id);
      if (!run) {
        result = { status: 404, error: "No such run." };
        return;
      }
      const changed = await change(run);
      if (changed.error) {
        result = { status: 409, error: changed.error };
        return;
      }
      await writeState(files.runs, { runs: runs.map((item) => (item.id === id ? changed.run : item)) });
      result = { status: 200, run: changed.run };
    });
    if (result.run) await writeRunLog(result.run, event);
    return result;
  }

  const actions = {
    pause: (run) => (run.status === "running" ? { run: { ...run, status: "paused" } } : { error: "Only a running run can pause." }),
    resume: (run) => (run.status === "paused" ? { run: { ...run, status: "running" } } : { error: "Only a paused run can resume." }),
    stop: (run) => (isActive(run) ? { run: { ...run, status: "stopped", turn: null, waitingOn: [], replyTo: null } } : { error: "The run has already stopped." }),
    restart: async (run) => {
      // The agents start over: their nodes close, and the restarted run opens new sessions.
      await nodes.close(run.id);
      await nodes.clearTraces(run);
      // A restart takes the workflow as it is now, and makes sure the environment's folder is still there.
      const workflow = (await readWorkflows()).find((item) => item.id === run.workflowId);
      if (!workflow?.startId) return { error: "The workflow is gone or has no start." };
      const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
      if (place) await mkdir(place.folder, { recursive: true });
      return { run: restartRun(run, workflow) };
    },
  };

  /** Resolve a log group and an environment as a launch gives them: a saved one by id, or a new one by name. */
  function resolvePlaces(logGroup, environment, logGroups, environments) {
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
      place = { id: randomUUID(), name: envName, folder, createdAt: new Date().toISOString() };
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
      res.writeHead(200, { "content-type": type.startsWith("text/") || type === "application/json" ? `${type}; charset=utf-8` : type, "cache-control": "no-store" });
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
  async function message(id, text, context = "") {
    const result = await changeRun(id, "message from the user", (run) => (run.turn ? sendFromUser(run, text, undefined, { context }) : queueMessage(run, text)));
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
      json(res, 200, { environments: await readEnvironments(), root: environmentsRoot });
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
    if (!path.startsWith("/api/runs")) return false;
    if (path === "/api/runs" && req.method === "GET") {
      json(res, 200, { runs: (await readRuns()).map((run) => ({ ...run, activity: nodes.activityOf(run.id) })) });
      return true;
    }
    if (path === "/api/runs" && req.method === "POST") {
      const result = await launch(await readJson(req, MAX_RUN_BODY));
      json(res, result.status, result.run ?? { error: result.error });
      return true;
    }
    const route = RUN_ROUTE.exec(path);
    if (route && req.method === "DELETE" && !route[2]) {
      await nodes.close(route[1]);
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
    if (route && req.method === "GET" && ["trace", "files", "file", "insight", "live", "interactions"].includes(route[2])) {
      const run = (await readRuns()).find((item) => item.id === route[1]);
      if (!run) {
        json(res, 404, { error: "No such run." });
        return true;
      }
      const query = new URL(req.url, "http://x").searchParams;
      if (route[2] === "trace") json(res, 200, { events: /^[\w-]+$/.test(query.get("node") ?? "") ? (await cachedTrace(await logFolder(run), query.get("node"))).events : [] });
      else if (route[2] === "insight") json(res, 200, await insight(run));
      else if (route[2] === "interactions") json(res, 200, { interactions: openInteractions(run) });
      else if (route[2] === "live") {
        const live = {};
        for (const node of run.workflow.nodes.filter((item) => item.kind === "harness")) live[node.id] = nodes.live(run.id, node.id);
        json(res, 200, { nodes: live });
      }
      else if (route[2] === "files") json(res, 200, await runFiles(run));
      else await sendFile(res, run, query.get("path"));
      return true;
    }
    if (route && req.method === "POST" && ["pause", "resume", "restart", "stop", "messages"].includes(route[2])) {
      const body = route[2] === "messages" ? await readJson(req, MAX_RUN_BODY) : null;
      const result = route[2] === "messages" ? await message(route[1], body?.text) : await changeRun(route[1], route[2], actions[route[2]]);
      if (result.run && route[2] !== "messages") await settle(result.run);
      answerRun(res, result);
      return true;
    }
    if (route && req.method === "POST" && route[2] === "interrupt") {
      answerRun(res, await interrupt(route[1]));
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
  // What the Workflow Creator Wizard drives: it launches its workflow's run and talks through it.
  Object.assign(handle, { launch, message, note, setOutcome, readRuns, readEnvironments, activityOf: (id) => nodes.activityOf(id), readLogGroups });
  return handle;
}
