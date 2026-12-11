import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ignored, ignorePatterns, isBinary, readText, scanFolder, searchPrefix } from "./files.mjs";

test("a .gitignore's patterns name files anywhere, anchored paths, and folders; comments and negations are skipped", () => {
  const patterns = ignorePatterns("# comment\n*.log\n/build/\ndocs/private.md\n!keep.log\n\n");
  assert.deepEqual(patterns, [{ glob: "*.log", anchored: false, folder: false }, { glob: "build", anchored: true, folder: true }, { glob: "docs/private.md", anchored: true, folder: false }]);
  assert.equal(ignored("deep/x.log", false, patterns), true);
  assert.equal(ignored("build", true, patterns), true);
  assert.equal(ignored("build", false, patterns), false);
  assert.equal(ignored("docs/private.md", false, patterns), true);
  assert.equal(ignored("other/private.md", false, patterns), false);
});

test("a NUL byte near the start marks a file binary", () => {
  assert.equal(isBinary(Buffer.from("plain text")), false);
  assert.equal(isBinary(Buffer.from([65, 0, 66])), true);
});

test("a folder's text files are listed in order, without skipped folders, ignored files, large files, or past the count", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "lw-knowledge-files-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const path of ["b.md", "a/c.txt", "node_modules/x.js", ".littlewhale/transcript-lead.md", ".git/HEAD", "debug.log"]) {
    await mkdir(join(folder, path, ".."), { recursive: true });
    await writeFile(join(folder, path), "text");
  }
  await writeFile(join(folder, ".gitignore"), "*.log\n");
  await writeFile(join(folder, "big.txt"), "x".repeat(2000));
  await writeFile(join(folder, "image.bin"), Buffer.from([1, 0, 2]));
  const files = await scanFolder(folder, { maxBytes: 1000 });
  assert.deepEqual(files.map((file) => file.path), [".gitignore", "a/c.txt", "b.md", "image.bin"]);
  assert.equal(await readText(folder, "image.bin"), null);
  assert.equal(await readText(folder, "b.md"), "text");
  assert.equal(await readText(folder, "missing.md"), null);
  assert.equal((await scanFolder(folder, { maxFiles: 2 })).length, 2);
});

test("a search's folder is relative to the environment, and a path outside it is refused", () => {
  assert.equal(searchPrefix("/env", undefined), "");
  assert.equal(searchPrefix("/env", "."), "");
  assert.equal(searchPrefix("/env", "src/lib/"), "src/lib");
  assert.equal(searchPrefix("/env", "/env/docs"), "docs");
  assert.equal(searchPrefix("/env", "/env"), "");
  assert.equal(searchPrefix("/env", "../other"), null);
  assert.equal(searchPrefix("/env", "/etc"), null);
  assert.equal(searchPrefix("/env", "src/../../x"), null);
});
