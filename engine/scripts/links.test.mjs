import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { REPOSITORY } from "./docs.mjs";
import { anchorsOf, brokenLinks, linksOf, ownFiles } from "./links.mjs";

/**
 * The Markdown files of the repository's own whose links are not checked, each with the reason. A path that ends in
 * `/` stands for everything under it; `keep` names the files under it that are checked all the same.
 */
const NOT_CHECKED = [
  // vendor/ is left out by ownFiles(): each vendored tree keeps its own documents and rules.
  {
    path: ".agents/notes/",
    keep: [".agents/notes/README.md"],
    reason: "the log entries are a record of the past and keep the links they had when they were written",
  },
  {
    path: "prompts/",
    keep: ["prompts/README.md", "prompts/vendor/deepseek-harness/VENDORED.md", "prompts/vendor/kilo/VENDORED.md", "prompts/vendor/unsloth-studio/VENDORED.md", "prompts/littlewhale/tools/NOTICE.md"],
    reason:
      "prompts are text given to models, and those under prompts/vendor/ are other projects' text kept verbatim, whose example links (path/to/file.ts) lead nowhere on purpose; the folder's README, provenance notes and notice are documents and are checked",
  },
  {
    path: "boards/littlewhale/rules/",
    keep: [],
    reason: "the rules a board writes into another project that has none: their links are read from that project, not from this folder",
  },
  {
    path: "CLAUDE.md",
    keep: [],
    reason: "a symbolic link to AGENTS.md, which is checked; checking both would report each broken link twice",
  },
];

/** Whether NOT_CHECKED leaves a file, relative to the repository's root with `/`, out. */
function notChecked(path) {
  return NOT_CHECKED.some((rule) => (rule.path.endsWith("/") ? path.startsWith(rule.path) : path === rule.path) && !rule.keep.includes(path));
}

/**
 * The documents whose links must lead somewhere: every Markdown file of the repository's own that git tracks or
 * would track, outside vendor/, less those NOT_CHECKED names.
 */
function documentsToCheck() {
  return ownFiles()
    .filter((path) => path.endsWith(".md") && !notChecked(path))
    .map((path) => join(REPOSITORY, path));
}

test("every relative link of the repository's own documents leads somewhere", () => {
  const broken = documentsToCheck().flatMap((file) => brokenLinks(file));
  const report = broken.map((link) => `${relative(REPOSITORY, link.file)}:${link.line}: ${link.target}: ${link.problem}`).join("\n");
  assert.equal(broken.length, 0, `Links that lead nowhere; fix the link or the heading it names:\n${report}`);
});

test("every file NOT_CHECKED names still exists", () => {
  const files = new Set(ownFiles());
  const gone = NOT_CHECKED.flatMap((rule) => [rule.path, ...rule.keep]).filter((path) => (path.endsWith("/") ? ![...files].some((file) => file.startsWith(path)) : !files.has(path)));
  assert.deepEqual(gone, [], "engine/scripts/links.test.mjs: remove from NOT_CHECKED the paths that are gone");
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

test("footnote prose is not a link target but its inline links are checked", () => {
  const links = linksOf("Read this[^1].\n\n[^1]: Some prose and a [local link](notes.md).\n[ref]: target.md");
  assert.deepEqual(links.map((link) => link.target), ["notes.md", "target.md"]);
});
