import assert from "node:assert/strict";
import { test } from "node:test";
import { ActionError, describe, g, parseActions, roundHalfEven, statusText } from "./actions.mjs";
import { canonicalKey, parseKeys, typedTextProblem } from "./keys.mjs";

const fails = (args, message) => assert.throws(() => parseActions(args), (error) => error instanceof ActionError && error.message === message);

test("key names from many spellings read as one set, and shifted characters as shift with their key", () => {
  assert.equal(canonicalKey("Return"), "enter");
  assert.equal(canonicalKey("Super_L"), "cmd");
  assert.equal(canonicalKey("ArrowUp"), "up");
  assert.equal(canonicalKey("?"), "shift+/");
  assert.throws(() => canonicalKey("hyperspace"), /is not a key/);
});

test("chords are read from text, dashes, plus keys, and lists", () => {
  assert.deepEqual(parseKeys("cmd+shift+a"), [[["shift", "cmd"], "a"]]);
  assert.deepEqual(parseKeys("ctrl-c"), [[["ctrl"], "c"]]);
  assert.deepEqual(parseKeys("ctrl++"), [[["ctrl", "shift"], "="]]);
  assert.deepEqual(parseKeys(["ctrl", "c"]), [[["ctrl"], "c"]]);
  assert.deepEqual(parseKeys("tab tab enter"), [[[], "tab"], [[], "tab"], [[], "enter"]]);
  assert.throws(() => parseKeys("a+b"), /holds two keys at once/);
  assert.throws(() => parseKeys("a b c d e f g h i"), /at most 8 shortcuts/);
});

test("typed text may not hold control characters", () => {
  assert.equal(typedTextProblem("a\tb\nc"), null);
  assert.match(typedTextProblem("a\x1bb"), /control characters/);
});

test("Studio's own arguments read as actions, with then", () => {
  const actions = parseActions({ action: "click", x: 10, y: 20, then: [{ action: "type", text: "hi", submit: true }, { action: "key", keys: "cmd+s" }] });
  assert.deepEqual(actions, [
    { op: "click", x: 10, y: 20, button: "left", count: 1, mods: [] },
    { op: "type", text: "hi", submit: true },
    { op: "key", chords: [[["cmd"], "s"]], repeat: 1 },
  ]);
});

test("Anthropic's and other dialects read as the same actions", () => {
  assert.deepEqual(parseActions({ action: "left_click", coordinate: [100, 200] }), [{ op: "click", x: 100, y: 200, button: "left", count: 1, mods: [] }]);
  assert.deepEqual(parseActions({ action: "left_click_drag", start_coordinate: [1, 2], coordinate: [3, 4] }), [{ op: "drag", x: 1, y: 2, to_x: 3, to_y: 4 }]);
  assert.deepEqual(parseActions({ action: "key", text: "ctrl+a" }), [{ op: "key", chords: [[["ctrl"], "a"]], repeat: 1 }]);
  assert.deepEqual(parseActions({ action: "scroll", coordinate: [5, 5], scroll_direction: "down", scroll_amount: 2 }), [{ op: "scroll", x: 5, y: 5, dx: 0, dy: 2 }]);
  assert.deepEqual(parseActions({ type: "scroll", scroll_y: 250 }), [{ op: "scroll", dx: 0, dy: 2 }]);
  assert.deepEqual(parseActions({ action: "click", start_box: "(10,20,30,40)" }), [{ op: "click", x: 20, y: 30, button: "left", count: 1, mods: [] }]);
  assert.deepEqual(parseActions({ action: "type", content: "go\n" }), [{ op: "type", text: "go", submit: true }]);
  assert.deepEqual(parseActions({ actions: [{ action: "screenshot" }, { action: "cursor_position" }] }), [{ op: "screenshot" }, { op: "cursor" }]);
});

test("arguments that cannot be used fail with Studio's sentences", () => {
  fails("click", "arguments must be an object with an action.");
  fails({}, "action is missing. Use one of: screenshot, zoom, click, double_click, right_click, move, drag, scroll, type, key, wait, open_app.");
  fails({ action: "fly" }, "'fly' is not an action. Use one of: screenshot, zoom, click, double_click, right_click, move, drag, scroll, type, key, wait, open_app.");
  fails({ action: "click" }, "click needs x and y, taken from the latest screenshot.");
  fails({ action: "click", x: -5, y: 1 }, "x is off the screen.");
  fails({ action: "type", text: "x".repeat(4001) }, "text is longer than 4000 characters.");
  fails({ action: "screenshot", then: Array.from({ length: 8 }, () => ({ action: "wait" })) }, "at most 8 actions in one call.");
  fails({ action: "zoom", region: [10, 10, 5, 50] }, "region is empty: right and bottom must be past left and top.");
  fails({ action: "open_app" }, "open_app needs name: the application to open or bring to the front.");
});

test("waits and scrolls are held to their limits", () => {
  assert.deepEqual(parseActions({ action: "wait", seconds: 99 }), [{ op: "wait", seconds: 10 }]);
  assert.deepEqual(parseActions({ action: "scroll", direction: "up", amount: 99 }), [{ op: "scroll", dx: 0, dy: -30 }]);
});

test("actions are described in a few words, typed text cut", () => {
  assert.equal(describe({ op: "click", x: 12.5, y: 3, button: "right", count: 1, mods: ["cmd"] }), "Right-click at (12.5, 3) holding cmd");
  assert.equal(describe({ op: "type", text: "x".repeat(50), submit: true }), `Type "${"x".repeat(37)}..." and press Enter`);
  assert.equal(describe({ op: "key", chords: [[["cmd"], "c"]], repeat: 3 }), "Press cmd+c x3");
  assert.equal(describe({ op: "scroll", dx: -2, dy: 3 }), "Scroll down 3 and left 2");
  assert.equal(statusText({ action: "screenshot", then: [{ action: "wait" }] }), "Looking at the screen (+1 more)");
  assert.equal(statusText({ action: "nope" }), "Using the computer");
});

test("numbers are written and rounded as Python does", () => {
  assert.equal(g(500), "500");
  assert.equal(g(1 / 3), "0.333333");
  assert.equal(roundHalfEven(2.5), 2);
  assert.equal(roundHalfEven(3.5), 4);
  assert.equal(roundHalfEven(2.6), 3);
});
