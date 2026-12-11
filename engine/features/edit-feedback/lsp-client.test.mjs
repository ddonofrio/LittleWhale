// The diagnostics client against the test server (e2e/diag-server.mjs), a local process; no runtime, no network.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createLspPool } from "./lsp-client.mjs";
import { serverTable } from "./rules.mjs";

const SERVER = fileURLToPath(new URL("./e2e/diag-server.mjs", import.meta.url));

async function folder(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-edit-feedback-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function pool(t, root, args = []) {
  const servers = serverTable({}, [{ id: "diag", command: process.execPath, args: [SERVER, ...args], extensions: [".wl"], env: [] }]);
  const made = createLspPool({ servers, root, env: { PATH: process.env.PATH } });
  t.after(() => made.close());
  return made;
}

test("pushed errors of an opened file and of the files it breaks are gathered", async (t) => {
  const root = await folder(t);
  const file = join(root, "a.wl");
  await writeFile(file, "ok\nERROR: bad thing\nBREAKS b.wl\n");
  const lsp = pool(t, root);
  const diagnostics = await lsp.touch([file]);
  assert.equal(diagnostics.get(file)[0].message, "bad thing");
  assert.equal(diagnostics.get(join(root, "b.wl"))[0].message, "broken by a.wl");
});

test("a changed file's errors replace the earlier ones", async (t) => {
  const root = await folder(t);
  const file = join(root, "a.wl");
  await writeFile(file, "ERROR: first\n");
  const lsp = pool(t, root);
  await lsp.touch([file]);
  await writeFile(file, "fine\n");
  assert.deepEqual((await lsp.touch([file])).get(file), []);
});

test("a server that answers pulls is asked for the document's errors", async (t) => {
  const root = await folder(t);
  const file = join(root, "a.wl");
  await writeFile(file, "ERROR: pulled\n");
  const lsp = pool(t, root, ["--pull"]);
  assert.equal((await lsp.touch([file])).get(file)[0].message, "pulled");
});

test("a file no server reads is not read, and a server that cannot start gives nothing", async (t) => {
  const root = await folder(t);
  const lsp = pool(t, root);
  assert.equal(lsp.reads(join(root, "a.md")), false);
  const warnings = [];
  const broken = createLspPool({ servers: serverTable({}, [{ id: "none", command: join(root, "missing-server"), args: [], extensions: [".wl"], env: [] }]), root, env: {}, warn: (text) => warnings.push(text) });
  await writeFile(join(root, "a.wl"), "ERROR: x\n");
  assert.equal((await broken.touch([join(root, "a.wl")])).size, 0);
  assert.match(warnings[0], /could not start/);
  await broken.close();
});
