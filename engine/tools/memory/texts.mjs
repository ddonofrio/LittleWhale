// The memory family's model-facing texts. Each tool's description is the body of its prompt file under
// prompts/littlewhale/tools (front matter and "Parameters" section left out), and its parameters its library file
// under tools/littlewhale/memory, as the agents family reads its own (tools/agents/texts.mjs). The texts of the
// tools' results and refusals are the swarm-shared-state feature's (features/swarm-shared-state/memory.mjs and
// context.mjs).
import { readFileSync } from "node:fs";
import { descriptionOf, parametersOf } from "../agents/texts.mjs";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** Each tool of the family, by id: its prompt file and its library file. */
export const LIBRARY = {
  memory_read: { prompt: "littlewhale/tools/memory-read.md", file: "tools/littlewhale/memory/memory-read.json" },
  memory_write: { prompt: "littlewhale/tools/memory-write.md", file: "tools/littlewhale/memory/memory-write.json" },
  memory_delete: { prompt: "littlewhale/tools/memory-delete.md", file: "tools/littlewhale/memory/memory-delete.json" },
  read_context: { prompt: "littlewhale/tools/read-context.md", file: "tools/littlewhale/memory/read-context.json" },
  write_context: { prompt: "littlewhale/tools/write-context.md", file: "tools/littlewhale/memory/write-context.json" },
  read_compacted_context: { prompt: "littlewhale/tools/read-compacted-context.md", file: "tools/littlewhale/memory/read-compacted-context.json" },
  write_compacted_context: { prompt: "littlewhale/tools/write-compacted-context.md", file: "tools/littlewhale/memory/write-compacted-context.json" },
  reset_context: { prompt: "littlewhale/tools/reset-context.md", file: "tools/littlewhale/memory/reset-context.json" },
  read_dialogue: { prompt: "littlewhale/tools/read-dialogue.md", file: "tools/littlewhale/memory/read-dialogue.json" },
};

/**
 * A tool's description and its parameters as DeepSeek Harness's `defineTool` takes them, read from the library.
 * @param {keyof typeof LIBRARY} id
 * @returns {{ description: string, parameters: Record<string, object> }}
 */
export function libraryTool(id) {
  const entry = LIBRARY[id];
  const description = descriptionOf(readFileSync(new URL(`prompts/${entry.prompt}`, ROOT), "utf8"));
  const { parameters } = JSON.parse(readFileSync(new URL(entry.file, ROOT), "utf8"));
  return { description, parameters: parametersOf(parameters) };
}

/**
 * Sent when a memory tool runs for an agent whose swarm no longer gives it the access the tool needs, such as a
 * subagent whose own swarm does not.
 * @param {string} toolId
 * @returns {string}
 */
export function noAccessText(toolId) {
  return `${toolId} is not available to you: your swarm does not give you that access to its memory.`;
}
