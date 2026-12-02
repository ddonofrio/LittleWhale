---
name: Deep research tool
source: studio/backend/core/inference/tools.py:14098
kind: tool
used: Added to the chat model's tools when the user arms Deep Research for the next message.
---

Hand off the user's factual question or research request to Deep Research. This workflow gathers current sources and writes a cited report that replaces your reply. Call it before drafting an answer, outline, or report, even when you think you know the answer. Do not use it only to look up individual details while writing the report yourself.
Research requests include commands to investigate, compare, or write a report, including detailed briefs in pasted text or attachments. They do not need to be phrased as questions. A supplied research brief is not merely text to rewrite.
Do not call it for a hello, thanks, or a remark about you, or for a request only to rewrite or transform supplied text without outside research. If the topic is too vague to research well, ask one short clarifying question first.
Call once with a concise, self-contained question covering the whole request, including its main topics and requested outputs. Summarize the brief in a few sentences rather than copying it or answering it. Include relevant context from the conversation so the research workflow can complete the report.

## Parameters

- question (required): A concise, self-contained research brief in a few sentences: include the main topics and requested outputs, not just one detail to look up. Do not copy the full prompt or write the report in this argument.
