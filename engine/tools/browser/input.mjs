// Real input to a page of the agent's browser: keys tapped or held, the wheel turned, the mouse moved, pressed and
// released. It goes through the browser as a person's does (Playwright's keyboard and mouse), so the page's handlers
// see trusted events, the browser does what the input does by itself, and a page that looks at which keys are down in
// each animation frame finds them down. What may be sent, and where, is the executor's to decide first.

/** How long a tap holds its keys, in milliseconds: a few frames, as a finger does. */
export const TAP_MS = 60;

/** When a held key starts to repeat, and how often it does, in milliseconds, as keyboards do. */
export const REPEAT_AFTER_MS = 500;
export const REPEAT_EVERY_MS = 50;

/** One notch of a mouse's wheel, in CSS pixels, and the time between two. */
export const NOTCH_PX = 100;
export const NOTCH_MS = 30;

/** Keys that do not repeat while held: the modifiers, and Enter, whose repeats would press a button again. */
const NO_REPEAT = new Set(["Shift", "Control", "Alt", "Meta", "Enter"]);

/** The keys of a sign, by the sign they give without Shift. */
const SIGN_KEYS = { "-": "Minus", "=": "Equal", "[": "BracketLeft", "]": "BracketRight", "\\": "Backslash", ";": "Semicolon", "'": "Quote", "`": "Backquote", ",": "Comma", ".": "Period", "/": "Slash" };

/**
 * A key by its place on the keyboard. Playwright takes a key named by its character as that character whatever is held
 * with it, so with Shift the page would read "a"; named by its place, it gives what a keyboard gives: "A", "!", "?".
 */
const placeOf = (key) => (/^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : SIGN_KEYS[key] ?? key);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/**
 * Hold keys together for a time, then let them go, whatever happens meanwhile. The last one repeats, as a keyboard's
 * last pressed key does.
 * @param {any} page  a Playwright page
 * @param {string[]} keys
 * @param {number} ms
 * @param {() => boolean} [stopped]  asked while they are held
 */
export async function holdKeys(page, keys, ms, stopped = () => false) {
  const down = [];
  const places = keys.map(placeOf);
  try {
    for (const key of places) {
      down.push(key);
      await page.keyboard.down(key);
    }
    const started = Date.now();
    const last = NO_REPEAT.has(places.at(-1)) ? null : places.at(-1);
    while (Date.now() - started < ms && !stopped()) {
      const held = Date.now() - started;
      const step = last && held >= REPEAT_AFTER_MS ? REPEAT_EVERY_MS : 100;
      await wait(Math.min(step, ms - held, held < REPEAT_AFTER_MS ? REPEAT_AFTER_MS - held : step));
      if (last && Date.now() - started >= REPEAT_AFTER_MS && Date.now() - started < ms && !stopped()) await page.keyboard.down(last);
    }
  } finally {
    for (const key of down.reverse()) await page.keyboard.up(key).catch(() => {});
  }
}

/**
 * Turn the wheel over a point, a notch at a time.
 * @param {any} page  a Playwright page
 * @param {{ x: number, y: number }} at  CSS pixels of the visible page
 * @param {number} distance  CSS pixels, down when positive
 * @param {() => boolean} [stopped]
 */
export async function turnWheel(page, at, distance, stopped = () => false) {
  await page.mouse.move(at.x, at.y);
  for (let left = Math.abs(distance); left > 0 && !stopped(); left -= NOTCH_PX) {
    await page.mouse.wheel(0, Math.sign(distance) * Math.min(NOTCH_PX, left));
    await wait(NOTCH_MS);
  }
}
