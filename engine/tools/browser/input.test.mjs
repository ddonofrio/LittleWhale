import assert from "node:assert/strict";
import { test } from "node:test";
import { holdKeys, REPEAT_AFTER_MS, turnWheel } from "./input.mjs";

/** A page that records the input it is sent. */
function fakePage({ failOn } = {}) {
  const sent = [];
  const note = (name) => async (...args) => {
    sent.push([name, ...args]);
    if (failOn === args[0] && name === "down") throw new Error("gone");
  };
  return { sent, keyboard: { down: note("down"), up: note("up") }, mouse: { move: note("move"), wheel: note("wheel") } };
}

test("keys go down in order, stay down for the time asked, and come up in reverse", async () => {
  const page = fakePage();
  const started = Date.now();
  await holdKeys(page, ["Shift", "w"], 120);
  assert.ok(Date.now() - started >= 118);
  assert.deepEqual(page.sent, [["down", "Shift"], ["down", "KeyW"], ["up", "KeyW"], ["up", "Shift"]]);
});

test("a letter, a digit and a sign are pressed by their place on the keyboard, so that Shift changes what they give", async () => {
  const page = fakePage();
  await holdKeys(page, ["Shift", "a", "1", "/"], 0);
  assert.deepEqual(page.sent.slice(0, 4), [["down", "Shift"], ["down", "KeyA"], ["down", "Digit1"], ["down", "Slash"]]);
  const other = fakePage();
  await holdKeys(other, ["?", "F2"], 0);
  assert.deepEqual(other.sent.slice(0, 2), [["down", "?"], ["down", "F2"]]);
});

test("a key held long repeats, as a keyboard's does; a modifier and Enter do not", async () => {
  const [letter, enter] = [fakePage(), fakePage()];
  await Promise.all([holdKeys(letter, ["w"], REPEAT_AFTER_MS + 250), holdKeys(enter, ["Enter"], REPEAT_AFTER_MS + 250)]);
  assert.ok(letter.sent.filter(([name]) => name === "down").length > 2);
  assert.deepEqual(enter.sent, [["down", "Enter"], ["up", "Enter"]]);
});

test("a hold that is stopped, or that fails halfway, lets every key go", async () => {
  const stopped = fakePage();
  await holdKeys(stopped, ["w"], 60_000, () => true);
  assert.deepEqual(stopped.sent, [["down", "KeyW"], ["up", "KeyW"]]);
  const failed = fakePage({ failOn: "KeyW" });
  await assert.rejects(holdKeys(failed, ["Shift", "w"], 10), /gone/);
  assert.deepEqual(failed.sent.slice(2), [["up", "KeyW"], ["up", "Shift"]]);
});

test("the wheel turns a notch at a time over its point, up when the distance is negative", async () => {
  const page = fakePage();
  await turnWheel(page, { x: 5, y: 6 }, -250);
  assert.deepEqual(page.sent, [["move", 5, 6], ["wheel", 0, -100], ["wheel", 0, -100], ["wheel", 0, -50]]);
});
