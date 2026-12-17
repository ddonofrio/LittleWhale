import assert from "node:assert/strict";
import { test } from "node:test";
import { inEngineFolder, withoutEngineFolder } from "./listing.mjs";

test("a path with a .littlewhale folder at any depth lies in it; a file named like it does not", () => {
  assert.equal(inEngineFolder(".littlewhale/home/.npm/_logs/debug-0.log"), true);
  assert.equal(inEngineFolder("src/lib/.littlewhale/tmp/c.js"), true);
  assert.equal(inEngineFolder("src\\.littlewhale\\tmp\\c.js"), true);
  assert.equal(inEngineFolder("src/movement.js"), false);
  assert.equal(inEngineFolder(".littlewhale"), false);
  assert.equal(inEngineFolder("config/.littlewhalerc"), false);
  assert.equal(inEngineFolder("notes.littlewhale"), false);
  assert.equal(inEngineFolder("a.littlewhale/b.js"), false);
});

test("a path listed outside the working directory counts only the folders below the search's root", () => {
  const root = "/home/u/.littlewhale/boards/B/project";
  assert.equal(inEngineFolder(`${root}/src/a.js`, root), false);
  assert.equal(inEngineFolder(`${root}/.littlewhale/tmp/x`, root), true);
  assert.equal(inEngineFolder(`${root}/sub/.littlewhale/home/y`, root), true);
  assert.equal(inEngineFolder(`${root}/src/a.js`, `${root}/`), false);
  assert.equal(inEngineFolder(`${root}/.littlewhale/tmp/x`, `${root}/`), true);
  assert.equal(inEngineFolder("/elsewhere/.littlewhale/tmp/x", root), false);
});

test("a path listed relative counts every folder, the root's own included", () => {
  assert.equal(inEngineFolder(".littlewhale/tmp/a", ".littlewhale/tmp"), true);
  assert.equal(inEngineFolder("src/.littlewhale/tmp/c.js", "src"), true);
  assert.equal(inEngineFolder("src/a.js", "src"), false);
});

test("a listing under a root kept in LittleWhale's home loses only the plumbing inside it", () => {
  const root = "/home/u/.littlewhale/boards/B/project";
  const value = { root, paths: [`${root}/src/a.js`, `${root}/.littlewhale/tmp/x`, `${root}/b.js`] };
  assert.deepEqual(withoutEngineFolder(value), { root, paths: [`${root}/src/a.js`, `${root}/b.js`] });
  assert.equal(withoutEngineFolder({ root, paths: [`${root}/src/a.js`] }), undefined);
});

test("a listing loses its .littlewhale paths and keeps the rest in the tool's order", () => {
  const value = { root: ".", paths: ["b.js", ".littlewhale/tmp/x", "a.js", "src/.littlewhale/home/y", "src/c.js"] };
  assert.deepEqual(withoutEngineFolder(value), { root: ".", paths: ["b.js", "a.js", "src/c.js"] });
});

test("a listing of only .littlewhale paths becomes an empty one", () => {
  assert.deepEqual(withoutEngineFolder({ root: ".littlewhale/tmp", paths: [".littlewhale/tmp/a", ".littlewhale/tmp/b"] }), { root: ".littlewhale/tmp", paths: [] });
});

test("a listing without .littlewhale paths is left as the tool gave it", () => {
  assert.equal(withoutEngineFolder({ root: ".", paths: ["a.js", ".gitignore"] }), undefined);
  assert.equal(withoutEngineFolder({ root: ".", paths: [] }), undefined);
  assert.equal(withoutEngineFolder(undefined), undefined);
});
