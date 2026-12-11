// A stand-in desktop for tests: a driver (driver.mjs) that touches nothing of the machine it runs on. It draws the
// screens a test describes, answers which windows are where, records every input it is asked for, and keeps a clock
// that moves only when a test says or a wait asks. A test selects it by giving the computer family's compile a
// `driver` of kind `stand-in` (e2e/stand-in-family.mjs), which no form offers, and reads or changes it through the
// node command `computer-stand-in`.
import { DriverError, windowContains } from "./driver.mjs";
import { sharpModule } from "./picture.mjs";

/** Where a stand-in's clock starts: any fixed value, the same in every node, so two nodes compare holds alike. */
export const STAND_IN_EPOCH = 1_000_000_000;

/**
 * @typedef {{ fill?: string, rects?: { x: number, y: number, width: number, height: number, fill: string }[] }} Screen
 * @typedef {{ screen?: Screen, front?: import("./driver.mjs").Window, windows?: (import("./driver.mjs").Window & { id: unknown })[], cursor?: [number, number] }} Scene
 * @typedef {{ kind: "stand-in", os?: string, platform?: string, shortcutModifier?: string, missing?: string | null,
 *   displays?: import("./screen.mjs").Display[], scenes?: Scene[], apps?: Record<string, string> }} StandInConfig
 *   `missing`: what unavailable() says is missing; `apps`: the names open_app knows, each to the app it opens
 */

/** The display a stand-in has unless the test gives others. */
export const STAND_IN_DISPLAY = { index: 1, x: 0, y: 0, width: 1280, height: 800, primary: true };

/**
 * A stand-in driver.
 * @param {StandInConfig} config
 * @returns {import("./driver.mjs").Driver & { calls: object[] }}
 */
export function standInDriver(config = { kind: "stand-in" }) {
  const scenes = config.scenes?.length ? config.scenes : [{}];
  const displays = config.displays?.length ? config.displays : [STAND_IN_DISPLAY];
  const apps = config.apps ?? {};
  /** Every call the tool made, in order. */
  const calls = [];
  let index = 0;
  let scene = structuredClone(scenes[0]);
  let cursor = scene.cursor ?? [displays[0].width / 2, displays[0].height / 2];
  let clock = STAND_IN_EPOCH;

  const show = (next) => {
    index = next;
    scene = structuredClone(scenes[next]);
    if (scene.cursor) cursor = scene.cursor;
  };
  const record = (op, data = {}) => calls.push({ op, ...data });
  const appOf = (name) => {
    const wanted = name.toLowerCase();
    const found = Object.keys(apps).find((known) => known.toLowerCase() === wanted);
    return found === undefined ? null : apps[found];
  };

  return {
    os: config.os ?? "macOS",
    platform: config.platform ?? "darwin",
    shortcutModifier: config.shortcutModifier ?? "cmd",
    calls,
    async unavailable() {
      return config.missing ?? null;
    },
    async displays() {
      return displays.map((display) => ({ ...display }));
    },
    async capture(display) {
      record("capture", { display: display.index });
      const sharp = await sharpModule();
      const screen = scene.screen ?? {};
      const rects = (screen.rects ?? []).map((rect) => `<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" fill="${rect.fill}"/>`).join("");
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${display.width}" height="${display.height}"><rect width="100%" height="100%" fill="${screen.fill ?? "#ffffff"}"/>${rects}</svg>`;
      return { data: await sharp(Buffer.from(svg)).png().toBuffer() };
    },
    async cursor() {
      return [...cursor];
    },
    async move(x, y) {
      record("move", { x, y });
      cursor = [x, y];
    },
    async click(x, y, button, count, mods) {
      record("click", { x, y, button, count, mods: [...mods] });
      cursor = [x, y];
    },
    async drag(points) {
      record("drag", { points: points.map((point) => [...point]) });
      cursor = [...points.at(-1)];
    },
    async scroll(dx, dy) {
      record("scroll", { dx, dy, at: [...cursor] });
    },
    async key(mods, key) {
      record("key", { mods: [...mods], key });
    },
    async typeText(text) {
      record("type", { text });
    },
    async frontWindow() {
      return { app: "", appId: "", title: "", ...scene.front };
    },
    async windowAt(x, y) {
      const found = (scene.windows ?? []).find((window) => window.bounds && windowContains(window, x, y));
      if (found) return { app: "", appId: "", title: "", ...found };
      const front = { app: "", appId: "", title: "", ...scene.front };
      return front.bounds && windowContains(front, x, y) ? front : null;
    },
    async windowStack() {
      return scene.windows ? scene.windows.map((window) => ({ id: window.id ?? window.app, bounds: window.bounds })) : null;
    },
    async resolveApp(name) {
      return appOf(name) ?? name;
    },
    async openApp(name) {
      record("open_app", { name });
      const app = appOf(name);
      if (app === null) throw new DriverError(`no application named ${name} was found on this Mac.`);
      scene.front = { app, appId: "", title: "", bounds: null };
      return app;
    },
    now: () => clock,
    async sleep(ms) {
      clock += ms;
    },
    async close() {},
    /**
     * The `computer-stand-in` command: `{ scene }` shows another scene, `{ cursor }` moves the pointer as the user
     * would, `{ front }` puts a window in front, `{ advance }` moves the clock (milliseconds); every answer holds the
     * calls so far and the scene shown.
     * @param {{ scene?: number, cursor?: [number, number], front?: object, advance?: number }} params
     */
    command(params = {}) {
      if (Number.isInteger(params.scene)) {
        if (!scenes[params.scene]) throw new Error(`The stand-in has no scene ${params.scene}; it has ${scenes.length}.`);
        show(params.scene);
      }
      if (Array.isArray(params.cursor)) cursor = [...params.cursor];
      if (params.front) scene.front = { ...params.front };
      if (typeof params.advance === "number") clock += params.advance;
      return { calls: structuredClone(calls), scene: index, cursor: [...cursor], now: clock };
    },
  };
}
