import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { REPOSITORY } from "./docs.mjs";
import { anchorsOf, brokenLinks, linksOf } from "./links.mjs";

/** The documents whose links must lead somewhere: the engine's, the user guide's, and the tool library's and Web interface's READMEs. */
async function documentsToCheck() {
  const files = [];
  for (const folder of ["engine", "docs"]) {
    const root = join(REPOSITORY, folder);
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    files.push(
      ...entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .map((entry) => join(entry.parentPath, entry.name))
        .filter((path) => !relative(root, path).split(/[\\/]/).includes("node_modules"))
        .sort(),
    );
  }
  return [...files, join(REPOSITORY, "tools/README.md"), join(REPOSITORY, "web/README.md")];
}

test("every relative link of the engine's documents leads somewhere", async () => {
  const broken = (await documentsToCheck()).flatMap((file) => brokenLinks(file));
  const report = broken.map((link) => `${relative(REPOSITORY, link.file)}:${link.line}: ${link.target}: ${link.problem}`).join("\n");
  assert.equal(broken.length, 0, `Links that lead nowhere; fix the link or the heading it names:\n${report}`);
});

test("links in code are not followed, and web addresses are not checked", () => {
  const links = linksOf("[a](a.md) `[b](b.md)` [c](https://example.com)\n```\n[d](d.md)\n```\n[e]: e.md#x");
  assert.deepEqual(links.map((link) => link.target), ["a.md", "e.md#x"]);
});

test("headings give the anchors GitHub gives them", () => {
  const anchors = anchorsOf("# API\n## `node.command(name)`\n## Events\n### Events\n```\n# not a heading\n```\n<a id=\"here\"></a>");
  assert.deepEqual([...anchors].sort(), ["api", "events", "events-1", "here", "nodecommandname"]);
});

test("a missing file and a missing heading are both reported", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "links-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "b.md"), "# Here\n");
  await writeFile(join(folder, "a.md"), "[ok](b.md#here) [gone](c.md) [nohead](b.md#there) [self](#top)\n# Top\n");
  assert.deepEqual(
    brokenLinks(join(folder, "a.md")).map((link) => [link.target, link.problem]),
    [
      ["c.md", "no such file"],
      ["b.md#there", "no heading #there"],
    ],
  );
});
