import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_VENDOR, dshPluginURL } from "./dsh.mjs";

test("a package's plugin URL is its built entry under the given DeepSeek Harness folder", () => {
  assert.equal(dshPluginURL("lsp/tool-lsp", "/opt/dsh"), "file:///opt/dsh/packages/lsp/tool-lsp/lib/index.js");
  const url = dshPluginURL("lsp/tool-lsp");
  assert.ok(url.startsWith("file://"));
  assert.equal(existsSync(fileURLToPath(url)), existsSync(`${DEFAULT_VENDOR}/packages/lsp/tool-lsp/lib/index.js`));
});
