# knowledge

## What it does

Lets an agent look things up by meaning as well as by words:

- `knowledge_search` searches the files of the agent's folder (code and documents alike, files given with messages among them, under `attachments/`) and, with the [conversation-archive](../../features/conversation-archive/README.md) feature, the turns compaction removed from its conversation, and returns the best passages as `<chunk>` blocks naming where each comes from;
- `embed` turns texts into vectors, or ranks them by their similarity to a query.

Both run on the **knowledge index**, which the [conversation-archive](../../features/conversation-archive/README.md) and [knowledge-injection](../../features/knowledge-injection/README.md) features share. Search by meaning needs the definition's `embeddings` service ([architecture.md](../../docs/architecture.md#services-models-that-are-not-chat-models)); without it, `knowledge_search` searches by words alone and `embed` is not offered.

## How to use it

```js
services: { embeddings: { providerId: "openrouter", modelId: "baai/bge-base-en-v1.5" } },
agents: [{ id: "researcher", tools: ["knowledge_search", "embed"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `knowledge_search` | `query` (required); `scope` `files` (default) or `conversation`; `path`, a folder of the environment (files); `top_k`, at most 50 for files (default 10), 8 for the conversation (default 4) | `valid`, `path`, `conversation`, `dense`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live` |
| `embed` | `texts` (1 to 2048), `model` (another model of the service's provider), `query` (ranks the texts instead of returning vectors; then at most 2047 texts), `top_k` (with `query`, default 10) | `valid`, `query`, `unavailable`, `invalid-arguments`, `failure`, `limits`, `live` |

`knowledge_search`'s description is [its prompt file](../../../prompts/littlewhale/tools/knowledge-search.md) and its parameters [its library file](../../../tools/littlewhale/knowledge/knowledge-search.json). A files search answers:

```
<chunk id="1" source="docs/launch.md" lines="1-3">
# Launch

The launch code for the ship is ZEPHYR-42.
</chunk>
```

or `No matching chunks were found in the knowledge base.`; a path outside the folder is refused with `path must be within the current workspace`, a folder that does not exist with `There is no folder <path> in your folder to search. Leave path empty to search every file.`, an empty query with `Error: query is empty.`. The conversation scope's answers are the conversation-archive feature's. `embed` answers JSON: `{ model, dimensions, embeddings }`, or with a query `{ model, matches: [{ index, score, text }] }`; its description is Unsloth Studio's ([vendored prompt](../../../prompts/vendor/unsloth-studio/mcp-server/tools/embed.md)).

Class notes: `path` and `conversation` are parameter groups; `dense` is a search with the embeddings service; `failure` covers a folder that does not exist, an empty query, and a conversation search with no archive; `boundary` a path outside the folder; `limits` `top_k` past its cap (and, for `embed`, past 2048 texts); `embed`'s `unavailable` is the note without an embeddings service.

## How it works

| File | Job |
|---|---|
| [`family.mjs`](family.mjs) | The declaration; `knowledgeRow` (the index's root row, the same from every user of it, so compile mounts it once) and `toolsRow` |
| [`service.mjs`](service.mjs) | The root plugin providing `littlewhaleKnowledge`: `syncFiles`, `index(scope, documents)`, `search(scope, query, { topK, pathPrefix, minDense })`, `embed(texts)`, `lexical`, `chunks`, `documents`; index work runs one job at a time |
| [`store.mjs`](store.mjs) | `node:sqlite`: documents by scope, passages, an FTS5 index (`porter unicode61`, BM25), vectors as BLOBs tagged with their model, compared exactly in JavaScript |
| [`chunking.mjs`](chunking.mjs) | Passages of at most 500 tokens (four characters a token) with 64 of overlap, cut at headings, paragraphs, lines, sentences, words; each with its line range |
| [`retrieval.mjs`](retrieval.mjs) | The full-text queries (each word quoted, joined with OR), a conversation's identifier-first queries, cosine, Reciprocal Rank Fusion (k 60; 30 by words, 30 by meaning, 10 fused), the similarity floor |
| [`files.mjs`](files.mjs) | Which files are indexed: text files (no NUL byte in their first 8 KiB) of at most 1 MiB, at most 10,000, outside `.git`, `node_modules`, `.littlewhale`, and the folder's top `.gitignore`; a search's folder |
| [`embed.mjs`](embed.mjs) | `embed`'s arguments and results |
| [`texts.mjs`](texts.mjs) | Every text the model reads |
| [`plugin.mjs`](plugin.mjs) | The preset plugin registering the tools |

The index is a file in the node's folder (`knowledge.sqlite`). Before each files search the environment is scanned: a new or changed file (size or modification time) is read and cut again, a removed one dropped. Passages without a vector of the service's model are embedded, 256 a job in batches of 32, each request tried up to three times on 408, 429, and 5xx answers, 120 seconds each; a passage still without one is found by words. A search fuses the two rankings, each at least as long as `top_k`, and keeps each hit's exact similarity. Embeddings go through `littlewhaleServices` (`POST /embeddings`, the gateway adding the key), with the service's `dimensions` setting when it has one.

An agent given `knowledge_search` only for its conversation (by the conversation-archive feature) gets a copy whose description and parameters name only the conversation. It has it from its first request, and until a compaction removes something a search says that there is nothing to look for yet.

## What it took from which project

- `knowledge_search` is LittleWhale's own, merging Kilo Code's `semantic_search` (MIT, commit 7c44bcc: a search of the workspace by meaning, limited to a folder with `path`; its path message) and Unsloth Studio's `search_knowledge_base` and `search_conversation` (AGPL-3.0, commit 2453070: hybrid retrieval, the `<chunk>` blocks and their empty result, the conversation's texts). `semantic_search` needs Kilo's indexing service (LanceDB, tree-sitter); here one index of Node's SQLite serves files and conversations.
- Ported from Unsloth Studio: `studio/backend/core/rag/chunking.py` (separators, merge, overlap, whole-document counts), `retrieval.py` (RRF, the floor), `store.py` (the OR query, the conversation's identifier queries), `config.py` (500, 64, 30, 30, 10, 60), `embed_connection.py` (32, 3, 120 s, the retry statuses), `conversation_archive.py` (256 passages a job), `parsers.py` (a NUL byte marks a binary file), `config.py`'s 10,000 files; `embed` from its MCP server's tool (`studio_mcp/tools/text.py`, as the tool library records it: 2048 texts, ranking with a query, `top_k` 10).
- From Kilo Code: the 1 MiB file limit (`kilo-indexing` constants).

## Limits

- Code is cut by text separators, not by syntax: Kilo Code's tree-sitter chunking is not ported.
- Search by meaning compares every vector exactly, as Unsloth Studio does below 100,000 passages; there is no approximate index.
- Only the folder's top `.gitignore` is read, without negations.
- Words in Chinese, Japanese, and Korean are not split into pairs as Unsloth Studio does, so a search by words finds them only as whole runs.
- Unsloth Studio's named-document priority and its parsers for PDF, Office, and e-book files are not ported: a document is indexed when it is text.
- A query is embedded on each search, without a cache.
