// The computer tool's arguments, in whatever dialect a model learned (Studio's own, Anthropic's computer tool,
// OpenAI's, Qwen's, UI-TARS's), read as a list of checked actions, and each action described in a few words. It
// does nothing on the desktop; run.mjs does.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8),
// studio/backend/core/inference/computer_use/actions.py.
import { ActionError, chordText, MAX_REPEAT, parseKeys, typedTextProblem } from "./keys.mjs";

export { ActionError };

/** Limits of one call (actions.py): actions, typed characters, seconds of a wait, scroll steps, an app's name. */
export const MAX_ACTIONS = 8;
export const MAX_TEXT_CHARS = 4000;
export const MAX_WAIT_S = 10;
export const MAX_SCROLL = 30;
export const MAX_APP_NAME_CHARS = 80;
/** Past any screenshot or 0-1000 grid: a mistake, not a far corner (actions.py `_MAX_COORDINATE`). */
const MAX_COORDINATE = 20_000;

/** The actions the tool offers, in the order its schema lists them. */
export const ACTIONS = ["screenshot", "zoom", "click", "double_click", "right_click", "move", "drag", "scroll", "type", "key", "wait", "open_app"];

const OP_ALIASES = {
  left_click: "click", single_click: "click", tap: "click", mouse_click: "click", click_mouse: "click", left_single: "click",
  left_double: "double_click", doubleclick: "double_click", double_tap: "double_click",
  right_single: "right_click", rightclick: "right_click", context_click: "right_click",
  middle_click: "middle_click", triple_click: "triple_click",
  mouse_move: "move", move_mouse: "move", move_to: "move", hover: "move",
  left_click_drag: "drag", drag_and_drop: "drag", drag_mouse: "drag", swipe: "drag",
  keypress: "key", key_press: "key", press_key: "key", press_keys: "key", press: "key", hotkey: "key", shortcut: "key",
  type_text: "type", input_text: "type", write: "type", paste_text: "type",
  take_screenshot: "screenshot", capture: "screenshot", see: "screenshot",
  sleep: "wait",
  launch_app: "open_app", launch: "open_app", open_application: "open_app", application: "open_app", app: "open_app",
  cursor_position: "cursor",
};

/** Actions that send input (actions.py `INPUT_OPS`). */
export const INPUT_OPS = new Set(["click", "move", "drag", "scroll", "type", "key"]);

const BATCH_KEYS = ["then", "actions", "steps"];
const POINT_KEYS = ["coordinate", "coordinates", "position", "point", "location", "loc", "start_box"];
const END_POINT_KEYS = ["end_coordinate", "end", "to", "target", "end_box", "end_point", "destination"];
const START_POINT_KEYS = ["start_coordinate", "start", "from", "start_point", "startCoordinate"];

/** Whether a value is absent as Python's `None` is. */
const none = (value) => value === undefined || value === null;
/** Whether a value is absent or empty, as Studio's `in (None, "")`. */
const blank = (value) => none(value) || value === "";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Python's round(): halves to the even neighbour.
 * @param {number} value
 * @returns {number}
 */
export function roundHalfEven(value) {
  const floor = Math.floor(value);
  const rest = value - floor;
  if (rest > 0.5) return floor + 1;
  if (rest < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * A number as Python's `:g` writes it: up to six significant digits, no trailing zeros.
 * @param {number} value
 * @returns {string}
 */
export function g(value) {
  return String(Number(Number(value).toPrecision(6)));
}

function number(raw, what) {
  if (typeof raw === "boolean") throw new ActionError(`${what} must be a number.`);
  let value;
  if (typeof raw === "number") value = raw;
  else if (typeof raw === "string" && raw.trim() !== "") value = Number(raw.trim());
  else throw new ActionError(`${what} must be a number.`);
  if (!Number.isFinite(value)) throw new ActionError(`${what} must be a number.`);
  return value;
}

function coordinate(raw, what) {
  const value = number(raw, what);
  if (!(value >= 0 && value <= MAX_COORDINATE)) throw new ActionError(`${what} is off the screen.`);
  return value;
}

function numbersIn(value) {
  if (isObject(value)) return "x" in value && "y" in value ? [number(value.x, "x"), number(value.y, "y")] : null;
  if (Array.isArray(value)) {
    const flat = value.length && value.every(Array.isArray) ? value.flat() : value;
    try {
      return flat.map((item) => number(item, "a coordinate"));
    } catch {
      return null;
    }
  }
  if (typeof value === "string") {
    const found = value.match(/-?\d+(?:\.\d+)?/g);
    return found ? found.map(Number) : null;
  }
  return null;
}

function asPoint(value) {
  const numbers = numbersIn(value);
  if (!numbers?.length) return null;
  if (numbers.length === 2) return [numbers[0], numbers[1]];
  if (numbers.length === 4) return [(numbers[0] + numbers[2]) / 2, (numbers[1] + numbers[3]) / 2];
  return null;
}

function xy(raw, prefix = "") {
  const x = raw[`${prefix}x`];
  const y = raw[`${prefix}y`];
  if (blank(x) || blank(y)) return null;
  return [coordinate(x, `${prefix}x`), coordinate(y, `${prefix}y`)];
}

function named(raw, keys) {
  for (const key of keys) {
    if (!none(raw[key])) {
      const point = asPoint(raw[key]);
      if (point === null) throw new ActionError(`${key} must be a point such as [640, 360].`);
      return [coordinate(point[0], "x"), coordinate(point[1], "y")];
    }
  }
  return null;
}

const point = (raw) => xy(raw) ?? named(raw, POINT_KEYS);

function needPoint(raw, op) {
  const found = point(raw);
  if (found === null) throw new ActionError(`${op} needs x and y, taken from the latest screenshot.`);
  return found;
}

function modifiers(raw) {
  let held = raw.modifiers || raw.hold_keys || raw.holdKeys;
  if (blank(held) || (Array.isArray(held) && !held.length)) return [];
  if (Array.isArray(held)) held = held.map(String).join("+");
  const [mods, key] = parseKeys(String(held))[0];
  if (key !== null) throw new ActionError("modifiers takes only ctrl, alt, shift or cmd.");
  return mods;
}

function whole(raw, what, low, high, fallback) {
  if (blank(raw)) return fallback;
  const value = number(raw, what);
  if (!Number.isInteger(value)) throw new ActionError(`${what} must be a whole number.`);
  return Math.max(low, Math.min(value, high));
}

function scroll(raw) {
  const action = { op: "scroll" };
  const at = point(raw);
  if (at !== null) [action.x, action.y] = at;
  const direction = String(raw.direction || raw.scroll_direction || "").trim().toLowerCase();
  let amount = raw.amount;
  if (none(amount)) amount = raw.scroll_amount ?? raw.scrollCount ?? raw.clicks;
  let dx = 0;
  let dy = 0;
  if (direction) {
    if (!["up", "down", "left", "right"].includes(direction)) throw new ActionError('direction must be "up", "down", "left" or "right".');
    const notches = whole(amount, "amount", 1, MAX_SCROLL, 3);
    dx = { left: -notches, right: notches }[direction] ?? 0;
    dy = { up: -notches, down: notches }[direction] ?? 0;
  } else {
    // OpenAI's scroll_x / scroll_y and Qwen's pixels are pixel distances; a notch is about 100.
    for (const [key, axis] of [["scroll_x", "x"], ["scroll_y", "y"], ["pixels", "qwen"]]) {
      if (blank(raw[key])) continue;
      const pixels = number(raw[key], key);
      if (pixels === 0) continue;
      const notches = Math.sign(pixels) * Math.max(1, Math.min(MAX_SCROLL, roundHalfEven(Math.abs(pixels) / 100)));
      if (axis === "x") dx = notches;
      else if (axis === "y") dy = notches;
      else dy = -notches;
    }
    if (dx === 0 && dy === 0) throw new ActionError('scroll needs a direction: "up", "down", "left" or "right".');
  }
  action.dx = dx;
  action.dy = dy;
  return action;
}

function drag(raw) {
  let start;
  let end;
  const path = raw.path;
  if (Array.isArray(path) && path.length >= 2) {
    const points = path.map(asPoint);
    if (points.some((item) => item === null)) throw new ActionError("path must be a list of points such as [[10, 20], [200, 20]].");
    start = points[0];
    end = points.at(-1);
  } else {
    start = xy(raw) ?? named(raw, START_POINT_KEYS);
    end = xy(raw, "to_") ?? named(raw, END_POINT_KEYS);
    const other = named(raw, POINT_KEYS);
    if (start === null) start = other;
    else if (end === null) end = other;
  }
  if (!start || !end) throw new ActionError("drag needs x and y to start from, and to_x and to_y to end at.");
  return { op: "drag", x: coordinate(start[0], "x"), y: coordinate(start[1], "y"), to_x: coordinate(end[0], "to_x"), to_y: coordinate(end[1], "to_y") };
}

function zoom(raw) {
  const numbers = numbersIn(!none(raw.region) ? raw.region : raw.box);
  if (!numbers || numbers.length !== 4) throw new ActionError("zoom needs region: [left, top, right, bottom] in the latest screenshot.");
  const [x0, y0, x1, y1] = numbers.map((value) => coordinate(value, "region"));
  if (x1 - x0 < 1 || y1 - y0 < 1) throw new ActionError("region is empty: right and bottom must be past left and top.");
  return { op: "zoom", region: [x0, y0, x1, y1] };
}

function text(raw) {
  let value = raw.text;
  if (none(value)) value = raw.content;
  if (typeof value !== "string" || value === "") throw new ActionError("type needs text.");
  if (value.length > MAX_TEXT_CHARS) throw new ActionError(`text is longer than ${MAX_TEXT_CHARS} characters.`);
  // One kind of line end, so a CRLF is one Enter, here and in every driver.
  value = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let submit = raw.submit === true || raw.press_enter === true;
  // UI-TARS ends the text with a newline to submit it.
  if (value.endsWith("\n") && !value.slice(0, -1).includes("\n")) {
    value = value.slice(0, -1);
    submit = true;
  }
  const problem = typedTextProblem(value);
  if (problem) throw new ActionError(problem);
  if (value === "" && !submit) throw new ActionError("type needs text.");
  return { op: "type", text: value, submit };
}

function key(raw) {
  let value = null;
  for (const name of ["keys", "key", "combo", "combination", "text"]) {
    if (!blank(raw[name]) && !(Array.isArray(raw[name]) && !raw[name].length)) {
      value = raw[name];
      break;
    }
  }
  return { op: "key", chords: parseKeys(value), repeat: whole(raw.repeat, "repeat", 1, MAX_REPEAT, 1) };
}

function one(raw) {
  if (!isObject(raw)) throw new ActionError("each action is an object with an action name.");
  let name = raw.action;
  if (none(name)) name = typeof raw.type === "string" ? raw.type : raw.op;
  let op = String(name || "").trim().toLowerCase().replace(/-/g, "_").replace(/ /g, "_");
  op = OP_ALIASES[op] ?? op;
  if (op === "screenshot") {
    const action = { op: "screenshot" };
    if (!blank(raw.display)) action.display = whole(raw.display, "display", 1, 16, 1);
    return action;
  }
  if (op === "cursor") return { op: "cursor" };
  if (op === "zoom") return zoom(raw);
  if (["click", "double_click", "right_click", "middle_click", "triple_click"].includes(op)) {
    const [x, y] = needPoint(raw, op);
    let button = String(raw.button || "left").trim().toLowerCase();
    let count = whole(raw.count ?? raw.clicks ?? raw.clickCount, "count", 1, 3, 1);
    if (op === "double_click") count = 2;
    else if (op === "triple_click") count = 3;
    else if (op === "right_click") button = "right";
    else if (op === "middle_click") button = "middle";
    if (button === "wheel") button = "middle";
    if (!["left", "right", "middle"].includes(button)) throw new ActionError('button must be "left", "right" or "middle".');
    return { op: "click", x, y, button, count, mods: modifiers(raw) };
  }
  if (op === "move") {
    const [x, y] = needPoint(raw, op);
    return { op: "move", x, y };
  }
  if (op === "drag") return drag(raw);
  if (op === "scroll") return scroll(raw);
  if (op === "type") return text(raw);
  if (op === "key") return key(raw);
  if (op === "wait") {
    let seconds = raw.seconds;
    if (none(seconds)) seconds = raw.duration ?? raw.time ?? 1;
    return { op: "wait", seconds: Math.max(0, Math.min(number(seconds, "seconds"), MAX_WAIT_S)) };
  }
  if (op === "open_app") {
    const app = oneLine(String(raw.name || raw.app || raw.application || raw.text || ""));
    if (!app) throw new ActionError("open_app needs name: the application to open or bring to the front.");
    if (app.length > MAX_APP_NAME_CHARS) throw new ActionError("name is too long for an application name.");
    return { op: "open_app", name: app };
  }
  if (!op) throw new ActionError(`action is missing. Use one of: ${ACTIONS.join(", ")}.`);
  throw new ActionError(`'${name}' is not an action. Use one of: ${ACTIONS.join(", ")}.`);
}

const oneLine = (value) => value.split(/\s+/).filter(Boolean).join(" ");

/**
 * A call's arguments as checked actions: the call's own action, then those of `then` (or `actions`, `steps`).
 * @param {unknown} args
 * @returns {object[]}
 * @throws {ActionError}  a sentence the model can correct its call by
 */
export function parseActions(args) {
  if (!isObject(args)) throw new ActionError("arguments must be an object with an action.");
  let batch = null;
  for (const name of BATCH_KEYS) {
    if (Array.isArray(args[name])) {
      batch = [...args[name]];
      break;
    }
  }
  const hasFirst = ["action", "op"].some((name) => !blank(args[name])) || (typeof args.type === "string" && args.type.trim() !== "");
  const raws = [...(hasFirst || batch === null ? [args] : []), ...(batch ?? [])];
  if (!raws.length) throw new ActionError(`action is missing. Use one of: ${ACTIONS.join(", ")}.`);
  if (raws.length > MAX_ACTIONS) throw new ActionError(`at most ${MAX_ACTIONS} actions in one call.`);
  return raws.map(one);
}

/**
 * One action in a few words. Typed text is never included in full (actions.py `describe`).
 * @param {object} action
 * @returns {string}
 */
export function describe(action) {
  const { op } = action;
  if (op === "click") {
    let kind = { right: "Right-click", middle: "Middle-click" }[action.button] ?? "Click";
    if (action.count === 2) kind = "Double-click";
    else if (action.count === 3) kind = "Triple-click";
    const held = action.mods.join("+");
    return `${kind} at (${g(action.x)}, ${g(action.y)})${held ? ` holding ${held}` : ""}`;
  }
  if (op === "move") return `Move the pointer to (${g(action.x)}, ${g(action.y)})`;
  if (op === "drag") return `Drag from (${g(action.x)}, ${g(action.y)}) to (${g(action.to_x)}, ${g(action.to_y)})`;
  if (op === "scroll") {
    const parts = [];
    if (action.dy) parts.push(`${action.dy > 0 ? "down" : "up"} ${Math.abs(action.dy)}`);
    if (action.dx) parts.push(`${action.dx > 0 ? "right" : "left"} ${Math.abs(action.dx)}`);
    return `Scroll ${parts.join(" and ")}`;
  }
  if (op === "type") {
    const preview = action.text.length <= 40 ? action.text : `${action.text.slice(0, 37)}...`;
    return `Type "${preview}"${action.submit ? " and press Enter" : ""}`;
  }
  if (op === "key") return `Press ${action.chords.map(chordText).join(" ")}${action.repeat > 1 ? ` x${action.repeat}` : ""}`;
  if (op === "wait") return `Wait ${g(action.seconds)}s`;
  if (op === "open_app") return `Open ${action.name}`;
  if (op === "zoom") return "Zoom in on the screen";
  if (op === "cursor") return "Read the pointer position";
  return "Take a screenshot";
}

/**
 * What a call is doing, in a few words, for the approval the user reads (tool.py `status_text`).
 * @param {unknown} args
 * @returns {string}
 */
export function statusText(args) {
  let actions;
  try {
    actions = parseActions(args);
  } catch {
    return "Using the computer";
  }
  const first = actions[0];
  const text = { screenshot: "Looking at the screen", zoom: "Looking closer at the screen", type: "Typing", wait: "Waiting" }[first.op] ?? describe(first);
  return text + (actions.length > 1 ? ` (+${actions.length - 1} more)` : "");
}
