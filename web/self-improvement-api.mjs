// Self-Improvement: launched once, the predefined Self-Improvement workflow (workflows/littlewhale/self-improvement)
// runs until the user stops it, improving LittleWhale itself one change at a time: its harness finds an improvement,
// checks the open pull requests, implements it test-first, tests it, publishes it as an internal pull request, and
// starts the next cycle. Like the Workflow Wizard (wizard-api.mjs) it starts from LittleWhale's code and a model the
// user picks; unlike it, it works in a working copy, a clone of the source folder's repository in an environment of
// its own, so that its agents never change the folder the server and the person use. The engine's pull-requests
// feature starts each change from the source repository's code and delivers each branch back into it.
//   GET  /api/self-improvement          {run, model, source, workingCopy: {folder, ready}, pullRequests, preparing,
//                                       minContext}: its run in progress, else its latest (null when none); the
//                                       model last chosen; the source folder; the working copy; the folder of the
//                                       pull requests' records; the preparation in progress or failed (null, or
//                                       {step: "clone" | "setup" | "launch", startedAt, error?}); the smallest window
//   POST /api/self-improvement/check    {providerId, modelId} -> {ok, contextWindow, tools, problems, model}
//   POST /api/self-improvement          start it from {providerId, modelId}: 201 {run} when the working copy is
//                                       ready; else 202 {preparing}, and the run is launched once it is
// The git and npm commands run on the server with its own environment, never through a shell. See web/README.md,
// "Self-Improvement".
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { access, appendFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { SELF_IMPROVEMENT, SOURCE_ROOT } from "./builtins.mjs";
import { isModelChoice, modelChecker, modelProblems as problemsOf } from "./model-check.mjs";
import { checkProvider, probeModel } from "./model-listing.mjs";
import { isActive } from "./public/run.js";

/**
 * The smallest context window, in tokens, of a model that runs Self-Improvement: its coder agent reads code, the
 * tests, and command output in one window, and a smaller one fills before a change is done.
 */
export const MIN_CONTEXT = 32_000;
/** The longest `npm run setup` may take in the working copy: it installs the vendored workspace and builds it. */
export const SETUP_TIMEOUT = 20 * 60 * 1000;
/** The file in the working copy that says it was copied and set up. */
export const READY_MARKER = ".littlewhale/self-improvement-ready";
/** The file in the working copy's `.git` that says the clone completed: a `.git` without it is a half-made copy. */
export const CLONED_MARKER = "littlewhale-cloned";
/**
 * The log group and the environment its runs use, found by name (the log group) or by folder (the environment), or
 * made; and the working copy's folder in the home's environments, named without spaces since models write shell
 * commands with it.
 */
export const PLACES = { logGroup: "Self-Improvement", environment: "LittleWhale Self-Improvement", folder: "littlewhale-self-improvement" };
const REQUIREMENTS = { minContext: MIN_CONTEXT, who: "Self-Improvement", why: "Self-Improvement's agents work through tools" };
const NOT_A_REPOSITORY = "LittleWhale's source folder is not a git repository, so there is no code history to start from or to deliver branches to.";
/** Lines of a failed command's output that its error quotes. */
const TAIL_LINES = 12;

/** Whether a model can run Self-Improvement, from what is known of it. */
export const modelProblems = (known) => problemsOf(known, REQUIREMENTS);

/** Self-Improvement's run to show: the one in progress, else the latest. */
export const selfImprovementRun = (runs) => {
  const mine = runs.filter((run) => run.workflowId === SELF_IMPROVEMENT.workflowId);
  return mine.find(isActive) ?? mine[0] ?? null;
};

/** "2026-12-13 09:05", in local time, for the run's name. */
const stamp = (date) => {
  const two = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
};

/** The last lines of a command's output. */
const lastLines = (text) => String(text ?? "").trimEnd().split("\n").slice(-TAIL_LINES).join("\n");

/** How long a stopped command's programs have to end after SIGTERM before they get SIGKILL. */
const KILL_GRACE = 5000;
/**
 * How long a command that exited may keep its output open (through a program it started) before the runner stops
 * reading it and answers.
 */
const CLOSE_GRACE = 1000;
/** Commands get a process group of their own, so that a time limit or a reset ends everything they started. */
const GROUPS = process.platform !== "win32";

/**
 * The system as the launcher uses it: files and folders, the clock, and commands, which run without a shell, with
 * the server's environment, their output appended to `log`. A command answers `{code, timedOut, stopped, error?,
 * logError?, tail}`: its exit code (null when it did not exit by itself), whether it ran out of time or was stopped
 * through `signal`, why it could not start, why its log could not be written, and its output's last lines. Running
 * out of time or being stopped ends the command's whole process group: SIGTERM, then SIGKILL after `KILL_GRACE`.
 */
export const nodeSystem = {
  exists: (path) => access(path).then(() => true, () => false),
  list: (folder) => readdir(folder).catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error))),
  read: (path) => readFile(path, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error))),
  write: async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  },
  append: async (path, text) => {
    await mkdir(dirname(path), { recursive: true });
    await appendFile(path, text);
  },
  now: () => new Date(),
  run: (command, args, { cwd, timeout, log, signal }) =>
    new Promise((resolve) => {
      let logError = null;
      const out = createWriteStream(log, { flags: "a" });
      out.on("error", (error) => (logError ??= error.message));
      let tail = "";
      const keep = (chunk) => {
        if (!logError) out.write(chunk);
        tail = (tail + chunk.toString()).slice(-8192);
      };
      let failed = null;
      let timedOut = false;
      let stopped = false;
      let done = false;
      let child;
      try {
        child = spawn(command, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"], detached: GROUPS });
      } catch (error) {
        out.end(() => resolve({ code: null, timedOut, stopped, error: error.message, logError, tail }));
        return;
      }
      const kill = (sig) => {
        try {
          if (GROUPS && child.pid) process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {
          // The group has ended already.
        }
      };
      const stop = () => {
        if (stopped || done) return;
        stopped = true;
        kill("SIGTERM");
        setTimeout(() => kill("SIGKILL"), KILL_GRACE).unref();
      };
      const timer = timeout ? setTimeout(() => ((timedOut = true), stop()), timeout) : null;
      if (signal?.aborted) stop();
      signal?.addEventListener("abort", stop, { once: true });
      let grace = null;
      const finish = (code) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearTimeout(grace);
        signal?.removeEventListener("abort", stop);
        child.stdout?.destroy();
        child.stderr?.destroy();
        const result = { code, timedOut, stopped: stopped && !timedOut, error: failed, logError, tail };
        if (logError) {
          out.destroy();
          resolve(result);
        } else out.end(() => resolve({ ...result, logError }));
      };
      child.stdout.on("data", keep);
      child.stderr.on("data", keep);
      child.once("error", (error) => {
        failed = error.message;
        finish(null);
      });
      child.once("exit", (code) => (grace = setTimeout(() => finish(code), CLOSE_GRACE)));
      child.once("close", (code) => finish(code));
    }),
};

/**
 * The Self-Improvement API, over the runs API (`runs`). It gets what the server shares: how it reads a request body
 * and answers, the home folder, the source folder, the providers (with keys), and how the model is kept: the server
 * keeps it as the Self-Improvement workflow's option, which every Self-Improvement agent, having no model of its own,
 * runs on; `system` is how it touches the machine (`nodeSystem` by default).
 */
export function selfImprovementApi({ json, readJson, runs, home: givenHome, source = SOURCE_ROOT.replace(/\/$/, ""), readProviders, readModel = async () => null, setModel, probe = probeModel, check = checkProvider, system = nodeSystem }) {
  // Commands run in other folders: every path they get is absolute.
  const home = resolve(givenHome);
  const folder = join(home, "environments", PLACES.folder);
  const log = join(home, "self-improvement", "setup.log");
  const checkModel = modelChecker({ readProviders, requirements: REQUIREMENTS, probe, check });
  /** The preparation in progress or failed: null, or {step, startedAt, error?}. Kept until the next start. */
  let preparing = null;
  let preparation = Promise.resolve();
  /** A start is being handled: a second one waits, so that two never prepare the same folder. */
  let starting = false;
  /** Which preparation is current: a reset or a later start makes an earlier chain inert. */
  let generation = 0;
  /** Stops the current preparation's command. */
  let abort = null;

  const isReady = async () => (await system.exists(join(folder, ".git"))) && (await system.exists(join(folder, READY_MARKER)));
  const isCloned = () => system.exists(join(folder, ".git", CLONED_MARKER));

  /** Launch the run in its log group and environment; the workflow starts at its harness, so nothing else is sent. */
  async function launch() {
    const group = (await runs.readLogGroups()).find((item) => item.name === PLACES.logGroup);
    const place = (await runs.readEnvironments()).find((item) => item.folder === folder);
    const launched = await runs.launch({
      workflowId: SELF_IMPROVEMENT.workflowId,
      name: `Self-Improvement ${stamp(system.now())}`,
      logGroup: group ? { id: group.id } : { name: PLACES.logGroup },
      environment: place ? { id: place.id } : { name: PLACES.environment, folder },
    });
    if (launched.run) return { status: 201, run: launched.run };
    // A 409 is a run in progress, but when the launch asks for the model: then its own sentence says why.
    return { status: launched.status, error: launched.status === 409 && !launched.needsModel ? "Self-Improvement is already running." : launched.error };
  }

  /**
   * Copy the code when it is not there, set it up, mark it ready, then launch the run. Only the current chain
   * (`mine`) writes `preparing`, the log, or the working copy, or launches.
   */
  async function prepare(mine, signal) {
    const current = () => mine === generation;
    /** One step: the command, and on failure the sentence that says what failed and where to look. */
    async function step(name, what, command, args, options) {
      if (!current()) return false;
      preparing = { step: name, startedAt: system.now().toISOString() };
      await system.append(log, `${system.now().toISOString()} ${what}: ${command} ${args.join(" ")}\n`);
      const result = await system.run(command, args, { ...options, log, signal });
      if (!current()) return false;
      if (result.code === 0) return true;
      const why = result.error ? `could not start (${result.error})` : result.timedOut ? `did not finish in ${options.timeout / 60_000} minutes` : `failed with exit code ${result.code ?? "none"}`;
      const tail = lastLines(result.tail);
      const where = result.logError ? `Its output could not be written to ${log} (${result.logError}).` : `The whole output is in ${log}.`;
      preparing = { ...preparing, error: `${what} (${command} ${args.join(" ")}) ${why}.${tail ? `\n\n${tail}\n\n` : " "}${where}` };
      return false;
    }
    await system.write(log, "");
    if (!(await system.exists(join(folder, ".git")))) {
      if (!(await step("clone", "Copying the code", "git", ["clone", source, folder], { cwd: home, timeout: SETUP_TIMEOUT }))) return;
      await system.write(join(folder, ".git", CLONED_MARKER), `${system.now().toISOString()}\n`);
    }
    if (!(await step("setup", "Installing its dependencies", "npm", ["run", "setup"], { cwd: folder, timeout: SETUP_TIMEOUT }))) return;
    if (!current()) return;
    // LittleWhale's own folder in the working copy is never part of a change.
    const exclude = join(folder, ".git", "info", "exclude");
    const excluded = (await system.read(exclude)) ?? "";
    if (!/^\.littlewhale\/$/m.test(excluded)) await system.write(exclude, `${excluded}${excluded && !excluded.endsWith("\n") ? "\n" : ""}.littlewhale/\n`);
    await system.write(join(folder, READY_MARKER), `${system.now().toISOString()}\n`);
    if (!current()) return;
    preparing = { step: "launch", startedAt: system.now().toISOString() };
    const launched = await launch().catch((error) => ({ error: error.message }));
    if (!current()) return;
    preparing = launched.run ? null : { ...preparing, error: `The working copy is ready, but the run could not be launched: ${launched.error}` };
  }

  /** Forget the preparation and stop its command: for a reset, before the home folder is deleted. */
  function reset() {
    generation += 1;
    abort?.abort();
    abort = null;
    preparing = null;
    return preparation;
  }

  async function start(body) {
    if (!isModelChoice(body)) return { status: 400, error: 'Expected {"providerId", "modelId"}.' };
    if (starting || (preparing && !preparing.error)) return { status: 409, error: "The working copy is being prepared." };
    starting = true;
    try {
      return await begin(body);
    } finally {
      starting = false;
    }
  }

  async function begin(body) {
    const at = generation;
    const current = selfImprovementRun(await runs.readRuns());
    if (current && isActive(current)) return { status: 409, error: "Self-Improvement is already running." };
    if (!(await system.exists(join(source, ".git")))) return { status: 400, error: NOT_A_REPOSITORY };
    const checked = await checkModel(body.providerId, body.modelId);
    if (!checked.ok) return { status: checked.status ?? 400, error: checked.problems.join(" ") };
    const kept = await setModel(checked.model);
    if (kept?.error) return { status: 400, error: kept.error };
    if (at !== generation) return { status: 409, error: "LittleWhale was reset while Self-Improvement was starting. Start it again." };
    if (await isReady()) {
      preparing = null;
      return launch();
    }
    const cloned = await system.exists(join(folder, ".git"));
    if (cloned && !(await isCloned())) {
      return { status: 409, error: `The folder ${folder} holds an incomplete copy of LittleWhale's code: copying it did not finish. Delete the folder, then start again; LittleWhale never deletes it.` };
    }
    if (!cloned) {
      const entries = await system.list(folder).catch((error) => (error.code === "ENOTDIR" ? null : Promise.reject(error)));
      if (entries === null && (await system.exists(folder))) {
        return { status: 409, error: `${folder} is a file, not a folder with a copy of LittleWhale's code. Move or delete it, then start again; LittleWhale never deletes it.` };
      }
      if (entries?.length) {
        return { status: 409, error: `The folder ${folder} already holds other files and is not a copy of LittleWhale's code. Move or delete what it holds, then start again; LittleWhale never empties it.` };
      }
    }
    if (at !== generation) return { status: 409, error: "LittleWhale was reset while Self-Improvement was starting. Start it again." };
    const mine = ++generation;
    const controller = new AbortController();
    abort = controller;
    preparing = { step: cloned ? "setup" : "clone", startedAt: system.now().toISOString() };
    preparation = prepare(mine, controller.signal).catch((error) => {
      if (mine === generation) preparing = { ...preparing, error: `Preparing the working copy failed: ${error.message}. The output so far is in ${log}.` };
    });
    return { status: 202, preparing };
  }

  const withActivity = (run) => run && { ...run, activity: runs.activityOf(run.id) };

  async function handle(req, res, path) {
    if (path === "/api/self-improvement" && req.method === "GET") {
      json(res, 200, {
        run: withActivity(selfImprovementRun(await runs.readRuns())),
        model: await readModel(),
        source,
        workingCopy: { folder, ready: await isReady() },
        pullRequests: join(home, "pull-requests"),
        preparing,
        minContext: MIN_CONTEXT,
      });
      return true;
    }
    if (path === "/api/self-improvement/check" && req.method === "POST") {
      const body = await readJson(req);
      if (!isModelChoice(body)) {
        json(res, 400, { error: 'Expected {"providerId", "modelId"}.' });
        return true;
      }
      const { status, ...result } = await checkModel(body.providerId, body.modelId);
      json(res, 200, result);
      return true;
    }
    if (path === "/api/self-improvement" && req.method === "POST") {
      const result = await start(await readJson(req));
      json(res, result.status, result.run ? { run: withActivity(result.run) } : result.preparing ? { preparing: result.preparing } : { error: result.error });
      return true;
    }
    return false;
  }

  /** Resolves once the preparation in progress, if any, has ended: for tests. */
  handle.idle = () => preparation;
  handle.reset = reset;
  return handle;
}
