// The platform baseline every node starts from: which rows of DeepSeek Harness's `sdk` profile the patch turns off,
// how the platform rows are pointed at the environment, the engine's own runtime rows, and one agent preset per
// agent. It knows no feature or family by name; their rows are merged in index.mjs. Pure: it builds values and
// touches no file. Ported from web/runtime/dsh-patch.mjs (`ROOT_TOOL_ROWS`, the presets, the lead).

/** The engine's runtime plugins, by row id, as the file URLs the patch names. */
export const RUNTIME_PLUGINS = {
  "littlewhale-bridge": new URL("../runtime/bridge.mjs", import.meta.url).href,
  "littlewhale-health": new URL("../runtime/health.mjs", import.meta.url).href,
  "littlewhale-headers": new URL("../runtime/headers.mjs", import.meta.url).href,
  "littlewhale-live": new URL("../runtime/live.mjs", import.meta.url).href,
  "littlewhale-lead": new URL("../runtime/lead.mjs", import.meta.url).href,
  "littlewhale-services": new URL("../runtime/services.mjs", import.meta.url).href,
  "littlewhale-fork": new URL("../runtime/fork.mjs", import.meta.url).href,
  "littlewhale-late-tools": new URL("../runtime/late-tools.mjs", import.meta.url).href,
};

/** The tool executor of every agent preset (runtime/tool-surface.mjs). */
export const TOOL_SURFACE_PLUGIN = new URL("../runtime/tool-surface.mjs", import.meta.url).href;

/**
 * Rows of the `sdk` profile that do something no feature asked for, turned off so that a node does only what its
 * definition says. Each names, after it, the feature or tool family that turns it back on (or why none will).
 */
export const OPTIONAL_ROWS = [
  ["tool-plugin-manager", "none: agents do not install DeepSeek Harness plugins"],
  ["tool-bash", "the shell family, in each agent's preset"],
  ["tool-pwsh", "the shell family, in each agent's preset"],
  ["tool-jobs", "the shell family (background-jobs)"],
  ["tool-fs", "the files family, in each agent's preset"],
  ["tool-fs-search", "the files family, in each agent's preset"],
  ["agent-instructions", "project-instructions"],
  ["skill-filesystem", "skills"],
  ["tool-skill", "skills"],
  ["upstream-skills", "skills"],
  ["skill-office", "skills"],
  ["command-goal", "goal-mode"],
  ["tool-goal", "goal-mode"],
  ["goal-round-driver", "goal-mode"],
  ["plan-mode", "plan-mode"],
  ["compaction-basic", "summary-compaction"],
  ["command-compact", "summary-compaction"],
  ["tool-result-pruner", "tool-result-pruning"],
  ["image-offload", "media-in-context"],
  ["tool-subagent-control", "the agents family (agent-messaging)"],
  ["tool-subagent", "the agents family (subagents)"],
  ["tool-subagent-fork", "the agents family (subagents)"],
  ["workflow-ptc", "the agents family (workflow)"],
  ["tool-workflow", "the agents family (workflow)"],
  ["tool-agent-team", "the agents family"],
  ["tool-todo", "the planning family (todo-list)"],
  ["tool-web", "the web family"],
  ["tool-schedule", "the schedule family (scheduling)"],
  ["tool-ask-user", "the ask-user family, in each agent's preset"],
  ["present", "the render family"],
  ["deliverable-file-references", "the render family"],
  ["tool-office", "the media family"],
  ["office-kit", "the media family"],
  ["workspace-dependencies", "the code family"],
  ["action-cards", "none: recommendation blocks belong to DeepSeek Harness's own interface"],
  ["repeat-tool-reminder", "repeated-calls"],
  ["llm-retry", "model-request-retry"],
  ["time-context", "date-time"],
  ["spill-policy", "tool-result-limits"],
  ["session-title", "session-titles"],
  ["timeout-policy", "tool-call-timeout"],
  ["file-reference-local", "attachments-in-context"],
];

/**
 * Prompt text with every `{{` broken, since DeepSeek Harness's system prompt reads `{{name}}` as a variable.
 * @param {string} text
 * @returns {string}
 */
export function literalPrompt(text) {
  return text.replaceAll("{{", "{​{");
}

/**
 * The id of an agent's preset.
 * @param {string} agentId
 * @returns {string}
 */
export function presetId(agentId) {
  return `lw-${agentId}`;
}

/**
 * The rows that turn off the optional rows and point the platform rows at the environment: the model routes, the
 * system prompt's own additions, the sandbox's workspace, the file sandbox, the shell, and each session's
 * working directory.
 * @param {{ routes: Record<string, object>, environment: string }} input
 * @returns {object[]}
 */
export function platformRows({ routes, environment }) {
  return [
    ...OPTIONAL_ROWS.map(([id]) => ({ id, disabled: true })),
    { id: "llm-pi-ai", config: { providers: routes } },
    // The persona is each agent's prompt (its preset); the harness identity and the runtime context (environment-context) are features' to add.
    { id: "system-prompt", config: { personaPrefix: "", includeHarnessIdentity: false, includeRuntimeContext: false } },
    { id: "sandbox-policy", config: { mode: "workspace-write", workspaceRoot: environment } },
    { id: "fs-sandbox", config: { cwd: environment } },
    { id: "bash-sandbox", config: { timeoutMs: 60000, cwd: environment } },
    { id: "pwsh-sandbox", config: { cwd: environment } },
    { id: "working-directory", config: { defaultDirectory: environment } },
  ];
}

/**
 * An agent's preset row: its prompt as persona, the tool surface, then the rows features and families give it.
 * @param {import("../definition/types.mjs").Agent} agent
 * @param {{ surface: Record<string, { from: string }>, executor?: Record<string, unknown>, rows: object[] }} parts  `executor`:
 *   settings features give the agent's tool executor, beside its surface
 * @returns {object}
 */
export function presetRow(agent, { surface, executor = {}, rows }) {
  const id = presetId(agent.id);
  return {
    id: `preset-${id}`,
    name: "@deepseek-ai/dsh-agent-preset",
    config: {
      id,
      name: agent.name,
      description: agent.toolDescription || agent.description || agent.name,
      plugins: [
        { id: "persona", name: "@deepseek-ai/dsh-persona", config: { prefix: literalPrompt(agent.prompt.trim() || `You are ${agent.name}.`) } },
        { id: "littlewhale-tool-surface", name: TOOL_SURFACE_PLUGIN, config: { ...executor, tools: surface } },
        ...rows,
      ],
    },
  };
}

/**
 * The engine's runtime rows, inserted before the presets: the bridge, the health report, the request labels, the
 * live stream, the preset registry whose default is the lead's preset, the services (runtime/services.mjs), the
 * branching of a saved session (runtime/fork.mjs), and the tools of a request after a compaction (runtime/late-tools.mjs).
 * @param {{ paths: object, lead: string, presets: Record<string, { agentId: string, name: string }>, expected: { rows: string[], presets: string[] },
 *   services?: Record<string, object> }} input  `services`: where each service of the definition is reached (compile/providers.mjs `serviceRoutes`)
 * @returns {{ before: object[], after: object[] }}  rows before the presets, and the lead row after them
 */
export function runtimeRows({ paths, lead, presets, expected, services = {} }) {
  return {
    before: [
      { id: "littlewhale-bridge", name: RUNTIME_PLUGINS["littlewhale-bridge"], config: { paths } },
      { id: "littlewhale-health", name: RUNTIME_PLUGINS["littlewhale-health"], config: expected },
      { id: "littlewhale-headers", name: RUNTIME_PLUGINS["littlewhale-headers"] },
      { id: "littlewhale-live", name: RUNTIME_PLUGINS["littlewhale-live"], config: { presets } },
      { id: "agent-preset-registry", name: "@deepseek-ai/dsh-agent-preset-registry", config: { default: lead } },
      { id: "littlewhale-services", name: RUNTIME_PLUGINS["littlewhale-services"], config: { services } },
      { id: "littlewhale-fork", name: RUNTIME_PLUGINS["littlewhale-fork"] },
      { id: "littlewhale-late-tools", name: RUNTIME_PLUGINS["littlewhale-late-tools"] },
    ],
    after: [{ id: "littlewhale-lead", name: RUNTIME_PLUGINS["littlewhale-lead"], config: { preset: lead } }],
  };
}
