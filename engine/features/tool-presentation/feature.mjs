// The tool-presentation feature: whether an agent's model sees each of its tools (`native`), or only `run_code`
// and writes TypeScript programs that call its tools (`ptc`, DeepSeek Harness's programmatic tool calling). It
// mounts nothing of its own: it tells each agent's tool executor (runtime/tool-surface.mjs) which presentation to
// use, and the code family's executor (tools/code/executor.mjs) runs the programs.

/** The presentations, as the option's choices. */
export const PRESENTATIONS = ["native", "ptc"];

/**
 * The tool executor's settings for one presentation: none for native, the program executor for ptc.
 * @param {string} presentation
 * @returns {Record<string, unknown>}
 */
export function executorSettings(presentation) {
  return presentation === "ptc" ? { presentation: "ptc" } : {};
}

export default {
  id: "tool-presentation",
  title: "Tool presentation",
  summary: "Whether the model calls its tools directly, or writes programs that call them.",
  options: [
    {
      id: "toolPresentation",
      kind: "select",
      perAgent: true,
      label: "Tools are called",
      help: "Directly: the model sees every tool and calls each one. As programs: the model sees only run_code and writes a TypeScript program that calls its tools, several in one step. Small models write unreliable programs; keep them on direct calls.",
      choices: [
        { id: "native", label: "Directly", help: "The model sees each tool's schema and calls it." },
        { id: "ptc", label: "As programs", help: "The model sees only run_code and calls its other tools from inside a TypeScript program." },
      ],
      presets: { littlewhale: "native", deepseek: "native", kilo: "native", unsloth: "native" },
      from: { deepseek: "agent tool presentation: native or ptc (tool-executor-ptc)", kilo: "none (code mode is not reproduced)", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "ptc-offers-run-code", text: "Under ptc, the request's tool list holds only run_code, and the system prompt declares the agent's tools as the program's SDK.", on: "scripted" },
    { id: "nested-call-logged", text: "A tool a run_code program calls runs through the tool pipeline and is logged under the run_code call.", on: "scripted" },
  ],
  /**
   * Each agent's tool executor settings.
   * @param {{ optionsFor: (agent: object) => { toolPresentation: string } }} input
   */
  compile({ optionsFor }) {
    return { executor: (agent) => executorSettings(optionsFor(agent).toolPresentation) };
  },
};
