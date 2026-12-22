// A thread drawn again (public/live-thread.js): an entry with a key keeps its element in the page, never taken out or
// moved, because a frame that leaves the page for an instant loads its document again. e2e/presented.e2e.mjs shows
// the same with a real page in a real browser.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { drawEntries } from "../public/live-thread.js";

/** As much of a list as the drawing uses; it notes each element that enters or leaves. */
class List {
  children = [];
  moves = [];
  insertBefore(child, before) {
    if (this.children.includes(child)) this.remove(child);
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
    child.remove = () => this.remove(child);
    this.moves.push(`+${child.name}`);
  }
  remove(child) {
    this.children.splice(this.children.indexOf(child), 1);
    this.moves.push(`-${child.name}`);
  }
}
const item = (name) => ({ name });
const names = (list) => list.children.map((child) => child.name);

let list;
beforeEach(() => {
  list = new List();
  globalThis.document = { activeElement: null };
});

test("a kept entry stays in the page while others come, go, and change around it", () => {
  let made = 0;
  const game = { key: "game", make: () => (made++, item("game")) };
  drawEntries(list, [item("typing"), game, item("old")]);
  const element = list.children[1];
  list.moves = [];
  drawEntries(list, [item("new answer"), item("typing 2"), game, item("old 2"), item("older")]);
  assert.deepEqual(names(list), ["new answer", "typing 2", "game", "old 2", "older"]);
  assert.equal(list.children[2], element);
  assert.equal(made, 1);
  assert.ok(!list.moves.some((move) => move.endsWith("game")), list.moves.join(" "));
});

test("two kept entries keep their places, and a new one enters above them", () => {
  const entry = (name) => ({ key: name, make: () => item(name) });
  drawEntries(list, [entry("b"), item("x"), entry("a")]);
  list.moves = [];
  drawEntries(list, [entry("c"), entry("b"), entry("a"), item("y")]);
  assert.deepEqual(names(list), ["c", "b", "a", "y"]);
  assert.deepEqual(list.moves, ["-x", "+c", "+y"]);
});

test("a kept entry no longer listed leaves, and is made again when it comes back", () => {
  let made = 0;
  const game = { key: "game", make: () => (made++, item("game")) };
  drawEntries(list, [game]);
  drawEntries(list, [item("another journal")]);
  assert.deepEqual(names(list), ["another journal"]);
  drawEntries(list, [game]);
  assert.equal(made, 2);
});

test("what the user is in keeps its place on the screen when something enters above it", () => {
  const frame = { name: "frame" };
  let top = 100;
  const element = { name: "game", contains: (el) => el === frame, getBoundingClientRect: () => ({ top }) };
  const scroller = { scrollTop: 0, style: {} };
  drawEntries(list, [item("typing"), { key: "game", make: () => element }], scroller);
  document.activeElement = frame;
  const insert = list.insertBefore.bind(list);
  list.insertBefore = (child, before) => {
    insert(child, before);
    top += 40;
  };
  // The typing line leaves, which lifts it by 25, and the answer enters above it.
  list.remove = (child) => {
    list.children.splice(list.children.indexOf(child), 1);
    top -= 25;
  };
  assert.equal(drawEntries(list, [item("answer"), { key: "game", make: () => element }], scroller), true);
  assert.equal(scroller.scrollTop, 15);
  document.activeElement = null;
  assert.equal(drawEntries(list, [{ key: "game", make: () => element }], scroller), false);
});
