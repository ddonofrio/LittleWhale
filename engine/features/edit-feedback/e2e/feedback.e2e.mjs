// The edit-feedback feature through the public API, on the scripted model, against the test language server
// (diag-server.mjs, which reports errors by markers in a file's text) and the test formatter (fake-format.mjs),
// both given through the feature's options for files ending in .wl and .wx.
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";

const SERVER = fileURLToPath(new URL("./diag-server.mjs", import.meta.url));
const FORMAT = fileURLToPath(new URL("./fake-format.mjs", import.meta.url));

/** A `languageServers` row running the test server for files with this extension. */
const server = (id, extension) => ({ id, command: process.execPath, args: [SERVER], extensions: [extension], env: [] });
/** A `formatters` row running the test formatter with this tag. */
const formatter = (tag, extension = ".wl") => ({ name: tag, command: [process.execPath, FORMAT, tag, "$FILE"], extensions: [extension], env: [] });

/**
 * Run the lead through `calls` with the feature's options, and resolve with the harness and the last result's text.
 * @param {import("node:test").TestContext} t
 * @param {{ calls: object[], options?: object, agentOptions?: object, files?: Record<string, string>, tools?: string[] }} spec
 */
async function run(t, { calls, options = {}, agentOptions, files = {}, tools = ["write", "edit", "apply_patch", "read"] }) {
  const h = await harness(t, {
    features: ["edit-feedback"],
    agents: [{ tools }],
    files,
    options: { "edit-feedback": { diagnosticsAfterEdit: true, languageServers: [server("diag", ".wl")], ...options } },
    ...(agentOptions ? { agentOptions: { lead: { "edit-feedback": agentOptions } } } : {}),
    script: [...calls, say("Done.")],
  });
  await h.send("Change the file.");
  return { h, text: h.lastToolResult().text };
}

test("an edit that introduces an error returns the tool's text followed by the error block", async (t) => {
  covers(t, "edit-feedback#errors-after-edit", "edit-feedback.diagnosticsAfterEdit:on", "edit-feedback.languageServers:one");
  const { h, text } = await run(t, {
    files: { "a.wl": "fine\n" },
    calls: [call("read", { file_path: "a.wl" }), call("edit", { file_path: "a.wl", old_string: "fine", new_string: "ERROR: missing semicolon" })],
  });
  const block = `<diagnostics file="${await realpath(h.folder)}/a.wl">\nERROR [1:1] missing semicolon\n</diagnostics>`;
  assert.match(text, /has been updated successfully\./);
  assert.ok(text.endsWith(`\n\nLSP errors detected in this file, please fix:\n${block}`), text);
});

test("with diagnostics off, an edit's result is the tool's own", async (t) => {
  covers(t, "edit-feedback.diagnosticsAfterEdit:off");
  const { text } = await run(t, { options: { diagnosticsAfterEdit: false }, calls: [call("write", { file_path: "a.wl", content: "ERROR: bad\n" })] });
  assert.doesNotMatch(text, /LSP errors/);
});

test("an agent's own diagnostics setting wins over the harness's", async (t) => {
  covers(t, "edit-feedback.diagnosticsAfterEdit:per-agent");
  const { text } = await run(t, { options: { diagnosticsAfterEdit: false }, agentOptions: { diagnosticsAfterEdit: true }, calls: [call("write", { file_path: "a.wl", content: "ERROR: bad\n" })] });
  assert.match(text, /LSP errors detected in this file, please fix:\n<diagnostics file=".*a\.wl">\nERROR \[1:1\] bad/);
});

test("warnings are left out, and a file with 25 errors shows 20 and counts the rest", async (t) => {
  covers(t, "edit-feedback#errors-capped", "edit-feedback.maxDiagnosticsPerFile:typical");
  const { text } = await run(t, { options: { maxDiagnosticsPerFile: 20 }, calls: [call("write", { file_path: "a.wl", content: "WARN: only a warning\nERRORS 25\n" })] });
  assert.equal(text.match(/^ERROR /gm).length, 20);
  assert.doesNotMatch(text, /WARN/);
  assert.match(text, /ERROR \[2:20\] error 20\n\.\.\. and 5 more\n<\/diagnostics>$/);
});

test("one error per file at the smallest cap", async (t) => {
  covers(t, "edit-feedback.maxDiagnosticsPerFile:min");
  const { text } = await run(t, { options: { maxDiagnosticsPerFile: 1 }, calls: [call("write", { file_path: "a.wl", content: "ERRORS 3\n" })] });
  assert.match(text, /ERROR \[1:1\] error 1\n\.\.\. and 2 more\n/);
});

test("every error up to the largest cap", async (t) => {
  covers(t, "edit-feedback.maxDiagnosticsPerFile:max");
  const { text } = await run(t, { options: { maxDiagnosticsPerFile: 200 }, calls: [call("write", { file_path: "a.wl", content: "ERRORS 25\n" })] });
  assert.equal(text.match(/^ERROR /gm).length, 25);
  assert.doesNotMatch(text, /more/);
});

test("an agent's own cap on errors wins over the harness's", async (t) => {
  covers(t, "edit-feedback.maxDiagnosticsPerFile:per-agent");
  const { text } = await run(t, { options: { maxDiagnosticsPerFile: 200 }, agentOptions: { maxDiagnosticsPerFile: 2 }, calls: [call("write", { file_path: "a.wl", content: "ERRORS 5\n" })] });
  assert.match(text, /\.\.\. and 3 more/);
});

const BREAKS = "BREAKS b.wl\nBREAKS c.wl\nBREAKS d.wl\nBREAKS e.wl\nBREAKS f.wl\n";

test("a write that breaks other files adds their errors, up to maxOtherFiles", async (t) => {
  covers(t, "edit-feedback#other-files", "edit-feedback.maxOtherFiles:typical");
  const { text } = await run(t, { options: { maxOtherFiles: 3 }, calls: [call("write", { file_path: "a.wl", content: BREAKS })] });
  assert.equal(text.match(/LSP errors detected in other files:\n<diagnostics file=".*\.wl">\nERROR \[1:1\] broken by a\.wl/g).length, 3);
  assert.doesNotMatch(text, /in this file/);
});

test("no other files at the smallest maxOtherFiles", async (t) => {
  covers(t, "edit-feedback.maxOtherFiles:min");
  const { text } = await run(t, { options: { maxOtherFiles: 0 }, calls: [call("write", { file_path: "a.wl", content: BREAKS })] });
  assert.doesNotMatch(text, /LSP errors/);
});

test("every other file at the largest maxOtherFiles", async (t) => {
  covers(t, "edit-feedback.maxOtherFiles:max");
  const { text } = await run(t, { options: { maxOtherFiles: 50 }, calls: [call("write", { file_path: "a.wl", content: BREAKS })] });
  assert.equal(text.match(/LSP errors detected in other files:/g).length, 5);
});

test("an agent's own maxOtherFiles wins over the harness's", async (t) => {
  covers(t, "edit-feedback.maxOtherFiles:per-agent");
  const { text } = await run(t, { options: { maxOtherFiles: 50 }, agentOptions: { maxOtherFiles: 1 }, calls: [call("write", { file_path: "a.wl", content: BREAKS })] });
  assert.equal(text.match(/LSP errors detected in other files:/g).length, 1);
});

test("a file no language server reads gets the tool's plain result at once", async (t) => {
  covers(t, "edit-feedback#no-server", "edit-feedback.languageServers:empty");
  const { h, text } = await run(t, { options: { languageServers: [] }, calls: [call("write", { file_path: "a.wl", content: "ERROR: unseen\n" })] });
  assert.doesNotMatch(text, /LSP errors/);
  const results = h.eventsOf("session").filter((event) => event.event.type === "tool/result" || event.event.type === "tool/call");
  const [started, ended] = [results.find((e) => e.event.type === "tool/call"), results.find((e) => e.event.type === "tool/result")];
  assert.ok(ended.event.time - started.event.time < 3000, "the result came without waiting for a server");
});

test("a patch reports each changed file's errors under its own server", async (t) => {
  covers(t, "edit-feedback.languageServers:many");
  const patch = ["*** Begin Patch", "*** Add File: a.wl", "+ERROR: in a", "*** Add File: b.wx", "+ERROR: in b", "*** End Patch"].join("\n");
  const { text } = await run(t, { options: { languageServers: [server("diag", ".wl"), server("other", ".wx")] }, calls: [call("apply_patch", { input: patch })] });
  assert.match(text, /LSP errors detected in a\.wl, please fix:\n<diagnostics file=".*a\.wl">\nERROR \[1:1\] in a/);
  assert.match(text, /LSP errors detected in b\.wx, please fix:\n<diagnostics file=".*b\.wx">\nERROR \[1:1\] in b/);
});

test("under custom, a listed formatter rewrites the file on disk after the write", async (t) => {
  covers(t, "edit-feedback#formatted-on-disk", "edit-feedback.formatAfterEdit:custom", "edit-feedback.formatters:one");
  const { h } = await run(t, { options: { diagnosticsAfterEdit: false, formatAfterEdit: "custom", formatters: [formatter("first"), formatter("never", ".md")] }, calls: [call("write", { file_path: "a.wl", content: "x   \n" })] });
  assert.equal((await h.files())["a.wl"], "x\n# formatted by first\n");
});

test("every formatter that matches runs, in order", async (t) => {
  covers(t, "edit-feedback.formatters:many");
  const { h } = await run(t, { options: { diagnosticsAfterEdit: false, formatAfterEdit: "custom", formatters: [formatter("first"), formatter("second")] }, calls: [call("write", { file_path: "a.wl", content: "x\n" })] });
  assert.equal((await h.files())["a.wl"], "x\n# formatted by first\n# formatted by second\n");
});

test("custom with no formatters, or formatting off, leaves the file as written", async (t) => {
  covers(t, "edit-feedback.formatters:empty", "edit-feedback.formatAfterEdit:off");
  const { h } = await run(t, { options: { diagnosticsAfterEdit: false, formatAfterEdit: "custom", formatters: [] }, calls: [call("write", { file_path: "a.wl", content: "x   \n" })] });
  assert.equal((await h.files())["a.wl"], "x   \n");
  const off = await run(t, { options: { diagnosticsAfterEdit: false, formatAfterEdit: "off", formatters: [formatter("first")] }, calls: [call("write", { file_path: "a.wl", content: "x   \n" })] });
  assert.equal((await off.h.files())["a.wl"], "x   \n");
});

test("an agent's own formatting setting wins, and the error block reads the formatted file", async (t) => {
  covers(t, "edit-feedback.formatAfterEdit:per-agent");
  const { h, text } = await run(t, { options: { formatAfterEdit: "off", formatters: [formatter("ERROR: added by the formatter")] }, agentOptions: { formatAfterEdit: "custom" }, calls: [call("write", { file_path: "a.wl", content: "x\n" })] });
  assert.equal((await h.files())["a.wl"], "x\n# formatted by ERROR: added by the formatter\n");
  assert.match(text, /ERROR \[2:16\] added by the formatter/);
});
