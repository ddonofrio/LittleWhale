// Runs of workflows, their log groups, and their environments, kept in runs.json, log-groups.json, and
// environments.json in the LittleWhale home folder. web/public/run.js holds the rules of a run.
// The harnesses of a run work on DeepSeek Harness through runtime/runner.mjs: whenever a run is running and waits on
// harnesses that are not working yet, they are sent what they have to work on.
//   GET    /api/runs                       {runs: [...]}, newest first, each with `activity`: what its working
//                                          harnesses are doing
//   POST   /api/runs                       launch one from {workflowId, name, logGroup, environment}; logGroup is
//                                          {id} of a saved one or {name} of a new one; environment is {id} or
//                                          {name, folder}, with the folder <home>/environments/<name> by default
//   POST   /api/runs/<id>/pause|resume|restart|stop
//   POST   /api/runs/<id>/messages        the user whose turn it is writes {text}
//   DELETE /api/runs/<id>                 forget one
//   GET    /api/log-groups                 {logGroups: [...]}
//   GET    /api/environments               {environments: [...], root}: root is where new environments go
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { LIMITS, folderName, freeName, harnessAnswer, inputFor, isActive, normalizeRun, restartRun, sendFromUser, startState } from "./public/run.js";
import { normalizeWorkflow } from "./public/workflow.js";
import { createRunner } from "./runtime/runner.mjs";

const RUN_ROUTE = /^\/api\/runs\/([a-f0-9-]{36})(?:\/(pause|resume|restart|stop|messages))?$/;
const UUID = /^[a-f0-9-]{36}$/;
const MAX_RUN_BODY = 64 * 1024;
const RUN_SHAPE =
  'Expected {"workflowId": "...", "name": "Review 2026-12-09 12:00", "logGroup": {"id": "..."} or {"name": "..."}, "environment": {"id": "..."} or {"name": "...", "folder": "/absolute/path"}}.';

/**
 * The runs API. It gets what the server shares: its home folder, how it reads a request body and answers, writes a
 * state file, serializes updates (`serialize`), reads the saved workflows, and gathers what the runtime needs
 * (`runtimeContext`: harnesses, swarms, agents, providers with their keys, prompts, and tool ids).
 */
export function runsApi({ home, readJson, json, writeState, serialize, readWorkflows, runtimeContext }) {
  const files = { runs: join(home, "runs.json"), logGroups: join(home, "log-groups.json"), environments: join(home, "environments.json") };
  const environmentsRoot = join(home, "environments");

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
  const readLogGroups = async () => (await readList(files.logGroups, "logGroups")).filter(isNamed);
  const readEnvironments = async () =>
    (await readList(files.environments, "environments")).filter((item) => isNamed(item) && typeof item.folder === "string" && isAbsolute(item.folder));
  const readRuns = async () => (await readList(files.runs, "runs")).map((run) => normalizeRun(run, normalizeWorkflow)).filter(Boolean);

  const runner = createRunner({
    home,
    context: async () => ({ ...(await runtimeContext()), environments: await readEnvironments() }),
    onAnswer: async (runId, nodeId, answer) => {
      const result = await changeRun(runId, (run) => {
        const answered = harnessAnswer(run, nodeId, answer.text, new Date().toISOString(), { error: answer.error });
        if (answered.error) return answered;
        const sessions = answer.sessionId ? { ...run.sessions, [nodeId]: answer.sessionId } : run.sessions;
        return { run: { ...answered.run, sessions } };
      });
      if (result.run) await settle(result.run);
    },
  });

  /** Set every harness the run waits on to work, unless it already does; close the runtimes of a run that ended. */
  async function settle(run) {
    if (run.status === "stopped" || run.status === "finished") {
      await runner.close(run.id);
      return;
    }
    if (run.status !== "running") return;
    for (const nodeId of run.waitingOn) if (!runner.busy(run.id, nodeId)) runner.send(run, nodeId, inputFor(run, nodeId));
  }

  // Runs that were running when the server stopped go on where they were.
  readRuns()
    .then((runs) => runs.forEach((run) => settle(run)))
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
      let group = logGroups.find((item) => item.id === logGroup.id);
      if (!group) {
        if (typeof logGroup.name !== "string" || !logGroup.name.trim()) {
          result = { status: 400, error: "No such log group." };
          return;
        }
        group = { id: randomUUID(), name: freeName(logGroup.name, logGroups.map((item) => item.name)), createdAt: new Date().toISOString() };
        logGroups.push(group);
      }
      const environments = await readEnvironments();
      let place = environments.find((item) => item.id === environment.id);
      if (!place) {
        if (typeof environment.name !== "string" || !environment.name.trim()) {
          result = { status: 400, error: "No such environment." };
          return;
        }
        const envName = freeName(environment.name, environments.map((item) => item.name));
        const folder = environment.folder ? toFolder(environment.folder) : join(environmentsRoot, folderName(envName));
        if (!folder) {
          result = { status: 400, error: "The environment's folder must be an absolute path." };
          return;
        }
        place = { id: randomUUID(), name: envName, folder, createdAt: new Date().toISOString() };
        environments.push(place);
      }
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
      };
      await writeState(files.logGroups, { logGroups });
      await writeState(files.environments, { environments });
      await writeState(files.runs, { runs: [run, ...runs] });
      result = { status: 201, run };
    });
    if (result.run) await settle(result.run);
    return result;
  }

  /** Apply `change` to one run; it returns {run} or {error}. */
  async function changeRun(id, change) {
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
    return result;
  }

  const actions = {
    pause: (run) => (run.status === "running" ? { run: { ...run, status: "paused" } } : { error: "Only a running run can pause." }),
    resume: (run) => (run.status === "paused" ? { run: { ...run, status: "running" } } : { error: "Only a paused run can resume." }),
    stop: (run) => (isActive(run) ? { run: { ...run, status: "stopped", turn: null, waitingOn: [], replyTo: null } } : { error: "The run has already stopped." }),
    restart: async (run) => {
      // The agents start over: their runtimes close, and the restarted run opens new sessions.
      await runner.close(run.id);
      // A restart takes the workflow as it is now, and makes sure the environment's folder is still there.
      const workflow = (await readWorkflows()).find((item) => item.id === run.workflowId);
      if (!workflow?.startId) return { error: "The workflow is gone or has no start." };
      const place = (await readEnvironments()).find((item) => item.id === run.environmentId);
      if (place) await mkdir(place.folder, { recursive: true });
      return { run: restartRun(run, workflow) };
    },
  };

  const handle = async function handle(req, res, path) {
    if (path === "/api/log-groups" && req.method === "GET") {
      json(res, 200, { logGroups: await readLogGroups() });
      return true;
    }
    if (path === "/api/environments" && req.method === "GET") {
      json(res, 200, { environments: await readEnvironments(), root: environmentsRoot });
      return true;
    }
    if (!path.startsWith("/api/runs")) return false;
    if (path === "/api/runs" && req.method === "GET") {
      json(res, 200, { runs: (await readRuns()).map((run) => ({ ...run, activity: runner.activityOf(run.id) })) });
      return true;
    }
    if (path === "/api/runs" && req.method === "POST") {
      const result = await launch(await readJson(req, MAX_RUN_BODY));
      json(res, result.status, result.run ?? { error: result.error });
      return true;
    }
    const route = RUN_ROUTE.exec(path);
    if (route && req.method === "DELETE" && !route[2]) {
      await runner.close(route[1]);
      await serialize(async () => {
        const runs = await readRuns();
        await writeState(files.runs, { runs: runs.filter((run) => run.id !== route[1]) });
      });
      json(res, 200, { deleted: route[1] });
      return true;
    }
    if (route && req.method === "POST" && route[2]) {
      const body = route[2] === "messages" ? await readJson(req, MAX_RUN_BODY) : null;
      const change = route[2] === "messages" ? (run) => sendFromUser(run, body?.text) : actions[route[2]];
      const result = await changeRun(route[1], change);
      if (result.run) await settle(result.run);
      json(res, result.status, result.run ? { ...result.run, activity: runner.activityOf(result.run.id) } : { error: result.error });
      return true;
    }
    json(res, 404, { error: "Not found" });
    return true;
  };
  handle.closeAll = () => runner.closeAll();
  return handle;
}
