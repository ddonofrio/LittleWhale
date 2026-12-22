// The knowledge family's Cordis plugin, mounted in an agent's preset: it registers `knowledge_search` and `embed`,
// as the agent has them, over the knowledge index (`littlewhaleKnowledge`, service.mjs). A files search brings the
// index of the environment up to date first, then searches it; a conversation search is the conversation-archive
// feature's (`littlewhaleArchive`), which knows the agent's archive and the room its context has left. Given only
// the conversation scope (`scopes`), as the conversation-archive feature mounts it for an agent that does not list
// the tool, knowledge_search is offered from the agent's first compaction on, in the very request that follows it
// (runtime/late-tools.mjs), and stays: before it there is nothing to search, and that request is read anew anyway.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { embedProblem, embedResult } from "./embed.mjs";
import { searchPrefix } from "./files.mjs";
import { FILES_SCOPE } from "./service.mjs";
import { ARCHIVE_UNAVAILABLE, EMBED_PARAMETERS, embedDescription, EMPTY_QUERY, missingFolderText, OUTSIDE, renderFileChunks, scopeText, SCOPES, searchDescription, searchParameters } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-knowledge-tools";

/** The tool registry and the knowledge index. */
export const inject = ["tools", "littlewhaleKnowledge"];

/** A files search's passages: by default and at most (Unsloth Studio `TOP_K_HYBRID`, `_MAX_KNOWLEDGE_SEARCH_TOP_K`). */
export const FILES_TOP_K = { fallback: 10, max: 50 };

/**
 * A requested count within its cap, or the default when none was asked for.
 * @param {unknown} value
 * @param {{ fallback: number, max: number }} caps
 * @returns {number}
 */
export function clampTopK(value, { fallback, max }) {
  return Number.isInteger(value) && value > 0 ? Math.min(value, max) : fallback;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[], scopes?: string[] }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const knowledge = ctx.littlewhaleKnowledge;
  const scopes = (config.scopes ?? SCOPES).filter((scope) => SCOPES.includes(scope));
  const failure = (code, message) => new HarnessError(message, code);
  const output = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };

  /** A search of the environment's files. */
  async function searchFiles({ query, path, top_k: topK }, exec) {
    const prefix = searchPrefix(knowledge.folder, path);
    if (prefix === null) throw failure("OUTSIDE", OUTSIDE);
    if (prefix) {
      const info = await stat(join(knowledge.folder, prefix)).catch(() => null);
      if (!info?.isDirectory()) throw failure("NO_FOLDER", missingFolderText(prefix));
    }
    await knowledge.syncFiles({ signal: exec.signal });
    const hits = await knowledge.search(FILES_SCOPE, query, { topK: clampTopK(topK, FILES_TOP_K), pathPrefix: prefix || null, signal: exec.signal });
    return renderFileChunks(hits.map((hit) => ({ text: hit.text, source: hit.path ?? hit.name, startLine: hit.startLine, endLine: hit.endLine })));
  }

  if (config.tools.includes("knowledge_search")) {
    const onlyConversation = scopes.length === 1 && scopes[0] === "conversation";
    ctx.tools.register(
      defineTool({
        name: "knowledge_search",
        description: searchDescription(scopes),
        parameters: searchParameters(scopes),
        output,
        isConcurrencySafe: () => true,
        async execute(args, exec) {
          const query = String(args?.query ?? "").trim();
          if (!query) throw failure("EMPTY_QUERY", EMPTY_QUERY);
          const scope = args?.scope ?? scopes[0];
          if (!scopes.includes(scope)) throw failure("SCOPE", scopeText(scope, scopes));
          if (scope === FILES_SCOPE) return await searchFiles({ ...args, query }, exec);
          const archive = ctx.get("littlewhaleArchive");
          if (!archive || !exec.agent || !archive.searchable(exec.agent)) throw failure("UNAVAILABLE", ARCHIVE_UNAVAILABLE);
          return await archive.searchText(exec.agent, query, args?.top_k, exec.signal);
        },
      }),
      onlyConversation ? { when: ({ agent }) => Boolean(ctx.get("littlewhaleArchive")?.compacted(agent)) } : {},
    );
  }

  if (config.tools.includes("embed")) {
    ctx.tools.register(
      defineTool({
        name: "embed",
        description: embedDescription(),
        parameters: EMBED_PARAMETERS,
        output,
        isConcurrencySafe: () => true,
        async execute(args, exec) {
          const problem = embedProblem(args ?? {});
          if (problem) throw failure("INVALID", problem);
          const texts = args.query ? [...args.texts, args.query] : args.texts;
          let embedded;
          try {
            embedded = await knowledge.embed(texts, { signal: exec.signal, model: args.model || undefined, session: exec.agent?.session?.id });
          } catch (error) {
            if (exec.signal?.aborted) throw error;
            throw failure("EMBED_FAILED", String(error?.message ?? error));
          }
          return JSON.stringify(embedResult(args, embedded));
        },
      }),
    );
  }
}
