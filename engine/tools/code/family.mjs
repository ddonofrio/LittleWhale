// The code family: tools that run code. `run_code` is DeepSeek Harness's programmatic tool calling, in which the
// agent calls its other tools from a TypeScript program. It is a way of presenting the agent's tools, not a tool
// beside them, so the tool-presentation feature turns it on (`toolPresentation: "ptc"`), and
// runtime/tool-surface.mjs installs the program executor (executor.mjs). Naming `run_code` in an agent's tools
// changes nothing by itself; under native presentation a note says so. The program runtime is DeepSeek Harness's
// `ptc-runtime` row at the root, which the `sdk` profile mounts. `python` is Unsloth Studio's, ported: the family's
// plugin (python-plugin.mjs), mounted in the agent's preset, runs the code as a sandboxed Python process.

/** The python plugin's file URL, as the patch names it. */
export const PYTHON_PLUGIN = new URL("./python-plugin.mjs", import.meta.url).href;

/** The programs `python` runs, any one of which will do, in the order tried. */
export const PYTHON_PROGRAMS = ["python3", "python"];

/** The shell-command-policy feature's id, whose code screen `python` applies when the feature screens the agent's code. */
const POLICY = "shell-command-policy";

/**
 * Whether an agent's python code is screened, and against which blocked commands: the shell-command-policy
 * feature's `codeSafetyScreen` for the agent, when that feature is part of the harness.
 * @param {{ options?: object, agentOptions?: object }} definition  completed from its preset
 * @param {{ id: string }} agent
 * @returns {{ screen: boolean, blockedCommands: string[] }}
 */
export function screenOf(definition, agent) {
  const harness = definition.options?.[POLICY];
  if (!harness) return { screen: false, blockedCommands: [] };
  const own = definition.agentOptions?.[agent.id]?.[POLICY]?.codeSafetyScreen;
  return { screen: (own ?? harness.codeSafetyScreen) === true, blockedCommands: [...(harness.blockedCommands ?? [])] };
}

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
      id: "run_code", when: "its tools are presented as programs (tool-presentation toolPresentation ptc)",
      classes: [
        { id: "valid", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "python", paths: [], urls: [], commands: [], readOnly: false,
      needs: { binary: PYTHON_PROGRAMS },
      classes: [
        { id: "valid", on: "scripted" },
        // The files a run created reach the client as a show event.
        { id: "created-files", on: "scripted" },
        // The session's packages folder is on the import path and is where pip installs.
        { id: "packages", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A failing program: its exit code and traceback.
        { id: "failure", on: "scripted" },
        // The code screen refuses unsafe code; the OS sandbox keeps writes inside the environment.
        { id: "boundary", on: "scripted" },
        // Output past the result cap; a run past the call's time-out.
        { id: "limits", on: "scripted" },
        { id: "unavailable", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * Nothing to mount for `run_code`: the program executor comes with the tool-presentation feature, and the runtime
   * is the root's. Under native presentation, a note says the tool is not offered. `python` mounts its plugin in
   * the agent's preset.
   * @param {{ definition: object, agent: { id: string, name: string }, tools: string[], paths?: { environment: string } }} input
   */
  compile({ definition, agent, tools, paths }) {
    const notes = [];
    if (tools.includes("run_code") && presentationOf(definition, agent) !== "ptc") notes.push(nativeNote(agent.name));
    if (!tools.includes("python")) return { notes };
    return {
      preset: [{ id: "littlewhale-python", name: PYTHON_PLUGIN, config: { environment: paths.environment, programs: PYTHON_PROGRAMS, ...screenOf(definition, agent) } }],
      surface: { python: { from: "python" } },
      notes,
    };
  },
};
