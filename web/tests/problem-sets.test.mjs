// Problem sets: LittleWhale's under problem-sets/littlewhale/, a person's under the home's problem-sets/, each a
// directory read into its problems and their sides, or into the first problem found in it.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { SOURCE_ROOT } from "../builtins.mjs";
import { listProblemSets, readProblemSet, readSetFolder } from "../problem-sets.mjs";

let home;
/** A moment of a board: the story and its task, the task taken and one commit of the Developer's on it, handed over. */
/** A commit's hash as git wrote it when a moment was recorded. */
const HASH = "bf06435e5684591dace1ad533af6d702c695c5b6";
const MOMENT = [
  { type: "create", actor: "human", ticketType: "story", title: "A house", description: "A house to walk through.", column: "refinement" },
  { type: "take", actor: "architect", ticket: "T-1" },
  { type: "note", actor: "architect", ticket: "T-1", kind: "note", note: "Design: one page." },
  { type: "create", actor: "architect", ticketType: "development", title: "Walls", description: "Build the walls.", column: "todo", parent: "T-1" },
  { type: "advance", actor: "architect", ticket: "T-1" },
  { type: "take", actor: "developer", ticket: "T-2" },
  { type: "work", actor: "developer", ticket: "T-2", files: "work/1", removed: ["src/old.js"], message: "Add the walls", commit: HASH },
  { type: "work", actor: "developer", ticket: "T-2", removed: ["src/walls.js"], message: "Take the walls out again" },
  { type: "advance", actor: "developer", ticket: "T-2", note: `Walls built: ${HASH.slice(0, 7)}.` },
];
const put = async (path, text) => {
  await mkdir(join(home, path, ".."), { recursive: true });
  await writeFile(join(home, path), typeof text === "string" ? text : JSON.stringify(text));
};
const set = (problems, more = {}) => ({ name: "Notes", kind: "A short note on one subject.", arrives: { on: "message" }, problems, ...more });

before(async () => {
  home = await mkdtemp(join(tmpdir(), "littlewhale-problem-sets-"));
  await put("problem-sets/notes/set.json", set([{ dir: "rain", name: "Rain", side: "train" }, { dir: "snow", name: "Snow", side: "aside" }]));
  await put("problem-sets/notes/problems/rain/problem.md", "# A note on rain\n\nWrite a note on rain.\n");
  await put("problem-sets/notes/problems/rain/folder/sources/rain.txt", "It rains.");
  await put("problem-sets/notes/problems/snow/problem.md", "# A note on snow\nWrite a note on snow.");
  await put("problem-sets/bad-side/set.json", set([{ dir: "rain", name: "Rain", side: "train" }, { dir: "snow", name: "Snow", side: "kept" }]));
  await put("problem-sets/bad-side/problems/rain/problem.md", "# Rain\n");
  await put("problem-sets/bad-side/problems/snow/problem.md", "# Snow\n");
  await put("problem-sets/no-title/set.json", set([{ dir: "rain", name: "Rain", side: "train" }]));
  await put("problem-sets/no-title/problems/rain/problem.md", "Write a note on rain.\n");
  await put("problem-sets/no-json/set.json", "{ not json");
  await put("problem-sets/3d-spa-creation/set.json", set([{ dir: "rain", name: "Rain", side: "train" }]));
  await put("problem-sets/3d-spa-creation/problems/rain/problem.md", "# Rain\n");
  const onBoard = { arrives: { on: "board", board: "b", column: "todo", type: "development" } };
  const momentsOnly = { arrives: { on: "board", board: "b" } };
  await put("problem-sets/tasks/set.json", set([{ dir: "walls", name: "Walls", side: "train" }, { dir: "alone", name: "Alone", side: "aside" }], onBoard));
  await put("problem-sets/tasks/problems/walls/problem.md", "# The walls under review\nThe Developer handed over the walls; the board calls the Peer reviewer.");
  await put("problem-sets/tasks/problems/walls/before.json", MOMENT);
  await put("problem-sets/tasks/problems/walls/work/1/src/walls.js", "export const walls = 4;\n");
  await put("problem-sets/tasks/problems/walls/work/1/test/walls.test.js", "// walls\n");
  await put("problem-sets/merges/set.json", set([{ dir: "walls", name: "Walls", side: "train" }], momentsOnly));
  await put("problem-sets/merges/problems/walls/problem.md", "# Walls\n");
  await put("problem-sets/merges/problems/walls/before.json", [MOMENT[0], { type: "attempt", actor: "architect", ticket: "T-1", arrival: 1 }, { type: "called", actor: "architect", ticket: "T-2" }, { type: "merge-done", actor: "system", ticket: "T-2" }, { type: "merge-ticket", ticket: "T-3" }, { type: "work", actor: "developer", ticket: "T-2", message: "Merge the story's branch", merges: "T-1" }]);
  await put("problem-sets/tasks/problems/alone/problem.md", "# Alone\nStory: As a person, I want nothing before.");
  const work = (fields = {}) => ({ type: "work", actor: "developer", ticket: "T-2", files: "work/1", message: "Add the walls", ...fields });
  for (const [slug, before, files = {}] of [
    ["before-json", "{ not json"],
    ["before-empty", []],
    ["before-object", { type: "create", actor: "human" }],
    ["before-no-type", [{ actor: "human" }]],
    ["before-no-actor", [{ type: "take", ticket: "T-1" }]],
    ["before-branch", [{ type: "branch", actor: "architect", ticket: "T-1", branch: "kanban/T-1" }]],
    ["before-call", [{ type: "call", actor: "architect", ticket: "T-1" }]],
    ["before-run", [{ type: "take", actor: "architect", ticket: "T-1", run: "r-1" }]],
    ["before-revision", [{ type: "advance", actor: "architect", ticket: "T-1", revision: 3 }]],
    ["before-at", [{ type: "note", actor: "architect", ticket: "T-1", note: "Hi.", at: "2026-01-01T00:00:00.000Z" }]],
    ["before-merge-actor", [{ type: "merge-done", actor: "architect", ticket: "T-2" }]],
    ["before-system", [{ type: "take", actor: "system", ticket: "T-2" }]],
    ["before-called-extra", [{ type: "called", actor: "architect", ticket: "T-2", note: "Back." }]],
    ["before-called-system", [{ type: "called", actor: "system", ticket: "T-2" }]],
    ["before-called-ticket", [{ type: "called", actor: "architect" }]],
    ["before-work-files", [work({ files: 3 })], { "work/1/a.js": "a" }],
    ["before-work-message", [work({ message: " " })], { "work/1/a.js": "a" }],
    ["before-work-outside", [work({ files: "../elsewhere" })]],
    ["before-work-folder", [work({ files: "folder/src" })], { "folder/src/a.js": "a" }],
    ["before-work-missing", [work({ files: "work/9" })]],
    ["before-work-extra", [work({ column: "todo" })], { "work/1/a.js": "a" }],
    ["before-work-nothing", [work({ files: undefined, removed: [] })]],
    ["before-work-merges", [work({ merges: 3 })], { "work/1/a.js": "a" }],
    ["before-work-hash", [work({ commit: "ABC1234" })], { "work/1/a.js": "a" }],
    ["before-work-hash-twice", [work({ commit: HASH }), work({ files: undefined, removed: ["a.js"], commit: HASH })], { "work/1/a.js": "a" }],
    ["before-stray", MOMENT, { "work/1/a.js": "a", "befor.json": "[]" }],
    ["before-unnamed", MOMENT, { "work/1/a.js": "a", "work/2/b.js": "b" }],
    ["above-left", null, { "above.json": "[]" }],
  ]) {
    await put(`problem-sets/${slug}/set.json`, set([{ dir: "walls", name: "Walls", side: "train" }], before === null ? onBoard : momentsOnly));
    await put(`problem-sets/${slug}/problems/walls/problem.md`, "# Walls\n");
    if (before !== null) await put(`problem-sets/${slug}/problems/walls/before.json`, before);
    for (const [path, text] of Object.entries(files)) await put(`problem-sets/${slug}/problems/walls/${path}`, text);
  }
  await put("problem-sets/before-message/set.json", set([{ dir: "walls", name: "Walls", side: "train" }]));
  await put("problem-sets/before-message/problems/walls/problem.md", "# Walls\n");
  await put("problem-sets/before-message/problems/walls/before.json", [{ type: "create", actor: "human", ticketType: "story", title: "Walls", column: "refinement" }]);
  for (const [slug, arrives, ticket] of [
    ["place-missing", { on: "board", board: "b" }, true],
    ["place-moments", { on: "board", board: "b", column: "todo", type: "development" }, false],
  ]) {
    await put(`problem-sets/${slug}/set.json`, set([{ dir: "walls", name: "Walls", side: "train" }], { arrives }));
    await put(`problem-sets/${slug}/problems/walls/problem.md`, "# Walls\n");
    if (!ticket) {
      await put(`problem-sets/${slug}/problems/walls/before.json`, MOMENT);
      await put(`problem-sets/${slug}/problems/walls/work/1/a.js`, "a");
    }
  }
  await put("problem-sets/loose-file.txt", "not a set");
  await put("elsewhere/kept/set.json", set([{ dir: "rain", name: "Rain", side: "train" }]));
  await put("elsewhere/kept/problems/rain/problem.md", "# Rain\n");
  await symlink(join(home, "elsewhere", "kept"), join(home, "problem-sets", "linked"), "dir");
});

after(() => rm(home, { recursive: true, force: true }));

test("the predefined set reads, its building trains and its house is aside", async () => {
  const sets = await listProblemSets(home);
  const spa = sets.find((each) => each.slug === "3d-spa-creation" && each.builtin);
  assert.ok(spa, "problem-sets/littlewhale/3d-spa-creation is listed as LittleWhale's");
  assert.equal(spa.problem, null);
  assert.equal(spa.name, "3D SPA creation");
  assert.deepEqual(spa.arrives, { on: "board", board: "1e0a0240-0000-4000-8000-000000000001", column: "refinement", type: "story" });
  assert.deepEqual(
    spa.problems.map(({ dir, side, title }) => [dir, side, title]),
    [
      ["3d-building", "train", "A 3D building to walk through"],
      ["3d-house", "aside", "A small 3D house to walk through"],
    ],
  );
  assert.equal(spa.folder, join(SOURCE_ROOT, "problem-sets", "littlewhale", "3d-spa-creation"));
});

test("the Developer's predefined set reads as two moments of the board: the story created by the person, taken by the Architect with its design note, its development ticket created in To do under it, the story advanced", async () => {
  const sets = await listProblemSets(home);
  const development = sets.find((each) => each.slug === "3d-spa-development" && each.builtin);
  assert.ok(development, "problem-sets/littlewhale/3d-spa-development is listed as LittleWhale's");
  assert.equal(development.problem, null);
  assert.equal(development.name, "3D SPA development");
  assert.deepEqual(development.arrives, { on: "board", board: "1e0a0240-0000-4000-8000-000000000001" }, "every problem is a moment: the set puts no ticket");
  assert.deepEqual(
    development.problems.map(({ dir, side, title }) => [dir, side, title]),
    [
      ["3d-building-stepping", "train", "Stepping in the 3D building"],
      ["3d-house-look-and-move", "aside", "Looking and moving in the 3D house"],
    ],
  );
  const read = await readProblemSet(home, "3d-spa-development");
  const spa = await readProblemSet(home, "3d-spa-creation");
  const stories = Object.fromEntries(spa.problems.map((item) => [item.dir, item]));
  for (const [dir, from] of [["3d-building-stepping", "3d-building"], ["3d-house-look-and-move", "3d-house"]]) {
    const problem = read.problems.find((item) => item.dir === dir);
    assert.equal(problem.folder, null, `${dir} starts from an empty folder, which the board makes a new project`);
    assert.deepEqual(problem.before.map((entry) => [entry.type, entry.actor, entry.ticket ?? null]), [["create", "human", null], ["take", "architect", "T-1"], ["note", "architect", "T-1"], ["create", "architect", null], ["advance", "architect", "T-1"]]);
    const [story, , note, task] = problem.before;
    assert.deepEqual([story.ticketType, story.column, story.title, story.description], ["story", "refinement", stories[from].title, stories[from].text], `${dir}'s story is 3D SPA creation's ${from}, as the reference was given it`);
    assert.match(note.note, /^Design note\n\nStory: /, "with the design note the reference left on it");
    assert.deepEqual([task.ticketType, task.column, task.parent], ["development", "todo", "T-1"]);
    assert.match(task.description, /^Story: .+\nBuilds: .+\nNot touched: .+\nAccepted when: /s, `${dir}'s ticket is written in the parts a team writes it in`);
  }
});

test("a moment of the board reads: its entries in order, each work entry with its files found, sorted, its recorded hash, and a commit that only removes with no files", async () => {
  const tasks = await readProblemSet(home, "tasks");
  assert.equal(tasks.problem, null);
  const [walls, alone] = tasks.problems;
  assert.equal(walls.before.length, MOMENT.length);
  assert.deepEqual(walls.before.slice(0, 6), MOMENT.slice(0, 6));
  assert.deepEqual(walls.before[8], MOMENT[8]);
  const { folder, ...commit } = walls.before[6];
  assert.deepEqual(commit, { type: "work", actor: "developer", ticket: "T-2", files: "work/1", removed: ["src/old.js"], message: "Add the walls", commit: HASH, paths: ["src/walls.js", "test/walls.test.js"] });
  assert.deepEqual(walls.before[7], { type: "work", actor: "developer", ticket: "T-2", files: null, removed: ["src/walls.js"], message: "Take the walls out again", folder: null, paths: [] }, "a commit that only removes has no folder of files");
  assert.equal(folder, join(home, "problem-sets", "tasks", "problems", "walls", "work", "1"));
  assert.deepEqual(alone.before, [], "a problem that is a ticket has no moment");
  const merges = await readProblemSet(home, "merges");
  assert.equal(merges.problem, null, "merge-done and merge-ticket name the board as its events do, system, or no actor; a creator's call reads");
  assert.deepEqual(merges.problems[0].before.at(-1), { type: "work", actor: "developer", ticket: "T-2", files: null, removed: [], message: "Merge the story's branch", merges: "T-1", folder: null, paths: [] }, "a merge commit may write and remove nothing");
  assert.deepEqual(merges.problems[0].before.slice(-4, -1), [{ type: "called", actor: "architect", ticket: "T-2" }, { type: "merge-done", actor: "system", ticket: "T-2" }, { type: "merge-ticket", ticket: "T-3" }]);
  assert.equal(walls.folder, null);
});

test("a moment that does not read, or a problem's folder holding what is no part of a problem, is the set's first problem, said in a sentence", async () => {
  const problems = Object.fromEntries((await listProblemSets(home)).filter((each) => /^(before|above|place)-/.test(each.slug)).map((each) => [each.slug, each.problem]));
  const types = "create, advance, ask, return, approve, reopen, cancel, note, user-approve, user-reject, move, take, attempt, merge-done, merge-ticket, work, called";
  const files = "files is a folder of the problem, inside its folder, beside problem.md and outside folder/";
  const recorded = "a moment holds no run, no revision and no time, which the run gives its own acts";
  const stray = "no part of a problem, which holds problem.md, folder/, before.json and the folders its work entries name";
  assert.deepEqual(problems, {
    "above-left": `problems/walls/above.json: ${stray}`,
    "before-at": `problems/walls/before.json[0] has at: ${recorded}`,
    "before-branch": `problems/walls/before.json[0].type is one of ${types}: the board's other acts are the run's own`,
    "before-call": `problems/walls/before.json[0].type is one of ${types}: the board's other acts are the run's own`,
    "before-empty": "problems/walls/before.json: a list of what happened on the board before the team is called, in order, with at least one entry",
    "before-json": "problems/walls/before.json: not valid JSON",
    "before-merge-actor": "problems/walls/before.json[0].actor is system or left out: merge-done is the board's own act",
    "before-system": "problems/walls/before.json[0].actor is system, which only the board's own acts name: merge-done and merge-ticket",
    "before-called-extra": "problems/walls/before.json[0] has no field note: a called entry has type, actor and ticket",
    "before-called-system": "problems/walls/before.json[0].actor is system, which only the board's own acts name: merge-done and merge-ticket",
    "before-called-ticket": "problems/walls/before.json[0].ticket is a text that is not empty",
    "before-message": "problems/walls/before.json: only a problem that arrives on a board is a moment of a board",
    "before-no-actor": "problems/walls/before.json[0].actor is a text that is not empty",
    "before-no-type": "problems/walls/before.json[0].type is a text that is not empty",
    "before-object": "problems/walls/before.json: a list of what happened on the board before the team is called, in order, with at least one entry",
    "before-revision": `problems/walls/before.json[0] has revision: ${recorded}`,
    "before-run": `problems/walls/before.json[0] has run: ${recorded}`,
    "before-stray": `problems/walls/befor.json: ${stray}`,
    "before-unnamed": `problems/walls/work/2/b.js: ${stray}`,
    "before-work-extra": "problems/walls/before.json[0] has no field column: a work entry has type, actor, ticket, files, removed, message, commit and merges",
    "before-work-hash": "problems/walls/before.json[0].commit is the hash the commit had, 40 characters of 0-9 and a-f",
    "before-work-hash-twice": `problems/walls/before.json[1].commit is ${HASH}, which an earlier work entry gives`,
    "before-work-nothing": "problems/walls/before.json[0] has files, or removed with at least one path: a commit writes files, removes them, or both (a merge, with merges, may do neither)",
    "before-work-merges": "problems/walls/before.json[0].merges is the id of the ticket whose branch the commit merged in, such as T-1, or base for the project's own branch",
    "before-work-files": `problems/walls/before.json[0].${files}`,
    "before-work-folder": `problems/walls/before.json[0].${files}`,
    "before-work-message": "problems/walls/before.json[0].message is a text that is not empty: the commit's message",
    "before-work-missing": "problems/walls/before.json[0].files names problems/walls/work/9, which is not a folder",
    "before-work-outside": `problems/walls/before.json[0].${files}`,
    "place-missing": "set.json: arrives.column is a text that is not empty: it says where a problem that is a ticket is put",
    "place-moments": "set.json: arrives.column is left out: it says where a problem that is a ticket is put, and every problem of this set is a moment of the board",
  });
});

test("a person's set in the home reads beside it", async () => {
  const sets = await listProblemSets(home);
  assert.ok(sets.findIndex((each) => each.builtin) < sets.findIndex((each) => !each.builtin), "LittleWhale's sets come first");
  const notes = sets.find((each) => each.slug === "notes");
  assert.equal(notes.builtin, false);
  assert.equal(notes.problem, null);
  assert.equal(notes.folder, join(home, "problem-sets", "notes"));
  assert.deepEqual(notes.problems, [
    { dir: "rain", name: "Rain", side: "train", title: "A note on rain" },
    { dir: "snow", name: "Snow", side: "aside", title: "A note on snow" },
  ]);
  assert.ok(!sets.some((each) => each.slug === "loose-file.txt"), "a file beside the sets is no set");
});

test("a set linked from elsewhere is listed as it reads", async () => {
  const linked = (await listProblemSets(home)).find((each) => each.slug === "linked");
  assert.ok(linked, "a symbolic link to a set's folder is a set");
  assert.equal(linked.problem, null);
  assert.equal((await readProblemSet(home, "linked")).problem, null);
});

test("a bad side is the set's first problem", async () => {
  const sets = await listProblemSets(home);
  const bad = sets.find((each) => each.slug === "bad-side");
  assert.equal(bad.problem, "set.json: problems[1].side is train, aside, or out");
  assert.equal(sets.find((each) => each.slug === "no-json").problem, "set.json: not valid JSON");
});

test("a person's set named as one of LittleWhale's does not read", async () => {
  const sets = await listProblemSets(home);
  const mine = sets.find((each) => each.slug === "3d-spa-creation" && !each.builtin);
  assert.match(mine.problem, /LittleWhale's/);
  const read = await readProblemSet(home, "3d-spa-creation");
  assert.equal(read.builtin, true, "the slug opens LittleWhale's set");
});

test("a missing folder is an empty folder", async () => {
  const notes = await readProblemSet(home, "notes");
  const [rain, snow] = notes.problems;
  assert.deepEqual(rain.files, ["sources/rain.txt"]);
  assert.equal(rain.folder, join(home, "problem-sets", "notes", "problems", "rain", "folder"));
  assert.deepEqual(snow.files, []);
  assert.equal(snow.folder, null);
});

test("the title is problem.md's first line", async () => {
  const notes = await readProblemSet(home, "notes");
  assert.deepEqual(
    notes.problems.map(({ title, text }) => [title, text]),
    [
      ["A note on rain", "Write a note on rain."],
      ["A note on snow", "Write a note on snow."],
    ],
  );
  const untitled = (await listProblemSets(home)).find((each) => each.slug === "no-title");
  assert.equal(untitled.problem, 'problems/rain/problem.md: the first line is "# " and the title');
  assert.equal(await readProblemSet(home, "nothing-here"), null);
});

test("the base structure is a set that reads", async () => {
  const base = await readSetFolder(join(SOURCE_ROOT, "problem-sets", "base"));
  assert.equal(base.problem, null);
  assert.deepEqual(base.arrives, { on: "message" });
  assert.deepEqual(base.problems.map(({ dir, side }) => [dir, side]), [["example", "train"]]);
  const copy = join(home, "problem-sets", "copied-base");
  await cp(join(SOURCE_ROOT, "problem-sets", "base"), copy, { recursive: true });
  const copied = (await listProblemSets(home)).find((each) => each.slug === "copied-base");
  assert.equal(copied.problem, null, "a copy of base/ in the home is a set at once");
  assert.ok(!(await listProblemSets(home)).some((each) => each.builtin && each.slug === "base"), "base/ is no predefined set");
});

test("each field of set.json, when wrong, is the problem named", async () => {
  const cases = [
    [{ ...set([]), name: "" }, "set.json: name is a text that is not empty"],
    [{ ...set([]), kind: 3 }, "set.json: kind is a text that is not empty"],
    [{ ...set([]), arrives: { on: "mail" } }, "set.json: arrives.on is message or board"],
    [{ ...set([]), arrives: { on: "board", column: "refinement", type: "story" } }, "set.json: arrives.board is a text that is not empty"],
    [{ ...set([]), arrives: { on: "board", board: "b", column: 3 } }, "set.json: arrives.column is a text that is not empty"],
    [set([]), "set.json: problems lists at least one problem"],
    [set([{ dir: "../up", name: "Up", side: "train" }]), "set.json: problems[0].dir is a folder's name in problems/"],
    [set([{ dir: "rain", name: "Rain", side: "train" }, { dir: "rain", name: "Again", side: "aside" }]), "set.json: problems[1].dir is rain twice"],
    [set([{ dir: "hail", name: "Hail", side: "train" }]), "problems/hail/problem.md: missing"],
  ];
  for (const [value, problem] of cases) {
    const folder = join(home, "cases");
    await rm(folder, { recursive: true, force: true });
    await mkdir(join(folder, "problems", "rain"), { recursive: true });
    await writeFile(join(folder, "problems", "rain", "problem.md"), "# Rain\n");
    await writeFile(join(folder, "set.json"), JSON.stringify(value));
    assert.equal((await readSetFolder(folder)).problem, problem);
  }
});
