// Key names as models write them (xdotool, pyautogui, DOM, nut-js spellings) read into one set of names, and chords
// (modifiers plus one key) read from a `keys` argument. It sends no key; the driver does.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8),
// studio/backend/core/inference/computer_use/keys.py.
import { chordText } from "../../features/computer-use-policy/rules.mjs";

export { chordText };

/** "cmd" is Command on macOS, the Windows key on Windows and Super on Linux. */
export const MODIFIERS = ["ctrl", "alt", "shift", "cmd"];

const ALIASES = {
  control: "ctrl", ctl: "ctrl", lctrl: "ctrl", rctrl: "ctrl", control_l: "ctrl", control_r: "ctrl",
  option: "alt", opt: "alt", alt_l: "alt", alt_r: "alt", lalt: "alt", ralt: "alt",
  shift_l: "shift", shift_r: "shift", lshift: "shift", rshift: "shift",
  command: "cmd", super: "cmd", super_l: "cmd", super_r: "cmd", win: "cmd", windows: "cmd", meta: "cmd", os: "cmd",
  return: "enter", kp_enter: "enter", esc: "escape", back_space: "backspace", del: "delete", forwarddelete: "delete", ins: "insert",
  pgup: "pageup", page_up: "pageup", prior: "pageup", pgdn: "pagedown", pgdown: "pagedown", page_down: "pagedown", next: "pagedown",
  arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", uparrow: "up", downarrow: "down", leftarrow: "left",
  rightarrow: "right", up_arrow: "up", down_arrow: "down", left_arrow: "left", right_arrow: "right",
  spacebar: "space", caps_lock: "capslock",
  minus: "-", hyphen: "-", plus: "+", equal: "=", equals: "=", comma: ",", period: ".", dot: ".", slash: "/", backslash: "\\",
  semicolon: ";", apostrophe: "'", quote: "'", grave: "`", backtick: "`", bracketleft: "[", bracketright: "]",
};

/** Keys with names. */
export const NAMED_KEYS = new Set([
  "enter", "tab", "space", "backspace", "delete", "escape", "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
  "insert", "capslock", ...Array.from({ length: 20 }, (_, n) => `f${n + 1}`),
]);

/** What a US keyboard types without Shift; a chord's key has to be one physical key. */
const PLAIN_CHARS = new Set("abcdefghijklmnopqrstuvwxyz0123456789-=[]\\;',./`");
const SHIFTED = Object.fromEntries([..."~!@#$%^&*()_+{}|:\"<>?"].map((char, index) => [char, "`1234567890-=[]\\;',./"[index]]));

/** At most this many chords in one key action, each pressed at most this many times (keys.py). */
export const MAX_CHORDS = 8;
export const MAX_REPEAT = 50;

/** A failure the model should correct; its message reaches the model. */
export class ActionError extends Error {}

/**
 * One key's name in the canonical set; a shifted character becomes `shift+` its key (keys.py `canonical_key`).
 * @param {string} raw
 * @returns {string}
 */
export function canonicalKey(raw) {
  const text = raw.trim();
  if (text === "") {
    if (raw === " ") return "space";
    throw new ActionError("a key name is empty.");
  }
  const lowered = text.toLowerCase();
  const name = Object.hasOwn(ALIASES, lowered) ? ALIASES[lowered] : lowered;
  if (MODIFIERS.includes(name) || NAMED_KEYS.has(name) || PLAIN_CHARS.has(name)) return name;
  // "ctrl+?" means the key that carries "?", pressed with Shift.
  if (Object.hasOwn(SHIFTED, name)) return `shift+${SHIFTED[name]}`;
  throw new ActionError(`'${raw}' is not a key. Use names such as enter, tab, escape, backspace, up, f5, or a single character, joined with + for a shortcut (ctrl+c).`);
}

/** A chord's text split into key names: `ctrl++` is Ctrl with the plus key, `ctrl-c` is read as `ctrl+c`. */
function splitChord(text) {
  if (text === "+" || text === "-") return [text];
  let parts = text.split("+");
  if (parts.length >= 2 && parts.at(-1) === "" && parts.at(-2) === "") parts = [...parts.slice(0, -2), "+"];
  if (parts.length === 1 && text.includes("-") && text.length > 1) {
    const dashed = text.split("-");
    const head = dashed.slice(0, -1).map((part) => ALIASES[part.toLowerCase()] ?? part.toLowerCase());
    if (head.every((part) => MODIFIERS.includes(part)) && dashed.at(-1)) parts = dashed;
  }
  return parts;
}

/** Key names as one chord: modifiers in a fixed order, then at most one key (keys.py `_chord`). */
function chord(names) {
  const mods = [];
  let key = null;
  for (const raw of names) {
    let name = canonicalKey(raw);
    if (name.startsWith("shift+") && name.length > 6) {
      if (!mods.includes("shift")) mods.push("shift");
      name = name.slice(6);
    }
    if (MODIFIERS.includes(name)) {
      if (!mods.includes(name)) mods.push(name);
    } else if (key === null) {
      key = name;
    } else {
      throw new ActionError(`'${names.join("+")}' holds two keys at once; a shortcut is modifiers plus one key.`);
    }
  }
  return [MODIFIERS.filter((mod) => mods.includes(mod)), key];
}

/**
 * The chords a `keys` value names: a string of chords separated by spaces, or a list of key names (one chord) or of
 * chords (keys.py `parse_keys`).
 * @param {unknown} value
 * @returns {[string[], string | null][]}
 */
export function parseKeys(value) {
  let chords;
  if (Array.isArray(value)) {
    const names = value.filter((item) => item !== null && item !== undefined && String(item) !== "").map(String);
    if (!names.length) throw new ActionError("keys is empty.");
    chords = names.some((name) => name.includes("+") && name !== "+") ? names.map((name) => chord(splitChord(name))) : [chord(names)];
  } else if (typeof value === "string" && value !== "") {
    chords = value === " " ? [[[], "space"]] : value.split(/\s+/).filter(Boolean).map((part) => chord(splitChord(part)));
  } else {
    throw new ActionError('keys must name a key or shortcut, for example "enter" or "ctrl+c".');
  }
  if (!chords.length) throw new ActionError("keys is empty.");
  if (chords.length > MAX_CHORDS) throw new ActionError(`at most ${MAX_CHORDS} shortcuts in one key action.`);
  return chords;
}

/** Control characters other than tab and line feed and carriage return (keys.py `_PRINTABLE_RE`). */
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

/**
 * Why a text cannot be typed, or null (keys.py `typed_text_problem`).
 * @param {string} text
 * @returns {string | null}
 */
export function typedTextProblem(text) {
  return CONTROL.test(text) ? "text has control characters; use the key action for keys such as escape." : null;
}
