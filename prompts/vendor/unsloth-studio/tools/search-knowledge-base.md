---
name: Search knowledge base tool
source: studio/backend/core/inference/tools.py:13960
kind: tool
used: Offered to the chat model when the request has a RAG scope (attached documents, a knowledge base, or a project).
---

Search the user's uploaded documents and knowledge bases for relevant passages. Use this whenever the question may be answered by the attached documents, then cite the returned chunks.

## Parameters

- query (required): Natural-language search query.
- top_k: Max chunks to return.

## Notes

studio/backend/core/rag/tool.py:25 defines a shorter copy ("Search the user's uploaded documents and knowledge bases for relevant passages.") that is not the one offered to the model.
