// The formatter runner against the test formatter (e2e/fake-format.mjs), a local process.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { detectionChecks, formatFile } from "./formatter.mjs";

const FORMAT = fileURLToPath(new URL("./e2e/fake-format.mjs", import.meta.url));

async function folder(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-edit-feedback-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("formatters run in order, and a failing one is reported while the next still runs", async (t) => {
  const root = await folder(t);
  const file = join(root, "a.wl");
  await writeFile(file, "x  \n");
  const warnings = [];
  const ran = await formatFile(
    [
      { name: "one", command: [process.execPath, FORMAT, "one", "$FILE"], env: {} },
      { name: "broken", command: [join(root, "missing")], env: {} },
      { name: "two", command: [process.execPath, FORMAT, "two", "$FILE"], env: {} },
    ],
    file,
    { cwd: root, env: { PATH: process.env.PATH }, warn: (text) => warnings.push(text) },
  );
  assert.equal(ran, true);
  assert.equal(await readFile(file, "utf8"), "x\n# formatted by one\n# formatted by two\n");
  assert.match(warnings[0], /the formatter broken could not format/);
});

test("detection finds project files and node_modules programs from the file up to the folder, not above", async (t) => {
  const root = await folder(t);
  await mkdir(join(root, "src", "deep"), { recursive: true });
  await mkdir(join(root, "node_modules", ".bin"), { recursive: true });
  await writeFile(join(root, "package.json"), "{}");
  await writeFile(join(root, "node_modules", ".bin", "prettier"), "");
  const checks = detectionChecks(join(root, "src", "deep", "a.ts"), join(root, "src"));
  assert.equal(checks.findUp(["package.json"]), null);
  assert.equal(checks.bin("prettier"), null);
  const wide = detectionChecks(join(root, "src", "deep", "a.ts"), root);
  assert.equal(wide.findUp(["package.json"]), join(root, "package.json"));
  assert.equal(wide.bin("prettier"), join(root, "node_modules", ".bin", "prettier"));
  assert.equal(wide.which("node") ?? wide.which("sh"), wide.which("node") ? "node" : "sh");
});
