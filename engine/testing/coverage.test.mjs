// Coverage: the class ids end-to-end tests name, read without running them, against the classes the registries require.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { coverage, declaredClasses, findTestFiles, report, startsRegex } from "./coverage.mjs";

const presets = (value) => ({ littlewhale: value, deepseek: value, kilo: value, unsloth: value });
const features = [{
  id: "turns",
  title: "Turns",
  options: [{ id: "nudge", kind: "toggle", presets: presets(true) }],
  behaviors: [{ id: "stops", text: "It stops.", on: "live" }],
  compile: () => ({}),
}];
const families = [{
  id: "screen",
  title: "Screen",
  tools: [{ id: "click", classes: [{ id: "valid", on: "manual" }, { id: "failure", on: "scripted" }] }],
  compile: () => ({}),
}];

/** A temporary repository root with the given files, removed when the test ends. */
async function root(t, files) {
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-coverage-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(folder, path, ".."), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  return folder;
}

test("the string literals passed to covers are collected with their file and line", async (t) => {
  const folder = await root(t, {
    "a.e2e.mjs": [
      'import { covers, test } from "../testing/index.mjs";',
      'test("one", (t) => { covers(t, "turns.nudge:on", \'turns.nudge:off\'); });',
      "test(\"two\", (t) => {",
      "  covers(",
      "    t,",
      "    `turns#stops`, // the live one",
      "  );",
      "});",
    ].join("\n"),
  });
  assert.deepEqual(await declaredClasses([join(folder, "a.e2e.mjs")]), [
    { id: "turns.nudge:on", file: join(folder, "a.e2e.mjs"), line: 2 },
    { id: "turns.nudge:off", file: join(folder, "a.e2e.mjs"), line: 2 },
    { id: "turns#stops", file: join(folder, "a.e2e.mjs"), line: 4 },
  ]);
});

test("covers in comments and strings, other functions' calls, and interpolated templates are not collected", async (t) => {
  const folder = await root(t, {
    "b.e2e.mjs": [
      '// covers(t, "in.a:comment")',
      '/* covers(t, "in.a:block") */',
      'const text = "covers(t, \\"in.a:string\\")";',
      'recovers(t, "other.function:call");',
      'covers(t, `turns.${name}:on`, "turns.nudge:on", ("turns.nudge:off"));',
    ].join("\n"),
  });
  assert.deepEqual((await declaredClasses([join(folder, "b.e2e.mjs")])).map((item) => item.id), ["turns.nudge:on", "turns.nudge:off"]);
});

test("a quote or an apostrophe inside a regular expression literal does not hide the covers calls after it", async (t) => {
  const folder = await root(t, {
    "r.e2e.mjs": [
      "assert.match(text, /it's here/);",
      'const quoted = /say "hi"[\'"]/g.test(text) ? a / b : c / d;',
      "const slash = /[/'`]\\/x/;",
      "if (ok) /don't/.test(text);",
      'covers(t, "turns.nudge:on");',
      'covers(t, "turns.nudge:off", /x"y/.source);',
      "const half = total / 2; const ratio = (a + b) / c; // it's division",
      'covers(t, "turns#stops");',
    ].join("\n"),
  });
  assert.deepEqual((await declaredClasses([join(folder, "r.e2e.mjs")])).map((item) => [item.id, item.line]), [
    ["turns.nudge:on", 5],
    ["turns.nudge:off", 6],
    ["turns#stops", 8],
  ]);
});

test("a slash after a value is a division, and after an operator, punctuation, or a keyword like return a literal", () => {
  for (const previous of ["value", ")", "]", "total", "x1"]) assert.equal(startsRegex(previous), false, previous);
  for (const previous of [null, "(", ",", "=", ";", "!", "{", "}", "return", "typeof", "await"]) assert.equal(startsRegex(previous), true, String(previous));
});

test("the test files are the e2e files under engine, outside node_modules", async (t) => {
  const folder = await root(t, {
    "engine/features/turns/e2e/a.e2e.mjs": "",
    "engine/tools/screen/e2e/b.e2e.mjs": "",
    "engine/features/turns/a.test.mjs": "",
    "engine/node_modules/x/c.e2e.mjs": "",
    "web/d.e2e.mjs": "",
  });
  assert.deepEqual(await findTestFiles(folder), [join(folder, "engine/features/turns/e2e/a.e2e.mjs"), join(folder, "engine/tools/screen/e2e/b.e2e.mjs")]);
});

test("coverage lists the required classes, the declared ones, the missing, the unknown, and the manual", async (t) => {
  const folder = await root(t, {
    "engine/features/turns/e2e/a.e2e.mjs": 'covers(t, "turns.nudge:on", "turns.nudge:sideways");\ncovers(t, "tool.click:valid");',
  });
  const result = await coverage({ root: folder, features, families });
  const file = join(folder, "engine/features/turns/e2e/a.e2e.mjs");
  assert.equal(result.required.length, 9);
  assert.deepEqual(result.declared, [
    { id: "turns.nudge:on", file, line: 1 },
    { id: "turns.nudge:sideways", file, line: 1 },
    { id: "tool.click:valid", file, line: 2 },
  ]);
  assert.deepEqual(result.missing.map((item) => item.id), ["turns.nudge:off", "turns#stops", "tool.click:failure", "preset:littlewhale", "preset:deepseek", "preset:kilo", "preset:unsloth"]);
  assert.deepEqual(result.unknown, [{ id: "turns.nudge:sideways", file, line: 1 }]);
  assert.deepEqual(result.manual, [{ id: "tool.click:valid", on: "manual" }]);
});

test("with empty registries and no tests nothing is missing", async (t) => {
  const folder = await root(t, {});
  assert.deepEqual(await coverage({ root: folder, features: [], families: [] }), { required: [], declared: [], missing: [], unknown: [], manual: [] });
});

test("the report groups missing classes by feature and family, lists unknown ids, and fails on either", async (t) => {
  const folder = await root(t, { "engine/x/e2e/a.e2e.mjs": 'covers(t, "turns.nudge:on", "turns.nudge:sideways");' });
  const result = await coverage({ root: folder, features, families });
  const { text, exitCode } = report(result, { root: folder, features, families });
  assert.equal(exitCode, 1);
  assert.equal(text, [
    "Equivalence classes: 9 required, 1 with a test, 7 without, 1 manual; 1 test names a class that does not exist.",
    "",
    "Classes without a test:",
    "  Feature turns (Turns)",
    "    turns.nudge:off",
    "    turns#stops (live)",
    "  Family screen (Screen)",
    "    tool.click:failure",
    "  Presets",
    "    preset:littlewhale",
    "    preset:deepseek",
    "    preset:kilo",
    "    preset:unsloth",
    "",
    "Tests naming a class that does not exist:",
    "  engine/x/e2e/a.e2e.mjs:1  turns.nudge:sideways",
    "",
    "Manual classes, tested by hand (engine/docs/manual-tests.md), not counted:",
    "  tool.click:valid",
    "",
  ].join("\n"));
});

test("a report with nothing missing and nothing unknown passes", async (t) => {
  const folder = await root(t, {});
  const result = await coverage({ root: folder, features: [], families: [] });
  assert.deepEqual(report(result, { root: folder, features: [], families: [] }), {
    text: "Equivalence classes: 0 required, 0 with a test, 0 without, 0 manual; 0 tests name a class that does not exist.\n",
    exitCode: 0,
  });
});
