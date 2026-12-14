// The output-sanitizer feature's stream stage: it takes the runtime's stream chunks of one answer and gives them back
// with the agent's rules applied. A block some rule may clean (a text block under text rules, a tool call under call
// rules) is held until it is whole, then sent as one delta and its block-end, cleaned; what comes after a held block
// waits behind it, so the order of blocks is kept, and every other block streams as it comes. When a rule changed
// something, the finish loses its replay metadata, which would describe the answer as the model wrote it. Plain state,
// no I/O: plugin.mjs feeds it and records the applications.
import { sanitizeCall, sanitizeText } from "./rules.mjs";

/** The block type a chunk belongs to, or null for a chunk of no block. */
function blockTypeOf(chunk) {
  if (chunk.type === "block-start") return chunk.blockType;
  if (chunk.type === "text-delta") return "text";
  if (chunk.type === "tool-call-delta") return "tool-call";
  if (chunk.type === "block-end") return chunk.block?.type ?? null;
  return null;
}

/**
 * A stage that cleans one answer's chunks.
 * @param {import("./rules.mjs").UsableRule[]} rules
 * @param {(application: import("./rules.mjs").Application) => void} applied  called once per application
 * @returns {{ push: (chunk: object) => object[], end: () => object[] }}  `push` gives the chunks to send now; `end`,
 *   called when the stream ends, the chunks still held
 */
export function sanitizingStage(rules, applied) {
  const holds = {
    text: rules.some((rule) => rule.where === "text"),
    "tool-call": rules.some((rule) => rule.where !== "text"),
  };
  /** Held blocks by index: what was written, whether it is closed, and what the rules made of it. */
  const blocks = new Map();
  /** What waits to be sent, in order: a chunk, a held block's one delta (`slot`), or its block-end (`end`). */
  let queue = [];
  let changed = false;

  const close = (index, block) => {
    const held = blocks.get(index);
    if (held.closed) return;
    held.closed = true;
    held.block = block ?? null;
    let applications;
    if (held.type === "text") {
      ({ text: held.text, applications } = sanitizeText(block?.text ?? held.text, rules));
    } else {
      const call = { id: block?.id ?? held.id, name: block?.name ?? held.name, arguments: block?.arguments ?? held.arguments };
      const out = sanitizeCall(call, rules);
      Object.assign(held, out.call);
      applications = out.applications;
    }
    for (const application of applications) applied(application);
    if (applications.length) changed = true;
  };

  const open = () => [...blocks.values()].some((held) => !held.closed);

  const flush = () => {
    const out = queue.map((item) => {
      if (item.chunk) return item.chunk;
      const held = blocks.get(item.index);
      if (item.slot) {
        return held.type === "text"
          ? { type: "text-delta", index: item.index, text: held.text }
          : { type: "tool-call-delta", index: item.index, id: held.id, name: held.name, argumentsDelta: held.arguments };
      }
      const block = held.type === "text" ? { ...held.block, text: held.text } : { ...held.block, id: held.id, name: held.name, arguments: held.arguments };
      return { type: "block-end", index: item.index, block };
    });
    queue = [];
    return out;
  };

  return {
    push(chunk) {
      if (chunk?.type === "finish") {
        for (const index of blocks.keys()) close(index);
        const { replayState: _replay, ...rest } = chunk;
        return [...flush(), changed ? rest : chunk];
      }
      const type = chunk ? blockTypeOf(chunk) : null;
      const index = chunk?.index;
      if (type && holds[type] && Number.isInteger(index) && !blocks.get(index)?.closed) {
        if (!blocks.has(index)) blocks.set(index, { type, text: "", id: undefined, name: "", arguments: "", closed: false, slotted: false, block: null });
        const held = blocks.get(index);
        if (chunk.type === "block-start") queue.push({ chunk });
        else if (chunk.type === "block-end") {
          close(index, chunk.block);
          queue.push({ index, end: true });
        } else {
          if (!held.slotted) {
            held.slotted = true;
            queue.push({ index, slot: true });
          }
          if (chunk.type === "text-delta") held.text += chunk.text ?? "";
          else {
            held.id = chunk.id;
            if (chunk.name) held.name = chunk.name;
            held.arguments += chunk.argumentsDelta ?? "";
          }
        }
      } else if (queue.length) queue.push({ chunk });
      else return [chunk];
      return open() ? [] : flush();
    },
    end() {
      for (const index of blocks.keys()) close(index);
      return flush();
    },
  };
}
