// The memory family's Cordis plugin, mounted in an agent's preset: it registers the family's tools the agent has,
// with the library's descriptions and parameters (texts.mjs). The swarm's episodic memory and the other agents'
// conversations are reached through the swarm-shared-state feature's `littlewhaleSwarmState` service, which names
// agents as the agents family does; this plugin adds the summaries, written by the caller's own model, and the
// check that a loaded context fits the caller's window. Ported from web/runtime/cordis/swarm-tools.mjs.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentName, createSideAsker } from "../../runtime/side-request.mjs";
import {
  CANNOT_COMPACT_TEXT, compactedResultText, contextResultText, contextText, dialogueText, EMPTY_SUMMARY_TEXT, fitDecision, hasConversation,
  NO_MODEL_TEXT, noConversationText, RESERVE_TOKENS, roughTokens, SOURCE_KIND, SUMMARY_INSTRUCTION, summaryFailedText, tooLargeText,
} from "../../features/swarm-shared-state/context.mjs";
import { absentText, memoryText, missingKeyText, removedText, setText } from "../../features/swarm-shared-state/memory.mjs";
import { libraryTool, noAccessText } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-memory-tools";

/** The tool registry, the model service, and the swarm state. */
export const inject = ["tools", "llm", "littlewhaleSwarmState"];

/** The tools that change nothing, which may run beside other calls. */
const READ_ONLY = new Set(["memory_read", "read_dialogue", "read_compacted_context"]);

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[] }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError, createUserMessage }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const toolError = (code, message) => new HarnessError(message, code);
  const state = ctx.littlewhaleSwarmState;
  const askModel = await createSideAsker(ctx);

  const swarm = (agent, toolId, memory, operation) => {
    const swarmId = state.swarmFor(agent, memory, operation);
    if (!swarmId) throw toolError("NO_ACCESS", noAccessText(toolId));
    return swarmId;
  };

  /** A summary of messages, written by the caller's current model, waited for while its provider is away. From web/runtime/cordis/swarm-tools.mjs. */
  async function summarize(caller, messages, signal) {
    const route = caller.model.current();
    if (!route) throw toolError("MODEL_UNKNOWN", NO_MODEL_TEXT);
    const request = {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
      messages: [createUserMessage({ content: [{ type: "text", text: `${contextText(messages)}\n\n---\n\n${SUMMARY_INSTRUCTION}` }], source: { kind: SOURCE_KIND } })],
      purpose: "compaction",
    };
    const { finish, blocks } = await askModel({ session: caller.session, who: `a context summary ${agentName(ctx, caller)} asked for`, request, signal });
    if (finish.kind === "error" || finish.kind === "aborted") throw toolError("SUMMARY_FAILED", summaryFailedText(String(finish.failure?.message ?? "the model returned an error").replace(/[.\s]+$/, "")));
    const text = blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
    if (!text) throw toolError("SUMMARY_EMPTY", EMPTY_SUMMARY_TEXT);
    return text;
  }

  /** The caller's context window, or null when its model does not say. */
  async function windowOf(caller, signal) {
    const route = caller.model.current();
    if (!route) return null;
    try {
      return (await ctx.llm.resolveModelInfo(route.provider, route.model, signal)).context?.contextWindow ?? null;
    } catch {
      return null;
    }
  }

  const run = {
    async memory_read({ key }, exec) {
      const memory = await state.readMemory(swarm(exec.agent, "memory_read", "episodic", "read"));
      if (key === undefined || key === "") return memoryText(memory.entries);
      if (!Object.hasOwn(memory.entries, key)) return missingKeyText(key, memory.entries);
      return memory.entries[key];
    },
    async memory_write({ key, value }, exec) {
      const swarmId = swarm(exec.agent, "memory_write", "episodic", "write");
      // With the memory feature on, a key that already holds the value is answered as done and not saved again.
      const unchanged = await ctx.get("littlewhaleMemory")?.unchanged(exec.agent, swarmId, key, String(value));
      if (unchanged) return unchanged;
      const result = await state.changeMemory(swarmId, key, String(value), exec.agent);
      if (!result.ok) throw toolError("INVALID_KEY", result.message);
      return setText(key);
    },
    async memory_delete({ key }, exec) {
      const result = await state.changeMemory(swarm(exec.agent, "memory_delete", "episodic", "write"), key, null, exec.agent);
      if (!result.ok) throw toolError("INVALID_KEY", result.message);
      return result.unchanged ? absentText(key) : removedText(key);
    },
    async read_dialogue({ agent }) {
      return dialogueText(state.messagesOf(state.target(agent)));
    },
    async read_context({ agent }, exec) {
      const text = contextText(state.messagesOf(state.target(agent)));
      const size = roughTokens(text);
      const window = await windowOf(exec.agent, exec.signal);
      const used = roughTokens(contextText(exec.agent.session.deriveMessages()));
      const decision = fitDecision({ size, used, window });
      if (decision === "too-large") throw toolError("CONTEXT_TOO_LARGE", tooLargeText(agent, size, window));
      if (decision === "compact-first") {
        // The engine's compaction (compaction-triggers' `compactFor`, which compacts inside the turn) frees what the
        // reader's conversation holds beyond the room the context needs; it is not required, and without it the
        // context is refused.
        const triggers = ctx.get("littlewhaleCompactionTriggers");
        if (!triggers?.compactFor) throw toolError("CONTEXT_TOO_LARGE", CANNOT_COMPACT_TEXT);
        const excess = used + size + RESERVE_TOKENS - window;
        const measured = ctx.get("littlewhaleTokenBudget")?.measure(exec.agent).measured ?? used;
        await triggers.compactFor(exec.agent, { target: measured - excess, signal: exec.signal, reason: "read-context" });
        const after = roughTokens(contextText(exec.agent.session.deriveMessages()));
        if (fitDecision({ size, used: after, window }) !== "load") throw toolError("CONTEXT_TOO_LARGE", CANNOT_COMPACT_TEXT);
      }
      return contextResultText(agent, text);
    },
    async read_compacted_context({ agent }, exec) {
      const messages = state.messagesOf(state.target(agent));
      if (!hasConversation(messages)) return noConversationText(agent);
      return compactedResultText(agent, await summarize(exec.agent, messages, exec.signal));
    },
    async write_context({ agent }, exec) {
      const own = exec.agent.session.deriveMessages().filter((message) => message.role !== "system");
      return state.hand(exec.agent, agent, "full", contextText(own));
    },
    async write_compacted_context({ agent }, exec) {
      // Handing to oneself is refused before anything is summarized.
      if (state.target(agent).session === String(exec.agent.id)) return state.hand(exec.agent, agent, "compacted", "");
      return state.hand(exec.agent, agent, "compacted", await summarize(exec.agent, exec.agent.session.deriveMessages(), exec.signal));
    },
    async reset_context({ agent }, exec) {
      return state.reset(exec.agent, agent);
    },
  };

  for (const id of config.tools) {
    const execute = run[id];
    if (!execute) continue;
    const { description, parameters } = libraryTool(id);
    ctx.tools.register(
      defineTool({
        name: id,
        description,
        parameters,
        output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        isConcurrencySafe: () => READ_ONLY.has(id),
        async execute(args, exec) {
          if (!exec.agent) throw toolError("NO_AGENT", `${id} needs a calling agent.`);
          return await execute(args ?? {}, exec);
        },
      }),
    );
  }
}
