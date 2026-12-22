// An agent's chat as its planner reads it: what was said, called, and answered, each message a line or a few, long
// arguments and results cut but for what a launched agent answered, no thoughts and no pictures. It is kept apart
// from the agent's context, so a compaction of the agent takes nothing from its planner. Pure functions of messages;
// the rendering is conversation-archive's.
import { renderTurn } from "../conversation-archive/rules.mjs";
import { roleOf, textOf } from "../compaction-strategy/surface.mjs";
import { SOURCE } from "./texts.mjs";

/** What starts a message one agent sent another (DeepSeek Harness's wording), which its text already says by its source. */
const SENT_BY = /^Agent \S+ sent a message:\s*/;

/** The sources of the messages that ask an agent for work: a person's, and those of the agent that launched it. */
const ASKING = new Set(["user", "agent-message", "littlewhale-user"]);

/** Who speaks in a message, as the planner reads it. */
function speakerOf(message) {
  const role = roleOf(message);
  if (role === "assistant") return "agent";
  if (role !== "user") return role;
  const kind = message.source?.kind ?? "user";
  if (kind === SOURCE) return "you";
  if (kind === "agent-message") return "whoever launched it";
  return ASKING.has(kind) ? "user" : "harness";
}

/**
 * How the result of a launch starts, however the agent ended (the subagents feature's `taskText`, texts.mjs
 * `splitText`): its answer follows, and what it left or gave back.
 */
const LAUNCHED = /^\s*<task id="[^"]+" state="[^"]+">/;

/** Whether a message asks the agent for something: its brief, or a message of the user. */
export const isAsking = (message) => roleOf(message) === "user" && ASKING.has(message.source?.kind ?? "user");

/** The text of a message that asks the agent for something, without the line that says who sent it. */
export const askedText = (message) => textOf(message).replace(SENT_BY, "").trim();

/**
 * Where a message's tool result is cut. What came back from an agent that this one launched is not: it is the outcome
 * of the task the planner follows, and one read in part looks unfinished.
 * @param {object} message
 * @param {number} chars
 * @returns {number}
 */
function resultCharsOf(message, chars) {
  return roleOf(message) === "tool" && LAUNCHED.test(textOf(message)) ? Infinity : chars;
}

/**
 * A message as the planner reads it, or an empty text for one it does not need (a prompt, a summary, a marker).
 * @param {object} message
 * @param {number} chars  the longest arguments or result, in characters; the result of a launch is given whole
 * @returns {string}
 */
export function entryText(message, chars) {
  const text = renderTurn([message], { argsChars: chars, resultChars: resultCharsOf(message, chars), nameOf: speakerOf });
  const pictures = (message?.content ?? []).filter((block) => block?.type === "image").length;
  if (!pictures) return text;
  const label = roleOf(message) === "tool" ? "tool result" : speakerOf(message);
  return `${text || `${label}:`} [${pictures === 1 ? "a picture" : `${pictures} pictures`}]`;
}
