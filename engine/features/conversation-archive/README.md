# conversation-archive

## What it does

Keeps what a compaction removes from an agent's conversation within the agent's reach:

- every turn group a drop or a summary removes is archived in the [knowledge index](../../tools/knowledge/README.md), one document per group, rendered as `role: text` lines (a tool call's arguments cut at 1000 characters, a result at 4000), without prompts, markers, summaries, recall blocks, or injected passages;
- the agent searches it with `knowledge_search`, scope `conversation`; an agent whose definition does not list `knowledge_search` is given it, for its conversation alone, from its first compaction on: the request that follows that compaction, which the provider reads anew anyway, is the first to offer it, every later one does, and none before;
- with `autoRecall`, once per compaction, up to four archived passages that match the newest user message are put before it in a `<recalled_conversation>` block, within the 2048 tokens a rolling drop keeps free: fewer when they do not fit, none when one does not. A thin message ("continue") recalls with the user's last instruction instead, and nothing when there is none;
- with `transcriptFile`, after each compaction the whole conversation, dropped turns included, is written to `.littlewhale/transcript-<agent>.md` in the environment;
- the compaction features' markers say how to search: a drop's notice ends `Search them with knowledge_search, scope "conversation".`, a checkpoint's block says the dropped turns `can be retrieved with the knowledge_search tool, scope "conversation".` and names the transcript, and the note after a cut thought says to `re-check via knowledge_search (scope "conversation")`.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `conversationArchive` | select, per agent | `off`, `searchable` | searchable | off | off | searchable |
| `autoRecall` | toggle, per agent, when searchable | on, off | on | off | off | on |
| `transcriptFile` | toggle, per agent, when searchable (advanced) | on, off | on | off | off | on |

Mount it with the compaction features. A search by meaning needs the definition's `embeddings` service; without it the archive is searched by words.

A conversation search answers with passages oldest first, each `<chunk id="1" source="earlier turn (user + assistant)" turn="3">`, under Unsloth Studio's header when there are two or more (later turns supersede earlier ones); `No earlier turns of this conversation matched that query.`; `There is no earlier conversation to search yet: no turn has been removed from your context, so the whole conversation is still in front of you.` before a compaction, which only an agent whose definition lists the tool can meet; `There is no earlier conversation to search.` when turns were removed and none was archived, as in a conversation branched from a compacted one; `There is no room left in this context to search earlier conversation.` when the room left cannot hold one passage (a passage is counted at 500 tokens, and a result is cut down one passage at a time until it fits).

A recall block:

```
<recalled_conversation>
This conversation was compacted and earlier turns were removed from your context. Relevant earlier turns of this chat are quoted below, retrieved verbatim.
<chunk id="1" source="earlier turn (user + assistant)" turn="2">
user: The vault code is QX_7719.
assistant: Noted.
</chunk>
</recalled_conversation>

<the user's message>
```

Behaviors: `tool-with-compaction`, `tool-within-step`, `tool-after-restart`, `nothing-removed-yet`, `finds-dropped-turn`, `recall-block`, `recall-shrinks`, `thin-query-anchor`, `thin-query-skipped`, `recall-excludes-own`, `transcript-file`, `off-nothing`, `markers-name-search`, `search-fits-room`. The tests of the markers name the checkpoint-reset and rolling-drop features' `search-sentence`, `transcript-path`, and `drop-notice` too.

## How it works

[plugin.mjs](plugin.mjs), at the root, follows every session's log on `session/event`. It keeps each message event by seq and counts turn groups (a user message, or an assistant message that calls tools, opens one) for the turn numbers. A replace whose new node is a drop's marker or a summary archives the nodes it shadowed ([rules.mjs](rules.mjs) `renderTurn`, `documentName`), grouped as compaction-strategy groups turns, in the scope `conversation:<session>`; indexing runs after the event, never inside the listener. A `plugin:littlewhale/compaction-strategy` record of a compaction that changed something makes a recall due and, with `transcriptFile`, writes the transcript (a fresh file renamed over the path, so a link planted there is replaced).

On `agent/pre-step`, after the inner handlers, a due recall waits for the archiving, picks the newest user message (entering, or on the surface after a compaction between tool steps), works out its queries (`recallQueries`: the message, and the anchor when it is thin), and searches: each query's identifiers first, then its content words, topped up by words and meaning together; with an anchor, its passages first; then the kept ones oldest first. The block's tokens are priced as the token budget prices a message, against the smaller of 2048 and the room left; four passages, then two, then one. An entering message is rewritten before it is logged; one on the surface is replaced by its copy through compaction-strategy's `rewriteNodes`. Each recall is recorded as `plugin:littlewhale/conversation-archive` `{ kind: "recall", passages, query, anchor?, skipped? }`.

It provides `littlewhaleArchive`: `searchable(agent)` and `transcriptPath(agent)`, which checkpoint-reset, rolling-drop, and compaction-triggers ask for their markers (rolling-drop also keeps the recall's 2048 tokens free), `compacted(agent)`, whether a compaction has ever removed turns of an agent that can search them, on which the conversation-only `knowledge_search` is offered, and `searchText(agent, query, topK, signal)`, which `knowledge_search` runs for its conversation scope. [feature.mjs](feature.mjs) mounts the knowledge index (the row the knowledge family gives too) and, for an agent that searches its archive without listing `knowledge_search`, the knowledge tools' plugin limited to the conversation (`littlewhale-conversation-search`).

That row's tool is registered with the condition `compacted(agent)`. DeepSeek Harness asks a step's conditions before the step's compaction runs, and not again when it sends the step anew, so on its own the tool would come one request late and change the prompt twice. [`runtime/late-tools.mjs`](../../runtime/late-tools.mjs) asks them again right before a request whose conversation was rewritten since the last one, so it comes in the request that follows the compaction: one before a step, after an overflow, after a reply the window cut, or for a switch of model.

The archive's texts are the knowledge family's ([texts.mjs](../../tools/knowledge/texts.mjs)).

## What it took from which project

Ported from Unsloth Studio (AGPL-3.0, commit 2453070): `core/rag/conversation_archive.py` (the rendering, its caps and skipped roles, the injected call ids, the document name, `recall`'s queries, merge, and chronological order), `core/rag/store.py` (`conversation_match_queries`), `core/rag/tool.py` (the passages' blocks and header), `core/inference/tools.py` (`_RECALL_BLOCK`, `build_conversation_recall`, `_search_conversation` and its texts, top_k 4 and at most 8, its room and fitting), `core/inference/instruction_pin.py` (`is_thin_query`, `last_substantive_instruction`), `core/rag/config.py` (the 2048-token reserve, 500-token passages), and `core/inference/compaction_transcript.py` (the transcript, its name, its atomic write, the sentence that names it). Unsloth Studio's `search_conversation` tool is `knowledge_search`'s `conversation` scope here ([provenance.md](../../docs/provenance.md)).

## Limits

- The archive follows the log as this process sees it: a session a restarted node continues archives and transcribes only what happened after the restart. A node opened again under its id keeps the index of its folder, so what was archived before stays searchable and turn numbers go on from the highest there.
- Unsloth Studio filters out turns of abandoned retry branches; a node's session has no branches, so there is nothing to filter.
- A thought cut by the window is not archived as a document of its own (Unsloth Studio's `earlier turn (thinking)`); it is archived with its turn when that turn is dropped.
- The conversation-only `knowledge_search` costs its definition, about 250 tokens, in every request from the first compaction on.
- Recall and search fit their room by the token budget's estimate; without the token-budget feature a recall takes its 2048 tokens and a search does not fit its result.
