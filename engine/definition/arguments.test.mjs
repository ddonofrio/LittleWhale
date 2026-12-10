import assert from "node:assert/strict";
import { test } from "node:test";
import { commandsOfCall, globRoot, patchPaths, pathsOfCall, problemsOfArguments, toolDeclarations, urlsOfCall, valuesAt } from "./arguments.mjs";
import { problemsOfFamily } from "./options.mjs";

test("valuesAt reads a plain argument, a nested one, and every item of an array", () => {
  assert.deepEqual(valuesAt({ file_path: "a.txt" }, "file_path"), ["a.txt"]);
  assert.deepEqual(valuesAt({ files: [{ path: "a" }, { path: "b" }, { path: 3 }, {}] }, "files[].path"), ["a", "b"]);
  assert.deepEqual(valuesAt({ audio: { path: "x.wav" } }, "audio.path"), ["x.wav"]);
  assert.deepEqual(valuesAt({ paths: ["a", "", "b"] }, "paths[]"), ["a", "b"]);
  assert.deepEqual(valuesAt({ files: "nope" }, "files[].path"), []);
  assert.deepEqual(valuesAt(null, "file_path"), []);
});

test("a glob reaches the fixed folder before its first wildcard, and a leading wildcard stays where it is searched", () => {
  assert.equal(globRoot("/etc/*.conf"), "/etc");
  assert.equal(globRoot("/*"), "/");
  assert.equal(globRoot("**/*.js"), null);
  assert.equal(globRoot("../x/*.js"), "../x");
  assert.equal(globRoot("src/a.js"), "src/a.js");
});

test("the paths of a patch are the files it adds, updates, deletes, and moves to", () => {
  const input = "*** Begin Patch\n*** Add File: a.txt\n+hi\n*** Update File: /etc/hosts\n*** Move to: b.txt\n*** Delete File: c.txt\n*** End Patch";
  assert.deepEqual(patchPaths(input), ["a.txt", "/etc/hosts", "b.txt", "c.txt"]);
});

test("pathsOfCall reads each declared argument in its form", () => {
  const glob = { paths: ["path", { arg: "pattern", as: "glob" }] };
  assert.deepEqual(pathsOfCall(glob, { pattern: "/etc/*", path: "src" }), ["src", "/etc"]);
  assert.deepEqual(pathsOfCall({ paths: [{ arg: "input", as: "patch" }] }, { input: "*** Add File: x\n" }), ["x"]);
  assert.deepEqual(pathsOfCall({ paths: ["files[].path"] }, { files: [{ path: "/tmp/a.png" }] }), ["/tmp/a.png"]);
  assert.deepEqual(pathsOfCall(undefined, { file_path: "a" }), []);
});

test("urlsOfCall and commandsOfCall read the declared arguments", () => {
  assert.deepEqual(urlsOfCall({ urls: ["url"] }, { url: "https://x" }), ["https://x"]);
  assert.deepEqual(commandsOfCall({ commands: ["command"] }, { command: "ls -la" }), ["ls -la"]);
  assert.deepEqual(commandsOfCall({}, { command: "ls" }), []);
});

test("toolDeclarations gathers each tool's declaration by id, readOnly false unless declared", () => {
  const families = [{ tools: [{ id: "read", paths: ["file_path"], readOnly: true }, { id: "bash", paths: ["workdir"], commands: ["command"] }] }];
  assert.deepEqual(toolDeclarations(families), {
    read: { paths: ["file_path"], urls: [], commands: [], readOnly: true },
    bash: { paths: ["workdir"], urls: [], commands: ["command"], readOnly: false },
  });
});

test("a declaration with a malformed place, an unknown form, or a readOnly that is not a boolean is reported", () => {
  assert.deepEqual(problemsOfArguments({ id: "t", paths: ["file_path", { arg: "p", as: "glob" }], urls: ["url"], commands: ["command"], readOnly: true }, "tools[0]"), []);
  const problems = problemsOfArguments({ id: "t", paths: ["a b", { arg: "p", as: "regex" }], urls: "url", readOnly: "yes" }, "tools[0]");
  assert.deepEqual(problems.map((problem) => problem.path), ["tools[0].paths[0]", "tools[0].paths[1].as", "tools[0].urls", "tools[0].readOnly"]);
});

test("problemsOfFamily reports a tool's malformed argument declarations", () => {
  const family = { id: "f", title: "F", tools: [{ id: "t", classes: [{ id: "valid", on: "scripted" }], paths: [3] }], compile: () => ({}) };
  assert.deepEqual(problemsOfFamily(family).map((problem) => problem.path), ["tools[0].paths[0]"]);
});
