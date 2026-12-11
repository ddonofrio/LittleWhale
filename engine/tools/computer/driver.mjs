// The desktop driver's interface: what the computer tool asks of a desktop (take a screenshot, move, click, drag,
// scroll, type, press keys, name the windows, open an app) and the clock it waits by. The tool's logic (run.mjs)
// calls only this, never a driver package, so it runs the same over the real desktop (cua.mjs) and over a test's
// stand-in (stand-in.mjs). Positions are desktop pixels: the pixels of a display's full capture, from the desktop's
// top-left corner. It does nothing itself.
//
// The interface follows Unsloth Studio's backend (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8,
// studio/backend/core/inference/computer_use/backends/base.py).

/**
 * @typedef {{ app: string, appId?: string, title?: string, pid?: number, bounds?: [number, number, number, number] | null }} Window
 *   `appId`: the bundle id on macOS; `bounds`: left, top, width, height in desktop pixels, or null when unknown
 * @typedef {import("./screen.mjs").Display} Display
 * @typedef {object} Driver
 * @property {string} os  the system as the tool's description names it, such as `macOS`
 * @property {string} platform  `process.platform` of the desktop: the chord tables are chosen by it
 * @property {string} shortcutModifier  `cmd` on macOS, `ctrl` elsewhere
 * @property {() => Promise<string | null>} unavailable  why the desktop cannot be used, as the sentence a note gives after "it needs", or null
 * @property {() => Promise<Display[]>} displays
 * @property {(display: Display) => Promise<{ data: Uint8Array }>} capture  a picture of a display at its full size, in any format sharp reads
 * @property {() => Promise<[number, number]>} cursor  where the pointer is
 * @property {(x: number, y: number) => Promise<void>} move
 * @property {(x: number, y: number, button: string, count: number, mods: string[]) => Promise<void>} click
 * @property {(points: [number, number][]) => Promise<void>} drag  press at the first point, move along the others, release at the last
 * @property {(dx: number, dy: number) => Promise<void>} scroll  notches at the pointer: positive dy scrolls the content down, positive dx right
 * @property {(mods: string[], key: string | null) => Promise<void>} key  one chord
 * @property {(text: string) => Promise<void>} typeText
 * @property {() => Promise<Window>} frontWindow  the window in front; `{ app: "" }` when it can't be told
 * @property {(x: number, y: number) => Promise<Window | null>} windowAt  the window a click at a point would land on, or null
 * @property {() => Promise<{ id: unknown, bounds: number[] }[] | null>} windowStack  the windows shown, topmost first, or null
 * @property {(name: string) => Promise<string>} resolveApp  the app a name would open
 * @property {(name: string) => Promise<string>} openApp  open or bring forward an app; resolves with its name
 * @property {() => number} now  milliseconds, for idle grants and the hold on the desktop
 * @property {(ms: number) => Promise<void>} sleep
 * @property {() => Promise<void>} close
 * @property {(params: object) => unknown} [command]  a stand-in's answer to the `computer-stand-in` command
 */

/** A failure of the desktop the model should hear about: its message says what to do next. */
export class DriverError extends Error {}

/** The members every driver has. */
export const DRIVER_MEMBERS = [
  "unavailable", "displays", "capture", "cursor", "move", "click", "drag", "scroll", "key", "typeText", "frontWindow", "windowAt",
  "windowStack", "resolveApp", "openApp", "now", "sleep", "close",
];

/**
 * Whether a value implements the interface, or what it lacks.
 * @param {object} driver
 * @returns {string[]}  the missing members
 */
export function missingMembers(driver) {
  return DRIVER_MEMBERS.filter((member) => typeof driver?.[member] !== "function");
}

/**
 * Whether a window holds a desktop point; a window without bounds holds every point (base.py `FrontWindow.contains`).
 * @param {Window} window
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
export function windowContains(window, x, y) {
  if (!window?.bounds) return true;
  const [left, top, width, height] = window.bounds;
  return left <= x && x < left + width && top <= y && y < top + height;
}

/**
 * The real clock: milliseconds since an arbitrary start, and a wait.
 * @returns {{ now: () => number, sleep: (ms: number) => Promise<void> }}
 */
export function realClock() {
  return {
    now: () => performance.timeOrigin + performance.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
