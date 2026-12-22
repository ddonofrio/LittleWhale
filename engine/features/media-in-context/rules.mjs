// The media-in-context feature's rules: where the images a tool returned go in a request, how many images stay in an
// agent's context, which ones a compaction strips, and what a model that cannot see reads instead. Pure functions
// over values: surface "items" (`{ seq, event, message }`) and OpenAI Chat Completions bodies.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/mcp_images.py: the caption
// `IMAGE_TURN_TEXT` and its "(shown of total)" count (`_turn_text`), four images a result (`MAX_MODEL_IMAGES`), the
// stepped drop that keeps the prompt append-only between drops (`stepped_keep`, `IMAGE_TRIM_STEP` 4, here also half
// the cap when that is more), and merging into
// a following user turn (`_merge_into_trailing_user_turn`). Selecting the oldest images is DeepSeek Harness's
// `offloadOldestImages` (MIT), packages/compaction/compaction-image-offload/src/image-offload.ts. The caption pi-ai
// writes for Chat Completions is read from its openai-completions adapter.
import { isTurnStart, roleOf } from "../compaction-strategy/surface.mjs";

/** The placements of `toolImagesPlacement`. */
export const PLACEMENTS = ["inToolResult", "userTurnIfUnsupported", "userTurn"];

/** What a model that cannot see does with an image: `imagesForTextOnlyModels`. */
export const TEXT_ONLY = ["refuse", "placeholder"];

/** The caption Unsloth Studio puts before the images a tool returned. */
export const IMAGE_TURN_TEXT = "Images returned by the tool call above:";

/** The caption pi-ai's Chat Completions adapter puts on the user message it moves a tool's images to. */
export const ADAPTER_CAPTION = "Attached image(s) from tool result:";

/** The text pi-ai sends for a tool result that held only images. */
export const ADAPTER_IMAGE_ONLY = "(see attached image)";

/** What a tool result that held only images reads under `userTurn`. */
export const IMAGE_RETURNED = "[image returned]";

/** The most images of one tool result moved to a user turn (Unsloth Studio's `MAX_MODEL_IMAGES`). */
export const MAX_IMAGES_PER_RESULT = 4;

/** Past the cap, at least this many of the oldest images go at once, so the prompt stays the same between drops. */
export const IMAGE_TRIM_STEP = 4;

/**
 * How many of the oldest images go at once past a cap: half of it, and no fewer than Unsloth Studio's four, or all of
 * a smaller cap. Each drop changes the prompt from its oldest image on, so the provider reads the rest again; the more
 * go at once, the more images enter before the next drop. LittleWhale's own above a cap of eight, where half is more
 * than four, and below one of four, where Studio's rule drops one at every new image.
 * @param {number} limit
 * @returns {number}
 */
export function trimStep(limit) {
  return Math.max(Math.min(IMAGE_TRIM_STEP, limit), Math.ceil(limit / 2));
}

/** The text DeepSeek Harness sends for an image a text-only model cannot take (packages/llm/llm/src/content.ts). */
export const DSH_TEXT_ONLY = /\[image omitted because this model accepts text only; attachment sha256:([0-9a-f]{8})\]/g;

/**
 * The text a model that cannot see reads in place of an image.
 * @param {string} name
 * @returns {string}
 */
export const textOnlyPlaceholder = (name) => `[image ${name}: this model cannot see images]`;

/**
 * The error a turn ends with when a model that cannot see is given an image under `refuse`.
 * @param {string} model
 * @returns {string}
 */
export const textOnlyRefusal = (model) => `The model ${model} cannot see images, and this message has one. Send it to a model that takes images, or set imagesForTextOnlyModels to placeholder.`;

/**
 * How many of the newest images to keep, a function of the count alone, so every request between two drops agrees.
 * @param {number} count
 * @param {number} limit
 * @param {number} [step]
 * @returns {number}
 */
export function steppedKeep(count, limit, step = trimStep(limit)) {
  if (limit <= 0) return 0;
  if (count <= limit) return count;
  return Math.max(0, count - Math.ceil((count - limit) / step) * step);
}

/** Whether a node can hold input images: a user message or a tool result. */
const holdsInput = (item) => item.event && (item.event.type === "user/message" || item.event.type === "tool/result") && item.message;

/**
 * The images of the items not yet offloaded, oldest first: `{ seq, index }`, `index` counting every image of its
 * message, offloaded ones included, as the `image/offload` event does.
 * @param {{ seq: number, event: object | null, message: object | null }[]} items
 * @returns {{ seq: number, index: number }[]}
 */
export function retainedImages(items) {
  const images = [];
  for (const item of items) {
    if (!holdsInput(item)) continue;
    let index = 0;
    for (const block of item.message.content ?? []) {
      if (block?.type !== "image") continue;
      if (block.offloaded !== true) images.push({ seq: item.seq, index });
      index += 1;
    }
  }
  return images;
}

/**
 * The `image/offload` targets for some images: `[{ seq, imageIndexes }]`.
 * @param {{ seq: number, index: number }[]} images
 * @returns {{ seq: number, imageIndexes: number[] }[]}
 */
export function offloadTargets(images) {
  const bySeq = new Map();
  for (const image of images) {
    if (!bySeq.has(image.seq)) bySeq.set(image.seq, []);
    bySeq.get(image.seq).push(image.index);
  }
  return [...bySeq].map(([seq, imageIndexes]) => ({ seq, imageIndexes }));
}

/**
 * The oldest images to offload so that at most `limit` stay, counting the images about to enter, in steps.
 * @param {{ seq: number, event: object | null, message: object | null }[]} items
 * @param {{ limit: number, entering?: number }} input
 * @returns {{ seq: number, index: number }[]}
 */
export function imagesOverCap(items, { limit, entering = 0 }) {
  const retained = retainedImages(items);
  const count = retained.length + entering;
  const excess = count - steppedKeep(count, limit);
  return excess > 0 ? retained.slice(0, excess) : [];
}

/**
 * The images older than the newest user turn: what a compaction strips. When a new turn's message is about to enter
 * (`newestEntering`), every image on the surface is older.
 * @param {{ seq: number, event: object | null, message: object | null }[]} items
 * @param {{ newestEntering?: boolean, startsTurn?: (message: object) => boolean }} [input]  `startsTurn`: turnStartOf the agent
 * @returns {{ seq: number, index: number }[]}
 */
export function imagesBeforeNewestTurn(items, { newestEntering = false, startsTurn = isTurnStart } = {}) {
  if (newestEntering) return retainedImages(items);
  const newest = items.findLastIndex((item) => startsTurn(item.message));
  return newest <= 0 ? [] : retainedImages(items.slice(0, newest));
}

/**
 * The images each tool result of the items holds and sends, by call id, in order.
 * @param {{ message: object | null }[]} items
 * @returns {Record<string, number>}
 */
export function toolImageCounts(items) {
  const counts = {};
  for (const item of items) {
    if (roleOf(item.message) !== "tool") continue;
    const count = (item.message.content ?? []).filter((block) => block?.type === "image" && block.offloaded !== true).length;
    if (count) counts[String(item.message.toolCallId)] = count;
  }
  return counts;
}

/** The note on the images of a result, with the count when fewer are shown than it returned. */
const caption = (shown, total) => (total > shown ? `${IMAGE_TURN_TEXT} (${shown} of ${total})` : IMAGE_TURN_TEXT);

/** A user message's content as a list of parts. */
const partsOf = (content) => (typeof content === "string" ? (content ? [{ type: "text", text: content }] : []) : [...(content ?? [])]);

/**
 * A Chat Completions body with the images a tool returned where `mode` puts them. The adapter sends a run of tool
 * results, then one user message with the caption and their images, in order; `counts` says how many each result
 * returned, by call id.
 * - `inToolResult`: each result's images go into its own tool message, and the user message goes.
 * - `userTurn`: the user message carries Unsloth Studio's caption, at most four images a result, and is merged into a
 *   user message right after it; a result that held only images reads `[image returned]`.
 * - `userTurnIfUnsupported`: Chat Completions cannot carry images in a tool message, so the adapter's own form stays.
 * @param {object} body
 * @param {{ mode: string, counts: Record<string, number> }} field
 * @returns {object}
 */
export function placeToolImages(body, { mode, counts }) {
  if (mode === "userTurnIfUnsupported") return body;
  const messages = [...(body.messages ?? [])];
  let changed = false;
  for (let at = 0; at < messages.length; at += 1) {
    const message = messages[at];
    const parts = message?.role === "user" && Array.isArray(message.content) ? message.content : null;
    if (!parts || parts[0]?.type !== "text" || parts[0].text !== ADAPTER_CAPTION) continue;
    let first = at;
    while (first > 0 && messages[first - 1]?.role === "tool") first -= 1;
    if (first === at) continue;
    const images = parts.slice(1).filter((part) => part?.type === "image_url");
    // Each result's images, in order, as the adapter took them.
    const groups = [];
    let taken = 0;
    for (let index = first; index < at; index += 1) {
      const count = counts[messages[index].tool_call_id] ?? 0;
      groups.push({ index, images: images.slice(taken, taken + count) });
      taken += count;
    }
    if (taken < images.length) groups.at(-1).images.push(...images.slice(taken));
    changed = true;
    if (mode === "inToolResult") {
      for (const group of groups) {
        if (!group.images.length) continue;
        const tool = messages[group.index];
        const text = tool.content === ADAPTER_IMAGE_ONLY ? "" : tool.content;
        messages[group.index] = { ...tool, content: [...(text ? [{ type: "text", text }] : []), ...group.images] };
      }
      messages.splice(at, 1);
      at -= 1;
      continue;
    }
    // userTurn
    const kept = [];
    let total = 0;
    for (const group of groups) {
      total += group.images.length;
      kept.push(...group.images.slice(0, MAX_IMAGES_PER_RESULT));
      if (group.images.length && messages[group.index].content === ADAPTER_IMAGE_ONLY) messages[group.index] = { ...messages[group.index], content: IMAGE_RETURNED };
    }
    const turn = [{ type: "text", text: caption(kept.length, total) }, ...kept];
    const next = messages[at + 1];
    if (next?.role === "user") {
      messages.splice(at, 2, { ...next, content: [...turn, ...partsOf(next.content)] });
    } else {
      messages[at] = { ...message, content: turn };
    }
  }
  return changed ? { ...body, messages } : body;
}

/**
 * A Chat Completions body whose text-only placeholders name their images, from `names` by the first eight hex digits
 * of the image's digest.
 * @param {object} body
 * @param {Record<string, string>} names
 * @returns {object}
 */
export function nameTextOnlyImages(body, names) {
  let changed = false;
  const rename = (text) =>
    text.replace(DSH_TEXT_ONLY, (_, digest) => {
      changed = true;
      return textOnlyPlaceholder(names[digest] ?? `sha256:${digest}`);
    });
  const messages = (body.messages ?? []).map((message) => {
    if (typeof message?.content === "string") return { ...message, content: rename(message.content) };
    if (!Array.isArray(message?.content)) return message;
    return { ...message, content: message.content.map((part) => (part?.type === "text" && typeof part.text === "string" ? { ...part, text: rename(part.text) } : part)) };
  });
  return changed ? { ...body, messages } : body;
}

/**
 * The names of the images of the items, by the first eight hex digits of their digest.
 * @param {{ message: object | null }[]} items
 * @returns {Record<string, string>}
 */
export function imageNames(items) {
  const names = {};
  for (const item of items) {
    for (const block of item.message?.content ?? []) {
      if (block?.type !== "image") continue;
      const id = String(block.attachment?.attachmentId ?? "");
      const digest = id.startsWith("sha256:") ? id.slice(7, 15) : "";
      if (digest && block.attachment?.name) names[digest] = block.attachment.name;
    }
  }
  return names;
}
