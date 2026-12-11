// Screenshots as the model sees them, as plain functions over numbers and grey pixels: the size a capture is sent
// at, the frame that maps a picture's point back to the desktop, the model's point read in pixels or on the 0-1000
// grid, and the comparisons of two screens (did the target move, did anything change, has the screen settled).
// Decoding, resizing, and encoding pictures is picture.mjs's job.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8),
// studio/backend/core/inference/computer_use/screen.py (without its token-aware sizing, budget.py, which needs a local
// inference engine to count image tokens).
import { ActionError, g, roundHalfEven } from "./actions.mjs";

/** Models that answer in pixels count 28 px cells on the resized image, so it is sent on that grid. */
export const CELL = 28;
/** The longest edge a screenshot is sent at. */
export const MAX_EDGE = 1008;
/** The grid's size, from 0 to 1000 across the picture. */
export const GRID = 1000;
/** JPEG quality of the pictures sent. */
export const JPEG_QUALITY = 80;
/** A grey level step that means the picture there is different, not merely shaded. */
const LEVEL_STEP = 28;
/** The share of changed pixels around a target that means it moved, and the radius looked at. */
const PATCH_CHANGED = 0.30;
const PATCH_RADIUS = 80;
/** "Nothing changed" has to notice one digit ticking over, so it looks for any real step at all. */
const STILL_STEP = 10;
const STILL_PIXELS = 4;
/** Waiting for the screen to settle after input: first wait, then up to three more shots, until 0.2% change. */
export const SETTLE_FIRST_MS = 300;
export const SETTLE_STEP_MS = 300;
const SETTLE_STEPS = 3;
const SETTLED = 0.002;

/**
 * The size a capture of this many desktop pixels is sent at: scaled so its longest edge is at most 1008, each edge
 * snapped to a multiple of 28, at least 28 (screen.py `fit_size`).
 * @param {number} width
 * @param {number} height
 * @returns {[number, number]}
 */
export function fitSize(width, height) {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height, 1));
  const snap = (value) => Math.min(MAX_EDGE, Math.max(CELL, roundHalfEven((value * scale) / CELL) * CELL));
  return [snap(width), snap(height)];
}

/**
 * @typedef {{ index: number, x: number, y: number, width: number, height: number, primary?: boolean }} Display
 * @typedef {{ display: Display, width: number, height: number, gray: Uint8Array | null, windows: { id: unknown, bounds: number[] }[] | null, lenient: boolean }} Frame
 */

/**
 * A frame: a picture of a display at a size, its grey pixels, and the windows shown when it was taken.
 * @param {Display} display
 * @param {number} width
 * @param {number} height
 * @param {{ gray?: Uint8Array | null, windows?: object[] | null }} [extra]
 * @returns {Frame}
 */
export function makeFrame(display, width, height, { gray = null, windows = null } = {}) {
  // `lenient`: sent because the screen changed under a target, so not checked again, or a video is never clickable.
  return { display, width, height, gray, windows, lenient: false };
}

/**
 * A picture's point on the desktop.
 * @param {Frame} frame
 * @param {number} x
 * @param {number} y
 * @returns {[number, number]}
 */
export function toDesktop(frame, x, y) {
  return [frame.display.x + (x * frame.display.width) / frame.width, frame.display.y + (y * frame.display.height) / frame.height];
}

/**
 * A desktop point in a picture.
 * @param {Frame} frame
 * @param {number} x
 * @param {number} y
 * @returns {[number, number]}
 */
export function fromDesktop(frame, x, y) {
  return [((x - frame.display.x) * frame.width) / frame.display.width, ((y - frame.display.y) * frame.height) / frame.display.height];
}

/**
 * Whether a desktop point is on a display.
 * @param {Display} display
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
export function displayContains(display, x, y) {
  return display.x <= x && x < display.x + display.width && display.y <= y && y < display.y + display.height;
}

/**
 * The model's point as a pixel of the picture: on the grid, scaled from 0-1000; in pixels, within the picture
 * (screen.py `image_point`).
 * @param {Frame} frame
 * @param {"pixels" | "grid"} mode
 * @param {number} x
 * @param {number} y
 * @returns {[number, number]}
 * @throws {ActionError}  the point is off the picture
 */
export function imagePoint(frame, mode, x, y) {
  if (mode === "grid") {
    if (x > GRID || y > GRID) throw new ActionError("x and y run from 0 to 1000 across the screenshot.");
    x = (x / GRID) * frame.width;
    y = (y / GRID) * frame.height;
  } else if (x > frame.width || y > frame.height) {
    throw new ActionError(`(${g(x)}, ${g(y)}) is outside the screenshot, which is ${frame.width}x${frame.height} pixels.`);
  }
  return [Math.min(x, frame.width - 1), Math.min(y, frame.height - 1)];
}

/**
 * How many grey pixels differ by at least a step, within a box, and of how many (screen.py `_changed_pixels`).
 * @param {{ gray: Uint8Array | null, width: number, height: number }} before
 * @param {{ gray: Uint8Array | null, width: number, height: number }} after
 * @param {[number, number, number, number] | null} [box]  left, top, right, bottom, the right and bottom excluded
 * @param {number} [step]
 * @returns {[number, number]}
 */
export function changedPixels(before, after, box = null, step = LEVEL_STEP) {
  if (!before.gray || !after.gray || before.width !== after.width || before.height !== after.height) return [1, 1];
  const [left, top, right, bottom] = box ?? [0, 0, before.width, before.height];
  let changed = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const at = y * before.width + x;
      if (Math.abs(before.gray[at] - after.gray[at]) >= step) changed++;
    }
  }
  return [changed, Math.max(1, (right - left) * (bottom - top))];
}

/** The window of a list (topmost first) that holds a desktop point, or null. */
function windowAt(windows, x, y) {
  for (const entry of windows) {
    const [left, top, width, height] = entry.bounds;
    if (left <= x && x < left + width && top <= y && y < top + height) return entry;
  }
  return null;
}

/**
 * Whether the screen around a target changed between the screenshot the model saw and now: another window under the
 * point, or more than 30% of the pixels within 80 of it changed (screen.py `target_moved`).
 * @param {Frame} frame  the screenshot the model saw
 * @param {Frame} now  a screenshot taken now
 * @param {number} x  the target, in the picture
 * @param {number} y
 * @returns {boolean}
 */
export function targetMoved(frame, now, x, y) {
  if (!frame.gray || !now.gray || frame.width !== now.width || frame.height !== now.height) return true;
  // A light dialog over a light page changes too few pixels for the check below.
  if (frame.windows && now.windows) {
    const [dx, dy] = toDesktop(frame, x, y);
    if (windowAt(frame.windows, dx, dy)?.id !== windowAt(now.windows, dx, dy)?.id) return true;
  }
  const box = [
    Math.trunc(Math.max(0, x - PATCH_RADIUS)),
    Math.trunc(Math.max(0, y - PATCH_RADIUS)),
    Math.trunc(Math.min(frame.width, x + PATCH_RADIUS)),
    Math.trunc(Math.min(frame.height, y + PATCH_RADIUS)),
  ];
  if (box[2] <= box[0] || box[3] <= box[1]) return false;
  const [changed, total] = changedPixels(frame, now, box);
  return changed / total > PATCH_CHANGED;
}

/**
 * Whether two screens are the same, but for at most four pixels (screen.py `unchanged`).
 * @param {Frame} before
 * @param {Frame} after
 * @returns {boolean}
 */
export function unchanged(before, after) {
  if (!before.gray || !after.gray || before.width !== after.width || before.height !== after.height) return false;
  return changedPixels(before, after, null, STILL_STEP)[0] <= STILL_PIXELS;
}

/**
 * The screen once it stops moving: a shot after a short wait, then more until one changes less than 0.2% from the
 * last (screen.py `settle`).
 * @template {{ frame: Frame }} S
 * @param {() => Promise<S>} shoot
 * @param {(ms: number) => Promise<boolean>} sleep  resolves false when the run was stopped
 * @returns {Promise<S>}
 */
export async function settle(shoot, sleep) {
  if (!(await sleep(SETTLE_FIRST_MS))) return shoot();
  let shot = await shoot();
  for (let step = 0; step < SETTLE_STEPS; step++) {
    if (!(await sleep(SETTLE_STEP_MS))) break;
    const following = await shoot();
    const [changed, total] = changedPixels(shot.frame, following.frame);
    shot = following;
    if (changed / total <= SETTLED) break;
  }
  return shot;
}

/**
 * The box of a full-size capture that a region of its picture covers, and the size it is enlarged to: at least twice
 * the region, at most 1008 on its longest edge (screen.py `zoom`).
 * @param {Frame} frame
 * @param {{ width: number, height: number }} full  the capture's size
 * @param {[number, number, number, number]} region  in the picture
 * @returns {{ box: [number, number, number, number], size: [number, number] }}  the box: left, top, right, bottom
 * @throws {ActionError}  the region is outside the picture
 */
export function zoomBox(frame, full, region) {
  const sx = full.width / frame.width;
  const sy = full.height / frame.height;
  const [x0, y0, x1, y1] = region;
  const box = [
    Math.trunc(Math.max(0, Math.min(x0, frame.width) * sx)),
    Math.trunc(Math.max(0, Math.min(y0, frame.height) * sy)),
    Math.trunc(Math.min(full.width, Math.min(x1, frame.width) * sx)),
    Math.trunc(Math.min(full.height, Math.min(y1, frame.height) * sy)),
  ];
  if (box[2] - box[0] < 2 || box[3] - box[1] < 2) throw new ActionError("region is outside the screenshot.");
  const crop = [box[2] - box[0], box[3] - box[1]];
  const wanted = Math.max(Math.max(...crop), 2 * Math.max(x1 - x0, y1 - y0));
  const scale = Math.min(MAX_EDGE, wanted) / Math.max(...crop);
  return { box, size: [Math.max(1, roundHalfEven(crop[0] * scale)), Math.max(1, roundHalfEven(crop[1] * scale))] };
}

/**
 * The pointer Studio draws on a screenshot at a point: a black arrow with a white outline, as polygon points.
 * @param {number} x
 * @param {number} y
 * @returns {[number, number][]}
 */
export function pointerPolygon(x, y) {
  return [[x, y], [x, y + 17], [x + 4.5, y + 13], [x + 8, y + 20], [x + 11, y + 18.5], [x + 7.5, y + 12], [x + 12.5, y + 12]];
}
