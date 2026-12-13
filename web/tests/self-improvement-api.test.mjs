// The Self-Improvement launcher's API, with the provider, the runtime, the file system, git, npm, and the clock
// replaced by stand-ins: no command runs and no engine starts.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { test } from "node:test";
import { SELF_IMPROVEMENT } from "../builtins.mjs";
import { CLONED_MARKER, MIN_CONTEXT, PLACES, READY_MARKER, SETUP_TIMEOUT, modelProblems, nodeSystem, selfImprovementApi } from "../self-improvement-api.mjs";

const HOME = "/home/someone/.littlewhale";
const SOURCE = "/code/LittleWhale";
const FOLDER = join(HOME, "environments", "littlewhale-self-improvement");
const LOG = join(HOME, "self-improvement", "setup.log");
const PROVIDER = { id: "11111111-1111-4111-8111-111111111111", kind: "custom", name: "Local", baseURL: "http://localhost:1/v1", api: "openai" };
const MODEL = { id: "qwen3", name: "Qwen3", vendor: "Qwen", contextWindow: 40960, tools: true };
const CHOICE = { providerId: PROVIDER.id, modelId: "qwen3" };

test("a model needs a context window of 32K tokens and tool calls", () => {
  assert.equal(MIN_CONTEXT, 32000);
  assert.deepEqual(modelProblems({ contextWindow: 32768, tools: true }), []);
  assert.match(modelProblems({ contextWindow: 16384, tools: true })[0], /16,384 tokens; Self-Improvement needs at least 32,000/);
  assert.match(modelProblems({ contextWindow: 131072, tools: false })[0], /does not call tools/);
  assert.match(modelProblems({ contextWindow: 131072, tools: null, reason: "HTTP 500" })[0], /could not be confirmed\. HTTP 500/);
});

/** A deferred promise, to hold a command while the test looks. */
function later() {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

/**
 * The API over stand-ins that record what they are asked: a file system of paths, a command runner whose answers
 * the test sets per command, and the runs API.
 */
function fakeLauncher({ model = MODEL, files = [`${SOURCE}/.git/HEAD`], runs = [], environments = [], logGroups = [], answers = {}, home = HOME, launch, keep = null, overrides = {} } = {}) {
  const paths = new Map(files.map((path) => [path, ""]));
  const commands = [];
  const launched = [];
  const saved = { model: null };
  const system = {
    exists: async (path) => [...paths.keys()].some((item) => item === path || item.startsWith(`${path}/`)),
    list: async (folder) => {
      const inside = [...paths.keys()].filter((item) => item.startsWith(`${folder}/`)).map((item) => item.slice(folder.length + 1).split("/")[0]);
      return inside.length || paths.has(folder) ? [...new Set(inside)] : null;
    },
    read: async (path) => paths.get(path) ?? null,
    write: async (path, text) => void paths.set(path, text),
    append: async (path, text) => void paths.set(path, (paths.get(path) ?? "") + text),
    run: async (command, args, options) => {
      commands.push({ command, args, options });
      const answer = await (answers[command] ?? (() => ({ code: 0, tail: "" })))(args, options);
      if (command === "git" && answer.code === 0) paths.set(`${args.at(-1)}/.git/HEAD`, "");
      return answer;
    },
    now: () => new Date(2026, 11, 13, 9, 5),
    ...overrides,
  };
  const runsApi = {
    readRuns: async () => runs,
    readLogGroups: async () => logGroups,
    readEnvironments: async () => environments,
    activityOf: () => ({}),
    launch: async (body) => {
      launched.push(body);
      if (launch) return launch(body);
      const run = { id: "44444444-4444-4444-8444-444444444444", workflowId: body.workflowId, status: "running", name: body.name };
      runs.unshift(run);
      return { status: 201, run };
    },
  };
  const handle = selfImprovementApi({
    json: (res, status, value) => Object.assign(res, { status, value }),
    readJson: async (req) => req.body ?? null,
    runs: runsApi,
    home,
    source: SOURCE,
    readProviders: async () => [PROVIDER],
    readModel: async () => saved.model,
    setModel: async (value) => keep ?? { options: { model: (saved.model = value) } },
    check: async () => ({ online: true, models: [model] }),
    probe: async () => ({ tools: true, contextWindow: null, reason: null }),
    system,
  });
  const call = async (method, path, body) => {
    const res = {};
    await handle({ method, body }, res, path);
    return res;
  };
  return { call, handle, paths, commands, launched, saved, runs };
}

const ready = [`${SOURCE}/.git/HEAD`, `${FOLDER}/.git/HEAD`, `${FOLDER}/.git/${CLONED_MARKER}`, `${FOLDER}/${READY_MARKER}`];

test("the check refuses a small window and a model that does not call tools", async () => {
  const small = fakeLauncher({ model: { ...MODEL, contextWindow: 16384 } });
  const answer = await small.call("POST", "/api/self-improvement/check", CHOICE);
  assert.equal(answer.status, 200);
  assert.equal(answer.value.ok, false);
  assert.match(answer.value.problems[0], /16,384 tokens/);
  const started = await small.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(started.status, 400);
  assert.deepEqual(small.commands, []);
  assert.deepEqual(small.launched, []);

  const silent = fakeLauncher({ model: { ...MODEL, tools: false } });
  assert.match((await silent.call("POST", "/api/self-improvement/check", CHOICE)).value.problems[0], /does not call tools/);
  assert.equal((await silent.call("POST", "/api/self-improvement/check", { providerId: 1 })).status, 400);
});

test("a start with a ready working copy launches at once in its log group and environment", async () => {
  const launcher = fakeLauncher({ files: ready });
  const state = (await launcher.call("GET", "/api/self-improvement")).value;
  assert.deepEqual(state, {
    run: null,
    model: null,
    source: SOURCE,
    workingCopy: { folder: FOLDER, ready: true },
    pullRequests: join(HOME, "pull-requests"),
    preparing: null,
    minContext: 32000,
  });
  const started = await launcher.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(started.status, 201);
  assert.equal(started.value.run.workflowId, SELF_IMPROVEMENT.workflowId);
  assert.deepEqual(launcher.commands, []);
  assert.equal(launcher.saved.model.modelId, "qwen3");
  const [body] = launcher.launched;
  assert.equal(body.workflowId, SELF_IMPROVEMENT.workflowId);
  assert.equal(body.name, "Self-Improvement 2026-12-13 09:05");
  assert.deepEqual(body.logGroup, { name: "Self-Improvement" });
  assert.deepEqual(body.environment, { name: "LittleWhale Self-Improvement", folder: FOLDER });
  assert.equal(Object.keys(body).length, 4, "the workflow starts at its harness: nothing else is sent");
  assert.equal(PLACES.environment, "LittleWhale Self-Improvement");
});

test("a launch refused for its model says why, and a model that cannot be kept stops the start", async () => {
  const needsModel = { status: 409, error: "Self-Improvement has agents without a model (Improvement Coordinator). Choose the model they run on.", needsModel: true, agents: ["Improvement Coordinator"] };
  const refused = await fakeLauncher({ files: ready, launch: async () => needsModel }).call("POST", "/api/self-improvement", CHOICE);
  assert.deepEqual([refused.status, refused.value.error], [409, needsModel.error]);
  const busy = await fakeLauncher({ files: ready, launch: async () => ({ status: 409, error: "This workflow already has a run in progress." }) }).call("POST", "/api/self-improvement", CHOICE);
  assert.deepEqual([busy.status, busy.value.error], [409, "Self-Improvement is already running."]);
  const unkept = fakeLauncher({ files: ready, keep: { error: "The model is not well formed." } });
  const answer = await unkept.call("POST", "/api/self-improvement", CHOICE);
  assert.deepEqual([answer.status, answer.value.error], [400, "The model is not well formed."]);
  assert.deepEqual(unkept.launched, [], "nothing is launched");
});

test("a saved log group and environment are found by name and by folder", async () => {
  const launcher = fakeLauncher({
    files: ready,
    logGroups: [{ id: "g1", name: "Self-Improvement" }],
    environments: [{ id: "e0", name: "LittleWhale Self-Improvement", folder: "/elsewhere" }, { id: "e1", name: "Renamed", folder: FOLDER }],
  });
  assert.equal((await launcher.call("POST", "/api/self-improvement", CHOICE)).status, 201);
  assert.deepEqual(launcher.launched[0].logGroup, { id: "g1" });
  assert.deepEqual(launcher.launched[0].environment, { id: "e1" });
});

test("a start without a working copy clones the source, sets it up, marks it ready, then launches", async () => {
  const launcher = fakeLauncher();
  const started = await launcher.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(started.status, 202);
  assert.equal(started.value.preparing.step, "clone");
  await launcher.handle.idle();
  assert.deepEqual(
    launcher.commands.map(({ command, args }) => [command, args]),
    [
      ["git", ["clone", SOURCE, FOLDER]],
      ["npm", ["run", "setup"]],
    ],
  );
  const [clone, setup] = launcher.commands;
  assert.equal(setup.options.cwd, FOLDER);
  assert.equal(setup.options.timeout, SETUP_TIMEOUT);
  assert.equal(SETUP_TIMEOUT, 20 * 60 * 1000);
  // The commands are argument lists, never a shell string.
  for (const { command, args, options } of [clone, setup]) {
    assert.match(command, /^(git|npm)$/);
    assert.ok(args.every((arg) => typeof arg === "string"));
    assert.equal(options.shell, undefined);
    assert.equal(options.log, LOG);
  }
  assert.ok(launcher.paths.has(`${FOLDER}/.git/${CLONED_MARKER}`), "the copy is marked complete once the clone succeeded");
  assert.ok(launcher.paths.has(`${FOLDER}/${READY_MARKER}`), "the working copy is marked ready");
  assert.match(launcher.paths.get(`${FOLDER}/.git/info/exclude`), /^\.littlewhale\/$/m, "LittleWhale's own folder stays out of every change");
  assert.equal(launcher.launched.length, 1);
  const state = (await launcher.call("GET", "/api/self-improvement")).value;
  assert.equal(state.preparing, null);
  assert.equal(state.workingCopy.ready, true);
  assert.equal(state.run.workflowId, SELF_IMPROVEMENT.workflowId);
});

test("a failed setup is reported with its last lines and its log, and a second start tries again", async () => {
  let failing = true;
  const launcher = fakeLauncher({ answers: { npm: async () => (failing ? { code: 1, tail: "line 1\nsh: pnpm: command not found" } : { code: 0, tail: "" }) } });
  assert.equal((await launcher.call("POST", "/api/self-improvement", CHOICE)).status, 202);
  await launcher.handle.idle();
  const failed = (await launcher.call("GET", "/api/self-improvement")).value;
  assert.equal(failed.preparing.step, "setup");
  assert.match(failed.preparing.error, /npm run setup/);
  assert.match(failed.preparing.error, /pnpm: command not found/);
  assert.ok(failed.preparing.error.includes(LOG));
  assert.equal(failed.workingCopy.ready, false);
  assert.deepEqual(launcher.launched, []);

  failing = false;
  const again = await launcher.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(again.status, 202);
  assert.equal(again.value.preparing.step, "setup", "the code is already copied");
  assert.equal(again.value.preparing.error, undefined);
  await launcher.handle.idle();
  assert.deepEqual(launcher.commands.map(({ command }) => command), ["git", "npm", "npm"]);
  assert.equal(launcher.launched.length, 1);
  assert.equal((await launcher.call("GET", "/api/self-improvement")).value.preparing, null);
});

test("a setup that does not finish in time is reported", async () => {
  const launcher = fakeLauncher({ answers: { npm: async () => ({ code: null, timedOut: true, tail: "building…" }) } });
  await launcher.call("POST", "/api/self-improvement", CHOICE);
  await launcher.handle.idle();
  assert.match((await launcher.call("GET", "/api/self-improvement")).value.preparing.error, /20 minutes/);
});

test("a folder that holds something else is refused and left alone", async () => {
  const launcher = fakeLauncher({ files: [`${SOURCE}/.git/HEAD`, `${FOLDER}/notes.txt`] });
  const started = await launcher.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(started.status, 409);
  assert.match(started.value.error, /already holds other files/);
  assert.ok(started.value.error.includes(FOLDER));
  assert.deepEqual(launcher.commands, []);
  assert.deepEqual([...launcher.paths.keys()], [`${SOURCE}/.git/HEAD`, `${FOLDER}/notes.txt`]);
});

test("an empty folder is cloned into", async () => {
  const launcher = fakeLauncher({ files: [`${SOURCE}/.git/HEAD`, FOLDER] });
  assert.equal((await launcher.call("POST", "/api/self-improvement", CHOICE)).status, 202);
  await launcher.handle.idle();
  assert.equal(launcher.commands[0].command, "git");
});

test("a start waits while its run or a preparation is in progress", async () => {
  const running = fakeLauncher({ files: ready, runs: [{ id: "r1", workflowId: SELF_IMPROVEMENT.workflowId, status: "paused" }] });
  assert.equal((await running.call("POST", "/api/self-improvement", CHOICE)).status, 409);
  assert.equal((await running.call("GET", "/api/self-improvement")).value.run.id, "r1");
  assert.deepEqual(running.launched, []);

  const held = later();
  const preparing = fakeLauncher({ answers: { git: () => held.promise } });
  assert.equal((await preparing.call("POST", "/api/self-improvement", CHOICE)).status, 202);
  assert.equal((await preparing.call("GET", "/api/self-improvement")).value.preparing.step, "clone");
  assert.equal((await preparing.call("POST", "/api/self-improvement", CHOICE)).status, 409);
  held.resolve({ code: 0, tail: "" });
  await preparing.handle.idle();
  assert.equal(preparing.launched.length, 1);
});

test("a source folder without git history is refused", async () => {
  const launcher = fakeLauncher({ files: [`${SOURCE}/AGENTS.md`] });
  const started = await launcher.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(started.status, 400);
  assert.equal(started.value.error, "LittleWhale's source folder is not a git repository, so there is no code history to start from or to deliver branches to.");
  assert.deepEqual(launcher.commands, []);
  assert.equal(launcher.saved.model, null);
});

test("two starts at once: one prepares, the other waits", async () => {
  const held = later();
  const launcher = fakeLauncher({ answers: { git: () => held.promise } });
  const answers = await Promise.all([launcher.call("POST", "/api/self-improvement", CHOICE), launcher.call("POST", "/api/self-improvement", CHOICE)]);
  assert.deepEqual(answers.map(({ status }) => status).sort(), [202, 409]);
  held.resolve({ code: 0, tail: "" });
  await launcher.handle.idle();
  assert.deepEqual(launcher.commands.map(({ command }) => command), ["git", "npm"]);
  assert.equal(launcher.launched.length, 1);
  assert.equal((await launcher.call("GET", "/api/self-improvement")).value.preparing, null);
});

test("a copy whose clone did not complete is refused, named, and left alone", async () => {
  const files = [`${SOURCE}/.git/HEAD`, `${FOLDER}/.git/HEAD`];
  const launcher = fakeLauncher({ files });
  const started = await launcher.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(started.status, 409);
  assert.match(started.value.error, /incomplete copy/);
  assert.ok(started.value.error.includes(FOLDER));
  assert.deepEqual(launcher.commands, []);
  assert.deepEqual([...launcher.paths.keys()], files);
});

test("a failed clone is reported, and the next start clones again", async () => {
  let failing = true;
  const launcher = fakeLauncher({ answers: { git: async () => (failing ? { code: 128, tail: "fatal: could not read" } : { code: 0, tail: "" }) } });
  await launcher.call("POST", "/api/self-improvement", CHOICE);
  await launcher.handle.idle();
  const failed = (await launcher.call("GET", "/api/self-improvement")).value.preparing;
  assert.equal(failed.step, "clone");
  assert.match(failed.error, /git clone .* failed with exit code 128/);
  failing = false;
  assert.equal((await launcher.call("POST", "/api/self-improvement", CHOICE)).value.preparing.step, "clone");
  await launcher.handle.idle();
  assert.deepEqual(launcher.commands.map(({ command }) => command), ["git", "git", "npm"]);
  assert.equal(launcher.launched.length, 1);
});

test("a launch refused or thrown after the preparation is reported as the launch step", async () => {
  const refused = fakeLauncher({ launch: async () => ({ status: 404, error: "No such workflow." }) });
  await refused.call("POST", "/api/self-improvement", CHOICE);
  await refused.handle.idle();
  const one = (await refused.call("GET", "/api/self-improvement")).value;
  assert.equal(one.preparing.step, "launch");
  assert.match(one.preparing.error, /ready, but the run could not be launched: No such workflow\./);
  assert.equal(one.workingCopy.ready, true);

  const thrown = fakeLauncher({ launch: async () => Promise.reject(new Error("disk full")) });
  await thrown.call("POST", "/api/self-improvement", CHOICE);
  await thrown.handle.idle();
  const two = (await thrown.call("GET", "/api/self-improvement")).value.preparing;
  assert.equal(two.step, "launch");
  assert.match(two.error, /could not be launched: disk full/);
  assert.doesNotMatch(two.error, /setup\.log/);
});

test("a file where the working copy's folder should be is refused with a sentence", async () => {
  const notADirectory = Object.assign(new Error("ENOTDIR: not a directory"), { code: "ENOTDIR" });
  const launcher = fakeLauncher({ files: [`${SOURCE}/.git/HEAD`, FOLDER], overrides: { list: async () => Promise.reject(notADirectory) } });
  const started = await launcher.call("POST", "/api/self-improvement", CHOICE);
  assert.equal(started.status, 409);
  assert.ok(started.value.error.includes(FOLDER));
  assert.deepEqual(launcher.commands, []);
});

test("a relative home is made absolute before any command runs", async () => {
  const launcher = fakeLauncher({ home: "home-rel" });
  const state = (await launcher.call("GET", "/api/self-improvement")).value;
  assert.ok(isAbsolute(state.workingCopy.folder));
  await launcher.call("POST", "/api/self-improvement", CHOICE);
  await launcher.handle.idle();
  const [clone] = launcher.commands;
  assert.ok(isAbsolute(clone.args.at(-1)) && isAbsolute(clone.options.cwd));
});

test("a reset stops the preparation's command and forgets it; the stopped chain launches nothing", async () => {
  const held = later();
  let signal;
  const launcher = fakeLauncher({
    answers: {
      git: (args, options) => {
        signal = options.signal;
        return held.promise;
      },
    },
  });
  assert.equal((await launcher.call("POST", "/api/self-improvement", CHOICE)).status, 202);
  const reset = launcher.handle.reset();
  assert.equal(signal.aborted, true, "the running command is told to stop");
  held.resolve({ code: null, tail: "" });
  await reset;
  assert.equal((await launcher.call("GET", "/api/self-improvement")).value.preparing, null);
  assert.deepEqual(launcher.commands.map(({ command }) => command), ["git"]);
  assert.deepEqual(launcher.launched, []);
});

// The real command runner, on Node.js itself: no git and no npm.
async function scratch() {
  const folder = await mkdtemp(join(tmpdir(), "lw-self-improvement-"));
  return { folder, log: join(folder, "setup.log"), done: () => rm(folder, { recursive: true, force: true }) };
}

test("the runner passes arguments verbatim, without a shell, and keeps the log and the tail", async () => {
  const place = await scratch();
  try {
    const odd = "a b; echo $HOME `id` | cat";
    const result = await nodeSystem.run(process.execPath, ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", odd], { cwd: place.folder, timeout: 10_000, log: place.log });
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.tail.trim()), [odd]);
    assert.ok((await readFile(place.log, "utf8")).includes(JSON.stringify([odd])));
    const failed = await nodeSystem.run(process.execPath, ["-e", "console.error('broken'); process.exit(3)"], { cwd: place.folder, timeout: 10_000, log: place.log });
    assert.equal(failed.code, 3);
    assert.equal(failed.timedOut, false);
    assert.match(failed.tail, /broken/);
  } finally {
    await place.done();
  }
});

test("the runner reports a command that cannot start, and a log it cannot write, without crashing", async () => {
  const place = await scratch();
  try {
    const missing = await nodeSystem.run("littlewhale-no-such-command", [], { cwd: place.folder, timeout: 10_000, log: place.log });
    assert.equal(missing.code, null);
    assert.match(missing.error, /ENOENT/);
    const unwritable = await nodeSystem.run(process.execPath, ["-e", "console.log('hi')"], { cwd: place.folder, timeout: 10_000, log: join(place.folder, "missing", "setup.log") });
    assert.equal(unwritable.code, 0);
    assert.match(unwritable.logError, /ENOENT/);
  } finally {
    await place.done();
  }
});

test("the runner's time limit ends the command and what it started, even when they hold its output open", async () => {
  const place = await scratch();
  try {
    // The command starts a program that shares its output and outlives it, as npm starts pnpm.
    const script = `const { spawn } = require("node:child_process");
      const child = spawn(process.execPath, ["-e", "console.log('child ' + process.pid); setInterval(() => {}, 1000)"], { stdio: "inherit" });
      process.on("SIGTERM", () => process.exit(143));
      setInterval(() => {}, 1000);`;
    const began = Date.now();
    const result = await nodeSystem.run(process.execPath, ["-e", script], { cwd: place.folder, timeout: 800, log: place.log });
    assert.ok(Date.now() - began < 5000, `answered after ${Date.now() - began} ms`);
    assert.equal(result.timedOut, true);
    const pid = Number(/child (\d+)/.exec(result.tail)?.[1]);
    assert.ok(pid > 0, "the program it started wrote its pid");
    await new Promise((done) => setTimeout(done, 300));
    assert.throws(() => process.kill(pid, 0), /ESRCH/, "the program it started was ended too");
  } finally {
    await place.done();
  }
});

test("the runner stops a command when told to", async () => {
  const place = await scratch();
  try {
    const controller = new AbortController();
    const running = nodeSystem.run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { cwd: place.folder, timeout: 60_000, log: place.log, signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    const result = await running;
    assert.equal(result.timedOut, false);
    assert.equal(result.stopped, true);
  } finally {
    await place.done();
  }
});

test("the system lists folders and says whether paths exist", async () => {
  const place = await scratch();
  try {
    await writeFile(join(place.folder, "a.txt"), "a");
    assert.deepEqual(await nodeSystem.list(place.folder), ["a.txt"]);
    assert.equal(await nodeSystem.list(join(place.folder, "none")), null);
    assert.equal(await nodeSystem.exists(join(place.folder, "a.txt")), true);
    assert.equal(await nodeSystem.exists(join(place.folder, "none")), false);
  } finally {
    await place.done();
  }
});
