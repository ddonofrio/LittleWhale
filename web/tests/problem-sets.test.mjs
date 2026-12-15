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
  const story = { type: "story", title: "A house", text: "A house to walk through.", notes: ["Design: one page."] };
  await put("problem-sets/tasks/set.json", set([{ dir: "walls", name: "Walls", side: "train" }, { dir: "alone", name: "Alone", side: "aside" }], onBoard));
  await put("problem-sets/tasks/problems/walls/problem.md", "# Stop at walls\nStory: As a person, I want walls.");
  await put("problem-sets/tasks/problems/walls/above.json", [story]);
  await put("problem-sets/tasks/problems/alone/problem.md", "# Alone\nStory: As a person, I want nothing above.");
  for (const [slug, above] of [
    ["above-json", "{ not json"],
    ["above-empty", []],
    ["above-object", story],
    ["above-type", [{ ...story, type: "" }]],
    ["above-notes", [{ ...story, notes: ["Design.", ""] }]],
    ["above-extra", [{ ...story, column: "refinement" }]],
  ]) {
    await put(`problem-sets/${slug}/set.json`, set([{ dir: "walls", name: "Walls", side: "train" }], onBoard));
    await put(`problem-sets/${slug}/problems/walls/problem.md`, "# Stop at walls\n");
    await put(`problem-sets/${slug}/problems/walls/above.json`, above);
  }
  await put("problem-sets/above-message/set.json", set([{ dir: "walls", name: "Walls", side: "train" }]));
  await put("problem-sets/above-message/problems/walls/problem.md", "# Stop at walls\n");
  await put("problem-sets/above-message/problems/walls/above.json", [story]);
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

test("the Developer's predefined set reads: one development ticket of each story, the building's trained and the house's aside, each arriving in To do and starting from a new project", async () => {
  const sets = await listProblemSets(home);
  const development = sets.find((each) => each.slug === "3d-spa-development" && each.builtin);
  assert.ok(development, "problem-sets/littlewhale/3d-spa-development is listed as LittleWhale's");
  assert.equal(development.problem, null);
  assert.equal(development.name, "3D SPA development");
  assert.deepEqual(development.arrives, { on: "board", board: "1e0a0240-0000-4000-8000-000000000001", column: "todo", type: "development" });
  assert.deepEqual(
    development.problems.map(({ dir, side, title }) => [dir, side, title]),
    [
      ["3d-building-stepping", "train", "Step a position by the keys held and the look direction"],
      ["3d-house-look-and-move", "aside", "Look with the mouse and move with the keys"],
    ],
  );
  const read = await readProblemSet(home, "3d-spa-development");
  for (const problem of read.problems) {
    assert.match(problem.text, /^Story: .+\nBuilds: .+\nNot touched: .+\nAccepted when: /s, `${problem.dir} is a ticket in the parts a team writes it in`);
    assert.equal(problem.folder, null, `${problem.dir} starts from an empty folder, which the board makes a new project`);
    assert.equal(problem.above.length, 1, `${problem.dir} brings the story above it`);
    const [story] = problem.above;
    assert.equal(story.type, "story");
    assert.equal(story.notes.length, 1, "with the design note the reference left on it");
    assert.match(story.notes[0], /^Design note\n\nStory: /);
  }
  const spa = await readProblemSet(home, "3d-spa-creation");
  const stories = Object.fromEntries(spa.problems.map((item) => [item.dir, item]));
  for (const [dir, from] of [["3d-building-stepping", "3d-building"], ["3d-house-look-and-move", "3d-house"]]) {
    const [story] = read.problems.find((item) => item.dir === dir).above;
    assert.deepEqual([story.title, story.text], [stories[from].title, stories[from].text], `${dir}'s story is 3D SPA creation's ${from}, as the reference was given it`);
  }
});

test("a problem that arrives on a board may bring the tickets above its own, the topmost first; one without brings none", async () => {
  const tasks = await readProblemSet(home, "tasks");
  assert.equal(tasks.problem, null);
  const [walls, alone] = tasks.problems;
  assert.deepEqual(walls.above, [{ type: "story", title: "A house", text: "A house to walk through.", notes: ["Design: one page."] }]);
  assert.deepEqual(alone.above, []);
});

test("tickets above a problem that do not read are the set's first problem, said in a sentence", async () => {
  const problems = Object.fromEntries((await listProblemSets(home)).filter((each) => each.slug.startsWith("above-")).map((each) => [each.slug, each.problem]));
  assert.deepEqual(problems, {
    "above-json": "problems/walls/above.json: not valid JSON",
    "above-empty": "problems/walls/above.json: a list of the tickets above the problem's, the topmost first, with at least one",
    "above-object": "problems/walls/above.json: a list of the tickets above the problem's, the topmost first, with at least one",
    "above-type": "problems/walls/above.json[0].type is a text that is not empty",
    "above-notes": "problems/walls/above.json[0].notes is a list of texts that are not empty",
    "above-extra": "problems/walls/above.json[0] has no field column: a ticket above has type, title, text and notes",
    "above-message": "problems/walls/above.json: only a problem that arrives on a board has tickets above it",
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
