import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { DSH_APPROVAL_NONE, environmentDetails, kiloEnvironmentText, LITTLEWHALE_APPROVAL_ASK, referencesText, resolveReferences, runtimeContexts } from "./texts.mjs";

test("the environment-context feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile gives an agent a row with its block, style, folder, and the client's approvals; none when nothing is on", () => {
  const input = (own) => ({ definition: { preset: "littlewhale" }, options: { references: [] }, optionsFor: () => own, paths: { environment: "/env" }, client: { approvals: true }, platform: "linux", routes: { scripted: "lw-scripted" } });
  assert.deepEqual(feature.compile(input({ environmentBlock: "runtime-context", perMessageDetails: false })).preset({ id: "a" }), [{
    id: "littlewhale-environment-context",
    name: PLUGIN,
    config: { block: "runtime-context", details: false, references: [], style: "littlewhale", folder: "/env", approvals: true, platform: "linux", providers: { "lw-scripted": "scripted" } },
  }]);
  assert.deepEqual(feature.compile(input({ environmentBlock: "off", perMessageDetails: false })).preset({ id: "a" }), []);
});

test("references resolve inside the folder, and one outside is refused by name", () => {
  assert.deepEqual(resolveReferences([{ name: "d", path: "docs", description: "x" }, { name: "e", path: "/env/e" }], "/env"), [{ name: "d", path: "/env/docs", description: "x" }, { name: "e", path: "/env/e", description: "" }]);
  assert.throws(() => resolveReferences([{ name: "up", path: "../x" }], "/env"), /The reference "up" points to \/x, outside the environment folder \/env/);
});

test("runtime contexts are DeepSeek Harness's under its style and LittleWhale's otherwise", () => {
  assert.deepEqual(runtimeContexts({ style: "deepseek", folder: "/env", approvals: false }).map((context) => context.text)[1], DSH_APPROVAL_NONE);
  const lw = runtimeContexts({ style: "unsloth", folder: "/env", approvals: true });
  assert.deepEqual(lw.map((context) => context.text), ['Environment folder: "/env". Read and write files only inside it.', LITTLEWHALE_APPROVAL_ASK]);
  assert.deepEqual(lw.map((context) => context.order), [110, 115]);
});

test("Kilo Code's <env> block and references, and its per-message details", () => {
  assert.equal(kiloEnvironmentText({ model: "m", providerId: "p", folder: "/env", git: true, platform: "linux" }).split("\n")[4], "  Is directory a git repo: yes");
  assert.equal(referencesText([{ name: "b", path: "/b", description: "" }], "kilo"), "", "Kilo lists only described references");
  assert.equal(referencesText([], "littlewhale"), "");
  assert.equal(referencesText([{ name: "b", path: "/b", description: "" }], "littlewhale"), "Reference folders, to read when they help:\n- b: /b");
  assert.equal(environmentDetails({ now: Date.parse("2026-12-10T08:00:00.500Z"), directory: "/d", root: "/r" }), "\n\n<environment_details>\nMessage time: 2026-12-10T08:00:00Z\nWorking directory: /d\nWorkspace root folder: /r\n</environment_details>");
});
