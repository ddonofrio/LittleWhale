// Whether a game nobody has seen before answers the keyboard, told from the outside as a person would tell it: it is
// started, and the pictures of it are compared across short, equal waits, some with an arrow key pressed and some with
// a key no game uses. A piece that falls by itself, or a background that moves all the time, changes the picture too,
// so the arrows count only when they change clearly more of it. It drives a Playwright page and knows nothing of the game.

import { clickInFrame } from "./frame-click.mjs";

/** The side, in pixels, of the squares two pictures are compared by. */
const SQUARE = 8;
/** How long a wait is, with a key and without: enough for a game that reads the keys at each short tick. */
const WAIT_MS = 150;
/** How long a key is held down, for a game that looks at which keys are down once a frame. */
const HOLD_MS = 40;
/** The keys tried, over and over: they move a piece both ways, so that a wall stops one of them at most. */
const KEYS = ["ArrowLeft", "ArrowRight", "ArrowRight", "ArrowLeft"];
/** The key pressed in the waits without one, so that both kinds last as long: no game uses it, and Chrome neither. */
const IDLE_KEY = "F9";
/** How many times in a row a key is pressed, so that the piece moves further than it falls. */
const PRESSES = 2;
/** The most pairs of waits, one without a key and one with, before the answer is no. */
const MOST_PAIRS = 24;

/** What a game's start button says. */
const START = /^\W*(start|play|begin|new game|restart|resume|continue)\b/i;

/**
 * Whether the keys changed the game, from the squares that changed in each wait: how often a wait with a key changed
 * more than one without. Of two things that differ by chance alone, that is half the time.
 * @param {number[]} idle  the squares changed in each wait without a key
 * @param {number[]} pressed  the squares changed in each wait with one, as many
 * @returns {boolean | null}  null while there are too few waits to tell
 */
export function keysAnswered(idle, pressed) {
  const pairs = idle.length;
  if (pairs >= 4 && [...idle, ...pressed].every((squares) => squares === 0)) return false;
  if (pairs < 8) return null;
  const wins = pressed.flatMap((key) => idle.map((still) => (key > still ? 1 : key === still ? 0.5 : 0)));
  const share = wins.reduce((sum, win) => sum + win, 0) / wins.length;
  if (share >= (pairs < 16 ? 0.95 : 0.85)) return true;
  if (share < 0.6) return false;
  return pairs >= MOST_PAIRS ? share >= 0.78 : null;
}

/** The number of squares two PNG pictures of the same size differ in, compared in a blank page that decodes them. */
const difference = (blank, before, after) =>
  blank.evaluate(
    async ({ images, side }) => {
      const [a, b] = await Promise.all(
        images.map(async (image) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob());
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height);
        }),
      );
      const squares = new Set();
      for (let i = 0; i < a.data.length; i += 4) {
        const change = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
        if (change <= 40) continue;
        const at = i / 4;
        squares.add(`${Math.floor((at % a.width) / side)},${Math.floor(at / a.width / side)}`);
      }
      return squares.size;
    },
    { images: [before.toString("base64"), after.toString("base64")], side: SQUARE },
  );

/**
 * Start the game in a frame and press its keys, until they answer or every way to start it was tried.
 * @param {import("playwright-core").Page} page  the page the frame is in
 * @param {import("playwright-core").Locator} iframe  the frame's element
 * @returns {Promise<{ answers: boolean, started: string, idle: number[], pressed: number[] }>}
 *   `started` says what started it, or what was tried last
 */
export async function playWithKeys(page, iframe) {
  const game = iframe.contentFrame();
  const blank = await page.context().newPage();
  await page.bringToFront();
  const picture = () => iframe.screenshot({ type: "png" });
  const button = game.locator("button, [role=button], input[type=button], a").filter({ hasText: START });
  const ways = [
    ["its start button", async () => {
      for (const item of await button.all()) {
        if (await item.isVisible()) return clickInFrame(item, { timeout: 5000 }).then(() => true, () => false);
      }
      return false;
    }],
    ["a click on it", () => iframe.click({ timeout: 5000 }).then(() => true, () => false)],
    ["Enter", () => page.keyboard.press("Enter").then(() => true)],
    ["Space", () => page.keyboard.press("Space").then(() => true)],
  ];
  let last = { answers: false, started: "nothing", idle: [], pressed: [] };
  try {
    for (const [started, start] of ways) {
      if (!(await start())) continue;
      await page.waitForTimeout(400);
      const idle = [];
      const pressed = [];
      let answers = null;
      for (let pair = 0; answers === null; pair++) {
        const wait = async (key) => {
          // A gap of any length first: a piece that falls at a steady pace must not fall in step with the waits.
          await page.waitForTimeout(Math.random() * WAIT_MS);
          const before = await picture();
          for (let press = 0; press < PRESSES; press++) await page.keyboard.press(key, { delay: HOLD_MS });
          await page.waitForTimeout(WAIT_MS - PRESSES * HOLD_MS);
          return difference(blank, before, await picture());
        };
        idle.push(await wait(IDLE_KEY));
        pressed.push(await wait(KEYS[pair % KEYS.length]));
        answers = keysAnswered(idle, pressed);
      }
      last = { answers, started, idle, pressed };
      if (last.answers) break;
    }
    return last;
  } finally {
    await blank.close();
  }
}
