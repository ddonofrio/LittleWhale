// The lsp family through the public API, on the scripted model, against the word server (word-server.mjs), a small
// language server put on the PATH as `typescript-language-server` for this file.
import assert from "node:assert/strict";
import { dirname } from "node:path";
import { after, before } from "node:test";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { serverOnPath } from "./server-bin.mjs";

let off;
before(async () => {
  off = await serverOnPath();
});
after(() => off());

const SOURCE = "function greet(name) {\n  return `hi ${name}`;\n}\n\nconst a = greet('x');\nconst b = greet('y');\n";
const FILES = { "src/main.ts": SOURCE, "notes.md": "greet\n" };

/** Run the lead through `calls`; resolve with the harness and each tool result's text. */
async function ask(t, calls) {
  const h = await harness(t, { agents: [{ tools: ["lsp"] }], files: FILES, script: [...calls, say("Done.")] });
  await h.send("Find where greet is defined.");
  return { h, texts: toolResults(h.requests().at(-1)).map((result) => result.text) };
}

test("lsp goes to a symbol's definition, from a one-based line and column", async (t) => {
  covers(t, "tool.lsp:valid");
  const { h, texts } = await ask(t, [call("lsp", { operation: "goToDefinition", file_path: "src/main.ts", line: 5, character: 11 })]);
  assert.equal(texts[0], "src/main.ts:1:10");
  assert.deepEqual(toolNames(h.requests()[0]), ["lsp"]);
});

test("lsp finds references, implementations, and hover text", async (t) => {
  covers(t, "tool.lsp:operations");
  const { texts } = await ask(t, [
    call("lsp", { operation: "findReferences", file_path: "src/main.ts", line: 1, character: 10 }),
    call("lsp", { operation: "hover", file_path: "src/main.ts", line: 6, character: 11 }),
    call("lsp", { operation: "goToImplementation", file_path: "src/main.ts", line: 6, character: 11 }),
  ]);
  assert.equal(texts[0], "src/main.ts:1:10\nsrc/main.ts:5:11\nsrc/main.ts:6:11");
  assert.equal(texts[1], "greet: defined on line 1");
  assert.equal(texts[2], "No results.");
});

test("an operation lsp does not have, or a line before the first, comes back as an error", async (t) => {
  covers(t, "tool.lsp:invalid-arguments");
  const { texts } = await ask(t, [
    call("lsp", { operation: "rename", file_path: "src/main.ts", line: 6, character: 11 }),
    call("lsp", { operation: "hover", file_path: "src/main.ts", line: 0, character: 1 }),
  ]);
  assert.equal(texts[0], 'Error: invalid arguments: "operation" must be one of ["goToDefinition","findReferences","goToImplementation","hover"]');
  assert.equal(texts[1], "Error: invalid arguments: line must be a positive integer (one-based)");
});

test("a file no server reads, or that does not exist, comes back as an error", async (t) => {
  covers(t, "tool.lsp:failure");
  const { texts } = await ask(t, [
    call("lsp", { operation: "hover", file_path: "notes.md", line: 1, character: 1 }),
    call("lsp", { operation: "hover", file_path: "src/missing.ts", line: 1, character: 1 }),
  ]);
  assert.equal(texts[0], 'Error: no LSP provider handles "notes.md"');
  assert.match(texts[1], /^Error: source "src\/missing\.ts" could not be read: .*not found$/);
});

test("a file outside the environment is refused", async (t) => {
  covers(t, "tool.lsp:boundary");
  const { texts } = await ask(t, [call("lsp", { operation: "hover", file_path: "/etc/hosts.ts", line: 1, character: 1 })]);
  assert.equal(texts[0], 'Error: source "/etc/hosts.ts" resolves outside the workspace');
});

test("lsp is not offered when no known language server is on the PATH", async (t) => {
  covers(t, "tool.lsp:unavailable");
  const path = process.env.PATH;
  // Only Node's own folder: the engine still starts, and no language server is found.
  process.env.PATH = dirname(process.execPath);
  let h;
  try {
    h = await harness(t, { agents: [{ tools: ["lsp"] }], script: [say("Done.")] });
  } finally {
    process.env.PATH = path;
  }
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
  assert.equal(h.node.notes.length, 1);
  assert.match(h.node.notes[0], /^The tool lsp is not offered to Lead: it needs one of the programs typescript-language-server, pyright-langserver, gopls, rust-analyzer, clangd, and this machine has none on its PATH\.$/);
});
