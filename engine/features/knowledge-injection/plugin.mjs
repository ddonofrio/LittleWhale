// The knowledge-injection feature's Cordis plugin, at the root. Before the first step of a turn whose user message is
// entering, it decides what the agent is given (rules.mjs): the documents attached to the session whole, when they
// fit; else, when injection is on for the agent's model, the passages of the folder whose similarity to the message
// reaches the floor, or, with attachments and none reaching it, the attachments' best passages. Shown inline, the
// passages are written before the user's text in the message as it is logged. Shown as a tool exchange, the
// exchange is recorded (`plugin:littlewhale/knowledge-injection`), kept in the node's folder for the gateway, and
// named in a request field on every request of the agent, so the gateway (transforms.mjs) puts it after its message
// while that message is in the request; the token budget prices it. It searches with the knowledge index.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { estimateTokens } from "../../tools/knowledge/chunking.mjs";
import { FILES_SCOPE } from "../../tools/knowledge/service.mjs";
import { renderFileChunks } from "../../tools/knowledge/texts.mjs";
import { isTurnStart } from "../compaction-strategy/surface.mjs";
import { ATTACHMENTS_FOLDER } from "../attachments-in-context/rules.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import {
  CALL_PREFIX, EXCHANGES_FOLDER, exchangeMessages, FIELD, inlineBlock, INJECT_TOP_K, injectsFor, MIN_DENSE_SCORE, queryText, styleOf, trimToFit, WHOLE_DOCUMENT_HEADROOM,
  wholeDocumentBudget,
} from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-knowledge-injection";

/** The bridge, the knowledge index, the preset registry, the agents, and the session projections. */
export const inject = ["littlewhale", "littlewhaleKnowledge", "agentPresets", "agents", "sessionProjections"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/knowledge-injection";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, hasTool: Record<string, boolean>, node: string }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const knowledge = ctx.littlewhaleKnowledge;
  const optionsOf = agentOptions(ctx, config.table);
  const folder = join(config.node, EXCHANGES_FOLDER);
  const warn = (message) => process.stderr.write(`littlewhale-knowledge-injection: ${message}\n`);

  /** Keep an exchange where the gateway reads it. */
  const keep = (exchange) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${exchange.callId}.json`), JSON.stringify({ anchor: exchange.anchor, query: exchange.query, content: exchange.content }));
  };

  /** Each session's injected exchanges, from its records, so a session a restarted node continues keeps them. */
  const exchanges = await ctx.sessionProjections.register({
    key: "littlewhaleKnowledgeInjection",
    stateVersion: 1,
    stateSchema: { parse: (value) => (Array.isArray(value) ? value : []) },
    init: () => [],
    apply: (state, event) => (event?.type === RECORD && event.data?.kind === "exchange" ? [...state, { callId: event.data.callId, anchor: event.data.anchor, query: event.data.query, content: event.data.content }] : state),
  });
  const exchangesOf = (session) => {
    try {
      return exchanges.stateOf(session);
    } catch {
      return [];
    }
  };

  /** The room left in an agent's context, or null without the token budget. */
  async function roomOf(agent, entering) {
    const budget = ctx.get("littlewhaleTokenBudget");
    if (!budget) return null;
    try {
      const limits = await budget.limits(agent);
      const total = limits.budget ?? limits.window;
      return total ? total - budget.measure(agent, { entering }).measured : null;
    } catch {
      return null;
    }
  }

  /** The documents attached to a session, oldest first, with their text. */
  function attachments(session) {
    const files = ctx.get("littlewhaleAttachments")?.files(session) ?? [];
    const out = [];
    for (const file of files) {
      try {
        out.push({ path: file.path, text: readFileSync(join(knowledge.folder, file.path), "utf8") });
      } catch {
        // A file removed since it was attached is left out.
      }
    }
    return out;
  }

  const render = (hits) => renderFileChunks(hits.map((hit) => ({ text: hit.text, source: hit.path ?? hit.name, startLine: hit.startLine, endLine: hit.endLine })));

  /**
   * What an agent is given for a message: `{ passages, text, whole }`, or `{ skipped }` saying why nothing.
   * @param {object} agent
   * @param {string} query
   * @param {object[]} entering
   * @param {AbortSignal} signal
   */
  async function retrieve(agent, query, entering, signal) {
    const own = optionsOf(agent);
    const room = await roomOf(agent, entering);
    const documents = attachments(agent.session);
    if (documents.length && own.wholeDocumentMaxTokens > 0) {
      const total = documents.reduce((sum, document) => sum + estimateTokens(document.text), 0);
      if (total <= wholeDocumentBudget(own.wholeDocumentMaxTokens, room)) {
        return { passages: documents.length, whole: true, text: renderFileChunks(documents.map((document) => ({ text: document.text, source: document.path }))) };
      }
    }
    if (!injectsFor(own.knowledgeAutoInject, agent.model.current()?.model ?? "")) return { skipped: "model" };
    if (!query) return { skipped: "no-query" };
    await knowledge.syncFiles({ signal });
    let hits = (await knowledge.search(FILES_SCOPE, query, { topK: INJECT_TOP_K, signal })).filter((hit) => hit.dense !== null && hit.dense >= MIN_DENSE_SCORE);
    // Nothing close enough in a session with attachments: the attachments' best passages, unfloored.
    if (!hits.length && documents.length) hits = await knowledge.search(FILES_SCOPE, query, { topK: INJECT_TOP_K, pathPrefix: ATTACHMENTS_FOLDER, signal });
    if (!hits.length) return { skipped: "no-match" };
    const fit = trimToFit(hits, room === null ? null : room - WHOLE_DOCUMENT_HEADROOM, (kept) => estimateTokens(render(kept)));
    if (!fit) return { skipped: "no-room" };
    return { passages: fit.length, whole: false, text: render(fit) };
  }

  ctx.on("agent/pre-step", async (payload, next) => {
    ensurePricing();
    const decision = await next();
    if (decision?.kind !== "enter" || payload.step !== 1) return decision;
    const at = decision.messages.findLastIndex((message) => isTurnStart(message));
    if (at < 0) return decision;
    const agent = payload.agent;
    const own = optionsOf(agent);
    if (own.knowledgeAutoInject === "off") return decision;
    const message = decision.messages[at];
    const query = queryText(message);
    const record = (data) => {
      try {
        appendPluginRecord(agent.session, RECORD, data);
      } catch (error) {
        warn(`could not record an injection: ${error?.message ?? error}`);
      }
    };
    let found;
    try {
      found = await retrieve(agent, query, decision.messages, payload.signal);
    } catch (error) {
      if (payload.signal?.aborted) throw error;
      warn(`could not retrieve for a message: ${error?.message ?? error}`);
      return decision;
    }
    if (found.skipped) {
      record({ kind: "skipped", reason: found.skipped });
      return decision;
    }
    const preset = presetOf(ctx, agent);
    const style = styleOf(own.knowledgeInjection, Boolean(preset && config.hasTool[preset]));
    if (style === "inline") {
      const content = [...(message.content ?? [])];
      const first = content.findIndex((part) => part?.type === "text");
      if (first >= 0) content[first] = { ...content[first], text: inlineBlock(found.text) + content[first].text };
      else content.unshift({ type: "text", text: inlineBlock(found.text).trimEnd() });
      record({ kind: "inline", passages: found.passages, whole: found.whole, query });
      const messages = [...decision.messages];
      messages[at] = createUserMessage({ content, source: message.source ?? { kind: "user" } });
      return { ...decision, messages };
    }
    // The anchor is the message's first text of the user's own, which the request carries as it is.
    const anchor = (message.content ?? []).find((part) => part?.type === "text" && part.text.trim() && queryText({ content: [part] }))?.text ?? query;
    const exchange = { callId: `${CALL_PREFIX}${randomBytes(6).toString("hex")}`, anchor, query, content: found.text };
    try {
      keep(exchange);
    } catch (error) {
      warn(`could not keep an injection for the gateway: ${error?.message ?? error}`);
      return decision;
    }
    record({ kind: "exchange", ...exchange, passages: found.passages, whole: found.whole });
    return decision;
  });

  /** The exchanges of a session whose message is among `messages`. */
  const present = (agent, messages) => {
    const texts = messages.filter((message) => message?.role === "user").map((message) => (message.content ?? []).map((part) => part?.text ?? "").join(""));
    return exchangesOf(agent.session).filter((exchange) => texts.some((text) => text.includes(exchange.anchor)));
  };

  // Each request names the session's exchanges; the gateway adds those whose message it holds, and the budget prices them.
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    const known = agent ? exchangesOf(agent.session) : [];
    if (known.length) {
      for (const exchange of known) {
        try {
          keep(exchange);
        } catch {
          // Kept already, or the folder is gone with the node.
        }
      }
      ctx.littlewhale.request(String(options.sessionId), { [FIELD]: { calls: known.map((exchange) => exchange.callId) } });
    }
    return next();
  });
  /** Price the injected exchanges as the token budget measures a request, once that feature is there. */
  let priced = false;
  const { createAssistantMessage, createToolResultMessage } = await importDsh("llm/llm/lib/index.js");
  function ensurePricing() {
    const budget = ctx.get("littlewhaleTokenBudget");
    if (priced || !budget) return;
    priced = true;
    ctx.effect(() => budget.addition((agent, messages) => present(agent, messages).reduce((total, exchange) => {
      const [call, result] = exchangeMessages(exchange);
      return total + budget.price(agent, [
        createAssistantMessage({ content: [{ type: "tool-call", id: exchange.callId, name: call.tool_calls[0].function.name, arguments: call.tool_calls[0].function.arguments }], source: { provider: "littlewhale", model: "knowledge-injection" } }),
        createToolResultMessage({ callId: exchange.callId, content: [{ type: "text", text: result.content }], isError: false }),
      ]);
    }, 0)), "littlewhale-knowledge-injection.pricing");
  }
}
