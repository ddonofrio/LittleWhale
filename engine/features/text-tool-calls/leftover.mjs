// Leftover closing markup of a tool call: a model that closes a call twice leaves the second close in its answer's
// text (`</function>\n</tool_call>`), and the server that read the call passes it on as text. In an answer that
// carries a call, a text that is nothing but such markup says nothing: it is dropped, so that the user does not see
// it and the model does not read it again at every later step. This module says which texts are that and holds a
// streamed one back until it is known; transforms.mjs drops it. It never cuts a text: a word beside the markup, or
// an answer without a call, keeps all of it.

/** The closing tags of the dialects parse.mjs reads. */
export const CLOSINGS = [
  // Hermes, Qwen, and GLM
  "</tool_call>", "</function>", "</parameter>", "</param>", "</arg_key>", "</arg_value>",
  // Gemma 4, Mistral
  "<tool_call|>", "[/TOOL_CALLS]",
  // DeepSeek
  "<｜tool▁call▁end｜>", "<｜tool▁calls▁end｜>",
  // Kimi K2 and LFM2
  "<|tool_call_end|>", "<|tool_calls_section_end|>",
  // MiniMax
  "</invoke>", "</minimax:tool_call>",
];

const ANY = CLOSINGS.map((tag) => tag.replace(/[|[\]\\/]/g, "\\$&")).join("|");
const WHOLE = new RegExp(`^\\s*(?:(?:${ANY})\\s*)+$`);
const START = new RegExp(`^\\s*(?:(?:${ANY})\\s*)*`);

/**
 * Whether a whole text is nothing but closing tags of a tool call, one at least, and whitespace.
 * @param {string} text
 * @returns {boolean}
 */
export const isLeftover = (text) => WHOLE.test(text);

/** Whether a text can still become one: closing tags and whitespace, then nothing or the start of another tag. */
function mayBeLeftover(text) {
  const rest = text.replace(START, "");
  return CLOSINGS.some((tag) => tag.startsWith(rest));
}

/**
 * Sent to the user when an answer's leftover markup was dropped; it quotes it, on one line.
 * @param {string} text
 * @returns {string}
 */
export function leftoverNote(text) {
  return `The model called a tool and left closing markup of a call as its answer's text, which was dropped: ${text.trim().replace(/\s+/g, " ")}`;
}

/**
 * Holds back the start of a streamed answer's text while the whole text may be leftover markup.
 * @returns {{ take(piece: string): string, release(): string, finish(): string }}
 *   `take` takes the next piece and returns what is not held; `release`, for the moment a call arrives, lets out what
 *   is not leftover markup as it stands; `finish` returns what is still held at the end of the answer
 */
export function createLeftoverHold() {
  let held = "";
  let open = true;
  const letOut = () => {
    const out = held;
    held = "";
    return out;
  };
  return {
    take(piece) {
      if (!open) return piece;
      held += piece;
      if (mayBeLeftover(held)) return "";
      open = false;
      return letOut();
    },
    release() {
      if (isLeftover(held)) return "";
      // Whitespace before a call leaves the answer's text still to come; the start of a tag is text already.
      if (held.trim()) open = false;
      return letOut();
    },
    finish: letOut,
  };
}
