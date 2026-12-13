// The code family's `python` through the public API: a program that prints, the files it creates, the session's
// packages folder, arguments that break the schema, a failing program, the code screen and the OS sandbox, the
// result cap and the call's time-out, and a machine without Python.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** A harness whose lead makes the calls given, then answers. */
function run(t, steps, spec = {}) {
  return harness(t, { agents: [{ tools: ["python"] }], script: [...steps, say("Done.")], ...spec });
}

/** Each tool result the lead's model read, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1));

const python = (code) => call("python", { code });

test("python runs code in the environment and the model reads what it printed", async (t) => {
  covers(t, "tool.python:valid");
  const h = await run(t, [python("import os\nprint('sum', 2 + 3)\nprint(open('data.txt').read().strip(), os.getcwd())")], { files: { "data.txt": "whale" } });
  await h.send("Run it.");
  const result = h.lastToolResult();
  assert.equal(result.name, "python");
  assert.equal(result.error, false);
  assert.match(result.text, /^sum 5\nwhale /);
  assert.match(result.text, new RegExp((await realpath(h.folder)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("the files a python run creates reach the client as a show event, and its scratch script is gone", async (t) => {
  covers(t, "tool.python:created-files");
  const h = await run(t, [python("open('report.csv', 'w').write('a,b\\n1,2\\n')\nimport os\nos.makedirs('out', exist_ok=True)\nopen('out/plot.png', 'wb').write(b'png')\nprint('written')")]);
  await h.send("Write files.");
  assert.match(h.lastToolResult().text, /^written/);
  const [show] = h.eventsOf("show");
  assert.equal(show.what, "file");
  assert.equal(show.session, h.node.session);
  const root = await realpath(h.folder);
  assert.deepEqual(show.files, [
    { path: join(root, "out", "plot.png"), mediaType: "image/png", description: null, size: 3 },
    { path: join(root, "report.csv"), mediaType: "text/csv", description: null, size: 8 },
  ]);
  const files = Object.keys(await h.files());
  assert.ok(files.includes("report.csv"));
  assert.equal(files.filter((path) => path.includes("littlewhale_exec_")).length, 0);
});

test("a session's packages folder is where pip installs and what the code imports from", async (t) => {
  covers(t, "tool.python:packages");
  const h = await run(t, [
    python("import os\ntarget = os.environ['PIP_TARGET']\nopen(os.path.join(target, 'whalelib.py'), 'w').write('NAME = \"orca\"\\n')\nprint(target)"),
    python("import whalelib\nprint(whalelib.NAME)"),
  ]);
  await h.send("Install and import.");
  const [first, second] = resultsOf(h);
  assert.match(first.text, new RegExp(`/\\.littlewhale/python-packages/${h.node.session}\\n?$`));
  assert.equal(second.text.trim(), "orca");
});

test("python without its code comes back as an error naming the argument", async (t) => {
  covers(t, "tool.python:invalid-arguments");
  const h = await run(t, [call("python", { source: "print(1)" })]);
  await h.send("Run it.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /code/);
});

test("a program that raises is reported with its exit code and traceback", async (t) => {
  covers(t, "tool.python:failure");
  const h = await run(t, [python("print('before')\nraise ValueError('no whales here')"), python("   ")]);
  await h.send("Run it.");
  const [raised, empty] = resultsOf(h);
  assert.match(raised.text, /^Exit code 1:\nbefore\nTraceback \(most recent call last\):/);
  assert.match(raised.text, /ValueError: no whales here/);
  assert.equal(empty.text, "Error: No code provided.");
});

test("code that shells out to a blocked command is refused by the code screen, and nothing runs", async (t) => {
  covers(t, "tool.python:boundary");
  const h = await run(t, [python("import os\nos.system('rm -f keep.txt')\nprint('ran')")], {
    features: ["shell-command-policy"],
    files: { "keep.txt": "kept" },
    options: { "shell-command-policy": { codeSafetyScreen: true } },
  });
  await h.send("Run it.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /^Error: unsafe code detected \(.*rm.*\)\. Please remove unsafe patterns from your code\.$/);
  assert.equal((await h.files())["keep.txt"], "kept");
});

test("under the OS sandbox, a python run writes inside the environment and not outside it, with the process environment's variables", { skip: process.platform !== "darwin" && "the OS sandbox is tested on macOS" }, async (t) => {
  covers(t, "tool.python:boundary");
  const h = await run(t, [python("import os\nopen('inside.txt', 'w').write('in')\ntry:\n    open('/tmp/lw-python-outside-probe', 'w').write('out')\n    print('outside written')\nexcept OSError as error:\n    print('outside refused', error.errno)\nprint('home', os.environ.get('HOME'))\nprint('tmp', os.environ.get('TMPDIR'))")], {
    features: ["os-sandbox", "process-environment"],
    options: { "os-sandbox": { sandbox: "os-required" }, "process-environment": { childEnvironment: "allowlist" } },
  });
  await h.send("Write.");
  const folder = await realpath(h.folder);
  const text = h.lastToolResult().text;
  assert.match(text, /outside refused 1/);
  assert.ok(text.includes(`home ${folder}/.littlewhale/home\n`), text);
  assert.ok(text.includes(`tmp ${folder}/.littlewhale/tmp`), text);
  assert.equal((await h.files())["inside.txt"], "in");
  assert.equal(existsSync("/tmp/lw-python-outside-probe"), false);
});

test("a python result past the cap is cut by the tool-result-limits feature, with the whole saved in the environment", async (t) => {
  covers(t, "tool.python:limits");
  const h = await run(t, [python("for i in range(3000):\n    print('line', i)")], {
    features: ["tool-result-limits"],
    options: { "tool-result-limits": { toolResultMaxSize: 2000, toolResultSizeUnit: "chars" } },
  });
  await h.send("Print a lot.");
  const result = h.lastToolResult();
  assert.ok(result.text.length < 2600, `the result is ${result.text.length} characters`);
  const saved = result.text.match(/\.littlewhale\/tool-output\/[^\s)]+\.txt/)?.[0];
  assert.ok(saved, result.text.slice(-400));
  assert.match(await readFile(join(h.folder, saved), "utf8"), /line 2999/);
});

test("a python run past the call's time-out is stopped, its process with it", async (t) => {
  covers(t, "tool.python:limits");
  const h = await run(t, [python("import os, time\nopen('pid.txt', 'w').write(str(os.getpid()))\ntime.sleep(60)\nopen('late.txt', 'w').write('late')")], {
    features: ["tool-call-timeout"],
    options: { "tool-call-timeout": { toolTimeout: 2 } },
  });
  await h.send("Sleep.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /tool call timed out after 2000ms/);
  const pid = Number((await h.files())["pid.txt"]);
  assert.ok(pid > 0);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("python is not offered when no Python is on the PATH", async (t) => {
  covers(t, "tool.python:unavailable");
  const path = process.env.PATH;
  // Only Node's own folder: the engine still starts, and no Python is found.
  process.env.PATH = dirname(process.execPath);
  let h;
  try {
    h = await harness(t, { agents: [{ tools: ["python"] }], script: [say("Done.")] });
  } finally {
    process.env.PATH = path;
  }
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
  assert.deepEqual(h.node.notes, ["The tool python is not offered to Lead: it needs one of the programs python3, python, and this machine has none on its PATH."]);
});
