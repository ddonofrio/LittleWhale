// The approval-flow feature's Cordis plugin, at the root of a node. It answers every approval DeepSeek Harness's
// approval service is asked for (`approval/request`, first in the waterfall), whichever rule asked: it lets through
// a call a saved approval covers, refuses a subagent's when subagents may not ask, and otherwise asks the host over
// the bridge (`approval`), which turns the request into an interaction and answers with the client's choice, or
// says it expired or that no client can answer. An "always" answer saves what the asking rule offered for as long as
// the answer says (store.mjs); a rejection may reject the other approvals waiting in the agent's tree; a plain rejection in a
// root agent may end its turn at the next step. On `tools/post-execute` it gives a call that was not allowed the
// text the model reads (rules.mjs). It provides the `littlewhaleApprovals` service, through which the rules that ask
// describe a call (`describe`) and learn whether saved approvals cover it (`allows`), and through which a call that
// makes another on its behalf (a tool alias, its target's call) lets an answer that allowed it cover the same ask
// of the call it makes (`passOn`).
import { randomUUID } from "node:crypto";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { covers, offeredChoices, outcomeOf, REJECTED_TEXT, savedRules, SUBAGENT_TEXT } from "./rules.mjs";
import { openStore } from "./store.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-approval-flow";

/** The bridge, and the presets, to know whose call it is. */
export const inject = ["littlewhale", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/approval-flow";

/** The `info.name` DeepSeek Harness gives a call refused at approval. */
const APPROVAL_ERROR_NAME = "ApprovalError";

/**
 * Whether an ask is the one a call was allowed for: the same permission and what it names when a rule described
 * both, else the same reason.
 * @param {{ meta: { permission: string, patterns: string[] } | null, reason: string | null }} grant
 * @param {{ permission: string, patterns: string[] } | null} meta
 * @param {string | null} reason
 * @returns {boolean}
 */
function sameAsk(grant, meta, reason) {
  if (grant.meta && meta) return covers(savedRules(grant.meta.permission, grant.meta.patterns), meta.permission, meta.patterns);
  return !grant.meta && !meta && reason !== null && reason === grant.reason;
}

/** What a pending approval settles with when this plugin, not the client, decides it. */
const ALLOWED = { outcome: "allowed-once", text: null, saves: "none", plainReject: false, cascade: false };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ choices: string[], alwaysScope: string, parkSeconds: number | null, noAnswererBehavior: string, rejectEndsTurn: boolean,
 *   rejectCancelsPending: boolean, subagentApprovals: string, agents: Record<string, { agentId: string, rejectEndsTurn: boolean }>,
 *   files: { environment: string, engine: string } }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const bridge = ctx.littlewhale;
  const store = await openStore(config.files);
  const options = { alwaysScope: config.alwaysScope, noAnswererBehavior: config.noAnswererBehavior, rejectCancelsPending: config.rejectCancelsPending };

  /** What the asking rule said about each call, by call id, until its approval is asked. */
  const described = new Map();
  /** The text the model reads for each call that was not allowed, by call id. */
  const texts = new Map();
  /** Approvals waiting for the host, by key. */
  const pending = new Map();
  /** Sessions whose user allowed the rest of the turn. */
  const rest = new Set();
  /** Sessions whose turn ends at their next step, after a plain rejection. */
  const ending = new Set();
  /** What each call allowed by an answer was asked about, by call id, until it has run: `{ session, meta, reason }`. */
  const granted = new Map();
  /** What a call made on behalf of an allowed call may be let through for, by the made call's id (passOn). */
  const passed = new Map();

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-approval-flow: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };
  const agentOf = (agent) => config.agents[presetOf(ctx, agent)] ?? null;
  /** The session of the root agent of an agent's tree: its own when it has no parent. */
  const rootOf = (agent) => {
    let session = String(agent.session.id);
    let parent = agent.session.header?.parentSession;
    for (let depth = 0; parent && depth < 64; depth++) {
      session = String(parent);
      parent = ctx.get("agents")?.get(session)?.session?.header?.parentSession;
    }
    return session;
  };

  /** Settle the pending approvals that match, as this plugin decided them, and close their interactions. */
  const settleWhere = (match, closeAs, outcome) => {
    for (const entry of [...pending.values()]) {
      if (!match(entry)) continue;
      pending.delete(entry.key);
      entry.settle({ local: true, closeAs, outcome });
    }
  };

  ctx.on("session/event", (session, event) => {
    if (event?.type !== "turn/end") return;
    const id = String(session.id);
    store.endTurn(id);
    rest.delete(id);
  });
  ctx.on("agent/disposed", ({ agent }) => {
    const id = String(agent.session?.id ?? agent.id);
    store.dropSession(id);
    rest.delete(id);
    ending.delete(id);
    for (const table of [granted, passed]) {
      for (const [callId, grant] of table) if (grant.session === id) table.delete(callId);
    }
  });

  ctx.on(
    "approval/request",
    async (req) => {
      const agent = req.agent;
      const session = String(agent.session.id);
      const callId = req.callId === undefined ? null : String(req.callId);
      const meta = callId ? (described.get(callId) ?? null) : null;
      if (callId) described.delete(callId);
      const parent = agent.session.header?.parentSession ? String(agent.session.header.parentSession) : null;
      const reason = req.reason ?? null;
      const finish = (outcome) => {
        if (callId && outcome.text) texts.set(callId, outcome.text);
        if (outcome.plainReject && !parent && (agentOf(agent)?.rejectEndsTurn ?? config.rejectEndsTurn)) ending.add(session);
        if (callId && outcome.outcome === "allowed-once") granted.set(callId, { session, meta, reason });
        return outcome.outcome;
      };

      // A call made on behalf of an allowed call, asking what that call was asked, runs on that answer.
      const onBehalf = callId ? passed.get(callId) : undefined;
      if (onBehalf) passed.delete(callId);
      if (onBehalf && sameAsk(onBehalf, meta, reason)) return "allowed-once";
      if (parent && config.subagentApprovals === "reject") return finish({ ...ALLOWED, outcome: "rejected", text: SUBAGENT_TEXT });
      if (rest.has(session)) return "allowed-once";
      if (meta && covers(store.rulesFor(session), meta.permission, meta.patterns)) return "allowed-once";

      const { choices, feedback } = offeredChoices(config.choices, meta);
      const key = randomUUID();
      const local = Promise.withResolvers();
      const entry = { key, session, root: rootOf(agent), meta, settle: local.resolve };
      pending.set(key, entry);
      const onAbort = () => {
        if (pending.delete(key)) entry.settle({ local: true, closeAs: "cancelled", outcome: { ...ALLOWED, outcome: "cancelled" } });
      };
      req.signal?.addEventListener("abort", onAbort, { once: true });
      const asked = bridge
        .hostRequest("approval", {
          key,
          session,
          parent,
          agent: agentOf(agent)?.agentId ?? null,
          tool: req.toolName,
          call: callId,
          reason: req.reason ?? null,
          permission: meta?.permission ?? null,
          patterns: meta?.patterns ?? [],
          always: choices.includes("always") ? meta.always : [],
          lasts: choices.includes("always") ? config.alwaysScope : null,
          choices,
          feedback,
          expiresAfter: config.parkSeconds,
        })
        .catch(() => ({ outcome: "unavailable" }));
      const reply = await Promise.race([asked, local.promise]);
      req.signal?.removeEventListener("abort", onAbort);
      pending.delete(key);
      if (reply.local) {
        bridge.emit("approval-close", { key, outcome: reply.closeAs });
        return finish(reply.outcome);
      }

      const outcome = outcomeOf(reply, options);
      if (reply.outcome === "answered") record(agent, { kind: "answer", call: callId, tool: req.toolName, choice: reply.choice, ...(outcome.saves !== "none" ? { saves: outcome.saves } : {}), ...(reply.feedback ? { feedback: reply.feedback } : {}) });
      if (["turn", "environment", "engine"].includes(outcome.saves) && meta?.always?.length && choices.includes("always")) {
        await store.save(outcome.saves, session, savedRules(meta.permission, meta.always));
        // Other approvals the new rules cover are allowed without asking again (Kilo Code's drainCovered).
        settleWhere((other) => other.meta && covers(store.rulesFor(other.session), other.meta.permission, other.meta.patterns), "allowed", ALLOWED);
      }
      if (outcome.saves === "rest") {
        rest.add(session);
        settleWhere((other) => other.session === session, "allowed", ALLOWED);
      }
      // DeepSeek Harness asks one agent's approvals one at a time: those still waiting are its tree's other agents'.
      if (outcome.cascade) settleWhere((other) => other.root === entry.root, "rejected", { ...ALLOWED, outcome: "rejected", text: REJECTED_TEXT });
      return finish(outcome);
    },
    { prepend: true },
  );

  // DeepSeek Harness pins a subagent's approval policy to "never" at delegation, so its asks are rejected without
  // reaching an answerer. Forwarding them sets the child's policy back to "ask" as it is created.
  ctx.on("agent/created", ({ agent }) => {
    if (config.subagentApprovals !== "forward" || !agent.session.header?.parentSession) return;
    try {
      agent.session.append("approval/policy", { policy: "ask" });
    } catch (error) {
      process.stderr.write(`littlewhale-approval-flow: could not let a subagent ask: ${error?.message ?? error}\n`);
    }
  });

  ctx.on("agent/pre-step", (payload, next) => {
    const session = String(payload.agent.session.id);
    if (!ending.has(session)) return next();
    ending.delete(session);
    return { kind: "reject" };
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const callId = String(exec.callId);
    granted.delete(callId);
    passed.delete(callId);
    const refusedChild = config.subagentApprovals === "reject" && exec.agent?.session?.header?.parentSession ? SUBAGENT_TEXT : undefined;
    const text = texts.get(callId) ?? refusedChild;
    if (text === undefined) return decision;
    texts.delete(callId);
    if (result?.error?.info?.name !== APPROVAL_ERROR_NAME) return decision;
    return { kind: "block", feedback: [{ type: "text", text }], info: result.error.info };
  });

  ctx.provide("littlewhaleApprovals", {
    /**
     * What the rule that is about to ask says about a call: its permission, what it names, and what an "always"
     * answer saves (nothing, for a protected path).
     * @param {string} callId
     * @param {{ permission: string, patterns: string[], always: string[] }} meta
     */
    describe(callId, meta) {
      described.set(String(callId), { permission: meta.permission, patterns: [...meta.patterns], always: [...(meta.always ?? [])] });
    },
    /**
     * Whether approvals saved for this agent cover every subject a call names under a permission.
     * @param {{ session: { id: string } }} agent
     * @param {string} permission
     * @param {string[]} subjects
     * @returns {boolean}
     */
    allows(agent, permission, subjects) {
      const session = String(agent.session.id);
      return rest.has(session) || covers(store.rulesFor(session), permission, subjects);
    },
    /**
     * A call is about to make another on its behalf (a tool alias runs its target): when an answer allowed the first
     * call, the second runs without asking if it asks the same, the same permission and what it names, or, when no
     * rule described either, the same reason.
     * @param {string} callId  the allowed call's
     * @param {string} madeCallId  the call it makes
     */
    passOn(callId, madeCallId) {
      const grant = granted.get(String(callId));
      if (grant) passed.set(String(madeCallId), grant);
    },
  });
}
