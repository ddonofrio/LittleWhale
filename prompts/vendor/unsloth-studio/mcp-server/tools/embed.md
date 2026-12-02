---
name: embed
source: studio/backend/studio_mcp/tools/text.py:199
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Embed up to 2048 texts and return one vector per text, in order.
Uses the embedding GGUF loaded in Unsloth Studio when there is one, else Unsloth Studio's configured embedding model.
``model`` names a specific one; the result names the model that answered.
Compare vectors with cosine similarity.
With ``query`` (and at most 2047 texts), the call ranks the texts by cosine similarity to it and returns the ``top_k`` best (default 10) as ``matches``, with no vectors.

## Parameters

- texts (required): [no description]
- model: [no description]
- query: Rank texts by cosine similarity to this text and return the best matches instead of vectors.
- top_k: How many matches to return with query (default 10)
