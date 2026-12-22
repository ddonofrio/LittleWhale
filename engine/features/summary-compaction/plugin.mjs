// The summary-compaction feature's Cordis plugin, at the root. It provides `littlewhaleSummary`, which the
// compaction-strategy feature runs for an agent whose strategy is `summary`: the span after the system prompt and
// before the verbatim tail (the verbatim-tail feature's `littlewhaleTail`) is condensed by a model call in the
// agent's style, in chunks when it is long, and lands as one summary user message, in DeepSeek Harness's transaction:
// `compaction/start`, `compaction/summary`, the replacement, `compaction/end`. A failure follows the agent's
// `summaryFailure`. Around each request of an agent whose style is `unsloth`, it asks the gateway to put Unsloth
// Studio's acknowledgement after the summary (transforms.mjs).
import { randomUUID } from "node:crypto";
import { importDsh } from "../../runtime/dsh.mjs";
import { agentName, createSideAsker } from "../../runtime/side-request.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { isDropMarker, isSummary, roleOf, runsOf, textOf, turnStartOf } from "../compaction-strategy/surface.mjs";
import { replaceSpans, shadowPrice } from "../compaction-strategy/transaction.mjs";
import { keptText } from "../instruction-pins/rules.mjs";
import { tailStart } from "../verbatim-tail/rules.mjs";
import {
  chunkMessages, failureKind, foldChunks, frameSummary, KILO_CONCURRENCY, KILO_CHUNK_OUTPUT, KILO_DEPTH, kiloChunkSize, kiloNeedsChunks, kiloSerialize,
  stripThink, summaryCap, summaryFirstChunkTimeout, summaryTimeout, summaryWatchdog, timeoutText, turnSpan, unslothTranscript,
} from "./rules.mjs";
import {
  DSH_CLOSE_TAG, DSH_INSTRUCTION, DSH_OPEN_TAG, DSH_PREAMBLE, KILO_EMPTY_SUMMARY, KILO_SYSTEM, KILO_TRUNCATED_SUMMARY, kiloChunkPrompt, kiloPartials, kiloPrompt,
  payloadPrompt, UNSLOTH_ACK, UNSLOTH_HEADER, UNSLOTH_SYSTEM, unslothRequest,
} from "./texts.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-summary-compaction";

/** The bridge (request fields), the model runtime, the token budget, the preset registry, the agents. */
export const inject = ["littlewhale", "llm", "littlewhaleTokenBudget", "agentPresets", "agents", "sessionProjections"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/summary-compaction";

/**
 * The text of a summary node, without its style's framing.
 * @param {object} message
 * @returns {string}
 */
export function unframe(message) {
  const text = textOf(message);
  if (text.startsWith(UNSLOTH_HEADER)) return text.slice(UNSLOTH_HEADER.length).trim();
  const open = text.indexOf(DSH_OPEN_TAG);
  const close = text.lastIndexOf(DSH_CLOSE_TAG);
  if (text.startsWith(DSH_PREAMBLE) && open >= 0 && close > open) return text.slice(open + DSH_OPEN_TAG.length, close).trim();
  return text.trim();
}

/** The reasoning efforts that turn a route's thinking off. */
const OFF_EFFORTS = ["off", "none"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, routes: { options: object | null, agents: Record<string, object | null> }, local: Record<string, boolean> }} config
 */
export async function apply(ctx, config) {
  const [{ LlmError, createUserMessage, createDeveloperMessage, createAssistantMessage }, { appendPluginRecord }, { compactCheckpointSource }] = await Promise.all([
    importDsh("llm/llm/lib/index.js"),
    importDsh("core/session/lib/index.js"),
    importDsh("compaction/compaction/lib/index.js"),
  ]);
  const dsh = { createUserMessage, createDeveloperMessage };
  const askModel = await createSideAsker(ctx);
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);
  const presetOfOptions = (agent) => Object.keys(config.table.agents).find((id) => config.table.agents[id] === optionsOf(agent));
  /**
   * The models whose summaries failed under `evict`, per session: an agent's automatic compactions with one of them
   * evict instead. Each is a `blocked` record in the session log, folded into a session projection, so a session a
   * restarted node continues keeps its blocks.
   */
  const blockedModels = await ctx.sessionProjections.register({
    key: "littlewhaleSummaryBlocked",
    stateVersion: 1,
    stateSchema: { parse: (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []) },
    init: () => [],
    apply: (state, event) => {
      if (event?.type !== RECORD || event.data?.kind !== "blocked") return state;
      const key = `${event.data.provider}\n${event.data.model}`;
      return state.includes(key) ? state : [...state, key];
    },
  });
  const isBlocked = (agent, route) => {
    try {
      return blockedModels.stateOf(agent.session).includes(`${route.provider}\n${route.model}`);
    } catch {
      return false;
    }
  };

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-summary-compaction: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /** The route a summary of an agent goes to: its summaryModel, or its own model. */
  const routeOf = (agent) => {
    const preset = presetOfOptions(agent);
    const own = (preset ? config.routes.agents[preset] : config.routes.options) ?? null;
    return own ?? agent.model?.current?.() ?? agent.session.requestHeader()?.config ?? null;
  };

  /**
   * One summary call: the text of the model's answer, or an error with code MAX_TOKENS, EMPTY_SUMMARY, or the
   * provider's. While its provider is away the call waits (runtime/side-request.mjs), and the compaction with it.
   */
  async function call(agent, { route, messages, tools, toolHistory, maxTokens, signal, style }) {
    const off = await offEffort(route, signal);
    // Unsloth Studio's time-outs: the first chunk, the wait between chunks, and the total from the first chunk. Each
    // attempt has them anew.
    let expired = null;
    const firstMs = summaryFirstChunkTimeout(budget.price(agent, messages));
    const limit = {
      start() {
        const controller = new AbortController();
        const watch = summaryWatchdog({ firstMs, totalMs: summaryTimeout(maxTokens) }, (kind) => {
          expired = kind;
          controller.abort();
        });
        return { signal: controller.signal, ...watch };
      },
    };
    const request = { provider: route.provider, model: route.model, ...(off ? { reasoningEffort: off } : {}), messages, ...(tools?.length ? { tools } : {}), ...(toolHistory ? { toolHistory } : {}), ...(maxTokens ? { maxTokens } : {}), purpose: "compaction" };
    const session = String(agent.session.id);
    const local = config.local[presetOfOptions(agent)] !== false;
    if (local) thinkingOff.set(session, (thinkingOff.get(session) ?? 0) + 1);
    let answer;
    try {
      answer = await askModel({ session: agent.session, who: `the summary of ${agentName(ctx, agent)}'s context`, request, signal, limit });
    } finally {
      if (local) thinkingOff.set(session, thinkingOff.get(session) - 1);
      if (!thinkingOff.get(session)) thinkingOff.delete(session);
    }
    if (answer.expired) throw Object.assign(new Error(timeoutText(expired)), { code: "SUMMARY_TIMEOUT" });
    const { finish, blocks } = answer;
    if (finish?.kind === "error" || finish?.kind === "aborted") throw LlmError.fromFailure(finish.failure);
    if (finish?.kind === "max-tokens") throw Object.assign(new Error("summarization truncated at the token cap (incomplete checkpoint)"), { code: "MAX_TOKENS" });
    let text = blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
    if (style === "unsloth") text = stripThink(text);
    if (!text.trim()) throw Object.assign(new Error("summarization produced no text summary content"), { code: "EMPTY_SUMMARY" });
    return { text, usage: answer.usage, rawOutput: blocks };
  }

  /**
   * The route's own effort that turns thinking off ("off" or "none"), when the adapter lists one for the model: a
   * summary is written with thinking off, so a reasoning model's thought does not use up the summary's cap.
   */
  async function offEffort(route, signal) {
    try {
      const efforts = (await ctx.llm.resolveModelInfo(route.provider, route.model, signal)).reasoning?.efforts ?? [];
      return efforts.find((effort) => OFF_EFFORTS.includes(effort.id))?.id ?? null;
    } catch {
      return null;
    }
  }

  // Sessions with summary calls under way on a route that reads chat-template arguments (a local server), each with how
  // many: a long span is summarized in chunks at once, and one of them may be sent again after another ended. Their
  // request turns the template's thinking off. The fields are set after the rest of the `llm/stream` waterfall has
  // run, so a feature that sets the template's thinking for every request (reasoning) does not turn it back on; the
  // request's headers, which carry the fields, are built only once the stream is read.
  const thinkingOff = new Map();
  ctx.on("llm/stream", (request, next) => {
    const stream = next();
    const session = request?.sessionId === undefined ? null : String(request.sessionId);
    if (request?.purpose === "compaction" && thinkingOff.has(session)) ctx.littlewhale.request(session, { templateArguments: { enable_thinking: false } });
    return stream;
  });

  const system = (text) => ({ role: "system", content: [{ type: "text", text }] });
  const user = (text) => ({ role: "user", content: [{ type: "text", text }] });

  /** The request of one summary call in the kilo or unsloth style. */
  const styledRequest = (style, previous, messages, { stripTools = false, partials = null, notice = false } = {}) => {
    let request;
    if (style === "kilo") request = { system: KILO_SYSTEM, user: kiloPrompt({ previousSummary: previous, context: partials ?? kiloSerialize(messages, { stripTools }) }) };
    else request = unslothRequest(previous, partials ? partials.join("\n\n") : unslothTranscript(messages, { stripTools }));
    return [system(request.system), user(notice ? payloadPrompt(request.user) : request.user)];
  };

  /**
   * Summarize a span in an agent's style and chunking.
   * @returns {Promise<{ text: string, usage?: object, rawOutput?: object[], calls: number }>}
   */
  async function summarize(agent, { style, chunking, route, head, span, previous, previousNode, cap, limits, signal, stripTools = false, notice = false }) {
    if (style === "deepseek") {
      const header = agent.session.requestHeader();
      const messages = [...(head ? [head] : []), ...(previousNode ? [previousNode] : []), ...span, user(DSH_INSTRUCTION)];
      const outcome = await call(agent, { route, messages, tools: header?.tools ?? [], toolHistory: agent.session.toolHistory(), maxTokens: cap, signal, style });
      return { ...outcome, calls: 1 };
    }
    const priced = span.map((message) => ({ message, tokens: budget.price(agent, [message]) }));
    const total = priced.reduce((sum, item) => sum + item.tokens, 0);
    const options = { stripTools, notice };
    if (chunking === "mapReduce" && kiloNeedsChunks(total, limits.budget)) {
      const chunks = chunkMessages(priced, kiloChunkSize(limits.budget));
      const chunkCap = Math.min(KILO_CHUNK_OUTPUT, cap ?? KILO_CHUNK_OUTPUT);
      const partial = new Array(chunks.length);
      let calls = 0;
      let next = 0;
      const worker = async () => {
        while (next < chunks.length) {
          const index = next++;
          const data = style === "kilo" ? kiloSerialize(chunks[index], options).join("\n\n") : unslothTranscript(chunks[index], options);
          partial[index] = (await call(agent, { route, messages: [system(style === "kilo" ? KILO_SYSTEM : UNSLOTH_SYSTEM), user(`${data}\n\n${kiloChunkPrompt(index, chunks.length)}`)], maxTokens: chunkCap, signal, style })).text;
          calls += 1;
        }
      };
      await Promise.all(Array.from({ length: Math.min(KILO_CONCURRENCY, chunks.length) }, worker));
      const reduce = async (summaries, depth) => {
        const tokens = summaries.reduce((sum, text) => sum + budget.price(agent, [user(text)]), 0);
        if (depth >= KILO_DEPTH || summaries.length <= 1 || !kiloNeedsChunks(tokens, limits.budget)) {
          calls += 1;
          return call(agent, { route, messages: styledRequest(style, previous, [], { partials: kiloPartials(summaries) }), maxTokens: cap, signal, style });
        }
        const size = Math.ceil(summaries.length / 2);
        const groups = Array.from({ length: Math.ceil(summaries.length / size) }, (_, index) => summaries.slice(index * size, index * size + size));
        const merged = [];
        for (const group of groups) merged.push((await reduce(group, depth + 1)).text);
        return reduce(merged, depth + 2);
      };
      const outcome = await reduce(partial, 0);
      return { ...outcome, calls };
    }
    if (chunking === "fold") {
      const reply = cap ?? 4096;
      const carried = previous ? budget.price(agent, [user(previous)]) : 0;
      const room = limits.budget ? Math.max(1000, limits.budget - 2 * reply - Math.max(0, carried - reply) - 1000) : null;
      const chunks = foldChunks(priced, room);
      let summary = previous;
      let last = null;
      for (const chunk of chunks) {
        last = await call(agent, { route, messages: styledRequest(style, summary, chunk, options), maxTokens: cap, signal, style });
        summary = last.text;
      }
      return { ...last, calls: chunks.length };
    }
    const outcome = await call(agent, { route, messages: styledRequest(style, previous, span, options), maxTokens: cap, signal, style });
    return { ...outcome, calls: 1 };
  }

  /** Summarize with the payload retry (Kilo Code) and the agent's failure policy. */
  async function summarizeWithPolicy(agent, input, policy) {
    const once = async (extra = {}) => {
      try {
        return await summarize(agent, { ...input, ...extra });
      } catch (error) {
        if (failureKind(error) !== "payload" || extra.stripTools) throw error;
        return summarize(agent, { ...input, ...extra, stripTools: true, notice: true });
      }
    };
    try {
      return await once();
    } catch (error) {
      // A stop, which may come while the provider is waited for, is no failure of the summary: nothing is dropped for it.
      input.signal?.throwIfAborted();
      const kind = failureKind(error);
      if (policy === "error") throw error;
      if (policy === "retryThenError") {
        try {
          return await once();
        } catch (again) {
          const reason = failureKind(again);
          throw Object.assign(new Error(reason === "cut" ? KILO_TRUNCATED_SUMMARY : reason === "empty" ? KILO_EMPTY_SUMMARY : String(again?.message ?? again)), { code: again?.code, cause: again });
        }
      }
      // evict: a cut summary is retried once with twice the tokens, then the span is dropped.
      if (kind === "cut" && input.cap) {
        try {
          return await once({ cap: input.cap * 2 });
        } catch (again) {
          return { evict: true, error: again, maxTokens: input.cap * 2 };
        }
      }
      return { evict: true, error };
    }
  }

  /**
   * Summarize the span of an agent's prompt before its verbatim tail.
   * @param {object} agent
   * @param {{ items: object[], measured: number, limits: object, turn: number | null, step: number, signal?: AbortSignal, tailZero?: boolean, reason: string }} job
   */
  async function run(agent, job) {
    const options = optionsOf(agent);
    const session = agent.session;
    const { items } = job;
    const startsTurn = turnStartOf(agent);
    let from = 0;
    while (from < items.length && roleOf(items[from].message) === "system") from += 1;
    const tail = ctx.get("littlewhaleTail");
    const tailOf = (tailZero) =>
      tail ? tail.start(agent, { items, from, limits: job.limits, tailZero }) : { start: tailStart({ items, from, target: 0, tailTurns: null, cut: "turnStart", tailZero, startsTurn }), target: 0 };
    const useful = (end) => items.slice(from, end).some((item) => item.message && !isSummary(item.message) && !isDropMarker(item.message) && item.seq !== null);
    let tailZero = Boolean(job.tailZero);
    let picked = tailOf(tailZero);
    // A tail that would leave nothing to summarize gives way: no tail but the current message.
    if (!useful(picked.start) && !tailZero) {
      tailZero = true;
      picked = tailOf(true);
    }
    // The turn in progress fills the prompt by itself: its work is summarized too, and the message that opened it is
    // kept word for word, after the summary.
    let opening = null;
    if (!useful(picked.start)) {
      const inTurn = turnSpan(items, { from, startsTurn });
      if (inTurn) {
        opening = items[inTurn.opening];
        picked = { ...picked, start: inTurn.end };
      }
    }
    const end = picked.start;
    if (!useful(end)) return { changed: false, after: job.measured, detail: { nothing: true } };
    const tailDetail = { tailTarget: picked.target, tailZero };
    const spanItems = items.slice(from, end);
    const route = routeOf(agent);
    if (!route?.provider || !route?.model) return { changed: false, after: job.measured, error: "No model to summarize with." };
    const style = options.summaryStyle;
    const previousNode = spanItems.find((item) => isSummary(item.message))?.message ?? null;
    const previous = previousNode ? unframe(previousNode) : null;
    const span = spanItems.map((item) => item.message).filter((message) => message && !isSummary(message));
    const head = from > 0 ? items[0].message : null;
    let outputLimit = null;
    try {
      outputLimit = (await ctx.llm.resolveModelInfo(route.provider, route.model, job.signal))?.defaultMaxTokens ?? null;
    } catch {
      outputLimit = null;
    }
    const cap = summaryCap(options, job.limits, outputLimit);
    const seqs = spanItems.map((item) => item.seq);
    const compactionId = randomUUID();
    // The bracket names the open turn, or none between turns, as DeepSeek Harness's log requires.
    const lifecycle = { compactionId, turn: job.owner ?? null };
    let ended = false;
    const startEvent = session.append("compaction/start", lifecycle);
    try {
      const outcome = options.summaryFailure === "evict" && isBlocked(agent, route) && job.reason !== "manual"
        ? { evict: true, error: null }
        : await summarizeWithPolicy(agent, { style, chunking: options.summaryChunking, route, head, span, previous, previousNode: style === "deepseek" ? previousNode : null, cap, limits: job.limits, signal: job.signal }, options.summaryFailure);
      const current = session.surface.nodes;
      const at = current.indexOf(seqs[0]);
      if (at < 0 || seqs.some((seq, index) => current[at + index] !== seq)) throw new Error("compaction: the selected span changed during summarization");
      if (outcome.evict) {
        if (outcome.error && !isBlocked(agent, route)) {
          record(session, { kind: "blocked", provider: route.provider, model: route.model, reason: failureKind(outcome.error), message: String(outcome.error?.message ?? outcome.error), ...(outcome.maxTokens ? { maxTokens: outcome.maxTokens } : {}) });
        }
        // The bracket ends with the summary's failure, since it holds no summary; the drop is priced outside it.
        ended = true;
        session.append("compaction/end", { ...lifecycle, error: outcome.error ? `The summary failed, so the span was dropped: ${outcome.error?.message ?? outcome.error}` : "The summary model is blocked, so the span was dropped." });
        const turns = spanItems.filter((item) => item !== opening && startsTurn(item.message)).length;
        const text = ctx.get("littlewhaleRollingDrop")?.notice?.(agent, turns) ?? null;
        const dropped = runsOf(spanItems.flatMap((item, index) => (item === opening ? [] : [index])));
        const spans = dropped.map((run, index) => ({ items: run.map((at) => spanItems[at]), text: index === dropped.length - 1 ? text : null, data: { strategy: "summary-evict", turns } }));
        replaceSpans(dsh, session, { turn: job.turn ?? 0, step: job.step ?? 0, open: job.open, spans });
        return { changed: true, detail: { style, evicted: true, ...tailDetail } };
      }
      const summaryEvent = session.append("compaction/summary", {
        compactionId,
        summary: [{ type: "text", text: outcome.text }],
        ...(outcome.calls === 1 ? { rawOutput: outcome.rawOutput, llmStreamCall: true } : {}),
        shadowedRange: { start: seqs[0], end: seqs.at(-1) },
        shadowedSeqs: [...seqs],
        shadowedTokenCount: shadowPrice(spanItems),
        provider: route.provider,
        model: route.model,
        ...(cap ? { maxTokens: cap } : {}),
        ...(outcome.usage ? { usage: outcome.usage } : {}),
      });
      // The pinned instructions of the span, and the message that opened the turn in progress, follow the summary.
      const kept = keptText(spanItems.map((item) => (item === opening ? { ...item, protected: true } : item)), startsTurn);
      session.append("user/message", createUserMessage({ content: frameSummary(style, `${outcome.text}${kept}`), source: compactCheckpointSource(compactionId) }), {
        surfaceOp: { op: "replace", startSeq: seqs[0], endSeq: seqs.at(-1) },
        sourceEventSeqs: [startEvent.seq, summaryEvent.seq, ...seqs],
      });
      session.append("compaction/end", lifecycle);
      return { changed: true, detail: { style, calls: outcome.calls, provider: route.provider, model: route.model, ...tailDetail } };
    } catch (error) {
      try {
        if (!ended) session.append("compaction/end", { ...lifecycle, error: String(error?.message ?? error) });
      } catch {
        // The bracket stays open; DeepSeek Harness reads that as a compaction still under way.
      }
      throw error;
    }
  }

  // Unsloth Studio's acknowledgement after the summary, added when the request is built, and priced.
  const ack = createAssistantMessage({ content: [{ type: "text", text: UNSLOTH_ACK }], source: { provider: "littlewhale", model: "summary-compaction" } });
  const hasSummary = (agent) => agent.session.deriveMessages().some((message) => isSummary(message) && textOf(message).startsWith(UNSLOTH_HEADER));
  ctx.effect(() => budget.addition((agent) => (optionsOf(agent).summaryStyle === "unsloth" && hasSummary(agent) ? budget.price(agent, [ack]) : 0)), "littlewhale-summary-compaction.pricing");
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (agent && optionsOf(agent).summaryStyle === "unsloth" && hasSummary(agent)) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: { header: UNSLOTH_HEADER, text: UNSLOTH_ACK } });
    return next();
  });

  ctx.provide("littlewhaleSummary", { run, unframe, blocked: isBlocked });
}
