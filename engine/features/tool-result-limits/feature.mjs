// The tool-result-limits feature: how much of one tool result an agent's model reads. A result over the agent's
// limits is cut, its whole text is saved to a file inside the environment, and the model is told where that file
// is and how to read the rest with the tools it has. The rules are rules.mjs, the files spill.mjs; plugin.mjs
// applies them in the runtime and provides the fit-to-room service.
import { agentModels, presetIdOf } from "../provider-connections/agent-models.mjs";
import { placementOf } from "../nudges/notices.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The tools an agent has that matter to the continuation hint.
 * @param {{ tools: string[] }} agent
 * @param {string} platform
 * @returns {import("./rules.mjs").Readers}
 */
export function readersOf(agent, platform) {
  const tools = agent.tools ?? [];
  return { read: tools.includes("read"), bash: tools.includes("bash") && platform !== "win32", subagent: tools.includes("subagent") || tools.includes("subagent_fork") };
}

/**
 * An agent's limits, from its options.
 * @param {Record<string, unknown>} options
 * @returns {import("./rules.mjs").Limits}
 */
export function limitsOf(options) {
  return {
    maxSize: options.toolResultMaxSize,
    unit: options.toolResultSizeUnit,
    maxLines: options.toolResultMaxLines,
    windowPercent: options.toolResultMaxWindowPercent,
    fitToRoom: options.fitResultToRoom,
    keeps: options.truncationKeeps,
    hint: options.continuationHint,
  };
}

export default {
  id: "tool-result-limits",
  title: "Tool result limits",
  summary: "How much of one tool result the model reads; the rest is saved to a file in the environment, and the model is told how to read it.",
  options: [
    {
      id: "toolResultMaxSize",
      kind: "number",
      min: 1,
      max: 100_000_000,
      unlimited: true,
      perAgent: true,
      label: "Largest tool result",
      help: "The most of one tool result the model reads, notice included, in the unit below. The rest is saved to a file in the environment that the model is told how to read. No limit still cuts every result at 256,000 characters. read is not cut by it: it bounds itself.",
      presets: { littlewhale: 4000, deepseek: 12500, kilo: 51200, unsloth: 16000 },
      from: { deepseek: "spill-policy maxInlineTokens (12,500)", kilo: "tool_output.max_bytes (MAX_BYTES, 51,200)", unsloth: "tool_result_max_chars (16,000)" },
    },
    {
      id: "toolResultSizeUnit",
      kind: "select",
      perAgent: true,
      label: "Size unit",
      help: "What the largest tool result is counted in. Tokens are estimated at four characters each.",
      choices: [
        { id: "tokens", label: "Tokens", help: "Estimated tokens, as the context window counts them." },
        { id: "chars", label: "Characters", help: "Characters of text." },
        { id: "bytes", label: "Bytes", help: "Bytes of UTF-8." },
      ],
      presets: { littlewhale: "tokens", deepseek: "tokens", kilo: "bytes", unsloth: "chars" },
      from: { deepseek: "estimated tokens", kilo: "bytes", unsloth: "characters" },
    },
    {
      id: "toolResultMaxLines",
      kind: "number",
      min: 1,
      max: 1_000_000,
      unlimited: true,
      perAgent: true,
      advanced: true,
      label: "Most lines of a tool result",
      help: "The most lines of one tool result the model reads; the notice is not counted. read is not cut by it.",
      presets: { littlewhale: null, deepseek: null, kilo: 2000, unsloth: null },
      from: { kilo: "tool_output.max_lines (MAX_LINES, 2,000)" },
    },
    {
      id: "toolResultMaxWindowPercent",
      kind: "slider",
      min: 1,
      max: 100,
      perAgent: true,
      advanced: true,
      label: "Largest share of the window (%)",
      help: "No tool result takes more than this share of the model's context window (at four characters a token, and never below 2,000 characters), whatever the largest size says. It applies when the model's window is known.",
      presets: { littlewhale: 25, deepseek: 100, kilo: 100, unsloth: 35 },
      from: { unsloth: "_PAGE_CONTEXT_SHARE (0.35) in _result_char_budget" },
    },
    {
      id: "fitResultToRoom",
      kind: "toggle",
      perAgent: true,
      label: "Fit results to the room left",
      help: "Cut a result to the room left in the context window as well, estimated from the last answer and halved since it is an estimate. With no room at all the result is a one-line stub that says where the whole result is.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "_fit_result_to_room and the priced room of _dense_char_limit" },
    },
    {
      id: "truncationKeeps",
      kind: "select",
      perAgent: true,
      advanced: true,
      label: "Part kept",
      help: "Which part of a cut result the model reads.",
      choices: [
        { id: "head", label: "Start", help: "The start, cut on a line break." },
        { id: "tail", label: "End", help: "The end, where a log's last error is." },
        { id: "headAndTail", label: "Start and end", help: "Half from the start and half from the end, with [...] between." },
        { id: "toolDefault", label: "By tool", help: "The end of a shell command's output, the start of any other result." },
      ],
      presets: { littlewhale: "headAndTail", deepseek: "headAndTail", kilo: "toolDefault", unsloth: "head" },
      from: { deepseek: "spill-policy keeps head and tail", kilo: "direction: head, tail for the shell", unsloth: "_head_whole_lines" },
    },
    {
      id: "continuationHint",
      kind: "select",
      perAgent: true,
      advanced: true,
      label: "How to read the rest",
      help: "What the notice after a cut result tells the model to do to read the rest of it.",
      choices: [
        { id: "readTool", label: "Read tool", help: "DeepSeek Harness's notice: use read with offset and limit, or grep the file." },
        { id: "delegate", label: "Delegate", help: "Kilo Code's notice: an agent that can launch a subagent is told to have one process the file; another is told to use grep and read." },
        { id: "exactCommand", label: "Exact call", help: "Unsloth Studio's notice: the exact read call, or sed command, that shows the next part." },
      ],
      presets: { littlewhale: "exactCommand", deepseek: "readTool", kilo: "delegate", unsloth: "exactCommand" },
      from: { deepseek: "spill-local retrievalHint", kilo: "truncate.ts hint by the task permission", unsloth: "the sed -n / tail -c resume command of _truncate" },
    },
  ],
  behaviors: [
    { id: "head-and-tail-within-size", text: "A 30,000-token result under 12,500 tokens and headAndTail is head, [...], and tail, notice included within 12,500 tokens, and the saved file holds the whole result.", on: "scripted" },
    { id: "line-limit-head", text: "2,500 lines under a 2,000-line limit keeping the head are the first 2,000 lines and a notice that 500 lines were truncated.", on: "scripted" },
    { id: "tool-default-direction", text: "Under toolDefault a shell result keeps its last lines and another tool's result its first.", on: "scripted" },
    { id: "window-share", text: "With an 8,192-token window and 35%, no result is longer than 11,468 characters, whatever the size limit.", on: "scripted" },
    { id: "zero-room-stub", text: "With fitResultToRoom and about 50 tokens of room, a result is the stub naming its size and saved file, followed by the no-room note.", on: "scripted" },
    { id: "exact-next-page", text: "Under exactCommand the notice names the exact read call for the next lines of the saved file.", on: "scripted" },
    { id: "delegate-needs-subagent", text: "Under delegate, only an agent that can launch a subagent is told to delegate; another is told to use grep and read.", on: "scripted" },
    { id: "read-exempt", text: "A read result is not cut by the size, line, or window limits.", on: "scripted" },
    { id: "hard-cap", text: "A 300,000-character result of any tool is cut to 256,000 characters, with no size limit.", on: "scripted" },
    { id: "spill-readable", text: "The saved file of a cut result is inside the environment, and read on the path the notice names succeeds.", on: "scripted" },
    { id: "continuation-works", text: "The call the notice names, made as written, returns the next part of the result.", on: "scripted" },
    { id: "model-receives-cut", text: "The tool message of the next request is the cut text and its notice, not the tool's whole result.", on: "scripted" },
    { id: "under-limits-unchanged", text: "A result under every limit reaches the model exactly as the tool rendered it.", on: "scripted" },
    { id: "shell-spill-inside", text: "A shell command whose output its own cap cut names a full-output file inside the environment.", on: "scripted" },
    { id: "small-model-follows-hint", text: "A live small model with bash and read, asked for a fact in the cut part of a command's output, finds it by following the notice, under each continuationHint.", on: "live" },
  ],
  /**
   * The root row of the plugin: the environment, where notices go, each agent's limits and readers by preset, and
   * every agent's models (for their windows).
   * @param {{ definition: object, optionsFor: (agent: object) => Record<string, unknown>, paths: { environment: string }, platform: string, routes: Record<string, string> }} input
   */
  compile({ definition, optionsFor, paths, platform, routes }) {
    const agents = Object.fromEntries(
      definition.agents.map((agent) => [presetIdOf(agent.id), { agentId: agent.id, limits: limitsOf(optionsFor(agent)), readers: readersOf(agent, platform) }]),
    );
    return {
      root: [
        {
          id: "littlewhale-tool-result-limits",
          name: PLUGIN,
          config: { environment: paths.environment, placement: placementOf(definition), agents, models: agentModels(definition, routes) },
        },
      ],
    };
  },
};
