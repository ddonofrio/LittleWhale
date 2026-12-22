# The search of the conversation is offered from the start

An agent that did not list `knowledge_search` was given it, for its own conversation, one step after its first compaction. That changed the offered tools in the middle of a turn: in a real run the request after it read 76,252 tokens with nothing from the provider's prompt cache. What the engine does on its own must not change the tools during a turn.

- The [knowledge tools' plugin](../../engine/tools/knowledge/plugin.mjs) now registers the tool with no condition, so where the [conversation archive](../../engine/features/conversation-archive/README.md) is searchable the agent has it from its first request, and a compaction leaves its tools as they were. The archive's `hasArchive`, which only that condition asked, went away.
- A search before any compaction answers that no turn has been removed and the whole conversation is still in front of the agent. When turns were removed and none was archived, as after a node restarts, the answer stays that there is no earlier conversation to search.
- The description says that there are no such turns until the context grew too long, and the copy for the conversation alone no longer speaks of files in its parameters.

Every agent of a harness with a searchable archive now carries the definition, about 250 tokens a request. The tests were written with the change and not run then, as a real run was using the machine.
