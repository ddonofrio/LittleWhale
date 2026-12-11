// The session-titles feature's rules, as plain functions: what a session's log says a title needs (its human
// messages and the tools that ran since the last one, folded as the log grows), Kilo Code's rule for when a deferred
// title is worth a request, the request's text, how the answer becomes a title, and a subagent's title. Ported from
// Kilo Code (`src/kilocode/session/title.ts`, `src/session/prompt.ts` `ensureTitle`, `src/tool/task.ts`; commit
// 7c44bcc, MIT).
import { TITLE_REQUEST_HEAD, USER_MESSAGES_LINE, WORK_DONE_LINE } from "./texts.mjs";

/** Most title requests per session before the fallback title stays. Kilo Code's `MAX_ATTEMPTS`. */
export const MAX_ATTEMPTS = 4;

/** Most human messages a title request quotes, the latest. Kilo Code's `LIMIT`. */
export const RECENT_MESSAGES = 4;

/** Most characters quoted of each human message. Kilo Code's `CHARS`. */
export const MESSAGE_CHARS = 1000;

/** Most characters quoted of each tool's result. Kilo Code's `TOOL_CHARS`. */
export const TOOL_CHARS = 500;

/** Most tool results quoted. Kilo Code's `TOOL_LIMIT`. */
export const TOOL_LIMIT = 2;

/** A first message at least this long is enough to title the session. Kilo Code's `MIN_CHARS`. */
export const MIN_CHARS = 200;

/** The longest title, in characters; a longer one is cut to 97 and ends in "...". Kilo Code's `ensureTitle`. */
export const MAX_TITLE_CHARS = 100;

/** The text of a message's text parts, joined by newlines and trimmed. */
function textOf(content) {
  if (typeof content === "string") return content.trim();
  return (Array.isArray(content) ? content : [])
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

/**
 * What a session's log says about its title so far: how many human messages it has, the latest few with their
 * sequence numbers, the tools that ran since the latest, and the calls awaiting a result. A session projection
 * folds it; it starts with `emptyInput()`.
 * @returns {{ users: number, recent: { seq: number, text: string }[], tools: { name: string, output: string }[], calls: Record<string, string> }}
 */
export function emptyInput() {
  return { users: 0, recent: [], tools: [], calls: {} };
}

/**
 * The input with one more log event folded in. A human message (`user/message` from the user, with text) starts a
 * new turn of tools; a call's name waits for its result; a result that is no error counts as a tool that ran.
 * @param {ReturnType<typeof emptyInput>} state
 * @param {{ type: string, seq: number, data: any }} event
 * @returns {ReturnType<typeof emptyInput>}
 */
export function foldInput(state, event) {
  if (event?.type === "user/message") {
    if (event.data?.source?.kind !== "user") return state;
    const text = textOf(event.data.content);
    if (!text) return state;
    return { users: state.users + 1, recent: [...state.recent, { seq: event.seq, text }].slice(-RECENT_MESSAGES), tools: [], calls: {} };
  }
  if (event?.type === "tool/call") return { ...state, calls: { ...state.calls, [event.data?.callId]: String(event.data?.name ?? "") } };
  if (event?.type === "tool/result") {
    const id = event.data?.message?.toolCallId;
    const name = state.calls[id];
    if (name === undefined) return state;
    const { [id]: _done, ...calls } = state.calls;
    if (event.data?.message?.isError) return { ...state, calls };
    return { ...state, calls, tools: [...state.tools, { name, output: textOf(event.data?.message?.content) }].slice(0, TOOL_LIMIT) };
  }
  return state;
}

/**
 * Whether a deferred title is worth a request now, Kilo Code's `shouldGenerate`: not past the attempts, a human
 * message to name, and a second human message, a tool that ran since the latest, or a first message of 200
 * characters.
 * @param {ReturnType<typeof emptyInput>} input
 * @param {number} attempts  title requests already made for the session
 * @returns {boolean}
 */
export function shouldTitle(input, attempts) {
  if (attempts >= MAX_ATTEMPTS) return false;
  const last = input.recent.at(-1);
  if (!last) return false;
  return input.users >= 2 || input.tools.length > 0 || last.text.length >= MIN_CHARS;
}

/**
 * The user message of a deferred title request, Kilo Code's `build`: the latest human messages, each cut, and what
 * the tools found since the latest.
 * @param {ReturnType<typeof emptyInput>} input
 * @returns {string}
 */
export function titleRequest(input) {
  const body = [USER_MESSAGES_LINE];
  input.recent.forEach((message, position) => body.push(`${position + 1}. ${message.text.slice(0, MESSAGE_CHARS)}`));
  const excerpts = input.tools.map((tool) => {
    const output = tool.output.slice(0, TOOL_CHARS).trim();
    return `- ${tool.name}${output ? `\n${output}` : ""}`;
  });
  if (excerpts.length) body.push("", WORK_DONE_LINE, ...excerpts);
  return [...TITLE_REQUEST_HEAD, ...body].join("\n");
}

/**
 * The title in a model's answer, Kilo Code's cleaning: every `<think>…</think>` and the space after it removed, the
 * first non-empty line, cut to 97 characters and "..." when longer than 100. Null when nothing is left.
 * @param {string} text
 * @returns {string | null}
 */
export function cleanTitle(text) {
  const line = String(text ?? "")
    .replace(/<think>[\s\S]*?<\/think>\s*/g, "")
    .split("\n")
    .map((item) => item.trim())
    .find((item) => item.length > 0);
  if (!line) return null;
  return line.length > MAX_TITLE_CHARS ? `${line.substring(0, MAX_TITLE_CHARS - 3)}...` : line;
}

/**
 * A subagent session's title, Kilo Code's task tool: its description, then the agent's name.
 * @param {string} description
 * @param {string} agentName
 * @returns {string}
 */
export function childTitle(description, agentName) {
  return `${description} (@${agentName} subagent)`;
}
