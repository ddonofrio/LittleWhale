// The knowledge family: `knowledge_search`, LittleWhale's own search of what an agent can look things up in (the
// files of its folder, documents given with messages among them, and, with the conversation-archive feature, the
// turns compaction removed from its conversation), and `embed`, ported from Unsloth Studio, which turns texts into
// vectors or ranks them by meaning. Both run on the knowledge index (service.mjs, `littlewhaleKnowledge`, a root
// row every user of the index gives identically) and the tools' plugin (plugin.mjs) in the agent's preset. `embed`
// needs the definition's `embeddings` service; `knowledge_search` searches by words without one, and by meaning too
// with one.
import { join } from "node:path";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The knowledge index's plugin's file URL. */
export const SERVICE_PLUGIN = new URL("./service.mjs", import.meta.url).href;

/** The row id of the knowledge index at the root. */
export const SERVICE_ROW = "littlewhale-knowledge";

/** The row id of the tools' plugin in an agent's preset. */
export const TOOLS_ROW = "littlewhale-knowledge-tools";

/** The file of a node's knowledge index, in its node folder. */
export const DATABASE = "knowledge.sqlite";

/**
 * The root row of the knowledge index. Every feature and family that uses the index gives this same row, from the
 * definition and the node's paths alone, so compile mounts it once.
 * @param {{ services?: Record<string, unknown> }} definition
 * @param {{ environment: string, node: string }} paths
 * @returns {{ id: string, name: string, config: { folder: string, database: string, dense: boolean } }}
 */
export function knowledgeRow(definition, paths) {
  return { id: SERVICE_ROW, name: SERVICE_PLUGIN, config: { folder: paths.environment, database: join(paths.node, DATABASE), dense: Boolean(definition?.services?.embeddings) } };
}

/**
 * The preset row that registers the family's tools for one agent.
 * @param {string[]} tools
 * @param {{ scopes?: string[], id?: string }} [options]  `scopes`: the scopes knowledge_search offers, every scope by
 *   default; `id`: the row's id, the family's own by default
 * @returns {object}
 */
export function toolsRow(tools, { scopes, id = TOOLS_ROW } = {}) {
  return { id, name: PLUGIN, config: { tools: [...tools], ...(scopes ? { scopes: [...scopes] } : {}) } };
}

const VALID = { id: "valid", on: "scripted" };
const LIVE = { id: "live", on: "live" };

export default {
  id: "knowledge",
  title: "Knowledge",
  tools: [
    {
      id: "knowledge_search",
      readOnly: true,
      paths: ["path"],
      classes: [
        VALID,
        // A parameter group: `path`, a folder of the environment to search in.
        { id: "path", on: "scripted" },
        // A parameter group: `scope: "conversation"`, the turns compaction removed (conversation-archive).
        { id: "conversation", on: "scripted" },
        // Searching by meaning too, with the definition's embeddings service.
        { id: "dense", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A folder that does not exist, and a conversation scope with no archive.
        { id: "failure", on: "scripted" },
        // A path outside the environment.
        { id: "boundary", on: "scripted" },
        // top_k past its cap.
        { id: "limits", on: "scripted" },
        LIVE,
      ],
    },
    {
      id: "embed",
      readOnly: true,
      needs: { service: "embeddings" },
      classes: [
        VALID,
        // A parameter group: `query`, which ranks the texts instead of returning vectors.
        { id: "query", on: "scripted" },
        // No embeddings service: the tool is not offered, and a note says why.
        { id: "unavailable", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // The provider's error.
        { id: "failure", on: "scripted" },
        // More texts than the cap.
        { id: "limits", on: "scripted" },
        LIVE,
      ],
    },
  ],
  /**
   * The knowledge index at the root, and the tools' row in the agent's preset.
   * @param {{ definition: import("../../definition/types.mjs").Definition, tools: string[], paths: { environment: string, node: string } }} input
   */
  compile({ definition, tools, paths }) {
    return {
      root: [knowledgeRow(definition, paths)],
      preset: [toolsRow(tools)],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
