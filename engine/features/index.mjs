// The harness's features, in the order a client shows them. A feature is one harness behavior with its options:
// a folder here with a `feature.mjs` that declares it (see engine/DEVELOPMENT.md, "Adding a feature"). The option
// registry, the presets, the compiled runtime, and the list of equivalence classes are all drawn from this list.
//
// `FEATURE_GROUPS` is the only list to edit: a feature is added by listing its id under the group a client shows it
// in. An id whose folder does not exist yet is skipped, so ids may be listed before their modules are written; a
// folder whose `feature.mjs` fails to load, or declares another id, stops the engine with an error naming it.
//
// The order is the order of the gateway's transforms over a request (gateway/transforms.mjs). A transform that
// changes which tools a request offers comes before those that read them: tool-aliases, which leaves out the tools
// an alias replaces, is listed before text-tool-calls and tool-call-repair, which run or repair only calls of the
// tools the request offers, so they see the request as the model does. The order of the runtime's hooks is not set
// here: a plugin whose `apply` waits registers its hooks when it is done.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The features, by folder name, under the group a client shows them in, both in the order shown. */
export const FEATURE_GROUPS = [
  { id: "turns", title: "Turns", features: ["turn-lifecycle", "step-limit", "tool-call-caps", "tool-call-parallelism", "tool-call-timeout", "long-commands", "tool-presentation"] },
  { id: "tool-calls", title: "Tool calls", features: ["tool-aliases", "strict-tools", "text-tool-calls", "tool-call-repair", "output-sanitizer", "malformed-call-breaker", "repeated-calls", "tool-result-notes", "nudges"] },
  {
    id: "model",
    title: "Model",
    features: [
      "sampling", "reasoning", "output-token-cap", "output-cut-recovery", "abnormal-finish", "structured-output", "model-request-retry", "stream-timeouts",
      "offline-wait", "provider-connections", "auxiliary-model",
    ],
  },
  {
    id: "context",
    title: "Context",
    features: [
      "token-budget", "compaction-triggers", "compaction-strategy", "summary-compaction", "rolling-drop", "checkpoint-reset", "verbatim-tail",
      "instruction-pins", "tool-result-limits", "tool-result-pruning", "tool-argument-elision", "compaction-limits-and-refusals",
      "continue-after-compaction", "conversation-archive", "media-in-context", "attachments-in-context", "knowledge-injection",
    ],
  },
  {
    id: "prompt",
    title: "Prompt",
    features: [
      "system-prompt-assembly", "environment-context", "date-time", "project-instructions", "tool-guidance", "tool-texts", "skills", "memory",
      "conversation-reminders", "reminders", "untrusted-content",
    ],
  },
  { id: "permissions", title: "Permissions", features: ["permission-modes", "permission-rules", "environment", "risk-classifier", "approval-flow"] },
  { id: "safety", title: "Safety", features: ["os-sandbox", "shell-command-policy", "process-environment", "network-egress", "secret-redaction", "read-before-edit"] },
  { id: "files", title: "Files", features: ["file-history-revert", "edit-feedback", "lifecycle-hooks", "project-workspace"] },
  {
    id: "agents",
    title: "Agents",
    features: ["agent-definition", "subagents", "agent-messaging", "swarm-shared-state", "user-questions", "todo-list", "plan-mode", "goal-mode"],
  },
  { id: "smart", title: "Smart", features: ["smart-planner", "task-chronometer"] },
  {
    id: "integrations",
    title: "Integrations",
    features: ["mcp", "client-tools", "scheduling", "background-jobs", "web-search", "pull-requests", "computer-use-policy", "browser-agent-policy", "deep-research-mode"],
  },
  { id: "sessions", title: "Sessions", features: ["session-store", "session-titles", "cost-accounting"] },
];

/** The features, by folder name, in the order a client shows them. */
export const FEATURE_IDS = FEATURE_GROUPS.flatMap((group) => group.features);

/**
 * The group a client shows a feature in.
 * @param {string} featureId
 * @returns {{ id: string, title: string } | null}  null for a feature this list does not hold, such as one a client added
 */
export function groupOf(featureId) {
  const group = FEATURE_GROUPS.find((item) => item.features.includes(featureId));
  return group ? { id: group.id, title: group.title } : null;
}

/**
 * Load the declaration of every listed feature whose folder exists.
 * @param {string[]} ids
 * @param {string | URL} [base]  the folder holding one folder per id; this one by default
 * @returns {Promise<import("../definition/types.mjs").Feature[]>}
 */
export async function loadFeatures(ids, base = new URL("./", import.meta.url)) {
  const loaded = [];
  for (const id of ids) {
    const folder = new URL(`./${id}/`, base);
    if (!existsSync(fileURLToPath(folder))) continue;
    const file = new URL("feature.mjs", folder);
    let module;
    try {
      module = await import(file.href);
    } catch (error) {
      throw new Error(`The feature "${id}" could not be loaded from ${fileURLToPath(file)}: ${error?.message ?? error}`, { cause: error });
    }
    const feature = module.default;
    if (!feature || feature.id !== id) {
      throw new Error(`The feature in ${fileURLToPath(file)} declares the id ${JSON.stringify(feature?.id)}; its folder says "${id}". Make them the same.`);
    }
    loaded.push(feature);
  }
  return loaded;
}

/** @type {import("../definition/types.mjs").Feature[]} */
export const features = await loadFeatures(FEATURE_IDS);
