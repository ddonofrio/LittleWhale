// The two rules of how the repository is documented (DEVELOPMENT.md, "How the repository is documented"): the READMEs
// form a tree, each folder that has one linked from the README above it, and the instructions for developing a folder
// are in the DEVELOPMENT.md beside its README. It reads the repository's own files, those git tracks and those it would
// track, and leaves vendor/ out, where each tree keeps its own rules. links.test.mjs checks that the links lead
// somewhere; this test checks that the links the rules need are there.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { REPOSITORY } from "./docs.mjs";
import { linksOf, ownFiles } from "./links.mjs";

/** The files the rules do not apply to, each with the reason. */
const EXEMPT = {
  // The rules file a Kanban board writes into another project that has none: content for that project, not
  // instructions for developing this folder, so no README beside it introduces it as such.
  "boards/littlewhale/rules/DEVELOPMENT.md": "content a board gives to another project",
};

// The shared directory of the LWIE contest (inference/share/game-manual.md): two branches keep it identical, and
// neither may write on the other outside it, so nothing in it can depend on a README above it.
const SHARED = "inference/share";
const shared = (path) => path === SHARED || path.startsWith(`${SHARED}/`);

const FILES = ownFiles();
const READMES = new Set(FILES.filter((path) => posix.basename(path) === "README.md").map((path) => posix.dirname(path)));

/** The folders and files a Markdown file links to, relative to the repository's root, without `#anchor` or a final `/`. */
function targetsOf(file) {
  const text = readFileSync(join(REPOSITORY, file), "utf8");
  return new Set(
    linksOf(text).flatMap(({ target }) => {
      const path = target.split("#")[0];
      if (!path) return [];
      try {
        return [posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(path))).replace(/\/$/, "")];
      } catch {
        return [];
      }
    }),
  );
}

/** Whether a file links to a folder, by the folder itself or by its README. */
function linksFolder(file, folder) {
  const targets = targetsOf(file);
  return targets.has(folder) || targets.has(posix.join(folder, "README.md"));
}

/** The nearest folder above `folder` that holds a README, `.` for the root. */
function readmeAbove(folder) {
  let above = posix.dirname(folder);
  while (above !== "." && !READMES.has(above)) above = posix.dirname(above);
  return above;
}

/** The text of a Markdown section, from its `## heading` to the next heading of its level or above, without fenced code. */
function section(file, heading) {
  const lines = withoutFences(readFileSync(join(REPOSITORY, file), "utf8")).split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start < 0) return null;
  const end = lines.findIndex((line, index) => index > start && /^#{1,2}\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n");
}

/** A Markdown text with its fenced code blocks blanked; code spans are kept, since the indexes name folders in them. */
function withoutFences(text) {
  let fence = null;
  return text
    .split("\n")
    .map((line) => {
      const opening = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (opening && opening[1][0] === fence[0] && opening[1].length >= fence.length) fence = null;
        return "";
      }
      if (opening) fence = opening[1];
      return opening ? "" : line;
    })
    .join("\n");
}

/** The folders a text names in code spans, such as `` `engine/` `` or `` `vendor/kilo/` ``, without the final `/`. */
function foldersNamed(text) {
  return [...text.matchAll(/`([^`\s]+)\/`/g)].map((match) => match[1]);
}

/** The folders named in the first cell of each row of the root README's "Repository layout" table. */
function layoutOfReadme() {
  const text = section("README.md", "Repository layout") ?? "";
  return text
    .split("\n")
    .filter((line) => /^\|/.test(line) && !/^\|\s*-/.test(line))
    .flatMap((line) => foldersNamed(line.split("|")[1] ?? ""));
}

/** The head of a list item: what it is about, before the first `: ` outside its links. */
function headOf(item) {
  return item.replace(/\]\([^)]*\)/g, "]").split(/:\s/)[0];
}

/** The folders named at the head of each item of AGENTS.md's "Repository layout" list. */
function layoutOfAgents() {
  const text = section("AGENTS.md", "Repository layout") ?? "";
  return text
    .split("\n")
    .filter((line) => /^- /.test(line))
    .flatMap((line) => foldersNamed(headOf(line)));
}

test("every folder that holds a README is linked from the README of the nearest folder above it that has one", () => {
  const missing = [...READMES]
    .filter((folder) => folder !== "." && !shared(folder))
    .map((folder) => ({ folder, above: readmeAbove(folder) }))
    .filter(({ folder, above }) => !linksFolder(posix.join(above, "README.md"), folder));
  const report = missing.map(({ folder, above }) => `${posix.join(above, "README.md")}: add a line for ${folder}/ that links ${folder}/README.md and says what it holds and when to go there`).join("\n");
  assert.equal(missing.length, 0, `Folders whose README nothing above links:\n${report}`);
});

test("every DEVELOPMENT.md is linked from the README beside it", () => {
  const missing = FILES.filter((path) => posix.basename(path) === "DEVELOPMENT.md" && !EXEMPT[path] && !shared(path)).filter((path) => {
    const folder = posix.dirname(path);
    return !READMES.has(folder) || !targetsOf(posix.join(folder, "README.md")).has(path);
  });
  const report = missing.map((path) => `${posix.join(posix.dirname(path), "README.md")}: say near its top that the instructions for changing this folder are in DEVELOPMENT.md, with a link to it`).join("\n");
  assert.equal(missing.length, 0, `DEVELOPMENT.md files their README does not link:\n${report}`);
});

test("no file is named contributing.md: a folder's development instructions are its DEVELOPMENT.md", () => {
  const found = FILES.filter((path) => posix.basename(path).toLowerCase() === "contributing.md");
  const report = found.map((path) => `${path}: move it into ${posix.join(posix.dirname(path) === "." ? "" : posix.dirname(path), "DEVELOPMENT.md")} of the folder it is about, and move the links to it`).join("\n");
  assert.equal(found.length, 0, `Development instructions outside a DEVELOPMENT.md:\n${report}`);
});

test("AGENTS.md's index and the root README's Repository layout table name the same folders", () => {
  const readme = new Set(layoutOfReadme());
  const agents = new Set(layoutOfAgents());
  assert.ok(readme.size, 'README.md: keep a "## Repository layout" table whose first cell names each folder, such as `engine/`');
  assert.ok(agents.size, 'AGENTS.md: keep a "## Repository layout" list whose items start with the folder they describe, such as [`engine/`](engine/README.md):');
  const onlyReadme = [...readme].filter((folder) => !agents.has(folder));
  const onlyAgents = [...agents].filter((folder) => !readme.has(folder));
  const report = [
    ...onlyReadme.map((folder) => `AGENTS.md: add an item for ${folder}/ to "Repository layout", as the README's table has`),
    ...onlyAgents.map((folder) => `README.md: add a row for ${folder}/ to "Repository layout", as AGENTS.md's index has`),
  ].join("\n");
  assert.equal(onlyReadme.length + onlyAgents.length, 0, `The two indexes disagree:\n${report}`);
});

test("every top-level folder of the repository is named in the root README's Repository layout table", () => {
  const named = new Set(layoutOfReadme().map((folder) => folder.split("/")[0]));
  const folders = [...new Set([...FILES, "vendor/"].filter((path) => path.includes("/")).map((path) => path.split("/")[0]))];
  const missing = folders.filter((folder) => !named.has(folder));
  const report = missing.map((folder) => `README.md: add a row for \`${folder}/\` to "Repository layout", linked to its README when it has one, saying what it holds and when to go there`).join("\n");
  assert.equal(missing.length, 0, `Top-level folders the README does not name:\n${report}`);
});

test("the exempt files exist, so that an exemption does not outlive its file", () => {
  for (const path of Object.keys(EXEMPT)) assert.ok(FILES.includes(path), `engine/scripts/readme-tree.test.mjs: remove ${path} from EXEMPT, since it is gone`);
  assert.ok(READMES.has(SHARED), `engine/scripts/readme-tree.test.mjs: remove SHARED, since ${SHARED}/README.md is gone`);
});

test("the index readers take the folders a row or an item is about, not those its description names", () => {
  assert.deepEqual(foldersNamed("| [`engine/`](engine/README.md), `web/` |".split("|")[1]), ["engine", "web"]);
  assert.deepEqual(foldersNamed(headOf("- [`tools/`](tools/README.md), [`prompts/`](prompts/README.md): the libraries; see `web/`")), ["tools", "prompts"]);
  assert.equal(withoutFences("a\n```\n`x/`\n```\nb"), "a\n\n\n\nb");
});
