// The predefined items: LittleWhale's own, then other projects', each with the folder it shows in.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { readBuiltins } from "../builtins.mjs";

let root;
const id = (n) => `1e0a0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const put = async (path, value) => {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), typeof value === "string" ? value : JSON.stringify(value));
};

before(async () => {
  root = await mkdtemp(join(tmpdir(), "littlewhale-builtins-"));
  await put("agents/littlewhale/wizard.json", { id: id(1), name: "Wizard" });
  await put("agents/littlewhale/little-coder/scout.json", { id: id(5), name: "Scout" });
  await put("agents/littlewhale/little-coder/coder.json", { id: id(6), name: "Coder" });
  await put("agents/vendor/kilo/code.json", { id: id(2), name: "Code" });
  await put("agents/vendor/kilo/ask.json", { id: id(3), name: "Ask" });
  await put("agents/vendor/deepseek-harness/minimal.json", { id: id(4), name: "Minimal" });
  await put("agents/vendor/kilo/LICENSE", "MIT");
  await put("agents/vendor/kilo/broken.json", "{ not json");
  await put("agents/vendor/kilo/no-id.json", { name: "No id" });
});

after(() => rm(root, { recursive: true, force: true }));

test("LittleWhale's own come first, then those of its subfolders, then each project's in folder order, each with its folder", async () => {
  const items = await readBuiltins("agents", root);
  assert.deepEqual(
    items.map((item) => [item.name, item.folder]),
    [
      ["Wizard", ["LittleWhale"]],
      ["Coder", ["LittleWhale", "Little Coder"]],
      ["Scout", ["LittleWhale", "Little Coder"]],
      ["Minimal", ["Vendor", "DeepSeek Harness"]],
      ["Ask", ["Vendor", "Kilo"]],
      ["Code", ["Vendor", "Kilo"]],
    ],
  );
});

test("a kind without predefined items has none", async () => {
  assert.deepEqual(await readBuiltins("workflows", root), []);
});
