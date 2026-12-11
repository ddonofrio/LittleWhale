// The tool library after its consolidation to one tool per job (tools/consolidation.json): the files match the
// decisions, kept tools' prompts resolve, the engine's tools are in the library, saved agents' tool paths move to
// the tools that do their job now, and the Tools view says what this installation's engine can run.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CONSOLIDATION, migrateToolPaths } from "../tool-consolidation.mjs";
import { createEngine } from "../../engine/index.mjs";
import { engineFamilies, engineStatus } from "../engine-tools.mjs";
import { readPrompt } from "../prompt-library.mjs";

const TOOLS = fileURLToPath(new URL("../../tools/", import.meta.url));

/** Every tool file of the library, by library path. */
async function libraryFiles(folder = TOOLS) {
  const files = [];
  for (const dirent of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, dirent.name);
    if (dirent.isDirectory()) files.push(...(await libraryFiles(path)));
    else if (dirent.name.endsWith(".json") && folder !== TOOLS) files.push(relative(TOOLS, path).split("\\").join("/"));
  }
  return files.sort();
}

const byDecision = (decision) => CONSOLIDATION.tools.filter((tool) => tool.decision === decision);
const pendingPaths = new Set(CONSOLIDATION.pending.map((tool) => tool.path));

test("the consolidation has one decision per tool file the library had, each well formed", () => {
  const paths = CONSOLIDATION.tools.map((tool) => tool.path);
  assert.equal(new Set(paths).size, paths.length, "a path is listed twice");
  const kept = new Set([...byDecision("kept").map((tool) => tool.path), ...pendingPaths]);
  for (const tool of CONSOLIDATION.tools) {
    assert.ok(["kept", "merged", "left-out"].includes(tool.decision), `${tool.path}: ${tool.decision}`);
    assert.ok(typeof tool.id === "string" && tool.id, `${tool.path} has no id`);
    if (tool.decision === "merged") {
      assert.ok(tool.into.length, `${tool.path} is merged into nothing`);
      for (const target of tool.into) assert.ok(kept.has(target), `${tool.path} is merged into ${target}, which is not kept`);
    }
    if (tool.decision === "left-out") assert.ok(typeof tool.reason === "string" && tool.reason, `${tool.path} has no reason`);
  }
  for (const pending of CONSOLIDATION.pending) {
    assert.match(pending.path, /^littlewhale\//);
    for (const from of pending.merges) assert.deepEqual(CONSOLIDATION.tools.find((tool) => tool.path === from)?.into, [pending.path]);
  }
});

test("the library holds a file for each kept tool and none for a tool not kept", async () => {
  const files = await libraryFiles();
  const kept = new Set(byDecision("kept").map((tool) => tool.path));
  for (const path of kept) assert.ok(files.includes(path), `the kept tool ${path} has no file`);
  for (const file of files) assert.ok(kept.has(file) || pendingPaths.has(file), `${file} is in the library but not kept`);
});

test("one file per job: no two kept tools share an id", async () => {
  const ids = new Map();
  for (const file of await libraryFiles()) {
    const { id } = JSON.parse(await readFile(join(TOOLS, file), "utf8"));
    assert.ok(!ids.has(id), `${id} is in both ${ids.get(id)} and ${file}`);
    ids.set(id, file);
  }
});

test("every kept tool's description and guidance are in the prompt library", async () => {
  for (const file of await libraryFiles()) {
    const tool = JSON.parse(await readFile(join(TOOLS, file), "utf8"));
    for (const path of [tool.prompt, ...(tool.guidance ?? [])].filter(Boolean)) {
      assert.ok(await readPrompt(path), `${file}: ${path} is not in the prompt library`);
    }
  }
});

test("every tool an engine family lists has a library file", async (t) => {
  const started = await createEngine({ home: await tempHome(t) });
  t.after(() => started.close());
  const engine = await engineFamilies(async () => started);
  assert.equal(engine.error, null);
  assert.ok(engine.families.length);
  const ids = new Set();
  for (const file of await libraryFiles()) ids.add(JSON.parse(await readFile(join(TOOLS, file), "utf8")).id);
  for (const family of engine.families) {
    for (const tool of family.tools) assert.ok(ids.has(tool.id), `the ${family.id} family's ${tool.id} has no library file`);
  }
});

test("an agent's merged tools become the tools that do their job now, once each, and left-out tools go", () => {
  const { tools, changes } = migrateToolPaths([
    "vendor/kilo/files/read.json",
    "vendor/deepseek-harness/files/read.json",
    "vendor/unsloth-studio/files/browser-read-file.json",
    "vendor/kilo/other/notify-user.json",
    "vendor/kilo/shell/background-process.json",
    "vendor/deepseek-harness/shell/job-list.json",
    "littlewhale/memory/memory-read.json",
  ]);
  assert.deepEqual(tools, [
    "vendor/deepseek-harness/files/read.json",
    "vendor/deepseek-harness/shell/job-output.json",
    "vendor/deepseek-harness/shell/job-list.json",
    "vendor/deepseek-harness/shell/job-kill.json",
    "littlewhale/memory/memory-read.json",
  ]);
  assert.deepEqual(changes.map((change) => [change.path, change.decision]), [
    ["vendor/kilo/files/read.json", "merged"],
    ["vendor/unsloth-studio/files/browser-read-file.json", "merged"],
    ["vendor/kilo/other/notify-user.json", "left-out"],
    ["vendor/kilo/shell/background-process.json", "merged"],
  ]);
  assert.deepEqual(changes[0].into, ["vendor/deepseek-harness/files/read.json"]);
  assert.match(changes[2].reason, /Kilo's own service/);
});

test("a tool merged into one whose file is pending keeps the pending path", () => {
  const { tools } = migrateToolPaths(["vendor/kilo/knowledge/semantic-search.json", "vendor/unsloth-studio/knowledge/search-knowledge-base.json"]);
  assert.deepEqual(tools, ["littlewhale/knowledge/knowledge-search.json"]);
});

test("paths that are kept, or not in the library at all, stay as they are", () => {
  const paths = ["vendor/deepseek-harness/files/read.json", "somewhere/else.json"];
  assert.deepEqual(migrateToolPaths(paths), { tools: paths, changes: [] });
});

test("the predefined agents hold only kept tools", async () => {
  const folder = fileURLToPath(new URL("../../agents/littlewhale/", import.meta.url));
  for (const name of (await readdir(folder)).filter((file) => file.endsWith(".json"))) {
    const agent = JSON.parse(await readFile(join(folder, name), "utf8"));
    assert.deepEqual(migrateToolPaths(agent.tools).changes, [], `${name} holds tools that are no longer kept`);
  }
});

test("the Tools view says whether the engine runs a tool and what it needs", () => {
  const families = [
    { id: "files", title: "Files", tools: [{ id: "read", needs: {} }] },
    { id: "shell", title: "Shell", tools: [{ id: "bash", needs: { platform: "posix" } }, { id: "pwsh", needs: { platform: "win32" } }] },
    { id: "lsp", title: "Language servers", tools: [{ id: "lsp", needs: { binary: ["gopls", "clangd"] } }] },
    { id: "ask-user", title: "Ask the user", tools: [{ id: "ask_user_question", needs: { client: "questions" } }] },
  ];
  const here = { platform: "darwin", onPath: (name) => name === "clangd" };
  assert.deepEqual(engineStatus("read", families, here), { runnable: true, family: "Files", needs: [], ready: true });
  assert.deepEqual(engineStatus("pwsh", families, here), { runnable: true, family: "Shell", needs: [{ text: "Windows", met: false }], ready: false });
  assert.deepEqual(engineStatus("bash", families, here).needs, [{ text: "macOS, Linux, or another POSIX system", met: true }]);
  assert.deepEqual(engineStatus("lsp", families, here).needs, [{ text: "one of gopls, clangd on the PATH", met: true }]);
  assert.deepEqual(engineStatus("ask_user_question", families, here).needs, [{ text: "a client that answers questions", met: null }]);
  assert.deepEqual(engineStatus("no_family_tool", families, here), { runnable: false, family: null, needs: [], ready: false });
});

async function tempHome(t) {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const home = await mkdtemp(join(tmpdir(), "littlewhale-tools-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}
