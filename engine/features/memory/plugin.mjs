// The memory feature's Cordis plugin, mounted in the preset of each agent whose memory is on. It registers the
// remembered-facts block as the system prompt's memory section: each time the prompt is assembled it reads the
// agent's swarm's memory file (the one swarm-shared-state keeps) and builds the block within the budget, against
// the agent's latest context window when the token-budget feature knows it. When the block leaves facts out, the
// client hears how many, once per change of that count.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { registerSection } from "../system-prompt-assembly/sections.mjs";
import { memoryFileName, memoryFrom } from "../swarm-shared-state/memory.mjs";
import { factsBlock, injectBudget } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-memory-block";

/** The prompt registry and the bridge. */
export const inject = ["systemPrompt", "littlewhale"];

/**
 * The swarm's memory as its file holds it; empty when there is none.
 * @param {string} folder
 * @param {string} swarmId
 * @returns {ReturnType<typeof memoryFrom>}
 */
export function readMemory(folder, swarmId) {
  try {
    return memoryFrom(JSON.parse(readFileSync(join(folder, memoryFileName(swarmId)), "utf8")));
  } catch {
    return memoryFrom(null);
  }
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ folder: string, swarmId: string | null, injectBytes: number, contextWindow: number | null }} config
 */
export function apply(ctx, config) {
  if (!config.swarmId) return;
  /** The omitted count last told, by session. */
  const told = new Map();
  registerSection(ctx, "memory", (context) => {
    const agent = context?.agent;
    const window = (agent && ctx.get("littlewhaleTokenBudget")?.lastWindow?.(agent)) || config.contextWindow;
    const { text, omitted } = factsBlock(readMemory(config.folder, config.swarmId), config.swarmId, injectBudget(config.injectBytes, window));
    const session = agent ? String(agent.session?.id ?? agent.id) : null;
    if (session && (told.get(session) ?? 0) !== omitted) {
      told.set(session, omitted);
      if (omitted) ctx.littlewhale.emit("memory-omitted", { feature: "memory", session, omitted });
    }
    return text;
  });
  ctx.on("agent/disposed", ({ agent }) => told.delete(String(agent?.session?.id ?? agent?.id)));
}
