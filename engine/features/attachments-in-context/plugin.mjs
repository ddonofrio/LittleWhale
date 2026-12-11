// The attachments-in-context feature's Cordis plugin, at the root. Before each step (`agent/pre-step`, prepended), it
// takes the user messages about to enter an agent's context: each file the host sent in its wrapper, and each text
// block of the user's longer than `pastedTextAsFileOverChars`, is saved in the environment's attachments folder and
// rendered as the agent's `attachmentDelivery` says (rules.mjs). With `cutOversizedAttachments`, a prompt over the
// budget has its older messages' attachments cut to the note naming their path (a durable replace, priced first,
// through compaction-strategy's transaction) and the newest message's attachment cut to the whole lines that fit.
// The messages are rewritten before they are logged, so every later request repeats them byte for byte. Each saved
// file is recorded as `plugin:littlewhale/attachments-in-context`, folded into a session projection; the
// `littlewhaleAttachments` service lists their names for the tool-guidance feature.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { isTurnStart } from "../compaction-strategy/surface.mjs";
import { rewriteNodes } from "../compaction-strategy/transaction.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { ATTACHMENTS_FOLDER, cutAttachment, FIT_MARGIN, keepChars, MAX_CHARS_PER_TOKEN, parseAttachment, pastedTextFileName, render, safeFileName } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-attachments-in-context";

/** The bridge (the environment's folder), the preset registry (an agent's options), the projections. */
export const inject = ["littlewhale", "agentPresets", "sessionProjections"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/attachments-in-context";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, pastedTextAsFileOverChars: number | null }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage, freezeMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const optionsOf = agentOptions(ctx, config.table);
  const environment = ctx.littlewhale.paths.environment;
  /** Per session: the files saved for it, oldest first. */
  const saved = await ctx.sessionProjections.register({
    key: "littlewhaleAttachmentFiles",
    stateVersion: 1,
    stateSchema: { parse: (value) => (Array.isArray(value) ? value.filter((item) => typeof item?.name === "string" && typeof item?.path === "string") : []) },
    init: () => [],
    apply: (state, event) => (event?.type === RECORD && event.data?.kind === "saved" ? [...state, { name: event.data.name, path: event.data.path }] : state),
  });
  const filesOf = (session) => {
    try {
      return saved.stateOf(session);
    } catch {
      return [];
    }
  };

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-attachments-in-context: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /**
   * Save a text in the attachments folder under a name of its own: the same name again when it holds the same text.
   * @returns {Promise<string>}  its path, relative to the environment
   */
  async function save(fileName, text) {
    const base = safeFileName(fileName);
    const extension = extname(base);
    const stem = extension ? base.slice(0, -extension.length) : base;
    await mkdir(join(environment, ATTACHMENTS_FOLDER), { recursive: true });
    for (let index = 1; ; index += 1) {
      const candidate = index === 1 ? base : `${stem} (${index})${extension}`;
      const path = `${ATTACHMENTS_FOLDER}/${candidate}`;
      const existing = await readFile(join(environment, path), "utf8").catch(() => null);
      if (existing === text) return path;
      if (existing === null) {
        await writeFile(join(environment, path), text);
        return path;
      }
    }
  }

  /** A user message about to enter, with its attachments and long pastes saved and rendered. */
  async function renderMessage(agent, message) {
    if (!isTurnStart(message) || !Array.isArray(message.content)) return message;
    const delivery = optionsOf(agent).attachmentDelivery;
    let changed = false;
    const content = [];
    for (const block of message.content) {
      if (block?.type !== "text") {
        content.push(block);
        continue;
      }
      const parts = parseAttachment(block.text);
      const pasted = !parts && config.pastedTextAsFileOverChars !== null && block.text.length > config.pastedTextAsFileOverChars;
      if ((!parts || parts.note) && !pasted) {
        content.push(block);
        continue;
      }
      const text = parts ? parts.body : block.text;
      const fileName = parts ? parts.name : pastedTextFileName(block.text);
      const path = await save(fileName, text);
      record(agent.session, { kind: "saved", name: fileName, path, bytes: Buffer.byteLength(text), pasted: Boolean(pasted || parts?.tag === "pasted_text") });
      content.push({ ...block, text: render({ name: fileName, path, text, pasted: Boolean(pasted || parts?.tag === "pasted_text") }, delivery) });
      changed = true;
    }
    return changed ? freezeMessage({ ...message, content }) : message;
  }

  /** The path an attachment of a session was saved at, by its name; the newest of that name. */
  const pathOf = (session, attachment) => filesOf(session).findLast((file) => file.name === attachment)?.path ?? `${ATTACHMENTS_FOLDER}/${safeFileName(attachment)}`;

  /** A message's text blocks with every attachment cut as `input` says. */
  const cutContent = (session, content, input) =>
    content.map((block) => {
      const parts = block?.type === "text" ? parseAttachment(block.text) : null;
      return parts ? { ...block, text: cutAttachment(block.text, { ...input, path: pathOf(session, parts.name) }) } : block;
    });
  const bodyChars = (content) => Math.max(0, ...content.map((block) => (block?.type === "text" ? (parseAttachment(block.text)?.body.length ?? 0) : 0)));

  /**
   * Over the budget, cut the attachments of an agent's older messages to their path and the newest message's to the
   * whole lines that fit. `entering` is rewritten in place; older messages are replaced on the surface.
   */
  async function fit(agent, entering, signal) {
    const budget = ctx.get("littlewhaleTokenBudget");
    if (!budget) return;
    const limits = await budget.limits(agent, undefined, signal);
    if (limits.budget === null || budget.measure(agent, { entering }).measured <= limits.budget) return;
    const nodes = budget.log.nodes(agent.session) ?? [];
    const system = nodes[0]?.message?.role === "system" ? [nodes[0].message] : [];
    const session = agent.session;
    // Older messages first, oldest first, while the prompt is over the budget.
    const rewrites = [];
    for (const node of nodes) {
      if (!isTurnStart(node.message) || node.event?.type !== "user/message" || !bodyChars(node.message.content)) continue;
      if (budget.measure(agent, { entering }).measured - rewrites.reduce((sum, item) => sum + item.saved, 0) <= limits.budget) break;
      const content = cutContent(session, node.message.content, { keepChars: 0, excerpt: false });
      rewrites.push({ item: node, content, saved: budget.price(agent, [node.message]) - budget.price(agent, [{ ...node.message, content }]) });
    }
    if (rewrites.length) {
      rewriteNodes({ createUserMessage }, session, rewrites);
      for (const rewrite of rewrites) record(session, { kind: "cut", seq: rewrite.item.seq, pathOnly: true });
    }
    // The newest message: its whole lines that fit, with the message alone (and the system prompt) under the target.
    const newest = entering.findLastIndex((message) => isTurnStart(message) && bodyChars(message.content));
    if (newest < 0) return;
    const message = entering[newest];
    const target = Math.floor(limits.budget * (1 - FIT_MARGIN));
    const priceWith = (keep, limit) => budget.price(agent, [...system, { ...message, content: cutContent(session, message.content, { keepChars: keep, excerpt: true }) }]) <= limit;
    const longest = bodyChars(message.content);
    if ((longest <= limits.budget * MAX_CHARS_PER_TOKEN && priceWith(longest, limits.budget)) || !priceWith(0, limits.budget)) return;
    const keep = keepChars(longest, target, (chars) => priceWith(chars, target));
    entering[newest] = freezeMessage({ ...message, content: cutContent(session, message.content, { keepChars: keep, excerpt: true }) });
    record(session, { kind: "cut", newest: true, keepChars: keep });
  }

  ctx.on(
    "agent/pre-step",
    async (payload, next) => {
      const { agent, messages, signal } = payload;
      const rendered = [];
      for (const message of messages) rendered.push(await renderMessage(agent, message));
      if (optionsOf(agent).cutOversizedAttachments) await fit(agent, rendered, signal);
      const changed = rendered.some((message, index) => message !== messages[index]);
      // The rewritten messages take the place of the claimed ones, so the features after this one see them too.
      let replaced = false;
      if (changed) {
        try {
          messages.splice(0, messages.length, ...rendered);
          replaced = true;
        } catch {
          replaced = false;
        }
      }
      const decision = await next();
      if (!changed || replaced || decision?.kind !== "enter") return decision;
      const swap = new Map(messages.map((message, index) => [message, rendered[index]]));
      return { ...decision, messages: decision.messages.map((message) => swap.get(message) ?? message) };
    },
    { prepend: true },
  );

  ctx.provide("littlewhaleAttachments", {
    /** The names of the files given to a session, newest first. */
    names: (session) => [...new Set(filesOf(session).map((file) => file.name).reverse())],
    /** The files given to a session, oldest first: `{ name, path }`, the path relative to the environment. */
    files: filesOf,
  });
}
