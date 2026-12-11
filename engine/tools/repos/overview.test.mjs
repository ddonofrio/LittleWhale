import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_DEPTH, depthOf, ecosystems, entrypoints, overviewText, packageManager, structure, STRUCTURE_LIMIT } from "./overview.mjs";

test("a depth outside 1 to 6, or not an integer, is 3", () => {
  assert.deepEqual([depthOf(undefined), depthOf(0), depthOf(7), depthOf(2.5), depthOf(6), depthOf(1)], [DEFAULT_DEPTH, 3, 3, 3, 6, 1]);
});

test("lockfiles name the package manager, dependency files the ecosystems", () => {
  assert.equal(packageManager(new Set(["package.json", "pnpm-lock.yaml"])), "pnpm");
  assert.equal(packageManager(new Set(["bun.lockb", "yarn.lock"])), "bun");
  assert.equal(packageManager(new Set(["package.json"])), undefined);
  assert.deepEqual(ecosystems(new Set(["package.json", "requirements.txt", "pom.xml"])), ["Node.js", "Python", "Java/Kotlin"]);
});

test("entrypoints come from package.json, then the usual files, a src folder standing for its own", () => {
  const found = entrypoints(new Set(["index.js", "src"]), { main: "lib/a.js", bin: { whale: "x" }, exports: Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`./e${at}`, "x"])) });
  assert.deepEqual(found.slice(0, 3), ["main: lib/a.js", "bin: whale", "exports: ./e0"]);
  assert.equal(found.filter((entry) => entry.startsWith("exports:")).length, 10);
  assert.deepEqual(found.filter((entry) => entry.startsWith("file:")), ["file: index.js", "file: src/index.ts", "file: src/index.tsx", "file: src/index.js", "file: src/main.ts", "file: src/main.js"]);
});

/** A listing function over a tree given as nested objects (a string is a file). */
const lister = (tree) => (folder) => {
  const node = folder.split("/").filter(Boolean).reduce((at, part) => at[part], tree);
  return Object.entries(node).map(([name, value]) => ({ name, path: `${folder}/${name}`, directory: typeof value === "object" }));
};

test("the structure lists folders first, skips ignored folders, and stops at its depth", () => {
  const tree = { "b.txt": "", a: { "c.txt": "", deep: { "d.txt": "" } }, node_modules: { x: "" }, ".git": {} };
  assert.deepEqual(structure("", 2, lister(tree)), { lines: ["a/", "  deep/", "  c.txt", "b.txt"], truncated: false });
});

test("the structure stops at 200 lines and says it was truncated", () => {
  const tree = Object.fromEntries(Array.from({ length: STRUCTURE_LIMIT + 5 }, (_, at) => [`f${String(at).padStart(3, "0")}`, ""]));
  const result = structure("", 3, lister(tree));
  assert.equal(result.lines.length, STRUCTURE_LIMIT);
  assert.equal(result.truncated, true);
});

test("the overview text is Kilo's", () => {
  const text = overviewText({ path: "/r", repository: "a/b", branch: "main", head: "abc", ecosystems: ["Node.js"], packageManager: "npm", dependencyFiles: ["package.json"], entrypoints: ["main: x.js"], structure: { lines: ["x.js"], truncated: true } });
  assert.equal(text, "Path: /r\nRepository: a/b\nBranch: main\nHEAD: abc\nEcosystems: Node.js\nPackage manager: npm\nDependency files: package.json\nLikely entrypoints:\n- main: x.js\nTop-level structure:\nx.js\n(Structure truncated)");
  assert.equal(overviewText({ path: "/r", ecosystems: [], dependencyFiles: [], entrypoints: [], structure: { lines: [], truncated: false } }), "Path: /r\nTop-level structure:");
});
