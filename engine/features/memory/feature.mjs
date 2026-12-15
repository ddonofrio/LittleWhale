// The memory feature: what an agent remembers across runs, told to it in its system prompt. There is one memory,
// the swarm's episodic memory that the swarm-shared-state feature keeps and the memory tools write; this feature
// puts its facts in each step's system prompt as Unsloth Studio's remembered-facts block, makes a save of a fact
// follow Unsloth Studio's rules (the same value again is answered as done and changes nothing; a swarm's memory has a size limit), and, in
// `digest` mode, has a model write Kilo Code's digest of each turn into it. The rules are rules.mjs; plugin.mjs
// adds the block in each agent's preset, and root.mjs checks saves and writes digests.
import { auxiliaryRoute } from "../auxiliary-model/rule.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { swarmsAllowing } from "../swarm-shared-state/access.mjs";
import { MODES } from "./rules.mjs";

/** The preset plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The root plugin's file URL. */
export const ROOT_PLUGIN = new URL("./root.mjs", import.meta.url).href;

/** Each option's value when the definition gives none (the `littlewhale` preset's). */
const DEFAULTS = { memoryMode: "facts", memoryInjectBytes: 0, memoryScopeBytes: 2048, memoryCaptureModel: "" };

export default {
  id: "memory",
  title: "Memory",
  summary: "What agents remember across runs: the swarm's memory, told to each agent in its system prompt, and kept within a size.",
  options: [
    {
      id: "memoryMode",
      kind: "select",
      perAgent: true,
      label: "Memory",
      help: "Whether the agent's system prompt carries what its swarm's memory holds, and whether a model adds a digest of each turn to it.",
      choices: [
        { id: "off", label: "Off", help: "No remembered facts in the prompt; the memory tools keep their own replies." },
        { id: "facts", label: "Facts", help: "The swarm's memory, newest first, as facts the agent reads before each step." },
        { id: "digest", label: "Facts and digests", help: "As facts, and after each turn one extra model request writes a short digest of it into the memory." },
      ],
      presets: { littlewhale: "facts", deepseek: "off", kilo: "off", unsloth: "off" },
      from: { deepseek: "none", kilo: "memory (off by default; /memory on)", unsloth: "learned_memory_enabled (off by default)" },
    },
    {
      id: "memoryInjectBytes",
      kind: "number",
      min: 0,
      max: 16384,
      perAgent: true,
      advanced: true,
      when: { option: "memoryMode", is: ["facts", "digest"] },
      label: "Remembered facts size (bytes)",
      help: "The most bytes of facts the prompt carries; older facts are left out first. 0 is automatic: a sixteenth of the model's context window in tokens, up to 1024.",
      presets: { littlewhale: 0, deepseek: 0, kilo: 8192, unsloth: 0 },
      from: { kilo: "index up to 8192 bytes", unsloth: "min(1024, context // 16)" },
    },
    {
      id: "memoryScopeBytes",
      kind: "number",
      min: 256,
      max: 65536,
      unlimited: true,
      advanced: true,
      label: "Memory size limit (bytes)",
      help: "The most a swarm's memory may hold, counted as key: value lines. A save past it is refused, and the agent is told to shorten or remove a fact.",
      presets: { littlewhale: 2048, deepseek: null, kilo: null, unsloth: 2048 },
      from: { unsloth: "2048 bytes per scope" },
    },
    {
      id: "memoryCaptureModel",
      kind: "text",
      maxLength: 256,
      advanced: true,
      when: { option: "memoryMode", is: ["digest"] },
      label: "Digest model",
      help: "The model that writes digests, as <provider id>/<model id>. Empty: the auxiliary model when the harness names one, else the agent's own.",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      from: { kilo: "memory_model" },
    },
  ],
  behaviors: [
    { id: "facts-block", text: "With facts in the swarm's memory, the system message holds a <remembered_facts> block with one scope.key: \"value\" line per fact, newest first.", on: "scripted" },
    { id: "over-budget", text: "Facts past the block's budget are left out, oldest first, and the client is told how many.", on: "scripted" },
    { id: "unchanged-save", text: "Saving the value a key already holds, however many times, is answered each time as done with the unchanged text, not as an error, and the memory gets no new version; another value is saved.", on: "scripted" },
    { id: "scope-full", text: "A save that would take the memory past its size limit is refused with the Memory is full sentence.", on: "scripted" },
    { id: "off-nothing", text: "With memory off, no block is sent and a save of the same value is made again.", on: "scripted" },
    { id: "digest-capture", text: "In digest mode, after a turn one model request over its last 24 messages writes a digest, with secrets redacted, which the next request's block holds.", on: "scripted" },
    { id: "live-recall", text: "A live small model asked what it remembers answers from the remembered-facts block without calling a tool.", on: "live" },
  ],
  /**
   * The preset row of each agent whose memory is on, and the root row that checks saves and writes digests.
   * @param {{ definition: object, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any>, paths: { swarmMemory: string }, routes: Record<string, string> }} input
   */
  compile({ definition, options, optionsFor, paths, routes = {} }) {
    const own = (agent) => ({ ...DEFAULTS, ...options, ...optionsFor(agent) });
    const modeOf = (agent) => (MODES.includes(own(agent).memoryMode) ? own(agent).memoryMode : "off");
    const agents = {};
    for (const agent of definition.agents) {
      agents[presetIdOf(agent.id)] = { mode: modeOf(agent), scopeBytes: own(agent).memoryScopeBytes ?? null };
    }
    const run = { ...DEFAULTS, ...options };
    if (!Object.values(agents).some((agent) => agent.mode !== "off")) return {};
    return {
      root: [{ id: "littlewhale-memory", name: ROOT_PLUGIN, config: { agents, captureRoute: auxiliaryRoute(run.memoryCaptureModel, definition, routes) } }],
      preset(agent) {
        if (modeOf(agent) === "off") return [];
        return [{
          id: "littlewhale-memory-block",
          name: PLUGIN,
          config: {
            folder: paths.swarmMemory,
            swarmId: swarmsAllowing(definition, agent.id, "memory_read")[0] ?? null,
            injectBytes: own(agent).memoryInjectBytes ?? 0,
            contextWindow: agent.models?.[0]?.contextWindow ?? null,
          },
        }];
      },
    };
  },
};
