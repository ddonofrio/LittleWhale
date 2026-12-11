// The date-time feature's rules: the texts that tell a model the date, in each project's words, and when a clock
// message is due. Plain functions of a time (epoch milliseconds) and a time zone; the plugin reads the clock and
// registers the texts.
import { clockParts } from "../system-prompt-assembly/prompts.mjs";

/** The values of `datePlacement`. */
export const PLACEMENTS = ["off", "system-first-line", "env-block", "clock-messages"];

/**
 * A line stating the date, as Unsloth Studio writes it: `The current date is YYYY-MM-DD.` From
 * studio/backend/utils/current_date_prompt_settings.py (`CURRENT_DATE_PROMPT_PREFIX`), AGPL-3.0, commit 2453070.
 */
export const DATE_LINE_PREFIX = "The current date is ";

/** A whole line stating a date. From current_date_prompt_settings.py (`CURRENT_DATE_PROMPT_LINE_RE`). */
export const DATE_LINE = /^The current date is [0-9]{4}-[0-9]{2}-[0-9]{2}\.(?=\r?$)/gm;

/**
 * The date as `YYYY-MM-DD` in a zone.
 * @param {number} now
 * @param {string} [timeZone]  the process's zone when left out
 * @returns {string}
 */
export function isoDate(now, timeZone) {
  const { year, month, day } = clockParts(now, timeZone);
  return `${year}-${month}-${day}`;
}

/**
 * Unsloth Studio's date line, which leads the system prompt.
 * @param {number} now
 * @param {string} [timeZone]
 * @returns {string}
 */
export function dateLine(now, timeZone) {
  return `${DATE_LINE_PREFIX}${isoDate(now, timeZone)}.`;
}

/**
 * A text without its date lines, trimmed when it had any. Ported from current_date_prompt_settings.py
 * (`strip_current_date_prompt_lines`).
 * @param {string} text
 * @returns {string}
 */
export function stripDateLines(text) {
  if (!new RegExp(DATE_LINE.source, "m").test(text)) return text;
  const full = new RegExp(`^${DATE_LINE.source.slice(1)}$`);
  return text.split(/(?<=\n)/).filter((line) => !full.test(line.replace(/\r?\n$/, ""))).join("").trim();
}

/**
 * The date as JavaScript's `Date.toDateString()` writes it (`Thu Dec 10 2026`), in a zone.
 * @param {number} now
 * @param {string} [timeZone]
 * @returns {string}
 */
export function dateString(now, timeZone) {
  const format = new Intl.DateTimeFormat("en-US", { ...(timeZone ? { timeZone } : {}), weekday: "short", month: "short", day: "2-digit", year: "numeric" });
  const parts = Object.fromEntries(format.formatToParts(now).map((part) => [part.type, part.value]));
  return `${parts.weekday} ${parts.month} ${parts.day} ${parts.year}`;
}

/**
 * Kilo Code's date line inside its `<env>` block. From packages/opencode/src/kilocode/system-prompt.ts
 * (`Today's date: ${new Date().toDateString()}`), MIT, commit 7c44bcc.
 * @param {number} now
 * @param {string} [timeZone]
 * @returns {string}
 */
export function envDateLine(now, timeZone) {
  return `  Today's date: ${dateString(now, timeZone)}`;
}

/**
 * An `<env>` block of its own holding the date line, for when no environment block is in the prompt.
 * @param {string} line
 * @returns {string}
 */
export function envBlock(line) {
  return `<env>\n${line}\n</env>`;
}

/**
 * A text whose `<env>` block holds a line more, before its closing tag; null when the text has no `<env>` block.
 * @param {string} text
 * @param {string} line
 * @returns {string | null}
 */
export function intoEnvBlock(text, line) {
  const close = text.indexOf("\n</env>");
  if (close < 0 || !text.includes("<env>")) return null;
  return `${text.slice(0, close)}\n${line}${text.slice(close)}`;
}

/**
 * Elapsed milliseconds as DeepSeek Harness words them: `1d 2h 3m 4s`, zero units left out but seconds. Ported from
 * packages/context/time-context/src/index.ts (`formatDuration`), MIT.
 * @param {number} elapsedMs
 * @returns {string}
 */
export function formatDuration(elapsedMs) {
  let rest = Math.floor(Math.max(0, elapsedMs) / 1000);
  const days = Math.floor(rest / 86400);
  rest -= days * 86400;
  const hours = Math.floor(rest / 3600);
  rest -= hours * 3600;
  const minutes = Math.floor(rest / 60);
  const seconds = rest - minutes * 60;
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(" ");
}

/**
 * A time as DeepSeek Harness's clock messages write it: `2026-12-10T08:00:00+00:00[UTC]`. Ported from
 * packages/context/time-context/src/timestamp.ts (`formatTimestamp`), MIT.
 * @param {number} now
 * @param {string} timeZone  the zone's IANA name, as shown in brackets
 * @returns {string}
 */
export function formatTimestamp(now, timeZone) {
  const { year, month, day, hour, minute, second, offset } = clockParts(now, timeZone);
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${offset}[${timeZone}]`;
}

/**
 * The browser time zone line of a clock message. The engine has no browser, so it is always DeepSeek Harness's
 * line for an unavailable zone. From packages/context/time-context/src/request-zone.ts, MIT.
 */
export const BROWSER_ZONE_UNAVAILABLE = "Browser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.";

/**
 * A clock message, as DeepSeek Harness's time-context plugin writes one before a step. Ported from
 * packages/context/time-context/src/index.ts (`renderText`), MIT.
 * @param {{ now: number, turn: number, step: number, previous: number | undefined, timeZone: string }} input
 * @returns {string}
 */
export function clockMessageText({ now, turn, step, previous, timeZone }) {
  const elapsed = previous === undefined ? "unavailable" : formatDuration(now - previous);
  const baseline = step === 1 ? "model-visible message" : "step context";
  return `Time sampled while preparing turn ${turn}, step ${step}: ${formatTimestamp(now, timeZone)}\n${BROWSER_ZONE_UNAVAILABLE}\nElapsed since the preceding ${baseline}: ${elapsed}.`;
}

/**
 * Whether a clock message is due: always with no interval or none sent yet, else once the interval has passed. A
 * clock that went back sends one. From packages/context/time-context/src/index.ts.
 * @param {{ now: number, lastInjection: number | null, refreshMs: number }} input
 * @returns {boolean}
 */
export function clockMessageDue({ now, lastInjection, refreshMs }) {
  if (refreshMs <= 0 || lastInjection === null) return true;
  return !(now >= lastInjection && now - lastInjection < refreshMs);
}

/**
 * The zone a configured name stands for: the name when it is a zone, the process's when it is empty.
 * @param {string} name
 * @returns {string}
 * @throws {Error}  naming the value, when it is not an IANA zone
 */
export function resolveTimeZone(name) {
  try {
    return new Intl.DateTimeFormat("en-US", name ? { timeZone: name } : {}).resolvedOptions().timeZone;
  } catch {
    throw new Error(`The time zone "${name}" is not an IANA time zone. Use a name such as "Europe/Madrid" or "UTC", or leave it empty for this machine's zone.`);
  }
}
