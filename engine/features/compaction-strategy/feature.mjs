// The compaction-strategy feature: which method frees an agent's context when a trigger fires. It provides the
// `littlewhaleCompaction` service the triggers call, and dispatches to the summary-compaction, rolling-drop, and
// checkpoint-reset features' services, or clips the middle out itself. The rules are rules.mjs and surface.mjs, the
// session writes transaction.mjs; plugin.mjs applies them, transforms.mjs is middle-out's request-time half.
import { providerAddress } from "../../compile/providers.mjs";
import { optionTable } from "../token-budget/agents.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { isLocalAddress, STRATEGIES } from "./rules.mjs";
import { middleOutTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "compaction-strategy",
  title: "Compaction strategy",
  summary: "How an agent's context is freed when it fills: a summary, dropping the oldest turns, a reset to the newest turn, or clipping the middle.",
  options: [
    {
      id: "compactionStrategy",
      kind: "select",
      perAgent: true,
      label: "Compaction strategy",
      help: "How an agent's context is freed when it fills. A checkpoint that cannot fit drops the oldest turns instead.",
      choices: [
        { id: STRATEGIES[0], label: "Summary", help: "A model call condenses the older turns into one summary." },
        { id: STRATEGIES[1], label: "Drop oldest turns", help: "The oldest whole turns are dropped until the prompt fits." },
        { id: STRATEGIES[2], label: "Checkpoint", help: "Everything but the newest turn is dropped; the user's earlier instructions are carried forward word for word." },
        { id: STRATEGIES[3], label: "Clip the middle", help: "Middle turns are dropped, then long texts are clipped to their two ends." },
        { id: STRATEGIES[4], label: "By provider", help: "Checkpoint for a provider on this machine or a private network, summary for the others (Unsloth Studio)." },
      ],
      presets: { littlewhale: "checkpoint", deepseek: "summary", kilo: "summary", unsloth: "by-provider" },
      from: { deepseek: "compaction-basic (summary only)", kilo: "session compaction (summary only)", unsloth: "context_policy: checkpoint for local models, summary for connections" },
    },
  ],
  behaviors: [
    { id: "subagent-brief", text: "A subagent whose context is compacted in the middle of its work still has the prompt it was launched or continued with, under every strategy, as the agent the user speaks to has the user's message.", on: "scripted" },
    { id: "marker-shapes", text: "Each strategy leaves its own marker: a summary user message, a drop marker, or a checkpoint's reset, and nothing else.", on: "scripted" },
    { id: "checkpoint-falls-back", text: "A checkpoint whose reset cannot fit is a rolling drop in the same compaction, recorded with fallback rolling.", on: "scripted" },
    { id: "middle-out-keeps-ends", text: "Middle-out keeps node 0, the first turn, and the last three groups, merges touching user messages, and clips a 10,000-character tool result in the middle to 1500 + marker + 1500, then 400 + marker + 400.", on: "scripted" },
    { id: "middle-out-caps-reply", text: "Once middle-out clipped, the request's reply cap is max(1024, a quarter of the window).", on: "scripted" },
    { id: "per-agent-strategies", text: "Agents of one harness compact with their own strategies: one summarizes while another drops turns.", on: "scripted" },
    { id: "live-keeps-working", text: "On a live small model with a small window, each strategy compacts a growing conversation and the agent keeps answering; the summary, checkpoint, and middle-out strategies keep the first instruction.", on: "live" },
    { id: "by-provider", text: "By provider is a checkpoint for a provider on this machine or a private address, and a summary for the others.", on: "scripted" },
  ],
  /**
   * The root row with each agent's strategy, and whether its provider is local.
   * @param {{ definition: object, options: object, optionsFor: (agent: object) => object, routes?: Record<string, string> }} input
   */
  compile({ definition, options, optionsFor, routes = {} }) {
    const address = (providerId) => {
      const provider = definition.providers.find((item) => item.id === providerId);
      return provider ? providerAddress(provider) : "";
    };
    const local = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), isLocalAddress(address(agent.models?.[0]?.providerId))]));
    const localRoutes = Object.fromEntries(Object.entries(routes).map(([providerId, route]) => [route, isLocalAddress(address(providerId))]));
    return {
      root: [{ id: "littlewhale-compaction-strategy", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), local, localRoutes } }],
      gateway: [middleOutTransform],
    };
  },
};
