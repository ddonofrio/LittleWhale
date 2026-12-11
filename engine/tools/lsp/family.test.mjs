import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import lsp, { foundServers, GROUP_ID, SERVERS } from "./family.mjs";

test("the lsp family is a sound declaration that needs one of the known language servers", () => {
  assert.deepEqual(problemsOfFamily(lsp), []);
  assert.deepEqual(lsp.tools[0].needs, { binary: Object.values(SERVERS).map((server) => server.command) });
});

test("only the known servers on the PATH are mounted", () => {
  const found = foundServers((name) => name === "gopls" || name === "clangd");
  assert.deepEqual(Object.keys(found), ["go", "c"]);
  assert.deepEqual(found.go, { command: "gopls", args: [], extensionToLanguage: { ".go": "go" } });
});

test("lsp runs on an isolated registry of its own, with the stdio provider and the tool", () => {
  const out = lsp.compile({ binaries: (name) => name === "typescript-language-server", vendor: "/opt/dsh" });
  const [group] = out.preset;
  assert.equal(group.id, GROUP_ID);
  assert.deepEqual(group.isolate, { lsp: true });
  assert.deepEqual(group.config.map((row) => row.name), [
    "file:///opt/dsh/packages/lsp/lsp/lib/index.js",
    "file:///opt/dsh/packages/lsp/lsp-stdio/lib/index.js",
    "file:///opt/dsh/packages/lsp/tool-lsp/lib/index.js",
  ]);
  assert.deepEqual(Object.keys(group.config[1].config.servers), ["typescript"]);
  assert.deepEqual(out.surface, { lsp: { from: "lsp" } });
});
