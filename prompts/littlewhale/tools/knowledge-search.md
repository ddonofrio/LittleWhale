---
name: knowledge_search tool
source: tools/littlewhale/knowledge/knowledge-search.json
kind: tool
used: Sent as the description of the `knowledge_search` tool. An agent given it only for its conversation, by the conversation-archive feature, gets the first paragraph and the conversation paragraph.
---

Search by meaning and by words, and get back the best-matching passages, each in a <chunk> block that names where it comes from. Write the query in plain words. An empty result is not proof that nothing matches.

With scope "files" (the default): the files of your folder, code and documents alike, the files given to you with messages among them. Use it when you know what you are looking for but not where it is or what it is called; once you know the file or the exact words, use grep and read instead. Limit the search to a folder with path.

With scope "conversation": earlier turns of THIS conversation that were removed from your context when it grew too long. Until that happens there are none to find. Use it whenever the user refers to something discussed earlier that you cannot see, instead of saying you have no record of it.

## Parameters

- query (required): What to look for, in plain words.
- scope: Where to search: "files" (the default) for the files of your folder, or "conversation" for earlier turns of this conversation removed from your context.
- path: With scope "files": limit the search to a folder, relative to your folder. Leave empty to search every file.
- top_k: Max passages to return: up to 50 for files (default 10), up to 8 for the conversation (default 4).
