// The token-budget feature's Cordis plugin, at the root. It keeps an index of every session log (log.mjs) and
// provides `littlewhaleTokenBudget`, through which the other context features measure an agent's prompt with the
// agent's estimator (estimate.mjs), anchored on the provider's last usage (budget.mjs `measure`), and read its
// window, reserve, and prompt budget. Around every model request of an agent (`llm/stream`, no purpose) it
// measures what is really sent, request-time additions included, and writes the measurement as a
// `plugin:littlewhale/token-budget` record. An agent whose model's window is unknown and who assumes none gets one
// notice and one record saying its context is not compacted automatically.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "./agents.mjs";
import { anchorHolds, limitsOf, measure, roomOf, unknownWindowText } from "./budget.mjs";
import { messagesTokens, toolsTokens, usageTokens } from "./estimate.mjs";
import { createLogIndex } from "./log.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-token-budget";

/** The bridge (notices), the model runtime (windows), the agents (a request's agent), the preset registry. */
export const inject = ["littlewhale", "llm", "agents", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/token-budget";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, undeclared?: string[] }} config
 */
export async function apply(ctx, config) {
  const undeclared = new Set(config.undeclared ?? []);
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const optionsOf = agentOptions(ctx, config.table);
  const log = createLogIndex();
  /** What other features add to an agent's requests when they are built (R6), each priced by its feature. */
  const additions = new Set();
  const added = (agent, messages, estimator) => {
    let total = 0;
    for (const price of additions) {
      try {
        total += price(agent, messages, estimator) ?? 0;
      } catch {
        // A pricer that fails adds nothing.
      }
    }
    return total;
  };
  /** The window of each agent's latest request, by agent id. */
  const windows = new Map();
  /** Agents already told their window is unknown, by agent id and model. */
  const warned = new Set();

  ctx.on("session/event", (session, event) => log.observe(session, event));
  ctx.on("session/disposed", (session) => log.forget(session));

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-token-budget: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /** The route an agent's next request goes to. */
  const routeOf = (agent, route) => route ?? agent.model?.current?.() ?? agent.session.requestHeader()?.config ?? null;

  /**
   * The window, reserve, and budget of an agent's model; tells the user once when the window is unknown.
   * @param {object} agent
   * @param {{ provider: string, model: string } | null} [route]  another model than the agent's current one
   * @param {AbortSignal} [signal]
   */
  async function limits(agent, route, signal) {
    const target = routeOf(agent, route);
    let info = {};
    if (target?.provider && target?.model) {
      try {
        info = await ctx.llm.resolveModelInfo(target.provider, target.model, signal);
      } catch {
        info = {};
      }
    }
    const options = optionsOf(agent);
    const declared = undeclared.has(`${target?.provider}\n${target?.model}`) ? null : (info.context?.contextWindow ?? null);
    const outcome = limitsOf({ declared, outputLimit: info.defaultMaxTokens ?? null, options });
    if (outcome.window === null) {
      const key = `${agent.id}\n${target?.provider}\n${target?.model}`;
      if (!warned.has(key)) {
        warned.add(key);
        const text = unknownWindowText(agentName(agent), target?.model ?? "this agent's model");
        record(agent.session, { kind: "window-unknown", provider: target?.provider ?? null, model: target?.model ?? null });
        ctx.littlewhale.emit("notice", { level: "warn", feature: "token-budget", text });
      }
    }
    return { ...outcome, provider: target?.provider ?? null, model: target?.model ?? null };
  }

  /** The anchor of a measurement: the newest answered request whose usage still prices the prompt. */
  function anchorOf(session, nodes, header) {
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const event = nodes[index].event;
      if (event?.type !== "assistant/message") continue;
      if (usageTokens(event.data?.usage) === null) return null;
      const holds = anchorHolds({ anchorSeq: event.seq, lastReplaceSeq: log.lastReplaceSeq(session), anchorHeader: log.headerBefore(session, event.seq), currentHeader: header });
      return holds ? { index, usage: event.data.usage } : null;
    }
    return null;
  }

  /**
   * Measure an agent's next prompt: the surface, the tools of its latest request (or `header`), and the messages
   * about to enter.
   * @param {object} agent
   * @param {{ entering?: object[], header?: object }} [input]
   * @returns {ReturnType<typeof measure> & { readable: boolean, surface: { seq: number, event: object | null, message: object | null }[] }}
   */
  function measureAgent(agent, { entering = [], header } = {}) {
    const session = agent.session;
    const current = header ?? session.requestHeader() ?? null;
    const estimator = optionsOf(agent).tokenEstimator;
    const nodes = log.nodes(session);
    if (!nodes) {
      const messages = session.deriveMessages();
      const tokens = toolsTokens(current?.tools, estimator) + messagesTokens(messages, estimator) + messagesTokens(entering, estimator) + added(agent, messages, estimator);
      return { measured: tokens, anchor: "estimate", nodes: [], entering: messagesTokens(entering, estimator), tools: toolsTokens(current?.tools, estimator), readable: false, surface: [] };
    }
    const result = measure({ nodes, toolsTokens: toolsTokens(current?.tools, estimator), entering, estimator, anchor: anchorOf(session, nodes, current) });
    const extra = added(agent, nodes.map((node) => node.message).filter(Boolean), estimator);
    return { ...result, measured: result.measured + extra, added: extra, readable: true, surface: nodes };
  }

  /** An agent's name: its instance name in the agent registry (agent-definition), else what the runtime knows. */
  const agentName = (agent) => ctx.get("littlewhaleAgents")?.instanceOf?.(agent)?.name ?? agent.options?.name ?? agent.name ?? String(agent.id);

  // What each request of an agent really sends, measured as it leaves.
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (!agent) return next();
    // The stream is an async iterable; the measurement waits for the model's limits, so it runs first inside it.
    return (async function* () {
      await recordRequest(agent, options);
      yield* next();
    })();
  });

  /** The tokens of one request as it leaves: anchored on the usage of its newest answered message when that holds. */
  function measureRequest(agent, options) {
    const estimator = optionsOf(agent).tokenEstimator;
    // This request's route, with the tools of the session's latest header (the form an anchor's header has).
    const header = { config: { provider: options.provider, model: options.model }, tools: agent.session.requestHeader()?.tools ?? [] };
    const nodes = log.nodes(agent.session) ?? [];
    const anchor = anchorOf(agent.session, nodes, header);
    const messages = options.messages ?? [];
    let measured;
    let kind = "estimate";
    const at = anchor ? messages.findIndex((message) => message?.id !== undefined && message.id === nodes[anchor.index]?.message?.id) : -1;
    if (anchor && at >= 0) {
      measured = usageTokens(anchor.usage) + messagesTokens(messages.slice(at + 1), estimator);
      kind = "usage";
    } else {
      measured = toolsTokens(options.tools, estimator) + messagesTokens(messages, estimator);
    }
    return { measured: measured + added(agent, messages, estimator), anchor: kind, estimator };
  }

  /** Measure one request as it leaves and record it. */
  async function recordRequest(agent, options) {
    try {
      const own = await limits(agent, { provider: options.provider, model: options.model });
      const { measured, anchor, estimator } = measureRequest(agent, options);
      windows.set(String(agent.id), own.window);
      record(agent.session, { kind: "request", provider: options.provider, model: options.model, window: own.window, reserve: own.reserve, budget: own.budget, measured, anchor, estimator });
    } catch (error) {
      process.stderr.write(`littlewhale-token-budget: could not measure a request: ${error?.message ?? error}\n`);
    }
  }

  /**
   * The reply's share of an agent's window: the reserve kept for it, and the room the prompt leaves. With `request`
   * (an `llm/stream` request: provider, model, messages, tools), the prompt is that request, measured as it leaves;
   * without, the agent's next prompt on its current model. Room is null when the window is unknown.
   * @param {object} agent
   * @param {{ provider: string, model: string, messages?: object[], tools?: object[] } | null} [request]
   * @param {AbortSignal} [signal]
   * @returns {Promise<{ window: number | null, reserve: number, measured: number, room: number | null }>}
   */
  async function reply(agent, request = null, signal) {
    const own = await limits(agent, request ? { provider: request.provider, model: request.model } : undefined, signal);
    const measured = request ? measureRequest(agent, request).measured : measureAgent(agent).measured;
    return { window: own.window, reserve: own.reserve, measured, room: roomOf({ window: own.window, measured }) };
  }

  ctx.provide("littlewhaleTokenBudget", {
    /** The token-budget options of an agent. */
    optionsOf,
    limits,
    measure: measureAgent,
    /** The reserve kept for an agent's reply and the room its prompt leaves (`reply` above), for the reply's cap. */
    reply,
    /** The window of an agent's latest request, or null. */
    lastWindow: (agent) => windows.get(String(agent.id)) ?? null,
    /** Tokens of messages under an agent's estimator. */
    price: (agent, messages) => messagesTokens(messages, optionsOf(agent).tokenEstimator),
    /**
     * Price what a feature adds to an agent's requests when they are built: `price(agent, messages, estimator)`
     * gives the tokens it adds to those messages.
     * @param {(agent: object, messages: object[], estimator: string) => number} price
     * @returns {() => void}  removes it
     */
    addition(price) {
      additions.add(price);
      return () => additions.delete(price);
    },
    /** The session log index the context features share. */
    log,
    agentName,
  });
}
