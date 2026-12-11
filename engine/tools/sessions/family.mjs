// The sessions family: tools that let an agent look at past sessions and their events, on DeepSeek Harness's own
// `tool-session-list` (`list_session`, `list_workspace`) and experimental `tool-session-query` (the five
// `session_*` tools). They run in the agent's preset inside a group that holds the family's own session index
// (`dsh-session-query-sqlite`), with full-text search on, which the platform's index keeps off.
import { dshPluginURL } from "../../runtime/dsh.mjs";

/** The tools `tool-session-list` registers. */
export const LIST_TOOLS = ["list_session", "list_workspace"];

/** The tools `tool-session-query` registers. */
export const QUERY_TOOLS = ["session_search", "session_trace", "session_event_read", "session_event_search", "session_event_trace"];

/** The group's id in an agent's preset. */
export const GROUP_ID = "lw-sessions";

/**
 * The rows of an agent's preset for its session tools: an isolated session index kept in memory, which searches from
 * the first search on unless `search` is false (the session-store feature's `sessionSearch`), and the tool plugins
 * the tools come from.
 * @param {string[]} tools
 * @param {string} [vendor]  the DeepSeek Harness folder, for packages a preset row cannot name by their bare name
 * @param {{ search?: boolean }} [options]
 * @returns {object[]}
 */
export function sessionRows(tools, vendor, { search = true } = {}) {
  const config = [{ id: "lw-session-index", name: "@deepseek-ai/dsh-session-query-sqlite", config: { path: ":memory:", openAt: search ? "first-search" : "never" } }];
  if (LIST_TOOLS.some((id) => tools.includes(id))) config.push({ id: "lw-tool-session-list", name: dshPluginURL("session-query/tool-session-list", vendor) });
  if (QUERY_TOOLS.some((id) => tools.includes(id))) config.push({ id: "lw-tool-session-query", name: "@deepseek-ai/dsh-tool-session-query" });
  return [{ id: GROUP_ID, name: "cordis:group", group: true, isolate: { sessionQuery: true }, config }];
}

export default {
  id: "sessions",
  title: "Past sessions",
  tools: [
    { id: "list_session", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "list_workspace", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "session_search", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "invalid-arguments", on: "scripted" }, { id: "boundary", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "session_trace", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "session_event_read", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "session_event_search", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "session_event_trace", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "live", on: "live" }] },
  ],
  /**
   * The rows of one agent's preset for the session tools it has. With the session-store feature mounted, its
   * `sessionSearch` says whether they search text.
   * @param {{ tools: string[], vendor?: string, options?: Record<string, Record<string, unknown>> }} input
   */
  compile({ tools, vendor, options }) {
    const search = options?.["session-store"]?.sessionSearch !== false;
    return { preset: sessionRows(tools, vendor, { search }), surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
