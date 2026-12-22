// The knowledge family's model-facing texts: the tools' descriptions and parameters, read from the prompt and tool
// libraries, and every text a search returns. knowledge_search's description is its prompt file's body; an agent
// whose knowledge_search searches only its conversation gets the first and the conversation paragraphs. embed's
// description is Unsloth Studio's, from the vendored prompt library.
//
// Ported texts, from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/rag/tool.py (`_format`'s chunk
// blocks and empty result, `CONVERSATION_RECALL_HEADER`, `format_conversation_recall`) and
// studio/backend/core/inference/tools.py (`_search_conversation`'s and `_search_knowledge_base`'s messages); from
// Kilo Code (MIT, commit 7c44bcc): packages/opencode/src/kilocode/tool/semantic-search.ts (the path check's message).
import { readFileSync } from "node:fs";
import { descriptionOf } from "../agents/texts.mjs";
import { schemaOfType } from "../library.mjs";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** The scopes knowledge_search searches. */
export const SCOPES = ["files", "conversation"];

/** Sent when a search's query is empty (Unsloth Studio). */
export const EMPTY_QUERY = "Error: query is empty.";

/** Sent when a files search finds nothing (Unsloth Studio `_format`). */
export const NO_CHUNKS = "No matching chunks were found in the knowledge base.";

/** Sent when a conversation search finds nothing (Unsloth Studio `_search_conversation`). */
export const NO_TURNS = "No earlier turns of this conversation matched that query.";

/**
 * Sent when a conversation search runs before a compaction removed anything. Only an agent whose definition lists
 * knowledge_search can meet it: one given the tool for its conversation has it from its first compaction on.
 */
export const NOTHING_REMOVED = "There is no earlier conversation to search yet: no turn has been removed from your context, so the whole conversation is still in front of you.";

/** Sent when turns were removed but none of them was archived, as in a conversation branched from a compacted one (Unsloth Studio). */
export const NO_ARCHIVE = "There is no earlier conversation to search.";

/** Sent when a conversation search finds no room in the context for even one passage (Unsloth Studio). */
export const NO_ROOM = "There is no room left in this context to search earlier conversation.";

/** Sent when the conversation archive is not mounted or is off for the agent (Unsloth Studio). */
export const ARCHIVE_UNAVAILABLE = "Searching earlier conversation is unavailable on this server.";

/** Sent when a search's path is outside the agent's folder (Kilo Code `semantic_search`). */
export const OUTSIDE = "path must be within the current workspace";

/** The header of two or more passages of a conversation (Unsloth Studio `CONVERSATION_RECALL_HEADER`). */
export const CONVERSATION_HEADER =
  "These are earlier turns of THIS conversation, quoted verbatim and listed oldest " +
  "first. The turn number is each one's position in the conversation; they are not " +
  "consecutive. Where two turns state different things about the same subject, the one " +
  "with the HIGHER turn number was said later and supersedes the earlier one.";

/**
 * Sent when a files search names a folder that does not exist.
 * @param {string} path
 * @returns {string}
 */
export function missingFolderText(path) {
  return `There is no folder ${path} in your folder to search. Leave path empty to search every file.`;
}

/**
 * Sent when a search names a scope this agent's knowledge_search does not offer.
 * @param {string} scope
 * @param {string[]} offered
 * @returns {string}
 */
export function scopeText(scope, offered) {
  return `scope must be ${offered.map((item) => JSON.stringify(item)).join(" or ")}; it is ${JSON.stringify(scope)}.`;
}

/**
 * An attribute value quoted as Python's `xml.sax.saxutils.quoteattr` quotes it, which Unsloth Studio's chunk blocks use.
 * @param {string} value
 * @returns {string}
 */
export function quoteattr(value) {
  let data = String(value).replace(/&/g, "&amp;").replace(/>/g, "&gt;").replace(/</g, "&lt;").replace(/\n/g, "&#10;").replace(/\r/g, "&#13;").replace(/\t/g, "&#9;");
  if (data.includes('"')) {
    if (data.includes("'")) data = `"${data.replace(/"/g, "&quot;")}"`;
    else data = `'${data}'`;
  } else data = `"${data}"`;
  return data;
}

/**
 * Passages of files as `<chunk>` blocks (Unsloth Studio `_format`), each with its line range, or the empty result.
 * @param {{ text: string, source: string, startLine?: number | null, endLine?: number | null }[]} hits
 * @returns {string}
 */
export function renderFileChunks(hits) {
  if (!hits.length) return NO_CHUNKS;
  return hits
    .map((hit, index) => {
      const lines = hit.startLine ? ` lines=${quoteattr(hit.startLine === hit.endLine || !hit.endLine ? String(hit.startLine) : `${hit.startLine}-${hit.endLine}`)}` : "";
      return `<chunk id="${index + 1}" source=${quoteattr(hit.source || "unknown")}${lines}>\n${hit.text}\n</chunk>`;
    })
    .join("\n\n");
}

/**
 * Passages of a conversation as `<chunk>` blocks carrying their turn, under the header when there are two or more
 * (Unsloth Studio `format_conversation_recall`).
 * @param {{ text: string, source: string, turn?: number | null }[]} hits  in the order they are shown
 * @returns {string}
 */
export function renderConversationChunks(hits) {
  if (!hits.length) return "No matching turns were found in this conversation.";
  const body = hits
    .map((hit, index) => `<chunk id="${index + 1}" source=${quoteattr(hit.source || "unknown")}${hit.turn ? ` turn=${quoteattr(String(hit.turn))}` : ""}>\n${hit.text}\n</chunk>`)
    .join("\n\n");
  return hits.length >= 2 ? `${CONVERSATION_HEADER}\n\n${body}` : body;
}

/**
 * knowledge_search's description for the scopes it offers: the prompt file's body, its paragraph about a scope left
 * out when that scope is not offered.
 * @param {string[]} scopes
 * @returns {string}
 */
export function searchDescription(scopes = SCOPES) {
  const body = descriptionOf(readFileSync(new URL("prompts/littlewhale/tools/knowledge-search.md", ROOT), "utf8"));
  return body
    .split(/\n\n/)
    .filter((paragraph) => {
      const scope = paragraph.match(/^With scope "(\w+)"/)?.[1];
      return !scope || scopes.includes(scope);
    })
    .join("\n\n");
}

/** What the parameters say to an agent whose knowledge_search has no files to search. */
const CONVERSATION_ALONE = {
  scope: 'Where to search: "conversation", the earlier turns of this conversation removed from your context.',
  top_k: "Max passages to return: up to 8 (default 4).",
};

/**
 * knowledge_search's parameters, as DeepSeek Harness's `defineTool` takes them, for the scopes it offers: the
 * library file's, `scope` limited to those, and `path` and what is said of files only with files.
 * @param {string[]} scopes
 * @returns {Record<string, object>}
 */
export function searchParameters(scopes = SCOPES) {
  const { parameters } = JSON.parse(readFileSync(new URL("tools/littlewhale/knowledge/knowledge-search.json", ROOT), "utf8"));
  const out = {};
  for (const item of parameters) {
    if (item.name === "path" && !scopes.includes("files")) continue;
    const schema = schemaOfType(item.type);
    out[item.name] = {
      ...schema,
      ...(schema.enum ? { enum: schema.enum.filter((value) => scopes.includes(value)) } : {}),
      ...(item.required ? { required: true } : {}),
      description: (scopes.includes("files") ? null : CONVERSATION_ALONE[item.name]) ?? item.description,
    };
  }
  return out;
}

/**
 * embed's description: Unsloth Studio's, from the vendored prompt library.
 * @returns {string}
 */
export function embedDescription() {
  return descriptionOf(readFileSync(new URL("prompts/vendor/unsloth-studio/mcp-server/tools/embed.md", ROOT), "utf8"));
}

/** embed's parameters, as Unsloth Studio's schema gives them (tools/vendor/unsloth-studio/knowledge/embed.json). */
export const EMBED_PARAMETERS = {
  texts: { type: "array", items: { type: "string" }, required: true, description: "" },
  model: { type: "string", description: "" },
  query: { type: "string", description: "Rank texts by cosine similarity to this text and return the best matches instead of vectors." },
  top_k: { type: "integer", description: "How many matches to return with query (default 10)" },
};
