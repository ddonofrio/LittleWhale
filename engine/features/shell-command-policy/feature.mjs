// The shell-command-policy feature: software safeguards on what a shell call runs, independent of the permission
// rules. A command line is read into the commands it runs (parse.mjs), which the permission rules and the risk
// classifier then judge one by one; a blocked command refuses the call, when it runs without OS isolation or always
// (rule.mjs); and the Python a `python -c` runs is screened for unsafe patterns (screen.mjs). plugin.mjs applies them.
import { declaredTools } from "../environment/feature.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { BLOCKLIST_MODES, UNSLOTH_BLOCKED_COMMANDS, UNSLOTH_BLOCKED_WINDOWS } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

const MODE_TEXT = {
  off: ["Off", "No command is blocked."],
  uncontained: ["What the sandbox does not contain", "Under OS isolation, every blocked command runs whose effect the sandbox already decides: rm in any form, chmod, curl, ssh, and the like, and kill where a command can stop the run's own processes alone. The rest, such as sudo, are refused with what to do instead. A call without OS isolation is refused as under the next choice."],
  "when-unisolated": ["Without OS isolation", "The blocked commands are refused when a call runs without OS isolation; under it, those the sandbox contains (curl, wget, kill, source, chmod) run, and the rest stay blocked, as Unsloth Studio does."],
  always: ["Always", "The blocked commands are refused under every sandbox level."],
};

export default {
  id: "shell-command-policy",
  title: "Shell command policy",
  summary: "Commands a shell call may never run, and the screening of Python code a command runs inline.",
  options: [
    {
      id: "commandBlocklist",
      kind: "select",
      perAgent: true,
      label: "Blocked commands",
      help: "When the blocked commands are refused. One plain rm naming files asks the user instead; any other rm is refused; under What the sandbox does not contain, rm runs in any form while the call is isolated, and deletes only inside the environment folder.",
      choices: BLOCKLIST_MODES.map((id) => ({ id, label: MODE_TEXT[id][0], help: MODE_TEXT[id][1] })),
      presets: { littlewhale: "when-unisolated", deepseek: "off", kilo: "off", unsloth: "when-unisolated" },
      from: { unsloth: "software-mode hard block and sandbox-contained commands" },
    },
    {
      id: "blockedCommands",
      kind: "list",
      maxItems: 256,
      maxLength: 64,
      label: "Blocked command list",
      help: "Command names refused anywhere in a command line: in a pipeline, after &&, inside $(…), behind sudo, env, xargs, or timeout, or in bash -c.",
      presets: {
        littlewhale: [...UNSLOTH_BLOCKED_COMMANDS],
        deepseek: [],
        kilo: [],
        unsloth: process.platform === "win32" ? [...UNSLOTH_BLOCKED_COMMANDS, ...UNSLOTH_BLOCKED_WINDOWS] : [...UNSLOTH_BLOCKED_COMMANDS],
      },
      from: { unsloth: "_BLOCKED_COMMANDS" },
      when: { option: "commandBlocklist", is: ["when-unisolated", "always"] },
    },
    {
      id: "codeSafetyScreen",
      kind: "toggle",
      perAgent: true,
      label: "Screen inline Python",
      help: "Python a command runs with python -c is read first, and refused when it calls a shell with a blocked or non-literal command, tampers with signals and timers, or names a cloud metadata address. Needs python3.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "_check_code_safety" },
    },
  ],
  behaviors: [
    { id: "blocked-unisolated", text: "Without OS isolation, curl https://x is refused with Blocked command(s) for safety: curl; under OS isolation it runs.", on: "scripted" },
    { id: "plain-rm", text: "A plain rm a.txt b.log asks and runs when approved; rm -rf x is refused with the plain-rm text.", on: "scripted" },
    { id: "contained-rm", text: "Under uncontained with OS isolation, a chained and a recursive rm inside the folder run and ask nobody, the operating system refuses one outside it, and sudo is refused with what to do instead.", on: "scripted" },
    { id: "pipeline", text: "sudo anywhere in a pipeline refuses the call.", on: "scripted" },
    { id: "unsafe-python", text: "python3 -c code that calls os.system with a blocked command is refused with the unsafe-code text; code with a syntax error reaches the interpreter.", on: "scripted" },
    { id: "parts-to-rules", text: "With the feature mounted, the permission rules match each command of a line: with only echo * allowed, echo a && rm b asks.", on: "scripted" },
  ],
  /**
   * The plugin's root row.
   * @param {{ definition: object, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any>, families?: object[], declarations: (agent: object) => Record<string, object> }} input
   */
  compile({ definition, options, optionsFor, families = [], declarations }) {
    const agents = Object.fromEntries(definition.agents.map((agent) => {
      const own = optionsFor(agent);
      return [presetIdOf(agent.id), { commandBlocklist: own.commandBlocklist, codeSafetyScreen: own.codeSafetyScreen, declarations: declarations(agent) }];
    }));
    return {
      root: [{ id: "littlewhale-shell-command-policy", name: PLUGIN, config: { agents, blockedCommands: [...options.blockedCommands], fallback: presetIdOf(definition.agents[0].id), tools: declaredTools(definition, families) } }],
    };
  },
};
