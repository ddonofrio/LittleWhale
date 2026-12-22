// The tool-guidance feature: what the system prompt says about using the agent's tools, beside the tools'
// descriptions. DeepSeek Harness's tool plugins each add a section; Unsloth Studio adds one nudge naming the tools
// offered, shorter for small models, and nudges to ground answers in attached documents and to search a compacted
// conversation; LittleWhale writes one short line per tool. The texts and rules are rules.mjs; plugin.mjs applies
// them in each agent's preset.
import { MODES } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "tool-guidance",
  title: "Tool guidance",
  summary: "What the system prompt tells an agent about using its tools.",
  options: [
    {
      id: "toolGuidance",
      kind: "select",
      perAgent: true,
      label: "Tool guidance",
      help: "The guidance on using tools the system prompt holds, beside each tool's description. It names only the tools the agent has.",
      choices: [
        { id: "littlewhale", label: "Short lines", help: "One short line per kind of tool the agent has, naming the tool." },
        { id: "deepseek-sections", label: "A section per tool", help: "Each tool's own guidance section (DeepSeek Harness)." },
        { id: "unsloth-nudge", label: "One paragraph", help: "One paragraph on when to use tools, with tips for code, web, canvases, research, and memory tools (Unsloth Studio)." },
        { id: "none", label: "None", help: "Only the tools' descriptions." },
      ],
      presets: { littlewhale: "littlewhale", deepseek: "deepseek-sections", kilo: "none", unsloth: "unsloth-nudge" },
      from: { deepseek: "tool system-prompt sections", kilo: "tool descriptions only", unsloth: "_build_tool_action_nudge" },
    },
    {
      id: "compactBelowParamsB",
      kind: "number",
      min: 0,
      max: 1000,
      advanced: true,
      when: { option: "toolGuidance", is: ["unsloth-nudge", "littlewhale"] },
      label: "Shorter guidance below (billions of parameters)",
      help: "A model whose id gives a size below this many billion parameters (\"qwen3-4b\", \"a3b\" for active parameters) gets the shorter guidance. 0 never shortens it.",
      presets: { littlewhale: 9, deepseek: 9, kilo: 9, unsloth: 9 },
      from: { unsloth: "compact below 9B" },
    },
    {
      id: "groundingNudge",
      kind: "toggle",
      perAgent: true,
      label: "Ground answers in attached documents",
      help: "When the agent can search attached documents (knowledge_search), tell it to base its answer on them and cite them, and name them.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "_RAG_GROUNDING_NUDGE with the document roster" },
    },
    {
      id: "compactionNudge",
      kind: "toggle",
      perAgent: true,
      label: "Say the conversation was compacted",
      help: "After older turns were removed to free context, and when the agent can search them (knowledge_search, scope \"conversation\", with the conversation archive), tell it to search before saying it has no record of something.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "_COMPACTED_SESSION_NUDGE and _CHECKPOINT_SESSION_NUDGE" },
    },
  ],
  behaviors: [
    { id: "names-offered-only", text: "The guidance names only tools the agent has: an agent with read alone is told about read and nothing else.", on: "scripted" },
    { id: "dsh-sections-replaced", text: "Under littlewhale, unsloth-nudge, and none, DeepSeek Harness's own tool sections are left out.", on: "scripted" },
    { id: "compact-small-models", text: "A model whose id says 4b gets the shorter guidance under the default threshold; one whose id says 70b gets the full one.", on: "scripted" },
    { id: "grounding", text: "With knowledge_search offered, the system prompt holds Unsloth Studio's grounding nudge, naming the attached documents a service lists.", on: "scripted" },
    { id: "compaction-told", text: "After a compaction that changed the context, with knowledge_search offered and the conversation archive searchable, the system prompt holds the compaction nudge; after a checkpoint reset, the checkpoint sentence too.", on: "scripted" },
    { id: "no-tools-no-guidance", text: "An agent without tools gets no tool guidance.", on: "scripted" },
  ],
  /**
   * The row of each agent's preset, with the library tools the agent is not given: a plugin mounted for one of its
   * tools may register others too (DeepSeek Harness's search plugin registers glob with grep), which the agent is not
   * offered.
   * @param {{ families?: { tools: { id: string }[] }[], declarations?: (agent: object) => Record<string, object>, options: { compactBelowParamsB: number }, optionsFor: (agent: object) => { toolGuidance: string, groundingNudge: boolean, compactionNudge: boolean } }} input
   */
  compile({ options, optionsFor, families = [], declarations = () => ({}) }) {
    return {
      preset(agent) {
        const own = optionsFor(agent);
        const mode = MODES.includes(own.toolGuidance) ? own.toolGuidance : "deepseek-sections";
        if (mode === "deepseek-sections" && !own.groundingNudge && !own.compactionNudge) return [];
        const given = new Set([...(agent.tools ?? []), ...Object.keys(declarations(agent))]);
        const withheld = families.flatMap((family) => family.tools.map((tool) => tool.id)).filter((id) => !given.has(id));
        return [{
          id: "littlewhale-tool-guidance",
          name: PLUGIN,
          config: { mode, withheld, compactBelowB: options.compactBelowParamsB ?? 0, grounding: own.groundingNudge === true, compaction: own.compactionNudge === true },
        }];
      },
    };
  },
};
