import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { historyRoot, PLUGIN } from "./feature.mjs";
import { callPaths, isFileTool, mayChange } from "./plugin.mjs";
import { storeFolder } from "./store.mjs";

const FILES = { id: "files", tools: [{ id: "write", paths: ["file_path"] }, { id: "read", paths: ["file_path"], readOnly: true }] };

test("the file-history-revert feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("each preset records as its project does, and deepseek does not revert", () => {
  const [mode, size, revert] = feature.options;
  assert.deepEqual(mode.presets, { littlewhale: "call-history", deepseek: "turn-summary", kilo: "step-snapshots", unsloth: "call-history" });
  assert.deepEqual(size.presets, { littlewhale: 16 * 1024 * 1024, deepseek: 2 * 1024 * 1024, kilo: 2 * 1024 * 1024, unsloth: 16 * 1024 * 1024 });
  assert.deepEqual(revert.presets, { littlewhale: true, deepseek: false, kilo: true, unsloth: true });
});

test("the history folder is in the engine's home, beside the node folders", () => {
  assert.equal(historyRoot({ node: "/home/lw/nodes/node-1" }), "/home/lw/file-history");
});

test("compile mounts one root row with the store's folder, the tools' declarations, and the agents", () => {
  const definition = { agents: [{ id: "lead", tools: ["write"] }, { id: "helper", tools: ["read"] }] };
  const paths = { environment: "/work/site", node: "/home/lw/nodes/n1" };
  const out = feature.compile({ definition, options: { fileHistory: "call-history", historyMaxFileBytes: 2048, revert: true }, paths, families: [FILES] });
  assert.deepEqual(out, {
    root: [
      {
        id: "littlewhale-file-history-revert",
        name: PLUGIN,
        config: {
          mode: "call-history",
          maxFileBytes: 2048,
          revert: true,
          environment: "/work/site",
          folder: storeFolder("/home/lw/file-history", "/work/site"),
          tools: { write: { paths: ["file_path"], urls: [], commands: [], readOnly: false }, read: { paths: ["file_path"], urls: [], commands: [], readOnly: true } },
          agents: { "lw-lead": "lead", "lw-helper": "helper" },
        },
      },
    ],
  });
});

test("with history off nothing is mounted", () => {
  assert.deepEqual(feature.compile({ definition: { agents: [] }, options: { fileHistory: "off" }, paths: { environment: "/w", node: "/h/nodes/n" } }), {});
});

test("a call's paths are those inside the environment, relative, without the engine's own", () => {
  const declaration = { paths: ["file_path", "files[].path"] };
  assert.deepEqual(callPaths(declaration, { file_path: "src/a.ts" }, "/work"), ["src/a.ts"]);
  assert.deepEqual(callPaths(declaration, { files: [{ path: "/work/b.txt" }, { path: "/etc/hosts" }, { path: ".littlewhale/x" }] }, "/work"), ["b.txt"]);
});

test("a call may change files unless its tool only reads, and a file tool names paths and runs no command", () => {
  assert.equal(mayChange({ readOnly: true }), false);
  assert.equal(mayChange(undefined), true);
  assert.equal(isFileTool({ paths: ["file_path"] }), true);
  assert.equal(isFileTool({ paths: ["workdir"], commands: ["command"] }), false);
  assert.equal(isFileTool({ paths: ["file_path"], readOnly: true }), false);
});
