// The real desktop driver: the Cua Driver (`@trycua/cua-driver`), which DeepSeek Harness installs for its experimental
// computer-use plugin, run in this process and called through its tools with desktop coordinates, behind the
// interface of driver.mjs. Desktop pixels are the main display's capture pixels: the driver's points times the
// display's backing scale. Only the main display is driven. Tested by hand (engine/docs/manual-tests.md), since a
// test must not move this machine's pointer.
import { importDshDependency } from "../../runtime/dsh.mjs";
import { DriverError, realClock } from "./driver.mjs";

/** Where the Cua Driver is found: DeepSeek Harness's experimental native computer-use plugin depends on it. */
const CUA = ["experimental/computer-use-cua-driver-native", "@trycua/cua-driver"];

/** The main display, the only one this driver addresses (`display_id: "primary"`). */
const DESKTOP = { kind: "desktop", display_id: "primary" };

/** Key names the Cua Driver spells otherwise than the tool. */
const KEY_NAMES = { enter: "return", backspace: "delete", delete: "forwarddelete" };
/** Modifier names the Cua Driver spells otherwise. */
const MOD_NAMES = { alt: "option" };

/** What a missing permission is called, and where the user allows it. */
const PERMISSIONS = {
  accessibility: "Accessibility",
  screen_recording: "Screen Recording",
};

/**
 * The sentence after "it needs" for missing macOS permissions.
 * @param {string[]} missing  their names
 * @param {string} program  the program that runs the engine
 * @returns {string}
 */
export function permissionText(missing, program) {
  const which = missing.length > 1 ? `${missing.join(" and ")} permissions` : `${missing[0]} permission`;
  return `macOS's ${which} for ${program}, which runs the engine; ask the user to allow it in System Settings > Privacy & Security, then open the harness again`;
}

/**
 * A Cua Driver result as a value, or a DriverError with its text.
 * @param {{ rawJson: string }} result
 * @returns {{ content?: object[], structuredContent?: any, isError?: boolean }}
 */
export function resultOf(result) {
  let value;
  try {
    value = JSON.parse(result.rawJson);
  } catch {
    throw new DriverError("the desktop driver answered with something that is not JSON.");
  }
  if (value?.isError) {
    const text = (value.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join(" ");
    throw new DriverError(text || "the desktop driver refused the action.");
  }
  return value;
}

/**
 * Start the Cua Driver.
 * @returns {Promise<import("./driver.mjs").Driver>}
 */
export async function createCuaDriver() {
  const { CuaDriver } = await importDshDependency(...CUA);
  const native = CuaDriver.create(undefined);
  const lifetime = new AbortController();
  const catalog = JSON.parse(await native.listToolsJson({ signal: lifetime.signal }));
  /** Which of the driver's tools take a `target`, and which a `scope`. */
  const takes = new Map(catalog.tools.map((tool) => [tool.name, new Set(Object.keys(tool.inputSchema?.properties ?? {}))]));
  const call = async (name, args = {}) => {
    try {
      return resultOf(await native.callTool(name, JSON.stringify(args), { signal: lifetime.signal }));
    } catch (error) {
      if (error instanceof DriverError) throw error;
      throw new DriverError(`the desktop driver failed: ${String(error?.message ?? error).split("\n")[0]}`);
    }
  };
  /** The arguments that put an action in desktop coordinates, as the tool takes them. */
  const desktop = (tool) => ({
    ...(takes.get(tool)?.has("scope") ? { scope: "desktop" } : {}),
    ...(takes.get(tool)?.has("target") ? { target: DESKTOP } : {}),
  });
  const scale = async () => (await call("get_screen_size")).structuredContent?.scale_factor ?? 1;
  const apps = async () => (await call("list_apps")).structuredContent?.apps ?? [];
  const shownWindows = async () => {
    const windows = (await call("list_windows", { on_screen_only: true })).structuredContent?.windows ?? [];
    return windows.filter((window) => (window.layer ?? 0) === 0 && window.is_on_screen !== false).sort((a, b) => (b.z_index ?? 0) - (a.z_index ?? 0));
  };
  const windowOf = (window, factor, byPid) => ({
    app: window.app_name ?? "",
    appId: byPid.get(window.pid)?.bundle_id ?? "",
    title: window.title ?? "",
    pid: window.pid ?? 0,
    bounds: window.bounds ? [window.bounds.x * factor, window.bounds.y * factor, window.bounds.width * factor, window.bounds.height * factor] : null,
  });
  const clock = realClock();

  return {
    os: "macOS",
    platform: "darwin",
    shortcutModifier: "cmd",
    async unavailable() {
      const status = (await call("check_permissions", { prompt: false })).structuredContent ?? {};
      const missing = Object.entries(PERMISSIONS).filter(([key]) => status[key] !== true).map(([, label]) => label);
      return missing.length ? permissionText(missing, process.execPath) : null;
    },
    async displays() {
      const size = (await call("get_screen_size")).structuredContent ?? {};
      const factor = size.scale_factor ?? 1;
      return [{ index: 1, x: 0, y: 0, width: size.width * factor, height: size.height * factor, primary: true }];
    },
    async capture() {
      const state = await call("get_desktop_state");
      const image = (state.content ?? []).find((block) => block.type === "image");
      if (!image?.data) throw new DriverError("the screen could not be captured.");
      return { data: Buffer.from(image.data, "base64") };
    },
    async cursor() {
      const [position, factor] = [(await call("get_cursor_position")).structuredContent ?? {}, await scale()];
      return [position.x * factor, position.y * factor];
    },
    async move(x, y) {
      await call("move_cursor", { x, y, ...desktop("move_cursor") });
    },
    async click(x, y, button, count, mods) {
      await call("click", { x, y, button, count, ...(mods.length ? { modifier: mods.map((mod) => MOD_NAMES[mod] ?? mod) } : {}), ...desktop("click") });
    },
    async drag(points) {
      const [start, end] = [points[0], points.at(-1)];
      await call("drag", { from_x: start[0], from_y: start[1], to_x: end[0], to_y: end[1], steps: Math.max(1, points.length - 1), ...desktop("drag") });
    },
    async scroll(dx, dy) {
      const [x, y] = await this.cursor();
      if (dy) await call("scroll", { direction: dy > 0 ? "down" : "up", amount: Math.abs(dy), x, y, ...desktop("scroll") });
      if (dx) await call("scroll", { direction: dx > 0 ? "right" : "left", amount: Math.abs(dx), x, y, ...desktop("scroll") });
    },
    async key(mods, key) {
      const name = KEY_NAMES[key] ?? key;
      if (!mods.length) await call("press_key", { key: name, ...desktop("press_key") });
      else await call("hotkey", { keys: [...mods.map((mod) => MOD_NAMES[mod] ?? mod), ...(name ? [name] : [])], ...desktop("hotkey") });
    },
    async typeText(text) {
      await call("type_text", { text, ...desktop("type_text") });
    },
    async frontWindow() {
      const active = (await apps()).find((app) => app.active);
      if (!active) return { app: "" };
      const factor = await scale();
      const byPid = new Map([[active.pid, active]]);
      const top = (await shownWindows()).find((window) => window.pid === active.pid);
      return top ? { ...windowOf(top, factor, byPid), app: active.name ?? top.app_name ?? "" } : { app: active.name ?? "", appId: active.bundle_id ?? "", title: "", pid: active.pid, bounds: null };
    },
    async windowAt(x, y) {
      const factor = await scale();
      const byPid = new Map((await apps()).map((app) => [app.pid, app]));
      const found = (await shownWindows()).find((window) => {
        const b = window.bounds;
        return b && b.x * factor <= x && x < (b.x + b.width) * factor && b.y * factor <= y && y < (b.y + b.height) * factor;
      });
      return found ? windowOf(found, factor, byPid) : null;
    },
    async windowStack() {
      const factor = await scale();
      return (await shownWindows()).map((window) => ({ id: window.window_id, bounds: [window.bounds.x * factor, window.bounds.y * factor, window.bounds.width * factor, window.bounds.height * factor] }));
    },
    async resolveApp(name) {
      const wanted = name.toLowerCase();
      const list = await apps();
      return (list.find((app) => app.name?.toLowerCase() === wanted) ?? list.find((app) => app.name?.toLowerCase().startsWith(wanted)))?.name ?? name;
    },
    async openApp(name) {
      // A bare name is looked up among installed applications; a path would run any bundle (macos.py `open_app`).
      if (name.startsWith("-") || name.startsWith(".") || name.includes("/") || name.includes(":")) throw new DriverError("give the application's name, such as Safari, not a path.");
      let launched;
      try {
        launched = (await call("launch_app", { name })).structuredContent ?? {};
      } catch {
        throw new DriverError(`no application named ${name} was found on this Mac.`);
      }
      if (launched.pid) await call("bring_to_front", { pid: launched.pid }).catch(() => {});
      return launched.name ?? name;
    },
    now: clock.now,
    sleep: clock.sleep,
    async close() {
      lifetime.abort();
      try {
        await native.shutdown();
      } finally {
        native.uniffiDestroy?.();
      }
    },
  };
}
