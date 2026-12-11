import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_VENDOR, dshPluginURL, exportTarget, importDshDependency, importDshDependencyOf } from "./dsh.mjs";

test("a package's plugin URL is its built entry under the given DeepSeek Harness folder", () => {
  assert.equal(dshPluginURL("lsp/tool-lsp", "/opt/dsh"), "file:///opt/dsh/packages/lsp/tool-lsp/lib/index.js");
  const url = dshPluginURL("lsp/tool-lsp");
  assert.ok(url.startsWith("file://"));
  assert.equal(existsSync(fileURLToPath(url)), existsSync(`${DEFAULT_VENDOR}/packages/lsp/tool-lsp/lib/index.js`));
});

test("an exports map gives a subpath the file an ES module import matches", () => {
  const exports = { ".": { import: { types: "./a.d.mts", default: "./a.mjs" }, require: "./a.cjs" }, "./stdio": { require: "./s.cjs", import: "./s.mjs" } };
  assert.equal(exportTarget(exports, "."), "./a.mjs");
  assert.equal(exportTarget(exports, "./stdio"), "./s.mjs");
  assert.equal(exportTarget(exports, "./missing"), null);
  assert.equal(exportTarget("./main.js", "."), "./main.js");
  assert.equal(exportTarget({ import: "./i.js", require: "./r.cjs" }, "."), "./i.js");
});

test("a dependency of a DeepSeek Harness package is imported from that package's own node_modules", { skip: !existsSync(`${DEFAULT_VENDOR}/packages/mcp/mcp-client/node_modules/zod`) }, async () => {
  const { z } = await importDshDependency("mcp/mcp-client", "zod");
  assert.equal(typeof z.object, "function");
  const { serveStdio } = await importDshDependency("mcp/mcp-client", "@modelcontextprotocol/server/stdio");
  assert.equal(typeof serveStdio, "function");
});

test("a dependency of a DeepSeek Harness package's dependency is imported from the folder that holds them both", { skip: !existsSync(`${DEFAULT_VENDOR}/packages/experimental/browser-use-playwright-mcp/node_modules/@playwright/mcp`) }, async () => {
  const { chromium } = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core");
  assert.equal(typeof chromium.launch, "function");
});
