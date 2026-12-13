// The checks of the pull-request tools' arguments: `pull_request_create`'s title and body, `pull_request_list`'s
// state, and `pull_request_read`'s number. A refusal is an `INVALID_ARGUMENTS` error whose sentence says what to send
// instead. Pure: it reads nothing.
import { PullRequestError } from "./texts.mjs";

/** The longest title: one line a reviewer reads at a glance, and a commit's subject. */
export const TITLE_LENGTH = 200;

/** The longest body: enough for a problem, a change, and its tests; a longer one is a diff pasted in. */
export const BODY_LENGTH = 20_000;

/** Control characters, which git cannot take in an argument (NUL) or a commit's subject shows badly. */
const CONTROL = /[\u0000-\u001f\u007f]/;

/** The states a list may ask for. */
export const LIST_STATES = ["open", "merged", "closed", "all"];

const refuse = (message) => {
  throw new PullRequestError("INVALID_ARGUMENTS", message);
};

/**
 * One required text argument, trimmed.
 * @param {unknown} value
 * @param {string} name
 * @param {string} what  what the argument holds, to finish "is required: …"
 * @param {number} limit
 * @returns {string}
 */
function text(value, name, what, limit) {
  if (value === undefined || value === null) refuse(`${name} is required: ${what}.`);
  if (typeof value !== "string") refuse(`${name} must be text: ${what}.`);
  const trimmed = value.trim();
  if (!trimmed) refuse(`${name} is required: ${what}.`);
  if (trimmed.length > limit) refuse(`${name} is ${trimmed.length} characters long; keep it to ${limit}.`);
  return trimmed;
}

/**
 * `pull_request_create`'s arguments, checked.
 * @param {{ title?: unknown, body?: unknown }} args
 * @returns {{ title: string, body: string }}
 */
export function createArguments(args = {}) {
  const title = text(args?.title, "title", "one line that says what the change does, as an order, such as \"Reject an empty workflow name\"", TITLE_LENGTH);
  if (/[\r\n]/.test(title)) refuse("title must be one line; put the details in body.");
  if (CONTROL.test(title)) refuse("title holds a control character; write it as plain text on one line.");
  const body = text(args?.body, "body", "the problem, what changed, and how it was tested", BODY_LENGTH);
  if (CONTROL.test(body.replace(/[\t\r\n]/g, ""))) refuse("body holds a control character other than a line break or a tab; write it as plain text.");
  return { title, body };
}

/**
 * `pull_request_list`'s arguments, checked: the state, `open` when left out.
 * @param {{ state?: unknown }} [args]
 * @returns {{ state: "open" | "merged" | "closed" | "all" }}
 */
export function listArguments(args = {}) {
  const state = args?.state ?? "open";
  if (!LIST_STATES.includes(state)) refuse(`state must be one of ${LIST_STATES.join(", ")}; it is ${JSON.stringify(state)}.`);
  return { state };
}

/**
 * `pull_request_read`'s arguments, checked: a number written as digits is taken.
 * @param {{ number?: unknown }} args
 * @returns {{ number: number }}
 */
export function readArguments(args = {}) {
  const value = args?.number;
  if (value === undefined || value === null || value === "") refuse("number is required: the number of a pull request, such as 12, from pull_request_list.");
  const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!Number.isInteger(number) || number < 1) refuse(`number must be a whole number of 1 or more, such as 12; it is ${JSON.stringify(value)}.`);
  return { number };
}
