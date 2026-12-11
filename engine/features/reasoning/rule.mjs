// The reasoning rules, as plain functions: whether a request thinks when the agent sets no effort, the window thinking budget, and the split of a thought written inline in
// the answer's text. plugin.mjs and transforms.mjs apply them.
//
// Ported from Unsloth Studio, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8, AGPL-3.0:
// studio/backend/core/inference/llama_cpp.py (the load-time thinking default of Qwen3.5 and Qwen3.6,
// `_text_outside_think`), core/inference/chat_template_helpers.py (`prompt_opens_reasoning_channel`: a thought the
// template opened streams as reasoning from the first character), and cut_thought.py (`window_budget`).

/** The Qwen families whose small models think poorly, and the size at or below which thinking is off by default. */
export const SMALL_THINKING_FAMILIES = ["qwen3.5", "qwen3.6"];
export const SMALL_THINKING_MAX_BILLIONS = 9;

/** A size token in a model id: `9B`, `0.8b`, `600M` (Unsloth Studio's pattern). */
const SIZE = /(?:^|[-_.])(\d+\.?\d*)\s*([bm])(?:$|[-_.])/i;

/**
 * A model's total size in billions of parameters, from its id: the first size token found scanning the path's
 * segments right to left (so `Qwen3.6-35B-A3B` is 35).
 * @param {string} modelId
 * @returns {number | null}
 */
export function sizeInBillions(modelId) {
  const segments = String(modelId).split("/").reverse();
  for (const segment of segments) {
    const match = SIZE.exec(segment);
    if (match) return Number(match[1]) / (match[2].toLowerCase() === "m" ? 1000 : 1);
  }
  return null;
}

/**
 * Whether a request thinks when the agent model sets no effort, under `thinkingDefault`: null leaves it to the
 * provider.
 * @param {"provider" | "on" | "off" | "unsloth-families"} thinkingDefault
 * @param {string} modelId
 * @returns {boolean | null}
 */
export function defaultThinking(thinkingDefault, modelId) {
  if (thinkingDefault === "on") return true;
  if (thinkingDefault === "off") return false;
  if (thinkingDefault !== "unsloth-families") return null;
  const id = String(modelId).toLowerCase();
  if (!SMALL_THINKING_FAMILIES.some((family) => id.includes(family))) return null;
  const size = sizeInBillions(id);
  return !(size !== null && size <= SMALL_THINKING_MAX_BILLIONS);
}

/**
 * Whether a request thinks: its effort when the agent model sets one, else the default.
 * @param {{ effort?: string | null, modelId: string, thinkingDefault: string }} input
 * @returns {boolean | null}
 */
export function thinkingFor({ effort, modelId, thinkingDefault }) {
  if (effort !== undefined && effort !== null) return !(effort === "off" || effort === "none");
  return defaultThinking(thinkingDefault, modelId);
}

/**
 * The window thinking budget: the room the prompt leaves, minus what the answer keeps, which is a quarter of the
 * room or, when larger, half of it up to 1024 tokens. The room is at most the request's output cap, since the
 * thought and the answer share it (Unsloth Studio keeps its own budget then instead; DeepSeek Harness always caps
 * the output at the room it computes, so that rule would never apply). Null when the window or prompt is unknown
 * or the prompt fills the window.
 * @param {{ contextWindow: number | null, promptTokens: number | null, maxTokens?: number | null }} input
 * @returns {number | null}
 */
export function windowBudget({ contextWindow, promptTokens, maxTokens = null }) {
  if (!contextWindow || promptTokens === null || promptTokens === undefined) return null;
  let room = contextWindow - promptTokens;
  if (room <= 0) return null;
  if (maxTokens !== null && maxTokens > 0) room = Math.min(room, maxTokens);
  const budget = room - Math.max(Math.floor(room / 4), Math.min(Math.floor(room / 2), 1024));
  return budget > 0 ? budget : null;
}

/** Characters per token of the prompt estimate, when no tokenizer is at hand (a dense estimate for code and prose). */
export const CHARS_PER_TOKEN = 4;

/**
 * An estimate of a Chat Completions request's prompt tokens.
 * @param {{ messages?: unknown[], tools?: unknown[] }} body
 * @returns {number}
 */
export function estimatePromptTokens(body) {
  return Math.ceil(JSON.stringify([body.messages ?? [], body.tools ?? []]).length / CHARS_PER_TOKEN);
}

/** The tags that open a thought written inline, and the tag that closes each. */
export const THINK_TAGS = [
  { open: "<thinking>", close: "</thinking>" },
  { open: "<think>", close: "</think>" },
  { open: "[THINK]", close: "[/THINK]" },
];
const CLOSERS = THINK_TAGS.map((tag) => tag.close);

/** The length of the longest end of `text` that is the start of one of `tags`, but not a whole tag. */
function partialTail(text, tags) {
  let keep = 0;
  for (const tag of tags) {
    for (let length = Math.min(tag.length - 1, text.length); length > keep; length--) {
      if (text.endsWith(tag.slice(0, length))) {
        keep = length;
        break;
      }
    }
  }
  return keep;
}

/** The first of `tags` in `text`, as [index, tag], or null. */
function firstTag(text, tags) {
  let best = null;
  for (const tag of tags) {
    const index = text.indexOf(tag);
    if (index >= 0 && (!best || index < best[0])) best = [index, tag];
  }
  return best;
}

/**
 * A splitter of one answer's text into a leading thought and the answer, which never holds back more than could
 * still become a tag. Only a leading block is a thought: an opener at the start (after white space) begins it and
 * its closer ends it; text that does not start with an opener is the answer, as it comes. When the template opened
 * the thought (`opened`), the text is reasoning from its first character until a closer. A thought never closed is
 * all reasoning.
 * @param {{ opened?: boolean }} [options]
 * @returns {{ feed(text: string): { reasoning: string, content: string }, end(): { reasoning: string, content: string }, split(): boolean }}
 */
export function createThinkSplitter({ opened = false } = {}) {
  let state = opened ? "think" : "lead";
  let closers = opened ? CLOSERS : [];
  let buffer = "";
  let found = opened;
  const out = (reasoning = "", content = "") => ({ reasoning, content });

  function step() {
    if (state === "lead") {
      const trimmed = buffer.trimStart();
      if (!trimmed) return out();
      const tag = THINK_TAGS.find((item) => trimmed.startsWith(item.open));
      if (tag) {
        state = "think";
        closers = [tag.close];
        found = true;
        buffer = trimmed.slice(tag.open.length);
        return step();
      }
      if (THINK_TAGS.some((item) => item.open.startsWith(trimmed))) return out();
      state = "text";
    }
    if (state === "think") {
      const hit = firstTag(buffer, closers);
      if (hit) {
        const reasoning = buffer.slice(0, hit[0]);
        const content = buffer.slice(hit[0] + hit[1].length).replace(/^\s+/, "");
        state = content ? "text" : "after";
        buffer = "";
        return out(reasoning, content);
      }
      const keep = partialTail(buffer, closers);
      const reasoning = buffer.slice(0, buffer.length - keep);
      buffer = buffer.slice(buffer.length - keep);
      return out(reasoning);
    }
    if (state === "after") {
      // The white space between a closer and the answer is not the answer.
      buffer = buffer.replace(/^\s+/, "");
      if (!buffer) return out();
      state = "text";
    }
    const content = buffer;
    buffer = "";
    return out("", content);
  }

  return {
    feed(text) {
      buffer += text;
      return step();
    },
    end() {
      const rest = buffer;
      buffer = "";
      if (state === "think") return out(rest);
      if (state === "after") return out();
      return out("", rest);
    },
    split: () => found,
  };
}

/**
 * Split a whole answer's text.
 * @param {string} text
 * @param {{ opened?: boolean }} [options]
 * @returns {{ reasoning: string, content: string, split: boolean }}
 */
export function splitThink(text, options = {}) {
  const splitter = createThinkSplitter(options);
  const first = splitter.feed(text);
  const last = splitter.end();
  return { reasoning: first.reasoning + last.reasoning, content: first.content + last.content, split: splitter.split() };
}
