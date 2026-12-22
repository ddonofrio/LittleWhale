// The permission modes as base tables of the permission rules: each mode is the list of rules the permission-rules
// feature reads first, before an agent's own rules, so the three projects' models are one model. Plain functions of
// the mode and the declarations of the agent's tools (definition/arguments.mjs); plugin.mjs keeps each session's
// mode. Unsloth Studio's modes (AGPL-3.0, commit 2453070, studio/backend/state/tool_policy.py): `ask` asks about
// everything but the tools that never need approval, `auto` lets the risk classifier decide, `off` asks only about a
// shell that runs without OS isolation, `full` asks about nothing. DeepSeek Harness's read-only preset refuses what
// may change something; Kilo Code's rules are the `rules` mode, whose base table is empty.
import { CLASSIFY_IF_UNISOLATED, permissionOf } from "../permission-rules/rule.mjs";

/** The modes, in the order a form lists them. */
export const MODES = ["read-only", "ask", "auto", "rules", "off", "full"];

/**
 * The tools that never ask in the `ask` and `auto` modes: the agent's own notes, plans, and context. Unsloth Studio's
 * `never_needs_approval` (`update_memory`, `search_conversation`) mapped onto the tool library: `search_conversation`
 * is knowledge_search's conversation scope. A mode's rule covers a whole tool, so a knowledge_search of the files,
 * which reads only the agent's folder, does not ask either. An agent's task tools speak to its planner only.
 */
export const NEVER_GATED = ["memory_read", "memory_write", "todo_write", "get_context_info", "knowledge_search", "task_done", "task_cancel_request", "task_change_request", "leave_pending"];

/** The rule that matches every call. */
const ALL = (action) => ({ permission: "*", pattern: "*", action, source: "mode" });

/** One rule for every call of a tool. */
const TOOL = (tool, action) => ({ permission: permissionOf(tool), pattern: "*", action, source: "mode" });

/**
 * Refuses the calls of a tool that only reads unless it is given a file to write (definition/arguments.mjs, `writes`).
 * A call's subject is the path it names, or `*`, one character, when it names none: the pattern asks for two or more.
 */
const WRITING = (tool) => ({ permission: permissionOf(tool), pattern: "??*", action: "deny", source: "mode" });

/**
 * The base table of a mode, for an agent with these tools.
 * @param {string} mode
 * @param {Record<string, { readOnly?: boolean, commands?: string[], writes?: string[] }>} tools  the declarations of the agent's tools, by id
 * @returns {{ permission: string, pattern: string, action: string, source: string }[]}
 */
export function baseTable(mode, tools) {
  const ids = Object.keys(tools);
  switch (mode) {
    case "read-only":
      return [ALL("allow"), ...ids.filter((id) => !tools[id].readOnly).map((id) => TOOL(id, "deny")), ...ids.filter((id) => tools[id].readOnly && tools[id].writes?.length).map(WRITING)];
    case "ask":
      return [ALL("ask"), ...NEVER_GATED.filter((id) => ids.includes(id)).map((id) => TOOL(id, "allow"))];
    case "auto":
      return [ALL("classify"), ...ids.filter((id) => tools[id].readOnly || NEVER_GATED.includes(id)).map((id) => TOOL(id, "allow"))];
    case "off":
      return [ALL("allow"), ...ids.filter((id) => tools[id].commands?.length).map((id) => TOOL(id, CLASSIFY_IF_UNISOLATED))];
    case "full":
      return [ALL("allow")];
    default:
      return [];
  }
}

/**
 * The mode a session's log records last, folded from this feature's records.
 * @param {string | null} state
 * @param {{ type: string, data?: any } | null} record  a plugin record, or null for another event
 * @param {string} type  this feature's record type
 * @returns {string | null}
 */
export function foldMode(state, record, type) {
  if (record?.type !== type || record.data?.kind !== "mode" || !MODES.includes(record.data.mode)) return state;
  return record.data.mode;
}
