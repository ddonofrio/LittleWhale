import assert from "node:assert/strict";
import { test } from "node:test";
import { changedPixels, fitSize, fromDesktop, imagePoint, makeFrame, settle, targetMoved, toDesktop, unchanged, zoomBox } from "./screen.mjs";

const DISPLAY = { index: 1, x: 0, y: 0, width: 2000, height: 1000, primary: true };
const gray = (width, height, at = () => 255) => Uint8Array.from({ length: width * height }, (_, index) => at(index % width, Math.floor(index / width)));

test("a capture is sent with its longest edge at most 1008, each edge a multiple of 28", () => {
  assert.deepEqual(fitSize(2560, 1600), [1008, 616]);
  assert.deepEqual(fitSize(1280, 800), [1008, 616]);
  assert.deepEqual(fitSize(400, 10), [392, 28]);
});

test("a frame maps picture points to the desktop and back", () => {
  const frame = makeFrame({ ...DISPLAY, x: 100 }, 1000, 500);
  assert.deepEqual(toDesktop(frame, 500, 250), [1100, 500]);
  assert.deepEqual(fromDesktop(frame, 1100, 500), [500, 250]);
});

test("a point is read in pixels within the picture, or on the 0-1000 grid", () => {
  const frame = makeFrame(DISPLAY, 1008, 504);
  assert.deepEqual(imagePoint(frame, "grid", 500, 500), [504, 252]);
  assert.deepEqual(imagePoint(frame, "pixels", 1008, 10), [1007, 10]);
  assert.throws(() => imagePoint(frame, "pixels", 1100, 10), { message: "(1100, 10) is outside the screenshot, which is 1008x504 pixels." });
  assert.throws(() => imagePoint(frame, "grid", 1001, 0), { message: "x and y run from 0 to 1000 across the screenshot." });
});

test("a target moved when much of the screen around it changed, or another window is under it", () => {
  const width = 200;
  const height = 200;
  const before = makeFrame(DISPLAY, width, height, { gray: gray(width, height) });
  const dark = makeFrame(DISPLAY, width, height, { gray: gray(width, height, (x, y) => (x > 50 && x < 150 && y > 50 && y < 150 ? 0 : 255)) });
  const far = makeFrame(DISPLAY, width, height, { gray: gray(width, height, (x, y) => (x > 190 && y > 190 ? 0 : 255)) });
  assert.equal(targetMoved(before, dark, 100, 100), true);
  assert.equal(targetMoved(before, far, 20, 20), false);
  const withWindows = (windows) => makeFrame(DISPLAY, width, height, { gray: gray(width, height), windows });
  assert.equal(targetMoved(withWindows([{ id: 1, bounds: [0, 0, 2000, 1000] }]), withWindows([{ id: 2, bounds: [0, 0, 2000, 1000] }]), 10, 10), true);
});

test("nothing changed allows four pixels, and counting changed pixels needs the same size", () => {
  const a = makeFrame(DISPLAY, 10, 10, { gray: gray(10, 10) });
  const b = makeFrame(DISPLAY, 10, 10, { gray: gray(10, 10, (x, y) => (x === 0 && y < 4 ? 0 : 255)) });
  const c = makeFrame(DISPLAY, 10, 10, { gray: gray(10, 10, (x) => (x === 0 ? 0 : 255)) });
  assert.equal(unchanged(a, b), true);
  assert.equal(unchanged(a, c), false);
  assert.deepEqual(changedPixels(a, makeFrame(DISPLAY, 5, 5, { gray: gray(5, 5) })), [1, 1]);
});

test("the screen settles when a shot changes little from the one before, or the run stops", async () => {
  const frame = makeFrame(DISPLAY, 4, 4, { gray: gray(4, 4) });
  let shots = 0;
  const shoot = async () => ({ frame, n: ++shots });
  const waited = [];
  const shot = await settle(shoot, async (ms) => (waited.push(ms), true));
  assert.equal(shot.n, 2);
  assert.deepEqual(waited, [300, 300]);
  shots = 0;
  assert.equal((await settle(shoot, async () => false)).n, 1);
});

test("a zoom covers its region of the full capture, enlarged at least twice, at most 1008", () => {
  const frame = makeFrame(DISPLAY, 1000, 500);
  assert.deepEqual(zoomBox(frame, { width: 2000, height: 1000 }, [0, 0, 100, 50]), { box: [0, 0, 200, 100], size: [200, 100] });
  assert.deepEqual(zoomBox(frame, { width: 2000, height: 1000 }, [0, 0, 800, 400]), { box: [0, 0, 1600, 800], size: [1008, 504] });
  assert.throws(() => zoomBox(frame, { width: 2000, height: 1000 }, [999.5, 0, 1000, 10]), { message: "region is outside the screenshot." });
});
