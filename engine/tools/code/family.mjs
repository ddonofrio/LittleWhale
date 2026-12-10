// The code family: tools that run code. Its one tool today is `run_code`, DeepSeek Harness's programmatic tool
// calling, in which the agent calls its other tools from a TypeScript program. `run_code` is a way of presenting
// the agent's tools, not a tool beside them, so the tool-presentation feature turns it on (`toolPresentation:
// "ptc"`), and runtime/tool-surface.mjs installs the program executor (executor.mjs). Naming `run_code` in an
// agent's tools changes nothing by itself; under native presentation a note says so. The program runtime is
// DeepSeek Harness's `ptc-runtime` row at the root, which the `sdk` profile mounts.

/** The tool-presentation feature's id and option, which decide whether an agent's tools are programs. */
const PRESENTATION = { feature: "tool-presentation", option: "toolPresentation" };

/**
 * The presentation an agent's tools have: its own option, else the harness's.
 * @param {{ options?: object, agentOptions?: object }} definition  completed from its preset
 * @param {{ id: string }} agent
 * @returns {string}
 */
export function presentationOf(definition, agent) {
  const own = definition.agentOptions?.[agent.id]?.[PRESENTATION.feature]?.[PRESENTATION.option];
  return own ?? definition.options?.[PRESENTATION.feature]?.[PRESENTATION.option] ?? "native";
}

/**
 * Sent to the user when an agent names `run_code` but its tools are presented natively.
 * @param {string} agentName
 * @returns {string}
 */
export function nativeNote(agentName) {
  return `The tool run_code is not offered to ${agentName}: its tools are presented natively. Set tool presentation to programs (ptc) for ${agentName} to give it run_code over its other tools.`;
}

export default {
  id: "code",
  title: "Code",
  tools: [
    {
      id: "run_code",
      classes: [
        { id: "valid", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * Nothing to mount for `run_code`: the program executor comes with the tool-presentation feature, and the runtime
   * is the root's. Under native presentation, a note says the tool is not offered.
   * @param {{ definition: object, agent: { id: string, name: string }, tools: string[] }} input
   */
  compile({ definition, agent, tools }) {
    const notes = [];
    if (tools.includes("run_code") && presentationOf(definition, agent) !== "ptc") notes.push(nativeNote(agent.name));
    return { notes };
  },
};
