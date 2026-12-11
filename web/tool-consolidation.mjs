// The tool library's consolidation to one tool per job (tools/consolidation.json, from engine/docs/provenance.md):
// what became of each tool file the library held before. Saved agents name their tools by library path, so the
// server moves an agent's paths to the tools that do their jobs now when it reads the agent, and a moved tool's path
// to where its file is now.
import { readFileSync } from "node:fs";

/**
 * @type {{ pending: {path: string, id: string, merges: string[]}[],
 *   tools: {path: string, id: string, decision: "kept" | "moved" | "merged" | "left-out", to?: string, into?: string[], note?: string, reason?: string}[] }}
 */
export const CONSOLIDATION = JSON.parse(readFileSync(new URL("../tools/consolidation.json", import.meta.url), "utf8"));

const byPath = new Map(CONSOLIDATION.tools.map((tool) => [tool.path, tool]));

/**
 * An agent's tool paths as they are now: a moved tool takes its new path, a merged tool becomes the tools that do
 * its job, a left-out tool is dropped, and every path is kept once, where it first appears. Paths the consolidation
 * does not name stay. A move is the same tool and is not a change to report.
 * @param {string[]} paths
 * @returns {{ tools: string[], changes: {path: string, id: string, decision: "merged" | "left-out", into?: string[], note?: string, reason?: string}[] }}
 *   `changes` names each path that was replaced or dropped, in order
 */
export function migrateToolPaths(paths) {
  const tools = [];
  const changes = [];
  const add = (path) => {
    if (!tools.includes(path)) tools.push(path);
  };
  for (const path of paths) {
    const tool = byPath.get(path);
    if (!tool || tool.decision === "kept") {
      add(path);
      continue;
    }
    if (tool.decision === "moved") {
      add(tool.to);
      continue;
    }
    const { decision, id, into, note, reason } = tool;
    if (decision === "merged") {
      into.forEach(add);
      changes.push({ path, id, decision, into, ...(note && { note }) });
    } else {
      changes.push({ path, id, decision, reason });
    }
  }
  return { tools, changes };
}
