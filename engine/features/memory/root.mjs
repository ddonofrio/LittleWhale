// The memory feature's Cordis plugin at the root of a node. It applies Unsloth Studio's rules to a `memory_write` of
// an agent whose memory is on (rules.mjs `saveDecision`): a save past the size limit is refused before it runs with
// the Memory is full sentence; the value the key already holds is not saved again, and the call is answered as done
// with the unchanged text, through the `littlewhaleMemory` service the memory tool asks before it saves. In `digest`
// mode, when an agent goes idle after a turn, it asks a model for Kilo Code's digest of the turn's last messages and
// keeps it, redacted, under `digest.<agent name>` in the same memory, through the swarm-shared-state feature's store. The client hears of each digest as a `feature` event.
import { importDsh } from "../../runtime/dsh.mjs";
import { createSideAsker } from "../../runtime/side-request.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { DIGEST_KEY_PREFIX, digestRequestText, FULL_TEXT, parseDigestAnswer, saveDecision, unchangedText } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-memory";

/** The bridge, the tool registry, the model service, and the preset registry (to tell agents apart). */
export const inject = ["littlewhale", "tools", "llm", "agentPresets"];

/**
 * The sentence a client is told when a digest could not be written.
 * @param {string} agentName
 * @param {string} reason
 * @returns {string}
 */
export function digestFailedText(agentName, reason) {
  return `The memory digest of ${agentName}'s turn was not kept: ${reason}`;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ agents: Record<string, { mode: string, scopeBytes: number | null }>, captureRoute: { provider: string, model: string } | null }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const askModel = await createSideAsker(ctx);
  const ownOf = (agent) => config.agents[presetOf(ctx, agent)] ?? null;
  const notice = (text) => ctx.littlewhale.emit("notice", { level: "warn", text, feature: "memory" });

  ctx.on("tools/pre-execute", async (exec, next) => {
    if (exec.name !== "memory_write" || !exec.agent) return next();
    const own = ownOf(exec.agent);
    const state = ctx.get("littlewhaleSwarmState");
    const { key, value } = exec.arguments ?? {};
    if (!own || own.mode === "off" || !state || typeof key !== "string" || value === undefined) return next();
    const swarmId = state.swarmFor(exec.agent, "episodic", "write");
    if (!swarmId) return next();
    const memory = await state.readMemory(swarmId);
    const decision = saveDecision(memory.entries, key, String(value), own.scopeBytes);
    if (decision === "full") return { kind: "deny", reason: FULL_TEXT };
    return next();
  });

  ctx.provide("littlewhaleMemory", {
    /**
     * What memory_write answers instead of saving, when the agent's memory is on and the key already holds the
     * value; null when the save is to be made.
     * @param {{ id: string }} agent
     * @param {string} swarmId
     * @param {string} key
     * @param {string} value
     * @returns {Promise<string | null>}
     */
    async unchanged(agent, swarmId, key, value) {
      const own = ownOf(agent);
      const state = ctx.get("littlewhaleSwarmState");
      if (!own || own.mode === "off" || !state) return null;
      const memory = await state.readMemory(swarmId);
      return Object.hasOwn(memory.entries, key) && memory.entries[key] === value ? unchangedText(key) : null;
    },
  });

  /** Agents whose digest is being written, and the conversation length each was last digested at. */
  const busy = new Set();
  const digested = new Map();
  /** What ends the digest of each agent when the agent goes: one whose provider is away may wait for long. */
  const stops = new Map();
  ctx.effect(() => () => {
    for (const stop of stops.values()) stop.abort();
  }, "littlewhale-memory.digests");

  /** One digest of an agent's latest turn. */
  async function digest(agent, signal) {
    const state = ctx.get("littlewhaleSwarmState");
    const id = String(agent.id);
    const agentName = state?.nameOf(agent) ?? id;
    if (!state) return notice(digestFailedText(agentName, "the swarm-shared-state feature, which keeps the memory, is not mounted."));
    const swarmId = state.swarmFor(agent, "episodic", "write");
    if (!swarmId) return notice(digestFailedText(agentName, "its swarm does not let it write the memory."));
    const messages = agent.session.deriveMessages();
    if (digested.get(id) === messages.length || !messages.some((message) => message.role === "assistant")) return;
    digested.set(id, messages.length);
    const key = `${DIGEST_KEY_PREFIX}${agentName}`;
    const memory = await state.readMemory(swarmId);
    const route = config.captureRoute ?? ctx.get("littlewhaleAuxiliary")?.route(agent) ?? agent.model.current();
    if (!route) return notice(digestFailedText(agentName, "no model is set for it."));
    const request = {
      provider: route.provider,
      model: route.model,
      messages: [createUserMessage({ content: [{ type: "text", text: digestRequestText(messages, memory.entries[key] ?? "") }], source: { kind: "littlewhale-memory" } })],
      purpose: "memory",
    };
    const { finish, blocks } = await askModel({ session: agent.session, who: `the memory digest of ${agentName}'s turn`, request, signal });
    if (finish.kind === "error" || finish.kind === "aborted") return notice(digestFailedText(agentName, String(finish.failure?.message ?? "the model returned an error.")));
    const value = parseDigestAnswer(blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n"));
    if (!value) return;
    // Read again: the memory may have changed while the digest was written.
    const decision = saveDecision((await state.readMemory(swarmId)).entries, key, value, ownOf(agent)?.scopeBytes ?? null);
    if (decision === "unchanged") return;
    if (decision === "full") return notice(digestFailedText(agentName, FULL_TEXT));
    const result = await state.changeMemory(swarmId, key, value, agent);
    if (!result.ok) return notice(digestFailedText(agentName, result.message));
    ctx.littlewhale.emit("memory-digest", { feature: "memory", session: id, key });
  }

  ctx.on("agent/status", ({ agent, status }) => {
    if (status !== "idle" || ownOf(agent)?.mode !== "digest") return;
    const id = String(agent.id);
    if (busy.has(id)) return;
    busy.add(id);
    const stop = new AbortController();
    stops.set(id, stop);
    digest(agent, stop.signal)
      .catch((error) => stop.signal.aborted || notice(digestFailedText(id, String(error?.message ?? error))))
      .finally(() => {
        busy.delete(id);
        stops.delete(id);
      });
  });
  ctx.on("agent/disposed", ({ agent }) => {
    digested.delete(String(agent.id));
    stops.get(String(agent.id))?.abort();
  });
}
