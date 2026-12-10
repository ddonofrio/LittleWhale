import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { deepseekUpdate, sectionText } from "./plugin.mjs";
import {
  bytesOf,
  cutBytes,
  digestOf,
  dshBaseline,
  dshChanges,
  foldersBelowRoot,
  kiloReadReminder,
  littlewhaleSection,
  pickInFolder,
  readInstruction,
  touchedPath,
  unslothBlock,
  unslothTruncatedNote,
  withinBudget,
} from "./rules.mjs";

/** A temporary environment folder with files, removed after the test. */
async function folderWith(t, files) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "lw-instructions-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(folder, path, ".."), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  return folder;
}

test("the project-instructions feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile gives each agent a row with its style and the folder; none without files or global text", () => {
  const options = { instructionFiles: ["AGENTS.md"], instructionChain: "first-match", instructionsMaxBytes: null, nestedInstructions: "off", globalInstructions: "" };
  const out = feature.compile({ definition: { preset: "kilo" }, options, paths: { environment: "/env" } });
  assert.deepEqual(out.preset({ id: "a" }), [{
    id: "littlewhale-project-instructions",
    name: PLUGIN,
    config: { style: "kilo", names: ["AGENTS.md"], chain: "first-match", maxBytes: null, nested: "off", global: "", folder: "/env", placement: "tool-result" },
  }]);
  assert.deepEqual(feature.compile({ definition: {}, options: { ...options, instructionFiles: [] }, paths: { environment: "/env" } }).preset({ id: "a" }), []);
});

test("a folder's files follow the chain rule, and an instruction file linking out is not read", async (t) => {
  const folder = await folderWith(t, { "AGENTS.md": "", "CLAUDE.md": "B", "CONTEXT.md": "B\n" });
  const names = ["AGENTS.md", "CLAUDE.md", "CONTEXT.md"];
  const pick = (chain) => pickInFolder({ dir: folder, folder, names, chain }).map((file) => file.path.slice(folder.length + 1));
  assert.deepEqual(pick("first-match"), ["AGENTS.md"]);
  assert.deepEqual(pick("first-non-empty"), ["CLAUDE.md"]);
  assert.deepEqual(pick("all-files"), ["AGENTS.md", "CLAUDE.md"], "CONTEXT.md repeats CLAUDE.md's trimmed text");
  const outside = await folderWith(t, { "x.md": "secret" });
  await symlink(join(outside, "x.md"), join(folder, "LINK.md"));
  assert.equal(readInstruction(join(folder, "LINK.md"), folder), null);
  assert.equal(readInstruction(join(folder, "CLAUDE.md"), folder), "B");
});

test("nested folders lie between a file and the root, and a tool call's path resolves against the folder", () => {
  assert.deepEqual(foldersBelowRoot("/env/a/b/c.txt", "/env"), ["/env/a", "/env/a/b"]);
  assert.deepEqual(foldersBelowRoot("/env/c.txt", "/env"), []);
  assert.deepEqual(foldersBelowRoot("/other/c.txt", "/env"), []);
  assert.equal(touchedPath({ file_path: " a/b.txt " }, "/env"), "/env/a/b.txt");
  assert.equal(touchedPath({ path: "x" }, "/env"), undefined);
});

test("a cut never splits a character", () => {
  assert.equal(cutBytes("aé", 2), "a");
  assert.equal(cutBytes("abc", 5), "abc");
});

test("DeepSeek Harness's baseline leaves out the broadest files first, then cuts the last, within the budget", () => {
  const files = [{ display: "AGENTS.md", content: "a".repeat(300) }, { display: "sub/AGENTS.md", content: "b".repeat(300) }];
  assert.equal(dshBaseline([], 100), "");
  assert.match(dshBaseline(files, null), /Instructions from: AGENTS\.md\n\na{300}\n\nInstructions from: sub\/AGENTS\.md/);
  const omitted = dshBaseline(files, 700);
  assert.ok(bytesOf(omitted) <= 700);
  assert.match(omitted, /^<system-reminder>\nWorkspace instruction budget 700 bytes: omitted AGENTS\.md\n\n/);
  const cut = dshBaseline(files, 500);
  assert.ok(bytesOf(cut) <= 500);
  assert.match(cut, /omitted AGENTS\.md; truncated sub\/AGENTS\.md from 300 to \d+ bytes/);
});

test("DeepSeek Harness's change batch words additions, updates, and removals as it does", () => {
  const text = dshChanges([{ action: "set", display: "global instructions", content: "G" }, { action: "remove", display: "AGENTS.md" }]);
  assert.match(text, /^<system-reminder>\nAdditional instructions from: global instructions\n\nThese user-global instructions apply to all work\./);
  assert.match(text, /Instructions removed: AGENTS\.md\n\nThe previously loaded instructions from this file no longer apply\.\n<\/system-reminder>$/);
  assert.equal(dshChanges([]), "");
});

test("an update tells the baseline first, then only what changed", () => {
  const base = [{ display: "AGENTS.md", content: "A" }];
  const first = deepseekUpdate({ told: {}, base, pending: [], contentNow: () => null, maxBytes: null, first: true });
  assert.deepEqual(first.after, { "AGENTS.md": digestOf("A") });
  const same = deepseekUpdate({ told: first.after, base, pending: [], contentNow: () => "A", maxBytes: null, first: false });
  assert.equal(same.text, "");
  const changed = deepseekUpdate({ told: first.after, base: [{ display: "AGENTS.md", content: "B" }], pending: [{ display: "s/AGENTS.md", content: "S" }], contentNow: () => "B", maxBytes: null, first: false });
  assert.match(changed.text, /Updated instructions from: AGENTS\.md[\s\S]*Additional instructions from: s\/AGENTS\.md/);
  assert.deepEqual(Object.keys(changed.after), ["AGENTS.md", "s/AGENTS.md"]);
});

test("the other styles' budgets: in total for LittleWhale's and Kilo Code's, per file for Unsloth Studio's", () => {
  const files = [{ path: "/env/AGENTS.md", display: "AGENTS.md", content: "abcdef" }, { path: "/env/CLAUDE.md", display: "CLAUDE.md", content: "ghi" }];
  assert.deepEqual(withinBudget(files, 4), { files: [{ ...files[0], content: "abcd", cut: true }], omitted: ["CLAUDE.md"] });
  assert.equal(littlewhaleSection(withinBudget(files, 4).files, ["CLAUDE.md"]), "Follow these project instructions.\n\nFrom AGENTS.md:\nabcd\n[AGENTS.md was cut short.]\n\n[Left out for length: CLAUDE.md.]");
  assert.equal(sectionText({ style: "kilo", maxBytes: null }, files), "Instructions from: /env/AGENTS.md\nabcdef\n\nInstructions from: /env/CLAUDE.md\nghi");
  assert.equal(unslothBlock(files, 4), "<agents_md>\n# Source: AGENTS.md\n\nabcd\n[AGENTS.md truncated at 4 bytes]\n\n# Source: CLAUDE.md\n\nghi\n</agents_md>");
  assert.equal(unslothTruncatedNote("x/AGENTS.md", 32768), "\n[AGENTS.md truncated at 32 KiB]");
  assert.equal(sectionText({ style: "littlewhale", maxBytes: null }, []), "");
});

test("Kilo Code's read reminder lists each nested file by path", () => {
  assert.equal(kiloReadReminder([{ path: "/env/s/AGENTS.md", content: "S" }]), "\n\n<system-reminder>\nInstructions from: /env/s/AGENTS.md\nS\n</system-reminder>");
});
