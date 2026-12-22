// The tool-call-timeout feature: how long one tool call may run before it is stopped and the model told so. The
// limit is the smaller of the harness's `toolTimeout` and the tool's own declared `timeoutMs`. The rule is rule.mjs;
// plugin.mjs applies it around every tool call, but those that end at a wait of their own (the long-commands feature).
import { waitingTools } from "../long-commands/rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "tool-call-timeout",
  title: "Tool call time limit",
  summary: "How long one tool call may run before it is stopped and the model reads that it timed out.",
  options: [
    {
      id: "toolTimeout",
      kind: "number",
      min: 1,
      max: 86400,
      unlimited: true,
      label: "Tool call time limit",
      help: "Seconds a tool call may run before it is stopped; the model reads that it timed out and the turn goes on. A tool with a shorter limit of its own keeps it. A subagent launch has no time limit: it lasts as long as the subagent works. Neither has a shell command while Long commands is on: its call gives the turn back by itself. No limit lets a call that never returns, such as a server started in the foreground, hold the turn forever.",
      presets: { littlewhale: 300, deepseek: null, kilo: null, unsloth: 300 },
      from: {
        deepseek: "timeout-policy: only tools that declare timeoutMs",
        kilo: "none in the loop: each tool keeps its own",
        unsloth: "tool_call_timeout (300 s; 9999 is none)",
      },
    },
  ],
  behaviors: [
    { id: "times-out", text: "A tool call that runs past the limit is stopped and returns an error result saying it timed out, with the code TOOL_TIMEOUT; the turn goes on.", on: "scripted" },
    { id: "tool-limit-applies", text: "A tool that declares a shorter time limit of its own times out at that limit.", on: "scripted" },
    { id: "no-limit-runs-on", text: "With no limit, a tool that declares none runs until it returns.", on: "scripted" },
    { id: "delegated-work-unlimited", text: "A call that lasts as long as another agent's work, a subagent launch or continuation, is never timed out, whether the subagent works past the limit or waits for its place.", on: "scripted" },
    { id: "outage-not-counted", text: "The time a call waits for the provider of a model it asked is not counted: a call that outlives its limit only for that completes.", on: "scripted" },
    { id: "cancel-is-aborted", text: "A call the user cancels before its limit ends as aborted, not as timed out.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with the limit in seconds and the tools it does not hold for.
   * @param {{ definition: { options: Record<string, any> }, options: { toolTimeout: number | null } }} input
   */
  compile({ definition, options }) {
    return { root: [{ id: "littlewhale-tool-call-timeout", name: PLUGIN, config: { toolTimeout: options.toolTimeout ?? null, unlimited: waitingTools(definition.options) } }] };
  },
};
