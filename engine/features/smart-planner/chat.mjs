// An agent's chat as its planner reads it: what was said, called, and answered, each message a line or a few, long
// arguments and results cut, no thoughts and no pictures. It is kept apart from the agent's context, so a compaction
// of the agent takes nothing from its planner. Pure functions of messages; the rendering is conversation-archive's.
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

/** Whether a message asks the agent for something: its brief, or a message of the user. */
export const isAsking = (message) => roleOf(message) === "user" && ASKING.has(message.source?.kind ?? "user");

/** The text of a message that asks the agent for something, without the line that says who sent it. */
export const askedText = (message) => textOf(message).replace(SENT_BY, "").trim();

/**
 * A message as the planner reads it, or an empty text for one it does not need (a prompt, a summary, a marker).
 * @param {object} message
 * @param {number} chars  the longest arguments or result, in characters
 * @returns {string}
 */
export function entryText(message, chars) {
  const text = renderTurn([message], { argsChars: chars, resultChars: chars, nameOf: speakerOf });
  const pictures = (message?.content ?? []).filter((block) => block?.type === "image").length;
  if (!pictures) return text;
  const label = roleOf(message) === "tool" ? "tool result" : speakerOf(message);
  return `${text || `${label}:`} [${pictures === 1 ? "a picture" : `${pictures} pictures`}]`;
}
