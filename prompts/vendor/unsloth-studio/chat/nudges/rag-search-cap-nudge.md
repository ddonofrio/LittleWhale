---
name: Knowledge base search cap nudge
source: studio/backend/core/inference/tool_call_parser.py:142
kind: system
used: Returned in place of the result when search_knowledge_base or search_conversation is called more than 3 times in one turn (GGUF and safetensors loops).
---

You have already searched the knowledge base several times this turn. Do not search again. Answer the question using the passages already retrieved above; if they do not contain the answer, say so plainly.
