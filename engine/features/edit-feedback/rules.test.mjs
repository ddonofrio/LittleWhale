import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUILT_IN_FORMATTERS, changedFiles, changingTools, envOf, expandCommand, feedbackText, formattersFor, languageOf, matchesExtension, pretty, report,
  scrubbedEnv, serversFor, serverTable,
} from "./rules.mjs";

const error = (line, message, severity = 1) => ({ severity, message, range: { start: { line, character: 2 }, end: { line, character: 4 } } });

test("a diagnostic reads as its severity, one-based position, and message", () => {
  assert.equal(pretty(error(0, "bad")), "ERROR [1:3] bad");
  assert.equal(pretty(error(4, "meh", 2)), "WARN [5:3] meh");
  assert.equal(pretty({ message: "x", range: { start: { line: 0, character: 0 } } }), "ERROR [1:1] x");
});

test("a report keeps only errors, and is empty without any", () => {
  assert.equal(report("/a.ts", [error(0, "w", 2)]), "");
  assert.equal(report("/a.ts", []), "");
  assert.equal(report("/a.ts", [error(0, "one"), error(1, "w", 2)]), '<diagnostics file="/a.ts">\nERROR [1:3] one\n</diagnostics>');
});

test("a report past the cap shows the cap and counts the rest", () => {
  const issues = Array.from({ length: 25 }, (_, i) => error(i, `e${i}`));
  const text = report("/a.ts", issues);
  assert.equal(text.split("\n").filter((line) => line.startsWith("ERROR")).length, 20);
  assert.match(text, /\n\.\.\. and 5 more\n<\/diagnostics>$/);
  assert.match(report("/a.ts", issues, 3), /ERROR \[3:3\] e2\n\.\.\. and 22 more/);
});

test("an edit's feedback names its own file only", () => {
  const diagnostics = new Map([["/w/a.ts", [error(0, "own")]], ["/w/b.ts", [error(0, "other")]]]);
  const text = feedbackText({ tool: "edit", files: ["/w/a.ts"], diagnostics, folder: "/w", maxPerFile: 20, maxOtherFiles: 5 });
  assert.equal(text, '\n\nLSP errors detected in this file, please fix:\n<diagnostics file="/w/a.ts">\nERROR [1:3] own\n</diagnostics>');
});

test("a write's feedback adds other files, up to the cap", () => {
  const diagnostics = new Map([["/w/a.ts", []], ["/w/b.ts", [error(0, "b")]], ["/w/c.ts", [error(0, "c")]], ["/w/d.ts", [error(0, "w", 2)]]]);
  const text = feedbackText({ tool: "write", files: ["/w/a.ts"], diagnostics, folder: "/w", maxPerFile: 20, maxOtherFiles: 1 });
  assert.equal(text, '\n\nLSP errors detected in other files:\n<diagnostics file="/w/b.ts">\nERROR [1:3] b\n</diagnostics>');
  assert.equal(feedbackText({ tool: "write", files: ["/w/a.ts"], diagnostics, folder: "/w", maxPerFile: 20, maxOtherFiles: 0 }), "");
});

test("a patch's feedback names each changed file by its relative path", () => {
  const diagnostics = new Map([["/w/src/a.ts", [error(1, "x")]], ["/w/b.ts", []]]);
  const text = feedbackText({ tool: "apply_patch", files: ["/w/src/a.ts", "/w/b.ts"], diagnostics, folder: "/w", maxPerFile: 20, maxOtherFiles: 5 });
  assert.equal(text, '\n\nLSP errors detected in src/a.ts, please fix:\n<diagnostics file="/w/src/a.ts">\nERROR [2:3] x\n</diagnostics>');
});

test("the tools that change files are those that name paths, write, and run no command", () => {
  const tools = changingTools({
    read: { paths: ["file_path"], commands: [], readOnly: true },
    write: { paths: ["file_path"], commands: [], readOnly: false },
    bash: { paths: ["workdir"], commands: ["command"], readOnly: false },
    web_fetch: { paths: [], commands: [], readOnly: true },
  });
  assert.deepEqual(tools, ["write"]);
});

test("a call's changed files come from its result's list, else from its declared paths", () => {
  const declaration = { paths: [{ arg: "input", as: "patch" }] };
  const input = "*** Begin Patch\n*** Add File: x.ts\n+a\n*** End Patch";
  assert.deepEqual(changedFiles({ declaration, args: { input }, folder: "/w" }), ["/w/x.ts"]);
  assert.deepEqual(changedFiles({ declaration, args: { input }, value: { affectedPaths: ["/w/y.ts", "z.ts"] }, folder: "/w" }), ["/w/y.ts", "/w/z.ts"]);
  assert.deepEqual(changedFiles({ declaration: { paths: ["file_path"] }, args: { file_path: "a.ts" }, folder: "/w" }), ["/w/a.ts"]);
});

test("a command's $FILE is replaced in each argument", () => {
  assert.deepEqual(expandCommand(["fmt", "--write", "$FILE", "x"], "/w/a.ts"), ["fmt", "--write", "/w/a.ts", "x"]);
});

test("NAME=value entries become an environment, entries without = are left out", () => {
  assert.deepEqual(envOf(["A=1", "B=x=y", "bad", "=no"]), { A: "1", B: "x=y" });
});

test("an extension matches with or without its dot", () => {
  assert.equal(matchesExtension("/a/b.ts", ["ts"]), true);
  assert.equal(matchesExtension("/a/b.ts", [".js", ".ts"]), true);
  assert.equal(matchesExtension("/a/Makefile", ["ts"]), false);
});

test("custom formatters are the rows that match, with their environment", () => {
  const rows = [
    { name: "a", command: ["fa", "$FILE"], extensions: ["ts"], env: ["X=1"] },
    { name: "b", command: ["fb", "$FILE"], extensions: [".md"], env: [] },
    { name: "c", command: ["fc", "$FILE"], extensions: [".ts"], env: [] },
  ];
  assert.deepEqual(formattersFor({ mode: "custom", file: "/w/a.ts", rows }), [
    { name: "a", command: ["fa", "$FILE"], env: { X: "1" } },
    { name: "c", command: ["fc", "$FILE"], env: {} },
  ]);
  assert.deepEqual(formattersFor({ mode: "off", file: "/w/a.ts", rows }), []);
});

test("detected formatters are the built-ins whose program or project marker is found", () => {
  const checks = { which: (name) => (name === "gofmt" ? "/bin/gofmt" : null), findUp: () => null, readText: () => "", bin: () => null };
  assert.deepEqual(formattersFor({ mode: "detected", file: "/w/a.go", checks }), [{ name: "gofmt", command: ["/bin/gofmt", "-w", "$FILE"], env: {} }]);
  assert.deepEqual(formattersFor({ mode: "detected", file: "/w/a.rs", checks }), []);
  const prettier = BUILT_IN_FORMATTERS.find((item) => item.name === "prettier");
  const withDep = { findUp: () => "/w/package.json", readText: () => JSON.stringify({ devDependencies: { prettier: "3" } }), bin: () => "/w/node_modules/.bin/prettier" };
  assert.deepEqual(prettier.detect(withDep), ["/w/node_modules/.bin/prettier", "--write", "$FILE"]);
  assert.equal(prettier.detect({ ...withDep, readText: () => "{}" }), false);
  const clang = BUILT_IN_FORMATTERS.find((item) => item.name === "clang-format");
  assert.equal(clang.detect({ which: () => "/bin/clang-format", findUp: () => null }), false);
});

test("the server table puts rows over built-ins of the same id, and picks servers by extension", () => {
  const found = { typescript: { command: "tsls", args: ["--stdio"], extensionToLanguage: { ".ts": "typescript" } } };
  const table = serverTable(found, [{ id: "words", command: "node", args: ["s.mjs"], extensions: ["txt"], env: ["A=b"] }]);
  assert.deepEqual(table.map((server) => server.id), ["typescript", "words"]);
  assert.deepEqual(table[1].env, { A: "b" });
  assert.deepEqual(serversFor(table, "/w/a.txt").map((server) => server.id), ["words"]);
  assert.deepEqual(serversFor(table, "/w/a.md"), []);
  assert.deepEqual(serverTable(found, [{ id: "typescript", command: "other", args: [], extensions: [".ts"], env: [] }]).map((s) => s.command), ["other"]);
  assert.equal(languageOf(table[0], "/w/a.ts"), "typescript");
  assert.equal(languageOf(table[1], "/w/a.txt"), "plaintext");
  assert.equal(languageOf(table[1], "/w/a.py"), "python");
});

test("a started program gets the runtime's variables less credentials, then its own", () => {
  assert.deepEqual(scrubbedEnv({ PATH: "/bin", OPENAI_API_KEY: "sk-x", HOME: "/h" }, { A: "1" }), { PATH: "/bin", HOME: "/h", A: "1" });
});
