// Another agent's conversation as plain values: its whole context and its dialogue as text, whether a context fits
// the reader's window, the texts of handing a context over and resetting one, and the span of a conversation a
// handed context replaces. The plugin reads sessions and writes the replacement; nothing here touches a session.
// Ported from web/runtime/swarm-state.mjs and web/runtime/cordis/swarm-tools.mjs.

/** Tokens kept free when a loaded context must fit the reader's window. From web/runtime/cordis/swarm-tools.mjs `RESERVE`. */
export const RESERVE_TOKENS = 8192;

/** The source kind of every message this feature adds to a conversation. From web/runtime/cordis/swarm-tools.mjs `SOURCE`. */
export const SOURCE_KIND = "littlewhale-swarm";

/**
 * The instruction that asks the caller's model to compact a conversation into a summary, appended after the
 * conversation's text. From web/runtime/cordis/swarm-tools.mjs `SUMMARY_INSTRUCTION`.
 */
export const SUMMARY_INSTRUCTION = [
  "Condense the conversation above into a summary another agent can continue from. Keep these sections, in order,",
  "with terse bullets, and write (none) for an empty one: Request and intent; Work done and findings; Files and",
  "commands (exact paths, identifiers, values); Errors and fixes; What is left. Output only the summary.",
].join(" ");

/** What a reset agent reads in place of its conversation. From web/runtime/cordis/swarm-tools.mjs. */
export const RESET_TEXT = "Your conversation was reset. Continue from your instructions.";

/** Sent when an agent hands its context to itself. From web/runtime/cordis/swarm-tools.mjs. */
export const SELF_HANDOVER_TEXT = "You cannot hand your context to yourself.";

/** Sent when an agent resets its own context. From web/runtime/cordis/swarm-tools.mjs. */
export const SELF_RESET_TEXT = "You cannot reset your own context.";

/** Sent when the caller's model is not known, so nothing can be summarized. From web/runtime/cordis/swarm-tools.mjs. */
export const NO_MODEL_TEXT = "Your model is not known yet, so nothing can be summarized.";

/** Sent when the summary request wrote nothing. From web/runtime/cordis/swarm-tools.mjs. */
export const EMPTY_SUMMARY_TEXT = "The model wrote no summary.";

/** Sent when a context fits only after compacting the caller, and the caller cannot be compacted. From web/runtime/cordis/swarm-tools.mjs. */
export const CANNOT_COMPACT_TEXT = "The context does not fit in your window, and your conversation cannot be compacted here. Read the compacted context or the dialogue instead.";

/** What read_dialogue returns for an agent that has said nothing yet. From web/runtime/swarm-state.mjs. */
export const NO_DIALOGUE_TEXT = "This agent has no dialogue yet.";

/**
 * Sent when the summary request failed.
 * @param {string} message
 * @returns {string}
 */
export function summaryFailedText(message) {
  return `The summary failed: ${message}.`;
}

/**
 * A rough token count for a text, four characters a token. From web/runtime/swarm-state.mjs.
 * @param {string} text
 * @returns {number}
 */
export function roughTokens(text) {
  return Math.ceil(text.length / 4);
}

/** The text of content blocks: text as is, the rest named. From web/runtime/swarm-state.mjs. */
function blocksText(content) {
  return (content ?? [])
    .map((block) => {
      if (block.type === "text") return block.text;
      if (block.type === "reasoning") return `[thinking] ${block.text}`;
      if (block.type === "tool-call") return `[tool call ${block.name}] ${typeof block.arguments === "string" ? block.arguments : JSON.stringify(block.arguments ?? {})}`;
      if (block.type === "image") return "[image]";
      if (block.type === "file") return "[file]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

/** Whether a user-role message is something the agent's user (a person or another agent) said, not a harness notice. */
function isSaid(message) {
  const kind = message.source?.kind ?? "user";
  return message.source?.form !== "notice" && (kind === "user" || kind === "littlewhale-user" || kind === "littlewhale-agent" || kind === "agent-message");
}

/**
 * An agent's whole context as text: system prompt, messages, tool calls, and tool results. From
 * web/runtime/swarm-state.mjs.
 * @param {{ role: string, content?: object[], isError?: boolean }[]} messages
 * @returns {string}
 */
export function contextText(messages) {
  return messages
    .map((message) => {
      const body = blocksText(message.content);
      if (!body) return "";
      if (message.role === "tool") return `## Tool result${message.isError ? " (error)" : ""}\n${body}`;
      return `## ${message.role[0].toUpperCase()}${message.role.slice(1)}\n${body}`;
    })
    .filter(Boolean)
    .join("\n\n");
}

/**
 * An agent's dialogue as text: what it and its user wrote, tool calls named, reasoning and system prompt left out.
 * From web/runtime/swarm-state.mjs.
 * @param {{ role: string, content?: object[], source?: object }[]} messages
 * @returns {string}
 */
export function dialogueText(messages) {
  const lines = [];
  for (const message of messages) {
    if (message.role === "user" && isSaid(message)) {
      const text = (message.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
      if (text) lines.push(`User: ${text}`);
    } else if (message.role === "assistant") {
      for (const block of message.content ?? []) {
        if (block.type === "text" && block.text.trim()) lines.push(`Agent: ${block.text}`);
        if (block.type === "tool-call") lines.push(`Agent called ${block.name}`);
      }
    }
  }
  return lines.join("\n\n") || NO_DIALOGUE_TEXT;
}

/**
 * Whether an agent's conversation holds anything besides its system prompt.
 * @param {{ role: string }[]} messages
 * @returns {boolean}
 */
export function hasConversation(messages) {
  return messages.some((message) => message.role !== "system");
}

/**
 * What read_context does with a context of `size` tokens for a reader using `used` of a `window`: load it, compact
 * the reader first, or refuse. Without a known window, it loads. From web/runtime/cordis/swarm-tools.mjs.
 * @param {{ size: number, used: number, window: number | null }} input
 * @returns {"load" | "compact-first" | "too-large"}
 */
export function fitDecision({ size, used, window }) {
  if (!window) return "load";
  if (size + RESERVE_TOKENS > window) return "too-large";
  if (used + size + RESERVE_TOKENS > window) return "compact-first";
  return "load";
}

/**
 * Sent when a context would not fit the reader's window even with its conversation compacted. From
 * web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name
 * @param {number} size
 * @param {number} window
 * @returns {string}
 */
export function tooLargeText(name, size, window) {
  return `${name}'s context is about ${size} tokens and your window is ${window}, so it does not fit even with your conversation compacted. Read its compacted context or its dialogue instead.`;
}

/**
 * read_context's result. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name
 * @param {string} text
 * @returns {string}
 */
export function contextResultText(name, text) {
  return `${name}'s context:\n\n${text}`;
}

/**
 * read_compacted_context's result. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name
 * @param {string} summary
 * @returns {string}
 */
export function compactedResultText(name, summary) {
  return `${name}'s compacted context:\n\n${summary}`;
}

/**
 * read_compacted_context's result for an agent that has said nothing yet. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name
 * @returns {string}
 */
export function noConversationText(name) {
  return `${name} has no conversation yet.`;
}

/**
 * What the caller of write_context or write_compacted_context is told. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name  the receiving agent's
 * @param {"full" | "compacted"} kind
 * @param {boolean} running  whether the receiver is working now
 * @returns {string}
 */
export function handedText(name, kind, running) {
  const what = kind === "compacted" ? "compacted " : "";
  if (running) return `${name} continues from your ${what}context from its next step.`;
  return `${name} is not active. It will start from your ${what}context when it is next launched.`;
}

/**
 * What the caller of reset_context is told. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} name
 * @param {boolean} running
 * @returns {string}
 */
export function resetResultText(name, running) {
  if (running) return `${name} restarts from its original context at its next step.`;
  return `${name} is not active. It will start from its original context when it is next launched.`;
}

/**
 * What the receiver reads in place of its conversation. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} from  the name of the agent that handed it
 * @param {"full" | "compacted"} kind
 * @param {string} text  the handed context
 * @returns {string}
 */
export function receivedText(from, kind, text) {
  return `${from} handed you its ${kind === "compacted" ? "compacted " : ""}context in place of your conversation. Continue from it:\n\n${text}`;
}

/**
 * The span of a conversation a handed context replaces: every surface node after the system prompt, when the cut
 * before the first and after the last leave no tool call apart from its result. A span that would split a call
 * from its result is not replaced yet (`wait`): the agent's next step tries again.
 * @param {readonly number[]} nodes  the surface's node seqs, in order
 * @param {boolean} systemHead  whether the first node is the system prompt, which only a system message may replace
 * @param {{ before: (seq: number) => boolean, after: (seq: number) => boolean }} balanced  whether the cut before or after a node leaves every call with its result
 * @returns {{ kind: "empty" } | { kind: "wait" } | { kind: "replace", startSeq: number, endSeq: number, shadowedSeqs: number[] }}
 */
export function replacementSpan(nodes, systemHead, balanced) {
  const first = systemHead ? 1 : 0;
  if (nodes.length <= first) return { kind: "empty" };
  const startSeq = nodes[first];
  const endSeq = nodes.at(-1);
  if (!balanced.before(startSeq) || !balanced.after(endSeq)) return { kind: "wait" };
  return { kind: "replace", startSeq, endSeq, shadowedSeqs: nodes.slice(first) };
}
