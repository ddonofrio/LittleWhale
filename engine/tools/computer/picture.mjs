// Pictures of the screen: a capture from the driver resized to the size screen.mjs gives it, its grey pixels kept for
// comparisons, the pointer drawn on it, and the result encoded as a JPEG; and an enlarged part of a capture. It uses
// sharp, which DeepSeek Harness installs for its attachment store (through runtime/dsh.mjs), and decides nothing.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8),
// studio/backend/core/inference/computer_use/screen.py (`take`, `zoom`, `envelope`), with sharp in place of Pillow.
import { importDshDependency } from "../../runtime/dsh.mjs";
import { fitSize, fromDesktop, JPEG_QUALITY, makeFrame, pointerPolygon, zoomBox } from "./screen.mjs";

/** Where sharp is found: DeepSeek Harness's local attachment store depends on it. */
const SHARP = ["attachment/attachment-local", "sharp"];

let loaded = null;

/**
 * sharp, imported once.
 * @returns {Promise<any>}
 */
export async function sharpModule() {
  loaded ??= importDshDependency(...SHARP).then((module) => module.default ?? module);
  return loaded;
}

/**
 * @typedef {import("./screen.mjs").Frame} Frame
 * @typedef {{ frame: Frame, image: Buffer, full: { data: Buffer, width: number, height: number } }} Shot
 */

/**
 * Take a screenshot of a display through the driver: the windows shown, listed before the capture (a window opening
 * in between counts as a change, not a miss), the capture resized, its grey pixels without the pointer (so comparing
 * two screens does not see the pointer having moved), and the pointer drawn where it is.
 * @param {import("./driver.mjs").Driver} driver
 * @param {import("./screen.mjs").Display} display
 * @returns {Promise<Shot>}
 */
export async function take(driver, display) {
  const sharp = await sharpModule();
  let windows = null;
  try {
    windows = (await driver.windowStack()) ?? null;
  } catch {
    // The pixels are still compared without it.
  }
  const capture = await driver.capture(display);
  const data = Buffer.from(capture.data);
  const meta = await sharp(data).metadata();
  const full = { data, width: meta.width, height: meta.height };
  const [width, height] = fitSize(display.width, display.height);
  const resized = await sharp(data).removeAlpha().resize(width, height, { kernel: "lanczos3", fit: "fill" }).png().toBuffer();
  const gray = new Uint8Array(await sharp(resized).greyscale().raw().toBuffer());
  const frame = makeFrame(display, width, height, { gray, windows });
  let point = [-1, -1];
  try {
    point = fromDesktop(frame, ...(await driver.cursor()));
  } catch {
    // The picture is still worth sending without a pointer.
  }
  let picture = sharp(resized);
  const [x, y] = point;
  if (x >= 0 && x < width && y >= 0 && y < height) {
    const points = pointerPolygon(x, y).map(([px, py]) => `${px},${py}`).join(" ");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><polygon points="${points}" fill="black" stroke="white"/></svg>`;
    picture = picture.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]);
  }
  const image = await picture.jpeg({ quality: JPEG_QUALITY }).toBuffer();
  return { frame, image, full };
}

/**
 * An enlarged part of a shot's full-size capture, as a JPEG: for reading only.
 * @param {Shot} shot
 * @param {[number, number, number, number]} region  in the shot's picture
 * @returns {Promise<Buffer>}
 */
export async function zoomed(shot, region) {
  const sharp = await sharpModule();
  const { box, size } = zoomBox(shot.frame, shot.full, region);
  let picture = sharp(shot.full.data).removeAlpha().extract({ left: box[0], top: box[1], width: box[2] - box[0], height: box[3] - box[1] });
  if (size[0] !== box[2] - box[0] || size[1] !== box[3] - box[1]) picture = picture.resize(size[0], size[1], { kernel: "lanczos3", fit: "fill" });
  return picture.jpeg({ quality: JPEG_QUALITY }).toBuffer();
}

/**
 * The size of a picture.
 * @param {Buffer} data
 * @returns {Promise<{ width: number, height: number, format: string }>}
 */
export async function pictureSize(data) {
  const sharp = await sharpModule();
  const meta = await sharp(data).metadata();
  return { width: meta.width, height: meta.height, format: meta.format };
}
