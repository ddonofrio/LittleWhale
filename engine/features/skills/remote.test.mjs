import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cacheFolderOf, planDownloads, pullSource, sourceFailedText } from "./remote.mjs";

test("a source's cache folder is a hash of its address in the engine's home", () => {
  assert.match(cacheFolderOf("/home", "https://x.test/skills"), /^\/home\/skills-cache\/[0-9a-f]{16}$/);
  assert.notEqual(cacheFolderOf("/home", "https://a.test"), cacheFolderOf("/home", "https://b.test"));
});

test("the plan keeps skills that list SKILL.md, have a safe name, and name files of the index's origin", () => {
  const index = {
    skills: [
      { name: "good", files: ["SKILL.md", "scripts/run.sh"] },
      { name: "nomanifest", files: ["x.md"] },
      { name: "Bad Name", files: ["SKILL.md"] },
      { name: "escape", files: ["SKILL.md", "../x"] },
      { name: "away", files: ["SKILL.md", "https://elsewhere.test/x"] },
    ],
  };
  const plan = planDownloads(index, "https://x.test/skills", "/cache");
  assert.deepEqual(plan.skills, [{ name: "good", root: "/cache/good", files: [{ url: "https://x.test/skills/good/SKILL.md", rel: "SKILL.md" }, { url: "https://x.test/skills/good/scripts/run.sh", rel: "scripts/run.sh" }] }]);
  assert.deepEqual(plan.skipped.map((item) => item.reason), ["skill entry missing SKILL.md", "skipping skill with unsafe name", "skipping skill with unsafe file path", "skipping skill with unsafe file path"]);
});

test("pulling downloads each planned file, and a source that cannot be fetched is reported", async (t) => {
  const cache = await mkdtemp(join(tmpdir(), "lw-remote-"));
  t.after(() => rm(cache, { recursive: true, force: true }));
  const served = { "https://x.test/index.json": { skills: [{ name: "a", files: ["SKILL.md"] }] }, "https://x.test/a/SKILL.md": "---\nname: a\ndescription: A.\n---\nbody" };
  const get = async (url) => (url in served ? { ok: true, json: async () => served[url], arrayBuffer: async () => new TextEncoder().encode(served[url]) } : { ok: false, status: 404 });
  assert.deepEqual(await pullSource("https://x.test", cache, { fetch: get }), { skills: ["a"], problems: [] });
  assert.match(await readFile(join(cache, "a", "SKILL.md"), "utf8"), /name: a/);
  assert.deepEqual(await pullSource("https://y.test", cache, { fetch: get }), { skills: [], problems: [sourceFailedText("https://y.test", "HTTP 404")] });
});
