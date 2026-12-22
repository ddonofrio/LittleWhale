// The conversation-archive feature's rules: how a span a compaction removed becomes documents (one per turn group,
// each rendered as `role: text` lines with tool calls and results capped), when a query is too thin to search with
// and what is searched instead, how many passages a recall may take and how its block reads, how a conversation
// search fits the room left, and how the transcript is written. Pure functions over messages as DeepSeek Harness
// derives them (`{ role, content, source, toolCallId }`).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/rag/conversation_archive.py
// (`_render_turn`, `_SKIP_ROLES`, `_INJECTED_CALL_PREFIXES`, `_MAX_TOOL_RESULT_CHARS`, `_MAX_TOOL_ARGS_CHARS`,
// `_TRUNCATION_MARKER`, the document name, `recall`'s merge of several queries and chronological order);
// studio/backend/core/inference/instruction_pin.py (`is_thin_query`, `_FUNCTION_WORDS`, `last_substantive_instruction`);
// studio/backend/core/inference/tools.py (`_RECALL_BLOCK`, `build_conversation_recall`, `_last_searchable_text`,
// `_MAX_CONVERSATION_SEARCH_TOP_K`, `_search_conversation`'s room and fitting, `_conversation_search_tokens`,
// `_TOOL_MESSAGE_FRAMING_TOKENS`); studio/backend/core/rag/config.py (`CONVERSATION_ARCHIVE_TOP_K`,
// `CONVERSATION_RECALL_RESERVE_TOKENS`, `CHUNK_TOKENS`); and studio/backend/core/inference/compaction_transcript.py
// (`write`, `path_for`).
import { callsTools, isDropMarker, isSummary, isTurnStart, roleOf, textOf } from "../compaction-strategy/surface.mjs";
import { CONTINUATIONS, INSTRUCTION_MIN_CHARS, isSubstantive } from "../instruction-pins/rules.mjs";
import { withoutInline } from "../knowledge-injection/rules.mjs";

/** Roles never archived, so an archived prompt never comes back as the user's words (Unsloth Studio `_SKIP_ROLES`). */
export const SKIP_ROLES = new Set(["system", "developer"]);

/** Call ids of retrievals the harness injected, never archived (Unsloth Studio `_INJECTED_CALL_PREFIXES`). */
export const INJECTED_CALL_PREFIXES = ["rag_auto_", "conv_recall_"];

/** Caps on a tool call's arguments and a tool result in an archived turn, and the mark of a cut (Unsloth Studio). */
export const MAX_TOOL_ARGS_CHARS = 1000;
export const MAX_TOOL_RESULT_CHARS = 4000;
export const TRUNCATION_MARKER = " ...";

/** Passages a recall or a conversation search takes by default, and at most (Unsloth Studio). */
export const RECALL_TOP_K = 4;
export const MAX_SEARCH_TOP_K = 8;

/** Whether a compaction has removed turns from a conversation: its messages hold a drop's marker or a summary. */
export const wasCut = (messages) => messages.some((message) => isDropMarker(message) || isSummary(message));

/** Tokens a recall may take, kept free by a rolling drop (Unsloth Studio `CONVERSATION_RECALL_RESERVE_TOKENS`). */
export const RECALL_RESERVE = 2048;

/** Tokens a passage is counted at when the room for passages is worked out (Unsloth Studio `CHUNK_TOKENS`). */
export const PASSAGE_TOKENS = 500;

/** Tokens of a tool message's role, call id, and template around its text (Unsloth Studio). */
export const TOOL_FRAMING_TOKENS = 8;

/** The recall block's opening, its explanation, and its closing (Unsloth Studio `_RECALL_BLOCK`). */
export const RECALL_OPEN = "<recalled_conversation>";
export const RECALL_CLOSE = "</recalled_conversation>";
export const RECALL_EXPLANATION = "This conversation was compacted and earlier turns were removed from your context. Relevant earlier turns of this chat are quoted below, retrieved verbatim.";

/** Words that cannot name a request's subject (Unsloth Studio `_FUNCTION_WORDS`). */
export const FUNCTION_WORDS = new Set(`a about all also am an and another any anything are as at be been being both but by can
could did do does doing each either else even ever for from get give had has have he her
here him his how i if in into is it its just like me mine my of on once one only or other
our ours out over please same she should so some someone something still such than that
the their theirs them then there these they thing things this those to too us was we were
what when where which while who whom whose why will with would you your yours`.split(/\s+/));

const PUNCTUATION = /[\s.,!?;:\-–—‥…]+/g;

/**
 * A recall block before the user's text (Unsloth Studio `_RECALL_BLOCK`).
 * @param {string} text  the rendered passages
 * @returns {string}
 */
export function recallBlock(text) {
  return `${RECALL_OPEN}\n${RECALL_EXPLANATION}\n${text}\n${RECALL_CLOSE}\n\n`;
}

/**
 * A user's text without a recall block it starts with, so an earlier recall is never archived or searched with.
 * @param {string} text
 * @returns {string}
 */
export function withoutRecall(text) {
  const value = String(text ?? "");
  if (!value.startsWith(`${RECALL_OPEN}\n`)) return value;
  const end = value.indexOf(`\n${RECALL_CLOSE}\n\n`);
  return end < 0 ? value : value.slice(end + RECALL_CLOSE.length + 3);
}

/**
 * A user's own text: without a recall block, and without the passages the knowledge-injection feature put before it,
 * so neither is archived, written in a transcript, or searched with.
 * @param {string} text
 * @returns {string}
 */
export function ownText(text) {
  return withoutInline(withoutRecall(text));
}

/**
 * Whether a query names nothing searchable: empty, a continuation, or short and made of function words only; a
 * text of 80 characters or more never is (`is_thin_query`).
 * @param {string} text
 * @returns {boolean}
 */
export function isThinQuery(text) {
  const stripped = String(text ?? "").trim();
  if (!stripped) return true;
  if (stripped.length >= INSTRUCTION_MIN_CHARS) return false;
  const normalised = stripped.toLowerCase().replace(PUNCTUATION, " ").trim();
  if (CONTINUATIONS.has(normalised)) return true;
  const words = normalised.split(/\s+/).filter(Boolean);
  return !words.length || words.every((word) => FUNCTION_WORDS.has(word) || CONTINUATIONS.has(word));
}

/**
 * What a recall searches with besides the newest message, when that message is thin: the last earlier instruction
 * (80 characters or more, not a continuation), else the last earlier message that is not thin; null when there is
 * none (`last_substantive_instruction`, `_last_searchable_text`).
 * @param {object[]} earlier  the user's earlier messages, oldest first, the newest left out
 * @returns {string | null}
 */
export function anchorQuery(earlier) {
  const users = earlier.filter((message) => roleOf(message) === "user");
  for (let index = users.length - 1; index >= 0; index -= 1) {
    if (isSubstantive(users[index])) {
      const text = ownText(textOf(users[index])).trim();
      if (text) return text;
    }
  }
  for (let index = users.length - 1; index >= 0; index -= 1) {
    const text = ownText(textOf(users[index])).trim();
    if (text && !isThinQuery(text)) return text;
  }
  return null;
}

/**
 * The queries a recall runs for the newest message: the message, and the anchor when it is thin; null when it is
 * thin with no anchor, and the recall is skipped (`build_conversation_recall`).
 * @param {string} newest
 * @param {object[]} earlier  the user's earlier messages, oldest first
 * @returns {{ query: string, anchor: string | null } | null}
 */
export function recallQueries(newest, earlier) {
  const query = ownText(newest).trim();
  if (!query) return null;
  if (!isThinQuery(query)) return { query, anchor: null };
  const anchor = anchorQuery(earlier);
  return anchor ? { query, anchor } : null;
}

/**
 * Passages a recall may take within its tokens: up to four, a passage counted at 500 tokens, at least one when any
 * room is left (`top_k = min(4, budget // 500)`).
 * @param {number} budget
 * @returns {number}
 */
export function recallTopK(budget) {
  if (!(budget > 0)) return 0;
  return Math.max(1, Math.min(RECALL_TOP_K, Math.floor(budget / PASSAGE_TOKENS)));
}

/**
 * Passages a conversation search takes: the asked count within 1 to 8, or the default of 4, never more than the room
 * left affords; 0 when there is no room (`_search_conversation`).
 * @param {unknown} requested
 * @param {number | null} room  tokens left, or null when unknown
 * @returns {number}
 */
export function searchTopK(requested, room) {
  const asked = Number.isInteger(requested) ? Math.max(1, Math.min(MAX_SEARCH_TOP_K, requested)) : null;
  if (room === null || room === undefined) return asked ?? RECALL_TOP_K;
  const affordable = Math.floor(Math.max(0, room) / PASSAGE_TOKENS);
  if (affordable <= 0) return 0;
  return asked === null ? Math.min(RECALL_TOP_K, MAX_SEARCH_TOP_K, affordable) : Math.max(1, Math.min(asked, affordable));
}

/**
 * A conversation search result's size: a character outside ASCII counted as a token, four others as one, and the
 * tool message's framing (`_conversation_search_cost`, pessimistic).
 * @param {string} text
 * @returns {number}
 */
export function searchCost(text) {
  let dense = 0;
  for (const char of String(text)) if (char.codePointAt(0) > 127) dense += 1;
  return Math.max(1, dense + Math.floor((String(text).length - dense) / 4)) + TOOL_FRAMING_TOKENS;
}

/** Whether a message is a call or result of a retrieval the harness injected. */
export function isInjected(message) {
  if (INJECTED_CALL_PREFIXES.some((prefix) => String(message?.toolCallId ?? "").startsWith(prefix))) return true;
  return (message?.content ?? []).some?.((block) => block?.type === "tool-call" && INJECTED_CALL_PREFIXES.some((prefix) => String(block.id ?? "").startsWith(prefix))) ?? false;
}

/** Whether a message of a span is archived: not a prompt, a drop's marker, a summary, or an injected retrieval. */
export function archivable(message) {
  if (!message) return false;
  if (SKIP_ROLES.has(roleOf(message))) return false;
  if (isDropMarker(message) || isSummary(message) || isInjected(message)) return false;
  // The runtime's own context reminders are not the conversation.
  if (roleOf(message) === "user" && message.source?.kind === "runtime-context") return false;
  return true;
}

/**
 * One turn group's text: `role: text` lines, a tool call as `assistant called NAME: ARGUMENTS` (arguments past 1000
 * characters cut), a result as `tool result: TEXT` (past 4000 cut), a user's text without a recall block it started
 * with (`_render_turn`). Another reader of a chat, such as an agent's planner, may cut shorter and name who speaks.
 * @param {object[]} group
 * @param {{ argsChars?: number, resultChars?: number, nameOf?: (message: object) => string }} [as]
 * @returns {string}
 */
export function renderTurn(group, { argsChars = MAX_TOOL_ARGS_CHARS, resultChars = MAX_TOOL_RESULT_CHARS, nameOf = (message) => roleOf(message) ?? "message" } = {}) {
  const lines = [];
  for (const message of group) {
    const role = roleOf(message) ?? "message";
    const speaker = nameOf(message);
    if (!archivable(message)) continue;
    let text = textOf(message).trim();
    if (role === "user") text = ownText(text).trim();
    if (callsTools(message)) {
      for (const block of message.content.filter((item) => item?.type === "tool-call")) {
        let args = String(block.arguments ?? "").trim();
        if (args.length > argsChars) args = args.slice(0, argsChars) + TRUNCATION_MARKER;
        lines.push(args ? `${speaker} called ${block.name || "tool"}: ${args}` : `${speaker} called ${block.name || "tool"}`);
      }
      if (text) lines.push(`${speaker}: ${text}`);
      continue;
    }
    if (!text) continue;
    if (role === "tool") lines.push(`tool result: ${text.length > resultChars ? text.slice(0, resultChars) + TRUNCATION_MARKER : text}`);
    else lines.push(`${speaker}: ${text}`);
  }
  return lines.join("\n").trim();
}

/**
 * The name an archived turn group is shown under: `earlier turn (ROLES)`, each role once, in order.
 * @param {object[]} group
 * @returns {string}
 */
export function documentName(group) {
  const roles = [...new Set(group.filter(archivable).map((message) => roleOf(message) ?? "message"))];
  return `earlier turn (${roles.join(" + ")})`;
}

/**
 * Whether a message starts a turn group, as Unsloth Studio groups turns: a user, system, or developer message, or an
 * assistant message that calls tools.
 * @param {object} message
 * @returns {boolean}
 */
export function startsGroup(message) {
  const role = roleOf(message);
  return role === "user" || role === "system" || role === "developer" || callsTools(message);
}

/**
 * Merge the passages several queries found, anchors first, each query's share at most `ceil(limit / n)`, and the
 * last query the rest; then the kept passages oldest first (`recall` with `extra_queries`).
 * @template {{ id: number, rank?: number, score?: number, ordinal?: number | null, document?: number, index?: number }} H
 * @param {H[][]} found  for each query in order (the newest message's first), its passages best first
 * @param {number} limit
 * @returns {H[]}
 */
export function mergeRecalls(found, limit) {
  const share = Math.max(1, Math.ceil(limit / found.length));
  const merged = [];
  const seen = new Set();
  [...found].reverse().forEach((hits, index) => {
    const room = index === found.length - 1 ? limit - merged.length : share;
    if (room <= 0) return;
    for (const hit of hits.filter((item) => !seen.has(item.id)).slice(0, room)) {
      seen.add(hit.id);
      merged.push(hit);
    }
  });
  return chronological(merged.slice(0, limit));
}

/**
 * Passages oldest first: by turn, then by document, then by their place in it.
 * @template {{ ordinal?: number | null, document?: number, index?: number }} H
 * @param {H[]} hits
 * @returns {H[]}
 */
export function chronological(hits) {
  const key = (hit) => [hit.ordinal ?? Number.MAX_SAFE_INTEGER, hit.document ?? 0, hit.index ?? 0];
  return [...hits].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  });
}

/**
 * The transcript's file name for an agent (`path_for`): `transcript-NAME.md`, unsafe characters replaced.
 * @param {string} name
 * @returns {string}
 */
export function transcriptName(name) {
  return `transcript-${String(name).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120)}.md`;
}

/**
 * The transcript of a conversation: every message but prompts, as `## role` sections, thoughts, tool calls with their
 * raw arguments, and tool results (`compaction_transcript.write`).
 * @param {string} name  whose conversation
 * @param {object[]} messages  in order
 * @returns {string}
 */
export function transcriptText(name, messages) {
  const lines = [`# Chat transcript (${name})`, ""];
  for (const message of messages) {
    const role = roleOf(message) ?? "";
    if (SKIP_ROLES.has(role) || isDropMarker(message) || isSummary(message)) continue;
    const content = Array.isArray(message.content) ? message.content : [];
    const text = role === "user" ? ownText(textOf(message)).trim() : textOf(message).trim();
    const reasoning = content.filter((block) => block?.type === "reasoning").map((block) => block.text).join("\n").trim();
    if (reasoning) lines.push(`## ${role} (thinking)`, "", reasoning, "");
    if (role === "tool") {
      lines.push(`## tool result${message.toolCallId ? ` (${message.toolCallId})` : ""}`, "", text, "");
      continue;
    }
    if (text) lines.push(`## ${role}`, "", text, "");
    for (const block of content.filter((item) => item?.type === "tool-call")) lines.push(`## ${role} called ${block.name || "a tool"}`, "", String(block.arguments ?? ""), "");
  }
  return lines.join("\n");
}

/**
 * Whether a message opens a turn the user wrote (compaction-strategy's rule), for the newest-message search.
 * @param {object} message
 * @returns {boolean}
 */
export const opensTurn = (message) => isTurnStart(message);
